-- ============================================================
-- Migration 139: a pet has one saved Signal, by rule (Record, CUL-3520)
-- See: CUL-3520's plan comment (PM go 2026-12-30, ask 4325);
--      138_ai_signals_one_row.sql (the one step save, and why no rule there);
--      005_ai_signals.sql (the table and its owner policy).
-- ============================================================
--
-- WHY
-- ------------------------------------------------------------
-- save_ai_signal (138) leaves one row by itself, but nothing stopped a plain
-- insert from adding a second. generate-signal no longer inserts without the save
-- step (CUL-3500), so the rule can come.
--
-- WHAT THIS DOES, in one transaction
-- ------------------------------------------------------------
--   1. Locks ai_signals. Readers and writers wait, for milliseconds: 4 rows.
--   2. Removes any second row for a pet, keeping the one that started last. A start
--      over five minutes ahead of the clock is no build's (138) and never counts.
--      A pet with only such rows keeps one, and its next save replaces it.
--   3. Adds UNIQUE (pet_id).
--   4. Replaces save_ai_signal: 138's body, unchanged, inside a loop. Its insert no
--      longer fails when it meets another row. It waits for that row, then decides
--      again. Same signature, answers, refusals, grants, INVOKER.
--
-- THE SAVE UNDER THE RULE
-- ------------------------------------------------------------
-- Saves for one pet queue on the pet, so only a write that skips the save step can
-- get in the way: the owner's own (005), or old generate-signal code.
--   * A plain insert landing: the save waits for it, then judges it by its start.
--   * A later row that is being deleted or edited: 138 skipped it and inserted
--     beside it. Now the insert meets it, the save waits, and if the row is still
--     there it is judged. Waiting is safe here and was not in 138: the deadlock
--     there needed one old delete holding two rows of one pet.
--   * DO NOTHING alone is not enough. It does not wait for a row that is only
--     locked, so the tries would be spent at once and the build lost.
--   * Once the save has deleted a row or inserted its own, no other write can take
--     the pet's place until it ends. So five tries are never used up in practice.
-- DO NOTHING names no rule, so this function also works with the rule dropped, as
-- 138 does. That is what makes the rollback one statement.
--
-- WHO
-- ------------------------------------------------------------
-- Policies and grants do not change. A row for a pet that is not the caller's is
-- refused by row security before the rule is looked at, in the same words whether
-- or not that pet has a Signal (C-31). Only the owner, or the server's own role,
-- can meet the rule's error.
--
-- BLIND SPOTS, stated
-- ------------------------------------------------------------
--   * A plain insert that meets a row is refused even if it started later. Old
--     generate-signal code is such a writer, so the rule is dropped BEFORE that
--     code is put back (docs/edge-deploy-runbook.md, Rollback).
--   * A save already running when this applies finishes on 138's body: if a plain
--     insert also beats it, it fails, and the caller sees that.
--   * 138's two stand: a server clock over five minutes ahead, and the owner's own
--     writes to their own pet's row.
--
-- Migration Safety Pre-flight:
--   Destructive:  y  (step 2 deletes a second row; on 2026-12-30 there was none,
--                 4 rows for 4 pets).
--   Rollback:     ALTER TABLE public.ai_signals DROP CONSTRAINT IF EXISTS ai_signals_one_per_pet;
--                 The save function can stay. A removed second row does not come
--                 back; the next build rewrites it.
--   Backfill:     N/A.
--   Affected tables: ai_signals. Check before applying:
--                   SELECT count(*), count(DISTINCT pet_id) FROM public.ai_signals;
--                   -- equal: nothing is removed
--                 And the live generate-signal is at or after 1a7dc197c (CUL-3500),
--                 with no rollback to older code live.
--   Lock:         ACCESS EXCLUSIVE on ai_signals, given up after 5 s. A timeout
--                 changes nothing: run it again.
--   After:        the VERIFY block at the foot, then get_advisors.
-- ============================================================

SET LOCAL lock_timeout = '5s';

-- The strongest lock first, so no row lands between the clean up and the rule, and
-- the lock is never raised while others wait on it. Fails outside a transaction.
LOCK TABLE public.ai_signals IN ACCESS EXCLUSIVE MODE;

DELETE FROM public.ai_signals s
 USING (
   SELECT id, row_number() OVER (
            PARTITION BY pet_id
            ORDER BY (generated_at <= clock_timestamp() + INTERVAL '5 minutes') DESC,
                     generated_at DESC, expires_at DESC, id) AS place
     FROM public.ai_signals) r
 WHERE r.id = s.id AND r.place > 1;

ALTER TABLE public.ai_signals ADD CONSTRAINT ai_signals_one_per_pet UNIQUE (pet_id);

COMMENT ON CONSTRAINT ai_signals_one_per_pet ON public.ai_signals IS
  'CUL-3520: one saved Signal per pet. Drop it before generate-signal goes back to code from before CUL-3500, which inserts without save_ai_signal (docs/edge-deploy-runbook.md, Rollback).';

-- Returns 'saved', or 'newer_kept' when a row that started later stands and this
-- build was not written. An equal start saves. Raises when it could do neither.
-- p_expires_at NULL takes 24 hours, the same as the column's default (005).
CREATE OR REPLACE FUNCTION public.save_ai_signal(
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

  FOR v_try IN 1..5 LOOP
    -- Past this, a stored start is no build's (138, A DATE IN THE FUTURE). The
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
      coalesce(p_expires_at, now() + INTERVAL '24 hours'))
    ON CONFLICT DO NOTHING;
    IF FOUND THEN
      RETURN 'saved';
    END IF;

    -- Another row holds the pet's one place, so nothing was written. Wait for whoever
    -- holds it, then decide again. One row at most, so this wait cannot deadlock.
    PERFORM 1 FROM public.ai_signals s WHERE s.pet_id = p_pet_id FOR UPDATE;
  END LOOP;
  -- Never an answer: the caller must know that nothing was saved.
  RAISE EXCEPTION 'save_ai_signal: other writes kept getting in the way'
    USING ERRCODE = 'lock_not_available';
END;
$$;

COMMENT ON FUNCTION public.save_ai_signal(uuid, timestamptz, text, boolean, jsonb, jsonb, jsonb, text[], text, timestamptz) IS
  'CUL-3499, CUL-3520: replaces a pet''s saved Signal in one transaction, unless a saved one started later (generated_at; one over 5 minutes ahead of the clock never counts). Waits for a row another write holds, then decides. Returns saved or newer_kept. INVOKER, under ai_signals_owner; a pet that is not the caller''s and one that does not exist are refused alike (C-31).';


-- ============================================================
-- VERIFY (read only, after applying)
-- ============================================================
-- SELECT pg_get_constraintdef(c.oid) AS rule, p.prosecdef, p.proconfig,
--        has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon,
--        has_function_privilege('service_role', p.oid, 'EXECUTE')  AS server,
--        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS signed_in,
--        p.prosrc LIKE '%ON CONFLICT DO NOTHING%'                  AS new_body
--   FROM pg_constraint c, pg_proc p
--  WHERE c.conname = 'ai_signals_one_per_pet' AND p.proname = 'save_ai_signal';
--   -- one row: UNIQUE (pet_id), f, {search_path=""}, f, f, t, t
-- SELECT count(*), count(DISTINCT pet_id) FROM public.ai_signals;  -- equal
-- ============================================================
