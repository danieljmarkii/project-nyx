-- Attack cases for migration 132 (Links PR-01, CUL-3179). Every case runs in its
-- own subtransaction and is rolled back, so cases never depend on each other;
-- the seed is the only shared state. Each records what it got against what it
-- wants; the run fails on any mismatch.
--
-- A case's result is 'ok:<rows>' or a SQLSTATE. A case with a check appends
-- '|<check>', where the check is a query read as postgres after the statement,
-- inside the same subtransaction (so it sees the write before the rollback).
--
-- Done when (CUL-3179): a row can be written only by its pet's owner, only for
-- a log of the same pet, a link only as a web address and a phone clip never
-- with one; a removal, of the item or of its log, leaves no address, title,
-- label or site name; deleting a pet or an account leaves no row.
-- Sections W (who), S (same pet), A (address), D (device), R (removal),
-- L (removed log), I (identity), U (upsert), X (oracle), G (grants),
-- P (pet and account deletion), C (catalog).

CREATE TABLE probe_results (n serial, label text, who text, want text, got text, msg text);

CREATE FUNCTION probe(label text, who text, sub uuid, stmt text, want text, chk text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  got text;
  m   text := '';
  n   bigint;
  c   text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(sub::text, ''), true);
    IF who <> 'postgres' THEN
      EXECUTE format('SET LOCAL ROLE %I', who);
    END IF;
    EXECUTE stmt;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXECUTE 'RESET ROLE';
    IF chk IS NOT NULL THEN
      EXECUTE chk INTO c;
      RAISE EXCEPTION 'probe_ok %|%', n, coalesce(c, '<null>');
    END IF;
    RAISE EXCEPTION 'probe_ok %', n;
  EXCEPTION WHEN others THEN
    IF SQLERRM LIKE 'probe_ok %' THEN got := 'ok:' || substr(SQLERRM, 10);
    ELSE got := SQLSTATE; m := SQLERRM; END IF;
  END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO probe_results (label, who, want, got, msg) VALUES (label, who, want, got, m);
END;
$$;

-- ── Seed ─────────────────────────────────────────────────────────────────────
-- Account A: pets a1 and a2. Account B: pet b1. Account C: no pet (C-31's shape).
-- Logs: ea1 (a1, live), ea2 (a2, live), eam (a1, live; moved in M cases),
-- ead (a1, removed), eb1 (b1, live).
-- Links: la1 (a live link on ea1), lad (a live clip marker on ea1),
-- lat (a removed link on ea1), lam (a live link on eam), lb1 (B's live link).
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-000000000002'),
  ('cccccccc-0000-4000-8000-000000000003');
INSERT INTO public.pets (id, user_id) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('aaaaaaaa-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.events (id, pet_id, deleted_at) VALUES
  ('aaaaaaaa-1111-4000-8000-0000000000e1', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL),
  ('aaaaaaaa-1111-4000-8000-0000000000e2', 'aaaaaaaa-0000-4000-8000-0000000000a2', NULL),
  ('aaaaaaaa-1111-4000-8000-0000000000e3', 'aaaaaaaa-0000-4000-8000-0000000000a1', NULL),
  ('aaaaaaaa-1111-4000-8000-0000000000ed', 'aaaaaaaa-0000-4000-8000-0000000000a1', NOW() - interval '1 day'),
  ('bbbbbbbb-1111-4000-8000-0000000000e1', 'bbbbbbbb-0000-4000-8000-0000000000b1', NULL);
INSERT INTO public.event_links (id, event_id, pet_id, source, url, title, label, site_name, kind, preview_status, duration_s, device_kind, deleted_at, holder_id) VALUES
  ('aaaaaaaa-2222-4000-8000-000000000001', 'aaaaaaaa-1111-4000-8000-0000000000e1', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   'link', 'https://drive.google.com/file/d/abc/view', 'IMG_4821.MOV', 'Tuesday cough', 'Google Drive', 'video', 'ok', NULL, NULL, NULL, NULL),
  ('aaaaaaaa-2222-4000-8000-000000000002', 'aaaaaaaa-1111-4000-8000-0000000000e1', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   'device', NULL, NULL, 'On the rug', NULL, 'video', NULL, 42, 'iPhone', NULL, 'aaaaaaaa-5555-4000-8000-000000000001'),
  ('aaaaaaaa-2222-4000-8000-000000000003', 'aaaaaaaa-1111-4000-8000-0000000000e1', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   'link', NULL, NULL, NULL, NULL, 'page', 'none', NULL, NULL, NOW() - interval '2 hours', NULL),
  ('aaaaaaaa-2222-4000-8000-000000000004', 'aaaaaaaa-1111-4000-8000-0000000000e3', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   'link', 'https://youtu.be/xyz', 'A page title', NULL, 'YouTube', 'video', 'ok', NULL, NULL, NULL, NULL),
  ('bbbbbbbb-2222-4000-8000-000000000001', 'bbbbbbbb-1111-4000-8000-0000000000e1', 'bbbbbbbb-0000-4000-8000-0000000000b1',
   'link', 'https://www.dropbox.com/s/secret/clip.mov', 'clip.mov', 'B''s secret', 'Dropbox', 'video', 'ok', NULL, NULL, NULL, NULL);

-- Shorthand for statements.
CREATE FUNCTION ins(id text, ev text, pet text, src text, url text, extra_cols text DEFAULT '', extra_vals text DEFAULT '')
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT format('INSERT INTO public.event_links (id, event_id, pet_id, source, url%s) VALUES (%L, %L, %L, %L, %s%s)',
                extra_cols, id, ev, pet, src, coalesce(quote_literal(url), 'NULL'), extra_vals)
$$;
-- The sync push's shape: an upsert of the whole row (PR-02 will send this).
CREATE FUNCTION ups(id text, ev text, pet text, src text, url text, lbl text, del text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT format('INSERT INTO public.event_links (id, event_id, pet_id, source, url, label, deleted_at) VALUES (%L, %L, %L, %L, %s, %s, %s)
                 ON CONFLICT (id) DO UPDATE SET event_id = EXCLUDED.event_id, pet_id = EXCLUDED.pet_id, source = EXCLUDED.source,
                   url = EXCLUDED.url, label = EXCLUDED.label, deleted_at = EXCLUDED.deleted_at',
                id, ev, pet, src, coalesce(quote_literal(url), 'NULL'), coalesce(quote_literal(lbl), 'NULL'), coalesce(quote_literal(del), 'NULL'))
$$;

-- ids
\set A   '''aaaaaaaa-0000-4000-8000-000000000001'''
\set B   '''bbbbbbbb-0000-4000-8000-000000000002'''
\set C   '''cccccccc-0000-4000-8000-000000000003'''
\set a1  'aaaaaaaa-0000-4000-8000-0000000000a1'
\set a2  'aaaaaaaa-0000-4000-8000-0000000000a2'
\set b1  'bbbbbbbb-0000-4000-8000-0000000000b1'
\set ea1 'aaaaaaaa-1111-4000-8000-0000000000e1'
\set ea2 'aaaaaaaa-1111-4000-8000-0000000000e2'
\set eam 'aaaaaaaa-1111-4000-8000-0000000000e3'
\set ead 'aaaaaaaa-1111-4000-8000-0000000000ed'
\set eb1 'bbbbbbbb-1111-4000-8000-0000000000e1'
\set la1 'aaaaaaaa-2222-4000-8000-000000000001'
\set lad 'aaaaaaaa-2222-4000-8000-000000000002'
\set lat 'aaaaaaaa-2222-4000-8000-000000000003'
\set lam 'aaaaaaaa-2222-4000-8000-000000000004'
\set lb1 'bbbbbbbb-2222-4000-8000-000000000001'
\set new 'aaaaaaaa-3333-4000-8000-000000000001'

-- A row's address fields, joined, for checks: url|title|label|site_name|removed
CREATE FUNCTION row_of(rid uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(url, '∅') || '|' || coalesce(title, '∅') || '|' || coalesce(label, '∅') || '|'
      || coalesce(site_name, '∅') || '|' || (deleted_at IS NOT NULL)::text
    FROM public.event_links WHERE id = rid
$$;

-- ── W: who may write ─────────────────────────────────────────────────────────
SELECT probe('W owner adds a link to her pet''s log', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'link', 'https://drive.google.com/file/d/q/view'), 'ok:1');
SELECT probe('W another account adds to A''s pet and log', 'authenticated', :B,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/'), '23514');
SELECT probe('W zero-pet account adds to A''s pet and log', 'authenticated', :C,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/'), '23514');
SELECT probe('W anon adds to A''s pet and log', 'anon', NULL,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/'), '42501');
SELECT probe('W another account reads A''s links', 'authenticated', :B,
  format('SELECT * FROM public.event_links WHERE pet_id = %L', :'a1'), 'ok:0');
SELECT probe('W anon reads any link', 'anon', NULL,
  'SELECT * FROM public.event_links', '42501');
SELECT probe('W owner reads her own links', 'authenticated', :A,
  format('SELECT * FROM public.event_links WHERE pet_id = %L', :'a1'), 'ok:4');
SELECT probe('W another account edits A''s link (RLS hides it)', 'authenticated', :B,
  format('UPDATE public.event_links SET label = %L WHERE id = %L', 'pwned', :'la1'), 'ok:0');
SELECT probe('W another account removes A''s link (RLS hides it)', 'authenticated', :B,
  format('UPDATE public.event_links SET deleted_at = now() WHERE id = %L', :'la1'),
  'ok:0|https://drive.google.com/file/d/abc/view|IMG_4821.MOV|Tuesday cough|Google Drive|false',
  format('SELECT row_of(%L)', :'la1'));
SELECT probe('W another account moves her own link onto A''s pet', 'authenticated', :B,
  format('UPDATE public.event_links SET pet_id = %L WHERE id = %L', :'a1', :'lb1'), '23514');

-- ── S: only for a log of the same pet ────────────────────────────────────────
SELECT probe('S owner names her other pet''s log', 'authenticated', :A,
  ins(:'new', :'ea2', :'a1', 'link', 'https://example.com/'), '23514');
SELECT probe('S owner names B''s log under her own pet', 'authenticated', :A,
  ins(:'new', :'eb1', :'a1', 'link', 'https://example.com/'), '23514');
SELECT probe('S owner names a log that does not exist', 'authenticated', :A,
  ins(:'new', 'aaaaaaaa-1111-4000-8000-0000000000ff', :'a1', 'link', 'https://example.com/'), '23514');
SELECT probe('S service role names another pet''s log', 'service_role', NULL,
  ins(:'new', :'ea2', :'a1', 'link', 'https://example.com/'), '23514');

-- ── A: a link only as a web address (the one pattern) ───────────────────────
SELECT probe('A https', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https://www.dropbox.com/s/x/y.mov?dl=0'), 'ok:1');
SELECT probe('A http', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'http://example.com'), 'ok:1');
SELECT probe('A upper-case scheme', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'HTTPS://EXAMPLE.COM/A'), 'ok:1');
SELECT probe('A an @ in the path', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https://medium.com/@nyx/post'), 'ok:1');
SELECT probe('A a port', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https://example.com:8443/v'), 'ok:1');
SELECT probe('A a fragment straight after the host', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https://example.com#t=10'), 'ok:1');
SELECT probe('A exactly 2,048 characters', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/' || repeat('a', 2048 - 20)), 'ok:1');
SELECT probe('A 2,049 characters', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/' || repeat('a', 2049 - 20)), '23514');
SELECT probe('A javascript:', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'javascript:alert(1)'), '23514');
SELECT probe('A data:', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'data:text/html,<b>x</b>'), '23514');
SELECT probe('A file://', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'file:///etc/passwd'), '23514');
SELECT probe('A ftp://', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'ftp://example.com/x'), '23514');
SELECT probe('A an app scheme', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'culprit://event/1'), '23514');
SELECT probe('A a bare host', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'drive.google.com/file/d/q'), '23514');
SELECT probe('A no host', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https://'), '23514');
SELECT probe('A no host, a path', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https:///x'), '23514');
SELECT probe('A a port with no host', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https://:443/x'), '23514');
SELECT probe('A a user@ part', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https://user@example.com/'), '23514');
SELECT probe('A a user:password@ part', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https://u:p@example.com/'), '23514');
SELECT probe('A a disguised host (user@ spoof)', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https://drive.google.com@evil.example/'), '23514');
SELECT probe('A a space', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/a b'), '23514');
SELECT probe('A a newline', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', E'https://example.com/a\nb'), '23514');
SELECT probe('A a tab in the host', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', E'https://exa\tmple.com/'), '23514');
SELECT probe('A a leading space', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', ' https://example.com/'), '23514');
SELECT probe('A a backslash in the host (a host-confusion trick)', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', E'https://evil.example\\@drive.google.com/'), '23514');
SELECT probe('A a port that is not a number', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'https://example.com:abc/'), '23514');
SELECT probe('A a mixed-case scheme', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', 'hTTpS://example.com/'), 'ok:1');
SELECT probe('A a live link with no address', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', NULL), '23514');
SELECT probe('A an empty address', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'link', ''), '23514');
SELECT probe('A a bad address by update', 'authenticated', :A,
  format('UPDATE public.event_links SET url = %L WHERE id = %L', 'javascript:alert(1)', :'la1'), '23514');
SELECT probe('A an address cleared on a live link', 'authenticated', :A,
  format('UPDATE public.event_links SET url = NULL WHERE id = %L', :'la1'), '23514');
SELECT probe('A service role, a bad address', 'service_role', NULL,
  ins(:'new', :'ea1', :'a1', 'link', 'javascript:alert(1)'), '23514');
SELECT probe('A an unknown source', 'authenticated', :A, ins(:'new', :'ea1', :'a1', 'web', 'https://example.com/'), '23514');
SELECT probe('A label over 80', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/', ', label', ', ' || quote_literal(repeat('x', 81))), '23514');
SELECT probe('A title over 200', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/', ', title', ', ' || quote_literal(repeat('x', 201))), '23514');
SELECT probe('A a link with a device', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/', ', device_kind', ', ''iPhone'''), '23514');
SELECT probe('A a link with a length', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/', ', duration_s', ', 30'), '23514');

-- ── D: a phone clip never with an address ────────────────────────────────────
SELECT probe('D a clip marker', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', NULL, ', duration_s, device_kind, kind', ', 31, ''iPad'', ''video'''), 'ok:1');
SELECT probe('D a clip names its holding install', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', NULL, ', holder_id, device_kind', ', ''aaaaaaaa-5555-4000-8000-000000000002'', ''iPhone'''),
  'ok:1|aaaaaaaa-5555-4000-8000-000000000002', format('SELECT holder_id::text FROM public.event_links WHERE id = %L', :'new'));
SELECT probe('D the holding install clears its id when its file goes', 'authenticated', :A,
  format('UPDATE public.event_links SET holder_id = NULL WHERE id = %L', :'lad'), 'ok:1|<null>',
  format('SELECT holder_id::text FROM public.event_links WHERE id = %L', :'lad'));
SELECT probe('D a stale phone cannot put a cleared holder back', 'authenticated', :A,
  format('UPDATE public.event_links SET holder_id = NULL WHERE id = %L; UPDATE public.event_links SET holder_id = %L WHERE id = %L',
         :'lad', 'aaaaaaaa-5555-4000-8000-000000000001', :'lad'), 'ok:1|<null>',
  format('SELECT holder_id::text FROM public.event_links WHERE id = %L', :'lad'));
SELECT probe('D a holder cannot move to another install', 'authenticated', :A,
  ups(:'lad', :'ea1', :'a1', 'device', NULL, NULL, NULL) || ', holder_id = ''aaaaaaaa-5555-4000-8000-000000000009''',
  'ok:1|aaaaaaaa-5555-4000-8000-000000000001',
  format('SELECT holder_id::text FROM public.event_links WHERE id = %L', :'lad'));
SELECT probe('D a holder that is not a random (v4) id', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', NULL, ', holder_id', ', ''4a6f7264-616e-7320-6950-686f6e652121'''), '23514');
SELECT probe('D the nil id as a holder', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', NULL, ', holder_id', ', ''00000000-0000-0000-0000-000000000000'''), '23514');
SELECT probe('D a link names a holding install', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/', ', holder_id', ', ''aaaaaaaa-5555-4000-8000-000000000002'''), '23514');
SELECT probe('D a holding install added to a link later (released: stays none)', 'authenticated', :A,
  format('UPDATE public.event_links SET holder_id = %L WHERE id = %L', 'aaaaaaaa-5555-4000-8000-000000000002', :'la1'), 'ok:1|<null>',
  format('SELECT holder_id::text FROM public.event_links WHERE id = %L', :'la1'));
SELECT probe('D a holder named after the row is made (released: stays none)', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', NULL) || format('; UPDATE public.event_links SET holder_id = %L WHERE id = %L', 'aaaaaaaa-5555-4000-8000-000000000002', :'new'),
  'ok:1|<null>', format('SELECT holder_id::text FROM public.event_links WHERE id = %L', :'new'));
SELECT probe('D a clip with a web address', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', 'https://example.com/v.mp4'), '23514');
SELECT probe('D a clip with a phone path', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', 'file:///var/mobile/clips/x.mp4'), '23514');
SELECT probe('D a clip with a title', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', NULL, ', title', ', ''x'''), '23514');
SELECT probe('D a clip with a site', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', NULL, ', site_name', ', ''x'''), '23514');
SELECT probe('D a clip with a preview status', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', NULL, ', preview_status', ', ''ok'''), '23514');
SELECT probe('D an address added to a clip later', 'authenticated', :A,
  format('UPDATE public.event_links SET url = %L WHERE id = %L', 'https://example.com/', :'lad'), '23514');
SELECT probe('D a device given name', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', NULL, ', device_kind', ', ''Jordan''''s iPhone'''), '23514');
SELECT probe('D a negative length', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'device', NULL, ', duration_s', ', -1'), '23514');
SELECT probe('D service role, a clip with an address', 'service_role', NULL,
  ins(:'new', :'ea1', :'a1', 'device', 'https://example.com/'), '23514');

-- ── R: a removal leaves nothing ──────────────────────────────────────────────
SELECT probe('R owner removes a link, sending the address back', 'authenticated', :A,
  format('UPDATE public.event_links SET deleted_at = now() WHERE id = %L', :'la1'), 'ok:1|∅|∅|∅|∅|true',
  format('SELECT row_of(%L)', :'la1'));
SELECT probe('R owner removes a link, sending fresh values', 'authenticated', :A,
  format('UPDATE public.event_links SET deleted_at = now(), url = %L, title = %L, label = %L, site_name = %L WHERE id = %L',
         'https://example.com/new', 't', 'l', 's', :'la1'), 'ok:1|∅|∅|∅|∅|true',
  format('SELECT row_of(%L)', :'la1'));
SELECT probe('R owner removes a clip (its name goes)', 'authenticated', :A,
  format('UPDATE public.event_links SET deleted_at = now() WHERE id = %L', :'lad'), 'ok:1|∅|∅|∅|∅|true',
  format('SELECT row_of(%L)', :'lad'));
SELECT probe('R a removed clip names no holding install, even when the phone sends one', 'authenticated', :A,
  format('UPDATE public.event_links SET deleted_at = now(), holder_id = %L WHERE id = %L', 'aaaaaaaa-5555-4000-8000-000000000001', :'lad'), 'ok:1|<null>',
  format('SELECT holder_id::text FROM public.event_links WHERE id = %L', :'lad'));
SELECT probe('R removing a clip''s log clears its holding install', 'authenticated', :A,
  format('UPDATE public.events SET deleted_at = now() WHERE id = %L', :'ea1'), 'ok:1|<null>',
  format('SELECT holder_id::text FROM public.event_links WHERE id = %L', :'lad'));
SELECT probe('R a new row born removed, carrying everything', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/x', ', title, label, site_name, deleted_at', ', ''t'', ''l'', ''s'', now()'),
  'ok:1|∅|∅|∅|∅|true', format('SELECT row_of(%L)', :'new'));
SELECT probe('R a removal by upsert, carrying the address', 'authenticated', :A,
  ups(:'la1', :'ea1', :'a1', 'link', 'https://drive.google.com/file/d/abc/view', 'Tuesday cough', now()::text),
  'ok:1|∅|∅|∅|∅|true', format('SELECT row_of(%L)', :'la1'));
SELECT probe('R service role removes, sending the address', 'service_role', NULL,
  format('UPDATE public.event_links SET deleted_at = now() WHERE id = %L', :'la1'), 'ok:1|∅|∅|∅|∅|true',
  format('SELECT row_of(%L)', :'la1'));
SELECT probe('R a removed row brought back live with its address (stays removed, empty)', 'authenticated', :A,
  format('UPDATE public.event_links SET deleted_at = NULL, url = %L, label = %L WHERE id = %L', 'https://example.com/', 'back', :'lat'),
  'ok:1|∅|∅|∅|∅|true', format('SELECT row_of(%L)', :'lat'));
SELECT probe('R a removed row brought back live by upsert (stays removed, empty)', 'authenticated', :A,
  ups(:'lat', :'ea1', :'a1', 'link', 'https://example.com/', 'back', NULL),
  'ok:1|∅|∅|∅|∅|true', format('SELECT row_of(%L)', :'lat'));
SELECT probe('R a label written onto a removed row', 'authenticated', :A,
  format('UPDATE public.event_links SET label = %L WHERE id = %L', 'late', :'lat'),
  'ok:1|∅|∅|∅|∅|true', format('SELECT row_of(%L)', :'lat'));
SELECT probe('R the removal moves updated_at (other phones pull it)', 'authenticated', :A,
  format('UPDATE public.event_links SET deleted_at = now(), updated_at = %L WHERE id = %L', '2000-01-01', :'la1'),
  'ok:1|true', format('SELECT (updated_at > now() - interval ''1 minute'')::text FROM public.event_links WHERE id = %L', :'la1'));
SELECT probe('R updated_at is the server''s on INSERT too', 'authenticated', :A,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/', ', updated_at', ', ''2000-01-01'''),
  'ok:1|true', format('SELECT (updated_at > now() - interval ''1 minute'')::text FROM public.event_links WHERE id = %L', :'new'));

-- ── L: removing a log removes its links ──────────────────────────────────────
SELECT probe('L owner removes a log: every link on it is removed and empty', 'authenticated', :A,
  format('UPDATE public.events SET deleted_at = now() WHERE id = %L', :'ea1'), 'ok:1|0|3',
  format('SELECT count(*) FILTER (WHERE deleted_at IS NULL OR url IS NOT NULL OR title IS NOT NULL OR label IS NOT NULL OR site_name IS NOT NULL)
                 || ''|'' || count(*) FROM public.event_links WHERE event_id = %L', :'ea1'));
SELECT probe('L removing a log leaves the other logs'' links', 'authenticated', :A,
  format('UPDATE public.events SET deleted_at = now() WHERE id = %L', :'ea1'), 'ok:1|https://youtu.be/xyz|A page title|∅|YouTube|false',
  format('SELECT row_of(%L)', :'lam'));
SELECT probe('L a removal by the sync upsert of the log (all columns) removes its links', 'authenticated', :A,
  format('UPDATE public.events SET pet_id = pet_id, event_type = event_type, deleted_at = now() WHERE id = %L', :'eam'), 'ok:1|∅|∅|∅|∅|true',
  format('SELECT row_of(%L)', :'lam'));
SELECT probe('L a live link added to a removed log lands removed and empty', 'authenticated', :A,
  ins(:'new', :'ead', :'a1', 'link', 'https://example.com/late', ', title, label', ', ''t'', ''l'''),
  'ok:1|∅|∅|∅|∅|true', format('SELECT row_of(%L)', :'new'));
SELECT probe('L a removal sent after its log''s removal still lands (not judged against its log)', 'postgres', NULL,
  format('ALTER TABLE public.events DISABLE TRIGGER trg_events_links_removal; UPDATE public.events SET deleted_at = now() WHERE id = %L;
          ALTER TABLE public.events ENABLE TRIGGER trg_events_links_removal;
          SET LOCAL ROLE authenticated; SELECT set_config(''request.jwt.claim.sub'', %L, true);
          UPDATE public.event_links SET deleted_at = now() WHERE id = %L', :'ea1', :A, :'la1'),
  'ok:1|∅|∅|∅|∅|true', format('SELECT row_of(%L)', :'la1'));
SELECT probe('L an edit to a link whose log was removed lands removed', 'postgres', NULL,
  format('ALTER TABLE public.events DISABLE TRIGGER trg_events_links_removal; UPDATE public.events SET deleted_at = now() WHERE id = %L;
          ALTER TABLE public.events ENABLE TRIGGER trg_events_links_removal;
          SET LOCAL ROLE authenticated; SELECT set_config(''request.jwt.claim.sub'', %L, true);
          UPDATE public.event_links SET label = %L WHERE id = %L', :'ea1', :A, 'edit', :'la1'),
  'ok:1|∅|∅|∅|∅|true', format('SELECT row_of(%L)', :'la1'));
SELECT probe('L another account removing her own log leaves A''s links live', 'authenticated', :B,
  format('UPDATE public.events SET deleted_at = now() WHERE id = %L', :'eb1'), 'ok:1|3',
  format('SELECT count(*)::text FROM public.event_links WHERE pet_id = %L AND deleted_at IS NULL', :'a1'));

-- ── I: identity is frozen ────────────────────────────────────────────────────
SELECT probe('I move a link to another log of the same pet', 'authenticated', :A,
  format('UPDATE public.event_links SET event_id = %L WHERE id = %L', :'eam', :'la1'), '23514');
SELECT probe('I move a link to the owner''s other pet and its log', 'authenticated', :A,
  format('UPDATE public.event_links SET pet_id = %L, event_id = %L WHERE id = %L', :'a2', :'ea2', :'la1'), '23514');
SELECT probe('I turn a clip into a link', 'authenticated', :A,
  format('UPDATE public.event_links SET source = ''link'', url = %L, duration_s = NULL, device_kind = NULL WHERE id = %L', 'https://example.com/', :'lad'), '23514');
SELECT probe('I turn a link into a clip', 'authenticated', :A,
  format('UPDATE public.event_links SET source = ''device'', url = NULL, title = NULL, site_name = NULL, preview_status = NULL WHERE id = %L', :'la1'), '23514');
SELECT probe('I rename a row''s id', 'authenticated', :A,
  format('UPDATE public.event_links SET id = %L WHERE id = %L', :'new', :'la1'), '23514');
SELECT probe('I an ordinary edit (label)', 'authenticated', :A,
  format('UPDATE public.event_links SET label = %L WHERE id = %L', 'Renamed', :'la1'), 'ok:1');
SELECT probe('I service role cannot move a link either', 'service_role', NULL,
  format('UPDATE public.event_links SET event_id = %L WHERE id = %L', :'eam', :'la1'), '23514');

-- ── U: the sync upsert, and a log that moved pet (C-38) ─────────────────────
SELECT probe('U an unchanged link re-pushed', 'authenticated', :A,
  ups(:'la1', :'ea1', :'a1', 'link', 'https://drive.google.com/file/d/abc/view', 'Tuesday cough', NULL), 'ok:1');
SELECT probe('U a label edit pushed after its log moved to the owner''s other pet', 'authenticated', :A,
  format('UPDATE public.events SET pet_id = %L WHERE id = %L; ', :'a2', :'eam')
  || ups(:'lam', :'eam', :'a1', 'link', 'https://youtu.be/xyz', 'kept', NULL),
  'ok:1|https://youtu.be/xyz|A page title|kept|YouTube|false', format('SELECT row_of(%L)', :'lam'));
SELECT probe('U a removal pushed after its log moved', 'authenticated', :A,
  format('UPDATE public.events SET pet_id = %L WHERE id = %L; ', :'a2', :'eam')
  || ups(:'lam', :'eam', :'a1', 'link', 'https://youtu.be/xyz', NULL, now()::text),
  'ok:1|∅|∅|∅|∅|true', format('SELECT row_of(%L)', :'lam'));
SELECT probe('U another account upserts onto A''s row id under her own pet and log', 'authenticated', :B,
  ups(:'la1', :'eb1', :'b1', 'link', 'https://evil.example/', 'pwned', NULL), '42501');
SELECT probe('U another account upserts onto A''s row id naming A''s pet', 'authenticated', :B,
  ups(:'la1', :'ea1', :'a1', 'link', 'https://evil.example/', 'pwned', NULL), '23514');

-- ── X: no oracle (C-31) ──────────────────────────────────────────────────────
-- A zero-pet account sends A's real pet and log, then a made-up pair: the same
-- SQLSTATE and the same sentence once ids are masked, and nothing in the
-- message beyond the two ids it sent.
SELECT probe('X zero-pet names A''s real pet and log', 'authenticated', :C,
  ins(:'new', :'ea1', :'a1', 'link', 'https://example.com/'), '23514');
SELECT probe('X zero-pet names a made-up pet and log', 'authenticated', :C,
  ins(:'new', 'dddddddd-1111-4000-8000-0000000000e1', 'dddddddd-0000-4000-8000-0000000000a1', 'link', 'https://example.com/'), '23514');
SELECT probe('X zero-pet names A''s real pet and a made-up log', 'authenticated', :C,
  ins(:'new', 'dddddddd-1111-4000-8000-0000000000e1', :'a1', 'link', 'https://example.com/'), '23514');
SELECT probe('X zero-pet names A''s real pet and B''s real log', 'authenticated', :C,
  ins(:'new', :'eb1', :'a1', 'link', 'https://example.com/'), '23514');

INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'X the refusal names only what was sent', 'C', 'event_links: pet_id <pet> must be the caller''s pet and event_id <log> that pet''s log; id, event_id, pet_id and source never change',
       replace(replace(msg, 'aaaaaaaa-0000-4000-8000-0000000000a1', '<pet>'), 'aaaaaaaa-1111-4000-8000-0000000000e1', '<log>'), ''
  FROM probe_results WHERE label = 'X zero-pet names A''s real pet and log';
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'X real pairs and cross pairs answer alike', 'C', '1',
       count(DISTINCT got || regexp_replace(msg, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<id>', 'g'))::text, ''
  FROM probe_results
 WHERE label IN ('X zero-pet names A''s real pet and log', 'X zero-pet names A''s real pet and B''s real log',
                 'W zero-pet account adds to A''s pet and log', 'W another account adds to A''s pet and log',
                 'X zero-pet names a made-up pet and log', 'X zero-pet names A''s real pet and a made-up log');

-- ── G: verbs ─────────────────────────────────────────────────────────────────
SELECT probe('G owner hard-deletes a link', 'authenticated', :A,
  format('DELETE FROM public.event_links WHERE id = %L', :'la1'), '42501');
SELECT probe('G service role hard-deletes a link', 'service_role', NULL,
  format('DELETE FROM public.event_links WHERE id = %L', :'la1'), '42501');
SELECT probe('G owner truncates', 'authenticated', :A, 'TRUNCATE public.event_links', '42501');
SELECT probe('G service role truncates', 'service_role', NULL, 'TRUNCATE public.event_links', '42501');
SELECT probe('G owner writes created_at', 'authenticated', :A,
  format('UPDATE public.event_links SET created_at = %L WHERE id = %L', '2000-01-01', :'la1'), '42501');
SELECT probe('G anon updates', 'anon', NULL,
  format('UPDATE public.event_links SET label = %L WHERE id = %L', 'x', :'la1'), '42501');

-- ── P: deleting a pet or an account leaves no row ────────────────────────────
SELECT probe('P deleting a pet leaves none of its rows', 'postgres', NULL,
  format('DELETE FROM public.pets WHERE id = %L', :'b1'), 'ok:1|0',
  format('SELECT count(*)::text FROM public.event_links WHERE pet_id = %L', :'b1'));
SELECT probe('P deleting a pet as its owner leaves none of its rows', 'authenticated', :A,
  format('DELETE FROM public.pets WHERE id = %L', :'a1'), 'ok:1|0',
  format('SELECT count(*)::text FROM public.event_links WHERE pet_id = %L', :'a1'));
SELECT probe('P deleting the account (delete-account''s deleteUser) leaves no row of it', 'service_role', NULL,
  format('DELETE FROM auth.users WHERE id = %L', 'aaaaaaaa-0000-4000-8000-000000000001'), 'ok:1|0',
  format('SELECT count(*)::text FROM public.event_links WHERE pet_id IN (%L, %L)', :'a1', :'a2'));
SELECT probe('P deleting the account leaves no row on a log moved between its pets', 'service_role', NULL,
  format('UPDATE public.events SET pet_id = %L WHERE id = %L; DELETE FROM auth.users WHERE id = %L', :'a2', :'eam', 'aaaaaaaa-0000-4000-8000-000000000001'),
  'ok:1|0', format('SELECT count(*)::text FROM public.event_links WHERE pet_id IN (%L, %L) OR event_id = %L', :'a1', :'a2', :'eam'));
SELECT probe('P deleting a log (hard) leaves none of its rows', 'postgres', NULL,
  format('DELETE FROM public.events WHERE id = %L', :'ea1'), 'ok:1|0',
  format('SELECT count(*)::text FROM public.event_links WHERE event_id = %L', :'ea1'));
SELECT probe('P deleting one account leaves the other''s rows', 'service_role', NULL,
  format('DELETE FROM auth.users WHERE id = %L', 'aaaaaaaa-0000-4000-8000-000000000001'), 'ok:1|1',
  format('SELECT count(*)::text FROM public.event_links WHERE pet_id = %L', :'b1'));

-- ── C: catalog ───────────────────────────────────────────────────────────────
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'C ' || p.proname || ': search_path pinned, no client EXECUTE', 'catalog',
       CASE WHEN p.proname = 'event_links_scrub_removed' THEN 'false' ELSE 'true' END || '|search_path=pg_catalog, pg_temp|false|false|false',
       p.prosecdef::text || '|' || array_to_string(p.proconfig, ',') || '|' ||
       has_function_privilege('anon', p.oid, 'EXECUTE')::text || '|' ||
       has_function_privilege('authenticated', p.oid, 'EXECUTE')::text || '|' ||
       has_function_privilege('public', p.oid, 'EXECUTE')::text, ''
  FROM pg_proc p
 WHERE p.oid IN ('public.enforce_event_link_write()'::regprocedure,
                 'public.event_links_scrub_removed()'::regprocedure,
                 'public.remove_links_of_removed_event()'::regprocedure);
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'C the guard fires before the scrub, the scrub before the stamp', 'catalog',
       'trg_event_links_guard,trg_event_links_scrub,trg_event_links_updated_at',
       string_agg(tgname, ',' ORDER BY tgname COLLATE "C"), ''
  FROM pg_trigger WHERE tgrelid = 'public.event_links'::regclass AND NOT tgisinternal AND tgenabled = 'O' AND tgtype = 23;
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'C RLS on, three policies, no DELETE', 'catalog', 'true|INSERT,SELECT,UPDATE',
       (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.event_links'::regclass) || '|' ||
       string_agg(cmd, ',' ORDER BY cmd), ''
  FROM pg_policies WHERE tablename = 'event_links';
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'C the flag is seeded off', 'catalog', '{"enabled": false, "allowlist": []}', value::text, ''
  FROM public.app_config WHERE key = 'links';

SELECT n, CASE WHEN want = got THEN 'pass' ELSE 'FAIL' END AS verdict, who, label, want, got, msg
  FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE want <> got), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  RAISE NOTICE 'all % probe cases passed', total;
END $$;
