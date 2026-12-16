-- Cases for the food link's write contract (CUL-3189, CUL-3239). Each case runs
-- in its own subtransaction and is rolled back, so cases never depend on each
-- other. Phones A and B both opened food fa holding link 1 (added T0); each
-- write is writeFoodLink's: all five columns, a compare and set on the
-- link_added_at its draft started from, run AS authenticated (RLS applies).
\set QUIET on
\o /dev/null

CREATE TABLE probe_results (n serial, label text, want text, got text, msg text);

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

CREATE TABLE probe_mode (cas boolean);
INSERT INTO probe_mode VALUES (:'cas' = 'on');
GRANT SELECT ON probe_mode TO authenticated;

-- writeFoodLink, as PostgREST runs it: the row count is what `.select('id')` returns.
-- `base` is the baseline as the phone holds it (PostgREST's own text for it).
CREATE FUNCTION w(u text, t text, s text, st text, added text, base text) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE n int; cas boolean := (SELECT cas FROM probe_mode);
BEGIN
  IF NOT cas THEN
    UPDATE public.food_items SET link_url = u, link_title = t, link_site_name = s,
      link_preview_status = st, link_added_at = added::timestamptz
     WHERE id = 'aaaaaaaa-f00d-4000-8000-0000000000fa';
  ELSIF base IS NULL THEN
    UPDATE public.food_items SET link_url = u, link_title = t, link_site_name = s,
      link_preview_status = st, link_added_at = added::timestamptz
     WHERE id = 'aaaaaaaa-f00d-4000-8000-0000000000fa' AND link_added_at IS NULL;
  ELSE
    UPDATE public.food_items SET link_url = u, link_title = t, link_site_name = s,
      link_preview_status = st, link_added_at = added::timestamptz
     WHERE id = 'aaaaaaaa-f00d-4000-8000-0000000000fa' AND link_added_at = base::timestamptz;
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- Runs each step in order; returns their row counts, then the stored link.
CREATE FUNCTION steps(VARIADIC s text[]) RETURNS text LANGUAGE plpgsql AS $$
DECLARE i int; n int; out text := ''; st text;
BEGIN
  FOR i IN 1 .. array_length(s, 1) LOOP
    EXECUTE 'SELECT ' || s[i] INTO n;
    out := out || n || ' ';
  END LOOP;
  SELECT coalesce(link_url, '-') || ' · ' || coalesce(link_title, '-') || ' · ' || coalesce(link_preview_status, '-')
    INTO st FROM public.food_items WHERE id = 'aaaaaaaa-f00d-4000-8000-0000000000fa';
  RETURN out || '| ' || st;
END;
$$;

INSERT INTO auth.users (id) VALUES ('aaaaaaaa-0000-4000-8000-000000000001');
INSERT INTO public.food_items (id, brand, product_name, format, created_by_user_id,
                               link_url, link_title, link_site_name, link_preview_status, link_added_at)
VALUES ('aaaaaaaa-f00d-4000-8000-0000000000fa', 'Acme', 'Duck', 'dry', 'aaaaaaaa-0000-4000-8000-000000000001',
        'https://one.example/p', 'Page One', 'one.example', 'ok', '2026-12-16T12:00:00Z');

-- T0 as each phone holds it: PostgREST's rendering, and a JS toISOString().
\set T0 '''2026-12-16T12:00:00+00:00'''
\set A '''aaaaaaaa-0000-4000-8000-000000000001'''

-- A2: A replaces with page two; stale B replaces with page three (its preview not in).
SELECT probe_as('A2 stale Replace after a Replace changes nothing', 'authenticated', :A,
  $q$SELECT steps(
    $$w('https://two.example/p', 'Page Two', 'two.example', 'ok', '2026-12-16T13:00:00.000Z', '2026-12-16T12:00:00+00:00')$$,
    $$w('https://three.example/p', NULL, 'three.example', 'none', '2026-12-16T14:00:00.000Z', '2026-12-16T12:00:00+00:00')$$)$q$,
  '1 0 | https://two.example/p · Page Two · ok');

-- A3: A removes; stale B replaces, carrying page one's title.
SELECT probe_as('A3 stale Replace after a Remove brings no title back', 'authenticated', :A,
  $q$SELECT steps(
    $$w(NULL, NULL, NULL, NULL, NULL, '2026-12-16T12:00:00+00:00')$$,
    $$w('https://three.example/p', 'Page One', 'one.example', 'ok', '2026-12-16T14:00:00.000Z', '2026-12-16T12:00:00+00:00')$$)$q$,
  '1 0 | - · - · -');

-- A4: A removes; stale B re-sends link one whole.
SELECT probe_as('A4 stale whole link after a Remove does not come back', 'authenticated', :A,
  $q$SELECT steps(
    $$w(NULL, NULL, NULL, NULL, NULL, '2026-12-16T12:00:00+00:00')$$,
    $$w('https://one.example/p', 'Page One', 'one.example', 'ok', '2026-12-16T12:00:00.000Z', '2026-12-16T12:00:00+00:00')$$)$q$,
  '1 0 | - · - · -');

-- A5: one phone. Held by the five-column shape, not by the compare and set (so CAS=off
-- passes it too, by design): no title-only write exists, each Replace carries its own
-- title (none yet here), and the next Replace starts from the stored date it now holds.
-- The one-writer guard (guards/foodLinkWriter.test.ts) is what keeps the shape.
SELECT probe_as('A5 (structural) a Replace never keeps the earlier title', 'authenticated', :A,
  $q$SELECT steps(
    $$w('https://two.example/p', NULL, 'two.example', 'none', '2026-12-16T13:00:00.000Z', '2026-12-16T12:00:00+00:00')$$,
    $$w('https://three.example/p', 'Page Three', 'three.example', 'ok', '2026-12-16T14:00:00.000Z', '2026-12-16T13:00:00+00:00')$$)$q$,
  '1 1 | https://three.example/p · Page Three · ok');

-- One link: two phones add to an empty food; the second changes nothing.
SELECT probe_as('one link: a second Add on an emptied food changes nothing', 'authenticated', :A,
  $q$SELECT steps(
    $$w(NULL, NULL, NULL, NULL, NULL, '2026-12-16T12:00:00+00:00')$$,
    $$w('https://two.example/p', 'Page Two', 'two.example', 'ok', '2026-12-16T13:00:00.000Z', NULL)$$,
    $$w('https://three.example/p', 'Page Three', 'three.example', 'ok', '2026-12-16T13:00:00.500Z', NULL)$$)$q$,
  '1 1 0 | https://two.example/p · Page Two · ok');

-- The baseline round-trips in both spellings: JS's .000Z and PostgREST's +00:00.
SELECT probe_as('the baseline matches in JS''s spelling too', 'authenticated', :A,
  $q$SELECT steps(
    $$w(NULL, NULL, NULL, NULL, NULL, '2026-12-16T12:00:00.000Z')$$)$q$,
  '1 | - · - · -');

\o
SELECT n, label, CASE WHEN got = want THEN 'ok' ELSE 'MISMATCH' END AS verdict, want, got, msg
  FROM probe_results ORDER BY n;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM probe_results WHERE got IS DISTINCT FROM want) THEN
    RAISE EXCEPTION 'probe: % case(s) differ from what they want',
      (SELECT count(*) FROM probe_results WHERE got IS DISTINCT FROM want);
  END IF;
END $$;
