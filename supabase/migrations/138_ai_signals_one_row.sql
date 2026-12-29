-- ============================================================
-- Migration 138: one saved Signal per pet, swapped in one step (Record, CUL-3499)
-- See: CUL-3499's plan comment (PM go A, 2026-12-29);
--      005_ai_signals.sql (the table and its owner policy);
--      075_engines_v3_stamps.sql §4 (the two stamps);
--      137_record_summaries.sql (the pet locked first, and why).
-- ============================================================
--
-- WHY
-- ------------------------------------------------------------
-- generate-signal deletes a pet's row and inserts the next one, two requests,
-- with nothing making pet_id unique. Two overlapping builds could leave two
-- rows, and the readers do not agree on which one counts: Home, the vet report
-- and Record take the last to expire, Ask the last to start. The calm one could
-- win. A row is ordered by generated_at, the instant before its build's first
-- read (CUL-2844).
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
--   §1  UNIQUE (pet_id).
--   §2  save_ai_signal(): replaces the row in one transaction, unless the row
--       there started later. Nothing calls it until generate-signal does
--       (the next part).
--   §3  A guard on plain inserts, for the delete-then-insert code that is live
--       when this applies, and again if the later deploy is ever rolled back.
-- No column, policy, grant on the table, or reader changes. Both functions are
-- SECURITY INVOKER, so ai_signals_owner and the pets policies decide as before.
--
-- THE LIVE CODE, UNTIL IT CALLS §2
-- ------------------------------------------------------------
-- With §1 alone, the second insert of an overlap (delete, delete, insert,
-- insert) would fail and the first to land would stand, even a calm one. §3
-- keeps one of the two instead: the row with more warnings; level, the later
-- start. So the row left never has fewer warnings than the one any reader shows
-- today. The insert it drops reports no error. Unchanged from today: an older
-- build that deletes and inserts after a newer one finished still replaces it,
-- and a build that dies between its delete and its insert leaves no row.
-- If the two rows hold different warnings, one shows until the next rebuild, and
-- a level count can keep the later row's milder wording; today one shows too.
--
-- A DATE IN THE FUTURE
-- ------------------------------------------------------------
-- The owner can write generated_at. A stored start ahead of the database clock
-- is no build's, so it never counts as later: the next save replaces it, and no
-- row can become impossible to replace. clock_timestamp(), not now(): a save
-- that queued behind another began before that one's build may have.
--
-- LOCKS
-- ------------------------------------------------------------
-- Both functions lock the PET first, FOR NO KEY UPDATE. That queues two saves
-- for one pet, never blocks an event's or a meal's foreign key (KEY SHARE), and
-- takes locks in the order a pet or account deletion does, so the two cannot
-- deadlock (137, R1). The pet's own edit and a save wait for each other, for
-- milliseconds.
--
-- C-31: every message is a constant and names no value. A pet that is not the
-- caller's and one that does not exist are refused alike.
--
-- BLIND SPOTS, stated
-- ------------------------------------------------------------
--   * §3 reads the shape of `findings`. What counts as a warning mirrors `raises`
--     in lib/signalKept.ts, erring toward "is one". A new calm class would count
--     as a warning, the loud way to be wrong.
--   * An owner can still delete or rewrite their own pet's row (005).
--   * An UPDATE that moves a row to a pet that has one is refused by §1.
--
-- Migration Safety Pre-flight:
--   Destructive:  y in principle, n on production as read 2026-12-29 (4 rows, 4
--                 pets). §1 deletes a pet's second row, if one exists: a cache
--                 row no reader would have shown on Home, rebuilt from the record.
--   Rollback:     roll back any generate-signal that calls save_ai_signal, then
--                 DROP TRIGGER trg_ai_signals_one_row ON public.ai_signals;
--                 DROP FUNCTION public.ai_signals_one_row();
--                 DROP FUNCTION public.save_ai_signal(uuid, timestamptz, text, boolean, jsonb, jsonb, jsonb, text[], text, timestamptz);
--                 ALTER TABLE public.ai_signals DROP CONSTRAINT ai_signals_pet_id_key;
--   Backfill:     N/A.
--   Affected table: ai_signals. Check before applying:
--                   SELECT count(*), count(DISTINCT pet_id) FROM public.ai_signals;  -- equal
--   Lock:         ACCESS EXCLUSIVE on ai_signals for the transaction; ms at 4 rows.
--   After:        the VERIFY block at the foot, then get_advisors.
-- ============================================================


-- ============================================================
-- §1. One row per pet
-- ============================================================
-- Locked before the clean up, so no insert lands between it and the constraint.
-- The row kept is the one Home reads today: the last to expire.
LOCK TABLE public.ai_signals IN ACCESS EXCLUSIVE MODE;

DELETE FROM public.ai_signals s
 USING (SELECT id, row_number() OVER (
                 PARTITION BY pet_id
                 ORDER BY expires_at DESC, generated_at DESC, id) AS place
          FROM public.ai_signals) ranked
 WHERE ranked.id = s.id
   AND ranked.place > 1;

ALTER TABLE public.ai_signals
  ADD CONSTRAINT ai_signals_pet_id_key UNIQUE (pet_id);


-- ============================================================
-- §2. The save
-- ============================================================
-- Returns 'saved', or 'newer_kept' when the row there started later and this
-- build was not written. An equal start saves. p_expires_at NULL takes the
-- column's own default life.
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
  v_started TIMESTAMPTZ;
BEGIN
  IF p_generated_at IS NULL THEN
    RAISE EXCEPTION 'save_ai_signal: a start time is required'
      USING ERRCODE = 'not_null_violation';
  END IF;

  PERFORM 1 FROM public.pets p WHERE p.id = p_pet_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'save_ai_signal: no such pet'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT s.generated_at INTO v_started
    FROM public.ai_signals s
   WHERE s.pet_id = p_pet_id
     FOR UPDATE;
  IF v_started > p_generated_at AND v_started <= clock_timestamp() THEN
    RETURN 'newer_kept';
  END IF;

  -- Cleared first, so §3's guard finds nothing to weigh.
  DELETE FROM public.ai_signals s WHERE s.pet_id = p_pet_id;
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
  'CUL-3499: replaces a pet''s saved Signal in one transaction, unless the saved one started later (generated_at, never counting one ahead of the clock). Returns saved or newer_kept. INVOKER, under ai_signals_owner; a pet that is not the caller''s and one that does not exist are refused alike (C-31).';


-- ============================================================
-- §3. The guard on a plain insert
-- ============================================================
CREATE FUNCTION public.ai_signals_one_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_old  RECORD;
  v_more INTEGER;
BEGIN
  -- No row here means the pet is not the caller's, or is gone: the policy and
  -- the foreign key refuse the insert themselves.
  PERFORM 1 FROM public.pets p WHERE p.id = NEW.pet_id FOR NO KEY UPDATE;

  SELECT s.id, s.generated_at, s.findings INTO v_old
    FROM public.ai_signals s
   WHERE s.pet_id = NEW.pet_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  -- How many more warnings the saved row holds than the new one. Anything not
  -- plainly calm counts: an unknown class, an unreadable entry or list, and the
  -- rises the engine files under 'insight'.
  SELECT coalesce(sum(side.sign), 0) INTO v_more
    FROM (VALUES (1, v_old.findings), (-1, NEW.findings)) AS side(sign, findings)
   CROSS JOIN LATERAL jsonb_array_elements(
           CASE WHEN jsonb_typeof(side.findings) = 'array' THEN side.findings
                ELSE '[null]'::jsonb END) AS entry
   WHERE (entry -> 'finding' ->> 'priorityClass') IS DISTINCT FROM 'insight'
      OR (entry -> 'finding' ->> 'type') IN ('gap_shortening', 'weight_loss')
      OR ((entry -> 'finding' ->> 'type') = 'trial_response'
          AND (entry -> 'finding' ->> 'comparisonDirection') = 'more_during_trial');

  IF v_more > 0
     OR (v_more = 0
         AND v_old.generated_at > NEW.generated_at
         AND v_old.generated_at <= clock_timestamp()) THEN
    RETURN NULL;  -- the saved row stays; the caller sees no error
  END IF;

  DELETE FROM public.ai_signals s WHERE s.id = v_old.id;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.ai_signals_one_row() FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.ai_signals_one_row() IS
  'CUL-3499: a plain insert for a pet that already has a saved Signal keeps one of the two, never an error: the one with more warnings, or the later start when level. For the delete-then-insert generate-signal; save_ai_signal clears the row first, so it never meets this. INVOKER.';

CREATE TRIGGER trg_ai_signals_one_row
  BEFORE INSERT ON public.ai_signals
  FOR EACH ROW EXECUTE FUNCTION public.ai_signals_one_row();


-- ============================================================
-- VERIFY (read only, after applying)
-- ============================================================
-- 1. SELECT count(*), count(DISTINCT pet_id) FROM public.ai_signals;   -- equal
-- 2. SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--     WHERE conname = 'ai_signals_pet_id_key';                          -- UNIQUE (pet_id)
-- 3. SELECT proname, prosecdef,
--           has_function_privilege('anon', oid, 'EXECUTE') AS anon,
--           has_function_privilege('authenticated', oid, 'EXECUTE') AS signed_in
--      FROM pg_proc WHERE proname IN ('save_ai_signal', 'ai_signals_one_row');
--    -- save_ai_signal f, f, t; ai_signals_one_row f, f, f
-- 4. SELECT tgenabled FROM pg_trigger WHERE tgname = 'trg_ai_signals_one_row';  -- O
-- 5. SELECT policyname, cmd FROM pg_policies WHERE tablename = 'ai_signals';    -- ai_signals_owner, ALL
-- ============================================================
