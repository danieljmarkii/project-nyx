-- ============================================================
-- Migration 128: nothing is tied back to a deleted visit (CUL-2968, the
--   schema half; "Vet visits: the visit can be corrected")
-- See: 125_vet_appointments_stale_write_guards.sql (its second guard's lookup
--      and posture, imported); 066 / 067 / 109 (the same-pet guards these run
--      behind); 044 / 045 / 109 (vet_documents' pet-scope guard); 124 (a
--      deleted visit stays deleted); 126 (a visit leaves only by its tombstone);
--      lib/visitDelete.ts (the client's release this file backs up).
-- ============================================================
--
-- WHY
-- ------------------------------------------------------------
-- Deleting a visit unties everything that pointed at it: its booking, and any
-- course, trial or document logged at it, each have vet_visit_id set to NULL
-- (lib/visitDelete.ts). A second phone that still holds the old link and saves
-- before it catches up sends a whole row carrying vet_visit_id = <the deleted
-- visit>, and the server took it:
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
-- TWO ANSWERS, BY TABLE (PM ruling A on CUL-2968, 2026-12-03)
-- ------------------------------------------------------------
-- A booking is REFUSED. Its stale whole row would also overwrite the notes the
-- delete moved into it, so the server keeps its own row and the phone is told
-- (the drain half of CUL-2968 teaches settleRefusedBookings this sentence; the
-- client's stopgap already adopts the server's row before most such pushes).
--
-- A course, trial or document is RELEASED: the write lands, minus the stale
-- link. Refusing these lost data: a row made offline at a visit another phone
-- then deleted would never reach the server, the other phone or the vet report,
-- and a stale phone's dose or title edit would sit quarantined. Releasing gives
-- each row exactly what the delete would have given it had that phone known
-- the row, and keeps every other column the phone sent. Nothing is said to
-- the owner because nothing they meant is lost: the link pointed at a visit
-- that is gone, and the next pull brings the server's row. Its updated_at
-- moves on the write: the UPDATE arm's by each table's set_updated_at trigger,
-- a released new row's by this function (a BEFORE INSERT has no stamp of its
-- own). The pushing phone marks the row synced with the stale link; the newer
-- server row then wins its next pull.
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
-- Two trigger functions and four BEFORE INSERT OR UPDATE triggers, one on each
-- table. No table, column, policy, grant or index changes.
--
-- Both functions ask one question, whether the visit NEW.vet_visit_id names has
-- deleted_at set, and share these properties:
--   * The WHEN clause (NEW.vet_visit_id IS NOT NULL) keeps the common case, an
--     unlinked row, out of the function entirely. A release (link to NULL), the
--     FK's ON DELETE SET NULL and the cascades never reach them.
--   * An UPDATE that leaves vet_visit_id as it was is never judged. A row
--     linked before the delete (one the delete's own release has not reached
--     yet) still saves its other fields. Nothing is re-validated on an
--     ordinary write, so no stored row can be bricked (C-38).
--   * The upsert. The sync push is INSERT ... ON CONFLICT (id) DO UPDATE, and
--     Postgres fires BEFORE INSERT row triggers on the proposed row before it
--     finds the conflict; EXCLUDED then carries whatever the INSERT arm left in
--     NEW. So the INSERT arm leaves a row this table already holds (by id) to
--     the UPDATE arm, which compares against the stored link. Only a genuinely
--     new row is judged on INSERT.
--   * They run AFTER the same-pet guard on each table. Row triggers of one
--     timing fire in name order, and every name here ends _visit_tombstone_guard,
--     which sorts after trg_<table>_visit_same_pet and trg_vet_documents_pet_scope
--     (byte order). A write that reaches them has already proven, for a
--     signed-in caller, that NEW.pet_id is the caller's pet and the visit is
--     that pet's (109's caller arm). Another account naming someone's visit is
--     refused by that guard's own message before these read anything, so they
--     never tell a stranger whether a visit is deleted (probe cases X stranger*).
--     A RENAME OF EITHER TRIGGER THAT CHANGES THAT ORDER REOPENS THE ORACLE.
--   * The INSERT arm's read of this table by NEW.id adds no oracle: whether the
--     id exists already decides, as it always has, between an INSERT and the
--     conflict's UPDATE (which RLS refuses on another account's row).
--   * SECURITY DEFINER, search_path pinned to '', EXECUTE revoked from PUBLIC,
--     anon and authenticated (the B-520 posture of 109, 113 and 125). DEFINER
--     because under INVOKER the visit lookup is RLS-filtered, and a visit the
--     caller could not see would read as "not deleted": it would fail open
--     (045's finding). TG_TABLE_NAME is one of the tables each is bound to,
--     quoted by %I; values are bound with USING.
--   * Every role, as 125: no Edge Function writes vet_visit_id on these four
--     tables (checked 2026-12-03; report-visit-link writes vet_reports).
--
-- public.refuse_link_to_deleted_visit()  (vet_appointments)
--   Refuses a write that sets or changes the link to a deleted visit. On
--   INSERT, a row this table already holds with that same link passes (the
--   unchanged upsert); any other INSERT naming a deleted visit is refused,
--   which is the stale upsert this file exists for (stored NULL, sent D).
--
-- public.release_link_to_deleted_visit()  (medications, diet_trials, vet_documents)
--   Never refuses. A changed link to a deleted visit is replaced: on UPDATE by
--   the stored link (OLD.vet_visit_id, which may be NULL, a live visit, or a
--   deleted visit the row already named), or by NULL when the same write moves
--   the row to another pet (the stored link is the old pet's visit, and this
--   runs after the same-pet guard, so writing it back would bypass that
--   guard); on the INSERT of a new row by NULL,
--   with updated_at stamped now() so the pushing phone converges (above).
--
-- WHAT THE REFUSED PHONE GETS (bookings only)
-- ------------------------------------------------------------
-- A 23514 with one constant message:
--   'vet_visit_id: a deleted visit cannot be linked'
-- It names nothing from any row (C-31). Until the drain half lands, the client
-- treats 23514 as terminal and quarantines the booking (lib/sync.ts): louder
-- than today's silent re-link, and the server's row, notes included, is kept.
-- The drain half matches this sentence to take the server's row and say the
-- change was not kept. It is stable: change it and that match breaks.
--
-- Where 125 also refuses (a booking still linked to a LIVE visit re-pointed at
-- a deleted one), which message the phone sees depends on the route: a plain
-- UPDATE meets 125's first (its name sorts first); an upsert meets this one
-- first (BEFORE INSERT runs before the conflict's UPDATE). Both are 23514 and
-- both refuse; the drain half matches both sentences.
--
-- BLIND SPOTS, stated (C-38)
-- ------------------------------------------------------------
--   * A link that lands before the visit's tombstone, or in the same instant
--     (the lookup takes no lock and reads the visit before the tombstone
--     commits), is accepted, and the row is left naming the visit once the
--     tombstone lands. The deleting phone's release reaches only rows that
--     phone holds, so a link it never pulled is never released. Filed as
--     CUL-2987 (the server should release links when a visit is tombstoned).
--   * A booking's refusal takes the whole row with it: a stale phone's other
--     edits to that booking are quarantined with the link until the drain half
--     ships (that is the point for the moved notes; it also holds back an
--     unrelated edit sent in the same row).
--   * A released course, trial or document is not announced to the owner.
--     Chosen (ruling A): the link's target is gone and the row is kept.
--   * Three other links to vet_visits are not guarded here, because the visit
--     delete does not untie them, so no stale phone holds a link to re-send:
--     vet_visit_attachments (003: NOT NULL, ON DELETE CASCADE; a photo belongs
--     to its visit); care_acknowledgements (082: insert-only, and its readers
--     check the visit's deleted_at); vet_reports (113: written by the
--     report-visit-link Edge Function, not by the sync push). The probe lists
--     every SET NULL link without a guard, so a new one fails it until judged.
--   * A hard DELETE of the visit: clients hold none since 126; the FK's SET
--     NULL then unlinks, which never reaches these guards.
--   * The primary key is not frozen (125 and 126 state the same): an owner's
--     hand-made request can rename a row's id, then upsert under the old id
--     naming the deleted visit; the INSERT arm then finds no row, so a booking
--     is refused and the others are released. Fails closed. Class: CUL-2933.
--   * The same-pet guards are what stop a link to another pet's visit; these
--     check only deleted_at. The release writes a link after those guards, so
--     it writes only NULL or the stored link of a row that keeps its pet.
--   * The release's INSERT arm asks only whether the id is stored. An upsert
--     that conflicts on ANOTHER unique key (vet_documents' storage_path, 040's
--     active-trial index) with a new id naming a deleted visit clears the
--     conflicting row's link, since EXCLUDED then carries NULL. Only the
--     owner's own row; the client upserts these tables ON CONFLICT (id) alone.
--
-- RLS: unchanged. No new read path: the functions return nothing to the caller
-- but the refusal itself, or the caller's own row as written.
--
-- ------------------------------------------------------------
-- Migration Safety Pre-flight
-- ------------------------------------------------------------
--   Destructive y/n:  n. Two functions and four triggers; no column, row,
--                     policy or grant is dropped, renamed or altered.
--   Backfill:         N/A. The guards fire only on a write that sets or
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
--                     DROP FUNCTION public.release_link_to_deleted_visit();
--                     -- Reopens the stale re-link on all four tables.
-- ============================================================

-- ============================================================
-- Bookings: refuse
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
  -- already holds with this same link is the unchanged case; the conflict's
  -- UPDATE (unchanged, above) finishes it.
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
  'CUL-2968 (128), bound to vet_appointments: refuses a write that sets or changes vet_visit_id to a soft-deleted visit (vet_visits.deleted_at set), for every role. A stale second phone must not tie a booking back to a visit another phone deleted, nor overwrite the notes the delete moved into it. An UPDATE that keeps the stored link is never judged, and an INSERT that is the upsert of a row already holding that id and link passes, so a booking linked before the delete stays writable (C-38). Bound WHEN NEW.vet_visit_id IS NOT NULL. Its trigger sorts after the same-pet guard, so another account is refused there first and this never reveals whether a visit is deleted. SECURITY DEFINER because an RLS-filtered lookup would fail open; search_path pinned to ''''; EXECUTE revoked from PUBLIC/anon/authenticated. The message is a constant that the drain half of CUL-2968 matches on (C-31). Not covered: a link that arrives before the visit''s tombstone (CUL-2987).';

-- ============================================================
-- Courses, trials, documents: release
-- ============================================================
CREATE FUNCTION public.release_link_to_deleted_visit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  stored boolean;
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

  -- The visit is deleted. Keep the write; drop the stale link.
  IF TG_OP = 'UPDATE' THEN
    -- The server's own link stands, whatever it is, while the row stays with
    -- its pet. A write that also moves the row to another pet was judged by the
    -- same-pet guard against the link it SENT; the stored link belongs to the
    -- old pet's visit, and writing it back here, after that guard, would tie
    -- the row to another pet's visit. So a moved row lands released.
    IF NEW.pet_id IS NOT DISTINCT FROM OLD.pet_id THEN
      NEW.vet_visit_id := OLD.vet_visit_id;
    ELSE
      NEW.vet_visit_id := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- INSERT. A row this table already holds (the upsert) is left as sent: the
  -- conflict's UPDATE reaches the UPDATE arm above, which keeps the stored
  -- link. Clearing it here would carry NULL into EXCLUDED and unlink a row
  -- still tied to a live visit.
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I WHERE id = $1)',
                 TG_TABLE_SCHEMA, TG_TABLE_NAME)
    INTO stored
    USING NEW.id;
  IF NOT stored THEN
    -- A new row: land it released, as the delete would have left it. Stamp it
    -- too: only a BEFORE UPDATE trigger moves updated_at, so a new row would
    -- keep the phone's older time, sit below the pushing phone's pull floor and
    -- lose last-write-wins to its synced copy, which still holds the stale
    -- link. now() makes the server's row the newer one, and the phone takes it.
    NEW.vet_visit_id := NULL;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.release_link_to_deleted_visit() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.release_link_to_deleted_visit() FROM anon, authenticated;

COMMENT ON FUNCTION public.release_link_to_deleted_visit() IS
  'CUL-2968 (128, PM ruling A), bound to medications, diet_trials and vet_documents: a write that sets or changes vet_visit_id to a soft-deleted visit lands without that link, for every role. On UPDATE the stored link stands while the row keeps its pet (a row moved to another pet lands released, since this runs after the same-pet guard); a new row lands with vet_visit_id NULL, as the visit delete would have left it, and updated_at stamped now() so the pushing phone''s next pull takes the server''s row. Never refuses, so a row made offline at a visit another phone deleted, or a stale phone''s edit, still reaches the server and the vet report. An UPDATE that keeps the stored link is never judged (C-38). An INSERT naming a row the table already holds is left to the conflict''s UPDATE. Bound WHEN NEW.vet_visit_id IS NOT NULL; its triggers sort after each table''s same-pet guard, so another account is refused there first. SECURITY DEFINER because an RLS-filtered lookup would fail open; search_path pinned to ''''; EXECUTE revoked from PUBLIC/anon/authenticated. Not covered: a link that arrives before the visit''s tombstone (CUL-2987).';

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
  EXECUTE FUNCTION public.release_link_to_deleted_visit();

CREATE TRIGGER trg_diet_trials_visit_tombstone_guard
  BEFORE INSERT OR UPDATE ON public.diet_trials
  FOR EACH ROW
  WHEN (NEW.vet_visit_id IS NOT NULL)
  EXECUTE FUNCTION public.release_link_to_deleted_visit();

CREATE TRIGGER trg_vet_documents_visit_tombstone_guard
  BEFORE INSERT OR UPDATE ON public.vet_documents
  FOR EACH ROW
  WHEN (NEW.vet_visit_id IS NOT NULL)
  EXECUTE FUNCTION public.release_link_to_deleted_visit();

-- ============================================================
-- VERIFY (run after apply)
-- ------------------------------------------------------------
-- 1. Four triggers bound, enabled, each after its table's same-pet guard, and
--    nothing else BEFORE them that rewrites the link:
--    SELECT c.relname, t.tgname, t.tgenabled, t.tgfoid::regproc FROM pg_trigger t
--      JOIN pg_class c ON c.oid = t.tgrelid
--     WHERE NOT t.tgisinternal
--       AND c.relname IN ('vet_appointments','medications','diet_trials','vet_documents')
--     ORDER BY c.relname, t.tgname COLLATE "C";
--    -- expect: per table, the same-pet guard (or _pet_scope) listed before
--    -- _visit_tombstone_guard, all 'O'; vet_appointments on refuse_link_...,
--    -- the other three on release_link_...
-- 2. Posture: definer, pinned, no client EXECUTE:
--    SELECT proname, prosecdef, proconfig,
--           has_function_privilege('anon', oid, 'EXECUTE') AS anon,
--           has_function_privilege('authenticated', oid, 'EXECUTE') AS authed
--      FROM pg_proc WHERE pronamespace = 'public'::regnamespace
--       AND proname IN ('refuse_link_to_deleted_visit', 'release_link_to_deleted_visit');
--    -- expect: both t {search_path=""} f f
-- 3. get_advisors (security + performance): nothing new naming either function.
-- ============================================================
