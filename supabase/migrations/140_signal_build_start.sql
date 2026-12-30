-- ============================================================
-- Migration 140: a Signal build takes its start from this clock (Record, CUL-3535)
-- See: CUL-3535's plan comment (PM go with A, 2026-12-30, ask 4561);
--      138_ai_signals_one_row.sql and 139_ai_signals_one_per_pet.sql (the save, which
--      orders two builds by the start each one passes).
-- ============================================================
--
-- WHY
-- ------------------------------------------------------------
-- save_ai_signal keeps the build that started last. Each build took its start from
-- the clock of the server it ran on, so a server a few minutes fast could put an
-- older calm Signal over a newer warning, and one far slow had its warning refused.
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
-- One function that answers with this database's time. Nothing calls it when this
-- applies: generate-signal asks it, before its first read, in the next part. No table,
-- row, policy or other function changes.
--
-- clock_timestamp(), not now(): now() is when the caller's transaction began, and a
-- start must be the instant it was asked for. Not rounded, so two builds share a
-- start only when they ask in the same microsecond.
--
-- WHO
-- ------------------------------------------------------------
-- Signed in callers, because a build saves as the owner. It takes no pet and reads
-- no table, so it can tell a caller nothing about anyone (C-31). It does not limit
-- what a caller passes to the save: an owner can still write any start on their own
-- pet's row (005), and on no other.
--
-- BLIND SPOTS, stated
-- ------------------------------------------------------------
--   * A build that cannot get an answer goes on with its own server's clock (the
--     ruling, A), and carries the old risk for that one build.
--   * Two builds that do share one: neither is older, and the last to finish is saved.
--   * A build that starts one ms after a row dated ahead (the plan's one exception)
--     can share that start with another build behind the same row.
--   * This clock can itself be set back (a time sync step, a move to another host).
--     A build that started before the step then looks later than one that started
--     after it: running, it can replace that one; saved, it refuses it until this
--     clock catches up, or at once past 138's five minutes. Every server's clock had
--     this fault. Now one does.
--
-- Migration Safety Pre-flight:
--   Destructive:  n  (one new function; nothing calls it when this applies).
--   Rollback:     DROP FUNCTION public.signal_build_start();
--                 Safe at any time: a build that cannot call it uses its own clock.
--   Backfill:     N/A.
--   Affected tables: none. Check before applying:
--                   SELECT count(*) FROM pg_proc WHERE proname = 'signal_build_start';  -- 0
--   Lock:         none on any table.
--   After:        the VERIFY block at the foot, then get_advisors.
-- ============================================================

CREATE FUNCTION public.signal_build_start()
RETURNS TIMESTAMPTZ
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$ SELECT pg_catalog.clock_timestamp() $$;

REVOKE ALL ON FUNCTION public.signal_build_start() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.signal_build_start() TO authenticated;

COMMENT ON FUNCTION public.signal_build_start() IS
  'CUL-3535: the instant a Signal build starts, by the database''s clock, asked for before the build''s first read. Two builds for a pet are ordered by it. Takes nothing and reads no table.';


-- ============================================================
-- VERIFY (read only, after applying)
-- ============================================================
-- SELECT provolatile, prosecdef, proconfig, prosrc,
--        has_function_privilege('anon', oid, 'EXECUTE')          AS anon,
--        has_function_privilege('service_role', oid, 'EXECUTE')  AS server,
--        has_function_privilege('authenticated', oid, 'EXECUTE') AS signed_in
--   FROM pg_proc WHERE proname = 'signal_build_start';
--   -- one row: v, f, {search_path=""}, SELECT pg_catalog.clock_timestamp(), f, f, t
-- ============================================================
