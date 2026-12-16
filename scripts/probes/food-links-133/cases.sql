-- Probe cases for migration 133 (CUL-3188). The Done-when line: "a food row
-- holds one web link readable only by its account, and an account deletion
-- leaves none." Every case runs in its own subtransaction and is rolled back,
-- so cases never depend on each other; the seed is the only shared state.
--
--   P  the address rule (criterion 7) and the column caps
--   R  Remove empties all five, the server doing it itself (D-L4)
--   X  another account, and anon, can neither read nor change a food's link
--   D  deleting an account, or a food, leaves no address anywhere in public
--   S  the scrub trigger's shape: last, INVOKER, EXECUTE revoked

\set QUIET on
\o /dev/null

CREATE TABLE probe_results (n serial, label text, want text, got text, msg text);

-- Runs `stmt` as `who` with `sub` as the JWT subject, then `chk` as postgres
-- (production's server: sees every row). Records `chk`'s text, or the
-- SQLSTATE the write failed with.
CREATE FUNCTION probe(label text, who text, sub uuid, stmt text, chk text, want text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text; m text := '';
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(sub::text, ''), true);
    IF who <> 'postgres' THEN EXECUTE format('SET LOCAL ROLE %I', who); END IF;
    IF stmt IS NOT NULL THEN EXECUTE stmt; END IF;
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claim.sub', '', true);
    IF chk IS NOT NULL THEN EXECUTE chk INTO got; ELSE got := 'ok'; END IF;
    RAISE EXCEPTION 'probe_done:%', coalesce(got, 'NULL');
  EXCEPTION WHEN others THEN
    IF SQLERRM LIKE 'probe_done:%' THEN got := substr(SQLERRM, 12);
    ELSE got := SQLSTATE; m := SQLERRM; END IF;
  END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO probe_results (label, want, got, msg) VALUES (label, want, got, m);
END;
$$;

-- Runs `q` AS `who` (so RLS applies) and records its text.
CREATE FUNCTION probe_as(label text, who text, sub uuid, q text, want text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text; m text := '';
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(sub::text, ''), true);
    EXECUTE format('SET LOCAL ROLE %I', who);
    EXECUTE q INTO got;
    RAISE EXCEPTION 'probe_done:%', coalesce(got, 'NULL');
  EXCEPTION WHEN others THEN
    IF SQLERRM LIKE 'probe_done:%' THEN got := substr(SQLERRM, 12);
    ELSE got := SQLSTATE; m := SQLERRM; END IF;
  END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO probe_results (label, want, got, msg) VALUES (label, want, got, m);
END;
$$;

-- Every place in public an address could survive: every row of every table
-- (the probe's own excluded), as JSON text.
CREATE FUNCTION rows_holding(needle text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE t record; c int; total int := 0;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname NOT LIKE 'probe\_%' LOOP
    EXECUTE format('SELECT count(*) FROM public.%I x WHERE row_to_json(x)::text LIKE %L', t.relname, '%' || needle || '%')
      INTO c;
    total := total + c;
  END LOOP;
  RETURN total;
END;
$$;

-- Account A owns food fa, with a link. Account B owns food fb, with its own.
INSERT INTO auth.users (id) VALUES ('aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.food_items (id, brand, product_name, format, created_by_user_id,
                               link_url, link_title, link_site_name, link_preview_status, link_added_at)
VALUES
  ('aaaaaaaa-f00d-4000-8000-0000000000fa', 'Acme', 'Duck', 'dry', 'aaaaaaaa-0000-4000-8000-000000000001',
   'https://shop.example/dp/secret-a', 'Acme Duck', 'Shop', 'ok', '2026-12-16T12:00:00Z'),
  ('bbbbbbbb-f00d-4000-8000-0000000000fb', 'Acme', 'Fish', 'wet', 'bbbbbbbb-0000-4000-8000-000000000002',
   'https://shop.example/dp/secret-b', 'Acme Fish', 'Shop', 'ok', '2026-12-16T12:00:00Z');

\set A '''aaaaaaaa-0000-4000-8000-000000000001'''
\set B '''bbbbbbbb-0000-4000-8000-000000000002'''
\set FA '''aaaaaaaa-f00d-4000-8000-0000000000fa'''

-- ---------------------------------------------------------------- P
-- A writes its own food's link; the stored address is read back.
CREATE FUNCTION setlink(addr text) RETURNS text LANGUAGE sql AS $$
  SELECT format('UPDATE public.food_items SET link_url = %L, link_added_at = now() WHERE id = %L',
                addr, 'aaaaaaaa-f00d-4000-8000-0000000000fa')
$$;
\set CHK_URL '''SELECT link_url FROM public.food_items WHERE id = ''''aaaaaaaa-f00d-4000-8000-0000000000fa'''''''

SELECT probe('P1 https is kept as given', 'authenticated', :A, setlink('https://www.chewy.com/dp/123?x=1#y'), :CHK_URL, 'https://www.chewy.com/dp/123?x=1#y');
SELECT probe('P2 http is kept', 'authenticated', :A, setlink('http://example.com'), :CHK_URL, 'http://example.com');
SELECT probe('P3 upper-case scheme and a port', 'authenticated', :A, setlink('HTTPS://EXAMPLE.COM:8443/a'), :CHK_URL, 'HTTPS://EXAMPLE.COM:8443/a');
SELECT probe('P4 javascript: is refused', 'authenticated', :A, setlink('javascript:alert(1)'), NULL, '23514');
SELECT probe('P5 a sign-in name is refused', 'authenticated', :A, setlink('https://user@example.com/'), NULL, '23514');
SELECT probe('P6 a space in the host is refused', 'authenticated', :A, setlink('https://exa mple.com/'), NULL, '23514');
SELECT probe('P7 a line break is refused', 'authenticated', :A, setlink(E'https://example.com/\nx'), NULL, '23514');
SELECT probe('P8 ftp is refused', 'authenticated', :A, setlink('ftp://example.com/'), NULL, '23514');
SELECT probe('P9 a backslash host is refused', 'authenticated', :A, setlink('https://example.com\evil.com/'), NULL, '23514');
SELECT probe('P10 2,048 characters is kept', 'authenticated', :A, setlink('https://e.com/' || repeat('a', 2048 - 14)),
             'SELECT char_length(link_url)::text FROM public.food_items WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), '2048');
SELECT probe('P11 2,049 characters is refused', 'authenticated', :A, setlink('https://e.com/' || repeat('a', 2049 - 14)), NULL, '23514');
SELECT probe('P12 an unknown preview status is refused', 'authenticated', :A,
             'UPDATE public.food_items SET link_preview_status = ''loading'' WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), NULL, '23514');
SELECT probe('P13 a 201-character title is refused', 'authenticated', :A,
             'UPDATE public.food_items SET link_title = repeat(''t'', 201) WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), NULL, '23514');
SELECT probe('P14 a 201-character site name is refused', 'authenticated', :A,
             'UPDATE public.food_items SET link_site_name = repeat(''s'', 201) WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), NULL, '23514');
SELECT probe('P15 A adds a food with a link offline (insert)', 'authenticated', :A,
             'INSERT INTO public.food_items (id, brand, product_name, format, created_by_user_id, link_url, link_added_at) VALUES (''aaaaaaaa-f00d-4000-8000-0000000000f2'', ''B'', ''P'', ''dry'', ''aaaaaaaa-0000-4000-8000-000000000001'', ''https://example.com/p'', now())',
             'SELECT link_url FROM public.food_items WHERE id = ''aaaaaaaa-f00d-4000-8000-0000000000f2''', 'https://example.com/p');

-- ---------------------------------------------------------------- R
\set CHK_FIVE '''SELECT concat_ws(''''|'''', coalesce(link_url,''''-''''), coalesce(link_title,''''-''''), coalesce(link_site_name,''''-''''), coalesce(link_preview_status,''''-''''), coalesce(link_added_at::text,''''-'''')) FROM public.food_items WHERE id = ''''aaaaaaaa-f00d-4000-8000-0000000000fa'''''''

SELECT probe('R1 Remove names only the address; all five empty', 'authenticated', :A,
             'UPDATE public.food_items SET link_url = NULL WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), :CHK_FIVE, '-|-|-|-|-');
SELECT probe('R2 a stale write sends a title with no address; lands empty, never refused', 'authenticated', :A,
             'UPDATE public.food_items SET link_url = NULL, link_title = ''old'', link_site_name = ''old'', link_preview_status = ''ok'', link_added_at = now() WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), :CHK_FIVE, '-|-|-|-|-');
SELECT probe('R3 an insert with a title and no address lands empty', 'authenticated', :A,
             'INSERT INTO public.food_items (id, brand, product_name, format, created_by_user_id, link_title, link_preview_status) VALUES (''aaaaaaaa-f00d-4000-8000-0000000000f3'', ''B'', ''P'', ''dry'', ''aaaaaaaa-0000-4000-8000-000000000001'', ''t'', ''ok'')',
             'SELECT coalesce(link_title, ''-'') || coalesce(link_preview_status, ''-'') FROM public.food_items WHERE id = ''aaaaaaaa-f00d-4000-8000-0000000000f3''', '--');
SELECT probe('R4 with the trigger off, the CHECK still refuses a title without an address', 'postgres', NULL,
             'ALTER TABLE public.food_items DISABLE TRIGGER trg_food_items_zz_link_scrub; UPDATE public.food_items SET link_url = NULL WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), NULL, '23514');
SELECT probe('R5 a server write (service_role) is scrubbed the same', 'service_role', NULL,
             'UPDATE public.food_items SET link_url = NULL WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), :CHK_FIVE, '-|-|-|-|-');
SELECT probe('R6 Replace that leaves the site unsent drops the old page''s site', 'authenticated', :A,
             'UPDATE public.food_items SET link_url = ''https://example.com/new'', link_title = NULL, link_preview_status = ''pending'', link_added_at = ''2026-12-17T00:00:00Z'' WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'),
             :CHK_FIVE, 'https://example.com/new|-|-|pending|2026-12-17 00:00:00+00');
SELECT probe('R9 Replace with the new page''s preview keeps it', 'authenticated', :A,
             'UPDATE public.food_items SET link_url = ''https://example.com/new'', link_title = ''New page'', link_site_name = ''New'', link_preview_status = ''ok'', link_added_at = ''2026-12-17T00:00:00Z'' WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'),
             :CHK_FIVE, 'https://example.com/new|New page|New|ok|2026-12-17 00:00:00+00');
SELECT probe('R10 an address-only Replace leaves nothing of the old page and is dated anew', 'authenticated', :A,
             'UPDATE public.food_items SET link_url = ''https://example.com/new'' WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'),
             'SELECT concat_ws(''|'', link_url, coalesce(link_title, ''-''), coalesce(link_site_name, ''-''), link_preview_status, (link_added_at > ''2026-12-16T12:00:00Z'')::text) FROM public.food_items WHERE id = ''aaaaaaaa-f00d-4000-8000-0000000000fa''',
             'https://example.com/new|-|-|none|true');
SELECT probe('R11 a write that keeps the address keeps its preview', 'authenticated', :A,
             'UPDATE public.food_items SET link_url = ''https://shop.example/dp/secret-a'', brand = ''Acme'' WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'),
             :CHK_FIVE, 'https://shop.example/dp/secret-a|Acme Duck|Shop|ok|2026-12-16 12:00:00+00');
SELECT probe('R7 archiving a food keeps its link', 'authenticated', :A,
             'UPDATE public.food_items SET archived_at = now() WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), :CHK_URL, 'https://shop.example/dp/secret-a');
SELECT probe('R8 an older build''s write that names no link column leaves the link', 'authenticated', :A,
             'INSERT INTO public.food_items (id, brand, product_name, format, created_by_user_id) VALUES (' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa') || ', ''Acme'', ''Duck'', ''dry'', ''aaaaaaaa-0000-4000-8000-000000000001'') ON CONFLICT (id) DO UPDATE SET brand = EXCLUDED.brand, product_name = EXCLUDED.product_name',
             :CHK_URL, 'https://shop.example/dp/secret-a');

-- ---------------------------------------------------------------- X
SELECT probe_as('X0 A reads its own link', 'authenticated', :A,
                'SELECT link_url FROM public.food_items WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), 'https://shop.example/dp/secret-a');
SELECT probe_as('X1 B reads no row of A''s', 'authenticated', :B,
                'SELECT count(*)::text FROM public.food_items WHERE created_by_user_id = ''aaaaaaaa-0000-4000-8000-000000000001''', '0');
SELECT probe_as('X2 B sees no address but its own', 'authenticated', :B,
                'SELECT string_agg(link_url, '','') FROM public.food_items', 'https://shop.example/dp/secret-b');
SELECT probe_as('X3 B cannot probe A''s address by filter', 'authenticated', :B,
                'SELECT count(*)::text FROM public.food_items WHERE link_url LIKE ''%secret-a%''', '0');
SELECT probe_as('X4 anon reads nothing', 'anon', NULL,
                'SELECT count(*)::text FROM public.food_items', '0');
SELECT probe('X5 B cannot blank A''s link', 'authenticated', :B,
             'UPDATE public.food_items SET link_url = NULL WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), :CHK_URL, 'https://shop.example/dp/secret-a');
SELECT probe('X6 B cannot point A''s food elsewhere', 'authenticated', :B,
             'UPDATE public.food_items SET link_url = ''https://evil.example/'' WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), :CHK_URL, 'https://shop.example/dp/secret-a');
SELECT probe('X7 anon cannot blank A''s link', 'anon', NULL,
             'UPDATE public.food_items SET link_url = NULL WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'), :CHK_URL, 'https://shop.example/dp/secret-a');
SELECT probe('X8 B''s upsert onto A''s food id is refused', 'authenticated', :B,
             'INSERT INTO public.food_items (id, brand, product_name, format, created_by_user_id, link_url) VALUES (' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa') || ', ''x'', ''x'', ''dry'', ''bbbbbbbb-0000-4000-8000-000000000002'', ''https://evil.example/'') ON CONFLICT (id) DO UPDATE SET link_url = EXCLUDED.link_url',
             NULL, '23514');
SELECT probe('X9 B''s UPDATE ... RETURNING on A''s food returns nothing', 'authenticated', :B,
             'DO $d$ DECLARE r text; BEGIN UPDATE public.food_items SET brand = brand WHERE id = ''aaaaaaaa-f00d-4000-8000-0000000000fa'' RETURNING link_url INTO r; IF r IS NOT NULL THEN RAISE EXCEPTION ''leak''; END IF; END $d$',
             NULL, 'ok');

-- ---------------------------------------------------------------- D
-- The account deletion: delete-account's admin deleteUser removes auth.users,
-- and 033's FK cascades. Run as postgres, the server.
SELECT probe('D1 deleting A leaves no food of A''s', 'postgres', NULL,
             'DELETE FROM auth.users WHERE id = ''aaaaaaaa-0000-4000-8000-000000000001''',
             'SELECT count(*)::text FROM public.food_items WHERE created_by_user_id = ''aaaaaaaa-0000-4000-8000-000000000001''', '0');
SELECT probe('D2 deleting A leaves A''s address nowhere in public', 'postgres', NULL,
             'DELETE FROM auth.users WHERE id = ''aaaaaaaa-0000-4000-8000-000000000001''',
             'SELECT rows_holding(''secret-a'')::text', '0');
SELECT probe('D3 deleting A leaves A''s title nowhere in public', 'postgres', NULL,
             'DELETE FROM auth.users WHERE id = ''aaaaaaaa-0000-4000-8000-000000000001''',
             'SELECT rows_holding(''Acme Duck'')::text', '0');
SELECT probe('D4 deleting A keeps B''s link (not over-deleting)', 'postgres', NULL,
             'DELETE FROM auth.users WHERE id = ''aaaaaaaa-0000-4000-8000-000000000001''',
             'SELECT link_url FROM public.food_items WHERE id = ''bbbbbbbb-f00d-4000-8000-0000000000fb''', 'https://shop.example/dp/secret-b');
SELECT probe('D5 deleting A records the id in the ledger, and nothing of the link', 'postgres', NULL,
             'DELETE FROM auth.users WHERE id = ''aaaaaaaa-0000-4000-8000-000000000001''',
             'SELECT count(*)::text FROM public.food_item_retired_ids WHERE id = ''aaaaaaaa-f00d-4000-8000-0000000000fa''', '1');
SELECT probe('D6 A deleting its own food leaves its address nowhere', 'authenticated', :A,
             'DELETE FROM public.food_items WHERE id = ' || quote_literal('aaaaaaaa-f00d-4000-8000-0000000000fa'),
             'SELECT rows_holding(''secret-a'')::text', '0');
SELECT probe('D7 the non-vacuity floor: before any deletion the needle is found', 'postgres', NULL, NULL,
             'SELECT rows_holding(''secret-a'')::text', '1');

-- ---------------------------------------------------------------- S
SELECT probe('S1 the scrub is the last BEFORE row trigger on food_items', 'postgres', NULL, NULL,
             'SELECT t.tgname::text FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relname = ''food_items'' AND NOT t.tgisinternal AND (t.tgtype & 2) = 2 ORDER BY t.tgname COLLATE "C" DESC LIMIT 1',
             'trg_food_items_zz_link_scrub');
SELECT probe('S2 the scrub fires on INSERT and UPDATE', 'postgres', NULL, NULL,
             'SELECT ((tgtype & 4) <> 0 AND (tgtype & 16) <> 0)::text FROM pg_trigger WHERE tgname = ''trg_food_items_zz_link_scrub''', 'true');
SELECT probe('S3 the scrub is INVOKER', 'postgres', NULL, NULL,
             'SELECT prosecdef::text FROM pg_proc WHERE proname = ''food_items_link_scrub''', 'false');
SELECT probe('S4 no client role may EXECUTE the scrub', 'postgres', NULL, NULL,
             'SELECT (has_function_privilege(''anon'', ''public.food_items_link_scrub()'', ''EXECUTE'') OR has_function_privilege(''authenticated'', ''public.food_items_link_scrub()'', ''EXECUTE''))::text', 'false');
SELECT probe('S5 no policy changed: food_items holds 033''s four, owner-keyed', 'postgres', NULL, NULL,
             'SELECT count(*)::text FROM pg_policies WHERE tablename = ''food_items'' AND (qual LIKE ''%created_by_user_id = auth.uid()%'' OR with_check LIKE ''%created_by_user_id = auth.uid()%'')', '4');

\o

SELECT label, want, got, CASE WHEN want = got THEN '' ELSE 'MISMATCH ' || msg END AS note
  FROM probe_results ORDER BY n;

DO $$ DECLARE bad int; BEGIN
  SELECT count(*) INTO bad FROM probe_results WHERE want <> got;
  IF bad > 0 THEN RAISE EXCEPTION '% case(s) mismatched', bad; END IF;
  RAISE NOTICE 'all % cases as wanted', (SELECT count(*) FROM probe_results);
END $$;
