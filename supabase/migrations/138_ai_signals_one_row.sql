-- ============================================================
-- Migration 138: a pet's saved Signal, swapped in one step (Record, CUL-3499)
-- See: CUL-3499's plan and ruling comments (PM go 2026-12-29, then ruling A the
--      same day: the save step alone; the UNIQUE rule waits for its own
--      migration, once no code inserts without it);
--      005_ai_signals.sql (the table and its owner policy);
--      075_engines_v3_stamps.sql §4 (the two stamps);
--      137_record_summaries.sql (the pet locked first, and why).
-- ============================================================
--
-- WHY
-- ------------------------------------------------------------
-- generate-signal deletes a pet's row and inserts the next one, two requests.
-- Two overlapping builds can leave two rows, and an older build that finishes
-- last replaces a newer one, so the calm one can win. Between the two requests
-- a reader finds no row.
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
-- One function, save_ai_signal(). In one transaction it removes every row of the
-- pet's that did not start later, then inserts the new one, unless a later row
-- is there. A build is ordered by generated_at, the instant before its first
-- read (CUL-2844). Nothing calls it until generate-signal does (CUL-3499's next
-- part), and nothing else changes: no table, column, policy, row or reader.
--
-- WHY NO UNIQUE (pet_id) HERE
-- ------------------------------------------------------------
-- The delete-then-insert code is live when this applies. Under a unique rule its
-- second overlapping insert fails and the first to land stands, even a calm one.
-- A trigger that chose between the two was built and broken in review: choosing
-- by count kept two mild warnings over one "call today". So that code is left
-- exactly as it is, two rows included, until it is gone. While old and new code
-- overlap in a rollout, an old insert can still leave a second row, and an old
-- delete can still remove a newer one. The next save that started later than both
-- rows leaves one.
--
-- A DATE IN THE FUTURE
-- ------------------------------------------------------------
-- The owner can write generated_at, and a build's own stamp comes from the
-- server's clock, which can run a little ahead of this one. So a start up to
-- five minutes ahead counts as a real one, and one further ahead is no build's:
-- it never counts as later, and the next save removes it. An owner-written date
-- can hold a row for about five minutes, never for good.
--
-- LOCKS
-- ------------------------------------------------------------
-- The PET is locked first, FOR NO KEY UPDATE. That queues two saves for one pet,
-- never blocks an event's or a meal's foreign key (KEY SHARE), and takes locks
-- in the order a pet or account deletion does, so the two cannot deadlock (137,
-- R1). An edit of the pet and a save wait for each other, for milliseconds.
-- Each statement below sees what committed while it waited (READ COMMITTED).
-- A later row is locked before it is trusted, SKIP LOCKED. No other save can hold
-- it (they queue on the pet), so whoever does is old code deleting it, or the
-- owner's own write. Then this build is saved. Waiting for it instead deadlocked
-- with an old delete of two rows, which holds the later one and wants the older
-- one this save holds. The cost: if that delete is rolled back, two rows stay,
-- and Home, which reads the last to expire, may show the older. Today's code
-- would have deleted the later one.
--
-- WHO
-- ------------------------------------------------------------
-- SECURITY INVOKER, so ai_signals_owner and the pets policies decide, as they do
-- for the direct writes. A pet that is not the caller's and one that does not
-- exist are refused alike, before anything else is tested, in words that name no
-- value (C-31).
--
-- BLIND SPOTS, stated
-- ------------------------------------------------------------
--   * A server clock more than five minutes ahead could let an older build
--     replace a newer one, as any older build does today.
--   * An owner can still insert, delete or rewrite their own pet's row (005).
--
-- Migration Safety Pre-flight:
--   Destructive:  n  (one new function; nothing calls it when this applies).
--   Rollback:     roll back any generate-signal that calls it, then
--                 DROP FUNCTION public.save_ai_signal(uuid, timestamptz, text, boolean, jsonb, jsonb, jsonb, text[], text, timestamptz);
--   Backfill:     N/A.
--   Affected tables: none changed. Check before applying:
--                   SELECT count(*) FROM pg_proc WHERE proname = 'save_ai_signal';  -- 0
--   Lock:         none on any table.
--   After:        the VERIFY block at the foot, then get_advisors.
-- ============================================================

-- Returns 'saved', or 'newer_kept' when a row that started later is there, and no
-- other write holds one, and this build was not written. An equal start saves.
-- p_expires_at NULL takes 24 hours, the same as the column's default (005).
CREATE FUNCTION public.save_ai_signal(
  p_pet_id             UUID,
  p_generated_at       TIMESTAMPTZ,
  p_signal_text        TEXT,
  p_is_building        BOOLEAN,
  p_findings           JSONB,
  p_coverage           JSONB,
  p_summary            JSONB,
  p_engine_flags       TEXT[],
  p_engine_fingerprint TEXT,
  p_expires_at         TIMESTAMPTZ DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_latest_real TIMESTAMPTZ;
  v_later       INTEGER;
  v_held        INTEGER;
BEGIN
  PERFORM 1 FROM public.pets p WHERE p.id = p_pet_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'save_ai_signal: no such pet'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_generated_at IS NULL THEN
    RAISE EXCEPTION 'save_ai_signal: a start time is required'
      USING ERRCODE = 'not_null_violation';
  END IF;

  -- Past this, a stored start is no build's (header, A DATE IN THE FUTURE). The
  -- clock is read here, after the wait for the pet, or a queued save would draw
  -- the line too early.
  v_latest_real := clock_timestamp() + INTERVAL '5 minutes';

  -- Only rows this build may replace: one that started later and landed since
  -- must not be swept with them.
  DELETE FROM public.ai_signals s
   WHERE s.pet_id = p_pet_id
     AND (s.generated_at <= p_generated_at OR s.generated_at > v_latest_real);

  -- Stand down only if every later row could be locked. One that could not is
  -- being deleted or rewritten, and an old delete that holds one of two will take
  -- the other as well. One statement, so both counts read the same rows.
  WITH held AS (
    SELECT s.id
      FROM public.ai_signals s
     WHERE s.pet_id = p_pet_id
       AND s.generated_at > p_generated_at
       AND s.generated_at <= v_latest_real
       FOR UPDATE SKIP LOCKED
  )
  SELECT count(*), (SELECT count(*) FROM held)
    INTO v_later, v_held
    FROM public.ai_signals s
   WHERE s.pet_id = p_pet_id
     AND s.generated_at > p_generated_at
     AND s.generated_at <= v_latest_real;
  IF v_later > 0 AND v_held = v_later THEN
    RETURN 'newer_kept';
  END IF;

  INSERT INTO public.ai_signals (
    pet_id, generated_at, signal_text, is_building, findings, coverage,
    summary, engine_flags, engine_fingerprint, expires_at)
  VALUES (
    p_pet_id, p_generated_at, p_signal_text, p_is_building, p_findings, p_coverage,
    p_summary, p_engine_flags, p_engine_fingerprint,
    coalesce(p_expires_at, now() + INTERVAL '24 hours'));
  RETURN 'saved';
END;
$$;

REVOKE ALL ON FUNCTION public.save_ai_signal(uuid, timestamptz, text, boolean, jsonb, jsonb, jsonb, text[], text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_ai_signal(uuid, timestamptz, text, boolean, jsonb, jsonb, jsonb, text[], text, timestamptz)
  TO authenticated;

COMMENT ON FUNCTION public.save_ai_signal(uuid, timestamptz, text, boolean, jsonb, jsonb, jsonb, text[], text, timestamptz) IS
  'CUL-3499: replaces a pet''s saved Signal in one transaction, unless a saved one started later (generated_at; one over 5 minutes ahead of the clock, or held by another write, never counts). Returns saved or newer_kept. INVOKER, under ai_signals_owner; a pet that is not the caller''s and one that does not exist are refused alike (C-31).';


-- ============================================================
-- VERIFY (read only, after applying)
-- ============================================================
-- SELECT prosecdef, proconfig,
--        has_function_privilege('anon', oid, 'EXECUTE')          AS anon,
--        has_function_privilege('service_role', oid, 'EXECUTE')  AS server,
--        has_function_privilege('authenticated', oid, 'EXECUTE') AS signed_in
--   FROM pg_proc WHERE proname = 'save_ai_signal';
--   -- one row: f, {search_path=""}, f, f, t
-- ============================================================
