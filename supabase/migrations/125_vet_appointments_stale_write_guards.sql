-- ============================================================
-- Migration 125: a deleted booking is not restored, and a logged booking keeps
--   its visit (CUL-2939, row 08a of "Vet visits: the visit can be corrected")
-- See: docs/nyx-vet-visits-requirements.md §4.5 (CV-08, CV-10.4, CV-10.7);
--      124_vet_visits_questions.sql (the first guard's shape, imported);
--      109 and 113 (the second guard's posture); 066 (the table).
-- ============================================================
--
-- WHY
-- ------------------------------------------------------------
-- vet_appointments is whole-row last-write-wins: the phone's push sends every
-- column and the server takes the last one. A phone that has not caught up
-- therefore overwrites what another phone just did, and nothing refused it:
--
--   * Phone 2 logs the visit (the booking's vet_visit_id is set). Phone 1, not
--     caught up, edits or cancels the booking, or moves it to another pet. Its
--     row carries vet_visit_id NULL, so the visit loses its booking and the
--     questions that live on it. The edit and cancel forms are live today.
--   * Phone 1 moves a booking to another pet (the old row is tombstoned, CV-08).
--     Phone 2 holds an unsynced edit to the old row. Its push carries
--     deleted_at NULL, so the booking is live again, under both pets.
--
-- The PM ruled the server's half on 2026-11-30 (Option 1 on CUL-2824) and the
-- plan on 2026-12-01 (CUL-2939). The phone's half, what the refused phone then
-- shows and says, is CUL-2940.
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
-- Two trigger functions and two BEFORE UPDATE triggers on vet_appointments. No
-- table, column, policy, grant or index changes.
--
-- GUARD 1: trg_vet_appointments_deleted_stays_deleted
--   deleted_at never goes from a time back to NULL. 124's guard for vet_visits,
--   imported as is:
--   * It reads no other row; the message is a constant (C-31).
--   * It fires only on that one transition (the WHEN clause), so a deleted row
--     stays writable for everything else and its deletion time can move (C-38).
--   * It refuses every role. Nothing server-side restores a booking (no Edge
--     Function writes vet_appointments) and the app has no restore control: a
--     move to another pet is confirmed once and has no Undo.
--   * SECURITY INVOKER: it needs no read beyond its own row.
--
-- GUARD 2: trg_vet_appointments_logged_keeps_visit
--   While the visit a booking is STORED as logged to is live, a write cannot
--   change that link (to NULL or to another visit) and cannot tombstone the
--   booking (deleted_at from NULL to a time).
--   * It asks the visit, not the caller. Once the visit is soft deleted
--     (vet_visits.deleted_at set) or gone, the booking may be unlinked,
--     re-linked or tombstoned. That is how the visit delete passes (CV-10.4:
--     the booking returns to "Waiting on you"), with no flag, RPC or role
--     exemption, and it is how the FK's ON DELETE SET NULL and the pets and
--     account cascades pass: by the time the booking is updated the visit row
--     is already gone. 124 holds a deleted visit deleted, so a stale phone
--     cannot reopen this door by restoring the visit.
--   * Any change of the link, not only a change to NULL (PM, 2026-12-01). A
--     stale phone that logs the same booking again would otherwise re-point it
--     to the second visit and leave the first without its booking: first wins
--     (CV-05.8's rule).
--   * It fires only on those transitions (the WHEN clause), so a logged
--     booking stays writable for every other column: its questions are ticked
--     and answered after the visit (CV-04). Nothing is re-validated on an
--     ordinary write, so no stored row can be bricked by it (C-38).
--   * It refuses every role, as guard 1 does and for the same reason.
--   * SECURITY DEFINER, search_path pinned to '', EXECUTE revoked from PUBLIC,
--     anon and authenticated (the B-520 posture of 109 and 113). DEFINER
--     because under INVOKER the lookup is RLS-filtered, and a visit the caller
--     could not see would read as "not live" and let the write through: it
--     would fail open (045's finding). It reads one fact, whether the stored
--     visit is live, and puts nothing into the message, which is a constant
--     (C-31). Another account never reaches it: RLS filters its UPDATE to zero
--     rows, and refuses its upsert on the conflicting row, before any UPDATE
--     trigger runs (probe cases).
--
-- WHAT THE REFUSED PHONE GETS
-- ------------------------------------------------------------
-- A 23514 with one of two constant messages. The client treats 23514 as
-- terminal and quarantines the row (lib/sync.ts); CUL-2940 matches on these
-- messages to drop the stale edit and say so instead. They are stable: change
-- one and that match breaks.
--   'vet_appointments: a deleted booking is not restored'
--   'vet_appointments: a logged booking keeps its visit'
--
-- A CONDITION THIS PUTS ON THE VISIT DELETE (row 10)
-- ------------------------------------------------------------
-- The visit's tombstone must reach the server before the booking's unlink is
-- pushed. The drain pushes visits first, but a visit push that fails followed
-- by a booking push that does not would be a terminal refusal of a write the
-- owner meant. Row 10 holds the booking behind the visit's deletion, as
-- visitLandedSql holds a link behind its visit.
--
-- BLIND SPOTS, stated (C-38)
-- ------------------------------------------------------------
--   * A stale move of a LOGGED booking: the old row's tombstone is refused
--     here, but the move's new row under the second pet is a plain INSERT that
--     names nothing of the old one, and it lands. The server cannot tie the
--     two. CUL-2940 and the move's own writer own it.
--   * cancelled_at set on a logged booking that keeps its link is not refused.
--     No shipped path sends it: the client's cancel refuses a logged row, and a
--     stale cancel carries a NULL link, which guard 2 does refuse.
--   * A hard DELETE of the visit by its owner (001's FOR ALL policy allows it)
--     unlinks the booking through the FK. No shipped path hard-deletes a visit.
--   * The reverse of the first: the move lands, then a stale phone logs a
--     visit from the old, now tombstoned booking. Guard 1 refuses the booking's
--     write, but the visit is its own row and lands under the first pet with
--     no booking, while the moved booking stays open under the second.
--     CUL-2940 and the move's writer own it too.
--   * A fresh INSERT under a booking's old id is not an UPDATE of it. Clients
--     hold no DELETE on this table (066), but nothing freezes the primary key,
--     so an owner's hand-made call can rename a row's id and then insert under
--     the old one: a deleted booking's id is live again, or a logged booking's
--     id names an unlinked row. No shipped path renames an id, and it reaches
--     only the caller's own rows. The class (a tombstone side-stepped by a
--     write that is not an UPDATE of the row) is CUL-2933.
--   * The link's target is checked by 066/109's same-pet guard, not here.
--
-- RLS: unchanged. No new read path: guard 2's one lookup returns nothing to
-- the caller but the refusal itself.
--
-- ------------------------------------------------------------
-- Migration Safety Pre-flight
-- ------------------------------------------------------------
--   Destructive y/n:  n. Two functions and two triggers; no column, row,
--                     policy or grant is dropped, renamed or altered.
--   Backfill:         N/A. Both guards fire on a transition, so no stored row
--                     can violate them.
--   Pre-apply read:   SELECT count(*) FROM public.vet_appointments
--                       WHERE deleted_at IS NOT NULL;
--                     -- expect 0: nothing on main writes the column yet. A
--                     -- non-zero count is not a blocker, only a surprise to
--                     -- look at before applying.
--   Lock:             CREATE TRIGGER takes SHARE ROW EXCLUSIVE on
--                     vet_appointments for the catalog change only. A small
--                     table; no rewrite, no scan.
--   Rollback plan:    DROP TRIGGER trg_vet_appointments_logged_keeps_visit ON public.vet_appointments;
--                     DROP TRIGGER trg_vet_appointments_deleted_stays_deleted ON public.vet_appointments;
--                     DROP FUNCTION public.vet_appointments_logged_keeps_visit();
--                     DROP FUNCTION public.vet_appointments_deleted_stays_deleted();
-- ============================================================

-- ============================================================
-- Guard 1: a deleted booking is not restored
-- ============================================================
CREATE FUNCTION public.vet_appointments_deleted_stays_deleted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  -- A constant: no value from this row or any other (C-31).
  RAISE EXCEPTION 'vet_appointments: a deleted booking is not restored'
    USING ERRCODE = 'check_violation';
END;
$$;

REVOKE ALL ON FUNCTION public.vet_appointments_deleted_stays_deleted() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vet_appointments_deleted_stays_deleted() FROM anon, authenticated;

COMMENT ON FUNCTION public.vet_appointments_deleted_stays_deleted() IS
  'CUL-2939 (125): refuses vet_appointments.deleted_at going from a time back to NULL, for every role. A second phone''s stale whole-row save must not bring back a booking that was moved to another pet. 124''s vet_visits guard, imported. Fires only on that transition (the trigger''s WHEN), so a deleted row stays writable otherwise. SECURITY INVOKER, reads no other row; the message is a constant that CUL-2940 matches on. Not covered: DELETE then INSERT of the same id (clients hold no DELETE).';

CREATE TRIGGER trg_vet_appointments_deleted_stays_deleted
  BEFORE UPDATE ON public.vet_appointments
  FOR EACH ROW
  WHEN (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL)
  EXECUTE FUNCTION public.vet_appointments_deleted_stays_deleted();

-- ============================================================
-- Guard 2: a logged booking keeps its visit
-- ============================================================
CREATE FUNCTION public.vet_appointments_logged_keeps_visit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- The WHEN clause has already established that the stored link is set and
  -- that this write changes it or tombstones the booking. The one question
  -- left is whether the visit it is stored against is live. A visit that is
  -- soft deleted, or gone (the FK's SET NULL, a cascade), releases the booking.
  IF EXISTS (
       SELECT 1 FROM public.vet_visits v
        WHERE v.id = OLD.vet_visit_id
          AND v.deleted_at IS NULL
     ) THEN
    -- A constant: no value from this row or the visit's (C-31).
    RAISE EXCEPTION 'vet_appointments: a logged booking keeps its visit'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.vet_appointments_logged_keeps_visit() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vet_appointments_logged_keeps_visit() FROM anon, authenticated;

COMMENT ON FUNCTION public.vet_appointments_logged_keeps_visit() IS
  'CUL-2939 (125): while the visit a booking is stored as logged to is live (vet_visits.deleted_at IS NULL), refuses a write that changes vet_appointments.vet_visit_id (to NULL or another visit) or takes deleted_at from NULL to a time, for every role. A stale phone''s whole-row save must not strip a logged visit of its booking. A soft-deleted or absent visit releases the booking, which is how the visit delete (CV-10.4), the FK''s SET NULL and the cascades pass. Fires only on those transitions (the trigger''s WHEN), so a logged booking stays writable otherwise (C-38). SECURITY DEFINER because an RLS-filtered lookup would fail open; search_path pinned to ''''; EXECUTE revoked from PUBLIC/anon/authenticated. Reads only whether the stored visit is live; the message is a constant that CUL-2940 matches on (C-31). Not covered: a stale move''s new row under another pet (an INSERT); cancelled_at set with the link kept.';

CREATE TRIGGER trg_vet_appointments_logged_keeps_visit
  BEFORE UPDATE ON public.vet_appointments
  FOR EACH ROW
  WHEN (
    OLD.vet_visit_id IS NOT NULL
    AND (
      NEW.vet_visit_id IS DISTINCT FROM OLD.vet_visit_id
      OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
    )
  )
  EXECUTE FUNCTION public.vet_appointments_logged_keeps_visit();

-- ============================================================
-- VERIFY (run after apply)
-- ------------------------------------------------------------
-- 1. Both triggers are bound and enabled:
--    SELECT tgname, tgenabled FROM pg_trigger
--    WHERE tgrelid = 'public.vet_appointments'::regclass AND NOT tgisinternal
--      AND tgname IN ('trg_vet_appointments_deleted_stays_deleted',
--                     'trg_vet_appointments_logged_keeps_visit');
--    -- expect: two rows, tgenabled 'O'
-- 2. Posture: guard 1 invoker, guard 2 definer, both pinned, no client EXECUTE:
--    SELECT proname, prosecdef, proconfig,
--           has_function_privilege('anon', oid, 'EXECUTE') AS anon,
--           has_function_privilege('authenticated', oid, 'EXECUTE') AS authed
--    FROM pg_proc WHERE pronamespace = 'public'::regnamespace
--      AND proname IN ('vet_appointments_deleted_stays_deleted',
--                      'vet_appointments_logged_keeps_visit');
--    -- expect: deleted_stays_deleted f {search_path=""} f f
--    --         logged_keeps_visit    t {search_path=""} f f
-- 3. No policy changed:
--    SELECT policyname FROM pg_policies WHERE tablename = 'vet_appointments';
--    -- expect: the same three as before apply (select, insert, update)
-- 4. get_advisors (security + performance): nothing new naming either function.
-- ============================================================
