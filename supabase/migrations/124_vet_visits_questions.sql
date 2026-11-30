-- ============================================================
-- Migration 124: vet_visits.questions, and a deleted visit is not restored
--   (CUL-2931, row 03 of "Vet visits: the visit can be corrected")
-- See: docs/nyx-vet-visits-requirements.md §4.5 (one home per visit), ACs
--      CV-03.1, CV-03.4, CV-03.5; 066_vet_appointments.sql (the column this
--      one mirrors, and its two CHECKs).
-- ============================================================
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
-- One column, two CHECKs, one trigger function and its trigger on vet_visits.
-- No table, policy, grant or index changes.
--
--   questions   [{id, text, source, source_ref, asked_at, answer?}], the shape
--               vet_appointments.questions holds. A visit with a booking keeps
--               its questions on the booking; this column is written only for a
--               visit no booking points at. One home per visit, never both
--               (lib/visitQuestions.ts questionsHomeFor picks it for every
--               writer). NULL = none were ever written here.
--
-- The two CHECKs are 066's, for 066's reasons: the column is owner-controlled
-- free text that every reader iterates, so a non-array is refused at write
-- rather than at render, and 64 KB bounds what one row can carry. The client
-- stays below the bound (lib/sync.ts APPOINTMENT_QUESTIONS_PUSH_BOUND, 60,000)
-- and never sends a list the CHECK would refuse.
--
-- THE TRIGGER (CV-03.5)
-- ------------------------------------------------------------
-- vet_visits is whole-row last-write-wins, so a second phone holding a visit
-- from before it was deleted could save a notes edit and restore it. A deleted
-- visit's "talked about" answers stop quieting Home (§4.5 D6); restored by a
-- stale save, they would quiet it again with nobody having chosen that. The
-- client stopped sending a NULL deleted_at in the same change, and this is the
-- server's half: deleted_at never goes from a time back to NULL.
--
--   * It reads no other row, so it has nothing to leak: the message is a
--     constant and names no value (C-31).
--   * It fires only on that one transition (the WHEN clause), so a deleted row
--     stays writable for everything else, and a row can still be deleted, or
--     have its deletion time moved (C-38: guard the transition, never
--     re-validate the row).
--   * It refuses every role, the service role included. Nothing server-side
--     restores a visit (no Edge Function writes vet_visits), and there is no
--     restore control in the app: deleting a visit is confirmed once (CV-10).
--   * SECURITY INVOKER: it needs no read beyond its own row. search_path is
--     pinned and EXECUTE revoked, the posture every trigger function here holds.
--
-- BLIND SPOT, stated: a DELETE followed by a fresh INSERT of the same id is not
-- an UPDATE and is not refused here. vet_visits grants owners DELETE (001), so
-- an owner's own client could do it; no shipped code path does.
--
-- RLS: unchanged. The column rides vet_visits' existing owner policy
-- (pets.user_id = auth.uid()) and the table's ON DELETE CASCADE from pets, so
-- it leaves with the pet or the account. A soft-deleted visit keeps its
-- questions until then, like every soft-deleted row. No data export exists yet
-- (B-041); when one is built it must list this column, the vet's answers
-- included. No Edge Function, report, share link or model reads it: every
-- server read of vet_visits names its columns (rls-privacy-reviewer, on this
-- file).
--
-- No backfill: no visit holds questions today (they are on bookings).
--
-- LOCK: ADD COLUMN with no default is a catalog-only change. Both CHECKs
-- validate existing rows under the ACCESS EXCLUSIVE lock the ALTER already
-- holds; every row is NULL, so they pass at once. vet_visits is a small table.
--
-- ROLLBACK (destructive: n):
--   DROP TRIGGER trg_vet_visits_deleted_stays_deleted ON public.vet_visits;
--   DROP FUNCTION public.vet_visits_deleted_stays_deleted();
--   ALTER TABLE public.vet_visits DROP COLUMN questions;
-- (Dropping the column drops its two CHECKs with it. Once row 04 writes
-- questions here, dropping the column loses them: export first.)
-- ============================================================

ALTER TABLE public.vet_visits
  ADD COLUMN questions JSONB,
  ADD CONSTRAINT vet_visits_questions_is_array
    CHECK (questions IS NULL OR jsonb_typeof(questions) = 'array'),
  -- `questions::text` is immutable (jsonb_out), so this is a legal CHECK expression.
  ADD CONSTRAINT vet_visits_questions_bounded
    CHECK (questions IS NULL OR length(questions::text) <= 65536);

COMMENT ON COLUMN public.vet_visits.questions IS
  'CUL-2931 / §4.5: the owner''s questions for a visit logged with NO booking, in vet_appointments.questions'' shape plus an optional answer: [{id, text, source, source_ref, asked_at, answer?}]. A visit with a booking keeps them on the booking; no path writes both (lib/visitQuestions.ts questionsHomeFor). NULL = none written here. Bounded like the booking column; the client stays under 60,000 characters and never sends a list the CHECK would refuse.';

CREATE FUNCTION public.vet_visits_deleted_stays_deleted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  -- A constant: no value from this row or any other (C-31).
  RAISE EXCEPTION 'vet_visits: a deleted visit is not restored'
    USING ERRCODE = 'check_violation';
END;
$$;

REVOKE ALL ON FUNCTION public.vet_visits_deleted_stays_deleted() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vet_visits_deleted_stays_deleted() FROM anon, authenticated;

COMMENT ON FUNCTION public.vet_visits_deleted_stays_deleted() IS
  'CUL-2931 CV-03.5: refuses vet_visits.deleted_at going from a time back to NULL, for every role. A second phone''s stale whole-row save must not restore a deleted visit, whose "talked about" answers would then quiet Home again. Fires only on that transition (the trigger''s WHEN), so a deleted row stays writable otherwise. Reads no other row; the message is a constant. Not covered: DELETE then INSERT of the same id.';

CREATE TRIGGER trg_vet_visits_deleted_stays_deleted
  BEFORE UPDATE ON public.vet_visits
  FOR EACH ROW
  WHEN (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL)
  EXECUTE FUNCTION public.vet_visits_deleted_stays_deleted();

-- ============================================================
-- VERIFY (run after apply)
-- ------------------------------------------------------------
-- 1. The column exists, nullable JSONB, no default:
--    SELECT data_type, is_nullable, column_default FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'vet_visits' AND column_name = 'questions';
--    -- expect: jsonb YES NULL
-- 2. Both CHECKs exist:
--    SELECT conname FROM pg_constraint
--    WHERE conrelid = 'public.vet_visits'::regclass AND conname LIKE 'vet_visits_questions_%';
--    -- expect: vet_visits_questions_bounded, vet_visits_questions_is_array
-- 3. No visit holds questions yet:
--    SELECT count(*) FROM public.vet_visits WHERE questions IS NOT NULL;
--    -- expect: 0
-- 4. The trigger is bound and enabled:
--    SELECT tgname, tgenabled FROM pg_trigger
--    WHERE tgrelid = 'public.vet_visits'::regclass AND tgname = 'trg_vet_visits_deleted_stays_deleted';
--    -- expect: one row, tgenabled 'O'
-- 5. No policy changed:
--    SELECT policyname FROM pg_policies WHERE tablename = 'vet_visits';
--    -- expect: the same set as before apply
-- ============================================================
