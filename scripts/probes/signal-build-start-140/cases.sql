-- Probe cases for migration 140 (CUL-3535), after run.sh has loaded 138's helpers
-- (probe, shown, a, a1, b1) and applied 138, 139 and 140. Labels:
--   N  what the function is and answers    W  who may call it
--   I  the issue's instances, each as it is today and then with a start from here
\set ON_ERROR_STOP 1
-- The real save, with the start as given. 'warning' is the build that must not be lost.
CREATE FUNCTION built(t text, start timestamptz) RETURNS text LANGUAGE sql AS $$
  SELECT public.save_ai_signal(a1(), start, t, false, '[]', '[]', NULL, NULL, NULL) $$;
-- What a caller sees of an answer: its error, or 'answered'.
CREATE FUNCTION asked(who text, sub uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM probe('W ' || who, who, sub, 'SELECT public.signal_build_start()', $c$SELECT 'answered'$c$,
  CASE who WHEN 'authenticated' THEN 'ok:answered' ELSE '42501:permission denied for function signal_build_start' END); END $$;

\o /dev/null
-- ── N
SELECT probe('N1 what it is', 'postgres', NULL, 'SELECT 1',
  $c$SELECT string_agg(concat_ws('|', pg_get_function_identity_arguments(oid), pg_get_function_result(oid), provolatile, prosecdef, array_to_string(proconfig, ','), proacl::text), ' and ') FROM pg_proc WHERE proname = 'signal_build_start'$c$,
  'ok:|timestamp with time zone|v|f|search_path=""|{postgres=X/postgres,authenticated=X/postgres}');
-- One statement, one transaction: now() and statement_timestamp() stand still in it.
SELECT probe('N2 it moves on inside one statement', 'authenticated', a(),
  $s$DO $d$ DECLARE one timestamptz := public.signal_build_start(); BEGIN PERFORM pg_sleep(0.02); IF public.signal_build_start() - one < interval '20 ms' THEN RAISE 'it stood still'; END IF; END $d$$s$, 'SELECT 1', 'ok:1');
SELECT probe('N3 it is this clock, neither ahead nor behind', 'authenticated', a(),
  $s$DO $d$ DECLARE before timestamptz := clock_timestamp(); at timestamptz := public.signal_build_start(); BEGIN IF at < before OR at > clock_timestamp() THEN RAISE 'it is not the time'; END IF; END $d$$s$, 'SELECT 1', 'ok:1');
SELECT probe('N4 it is the same instant in any time zone', 'authenticated', a(),
  $s$DO $d$ BEGIN PERFORM set_config('TimeZone', 'Pacific/Auckland', true); IF abs(extract(epoch FROM public.signal_build_start() - clock_timestamp())) > 1 THEN RAISE 'it moved'; END IF; END $d$$s$, 'SELECT 1', 'ok:1');
SELECT probe('N5 finer than a millisecond', 'authenticated', a(),
  $s$DO $d$ BEGIN IF NOT EXISTS (SELECT 1 FROM (SELECT public.signal_build_start() AS at FROM generate_series(1, 50)) x WHERE at <> date_trunc('milliseconds', at)) THEN RAISE 'rounded'; END IF; END $d$$s$, 'SELECT 1', 'ok:1');

-- ── W
SELECT asked('authenticated', a());
SELECT asked('authenticated', NULL);  -- signed in with no person: still only the time
SELECT asked('anon', NULL);
SELECT asked('service_role', NULL);
SELECT probe('W a new role gets nothing from PUBLIC', 'probe_nobody', NULL, 'SELECT public.signal_build_start()', 'SELECT 1', '42501:permission denied for function signal_build_start');

-- ── I. Each "today" case is the fault itself: if one stops failing, the probe proves nothing.
SELECT probe('I1 today: a fast server starts first, lands last, and wins', 'authenticated', a(),
  $s$DO $d$ DECLARE older timestamptz := clock_timestamp() + interval '3 min'; BEGIN PERFORM pg_sleep(0.002); PERFORM built('warning', clock_timestamp()); PERFORM built('calm', older); END $d$$s$, 'SELECT shown(a1())', 'ok:calm');
SELECT probe('I1 a start from here: the older one is refused', 'authenticated', a(),
  $s$DO $d$ DECLARE older timestamptz := public.signal_build_start(); newer timestamptz;
     BEGIN PERFORM pg_sleep(0.002); newer := public.signal_build_start(); PERFORM built('warning', newer); IF built('calm', older) <> 'newer_kept' THEN RAISE 'it saved'; END IF; END $d$$s$, 'SELECT shown(a1())', 'ok:warning');
SELECT probe('I2 today: two builds one ms after a fast row, the older lands last', 'authenticated', a(),
  $s$DO $d$ DECLARE fast timestamptz := clock_timestamp() + interval '1 min'; BEGIN PERFORM built('fast', fast);
     PERFORM built('warning', fast + interval '1 ms'); PERFORM built('calm', fast + interval '1 ms'); END $d$$s$, 'SELECT shown(a1())', 'ok:calm');
SELECT probe('I2 behind a row started here, two starts about a millisecond apart: the older is refused', 'authenticated', a(),
  $s$DO $d$ DECLARE older timestamptz; newer timestamptz; BEGIN PERFORM built('first', public.signal_build_start());
     older := public.signal_build_start(); PERFORM pg_sleep(0.001); newer := public.signal_build_start();
     PERFORM built('warning', newer); PERFORM built('calm', older); END $d$$s$, 'SELECT shown(a1())', 'ok:warning');
SELECT probe('I3 today: a server two hours slow has its warning refused', 'authenticated', a(),
  $s$DO $d$ BEGIN PERFORM built('calm', clock_timestamp()); PERFORM built('warning', clock_timestamp() - interval '2 hours'); END $d$$s$, 'SELECT shown(a1())', 'ok:calm');
SELECT probe('I3 a start from here: it is saved', 'authenticated', a(),
  $s$DO $d$ BEGIN PERFORM built('calm', public.signal_build_start()); PERFORM built('warning', public.signal_build_start()); END $d$$s$, 'SELECT shown(a1())', 'ok:warning');
SELECT probe('I4 no row it starts is dated ahead', 'authenticated', a(),
  $s$DO $d$ BEGIN PERFORM built('now', public.signal_build_start()); END $d$$s$, 'SELECT (generated_at <= clock_timestamp())::text FROM public.ai_signals WHERE pet_id = a1()', 'ok:true');
SELECT probe('I5 a row still dated ahead refuses it, and one ms after that row saves', 'authenticated', a(),
  $s$DO $d$ DECLARE ahead timestamptz := clock_timestamp() + interval '4 min'; BEGIN PERFORM built('old way', ahead);
     IF built('warning', public.signal_build_start()) <> 'newer_kept' THEN RAISE 'it saved'; END IF;
     PERFORM built('warning', ahead + interval '1 ms'); END $d$$s$, 'SELECT shown(a1())', 'ok:warning');

\o
SELECT CASE WHEN got = want THEN 'pass' ELSE 'FAIL' END AS r, label, CASE WHEN got = want THEN '' ELSE 'want ' || want || ' GOT ' || got END AS detail FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE got IS DISTINCT FROM want), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  IF total <> 18 THEN RAISE EXCEPTION '% cases ran, not the number written', total; END IF;
END $$;
