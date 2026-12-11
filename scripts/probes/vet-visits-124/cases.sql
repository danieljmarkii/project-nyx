-- Probe cases for migration 124 (CUL-2931). Runs after 113's bootstrap.sql and
-- 124. Every case runs in its own subtransaction and is rolled back, so cases
-- never depend on each other; the seed below is the only shared state. Each
-- records the SQLSTATE it got against the one it wants; the run fails on any
-- mismatch.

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

-- Two accounts, one pet each. Each has a live visit and a deleted one.
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001'), ('bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.pets (id, user_id) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.vet_visits (id, pet_id, deleted_at) VALUES
  ('aaaaaaaa-1111-4000-8000-00000000011e', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL),
  ('aaaaaaaa-1111-4000-8000-000000000dea', 'aaaaaaaa-0000-4000-8000-0000000000a1', '2026-11-14T09:00:00Z');

\o /dev/null
\set A '''aaaaaaaa-0000-4000-8000-000000000001'''
\set B '''bbbbbbbb-0000-4000-8000-000000000002'''

-- ── The column and its two CHECKs ────────────────────────────────────────────
SELECT probe('owner writes a list', 'authenticated', :A,
  $$UPDATE public.vet_visits SET questions = '[{"id":"q1","text":"Ask","source":"owner","asked_at":null,"answer":"Yes"}]' WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:1');
SELECT probe('owner writes an empty list', 'authenticated', :A,
  $$UPDATE public.vet_visits SET questions = '[]' WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:1');
SELECT probe('owner writes NULL', 'authenticated', :A,
  $$UPDATE public.vet_visits SET questions = NULL WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:1');
SELECT probe('an object is refused', 'authenticated', :A,
  $$UPDATE public.vet_visits SET questions = '{"id":"q1"}' WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, '23514');
SELECT probe('a JSON string holding a list is refused', 'authenticated', :A,
  $$UPDATE public.vet_visits SET questions = to_jsonb('[]'::text) WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, '23514');
SELECT probe('a JSON null is refused', 'authenticated', :A,
  $$UPDATE public.vet_visits SET questions = 'null'::jsonb WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, '23514');
SELECT probe('a list at the bound is kept', 'authenticated', :A,
  $$UPDATE public.vet_visits SET questions = jsonb_build_array(repeat('x', 65532)) WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:1');
SELECT probe('a list one past the bound is refused', 'authenticated', :A,
  $$UPDATE public.vet_visits SET questions = jsonb_build_array(repeat('x', 65533)) WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, '23514');
SELECT probe('the service role is held to the CHECK too', 'service_role', NULL,
  $$UPDATE public.vet_visits SET questions = '{}' WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, '23514');

-- ── RLS is unchanged: the column rides the owner policy ──────────────────────
SELECT probe('another account reads no questions', 'authenticated', :B,
  $q$DO $do$ BEGIN IF EXISTS (SELECT 1 FROM public.vet_visits) THEN RAISE EXCEPTION 'visible'; END IF; END $do$$q$, 'ok:0');
SELECT probe('another account writes no questions (RLS filters the row)', 'authenticated', :B,
  $$UPDATE public.vet_visits SET questions = '[]' WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:0');
SELECT probe('anon writes no questions', 'anon', NULL,
  $$UPDATE public.vet_visits SET questions = '[]' WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:0');

-- ── CV-03.5: a deleted visit is not restored ─────────────────────────────────
SELECT probe('owner deletes a visit', 'authenticated', :A,
  $$UPDATE public.vet_visits SET deleted_at = now() WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:1');
SELECT probe('owner restores a deleted visit: refused', 'authenticated', :A,
  $$UPDATE public.vet_visits SET deleted_at = NULL WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, '23514');
SELECT probe('the upsert a stale phone sends (deleted_at NULL): refused', 'authenticated', :A,
  $$INSERT INTO public.vet_visits (id, pet_id, deleted_at) VALUES ('aaaaaaaa-1111-4000-8000-000000000dea', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL)
    ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, deleted_at = EXCLUDED.deleted_at$$, '23514');
SELECT probe('the upsert this build sends (no deleted_at): lands, still deleted', 'authenticated', :A,
  $q$DO $do$ BEGIN
      INSERT INTO public.vet_visits (id, pet_id, questions) VALUES ('aaaaaaaa-1111-4000-8000-000000000dea', 'aaaaaaaa-0000-4000-8000-0000000000a1', '[]')
        ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, questions = EXCLUDED.questions;
      IF NOT EXISTS (SELECT 1 FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea' AND deleted_at IS NOT NULL AND questions = '[]') THEN
        RAISE EXCEPTION 'restored or not written';
      END IF;
    END $do$$q$, 'ok:0');
SELECT probe('a deleted visit stays writable otherwise (C-38)', 'authenticated', :A,
  $$UPDATE public.vet_visits SET questions = '[]' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, 'ok:1');
SELECT probe('its deletion time can move', 'authenticated', :A,
  $$UPDATE public.vet_visits SET deleted_at = '2026-11-15T09:00:00Z' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, 'ok:1');
SELECT probe('a live visit written with deleted_at NULL is untouched by the guard', 'authenticated', :A,
  $$UPDATE public.vet_visits SET deleted_at = NULL, questions = '[]' WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:1');
SELECT probe('the service role cannot restore either', 'service_role', NULL,
  $$UPDATE public.vet_visits SET deleted_at = NULL WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, '23514');
SELECT probe('nor the migration owner', 'postgres', NULL,
  $$UPDATE public.vet_visits SET deleted_at = NULL WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, '23514');
SELECT probe('deleting the pet still cascades over a deleted visit', 'postgres', NULL,
  $$DELETE FROM public.pets WHERE id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$$, 'ok:1');

-- ── No oracle: another account learns nothing from the guard ─────────────────
-- A restore aimed at a victim's DELETED visit and one aimed at her LIVE visit
-- must answer alike, by UPDATE (RLS filters both) and by upsert (RLS refuses
-- the conflicting row before any trigger runs).
SELECT probe('stranger UPDATE, victim deleted visit', 'authenticated', :B,
  $$UPDATE public.vet_visits SET deleted_at = NULL WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, 'ok:0');
SELECT probe('stranger UPDATE, victim live visit', 'authenticated', :B,
  $$UPDATE public.vet_visits SET deleted_at = NULL WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:0');
SELECT probe('stranger upsert naming own pet, victim deleted visit', 'authenticated', :B,
  $$INSERT INTO public.vet_visits (id, pet_id, deleted_at) VALUES ('aaaaaaaa-1111-4000-8000-000000000dea', 'bbbbbbbb-0000-4000-8000-0000000000b1', NULL)
    ON CONFLICT (id) DO UPDATE SET deleted_at = EXCLUDED.deleted_at$$, '42501');
SELECT probe('stranger upsert naming own pet, victim live visit', 'authenticated', :B,
  $$INSERT INTO public.vet_visits (id, pet_id, deleted_at) VALUES ('aaaaaaaa-1111-4000-8000-00000000011e', 'bbbbbbbb-0000-4000-8000-0000000000b1', NULL)
    ON CONFLICT (id) DO UPDATE SET deleted_at = EXCLUDED.deleted_at$$, '42501');
SELECT probe('anon restore, victim deleted visit', 'anon', NULL,
  $$UPDATE public.vet_visits SET deleted_at = NULL WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea'$$, 'ok:0');

\o
-- ── The refusal's message is a constant (C-31): no id, no time ───────────────
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'the refusal names no value', 'all', 'constant',
       CASE WHEN count(*) > 0 AND bool_and(msg = 'vet_visits: a deleted visit is not restored') THEN 'constant' ELSE 'varies' END, ''
  FROM probe_results WHERE label LIKE '%restore%' AND got = '23514';

-- ── Posture: pinned search_path, no EXECUTE for clients ──────────────────────
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'trigger function: invoker, search_path pinned, no client EXECUTE', 'catalog', 'false|search_path=""|false|false|false',
       p.prosecdef::text || '|' || array_to_string(p.proconfig, ',') || '|' ||
       has_function_privilege('anon', p.oid, 'EXECUTE')::text || '|' ||
       has_function_privilege('authenticated', p.oid, 'EXECUTE')::text || '|' ||
       has_function_privilege('public', p.oid, 'EXECUTE')::text, ''
  FROM pg_proc p WHERE p.oid = 'public.vet_visits_deleted_stays_deleted()'::regprocedure;

SELECT n, CASE WHEN want = got THEN 'pass' ELSE 'FAIL' END AS verdict, who, label, want, got, msg FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE want <> got), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  RAISE NOTICE 'all % probe cases passed', total;
END $$;
