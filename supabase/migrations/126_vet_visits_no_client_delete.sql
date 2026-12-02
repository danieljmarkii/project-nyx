-- ============================================================
-- Migration 126: no client removes a vet_visits row outright (CUL-2933, row 10a
--   of "Vet visits: the visit can be corrected")
-- See: 124_vet_visits_questions.sql (the guard this closes the door beside);
--      066_vet_appointments.sql (the three-policy shape, imported);
--      125 (the blind spot it states from the booking's side).
-- ============================================================
--
-- WHY
-- ------------------------------------------------------------
-- 124 refuses vet_visits.deleted_at going from a time back to NULL: a deleted
-- visit's "talked about" answers must not quiet Home again. That guard is a
-- BEFORE UPDATE trigger. vet_visits_owner was still 001's FOR ALL policy, so an
-- owner's request could DELETE the row and INSERT the same id with deleted_at
-- NULL. Neither statement is an UPDATE, so 124 never fired and the visit was
-- live again. The same DELETE, aimed at a live visit, unlinked its booking
-- through the FK (ON DELETE SET NULL) behind 125's second guard.
--
-- No shipped path issues a DELETE on vet_visits; it took a hand-made request
-- against the owner's own record. The PM ruled option 1 on 2026-12-01
-- (CUL-2933): take the client DELETE away, as 066 did for vet_appointments.
--
-- WHAT THIS CHANGES
-- ------------------------------------------------------------
-- One policy becomes three. vet_visits_owner (FOR ALL) is replaced by
-- vet_visits_owner_select, _insert and _update, with 001's predicate unchanged
-- (in 066's (select auth.uid()) form, which Postgres evaluates once per
-- statement). No DELETE policy is created, so under RLS a client DELETE
-- matches no row: it returns zero rows, not an error.
--
-- No table, column, trigger, grant, index or row changes. One function comment
-- is rewritten, because 124's said this route was not covered.
--
-- ORDER. The three policies are created BEFORE the old one is dropped.
-- Permissive policies OR together, so between any two statements the table
-- answers exactly as it did before or as it will after; there is no moment
-- with no policy (which would refuse every sync push), whether or not the
-- file is applied inside a transaction.
--
-- WHAT STILL REMOVES A ROW
-- ------------------------------------------------------------
-- The account deletion and nothing else. delete-account removes the auth user;
-- pets go by FK cascade and visits by vet_visits_pet_id_fkey ON DELETE CASCADE.
-- Foreign-key actions are not subject to row-level security, so the cascades
-- do not pass through any policy here. The service role bypasses RLS.
-- Clients have held no DELETE on pets since 116.
--
-- Checked before writing this (2026-12-02): no client code calls .delete() on
-- vet_visits; no Edge Function deletes from it; in production's catalog no
-- function body and no cron job does; the sync push is an upsert, which needs
-- SELECT, INSERT and UPDATE and keeps all three.
--
-- A CONDITION THIS PUTS ON THE VISIT DELETE (row 10, CUL-2826)
-- ------------------------------------------------------------
-- A visit can now leave only by its tombstone (deleted_at). 125's second guard
-- lets a booking be unlinked only once its visit is soft deleted or gone, and
-- "gone" is no longer something a client can cause. So the visit's tombstone
-- must reach the server before its booking's unlink does.
--
-- BLIND SPOTS, stated (C-38)
-- ------------------------------------------------------------
--   * The primary key is not frozen. An owner's hand-made request can UPDATE a
--     deleted visit's id to a new value and then INSERT a fresh row under the
--     old id: that id is live again, though it is a new row and the deleted one
--     stays deleted under its new id. 125 states the same route on bookings.
--     Own rows only; no shipped path renames an id. A key freeze is a separate
--     ruling. The probe holds this case as OPEN so a later fix must flip it.
--   * anon and authenticated keep their table-level DELETE and TRUNCATE grants
--     (the project's default ACL), as on vet_appointments. DELETE is refused by
--     RLS for want of a policy. TRUNCATE is not subject to RLS and is not
--     row-scoped: TRUNCATE ... CASCADE would empty vet_visits and the seven
--     tables that reference it, for every account. PostgREST exposes no
--     TRUNCATE and no function callable by a client issues one, so no API
--     route reaches it. It predates this file and is the same on every table
--     holding the default grants (116 revoked it on pets only); filed as its
--     own class from CUL-2933.
--   * A client DELETE now fails QUIETLY: zero rows, no error. A caller that
--     hard-deleted a visit would believe it gone while it stayed live. Nothing
--     does; row 10 must delete by tombstone and should guard against
--     .from('vet_visits').delete().
--   * A policy binds clients only. The service role and the table owner can
--     still DELETE; nothing server-side does, outside the account cascade.
--   * events, diet_trial_foods and feeding_arrangements are soft-deleted tables
--     that still carry a FOR ALL owner policy. None has a "deleted stays
--     deleted" guard, so this revive route does not exist on them. Not changed
--     here; surveyed on CUL-2933.
--
-- ------------------------------------------------------------
-- Migration Safety Pre-flight
-- ------------------------------------------------------------
--   Destructive y/n:  n. A policy is replaced; no column, row, trigger or
--                     grant is dropped, renamed or altered.
--   Backfill:         N/A. A policy holds no data and judges no stored row.
--   Pre-apply read:   SELECT policyname, cmd FROM pg_policies
--                       WHERE schemaname = 'public' AND tablename = 'vet_visits';
--                     -- expect exactly one row: vet_visits_owner | ALL.
--                     -- Anything else: STOP, the file assumes that state.
--   Lock:             CREATE / DROP POLICY take ACCESS EXCLUSIVE on vet_visits
--                     for the catalog change only. No rewrite, no scan. The
--                     file sets no lock_timeout: if the apply does not return
--                     at once, a long reader holds the table and sync pushes
--                     queue behind this; cancel the apply and retry.
--   Rollback plan:    CREATE POLICY "vet_visits_owner" ON public.vet_visits
--                       FOR ALL USING (
--                         pet_id IN (SELECT id FROM pets WHERE user_id = auth.uid())
--                       );
--                     DROP POLICY "vet_visits_owner_update" ON public.vet_visits;
--                     DROP POLICY "vet_visits_owner_insert" ON public.vet_visits;
--                     DROP POLICY "vet_visits_owner_select" ON public.vet_visits;
--                     -- and restore 124's COMMENT ON FUNCTION text from that file.
--                     -- Same order rule: create before drop. Reopens the route.
-- ============================================================

-- USING gates which rows a client may touch; WITH CHECK gates what they may
-- become. 001's FOR ALL reused its USING as the check, so these three say
-- nothing the old policy did not, minus DELETE.
CREATE POLICY "vet_visits_owner_select" ON public.vet_visits
  FOR SELECT USING (
    pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid()))
  );

CREATE POLICY "vet_visits_owner_insert" ON public.vet_visits
  FOR INSERT WITH CHECK (
    pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid()))
  );

CREATE POLICY "vet_visits_owner_update" ON public.vet_visits
  FOR UPDATE USING (
    pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid()))
  )
  WITH CHECK (
    pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid()))
  );

-- DELETE: deliberately NOT created (CUL-2933). A visit is removed by its
-- tombstone; the row leaves with the account.

-- No IF EXISTS: if the old policy is not there, production is not in the state
-- this file was written against, and that should stop the apply.
DROP POLICY "vet_visits_owner" ON public.vet_visits;

COMMENT ON FUNCTION public.vet_visits_deleted_stays_deleted() IS
  'CUL-2931 CV-03.5: refuses vet_visits.deleted_at going from a time back to NULL, for every role. A second phone''s stale whole-row save must not restore a deleted visit, whose "talked about" answers would then quiet Home again. Fires only on that transition (the trigger''s WHEN), so a deleted row stays writable otherwise. Reads no other row; the message is a constant. DELETE then INSERT of the same id is closed for clients by migration 126 (no DELETE policy on vet_visits, CUL-2933). Not covered: an id rename followed by an INSERT under the old id.';

-- ============================================================
-- VERIFY (run after apply)
-- ------------------------------------------------------------
-- 1. Three policies, no DELETE and no ALL:
--    SELECT policyname, cmd, roles, qual, with_check FROM pg_policies
--    WHERE schemaname = 'public' AND tablename = 'vet_visits' ORDER BY policyname;
--    -- expect: vet_visits_owner_insert | INSERT | {public} | NULL  | <predicate>
--    --         vet_visits_owner_select | SELECT | {public} | <predicate> | NULL
--    --         vet_visits_owner_update | UPDATE | {public} | <predicate> | <predicate>
-- 2. RLS is still on and still not forced:
--    SELECT relrowsecurity, relforcerowsecurity FROM pg_class
--    WHERE oid = 'public.vet_visits'::regclass;
--    -- expect: t | f
-- 3. The triggers are untouched:
--    SELECT tgname, tgenabled FROM pg_trigger
--    WHERE tgrelid = 'public.vet_visits'::regclass AND NOT tgisinternal ORDER BY tgname;
--    -- expect: trg_vet_visits_deleted_stays_deleted, trg_vet_visits_pet_immutable,
--    --         trg_vet_visits_updated_at, all 'O'
-- 4. get_advisors (security + performance): nothing new naming vet_visits.
-- ============================================================
