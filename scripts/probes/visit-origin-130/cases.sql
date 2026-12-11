-- Probe cases for migration 130 (CUL-3035). Every case runs in its own
-- subtransaction and is rolled back, so cases never depend on each other; the
-- seed is the only shared state. Each case states the link and origin the row
-- must hold after the write (or the SQLSTATE the write must fail with), and
-- runs once on medications and once on diet_trials.
--
-- The writers that move a link, one case or more each (round 7: "a test per
-- writer"): Undo / take off (PR-15: both cleared in one statement), the visit
-- delete's release (lib/visitDelete.ts: link only), an older build's upsert
-- (no visit_origin in its payload), a move to another visit, a move to
-- another pet, 128's release (UPDATE and INSERT), the FK's ON DELETE SET
-- NULL, and a stale phone's whole-row upsert. Then the CHECKs, and the trigger
-- order against production's names.

CREATE TABLE probe_results (n serial, tbl text, label text, want text, got text, msg text);

CREATE FUNCTION probe(tbl text, label text, who text, sub uuid, stmt text, rowid uuid,
                      want_link text, want_origin text, want text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  got text; m text; l uuid; o text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(sub::text, ''), true);
    IF who <> 'postgres' THEN EXECUTE format('SET LOCAL ROLE %I', who); END IF;
    EXECUTE stmt;
    EXECUTE 'RESET ROLE';
    IF rowid IS NOT NULL THEN
      EXECUTE format('SELECT vet_visit_id, visit_origin FROM public.%I WHERE id = $1', tbl)
        INTO l, o USING rowid;
      IF l::text IS DISTINCT FROM want_link OR o IS DISTINCT FROM want_origin THEN
        RAISE EXCEPTION 'probe_state link=% origin=%', coalesce(l::text, 'NULL'), coalesce(o, 'NULL');
      END IF;
    END IF;
    RAISE EXCEPTION 'probe_ok';
  EXCEPTION WHEN others THEN
    IF SQLERRM = 'probe_ok' THEN got := 'ok'; m := '';
    ELSE got := CASE WHEN SQLERRM LIKE 'probe_state %' THEN 'state' ELSE SQLSTATE END; m := SQLERRM; END IF;
  END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO probe_results (tbl, label, want, got, msg) VALUES (tbl, label, want, got, m);
END;
$$;

-- Account A: pet a1 with live visits L and M and a visit D deleted after the
-- seed; pet a2 with live visit P. Account B: pet b1 and its own unlinked row,
-- for the cross-account cases (C-31's shape).
INSERT INTO auth.users (id) VALUES ('aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.pets (id, user_id) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('aaaaaaaa-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.vet_visits (id, pet_id) VALUES
  ('aaaaaaaa-1111-4000-8000-00000000011e', 'aaaaaaaa-0000-4000-8000-0000000000a1'),  -- L
  ('aaaaaaaa-1111-4000-8000-0000000000aa', 'aaaaaaaa-0000-4000-8000-0000000000a1'),  -- M
  ('aaaaaaaa-1111-4000-8000-000000000dea', 'aaaaaaaa-0000-4000-8000-0000000000a1'),  -- D
  ('aaaaaaaa-1111-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-0000000000a2');  -- P

CREATE TABLE probe_tables (tbl text PRIMARY KEY, tag text);
INSERT INTO probe_tables VALUES ('medications', '0b'), ('diet_trials', '0c');

-- Row ids: o1 linked to L, made from a summary; o2 linked to D, added from a
-- summary; n1 unlinked; x1 a new id no row holds.
CREATE FUNCTION rid(tag text, kind text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('aaaaaaaa-2222-4000-8000-0000000' || tag
          || CASE kind WHEN 'o1' THEN '01' WHEN 'o2' THEN '02' WHEN 'n1' THEN '03' WHEN 'b1' THEN '05' ELSE '04' END || '0')::uuid
$$;

-- The phone's whole-row upsert (lib/sync.ts). `origin` NULL means a build
-- that predates the column: it neither inserts nor updates visit_origin.
CREATE FUNCTION up(t text, id uuid, pet text, visit text, origin text, nm text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  IF origin IS NULL THEN
    RETURN format('INSERT INTO public.%I (id, pet_id, vet_visit_id, name) VALUES (%L, %L, %s, %L)
                   ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, vet_visit_id = EXCLUDED.vet_visit_id, name = EXCLUDED.name',
                  t, id, pet, visit, nm);
  END IF;
  RETURN format('INSERT INTO public.%I (id, pet_id, vet_visit_id, name, visit_origin) VALUES (%L, %L, %s, %L, %s)
                 ON CONFLICT (id) DO UPDATE SET pet_id = EXCLUDED.pet_id, vet_visit_id = EXCLUDED.vet_visit_id,
                   name = EXCLUDED.name, visit_origin = EXCLUDED.visit_origin',
                t, id, pet, visit, nm, origin);
END $$;

DO $$ DECLARE pt probe_tables; BEGIN
  FOR pt IN SELECT * FROM probe_tables LOOP
    EXECUTE up(pt.tbl, rid(pt.tag, 'o1'), 'aaaaaaaa-0000-4000-8000-0000000000a1', quote_literal('aaaaaaaa-1111-4000-8000-00000000011e'), quote_literal('summary_made'), 'o1');
    EXECUTE up(pt.tbl, rid(pt.tag, 'o2'), 'aaaaaaaa-0000-4000-8000-0000000000a1', quote_literal('aaaaaaaa-1111-4000-8000-000000000dea'), quote_literal('summary_added'), 'o2');
    EXECUTE up(pt.tbl, rid(pt.tag, 'n1'), 'aaaaaaaa-0000-4000-8000-0000000000a1', 'NULL', 'NULL', 'n1');
    EXECUTE up(pt.tbl, rid(pt.tag, 'b1'), 'bbbbbbbb-0000-4000-8000-0000000000b1', 'NULL', 'NULL', 'b1');
  END LOOP;
END $$;
UPDATE public.vet_visits SET deleted_at = '2026-12-01T09:00:00Z'
 WHERE id = 'aaaaaaaa-1111-4000-8000-000000000dea';

\o /dev/null
DO $$
DECLARE
  pt probe_tables; t text;
  A  constant uuid := 'aaaaaaaa-0000-4000-8000-000000000001';
  a1 constant text := 'aaaaaaaa-0000-4000-8000-0000000000a1';
  a2 constant text := 'aaaaaaaa-0000-4000-8000-0000000000a2';
  L  constant text := 'aaaaaaaa-1111-4000-8000-00000000011e';
  M  constant text := 'aaaaaaaa-1111-4000-8000-0000000000aa';
  D  constant text := 'aaaaaaaa-1111-4000-8000-000000000dea';
  P  constant text := 'aaaaaaaa-1111-4000-8000-0000000000a2';
  o1 uuid; o2 uuid; n1 uuid; x1 uuid; b1 uuid;
  B  constant uuid := 'bbbbbbbb-0000-4000-8000-000000000002';
  au constant text := 'authenticated';
BEGIN
  FOR pt IN SELECT * FROM probe_tables LOOP
    t := pt.tbl;
    o1 := rid(pt.tag, 'o1'); o2 := rid(pt.tag, 'o2'); n1 := rid(pt.tag, 'n1'); x1 := rid(pt.tag, 'x1'); b1 := rid(pt.tag, 'b1');

    -- The seed itself.
    PERFORM probe(t, 'S1 seed: o1 holds L and summary_made', 'postgres', NULL, 'SELECT 1', o1, L, 'summary_made', 'ok');
    PERFORM probe(t, 'S2 seed: o2 holds D (now deleted) and summary_added', 'postgres', NULL, 'SELECT 1', o2, D, 'summary_added', 'ok');

    -- Undo / take off (PR-15): both in one statement.
    PERFORM probe(t, 'W1 undo: link and origin cleared together', au, A,
      format('UPDATE public.%I SET vet_visit_id = NULL, visit_origin = NULL WHERE id = %L', t, o1), o1, NULL, NULL, 'ok');
    -- The visit delete's release: link only.
    PERFORM probe(t, 'W2 visit delete release (link only): origin follows', au, A,
      format('UPDATE public.%I SET vet_visit_id = NULL WHERE id = %L', t, o1), o1, NULL, NULL, 'ok');
    PERFORM probe(t, 'W2b release of a row on a deleted visit: origin follows', au, A,
      format('UPDATE public.%I SET vet_visit_id = NULL WHERE id = %L', t, o2), o2, NULL, NULL, 'ok');
    -- An older build's upsert (no visit_origin in its payload).
    PERFORM probe(t, 'W3 old build upsert unlinks: origin follows', au, A,
      up(t, o1, a1, 'NULL', NULL, 'edited'), o1, NULL, NULL, 'ok');
    PERFORM probe(t, 'W3b old build upsert moves to M: origin cleared', au, A,
      up(t, o1, a1, quote_literal(M), NULL, 'edited'), o1, M, NULL, 'ok');
    PERFORM probe(t, 'W3c old build upsert, link unchanged: origin kept', au, A,
      up(t, o1, a1, quote_literal(L), NULL, 'edited'), o1, L, 'summary_made', 'ok');
    -- A move to another visit.
    PERFORM probe(t, 'W4 move to M, origin sent unchanged: cleared', au, A,
      format('UPDATE public.%I SET vet_visit_id = %L WHERE id = %L', t, M, o1), o1, M, NULL, 'ok');
    PERFORM probe(t, 'W4b move to M with a new origin: kept as sent', au, A,
      format('UPDATE public.%I SET vet_visit_id = %L, visit_origin = %L WHERE id = %L', t, M, 'summary_added', o1), o1, M, 'summary_added', 'ok');
    PERFORM probe(t, 'W4c add an unlinked row to L from a summary', au, A,
      format('UPDATE public.%I SET vet_visit_id = %L, visit_origin = %L WHERE id = %L', t, L, 'summary_added', n1), n1, L, 'summary_added', 'ok');
    -- A move to another pet.
    PERFORM probe(t, 'W5 move to pet a2 unlinked: origin follows', au, A,
      format('UPDATE public.%I SET pet_id = %L, vet_visit_id = NULL WHERE id = %L', t, a2, o1), o1, NULL, NULL, 'ok');
    PERFORM probe(t, 'W5b move to pet a2 linked to P, origin unchanged: cleared', au, A,
      format('UPDATE public.%I SET pet_id = %L, vet_visit_id = %L WHERE id = %L', t, a2, P, o1), o1, P, NULL, 'ok');
    PERFORM probe(t, 'W5c move to pet a2 keeping L: the same-pet guard refuses (unchanged)', au, A,
      format('UPDATE public.%I SET pet_id = %L WHERE id = %L', t, a2, o1), NULL, NULL, NULL, '23514');
    -- 128's release.
    PERFORM probe(t, 'W6 stale link to deleted D on o1: 128 keeps L, origin kept', au, A,
      format('UPDATE public.%I SET vet_visit_id = %L WHERE id = %L', t, D, o1), o1, L, 'summary_made', 'ok');
    PERFORM probe(t, 'W6b link n1 to deleted D with an origin: 128 releases, origin cleared, not refused', au, A,
      format('UPDATE public.%I SET vet_visit_id = %L, visit_origin = %L WHERE id = %L', t, D, 'summary_added', n1), n1, NULL, NULL, 'ok');
    PERFORM probe(t, 'W6c new row on deleted D with an origin: 128 releases, origin cleared', au, A,
      up(t, x1, a1, quote_literal(D), quote_literal('summary_made'), 'new'), x1, NULL, NULL, 'ok');
    PERFORM probe(t, 'W6d move o1 to deleted D with a new origin: 128 keeps L, origin as sent', au, A,
      format('UPDATE public.%I SET vet_visit_id = %L, visit_origin = %L WHERE id = %L', t, D, 'summary_added', o1), o1, L, 'summary_added', 'ok');
    PERFORM probe(t, 'W6e stale link to deleted D sending no origin: 128 keeps L, origin kept (F1)', au, A,
      format('UPDATE public.%I SET vet_visit_id = %L, visit_origin = NULL WHERE id = %L', t, D, o1), o1, L, 'summary_made', 'ok');
    -- The FK's ON DELETE SET NULL (a hard delete of the visit; clients hold none since 126).
    PERFORM probe(t, 'W7 FK SET NULL: origin follows, delete not refused', 'postgres', NULL,
      format('DELETE FROM public.vet_visits WHERE id = %L', L), o1, NULL, NULL, 'ok');
    -- A stale phone's whole-row upsert.
    PERFORM probe(t, 'W8 stale new-build upsert, link NULL with the old origin: cleared', au, A,
      up(t, o1, a1, 'NULL', quote_literal('summary_made'), 'stale'), o1, NULL, NULL, 'ok');
    PERFORM probe(t, 'W8b stale upsert restoring link and origin after a take off: both kept (LWW)', au, A,
      format('UPDATE public.%I SET vet_visit_id = NULL, visit_origin = NULL WHERE id = %L; ', t, o1)
      || up(t, o1, a1, quote_literal(L), quote_literal('summary_made'), 'stale'), o1, L, 'summary_made', 'ok');
    PERFORM probe(t, 'W9 stale new-build upsert, link unchanged, no origin: origin kept (F1)', au, A,
      up(t, o1, a1, quote_literal(L), 'NULL', 'stale'), o1, L, 'summary_made', 'ok');
    PERFORM probe(t, 'W9b an origin cannot be cleared while the link stays', au, A,
      format('UPDATE public.%I SET visit_origin = NULL WHERE id = %L', t, o1), o1, L, 'summary_made', 'ok');
    -- Another account (C-31): one refusal, whatever A's visit is.
    PERFORM probe(t, 'X1 B links its row to A''s live visit with an origin: refused', au, B,
      format('UPDATE public.%I SET vet_visit_id = %L, visit_origin = %L WHERE id = %L', t, L, 'summary_made', b1), NULL, NULL, NULL, '23514');
    PERFORM probe(t, 'X2 B links its row to A''s deleted visit with an origin: refused', au, B,
      format('UPDATE public.%I SET vet_visit_id = %L, visit_origin = %L WHERE id = %L', t, D, 'summary_made', b1), NULL, NULL, NULL, '23514');
    PERFORM probe(t, 'X3 B links its row to no visit at all with an origin: refused', au, B,
      format('UPDATE public.%I SET vet_visit_id = %L, visit_origin = %L WHERE id = %L', t, 'aaaaaaaa-1111-4000-8000-0000000000ff', 'summary_made', b1), NULL, NULL, NULL, '23514');
    PERFORM probe(t, 'X4 B writes the origin on A''s row: no row', au, B,
      format('DO $x$ DECLARE n int; BEGIN UPDATE public.%I SET visit_origin = NULL, vet_visit_id = NULL WHERE id = %L; GET DIAGNOSTICS n = ROW_COUNT; IF n <> 0 THEN RAISE EXCEPTION %L; END IF; END $x$', t, o1, 'B reached A''s row'), o1, L, 'summary_made', 'ok');
    -- Ordinary edits never judge the row (C-38).
    PERFORM probe(t, 'E1 name edit on o1: origin kept', au, A,
      format('UPDATE public.%I SET name = %L WHERE id = %L', t, 'e', o1), o1, L, 'summary_made', 'ok');
    PERFORM probe(t, 'E2 name edit on o2 (linked to a deleted visit): writable, kept', au, A,
      format('UPDATE public.%I SET name = %L WHERE id = %L', t, 'e', o2), o2, D, 'summary_added', 'ok');
    -- New rows.
    PERFORM probe(t, 'N1 new row from a summary on L', au, A,
      up(t, x1, a1, quote_literal(L), quote_literal('summary_made'), 'new'), x1, L, 'summary_made', 'ok');
    PERFORM probe(t, 'N2 new row with an origin and no link: origin cleared, not refused', au, A,
      up(t, x1, a1, 'NULL', quote_literal('summary_made'), 'new'), x1, NULL, NULL, 'ok');
    PERFORM probe(t, 'N3 old build new row: no origin', au, A,
      up(t, x1, a1, quote_literal(L), NULL, 'new'), x1, L, NULL, 'ok');
    -- The CHECKs.
    PERFORM probe(t, 'C1 an unknown value is refused', au, A,
      format('UPDATE public.%I SET visit_origin = %L WHERE id = %L', t, 'vet_said', o1), NULL, NULL, NULL, '23514');
    PERFORM probe(t, 'C2 a boolean-ish value is refused', au, A,
      up(t, x1, a1, quote_literal(L), quote_literal('true'), 'new'), NULL, NULL, NULL, '23514');
    PERFORM probe(t, 'C3 with triggers skipped, the needs-link CHECK is the floor', 'postgres', NULL,
      format('SET LOCAL session_replication_role = replica; UPDATE public.%I SET vet_visit_id = NULL WHERE id = %L', t, o1), NULL, NULL, NULL, '23514');
  END LOOP;
END $$;

-- C-31: the three cross-account refusals carry one message, with the visit
-- id B sent masked, so none tells B whether A's visit exists or is deleted.
INSERT INTO probe_results (tbl, label, want, got, msg)
SELECT tbl, 'X5 X1-X3 carry one message', '1',
       count(DISTINCT regexp_replace(msg, '[0-9a-f]{8}-[0-9a-f-]{27}', 'ID', 'g'))::text, ''
  FROM probe_results WHERE label LIKE 'X_ B links%' GROUP BY tbl;

-- Order: the origin trigger is the last BEFORE row trigger on each table,
-- checked against this probe's bindings (production's names, 2026-12-09).
DO $$ DECLARE pt probe_tables; last text; BEGIN
  FOR pt IN SELECT * FROM probe_tables LOOP
    SELECT t.tgname INTO last FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     WHERE c.relname = pt.tbl AND NOT t.tgisinternal AND (t.tgtype & 2) = 2
     ORDER BY t.tgname COLLATE "C" DESC LIMIT 1;
    INSERT INTO probe_results (tbl, label, want, got, msg)
    VALUES (pt.tbl, 'O1 zz_visit_origin fires last', 'trg_' || pt.tbl || '_zz_visit_origin', coalesce(last, 'none'), '');
  END LOOP;
END $$;
\o

SELECT tbl, label, want, got, CASE WHEN want = got THEN '' ELSE 'MISMATCH ' || msg END AS note
  FROM probe_results ORDER BY n;

DO $$ DECLARE bad int; BEGIN
  SELECT count(*) INTO bad FROM probe_results WHERE want <> got;
  IF bad > 0 THEN RAISE EXCEPTION '% case(s) mismatched', bad; END IF;
  RAISE NOTICE 'all % cases as wanted', (SELECT count(*) FROM probe_results);
END $$;
