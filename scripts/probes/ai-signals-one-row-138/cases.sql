-- Probe cases for migration 138 (CUL-3499). Each runs in its own subtransaction
-- and is rolled back. A case runs one statement as a role, then (as postgres) a
-- check, and records "ok:<check>" or the SQLSTATE and message. Labels:
--   S  the save    F  a future date    O  the old code, left as it is
--   P  who can do what
\set ON_ERROR_STOP 1
CREATE TABLE probe_results (n serial, label text, want text, got text);

CREATE FUNCTION probe(label text, who text, sub uuid, stmt text, chk text, want text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text; r text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(sub::text, ''), true);
    EXECUTE format('SET LOCAL ROLE %I', who);
    EXECUTE stmt;
    EXECUTE 'RESET ROLE';
    EXECUTE chk INTO r;
    RAISE EXCEPTION 'probe_ok %', coalesce(r, 'null');
  EXCEPTION WHEN others THEN
    got := CASE WHEN SQLERRM LIKE 'probe_ok %' THEN 'ok:' || substr(SQLERRM, 10) ELSE SQLSTATE || ':' || SQLERRM END;
  END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO probe_results (label, want, got) VALUES (label, want, got);
END;
$$;

-- ids, and rows in few words. start is an offset in minutes; w is a findings list.
CREATE FUNCTION a() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT 'aaaaaaaa-0000-4000-8000-000000000001'::uuid $$;
CREATE FUNCTION b() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT 'bbbbbbbb-0000-4000-8000-000000000002'::uuid $$;
CREATE FUNCTION a1() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT 'aaaaaaaa-0000-4000-8000-0000000000a1'::uuid $$;
CREATE FUNCTION b1() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT 'bbbbbbbb-0000-4000-8000-0000000000b1'::uuid $$;
CREATE FUNCTION w(n int) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(jsonb_agg('{"finding":{"type":"symptom_chronicity","priorityClass":"safety"}}'::jsonb), '[]') FROM generate_series(1, n) $$;
CREATE FUNCTION one(f text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$ SELECT jsonb_build_array(jsonb_build_object('finding', f::jsonb)) $$;
CREATE FUNCTION calm() RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$ SELECT one('{"type":"reflection","priorityClass":"insight"}') $$;
CREATE FUNCTION put(pet uuid, t text, mins int, f jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.ai_signals (pet_id, signal_text, generated_at, findings) VALUES (pet, t, clock_timestamp() + mins * interval '1 min', f) $$;
CREATE FUNCTION save(pet uuid, t text, mins int, f jsonb DEFAULT '[]', ex timestamptz DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT public.save_ai_signal(pet, clock_timestamp() + mins * interval '1 min', t, false, f, '[]', NULL, NULL, NULL, ex) $$;
CREATE FUNCTION shown(pet uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(signal_text, ',' ORDER BY signal_text), 'none') FROM public.ai_signals WHERE pet_id = pet $$;

\o /dev/null
-- ── S
SELECT probe('S1 the first save', 'authenticated', a(), $s$DO $d$ BEGIN IF save(a1(), 'one', -5) <> 'saved' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(a1())', 'ok:one');
SELECT probe('S2 a later start replaces', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM save(a1(), 'one', -5); IF save(a1(), 'two', -4) <> 'saved' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(a1())', 'ok:two');
SELECT probe('S3 an older start does not, and says so', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM save(a1(), 'two', -4); IF save(a1(), 'one', -5) <> 'newer_kept' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(a1())', 'ok:two');
SELECT probe('S4 start time decides, never the count of warnings', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM save(a1(), 'one', -5, w(3)); PERFORM save(a1(), 'two', -4, calm()); END $d$$s$, 'SELECT shown(a1())', 'ok:two');
SELECT probe('S5 an equal start saves', 'authenticated', a(),
  $s$DO $d$ DECLARE t timestamptz := now() - interval '1 min'; BEGIN
     PERFORM public.save_ai_signal(a1(), t, 'one', false, '[]', '[]', NULL, NULL, NULL);
     IF public.save_ai_signal(a1(), t, 'two', false, '[]', '[]', NULL, NULL, NULL) <> 'saved' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(a1())', 'ok:two');
SELECT probe('S6 every column is stored as sent', 'authenticated', a(),
  $s$SELECT public.save_ai_signal(a1(), '2026-01-01Z', 't', true, '[1]', '[2]', '{"s":3}', '{a,b}', repeat('f', 64), '2026-01-02Z')$s$,
  $c$SELECT concat_ws('|', signal_text, is_building, findings, coverage, summary, engine_flags, left(engine_fingerprint, 2), generated_at AT TIME ZONE 'UTC', expires_at AT TIME ZONE 'UTC') FROM public.ai_signals WHERE pet_id = a1()$c$,
  'ok:t|t|[1]|[2]|{"s": 3}|{a,b}|ff|2026-01-01 00:00:00|2026-01-02 00:00:00');
SELECT probe('S7 no expiry sent takes the column''s own life', 'authenticated', a(), $s$SELECT save(a1(), 'saved', -5)$s$,
  $c$WITH d AS (INSERT INTO public.ai_signals (pet_id, signal_text) SELECT id, 'd' FROM public.pets WHERE name = 'A2' RETURNING expires_at)
     SELECT (d.expires_at = s.expires_at)::text FROM d, public.ai_signals s WHERE s.pet_id = a1()$c$, 'ok:true');
SELECT probe('S8 no start time is refused', 'authenticated', a(), $s$SELECT public.save_ai_signal(a1(), NULL, 't', false, '[]', '[]', NULL, NULL, NULL)$s$, 'SELECT 1', '23502:save_ai_signal: a start time is required');
SELECT probe('S9 a save that fails leaves the row there', 'authenticated', a(),
  $s$DO $d$ BEGIN PERFORM save(a1(), 'one', -5); BEGIN PERFORM save(a1(), NULL, -4); EXCEPTION WHEN not_null_violation THEN NULL; END; END $d$$s$, 'SELECT shown(a1())', 'ok:one');

-- ── F
SELECT probe('F1 a saved future start is replaced by a save', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM save(a1(), 'future', 9999); IF save(a1(), 'real', -5) <> 'saved' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(a1())', 'ok:real');
SELECT probe('F2 infinity too', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM save(a1(), 'x', -9); UPDATE public.ai_signals SET generated_at = 'infinity', expires_at = 'infinity' WHERE pet_id = a1(); PERFORM save(a1(), 'real', -5); END $d$$s$, 'SELECT shown(a1())', 'ok:real');
SELECT probe('F3 a server clock seconds ahead: the newer build still stands', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM public.save_ai_signal(a1(), now() + interval '20 s', 'B', false, w(1), '[]', NULL, NULL, NULL); IF save(a1(), 'A', -1) <> 'newer_kept' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(a1())', 'ok:B');
SELECT probe('F4 five minutes is the line', 'authenticated', a(), $s$DO $d$ BEGIN
     PERFORM public.save_ai_signal(a1(), now() + interval '5 min', 'on it', false, '[]', '[]', NULL, NULL, NULL); IF save(a1(), 'A', -1) <> 'newer_kept' THEN RAISE 'kept too little'; END IF;
     UPDATE public.ai_signals SET generated_at = now() + interval '5 min 1 s' WHERE pet_id = a1(); PERFORM save(a1(), 'A', -1); END $d$$s$, 'SELECT shown(a1())', 'ok:A');

-- ── O: rows the old code can leave
SELECT probe('O1 two plain inserts still leave two rows, as today', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, w(1)); PERFORM put(a1(), 'B', -4, calm()); END $d$$s$, 'SELECT shown(a1())', 'ok:A,B');
SELECT probe('O2 a save over two rows leaves one', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, w(1)); PERFORM put(a1(), 'B', -4, calm()); PERFORM save(a1(), 'C', -3); END $d$$s$, 'SELECT shown(a1())', 'ok:C');
SELECT probe('O3 a save between two rows leaves the later', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, w(1)); PERFORM put(a1(), 'C', -3, calm()); IF save(a1(), 'B', -4) <> 'newer_kept' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(a1())', 'ok:C');
SELECT probe('O6 two later rows, nobody holding them: the save stands down', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'B', -4, calm()); PERFORM put(a1(), 'C', -3, calm()); IF save(a1(), 'A', -5) <> 'newer_kept' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(a1())', 'ok:B,C');
SELECT probe('O4 a save touches no other pet', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put('aaaaaaaa-0000-4000-8000-0000000000a2', 'other', -9, '[]'); PERFORM save(a1(), 'B', -4); END $d$$s$, $c$SELECT shown(a1()) || ',' || shown('aaaaaaaa-0000-4000-8000-0000000000a2') || ',' || shown(b1())$c$, 'ok:B,other,B private');
SELECT probe('O5 another pet''s later row does not stop a save', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put('aaaaaaaa-0000-4000-8000-0000000000a2', 'other', -1, '[]'); IF save(a1(), 'B', -4) <> 'saved' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(a1())', 'ok:B');

-- ── P: B's pet b1 holds 'B private'
SELECT probe('P1 a stranger''s save', 'authenticated', a(), $s$SELECT save(b1(), 'x', -1)$s$, 'SELECT 1', '42501:save_ai_signal: no such pet');
SELECT probe('P2 a made up pet, the same words', 'authenticated', a(), $s$SELECT save('cccccccc-0000-4000-8000-000000000003', 'x', -1)$s$, 'SELECT 1', '42501:save_ai_signal: no such pet');
SELECT probe('P2, a stranger''s save with nothing in it, the same words', 'authenticated', a(), $s$SELECT public.save_ai_signal(b1(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL)$s$, 'SELECT 1', '42501:save_ai_signal: no such pet');
SELECT probe('P3 signed in with no account', 'authenticated', NULL, $s$SELECT save(b1(), 'x', -1)$s$, 'SELECT 1', '42501:save_ai_signal: no such pet');
SELECT probe('P4 signed out cannot call it', 'anon', NULL, $s$SELECT public.save_ai_signal(b1(), now(), 'x', false, '[]', '[]', NULL, NULL, NULL)$s$, 'SELECT 1', '42501:permission denied for function save_ai_signal');
SELECT probe('P5 the service role cannot either', 'service_role', NULL, $s$SELECT public.save_ai_signal(b1(), now(), 'x', false, '[]', '[]', NULL, NULL, NULL)$s$, 'SELECT 1', '42501:permission denied for function save_ai_signal');
SELECT probe('P6 a stranger''s insert, over a row', 'authenticated', a(), $s$SELECT put(b1(), 'x', -1, w(9))$s$, 'SELECT 1', '42501:new row violates row-level security policy for table "ai_signals"');
SELECT probe('P8 a stranger reads nothing', 'authenticated', a(), $s$DO $d$ BEGIN IF shown(b1()) <> 'none' THEN RAISE 'read it'; END IF; END $d$$s$, 'SELECT shown(b1())', 'ok:B private');
SELECT probe('P7 an old owner, after the pet moved (115 refuses the move in production)', 'postgres', NULL,
  $s$DO $d$ BEGIN UPDATE public.pets SET user_id = a() WHERE id = b1();
     PERFORM set_config('request.jwt.claim.sub', b()::text, true); SET LOCAL ROLE authenticated;
     BEGIN PERFORM save(b1(), 'old owner', -1); RAISE 'the old owner saved'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
     PERFORM set_config('request.jwt.claim.sub', a()::text, true);
     IF save(b1(), 'new owner', -1) <> 'saved' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(b1())', 'ok:new owner');
SELECT probe('P9 one policy, row security on, the function an invoker with an empty path, no new trigger or rule', 'postgres', NULL, 'SELECT 1',
  $c$SELECT (SELECT string_agg(policyname || ' ' || cmd, ',') FROM pg_policies WHERE tablename = 'ai_signals')
      || '|' || (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.ai_signals'::regclass)
      || '|' || (SELECT prosecdef || ' ' || array_to_string(proconfig, ',') FROM pg_proc WHERE proname = 'save_ai_signal')
      || '|' || (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.ai_signals'::regclass AND NOT tgisinternal)
      || '|' || (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.ai_signals'::regclass AND contype = 'u')$c$, 'ok:ai_signals_owner ALL|true|false search_path=""|0|0');

\o
SELECT CASE WHEN got = want THEN 'pass' ELSE 'FAIL' END AS r, label, CASE WHEN got = want THEN '' ELSE 'want ' || want || ' GOT ' || got END AS detail FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE got IS DISTINCT FROM want), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  IF total <> 29 THEN RAISE EXCEPTION '% cases ran, not the number written', total; END IF;
END $$;
