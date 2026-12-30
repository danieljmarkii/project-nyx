-- Probe cases for migration 139 (CUL-3520), after run.sh has loaded 138's helpers
-- (probe, put, save, shown, a, a1, b, b1), seeded doubles and applied 139. Labels:
--   C  the clean up    U  the rule    X  whose pet it is    T  the save's tries
-- 138's own cases run again beside these (run.sh, changed-from-138.txt).
\set ON_ERROR_STOP 1
CREATE FUNCTION c(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('aaaaaaaa-0000-4000-8000-0000000000c' || n)::uuid $$;
-- Runs a statement and raises its error with every field a caller can see.
CREATE FUNCTION told(stmt text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text; h text; n text;
BEGIN EXECUTE stmt; RAISE EXCEPTION 'it went through';
EXCEPTION WHEN others THEN
  GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL, h = PG_EXCEPTION_HINT, n = CONSTRAINT_NAME;
  RAISE EXCEPTION '%|%|%|%|%', SQLSTATE, SQLERRM, d, h, n;
END $$;

\o /dev/null
-- ── C: what the clean up left of the rows seeded before 139
SELECT probe('C1 the later start stays, though the other expires last and warns more', 'postgres', NULL, 'SELECT 1', 'SELECT shown(c(1))', 'ok:late');
SELECT probe('C2 a far future start never counts', 'postgres', NULL, 'SELECT 1', 'SELECT shown(c(2))', 'ok:real');
SELECT probe('C3 only far future starts: one stays', 'postgres', NULL, 'SELECT 1', 'SELECT count(*)::text FROM public.ai_signals WHERE pet_id = c(3)', 'ok:1');
SELECT probe('C3, and the next save replaces it', 'authenticated', a(), $s$DO $d$ BEGIN IF save(c(3), 'real', -5) <> 'saved' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(c(3))', 'ok:real');
SELECT probe('C4 a tie keeps the last to expire', 'postgres', NULL, 'SELECT 1', 'SELECT shown(c(4))', 'ok:long');
SELECT probe('C5 four minutes ahead counts', 'postgres', NULL, 'SELECT 1', 'SELECT shown(c(5))', 'ok:ahead');
SELECT probe('C6 six minutes ahead does not', 'postgres', NULL, 'SELECT 1', 'SELECT shown(c(6))', 'ok:real');
SELECT probe('C7 three rows leave one', 'postgres', NULL, 'SELECT 1', 'SELECT shown(c(7))', 'ok:third');
SELECT probe('C8 a single row is not touched', 'postgres', NULL, 'SELECT 1', $c$SELECT id || ' ' || shown(pet_id) FROM public.ai_signals WHERE pet_id = c(8)$c$, 'ok:88888888-0000-4000-8000-000000000008 only');
SELECT probe('C9 another account''s row stays', 'postgres', NULL, 'SELECT 1', 'SELECT shown(b1())', 'ok:B private');

-- ── U
SELECT probe('U1 a second row is refused', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'one', -5, '[]'); PERFORM put(a1(), 'two', -4, '[]'); END $d$$s$, 'SELECT 1', '23505:duplicate key value violates unique constraint "ai_signals_one_per_pet"');
SELECT probe('U2 the server''s own role is refused too', 'service_role', NULL, $s$DO $d$ BEGIN PERFORM put(a1(), 'one', -5, '[]'); PERFORM put(a1(), 'two', -4, '[]'); END $d$$s$, 'SELECT 1', '23505:duplicate key value violates unique constraint "ai_signals_one_per_pet"');
SELECT probe('U3 a row cannot move onto another pet that has one', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'one', -5, '[]'); UPDATE public.ai_signals SET pet_id = c(8) WHERE pet_id = a1(); END $d$$s$, 'SELECT 1', '23505:duplicate key value violates unique constraint "ai_signals_one_per_pet"');
SELECT probe('U4 delete then insert, nothing overlapping, still works', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'one', -5, '[]'); DELETE FROM public.ai_signals WHERE pet_id = a1(); PERFORM put(a1(), 'two', -4, '[]'); END $d$$s$, 'SELECT shown(a1())', 'ok:two');
SELECT probe('U5 a row for each pet', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM save(a1(), 'one', -5); PERFORM save(c(1), 'two', -5); END $d$$s$, $c$SELECT shown(a1()) || ',' || shown(c(1))$c$, 'ok:one,two');
SELECT probe('U6 the rule, one policy, and who may call the save', 'postgres', NULL, 'SELECT 1',
  $c$SELECT concat_ws('|', (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'ai_signals_one_per_pet' AND conrelid = 'public.ai_signals'::regclass AND convalidated AND NOT condeferrable),
       (SELECT string_agg(policyname || ' ' || cmd, ',') FROM pg_policies WHERE tablename = 'ai_signals'), (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.ai_signals'::regclass),
       (SELECT concat_ws('|', count(*), bool_or(prosecdef), max(array_to_string(proconfig, ',')), bool_or(has_function_privilege('anon', oid, 'EXECUTE')), bool_or(has_function_privilege('service_role', oid, 'EXECUTE')), bool_and(has_function_privilege('authenticated', oid, 'EXECUTE'))) FROM pg_proc WHERE proname = 'save_ai_signal'),
       (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.ai_signals'::regclass AND NOT tgisinternal))$c$, 'ok:UNIQUE (pet_id)|ai_signals_owner ALL|t|1|f|search_path=""|f|f|t|0');

-- ── X: B's pet b1 holds 'B private'; every field of the refusal is the same without it
CREATE TEMP TABLE tries (n int, what text, stmt text);
INSERT INTO tries VALUES
  (1, 'an insert', $q$INSERT INTO public.ai_signals (pet_id, signal_text) VALUES (b1(), 'x')$q$),
  (2, 'an upsert', $q$INSERT INTO public.ai_signals (pet_id, signal_text) VALUES (b1(), 'x') ON CONFLICT (pet_id) DO UPDATE SET signal_text = 'x'$q$),
  (3, 'an insert that would step aside', $q$INSERT INTO public.ai_signals (pet_id, signal_text) VALUES (b1(), 'x') ON CONFLICT DO NOTHING$q$),
  (4, 'moving their own row over', $q$UPDATE public.ai_signals SET pet_id = b1() WHERE pet_id = c(8)$q$);
SELECT probe('X' || n || ' a stranger, ' || what || ', over a row', 'authenticated', a(), format('SELECT told(%L)', stmt), 'SELECT 1', 'P0001:42501|new row violates row-level security policy for table "ai_signals"|||') FROM tries ORDER BY n;
BEGIN; DELETE FROM public.ai_signals WHERE pet_id = b1();
SELECT probe('X' || n || ' a stranger, ' || what || ', over none', 'authenticated', a(), format('SELECT told(%L)', stmt), 'SELECT 1', 'P0001:42501|new row violates row-level security policy for table "ai_signals"|||') FROM tries ORDER BY n;
INSERT INTO public.ai_signals (pet_id, signal_text) VALUES (b1(), 'B private'); COMMIT;
SELECT probe('X5 the rule''s own error names only the owner''s own pet', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM put(a1(), 'one', -5, '[]'); PERFORM told('SELECT put(a1(), ''two'', -4, ''[]'')'); END $d$$s$, 'SELECT 1', 'P0001:23505|duplicate key value violates unique constraint "ai_signals_one_per_pet"|||ai_signals_one_per_pet');

-- ── T: an insert that does not land, some number of times. A trigger stands in for the other write.
CREATE SEQUENCE blocked; GRANT ALL ON SEQUENCE blocked TO authenticated;
CREATE FUNCTION block() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF nextval('public.blocked') <= current_setting('probe.block')::int THEN RETURN NULL; END IF; RETURN NEW; END $$;
CREATE TRIGGER zz_block BEFORE INSERT ON public.ai_signals FOR EACH ROW WHEN (NEW.signal_text = 'blocked') EXECUTE FUNCTION block();
SELECT probe('T1 four in the way, and the fifth try saves', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM set_config('probe.block', '4', true); PERFORM setval('blocked', 1, false); IF save(a1(), 'blocked', -5) <> 'saved' THEN RAISE 'no'; END IF; END $d$$s$, 'SELECT shown(a1())', 'ok:blocked');
SELECT probe('T2 five, and it says so, naming nothing', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM set_config('probe.block', '5', true); PERFORM setval('blocked', 1, false); PERFORM save(a1(), 'blocked', -5); END $d$$s$, 'SELECT 1', '55P03:save_ai_signal: other writes kept getting in the way');
SELECT probe('T3 and the row there before still stands', 'authenticated', a(), $s$DO $d$ BEGIN PERFORM save(a1(), 'before', -9); PERFORM set_config('probe.block', '5', true); PERFORM setval('blocked', 1, false); BEGIN PERFORM save(a1(), 'blocked', -5); RAISE 'it saved'; EXCEPTION WHEN lock_not_available THEN NULL; END; END $d$$s$, 'SELECT shown(a1())', 'ok:before');
DROP TRIGGER zz_block ON public.ai_signals;

\o
SELECT CASE WHEN got = want THEN 'pass' ELSE 'FAIL' END AS r, label, CASE WHEN got = want THEN '' ELSE 'want ' || want || ' GOT ' || got END AS detail FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE got IS DISTINCT FROM want), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  IF total <> 28 THEN RAISE EXCEPTION '% cases ran, not the number written', total; END IF;
END $$;
