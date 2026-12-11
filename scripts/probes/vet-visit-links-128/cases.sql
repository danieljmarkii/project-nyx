-- Probe cases for migration 128 (CUL-2968, PM ruling A). Every case runs in its own
-- subtransaction and is rolled back, so cases never depend on each other; the
-- seed is the only shared state. Each records the SQLSTATE it got against the
-- one it wants; the run fails on any mismatch. Labels:
--   R  a stale link to a deleted visit: refused on vet_appointments (128's
--      constant sentence, checked at the end), released on the other three
--   Y  the same, where on vet_appointments 125 may refuse first
--   X  not 128's refusal: passes, or refused by another guard or by RLS
-- Every case runs once per table, so the four tables are held to one standard.

CREATE TABLE probe_results (n serial, tbl text, label text, who text, want text, got text, msg text);

CREATE FUNCTION probe(tbl text, label text, who text, sub uuid, stmt text, want text)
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
  INSERT INTO probe_results (tbl, label, who, want, got, msg) VALUES (tbl, label, who, want, got, m);
END;
$$;

-- Account A: pet a1 with a live visit L and two visits D, D2 that are deleted
-- after the seed links rows to D. Account B: pet b1 with a live visit BL and a
-- deleted visit BD. Account C holds no pet (C-31's probe shape).
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001'), ('bbbbbbbb-0000-4000-8000-000000000002'),
  ('cccccccc-0000-4000-8000-000000000003');
INSERT INTO public.pets (id, user_id) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('aaaaaaaa-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-000000000001'),  -- A's second pet
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.vet_visits (id, pet_id) VALUES
  ('aaaaaaaa-1111-4000-8000-00000000011e', 'aaaaaaaa-0000-4000-8000-0000000000a1'),  -- L
  ('aaaaaaaa-1111-4000-8000-000000000dea', 'aaaaaaaa-0000-4000-8000-0000000000a1'),  -- D
  ('aaaaaaaa-1111-4000-8000-000000000de2', 'aaaaaaaa-0000-4000-8000-0000000000a1'),  -- D2
  ('aaaaaaaa-1111-4000-8000-0000000002de', 'aaaaaaaa-0000-4000-8000-0000000000a2'),  -- DP: a2's, deleted
  ('bbbbbbbb-1111-4000-8000-00000000011e', 'bbbbbbbb-0000-4000-8000-0000000000b1'),  -- BL
  ('bbbbbbbb-1111-4000-8000-000000000dea', 'bbbbbbbb-0000-4000-8000-0000000000b1');  -- BD

-- One row of each kind in each table, ids derived from the table's tag:
--   ...r1  released: link NULL (what the visit delete leaves)
--   ...k1  kept: linked to D before D was deleted (a release not yet arrived)
--   ...l1  linked to the live visit L
--   ...b1  account B's released row
CREATE TABLE probe_tables (tbl text PRIMARY KEY, tag text);
INSERT INTO probe_tables VALUES
  ('vet_appointments', '0a'), ('medications', '0b'), ('diet_trials', '0c'), ('vet_documents', '0d');

CREATE FUNCTION rid(tag text, kind text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT (CASE WHEN kind = 'b1' THEN 'bbbbbbbb' ELSE 'aaaaaaaa' END
          || '-2222-4000-8000-0000000' || tag
          || CASE kind WHEN 'r1' THEN '01' WHEN 'k1' THEN '02' WHEN 'l1' THEN '03' ELSE '04' END || '0')::uuid
$$;

-- The statement a phone sends: a whole-row upsert, as lib/sync.ts pushes.
CREATE FUNCTION upsert_sql(t text, id uuid, pet uuid, visit text, note text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE nc text := CASE WHEN t = 'vet_appointments' THEN 'reason' WHEN t = 'vet_documents' THEN 'title' ELSE 'name' END;
        cols text := ''; vals text := '';
BEGIN
  IF t = 'vet_documents' THEN
    cols := ', document_group_id, storage_path';
    vals := format(', %L, %L', id, 'p');
  END IF;
  RETURN format('INSERT INTO public.%I (id, pet_id, vet_visit_id, %I%s) VALUES (%L, %L, %s, %L%s)', t, nc, cols, id, pet, visit, note, vals)
      || format(' ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, vet_visit_id = EXCLUDED.vet_visit_id, %I = EXCLUDED.%I', nc, nc);
END $$;

CREATE FUNCTION namecol(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN t = 'vet_appointments' THEN 'reason' WHEN t = 'vet_documents' THEN 'title' ELSE 'name' END
$$;

-- A stale write: on vet_appointments it must be refused; on the other three it
-- must land with the stored link `keep_link` (an SQL literal or NULL) and, when
-- `note` is given, the edit it carried.
CREATE FUNCTION stale(t text, label text, who text, sub uuid, stmt text, rowid uuid, keep_link text, note text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM probe(t, label, who, sub,
    format($f$DO $do$ BEGIN %s;
       IF NOT EXISTS (SELECT 1 FROM public.%I WHERE id = %L
                        AND vet_visit_id IS NOT DISTINCT FROM %s::uuid
                        AND (%L::text IS NULL OR %I = %L)) THEN
         RAISE EXCEPTION 'link or edit not as expected'; END IF; END $do$ $f$,
      stmt, t, rowid, keep_link, note, namecol(t), note),
    CASE WHEN t = 'vet_appointments' THEN '23514' ELSE 'ok:0' END);
END $$;

-- Seed while every visit is live, then delete D, D2 and BD (the visit delete's
-- first half, as the phone pushes it).
DO $$ DECLARE pt probe_tables; BEGIN
  FOR pt IN SELECT * FROM probe_tables LOOP
    EXECUTE upsert_sql(pt.tbl, rid(pt.tag, 'r1'), 'aaaaaaaa-0000-4000-8000-0000000000a1', 'NULL', 'released');
    EXECUTE upsert_sql(pt.tbl, rid(pt.tag, 'k1'), 'aaaaaaaa-0000-4000-8000-0000000000a1', quote_literal('aaaaaaaa-1111-4000-8000-000000000dea'), 'kept');
    EXECUTE upsert_sql(pt.tbl, rid(pt.tag, 'l1'), 'aaaaaaaa-0000-4000-8000-0000000000a1', quote_literal('aaaaaaaa-1111-4000-8000-00000000011e'), 'live');
    EXECUTE upsert_sql(pt.tbl, rid(pt.tag, 'b1'), 'bbbbbbbb-0000-4000-8000-0000000000b1', 'NULL', 'released');
  END LOOP;
END $$;
UPDATE public.vet_visits SET deleted_at = '2026-12-01T09:00:00Z'
 WHERE id IN ('aaaaaaaa-1111-4000-8000-000000000dea', 'aaaaaaaa-1111-4000-8000-000000000de2',
              'aaaaaaaa-1111-4000-8000-0000000002de',
              'bbbbbbbb-1111-4000-8000-000000000dea');

\o /dev/null
DO $$
DECLARE
  pt probe_tables;
  A  uuid := 'aaaaaaaa-0000-4000-8000-000000000001';
  B  uuid := 'bbbbbbbb-0000-4000-8000-000000000002';
  C  uuid := 'cccccccc-0000-4000-8000-000000000003';
  a1 uuid := 'aaaaaaaa-0000-4000-8000-0000000000a1';
  b1 uuid := 'bbbbbbbb-0000-4000-8000-0000000000b1';
  L  text := quote_literal('aaaaaaaa-1111-4000-8000-00000000011e');
  D  text := quote_literal('aaaaaaaa-1111-4000-8000-000000000dea');
  D2 text := quote_literal('aaaaaaaa-1111-4000-8000-000000000de2');
  BD text := quote_literal('bbbbbbbb-1111-4000-8000-000000000dea');
  DP text := quote_literal('aaaaaaaa-1111-4000-8000-0000000002de');
  a2 uuid := 'aaaaaaaa-0000-4000-8000-0000000000a2';
  t  text; r1 uuid; k1 uuid; l1 uuid; bb uuid; fresh uuid; nc text;
BEGIN
  FOR pt IN SELECT * FROM probe_tables ORDER BY tag LOOP
    t := pt.tbl; nc := namecol(t);
    r1 := rid(pt.tag, 'r1'); k1 := rid(pt.tag, 'k1'); l1 := rid(pt.tag, 'l1'); bb := rid(pt.tag, 'b1');
    fresh := ('aaaaaaaa-3333-4000-8000-0000000' || pt.tag || 'ff0')::uuid;

    -- ── The class: a stale phone re-ties an item to the deleted visit. A
    -- booking is refused (23514); a course, trial or document lands with the
    -- stale link dropped: the stored one stands, or NULL on a new row, and the
    -- rest of the write lands (PM ruling A).
    PERFORM stale(t, 'R the stale whole-row upsert (released row, link to the deleted visit)', 'authenticated', A,
      upsert_sql(t, r1, a1, D, 'stale edit'), r1, 'NULL', 'stale edit');
    PERFORM stale(t, 'R an UPDATE setting a released row''s link to the deleted visit', 'authenticated', A,
      format('UPDATE public.%I SET vet_visit_id = %s, %I = %L WHERE id = %L', t, D, nc, 'stale edit', r1), r1, 'NULL', 'stale edit');
    PERFORM stale(t, 'R a new row linked to a deleted visit (made offline, visit deleted elsewhere)', 'authenticated', A,
      upsert_sql(t, fresh, a1, D, 'new'), fresh, 'NULL', 'new');
    PERFORM stale(t, 'R a row linked to one deleted visit moved to another', 'authenticated', A,
      format('UPDATE public.%I SET vet_visit_id = %s WHERE id = %L', t, D2, k1), k1, D, NULL);
    PERFORM stale(t, 'Y a row linked to a live visit re-pointed at a deleted one (UPDATE)', 'authenticated', A,
      format('UPDATE public.%I SET vet_visit_id = %s WHERE id = %L', t, D, l1), l1, L, NULL);
    PERFORM stale(t, 'R the same re-point by upsert: the live link stands', 'authenticated', A,
      upsert_sql(t, l1, a1, D, 'stale edit'), l1, L, 'stale edit');
    PERFORM stale(t, 'R the service role is held to it too', 'service_role', NULL,
      upsert_sql(t, r1, a1, D, 'stale edit'), r1, 'NULL', 'stale edit');
    PERFORM stale(t, 'R and the migration owner', 'postgres', NULL,
      format('UPDATE public.%I SET vet_visit_id = %s WHERE id = %L', t, D, r1), r1, 'NULL', NULL);
    PERFORM stale(t, 'R account B is held to it on her own row and visit', 'authenticated', B,
      upsert_sql(t, bb, b1, BD, 'stale edit'), bb, 'NULL', 'stale edit');

    -- A row linked to a1's live visit, moved to A's other pet a2 while naming
    -- a2's deleted visit. The same-pet guard passes (DP is a2's); the release
    -- must not write a1's visit back onto a2's row. Bookings: 113 freezes the
    -- pet, so the move itself is refused (P labels skip the sentence check).
    PERFORM stale(t, 'P a re-pet naming the new pet''s deleted visit lands released (UPDATE)', 'authenticated', A,
      format('UPDATE public.%I SET pet_id = %L, vet_visit_id = %s WHERE id = %L', t, a2, DP, l1), l1, 'NULL', NULL);
    PERFORM stale(t, 'P the same by whole-row upsert', 'authenticated', A,
      upsert_sql(t, l1, a2, DP, 'moved'), l1, 'NULL', 'moved');

    -- A new row released on INSERT carries the server's time (107's INSERT
    -- stamp), so the phone that pushed it (and holds it synced with the stale
    -- link) takes the server's row on its pull.
    PERFORM probe(t, 'R a new released row is stamped newer than the phone''s copy', 'authenticated', A,
      format($f$DO $do$ BEGIN
         INSERT INTO public.%I (id, pet_id, vet_visit_id, updated_at%s) VALUES (%L, %L, %s, '2026-01-01T00:00:00Z'%s);
         IF NOT EXISTS (SELECT 1 FROM public.%I WHERE id = %L AND vet_visit_id IS NULL
                          AND updated_at > '2026-06-01T00:00:00Z') THEN
           RAISE EXCEPTION 'not released and stamped'; END IF; END $do$ $f$,
        t, CASE WHEN t = 'vet_documents' THEN ', document_group_id, storage_path' ELSE '' END,
        fresh, a1, D,
        CASE WHEN t = 'vet_documents' THEN format(', %L, %L', fresh, 'p') ELSE '' END,
        t, fresh),
      CASE WHEN t = 'vet_appointments' THEN '23514' ELSE 'ok:0' END);
    -- A plain INSERT (no ON CONFLICT) under a stored id naming a deleted visit:
    -- a booking is refused by 128 before the primary key; the others reach the
    -- primary key (the INSERT arm leaves a stored id alone).
    PERFORM probe(t, 'R a plain INSERT under a stored id, naming a deleted visit', 'authenticated', A,
      format('INSERT INTO public.%I (id, pet_id, vet_visit_id%s) VALUES (%L, %L, %s%s)',
        t, CASE WHEN t = 'vet_documents' THEN ', document_group_id, storage_path' ELSE '' END,
        r1, a1, D,
        CASE WHEN t = 'vet_documents' THEN format(', %L, %L', r1, 'p') ELSE '' END),
      CASE WHEN t = 'vet_appointments' THEN '23514' ELSE '23505' END);

    -- ── What stays writable (C-38): an unchanged link, a release, a live link
    PERFORM probe(t, 'X a row linked before the delete saves another field (UPDATE)', 'authenticated', A,
      format('UPDATE public.%I SET %I = %L WHERE id = %L', t, nc, 'edited', k1), 'ok:1');
    PERFORM probe(t, 'X the same by whole-row upsert, link unchanged, and the edit lands', 'authenticated', A,
      format($f$DO $do$ BEGIN %s;
         IF NOT EXISTS (SELECT 1 FROM public.%I WHERE id = %L AND %I = 'edited' AND vet_visit_id = %s) THEN
           RAISE EXCEPTION 'not written'; END IF; END $do$ $f$,
        upsert_sql(t, k1, a1, D, 'edited'), t, k1, nc, D), 'ok:0');
    PERFORM probe(t, 'X the delete''s release of a kept row (link to NULL)', 'authenticated', A,
      format('UPDATE public.%I SET vet_visit_id = NULL WHERE id = %L', t, k1), 'ok:1');
    PERFORM probe(t, 'X a released row re-sent released', 'authenticated', A,
      upsert_sql(t, r1, a1, 'NULL', 'edited'), 'ok:1');
    PERFORM probe(t, 'X a released row linked to a live visit', 'authenticated', A,
      format('UPDATE public.%I SET vet_visit_id = %s WHERE id = %L', t, L, r1), 'ok:1');
    PERFORM probe(t, 'X a new row linked to a live visit', 'authenticated', A,
      upsert_sql(t, fresh, a1, L, 'new'), 'ok:1');
    PERFORM probe(t, 'X a row linked to a live visit saves another field', 'authenticated', A,
      upsert_sql(t, l1, a1, L, 'edited'), 'ok:1');

    -- ── Strangers: refused by the same-pet guard first, never by 128 (C-31)
    PERFORM probe(t, 'X stranger upserts onto A''s released row naming A''s deleted visit', 'authenticated', B,
      upsert_sql(t, r1, a1, D, 'x'), '23514');
    PERFORM probe(t, 'X stranger names A''s deleted visit on her own pet', 'authenticated', B,
      upsert_sql(t, ('bbbbbbbb-3333-4000-8000-0000000' || pt.tag || 'ff0')::uuid, b1, D, 'x'), '23514');
    PERFORM probe(t, 'X stranger names A''s live visit on her own pet', 'authenticated', B,
      upsert_sql(t, ('bbbbbbbb-3333-4000-8000-0000000' || pt.tag || 'ff0')::uuid, b1, L, 'x'), '23514');
    PERFORM probe(t, 'X stranger UPDATE of A''s released row to A''s deleted visit (RLS: no row)', 'authenticated', B,
      format('UPDATE public.%I SET vet_visit_id = %s WHERE id = %L', t, D, r1), 'ok:0');
    PERFORM probe(t, 'X zero-pet names A''s deleted visit on A''s pet', 'authenticated', C,
      upsert_sql(t, ('cccccccc-3333-4000-8000-0000000' || pt.tag || 'ff0')::uuid, a1, D, 'x'), '23514');
    PERFORM probe(t, 'X zero-pet names A''s live visit on A''s pet', 'authenticated', C,
      upsert_sql(t, ('cccccccc-3333-4000-8000-0000000' || pt.tag || 'ff0')::uuid, a1, L, 'x'), '23514');
    PERFORM probe(t, 'X anon holds no grant', 'anon', NULL,
      upsert_sql(t, r1, a1, D, 'x'), '42501');
  END LOOP;
END $$;
\o

-- ── Booking refusals carry one constant sentence (C-31); only bookings refuse
INSERT INTO probe_results (tbl, label, who, want, got, msg)
SELECT 'all', 'only vet_appointments refuses a stale link', 'all', 'vet_appointments',
       coalesce(string_agg(DISTINCT tbl, ','), ''), ''
  FROM probe_results WHERE (label LIKE 'R %' OR label LIKE 'Y %') AND got = '23514';
INSERT INTO probe_results (tbl, label, who, want, got, msg)
SELECT 'all', 'R refusals carry one constant sentence', 'all', 'constant',
       CASE WHEN count(*) = 10 AND bool_and(msg = 'vet_visit_id: a deleted visit cannot be linked') THEN 'constant'
            ELSE 'varies:' || count(*) END, ''
  FROM probe_results WHERE label LIKE 'R %' AND got = '23514';
INSERT INTO probe_results (tbl, label, who, want, got, msg)
SELECT 'all', 'Y refusals carry 128''s or 125''s sentence', 'all', 'known',
       CASE WHEN count(*) = 1 AND bool_and(msg IN ('vet_visit_id: a deleted visit cannot be linked',
                                                    'vet_appointments: a logged booking keeps its visit'))
            THEN 'known' ELSE 'unknown' END, ''
  FROM probe_results WHERE label LIKE 'Y %' AND got = '23514';
-- No stranger, zero-pet or anon case reached 128.
INSERT INTO probe_results (tbl, label, who, want, got, msg)
SELECT 'all', 'no stranger case reached 128', 'all', '0', count(*)::text, ''
  FROM probe_results
 WHERE (label LIKE 'X stranger%' OR label LIKE 'X zero-pet%' OR label LIKE 'X anon%')
   AND msg LIKE 'vet_visit_id: a deleted%';
-- A stranger cannot tell a deleted visit from a live one: the two cases give
-- one message, per table, once the ids the caller sent are masked (the
-- same-pet guard echoes NEW.vet_visit_id, a value the caller chose).
INSERT INTO probe_results (tbl, label, who, want, got, msg)
SELECT tbl, 'X stranger: deleted and live visits answer alike', 'B', '1', count(DISTINCT got || regexp_replace(msg, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<id>', 'g'))::text, ''
  FROM probe_results
 WHERE label IN ('X stranger names A''s deleted visit on her own pet', 'X stranger names A''s live visit on her own pet')
 GROUP BY tbl;
INSERT INTO probe_results (tbl, label, who, want, got, msg)
SELECT tbl, 'X zero-pet: deleted and live visits answer alike', 'C', '1', count(DISTINCT got || regexp_replace(msg, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<id>', 'g'))::text, ''
  FROM probe_results
 WHERE label IN ('X zero-pet names A''s deleted visit on A''s pet', 'X zero-pet names A''s live visit on A''s pet')
 GROUP BY tbl;

-- ── Posture ──────────────────────────────────────────────────────────────────
INSERT INTO probe_results (tbl, label, who, want, got, msg)
SELECT 'catalog', p.proname || ': definer, search_path pinned, no client EXECUTE', 'catalog',
       'true|search_path=""|false|false|false',
       p.prosecdef::text || '|' || array_to_string(p.proconfig, ',') || '|' ||
       has_function_privilege('anon', p.oid, 'EXECUTE')::text || '|' ||
       has_function_privilege('authenticated', p.oid, 'EXECUTE')::text || '|' ||
       has_function_privilege('public', p.oid, 'EXECUTE')::text, ''
  FROM pg_proc p WHERE p.oid IN ('public.refuse_link_to_deleted_visit()'::regprocedure,
                                 'public.release_link_to_deleted_visit()'::regprocedure);
-- Bound on the four tables CUL-2968 names. The set is read from the catalog's
-- FKs to vet_visits ON DELETE SET NULL, never from 128's own text.
INSERT INTO probe_results (tbl, label, who, want, got, msg)
SELECT 'catalog', 'every SET NULL link to vet_visits carries the guard', 'catalog',
       'diet_trials,medications,vet_appointments,vet_documents',
       string_agg(c.relname, ',' ORDER BY c.relname), ''
  FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
 WHERE k.contype = 'f' AND k.confrelid = 'public.vet_visits'::regclass AND k.confdeltype = 'n'
   AND c.relnamespace = 'public'::regnamespace
   AND EXISTS (SELECT 1 FROM pg_trigger t
                WHERE t.tgrelid = c.oid AND NOT t.tgisinternal AND t.tgenabled = 'O'
                  AND t.tgfoid = CASE WHEN c.relname = 'vet_appointments'
                                      THEN 'public.refuse_link_to_deleted_visit()'::regprocedure
                                      ELSE 'public.release_link_to_deleted_visit()'::regprocedure END
                  AND t.tgtype = 23);  -- ROW (1) + BEFORE (2) + INSERT (4) + UPDATE (16)
-- The SET NULL links 128 leaves alone, each a stated blind spot in its header.
-- A new link to vet_visits lands here and fails the run until it is judged.
INSERT INTO probe_results (tbl, label, who, want, got, msg)
SELECT 'catalog', 'SET NULL links to vet_visits without the guard (stated)', 'catalog', 'vet_reports',
       coalesce(string_agg(c.relname, ',' ORDER BY c.relname), ''), ''
  FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
 WHERE k.contype = 'f' AND k.confrelid = 'public.vet_visits'::regclass AND k.confdeltype = 'n'
   AND c.relnamespace = 'public'::regnamespace
   AND NOT EXISTS (SELECT 1 FROM pg_trigger t
                    WHERE t.tgrelid = c.oid AND NOT t.tgisinternal
                      AND t.tgfoid IN ('public.refuse_link_to_deleted_visit()'::regprocedure,
                                       'public.release_link_to_deleted_visit()'::regprocedure));
-- 128 fires after each table's same-pet guard (triggers fire in name order).
INSERT INTO probe_results (tbl, label, who, want, got, msg)
SELECT 'catalog', 'the guard sorts after the same-pet guard on every table', 'catalog', '4',
       count(*)::text, ''
  FROM pg_trigger g JOIN pg_trigger s ON s.tgrelid = g.tgrelid
 WHERE g.tgfoid IN ('public.refuse_link_to_deleted_visit()'::regprocedure,
                    'public.release_link_to_deleted_visit()'::regprocedure)
   AND s.tgfoid IN ('public.enforce_vet_visit_link_same_pet()'::regprocedure,
                    'public.enforce_vet_document_pet_scope()'::regprocedure)
   AND (s.tgname COLLATE "C") < (g.tgname COLLATE "C");

SELECT n, CASE WHEN want = got THEN 'pass' ELSE 'FAIL' END AS verdict, tbl, who, label, want, got, msg
  FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE want <> got), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  RAISE NOTICE 'all % probe cases passed', total;
END $$;
