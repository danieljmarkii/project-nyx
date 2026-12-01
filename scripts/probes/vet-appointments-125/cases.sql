-- Probe cases for migration 125 (CUL-2939). Runs after 113's bootstrap.sql,
-- 110, 113, 124 and 125. Every case runs in its own subtransaction and is
-- rolled back, so cases never depend on each other; the seed below is the only
-- shared state. Each records the SQLSTATE it got against the one it wants; the
-- run fails on any mismatch. Labels start G1 (a deleted booking is not
-- restored), G2 (a logged booking keeps its visit) or X (neither guard's own
-- refusal), and the message check at the end reads them.

CREATE TABLE probe_results (n serial, label text, who text, want text, got text, msg text);

-- who: 'postgres', 'service_role' (no user), 'authenticated' (with sub), 'anon'.
-- A statement that succeeds is rolled back by a sentinel. `changed` is how many
-- rows the statement touched, for the cases where RLS filters instead of refusing.
CREATE FUNCTION probe(label text, who text, sub uuid, stmt text, want text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  got text;
  m   text;
  n   bigint;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(sub::text, ''), true);
    IF who <> 'postgres' THEN
      EXECUTE format('SET LOCAL ROLE %I', who);
    END IF;
    EXECUTE stmt;
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE EXCEPTION 'probe_ok %', n;
  EXCEPTION WHEN others THEN
    IF SQLERRM LIKE 'probe_ok %' THEN got := 'ok:' || split_part(SQLERRM, ' ', 2); m := '';
    ELSE got := SQLSTATE; m := SQLERRM; END IF;
  END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO probe_results (label, who, want, got, msg) VALUES (label, who, want, got, m);
END;
$$;

-- Account A holds one pet with three visits (two live, one deleted) and five
-- bookings. Account B holds one pet with a logged booking and a deleted one.
--   ...0b01  open: no visit, live
--   ...0b02  logged to the live visit ...011e
--   ...0b03  logged to the DELETED visit ...0dea (the visit delete's first half)
--   ...0b04  deleted (moved to another pet), never logged
--   ...0b05  logged to the live visit ...011e, and deleted
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001'), ('bbbbbbbb-0000-4000-8000-000000000002'),
  ('cccccccc-0000-4000-8000-000000000003');  -- holds no pet (C-31's probe shape)
INSERT INTO public.pets (id, user_id) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.vet_visits (id, pet_id, deleted_at) VALUES
  ('aaaaaaaa-1111-4000-8000-00000000011e', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL),
  ('aaaaaaaa-1111-4000-8000-00000000022e', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL),
  ('aaaaaaaa-1111-4000-8000-000000000dea', 'aaaaaaaa-0000-4000-8000-0000000000a1', '2026-11-14T09:00:00Z'),
  ('bbbbbbbb-1111-4000-8000-00000000011e', 'bbbbbbbb-0000-4000-8000-0000000000b1', NULL);
INSERT INTO public.vet_appointments (id, pet_id, reason, vet_visit_id, deleted_at) VALUES
  ('aaaaaaaa-2222-4000-8000-000000000b01', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'open',   NULL, NULL),
  ('aaaaaaaa-2222-4000-8000-000000000b02', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'logged', 'aaaaaaaa-1111-4000-8000-00000000011e', NULL),
  ('aaaaaaaa-2222-4000-8000-000000000b03', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'freed',  'aaaaaaaa-1111-4000-8000-000000000dea', NULL),
  ('aaaaaaaa-2222-4000-8000-000000000b04', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'moved',  NULL, '2026-11-20T09:00:00Z'),
  ('aaaaaaaa-2222-4000-8000-000000000b05', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'both',   'aaaaaaaa-1111-4000-8000-00000000011e', '2026-11-20T09:00:00Z'),
  ('bbbbbbbb-2222-4000-8000-000000000b02', 'bbbbbbbb-0000-4000-8000-0000000000b1', 'logged', 'bbbbbbbb-1111-4000-8000-00000000011e', NULL),
  ('bbbbbbbb-2222-4000-8000-000000000b04', 'bbbbbbbb-0000-4000-8000-0000000000b1', 'moved',  NULL, '2026-11-20T09:00:00Z');

\o /dev/null
\set A '''aaaaaaaa-0000-4000-8000-000000000001'''
\set B '''bbbbbbbb-0000-4000-8000-000000000002'''
\set C '''cccccccc-0000-4000-8000-000000000003'''

-- ── G1: a deleted booking is not restored ────────────────────────────────────
SELECT probe('X owner deletes an open booking (the move''s tombstone)', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET deleted_at = now() WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b01'$$, 'ok:1');
SELECT probe('G1 owner restores a deleted booking: refused', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET deleted_at = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b04'$$, '23514');
SELECT probe('G1 the whole-row upsert a stale phone sends (deleted_at NULL): refused', 'authenticated', :A,
  $$INSERT INTO public.vet_appointments (id, pet_id, reason, vet_visit_id, deleted_at)
    VALUES ('aaaaaaaa-2222-4000-8000-000000000b04', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'stale edit', NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, reason = EXCLUDED.reason,
      vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at$$, '23514');
SELECT probe('X an upsert that re-sends the tombstone lands, still deleted', 'authenticated', :A,
  $q$DO $do$ BEGIN
      INSERT INTO public.vet_appointments (id, pet_id, reason, vet_visit_id, deleted_at)
      VALUES ('aaaaaaaa-2222-4000-8000-000000000b04', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'edited', NULL, '2026-11-20T09:00:00Z')
      ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, reason = EXCLUDED.reason,
        vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at;
      IF NOT EXISTS (SELECT 1 FROM public.vet_appointments WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b04' AND deleted_at IS NOT NULL AND reason = 'edited') THEN
        RAISE EXCEPTION 'restored or not written';
      END IF;
    END $do$$q$, 'ok:0');
SELECT probe('X a deleted booking stays writable otherwise (C-38)', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET reason = 'x' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b04'$$, 'ok:1');
SELECT probe('X its deletion time can move', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET deleted_at = '2026-11-21T09:00:00Z' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b04'$$, 'ok:1');
SELECT probe('X a live booking written with deleted_at NULL is untouched by the guard', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET deleted_at = NULL, reason = 'x' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b01'$$, 'ok:1');
SELECT probe('G1 the service role cannot restore either', 'service_role', NULL,
  $$UPDATE public.vet_appointments SET deleted_at = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b04'$$, '23514');
SELECT probe('G1 nor the migration owner', 'postgres', NULL,
  $$UPDATE public.vet_appointments SET deleted_at = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b04'$$, '23514');
SELECT probe('G1 a deleted booking logged to a live visit is not restored', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET deleted_at = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b05'$$, '23514');

-- ── G2: a logged booking keeps its visit ─────────────────────────────────────
-- The instance live on main: a phone that has not pulled the visit edits or
-- cancels the booking, and its whole-row push carries a NULL link.
SELECT probe('G2 the whole-row upsert a stale phone sends (link NULL): refused', 'authenticated', :A,
  $$INSERT INTO public.vet_appointments (id, pet_id, reason, vet_visit_id, deleted_at)
    VALUES ('aaaaaaaa-2222-4000-8000-000000000b02', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'stale edit', NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, reason = EXCLUDED.reason,
      vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at$$, '23514');
SELECT probe('G2 owner clears a live link: refused', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02'$$, '23514');
SELECT probe('G2 owner re-points a live link to another live visit: refused (first wins)', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET vet_visit_id = 'aaaaaaaa-1111-4000-8000-00000000022e' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02'$$, '23514');
SELECT probe('G2 owner tombstones a logged booking, link kept: refused', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET deleted_at = now() WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02'$$, '23514');
SELECT probe('G2 a stale move''s tombstone (link NULL and deleted): refused', 'authenticated', :A,
  $$INSERT INTO public.vet_appointments (id, pet_id, reason, vet_visit_id, deleted_at)
    VALUES ('aaaaaaaa-2222-4000-8000-000000000b02', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'logged', NULL, now())
    ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, reason = EXCLUDED.reason,
      vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at$$, '23514');
SELECT probe('G2 the service role cannot clear a live link either', 'service_role', NULL,
  $$UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02'$$, '23514');
SELECT probe('G2 nor the migration owner', 'postgres', NULL,
  $$UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02'$$, '23514');
SELECT probe('G2 a deleted booking logged to a live visit keeps its link too', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b05'$$, '23514');

-- What must still pass on a logged booking (C-38: the transition, never the row).
SELECT probe('X a caught-up phone''s whole-row upsert (link re-sent) lands', 'authenticated', :A,
  $q$DO $do$ BEGIN
      INSERT INTO public.vet_appointments (id, pet_id, reason, vet_visit_id, deleted_at)
      VALUES ('aaaaaaaa-2222-4000-8000-000000000b02', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'answered', 'aaaaaaaa-1111-4000-8000-00000000011e', NULL)
      ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, reason = EXCLUDED.reason,
        vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at;
      IF NOT EXISTS (SELECT 1 FROM public.vet_appointments WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02' AND reason = 'answered') THEN
        RAISE EXCEPTION 'not written';
      END IF;
    END $do$$q$, 'ok:0');
SELECT probe('X a logged booking stays writable otherwise', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET reason = 'x' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02'$$, 'ok:1');
SELECT probe('X a logged, deleted booking stays writable and its deletion time can move', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET reason = 'x', deleted_at = '2026-11-21T09:00:00Z' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b05'$$, 'ok:1');
SELECT probe('X logging an open booking (NULL to a visit) is untouched by the guard', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET vet_visit_id = 'aaaaaaaa-1111-4000-8000-00000000022e' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b01'$$, 'ok:1');

-- The visit delete (CV-10.4): a deleted visit releases its booking.
SELECT probe('X a deleted visit''s booking can be unlinked', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b03'$$, 'ok:1');
SELECT probe('X a deleted visit''s booking can be logged again to a new visit', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET vet_visit_id = 'aaaaaaaa-1111-4000-8000-00000000022e' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b03'$$, 'ok:1');
SELECT probe('X a deleted visit''s booking can be moved (tombstoned)', 'authenticated', :A,
  $$UPDATE public.vet_appointments SET vet_visit_id = NULL, deleted_at = now() WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b03'$$, 'ok:1');
SELECT probe('X the visit delete in its order: visit tombstone, then the booking''s unlink', 'authenticated', :A,
  $q$DO $do$ BEGIN
      UPDATE public.vet_visits SET deleted_at = now() WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e';
      INSERT INTO public.vet_appointments (id, pet_id, reason, vet_visit_id, deleted_at)
      VALUES ('aaaaaaaa-2222-4000-8000-000000000b02', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'logged', NULL, NULL)
      ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, reason = EXCLUDED.reason,
        vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at;
      IF NOT EXISTS (SELECT 1 FROM public.vet_appointments WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02' AND vet_visit_id IS NULL AND deleted_at IS NULL) THEN
        RAISE EXCEPTION 'the booking did not return';
      END IF;
    END $do$$q$, 'ok:0');
-- The condition on row 10, pinned: out of order is a refusal, so the client
-- must hold the booking behind the visit's deletion.
SELECT probe('G2 the visit delete out of order (unlink before the visit''s tombstone): refused', 'authenticated', :A,
  $q$DO $do$ BEGIN
      UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02';
      UPDATE public.vet_visits SET deleted_at = now() WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e';
    END $do$$q$, '23514');
-- 124 keeps the door shut: the visit cannot be restored to re-arm a stale clear.
SELECT probe('X a deleted visit is not restored (124), so a released booking stays released', 'authenticated', :A,
  $$UPDATE public.vet_visits SET deleted_at = NULL WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, '23514');

-- Hard deletes: the visit is gone by the time the FK's SET NULL updates the booking.
SELECT probe('X an owner''s hard delete of the visit unlinks its booking through the FK', 'authenticated', :A,
  $q$DO $do$ BEGIN
      DELETE FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e';
      IF EXISTS (SELECT 1 FROM public.vet_appointments WHERE id IN ('aaaaaaaa-2222-4000-8000-000000000b02', 'aaaaaaaa-2222-4000-8000-000000000b05') AND vet_visit_id IS NOT NULL) THEN
        RAISE EXCEPTION 'still linked';
      END IF;
    END $do$$q$, 'ok:0');
SELECT probe('X deleting the pet cascades over logged and deleted bookings', 'postgres', NULL,
  $$DELETE FROM public.pets WHERE id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$$, 'ok:1');
SELECT probe('X deleting the account cascades over them (the service role, as delete-account does)', 'service_role', NULL,
  $$DELETE FROM auth.users WHERE id = 'aaaaaaaa-0000-4000-8000-000000000001'$$, 'ok:1');

-- ── No oracle: another account learns nothing from either guard ──────────────
-- Aimed at a victim's logged booking, her released one and her deleted one, a
-- stranger's write must answer alike: an UPDATE is filtered to zero rows, and
-- an upsert is refused on the conflicting row before any UPDATE trigger runs.
SELECT probe('X stranger UPDATE clears the link, victim logged booking', 'authenticated', :B,
  $$UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02'$$, 'ok:0');
SELECT probe('X stranger UPDATE clears the link, victim released booking', 'authenticated', :B,
  $$UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b03'$$, 'ok:0');
SELECT probe('X stranger UPDATE restores, victim deleted booking', 'authenticated', :B,
  $$UPDATE public.vet_appointments SET deleted_at = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b04'$$, 'ok:0');
SELECT probe('X stranger UPDATE tombstones, victim logged booking', 'authenticated', :B,
  $$UPDATE public.vet_appointments SET deleted_at = now() WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02'$$, 'ok:0');
SELECT probe('X stranger upsert naming own pet, victim logged booking', 'authenticated', :B,
  $$INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id, deleted_at)
    VALUES ('aaaaaaaa-2222-4000-8000-000000000b02', 'bbbbbbbb-0000-4000-8000-0000000000b1', NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at$$, '42501');
SELECT probe('X stranger upsert naming own pet, victim released booking', 'authenticated', :B,
  $$INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id, deleted_at)
    VALUES ('aaaaaaaa-2222-4000-8000-000000000b03', 'bbbbbbbb-0000-4000-8000-0000000000b1', NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at$$, '42501');
SELECT probe('X stranger upsert naming own pet, victim deleted booking', 'authenticated', :B,
  $$INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id, deleted_at)
    VALUES ('aaaaaaaa-2222-4000-8000-000000000b04', 'bbbbbbbb-0000-4000-8000-0000000000b1', NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at$$, '42501');
SELECT probe('X stranger upsert naming the victim''s pet, victim logged booking', 'authenticated', :B,
  $$INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id, deleted_at)
    VALUES ('aaaaaaaa-2222-4000-8000-000000000b02', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at$$, '42501');
SELECT probe('X stranger upsert naming the victim''s pet, victim released booking', 'authenticated', :B,
  $$INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id, deleted_at)
    VALUES ('aaaaaaaa-2222-4000-8000-000000000b03', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at$$, '42501');
-- C-31's shape: a JWT that holds no pet, naming the victim's pair. It answers
-- alike whether the booking exists, is logged or is deleted.
SELECT probe('X zero-pet JWT UPDATE clears the link, victim logged booking', 'authenticated', :C,
  $$UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02'$$, 'ok:0');
SELECT probe('X zero-pet JWT UPDATE restores, victim deleted booking', 'authenticated', :C,
  $$UPDATE public.vet_appointments SET deleted_at = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b04'$$, 'ok:0');
SELECT probe('X zero-pet JWT upsert naming the victim''s pet, victim logged booking', 'authenticated', :C,
  $$INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id, deleted_at)
    VALUES ('aaaaaaaa-2222-4000-8000-000000000b02', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at$$, '42501');
SELECT probe('X zero-pet JWT upsert naming the victim''s pet, victim deleted booking', 'authenticated', :C,
  $$INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id, deleted_at)
    VALUES ('aaaaaaaa-2222-4000-8000-000000000b04', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at$$, '42501');
SELECT probe('X zero-pet JWT upsert naming the victim''s pet, an id that does not exist', 'authenticated', :C,
  $$INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id, deleted_at)
    VALUES ('aaaaaaaa-2222-4000-8000-00000000ffff', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET vet_visit_id = EXCLUDED.vet_visit_id, deleted_at = EXCLUDED.deleted_at$$, '42501');
-- 109 took anon's grant on this table away.
SELECT probe('X anon clears the link, victim logged booking', 'anon', NULL,
  $$UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b02'$$, '42501');
SELECT probe('X anon restores, victim deleted booking', 'anon', NULL,
  $$UPDATE public.vet_appointments SET deleted_at = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000b04'$$, '42501');
-- The other account is held to the same rules on her own rows.
SELECT probe('G2 the second account cannot clear her own live link', 'authenticated', :B,
  $$UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'bbbbbbbb-2222-4000-8000-000000000b02'$$, '23514');
SELECT probe('G1 nor restore her own deleted booking', 'authenticated', :B,
  $$UPDATE public.vet_appointments SET deleted_at = NULL WHERE id = 'bbbbbbbb-2222-4000-8000-000000000b04'$$, '23514');

\o
-- ── Each refusal's message is its constant (C-31): no id, no time ────────────
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'G1 refusals carry one constant message', 'all', 'constant',
       CASE WHEN count(*) >= 5 AND bool_and(msg = 'vet_appointments: a deleted booking is not restored') THEN 'constant' ELSE 'varies' END, ''
  FROM probe_results WHERE label LIKE 'G1 %' AND got = '23514';
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'G2 refusals carry one constant message', 'all', 'constant',
       CASE WHEN count(*) >= 9 AND bool_and(msg = 'vet_appointments: a logged booking keeps its visit') THEN 'constant' ELSE 'varies' END, ''
  FROM probe_results WHERE label LIKE 'G2 %' AND got = '23514';

-- ── Posture ──────────────────────────────────────────────────────────────────
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'guard 1 function: invoker, search_path pinned, no client EXECUTE', 'catalog', 'false|search_path=""|false|false|false',
       p.prosecdef::text || '|' || array_to_string(p.proconfig, ',') || '|' ||
       has_function_privilege('anon', p.oid, 'EXECUTE')::text || '|' ||
       has_function_privilege('authenticated', p.oid, 'EXECUTE')::text || '|' ||
       has_function_privilege('public', p.oid, 'EXECUTE')::text, ''
  FROM pg_proc p WHERE p.oid = 'public.vet_appointments_deleted_stays_deleted()'::regprocedure;
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'guard 2 function: definer, search_path pinned, no client EXECUTE', 'catalog', 'true|search_path=""|false|false|false',
       p.prosecdef::text || '|' || array_to_string(p.proconfig, ',') || '|' ||
       has_function_privilege('anon', p.oid, 'EXECUTE')::text || '|' ||
       has_function_privilege('authenticated', p.oid, 'EXECUTE')::text || '|' ||
       has_function_privilege('public', p.oid, 'EXECUTE')::text, ''
  FROM pg_proc p WHERE p.oid = 'public.vet_appointments_logged_keeps_visit()'::regprocedure;
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'both triggers bound BEFORE UPDATE, row level, enabled', 'catalog', '2',
       count(*)::text, ''
  FROM pg_trigger
 WHERE tgrelid = 'public.vet_appointments'::regclass AND NOT tgisinternal AND tgenabled = 'O'
   AND tgtype = 19  -- ROW (1) + BEFORE (2) + UPDATE (16)
   AND tgname IN ('trg_vet_appointments_deleted_stays_deleted', 'trg_vet_appointments_logged_keeps_visit');
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'no policy changed on vet_appointments', 'catalog',
       'vet_appointments_owner_insert,vet_appointments_owner_select,vet_appointments_owner_update',
       string_agg(policyname, ',' ORDER BY policyname), ''
  FROM pg_policies WHERE schemaname = 'public' AND tablename = 'vet_appointments';

-- The stranger and zero-pet refusals never came from either guard.
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'no stranger or zero-pet case reached a guard', 'all', '0',
       count(*)::text, ''
  FROM probe_results
 WHERE (label LIKE 'X stranger%' OR label LIKE 'X zero-pet%' OR label LIKE 'X anon%')
   AND msg LIKE 'vet_appointments:%';

SELECT n, CASE WHEN want = got THEN 'pass' ELSE 'FAIL' END AS verdict, who, label, want, got, msg FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE want <> got), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  RAISE NOTICE 'all % probe cases passed', total;
END $$;
