-- Probe cases for migration 131 (CUL-3097). Runs after 129's cases.sql in the
-- same database (run.sh), reusing its seed, probe() and left_on(). Each case is
-- rolled back. V3's notes are 'Recheck in two weeks.' and it holds no summary.

TRUNCATE probe_results;

SELECT probe('X1 a concern notes line is accepted', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":"concern","quote":"two weeks","label":"Recheck"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000003')$c$, 'ok:1');

SELECT probe('X2 a concern line''s quote and label land in note_quotes', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version, note_quotes)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":"concern","quote":"two weeks","label":"Recheck"}]', '{}', 'm', 'v1', '{}')$s$,
  $c$SELECT note_quotes::text FROM public.vet_visit_summaries WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000003'$c$,
  'ok:{"two weeks",Recheck}');

SELECT probe('X3 note_quotes is the same for a concern line as for a found line', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":"found","quote":"two weeks","label":"Recheck"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT note_quotes::text FROM public.vet_visit_summaries WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000003'$c$,
  'ok:{"two weeks",Recheck}');

SELECT probe('X4 editing a concern quote out of the notes deletes the summary', 'postgres', NULL,
  $s$SET LOCAL ROLE service_role;
     INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":"concern","quote":"two weeks"}]', '{}', 'm', 'v1');
     RESET ROLE;
     SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000001', true);
     SET LOCAL ROLE authenticated;
     UPDATE public.vet_visits SET notes = 'Recheck in a month.' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000003'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000003')$c$, 'ok:0');

SELECT probe('X5 editing a concern label out of the notes deletes the summary', 'postgres', NULL,
  $s$SET LOCAL ROLE service_role;
     INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":"concern","quote":"two weeks","label":"Recheck"}]', '{}', 'm', 'v1');
     RESET ROLE;
     SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000001', true);
     SET LOCAL ROLE authenticated;
     UPDATE public.vet_visits SET notes = 'See her in two weeks.' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000003'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000003')$c$, 'ok:0');

SELECT probe('X6 an edit that keeps the concern words keeps the summary', 'postgres', NULL,
  $s$SET LOCAL ROLE service_role;
     INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":"concern","quote":"two weeks","label":"Recheck"}]', '{}', 'm', 'v1');
     RESET ROLE;
     SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000001', true);
     SET LOCAL ROLE authenticated;
     UPDATE public.vet_visits SET notes = 'Recheck in two weeks. Weigh weekly.' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000003'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000003')$c$, 'ok:1');

SELECT probe('X7 a concern quote not in the notes is refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":"concern","quote":"she seems itchy"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');

SELECT probe('X8 a kind outside the list is still refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":"worry","quote":"two weeks"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');

SELECT probe('X9 the kind list is case exact', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":"Concern","quote":"two weeks"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');

SELECT probe('X10 a kind that is not a string is still refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":["concern"],"quote":"two weeks"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');

SELECT probe('X11 a client still cannot write a concern line', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":"concern","quote":"two weeks"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '42501');

-- 131 replaced the function in place: the trigger, the ACL and the posture hold.
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'X12 the write guard is INVOKER with an empty search_path', 'catalog', 'false|search_path=""',
       p.prosecdef::text || '|' || array_to_string(p.proconfig, ','), ''
  FROM pg_proc p WHERE p.oid = 'public.vet_visit_summaries_write_guard()'::regprocedure;
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'X13 no client role may execute the write guard', 'catalog', 'false|false',
       has_function_privilege('anon', 'public.vet_visit_summaries_write_guard()', 'EXECUTE')::text || '|' ||
       has_function_privilege('authenticated', 'public.vet_visit_summaries_write_guard()', 'EXECUTE')::text, '';
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'X14 the trigger still calls the re-created function', 'catalog', '1', count(*)::text, ''
  FROM pg_trigger t
 WHERE t.tgname = 'trg_vet_visit_summaries_write_guard'
   AND t.tgfoid = 'public.vet_visit_summaries_write_guard()'::regprocedure
   AND t.tgenabled = 'O';

SELECT n, CASE WHEN want = got THEN 'pass' ELSE 'FAIL' END AS verdict, who, label, want, got, msg
  FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE want <> got), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  RAISE NOTICE 'all % probe cases passed', total;
END $$;
