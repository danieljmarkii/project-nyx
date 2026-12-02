-- Probe cases for migration 127 (CUL-2960). Runs after bootstrap.sql, the
-- snapshot in run.sh and 127. Every behaviour case runs in its own
-- subtransaction and is rolled back, so cases never depend on each other.
-- Each records the SQLSTATE it got against the one it wants; the run fails on
-- any mismatch. 42501 is insufficient_privilege.

CREATE TABLE probe.results (n serial, label text, who text, want text, got text, msg text);

-- who: 'postgres', 'service_role', 'authenticated' (with sub), 'anon'.
-- A statement that succeeds is rolled back by a sentinel; 'ok:N' is its row count.
CREATE FUNCTION probe.run(label text, who text, sub uuid, stmt text, want text)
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
  INSERT INTO probe.results (label, who, want, got, msg) VALUES (label, who, want, got, m);
END;
$$;

-- One account, one pet, a visit with a booking pointing at it, an event.
INSERT INTO auth.users (id) VALUES ('aaaaaaaa-0000-4000-8000-000000000001');
INSERT INTO public.pets (id, user_id) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001');
INSERT INTO public.vet_visits (id, pet_id) VALUES
  ('aaaaaaaa-1111-4000-8000-00000000011e', 'aaaaaaaa-0000-4000-8000-0000000000a1');
INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id) VALUES
  ('aaaaaaaa-2222-4000-8000-0000000000b0', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-1111-4000-8000-00000000011e');
INSERT INTO public.events (id, pet_id) VALUES
  ('aaaaaaaa-3333-4000-8000-0000000000e1', 'aaaaaaaa-0000-4000-8000-0000000000a1');
INSERT INTO public.app_config (key, value) VALUES ('k', 'v');

-- A table a later migration creates (as postgres): the default ACL must hand
-- it every client grant but TRUNCATE.
CREATE TABLE public.probe_later (id int PRIMARY KEY);

\o /dev/null
\set A '''aaaaaaaa-0000-4000-8000-000000000001'''

-- ── The reproduction from CUL-2960, and its siblings: refused ───────────────
SELECT probe.run('anon TRUNCATE vet_visits CASCADE (the reproduction)', 'anon', NULL,
  $$TRUNCATE public.vet_visits CASCADE$$, '42501');
SELECT probe.run('anon TRUNCATE vet_visits', 'anon', NULL,
  $$TRUNCATE public.vet_visits$$, '42501');
SELECT probe.run('authenticated TRUNCATE vet_visits CASCADE', 'authenticated', :A,
  $$TRUNCATE public.vet_visits CASCADE$$, '42501');
SELECT probe.run('authenticated TRUNCATE vet_appointments', 'authenticated', :A,
  $$TRUNCATE public.vet_appointments$$, '42501');
SELECT probe.run('authenticated TRUNCATE events', 'authenticated', :A,
  $$TRUNCATE public.events$$, '42501');
SELECT probe.run('anon TRUNCATE app_config', 'anon', NULL,
  $$TRUNCATE public.app_config$$, '42501');
SELECT probe.run('authenticated TRUNCATE pets (116 kept closed)', 'authenticated', :A,
  $$TRUNCATE public.pets CASCADE$$, '42501');
SELECT probe.run('authenticated TRUNCATE ids_retired (server-only kept closed)', 'authenticated', :A,
  $$TRUNCATE public.ids_retired$$, '42501');
SELECT probe.run('anon TRUNCATE a table created after 127', 'anon', NULL,
  $$TRUNCATE public.probe_later$$, '42501');
SELECT probe.run('authenticated TRUNCATE a table created after 127', 'authenticated', :A,
  $$TRUNCATE public.probe_later$$, '42501');

-- ── What must keep working ──────────────────────────────────────────────────
SELECT probe.run('service_role TRUNCATE vet_visits CASCADE still works', 'service_role', NULL,
  $$TRUNCATE public.vet_visits CASCADE$$, 'ok:0');
SELECT probe.run('service_role TRUNCATE a table created after 127 still works', 'service_role', NULL,
  $$TRUNCATE public.probe_later$$, 'ok:0');
SELECT probe.run('owner SELECT own visit', 'authenticated', :A,
  $$SELECT * FROM public.vet_visits$$, 'ok:1');
SELECT probe.run('owner INSERT a visit', 'authenticated', :A,
  $$INSERT INTO public.vet_visits (pet_id) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1')$$, 'ok:1');
SELECT probe.run('owner UPDATE own visit', 'authenticated', :A,
  $$UPDATE public.vet_visits SET notes = 'x' WHERE id = 'aaaaaaaa-1111-4000-8000-00000000011e'$$, 'ok:1');
SELECT probe.run('owner DELETE own event (DELETE grant untouched)', 'authenticated', :A,
  $$DELETE FROM public.events WHERE id = 'aaaaaaaa-3333-4000-8000-0000000000e1'$$, 'ok:1');
SELECT probe.run('anon SELECT app_config', 'anon', NULL,
  $$SELECT * FROM public.app_config$$, 'ok:1');
SELECT probe.run('authenticated INSERT into a table created after 127', 'authenticated', :A,
  $$INSERT INTO public.probe_later VALUES (1)$$, 'ok:1');

-- ── OPEN, stated in 127: supabase_admin's default ACL is not changed ────────
-- A table supabase_admin creates in public still starts with client TRUNCATE.
-- If a later fix closes it, this case flips and must be updated with it.
DO $$
DECLARE held text;
BEGIN
  BEGIN
    SET LOCAL ROLE supabase_admin;
    CREATE TABLE public.probe_admin_made (id int);
    RESET ROLE;
    held := has_table_privilege('authenticated', 'public.probe_admin_made', 'TRUNCATE')::text;
    RAISE EXCEPTION 'probe_rollback';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'probe_rollback' THEN RAISE; END IF;
  END;
  RESET ROLE;
  INSERT INTO probe.results (label, who, want, got, msg)
  VALUES ('OPEN: a table supabase_admin creates in public grants authenticated TRUNCATE', 'catalog', 'true',
          coalesce(held, 'unset'), '');
END $$;

\o
-- ── Catalog: the sweep, the default ACL, and nothing else moved ─────────────
DROP TABLE public.probe_later;

INSERT INTO probe.results (label, who, want, got, msg)
SELECT 'sweep: public tables where anon or authenticated holds TRUNCATE', 'catalog', '',
       coalesce(string_agg(r.role || ':' || c.relname, ',' ORDER BY r.role, c.relname), ''), ''
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 CROSS JOIN (VALUES ('anon'),('authenticated')) r(role)
 WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
   AND has_table_privilege(r.role, c.oid, 'TRUNCATE');

-- The non-vacuity floor comes from the bootstrap's snapshot, not from 127: the
-- sweep above only means something if clients held TRUNCATE before.
INSERT INTO probe.results (label, who, want, got, msg)
SELECT 'floor: before 127, clients held TRUNCATE on the four default-grant tables', 'catalog',
       'anon:app_config,anon:events,anon:vet_appointments,anon:vet_visits,authenticated:app_config,authenticated:events,authenticated:vet_appointments,authenticated:vet_visits',
       coalesce(string_agg(role || ':' || relname, ',' ORDER BY role, relname), ''), ''
  FROM probe.before WHERE priv = 'TRUNCATE' AND held AND role IN ('anon', 'authenticated');

INSERT INTO probe.results (label, who, want, got, msg)
SELECT 'nothing else moved: every other (role, table, privilege) is as before 127', 'catalog', '',
       coalesce(string_agg(b.role || ':' || b.relname || ':' || b.priv || ':' || b.held::text, ',' ORDER BY 1), ''), ''
  FROM probe.before b
  JOIN pg_class c ON c.relname = b.relname
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
 WHERE NOT (b.priv = 'TRUNCATE' AND b.role IN ('anon', 'authenticated'))
   AND has_table_privilege(b.role, c.oid, b.priv) IS DISTINCT FROM b.held;

-- postgres's default ACL in public: anon and authenticated lose D (TRUNCATE)
-- and keep every other letter they held; service_role keeps D. Compared to the
-- bootstrap's ACL with D removed, so it holds on PG16 (arwdDxt) and on
-- production's PG17 (arwdDxtm) alike.
INSERT INTO probe.results (label, who, want, got, msg)
SELECT 'default ACL (postgres, public): anon, authenticated without D; service_role with it', 'catalog',
       'anon=' || replace(full_set, 'D', '') || ',authenticated=' || replace(full_set, 'D', '') || ',service_role=' || full_set,
       coalesce((SELECT string_agg(split_part(a::text, '/', 1), ',' ORDER BY a::text)
                   FROM unnest(d.defaclacl) a
                  WHERE split_part(a::text, '=', 1) IN ('anon', 'authenticated', 'service_role')), 'none'), ''
  FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace
 CROSS JOIN (SELECT split_part(split_part(a::text, '=', 2), '/', 1) AS full_set
               FROM pg_default_acl d2 JOIN pg_namespace n2 ON n2.oid = d2.defaclnamespace, unnest(d2.defaclacl) a
              WHERE n2.nspname = 'public' AND d2.defaclobjtype = 'r'
                AND d2.defaclrole = 'supabase_admin'::regrole
                AND split_part(a::text, '=', 1) = 'service_role') f
 WHERE n.nspname = 'public' AND d.defaclobjtype = 'r' AND d.defaclrole = 'postgres'::regrole;

SELECT n, CASE WHEN want = got THEN 'pass' ELSE 'FAIL' END AS verdict, who, label, want, got, msg
  FROM probe.results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE want <> got), count(*) INTO bad, total FROM probe.results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  RAISE NOTICE 'all % probe cases passed', total;
END $$;
