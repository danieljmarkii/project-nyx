-- ============================================================
-- Migration 128: nothing is linked to a deleted visit (CUL-2968, the schema
--   half; "Vet visits: the visit can be corrected")
-- See: 125_vet_appointments_stale_write_guards.sql (guard 2's lookup and
--      posture, imported); 066 / 067 / 109 (the same-pet guards this one runs
--      behind); 044 / 045 / 109 (vet_documents' pet-scope guard); 124 (a
--      deleted visit stays deleted); 126 (a visit leaves only by its tombstone).
-- ============================================================
--
-- WHY
-- ------------------------------------------------------------
-- Deleting a visit unties everything that pointed at it: its booking, and any
-- course, trial or document logged at it, each have vet_visit_id set to NULL.
-- A second phone that still holds the old link and saves before it catches up
-- sends a whole row carrying vet_visit_id = <the deleted visit>, and the server
-- took it:
--
--   * vet_appointments. 125's second guard fires only WHEN OLD.vet_visit_id IS
--     NOT NULL. Once the delete has released the booking, OLD is NULL, so the
--     stale link lands. The booking then vanishes from "Waiting on you" on both
--     phones (readers filter the deleted visit), and the visit's notes the
--     delete moved into its notes_draft are overwritten. The client stopgap
--     (adoptReleasedBookings, CUL-2826) leaves a race between its read and the
--     push; only the server closes it.
--   * medications, diet_trials, vet_documents. No guard at all. The item is
--     re-tied to the deleted visit and its visit link silently disappears.
--
-- The same-pet guards (066/067/109 and 045/109) look the visit up but never
-- read its deleted_at.
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
-- One trigger function and four BEFORE INSERT OR UPDATE triggers, one each on
-- vet_appointments, medications, diet_trials and vet_documents. No table,
-- column, policy, grant or index changes.
--
-- public.refuse_link_to_deleted_visit()
--   A write that sets vet_visit_id to a visit whose deleted_at is set is
--   refused, for every role.
--   * An UPDATE that leaves vet_visit_id as it was is never refused. A row
--     linked before the delete (one the delete's own release has not reached
--     yet) still saves its other fields. Nothing is re-validated on an
--     ordinary write, so no stored row can be bricked by this guard (C-38).
--   * The upsert. The sync push is INSERT ... ON CONFLICT (id) DO UPDATE, and
--     Postgres fires BEFORE INSERT row triggers on the proposed row before it
--     finds the conflict. So the INSERT arm lets a row through when this table
--     already holds that id with that same link: it is the unchanged case
--     arriving by upsert, and the UPDATE arm then sees it unchanged. Any other
--     INSERT naming a deleted visit is refused, which also refuses the stale
--     upsert this file exists for (the stored row is released, NULL, and the
--     proposed row names the deleted visit).
--   * The WHEN clause (NEW.vet_visit_id IS NOT NULL) keeps the common case, an
--     unlinked row, out of the function entirely. A release (link to NULL), the
--     FK's ON DELETE SET NULL and the cascades never reach it.
--   * It runs AFTER the same-pet guard on each table. Row triggers of one
--     timing fire in name order, and every name here sorts after
--     trg_<table>_visit_same_pet and trg_vet_documents_pet_scope. A write that
--     reaches it has therefore already proven, for a signed-in caller, that
--     NEW.pet_id is the caller's pet and the visit is that pet's (109's caller
--     arm). Another account naming someone's visit is refused by that guard's
--     own message before this one reads anything, so this guard never tells a
--     stranger whether a visit is deleted (probe cases X stranger*).
--     A RENAME OF EITHER TRIGGER THAT CHANGES THAT ORDER REOPENS THE ORACLE.
--   * The INSERT arm's second read (this table, by NEW.id and the same link)
--     runs only after that proof, against a link to the caller's own pet's
--     visit; the same-pet invariant puts any row holding it under that pet.
--   * SECURITY DEFINER, search_path pinned to '', EXECUTE revoked from PUBLIC,
--     anon and authenticated (the B-520 posture of 109, 113 and 125). DEFINER
--     because under INVOKER the visit lookup is RLS-filtered, and a visit the
--     caller could not see would read as "not deleted" and let the write
--     through: it would fail open (045's finding). It reads one fact, whether
--     the named visit is deleted, and puts nothing into the message (C-31).
--   * It refuses every role, as 125 does. No Edge Function writes vet_visit_id
--     on these four tables (checked 2026-12-03); report-visit-link writes a
--     different table.
--
-- WHAT THE REFUSED PHONE GETS
-- ------------------------------------------------------------
-- A 23514 with one constant message, the same on all four tables:
--   'vet_visit_id: a deleted visit cannot be linked'
-- Until the drain half of CUL-2968 lands, the client treats 23514 as terminal
-- and quarantines the row (lib/sync.ts): louder than today's silent re-link.
-- The drain half then matches this sentence to take the server's row and say
-- the change was not kept. It is stable: change it and that match breaks.
--
-- Where 125 also refuses (a booking still linked to a LIVE visit re-pointed at
-- a deleted one), which message the phone sees depends on the route: a plain
-- UPDATE meets 125's first (its name sorts first); an upsert meets this one
-- first (BEFORE INSERT runs before the conflict's UPDATE). Both are 23514 and
-- both refuse; the drain half matches both sentences.
--
-- A CONDITION THIS PUTS ON THE VISIT DELETE (row 10, CUL-2826)
-- ------------------------------------------------------------
-- None new. The delete releases links (NEW NULL), which never reaches this
-- guard; 125 already holds the release behind the visit's tombstone.
--
-- BLIND SPOTS, stated (C-38)
-- ------------------------------------------------------------
--   * Order of arrival. A stale link that lands BEFORE the visit's tombstone
--     reaches the server is accepted (the visit is live then), and the row is
--     left naming the visit once the tombstone lands. The delete's own release
--     of that row, pushed after, then unlinks it, unless the stale write is
--     newer than the release on the phone that made it (last write wins). The
--     server cannot order two phones' clocks.
--   * Three other links to vet_visits are not guarded here, because the visit
--     delete does not untie them, so no stale phone holds a link to re-send:
--     vet_visit_attachments (003: NOT NULL, ON DELETE CASCADE; a photo belongs
--     to its visit); care_acknowledgements (082: insert-only, and its readers
--     check the visit's deleted_at); vet_reports (113: written by the
--     report-visit-link Edge Function, not by the sync push). The probe lists
--     every SET NULL link without this guard, so a new one fails it until it
--     is judged. Parked on CUL-2968.
--   * A hard DELETE of the visit: clients hold none since 126; the FK's SET
--     NULL then unlinks, which never reaches this guard.
--   * The primary key is not frozen (125 and 126 state the same): an owner's
--     hand-made request can rename a row's id, then upsert under the old one
--     naming the deleted visit; the INSERT arm then finds no row holding that
--     id and refuses, so this route fails closed. The class is CUL-2933.
--   * The same-pet guards are what stop a link to another pet's visit; this
--     guard checks only deleted_at.
--
-- RLS: unchanged. No new read path: the function's lookups return nothing to
-- the caller but the refusal itself.
--
-- ------------------------------------------------------------
-- Migration Safety Pre-flight
-- ------------------------------------------------------------
--   Destructive y/n:  n. One function and four triggers; no column, row,
--                     policy or grant is dropped, renamed or altered.
--   Backfill:         N/A. The guard fires only on a write that sets or
--                     changes a link, so no stored row is judged.
--   Pre-apply read:   SELECT count(*) FROM (
--                       SELECT vet_visit_id FROM public.vet_appointments
--                       UNION ALL SELECT vet_visit_id FROM public.medications
--                       UNION ALL SELECT vet_visit_id FROM public.diet_trials
--                       UNION ALL SELECT vet_visit_id FROM public.vet_documents) x
--                     JOIN public.vet_visits v ON v.id = x.vet_visit_id
--                     WHERE v.deleted_at IS NOT NULL;
--                     -- 0 on 2026-12-03 (and 0 deleted visits). A non-zero
--                     -- count is not a blocker: those rows stay writable.
--   Lock:             CREATE TRIGGER takes SHARE ROW EXCLUSIVE on each of the
--                     four tables for the catalog change only. No rewrite, no
--                     scan.
--   Rollback plan:    DROP TRIGGER trg_vet_appointments_visit_tombstone_guard ON public.vet_appointments;
--                     DROP TRIGGER trg_medications_visit_tombstone_guard ON public.medications;
--                     DROP TRIGGER trg_diet_trials_visit_tombstone_guard ON public.diet_trials;
--                     DROP TRIGGER trg_vet_documents_visit_tombstone_guard ON public.vet_documents;
--                     DROP FUNCTION public.refuse_link_to_deleted_visit();
--                     -- Reopens the stale re-link on all four tables.
-- ============================================================

CREATE FUNCTION public.refuse_link_to_deleted_visit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  already_linked boolean;
BEGIN
  -- The WHEN clause has established NEW.vet_visit_id IS NOT NULL.
  -- An UPDATE that keeps the stored link is never judged (C-38).
  IF TG_OP = 'UPDATE' AND NEW.vet_visit_id IS NOT DISTINCT FROM OLD.vet_visit_id THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
       SELECT 1 FROM public.vet_visits v
        WHERE v.id = NEW.vet_visit_id
          AND v.deleted_at IS NOT NULL
     ) THEN
    RETURN NEW;
  END IF;

  -- The visit is deleted. An INSERT that is the upsert of a row this table
  -- already holds with this same link is the unchanged case; let it through
  -- and let the conflict's UPDATE (unchanged, above) finish it. TG_TABLE_NAME
  -- is one of the four this function is bound to, quoted by %I.
  IF TG_OP = 'INSERT' THEN
    EXECUTE format(
      'SELECT EXISTS (SELECT 1 FROM %I.%I WHERE id = $1 AND vet_visit_id = $2)',
      TG_TABLE_SCHEMA, TG_TABLE_NAME)
      INTO already_linked
      USING NEW.id, NEW.vet_visit_id;
    IF already_linked THEN
      RETURN NEW;
    END IF;
  END IF;

  -- A constant: no value from this row, the visit or any other (C-31).
  RAISE EXCEPTION 'vet_visit_id: a deleted visit cannot be linked'
    USING ERRCODE = 'check_violation';
END;
$$;

REVOKE ALL ON FUNCTION public.refuse_link_to_deleted_visit() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.refuse_link_to_deleted_visit() FROM anon, authenticated;

COMMENT ON FUNCTION public.refuse_link_to_deleted_visit() IS
  'CUL-2968 (128): refuses a write that sets vet_visit_id to a soft-deleted visit (vet_visits.deleted_at set), on vet_appointments, medications, diet_trials and vet_documents, for every role. A stale second phone must not tie an item back to a visit another phone deleted. An UPDATE that keeps the stored link is never judged, and an INSERT that is the upsert of a row already holding that id and link passes, so a row linked before the delete stays writable (C-38). Bound WHEN NEW.vet_visit_id IS NOT NULL, so a release never reaches it. Its triggers'' names sort after each table''s same-pet guard, so another account is refused there first and this guard never reveals whether a visit is deleted. SECURITY DEFINER because an RLS-filtered lookup would fail open; search_path pinned to ''''; EXECUTE revoked from PUBLIC/anon/authenticated. The message is a constant that the drain half of CUL-2968 matches on (C-31). Not covered: a stale link that arrives before the visit''s tombstone does.';

-- Names end in _visit_tombstone_guard so each sorts after the table's same-pet
-- guard (_visit_same_pet; vet_documents' _pet_scope). See the header.
CREATE TRIGGER trg_vet_appointments_visit_tombstone_guard
  BEFORE INSERT OR UPDATE ON public.vet_appointments
  FOR EACH ROW
  WHEN (NEW.vet_visit_id IS NOT NULL)
  EXECUTE FUNCTION public.refuse_link_to_deleted_visit();

CREATE TRIGGER trg_medications_visit_tombstone_guard
  BEFORE INSERT OR UPDATE ON public.medications
  FOR EACH ROW
  WHEN (NEW.vet_visit_id IS NOT NULL)
  EXECUTE FUNCTION public.refuse_link_to_deleted_visit();

CREATE TRIGGER trg_diet_trials_visit_tombstone_guard
  BEFORE INSERT OR UPDATE ON public.diet_trials
  FOR EACH ROW
  WHEN (NEW.vet_visit_id IS NOT NULL)
  EXECUTE FUNCTION public.refuse_link_to_deleted_visit();

CREATE TRIGGER trg_vet_documents_visit_tombstone_guard
  BEFORE INSERT OR UPDATE ON public.vet_documents
  FOR EACH ROW
  WHEN (NEW.vet_visit_id IS NOT NULL)
  EXECUTE FUNCTION public.refuse_link_to_deleted_visit();

-- ============================================================
-- VERIFY (run after apply)
-- ------------------------------------------------------------
-- 1. Four triggers bound, enabled, and each after its table's same-pet guard:
--    SELECT c.relname, t.tgname, t.tgenabled FROM pg_trigger t
--      JOIN pg_class c ON c.oid = t.tgrelid
--     WHERE NOT t.tgisinternal
--       AND c.relname IN ('vet_appointments','medications','diet_trials','vet_documents')
--       AND (t.tgname LIKE '%visit_tombstone_guard' OR t.tgname LIKE '%visit_same_pet'
--            OR t.tgname = 'trg_vet_documents_pet_scope')
--     ORDER BY c.relname, t.tgname;
--    -- expect: per table, the same-pet guard then _visit_tombstone_guard, all 'O'
-- 2. Posture: definer, pinned, no client EXECUTE:
--    SELECT prosecdef, proconfig,
--           has_function_privilege('anon', oid, 'EXECUTE') AS anon,
--           has_function_privilege('authenticated', oid, 'EXECUTE') AS authed
--      FROM pg_proc WHERE oid = 'public.refuse_link_to_deleted_visit()'::regprocedure;
--    -- expect: t {search_path=""} f f
-- 3. get_advisors (security + performance): nothing new naming the function.
-- ============================================================
