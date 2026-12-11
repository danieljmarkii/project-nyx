-- Probe cases for migration 126 (CUL-2933). Runs after 113's bootstrap.sql, 124
-- and 126. Every case runs in its own subtransaction and is rolled back, so
-- cases never depend on each other; the seed below is the only shared state.
-- Each records the SQLSTATE it got against the one it wants; the run fails on
-- any mismatch. A multi-statement case is a DO block that raises on a wrong
-- end state, so 'ok:0' there means "ran to the end".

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

-- Two accounts, one pet each. A has a live visit with a booking logged to it,
-- and a deleted visit. B has one live visit.
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001'), ('bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.pets (id, user_id) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.vet_visits (id, pet_id, deleted_at) VALUES
  ('aaaaaaaa-1111-4000-8000-00000000011e', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL),
  ('aaaaaaaa-1111-4000-8000-000000000dea', 'aaaaaaaa-0000-4000-8000-0000000000a1', '2026-11-14T09:00:00Z'),
  ('bbbbbbbb-1111-4000-8000-00000000011e', 'bbbbbbbb-0000-4000-8000-0000000000b1', NULL);
INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id) VALUES
  ('aaaaaaaa-2222-4000-8000-0000000000b0', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-1111-4000-8000-00000000011e');

\o /dev/null
\set A '''aaaaaaaa-0000-4000-8000-000000000001'''
\set B '''bbbbbbbb-0000-4000-8000-000000000002'''

-- ── The owner's DELETE matches no row ────────────────────────────────────────
SELECT probe('owner DELETE, live visit: no row', 'authenticated', :A,
  $$DELETE FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:0');
SELECT probe('owner DELETE, deleted visit: no row', 'authenticated', :A,
  $$DELETE FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, 'ok:0');
SELECT probe('owner DELETE with no WHERE: no row', 'authenticated', :A,
  $$DELETE FROM public.vet_visits$$, 'ok:0');
SELECT probe('owner DELETE ... RETURNING: no row', 'authenticated', :A,
  $$DELETE FROM public.vet_visits WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1' RETURNING id$$, 'ok:0');
SELECT probe('after the owner DELETE both rows are still there, the deleted one still deleted', 'authenticated', :A,
  $q$DO $do$ BEGIN
      DELETE FROM public.vet_visits;
      IF (SELECT count(*) FROM public.vet_visits) <> 2
         OR NOT EXISTS (SELECT 1 FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea' AND deleted_at IS NOT NULL) THEN
        RAISE EXCEPTION 'a row left or came back';
      END IF;
    END $do$$q$, 'ok:0');

-- ── CUL-2933, the attack: DELETE then INSERT of the same id ──────────────────
SELECT probe('DELETE then INSERT the deleted id with deleted_at NULL: the id is still taken', 'authenticated', :A,
  $q$DO $do$ BEGIN
      DELETE FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea';
      INSERT INTO public.vet_visits (id, pet_id, deleted_at) VALUES ('aaaaaaaa-1111-4000-8000-000000000dea', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL);
    END $do$$q$, '23505');
SELECT probe('DELETE then the stale upsert: 124 refuses the restore', 'authenticated', :A,
  $q$DO $do$ BEGIN
      DELETE FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea';
      INSERT INTO public.vet_visits (id, pet_id, deleted_at) VALUES ('aaaaaaaa-1111-4000-8000-000000000dea', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL)
        ON CONFLICT (id) DO UPDATE SET deleted_at = EXCLUDED.deleted_at;
    END $do$$q$, '23514');
-- MERGE raises where a plain DELETE filters: a matched row that fails the
-- action's policy is an error, not a skipped row.
SELECT probe('MERGE ... WHEN MATCHED THEN DELETE: refused', 'authenticated', :A,
  $$MERGE INTO public.vet_visits v USING (SELECT 'aaaaaaaa-1111-4000-8000-000000000dea'::uuid AS id) s ON v.id = s.id WHEN MATCHED THEN DELETE$$, '42501');
-- 125's blind spot from the booking's side: a hard DELETE of a live visit
-- unlinked its booking through the FK.
SELECT probe('owner DELETE of a live visit leaves its booking linked', 'authenticated', :A,
  $q$DO $do$ BEGIN
      DELETE FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e';
      IF NOT EXISTS (SELECT 1 FROM public.vet_appointments WHERE id = 'aaaaaaaa-2222-4000-8000-0000000000b0'
                       AND vet_visit_id = 'aaaaaaaa-1111-4000-8000-00000000011e') THEN
        RAISE EXCEPTION 'the booking lost its visit';
      END IF;
    END $do$$q$, 'ok:0');

-- ── Everything else the owner did before, the owner still does ───────────────
SELECT probe('owner reads own visits, deleted one included (2)', 'authenticated', :A,
  $q$DO $do$ BEGIN IF (SELECT count(*) FROM public.vet_visits) <> 2 THEN RAISE EXCEPTION 'wrong count'; END IF; END $do$$q$, 'ok:0');
SELECT probe('owner inserts a visit', 'authenticated', :A,
  $$INSERT INTO public.vet_visits (id, pet_id) VALUES ('aaaaaaaa-1111-4000-8000-0000000000ee', 'aaaaaaaa-0000-4000-8000-0000000000a1')$$, 'ok:1');
SELECT probe('owner inserts and reads it back (RETURNING needs SELECT)', 'authenticated', :A,
  $$INSERT INTO public.vet_visits (id, pet_id) VALUES ('aaaaaaaa-1111-4000-8000-0000000000ee', 'aaaaaaaa-0000-4000-8000-0000000000a1') RETURNING id$$, 'ok:1');
SELECT probe('owner updates a visit', 'authenticated', :A,
  $$UPDATE public.vet_visits SET questions = '[]' WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:1');
SELECT probe('owner soft deletes a visit', 'authenticated', :A,
  $$UPDATE public.vet_visits SET deleted_at = now() WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:1');
SELECT probe('owner updates a deleted visit (C-38: still writable)', 'authenticated', :A,
  $$UPDATE public.vet_visits SET questions = '[]' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, 'ok:1');
SELECT probe('the sync upsert onto a live row lands', 'authenticated', :A,
  $$INSERT INTO public.vet_visits (id, pet_id, questions) VALUES ('aaaaaaaa-1111-4000-8000-00000000011e', 'aaaaaaaa-0000-4000-8000-0000000000a1', '[]')
    ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, questions = EXCLUDED.questions$$, 'ok:1');
SELECT probe('the sync upsert of a new row lands', 'authenticated', :A,
  $$INSERT INTO public.vet_visits (id, pet_id, questions) VALUES ('aaaaaaaa-1111-4000-8000-0000000000ee', 'aaaaaaaa-0000-4000-8000-0000000000a1', '[]')
    ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, questions = EXCLUDED.questions$$, 'ok:1');
SELECT probe('124 still refuses a restore by UPDATE', 'authenticated', :A,
  $$UPDATE public.vet_visits SET deleted_at = NULL WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, '23514');

-- ── What a row may BECOME: the WITH CHECKs 001's policy reused from USING ────
SELECT probe('owner inserts a visit for another account''s pet: refused', 'authenticated', :A,
  $$INSERT INTO public.vet_visits (id, pet_id) VALUES ('aaaaaaaa-1111-4000-8000-0000000000ee', 'bbbbbbbb-0000-4000-8000-0000000000b1')$$, '42501');
SELECT probe('owner moves a visit to another account''s pet: refused', 'authenticated', :A,
  $$UPDATE public.vet_visits SET pet_id = 'bbbbbbbb-0000-4000-8000-0000000000b1' WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, '42501');

-- ── Another account, and anon ────────────────────────────────────────────────
SELECT probe('stranger reads only their own visit (1)', 'authenticated', :B,
  $q$DO $do$ BEGIN IF (SELECT count(*) FROM public.vet_visits) <> 1
       OR EXISTS (SELECT 1 FROM public.vet_visits WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1') THEN RAISE EXCEPTION 'visible'; END IF; END $do$$q$, 'ok:0');
SELECT probe('stranger UPDATE of a victim visit: no row', 'authenticated', :B,
  $$UPDATE public.vet_visits SET questions = '[]' WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:0');
SELECT probe('stranger DELETE of a victim visit: no row', 'authenticated', :B,
  $$DELETE FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:0');
SELECT probe('stranger DELETE of their own visit: no row either', 'authenticated', :B,
  $$DELETE FROM public.vet_visits WHERE id = 'bbbbbbbb-1111-4000-8000-00000000011e'$$, 'ok:0');
SELECT probe('stranger INSERT naming the victim''s pet: refused', 'authenticated', :B,
  $$INSERT INTO public.vet_visits (id, pet_id) VALUES ('bbbbbbbb-1111-4000-8000-0000000000ee', 'aaaaaaaa-0000-4000-8000-0000000000a1')$$, '42501');
SELECT probe('stranger upsert onto a victim id naming own pet: refused', 'authenticated', :B,
  $$INSERT INTO public.vet_visits (id, pet_id) VALUES ('aaaaaaaa-1111-4000-8000-00000000011e', 'bbbbbbbb-0000-4000-8000-0000000000b1')
    ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id$$, '42501');
SELECT probe('anon reads nothing', 'anon', NULL,
  $q$DO $do$ BEGIN IF EXISTS (SELECT 1 FROM public.vet_visits) THEN RAISE EXCEPTION 'visible'; END IF; END $do$$q$, 'ok:0');
SELECT probe('anon UPDATE: no row', 'anon', NULL,
  $$UPDATE public.vet_visits SET questions = '[]'$$, 'ok:0');
SELECT probe('anon DELETE: no row', 'anon', NULL,
  $$DELETE FROM public.vet_visits$$, 'ok:0');
SELECT probe('anon INSERT: refused', 'anon', NULL,
  $$INSERT INTO public.vet_visits (id, pet_id) VALUES ('aaaaaaaa-1111-4000-8000-0000000000ee', 'aaaaaaaa-0000-4000-8000-0000000000a1')$$, '42501');
SELECT probe('a signed-in account with no sub sees nothing', 'authenticated', NULL,
  $q$DO $do$ BEGIN IF EXISTS (SELECT 1 FROM public.vet_visits) THEN RAISE EXCEPTION 'visible'; END IF; END $do$$q$, 'ok:0');

-- ── What still removes a row: the server and the cascades ────────────────────
SELECT probe('the service role still deletes a visit', 'service_role', NULL,
  $$DELETE FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, 'ok:1');
SELECT probe('the table owner still deletes a visit', 'postgres', NULL,
  $$DELETE FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, 'ok:1');
SELECT probe('deleting the account cascades over both visits', 'postgres', NULL,
  $q$DO $do$ BEGIN
      DELETE FROM auth.users WHERE id = 'aaaaaaaa-0000-4000-8000-000000000001';
      IF EXISTS (SELECT 1 FROM public.vet_visits WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1') THEN RAISE EXCEPTION 'visits survived the account'; END IF;
    END $do$$q$, 'ok:0');
-- The bootstrap's pets policy is 001's and still lets an owner delete a pet
-- (production took that away in 116). Used here on purpose: the pet delete runs
-- under the owner's JWT, and its cascade must not be filtered by this table's
-- policies, or the FK would refuse the pet delete.
SELECT probe('a pet delete under an owner JWT still cascades (RI runs as the table owner)', 'authenticated', :A,
  $$DELETE FROM public.pets WHERE id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$$, 'ok:1');

-- ── Blind spots the file states, held OPEN so a later fix must flip them ─────
SELECT probe('OPEN: id rename then INSERT under the old id (a new row; the deleted one stays deleted)', 'authenticated', :A,
  $q$DO $do$ BEGIN
      UPDATE public.vet_visits SET id = 'aaaaaaaa-1111-4000-8000-0000000000ff' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea';
      INSERT INTO public.vet_visits (id, pet_id, deleted_at) VALUES ('aaaaaaaa-1111-4000-8000-000000000dea', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL);
      IF NOT EXISTS (SELECT 1 FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-0000000000ff' AND deleted_at IS NOT NULL) THEN
        RAISE EXCEPTION 'the renamed row is not deleted';
      END IF;
    END $do$$q$, 'ok:0');
SELECT probe('OPEN: the TRUNCATE grant is not gated by RLS (no API route issues one)', 'authenticated', :A,
  $$TRUNCATE public.vet_visits CASCADE$$, 'ok:0');

\o
-- ── Catalog: exactly three policies, none for DELETE or ALL ──────────────────
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'policies: select, insert, update, to PUBLIC, nothing else', 'catalog',
       'vet_visits_owner_insert:a:public,vet_visits_owner_select:r:public,vet_visits_owner_update:w:public',
       coalesce(string_agg(polname || ':' || polcmd::text || ':' ||
         CASE WHEN polroles = '{0}' THEN 'public' ELSE polroles::text END, ',' ORDER BY polname), ''), ''
  FROM pg_policy WHERE polrelid = 'public.vet_visits'::regclass;
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'every policy is permissive and carries the owner predicate where its verb needs one', 'catalog', 'true',
       bool_and(polpermissive
         AND (polcmd = 'a') = (polqual IS NULL)
         AND (polcmd = 'r') = (polwithcheck IS NULL)
         AND coalesce(pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid)) ~ 'pets\.user_id = \( SELECT auth\.uid\(\)'
         AND (polqual IS NULL OR polwithcheck IS NULL OR pg_get_expr(polqual, polrelid) = pg_get_expr(polwithcheck, polrelid)))::text, ''
  FROM pg_policy WHERE polrelid = 'public.vet_visits'::regclass;
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'RLS on, not forced', 'catalog', 'true|false', relrowsecurity::text || '|' || relforcerowsecurity::text, ''
  FROM pg_class WHERE oid = 'public.vet_visits'::regclass;
INSERT INTO probe_results (label, who, want, got, msg)
SELECT '124''s trigger is still bound and enabled', 'catalog', 'O', coalesce(max(tgenabled::text), 'missing'), ''
  FROM pg_trigger WHERE tgrelid = 'public.vet_visits'::regclass AND tgname = 'trg_vet_visits_deleted_stays_deleted';
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'the function comment no longer says DELETE then INSERT is open', 'catalog', 'true',
       (obj_description('public.vet_visits_deleted_stays_deleted()'::regprocedure) LIKE '%closed for clients by migration 126%')::text, '';

SELECT n, CASE WHEN want = got THEN 'pass' ELSE 'FAIL' END AS verdict, who, label, want, got, msg FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE want <> got), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  RAISE NOTICE 'all % probe cases passed', total;
END $$;
