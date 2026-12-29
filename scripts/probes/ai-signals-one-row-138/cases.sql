-- Probe cases for migration 138 (CUL-3499). Each runs in its own subtransaction
-- and is rolled back. A case runs one statement as a role, then (as postgres) a
-- check, and records "ok:<check>" or the SQLSTATE and message. Labels:
--   U  the unique rule and the clean up   S  the save     F  a future date
--   G  the guard on a plain insert        P  who can do what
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
-- ── U
SELECT probe('U1 two rows: the one Home shows is kept', 'postgres', NULL, 'SELECT 1', $c$SELECT shown('aaaaaaaa-0000-4000-8000-0000000000a2')$c$, 'ok:expires last');
SELECT probe('U2 three rows, a tie on expiry: the later start', 'postgres', NULL, 'SELECT 1', $c$SELECT shown('aaaaaaaa-0000-4000-8000-0000000000a3')$c$, 'ok:tie, newer');
SELECT probe('U3 a pet with one row keeps it', 'postgres', NULL, 'SELECT 1', $c$SELECT shown(b1())$c$, 'ok:B private');
SELECT probe('U4 a row cannot move onto a pet that has one', 'authenticated', a(),
  $s$UPDATE public.ai_signals SET pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a2' WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a3'$s$, 'SELECT 1',
  '23505:duplicate key value violates unique constraint "ai_signals_pet_id_key"');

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
SELECT probe('F3 and by a plain insert', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'future', 9999, calm()); PERFORM put(a1(), 'real', -5, calm()); END $d$$s$, 'SELECT shown(a1())', 'ok:real');

-- ── G: what the old code can leave
SELECT probe('G1 level: the later start wins, landing last', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, calm()); PERFORM put(a1(), 'B', -4, calm()); END $d$$s$, 'SELECT shown(a1())', 'ok:B');
SELECT probe('G2 level: the later start wins, landing first', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'B', -4, calm()); PERFORM put(a1(), 'A', -5, calm()); END $d$$s$, 'SELECT shown(a1())', 'ok:B');
SELECT probe('G3 more warnings wins, older and landing first', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, w(1)); PERFORM put(a1(), 'B', -4, calm()); END $d$$s$, 'SELECT shown(a1())', 'ok:A');
SELECT probe('G4 more warnings wins, older and landing last', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'B', -4, calm()); PERFORM put(a1(), 'A', -5, w(1)); END $d$$s$, 'SELECT shown(a1())', 'ok:A');
SELECT probe('G5 two beats one, both ways', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, w(2)); PERFORM put(a1(), 'B', -4, w(1)); END $d$$s$, 'SELECT shown(a1())', 'ok:A');
SELECT probe('G6 a warning level with a warning: the later start', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, w(1)); PERFORM put(a1(), 'B', -4, w(1)); END $d$$s$, 'SELECT shown(a1())', 'ok:B');
SELECT probe('G7 many calm cards are not a warning', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, calm() || calm() || calm()); PERFORM put(a1(), 'B', -4, '[]'); END $d$$s$, 'SELECT shown(a1())', 'ok:B');
SELECT probe('G8 counts as a warning: ' || f, 'authenticated', a(), format($s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, %L::jsonb); PERFORM put(a1(), 'B', -4, calm()); END $d$$s$, f), 'SELECT shown(a1())', 'ok:A')
  FROM unnest(ARRAY[
    '[{"finding":{"type":"gap_shortening","priorityClass":"insight"}}]',
    '[{"finding":{"type":"weight_loss","priorityClass":"insight"}}]',
    '[{"finding":{"type":"trial_response","priorityClass":"insight","comparisonDirection":"more_during_trial"}}]',
    '[{"finding":{"type":"weight_loss"}}]', '[{"finding":{"type":"x","priorityClass":"new"}}]',
    '[null]', '["x"]', '[{}]', '{}', '"x"', 'null']) f;
SELECT probe('G9 a trial going well is calm', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, one('{"type":"trial_response","priorityClass":"insight","comparisonDirection":"fewer_during_trial"}')); PERFORM put(a1(), 'B', -4, '[]'); END $d$$s$, 'SELECT shown(a1())', 'ok:B');
SELECT probe('G10 one insert of two rows', 'authenticated', a(), $s$INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES (a1(), 'A', now() - interval '5 min'), (a1(), 'B', now() - interval '4 min')$s$, 'SELECT shown(a1())', 'ok:B');
SELECT probe('G11 the everyday delete then insert', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, w(2)); DELETE FROM public.ai_signals WHERE pet_id = a1(); PERFORM put(a1(), 'B', -4, '[]'); END $d$$s$, 'SELECT shown(a1())', 'ok:B');
SELECT probe('G12 a refused insert leaves the row there', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'A', -5, calm()); BEGIN INSERT INTO public.ai_signals (pet_id, signal_text, findings) VALUES (a1(), NULL, w(2)); EXCEPTION WHEN not_null_violation THEN NULL; END; END $d$$s$, 'SELECT shown(a1())', 'ok:A');

-- ── P: B's pet b1 holds 'B private'
SELECT probe('P1 a stranger''s save', 'authenticated', a(), $s$SELECT save(b1(), 'x', -1)$s$, 'SELECT 1', '42501:save_ai_signal: no such pet');
SELECT probe('P2 a made up pet, the same words', 'authenticated', a(), $s$SELECT save('cccccccc-0000-4000-8000-000000000003', 'x', -1)$s$, 'SELECT 1', '42501:save_ai_signal: no such pet');
SELECT probe('P3 signed in with no account', 'authenticated', NULL, $s$SELECT save(b1(), 'x', -1)$s$, 'SELECT 1', '42501:save_ai_signal: no such pet');
SELECT probe('P4 signed out cannot call it', 'anon', NULL, $s$SELECT public.save_ai_signal(b1(), now(), 'x', false, '[]', '[]', NULL, NULL, NULL)$s$, 'SELECT 1', '42501:permission denied for function save_ai_signal');
SELECT probe('P5 the service role cannot either', 'service_role', NULL, $s$SELECT public.save_ai_signal(b1(), now(), 'x', false, '[]', '[]', NULL, NULL, NULL)$s$, 'SELECT 1', '42501:permission denied for function save_ai_signal');
SELECT probe('P6 a stranger''s insert, over a row', 'authenticated', a(), $s$SELECT put(b1(), 'x', -1, w(9))$s$, 'SELECT 1', '42501:new row violates row-level security policy for table "ai_signals"');
SELECT probe('P7 a stranger''s insert, no such pet, the same words', 'authenticated', a(), $s$SELECT put('cccccccc-0000-4000-8000-000000000003', 'x', -1, w(9))$s$, 'SELECT 1', '42501:new row violates row-level security policy for table "ai_signals"');
SELECT probe('P8 a stranger''s insert that skips conflicts, the same words', 'authenticated', a(), $s$INSERT INTO public.ai_signals (pet_id, signal_text) VALUES (b1(), 'x') ON CONFLICT DO NOTHING$s$, 'SELECT 1', '42501:new row violates row-level security policy for table "ai_signals"');
SELECT probe('P9 a signed out insert', 'anon', NULL, $s$SELECT put(b1(), 'x', -1, w(9))$s$, 'SELECT 1', '42501:new row violates row-level security policy for table "ai_signals"');
SELECT probe('P10 a stranger reads nothing', 'authenticated', a(), $s$DO $d$ BEGIN IF shown(b1()) <> 'none' THEN RAISE 'read it'; END IF; END $d$$s$, 'SELECT shown(b1())', 'ok:B private');
SELECT probe('P11 an old owner, after the pet moved', 'postgres', NULL,
  $s$DO $d$ BEGIN UPDATE public.pets SET user_id = a() WHERE id = b1();
     PERFORM set_config('request.jwt.claim.sub', b()::text, true); SET LOCAL ROLE authenticated;
     BEGIN PERFORM save(b1(), 'old owner', -1); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
     BEGIN PERFORM put(b1(), 'old owner', -1, w(9)); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
     PERFORM set_config('request.jwt.claim.sub', a()::text, true);
     IF save(b1(), 'new owner', -1) <> 'saved' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(b1())', 'ok:new owner');
SELECT probe('P12 the guard cannot be called', 'authenticated', a(), 'SELECT public.ai_signals_one_row()', 'SELECT 1', '42501:permission denied for function ai_signals_one_row');
SELECT probe('P13 one policy, two invoker functions, row security on', 'postgres', NULL, 'SELECT 1',
  $c$SELECT (SELECT string_agg(policyname || ' ' || cmd, ',') FROM pg_policies WHERE tablename = 'ai_signals')
      || '|' || (SELECT string_agg(prosecdef::text, ',') FROM pg_proc WHERE proname IN ('save_ai_signal', 'ai_signals_one_row'))
      || '|' || (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.ai_signals'::regclass)$c$, 'ok:ai_signals_owner ALL|false,false|true');

\o
SELECT CASE WHEN got = want THEN 'pass' ELSE 'FAIL' END AS r, label, CASE WHEN got = want THEN '' ELSE 'want ' || want || ' GOT ' || got END AS detail FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE got IS DISTINCT FROM want), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  IF total <> 51 THEN RAISE EXCEPTION '% cases ran, not the number written', total; END IF;
END $$;
