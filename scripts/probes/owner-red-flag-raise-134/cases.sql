-- Probe cases for migration 134 (CUL-3318). Each case runs in its own
-- subtransaction and is rolled back; the seed is the only shared state.
--
-- A case: `prep` sets the stored read as the SERVER (service_role), `stmt` is
-- the write under test as `who`, then the row must hold want_rec / want_tier and
-- `also` must be true of it. want_state is the SQLSTATE the write must end with
-- ('ok' when it must succeed). %R in prep and stmt is the row's WHERE clause.

CREATE TABLE probe_results (n serial, label text, want text, got text, msg text);

CREATE FUNCTION probe(label text, ev uuid, prep text, who text, sub uuid, stmt text,
                      want_rec text, want_tier text, also text DEFAULT 'true', want_state text DEFAULT 'ok')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  got text; m text := ''; rec text; t text; ok boolean; hit bigint;
  w text := format('event_id = %L', ev);
  want text := format('%s %s/%s also', want_state, coalesce(want_rec, 'NULL'), coalesce(want_tier, 'NULL'));
BEGIN
  BEGIN
    IF prep IS NOT NULL THEN
      SET LOCAL ROLE service_role;
      EXECUTE replace(prep, '%R', w);
      GET DIAGNOSTICS hit = ROW_COUNT;
      RESET ROLE;
      IF hit <> 1 THEN RAISE EXCEPTION 'probe_bad_prep'; END IF;
    END IF;
    PERFORM set_config('request.jwt.claim.sub', coalesce(sub::text, ''), true);
    got := 'ok';
    BEGIN
      EXECUTE format('SET LOCAL ROLE %I', who);
      EXECUTE replace(stmt, '%R', w);
      RESET ROLE;
    EXCEPTION WHEN others THEN got := SQLSTATE; m := SQLERRM;
    END;
    RESET ROLE;
    SELECT a.recommendation::text, a.tier INTO rec, t FROM public.event_ai_analysis a WHERE a.event_id = ev;
    EXECUTE format('SELECT coalesce((%s), false) FROM public.event_ai_analysis a WHERE a.event_id = $1', also) INTO ok USING ev;
    got := format('%s %s/%s %s', got, coalesce(rec, 'NULL'), coalesce(t, 'NULL'), CASE WHEN ok THEN 'also' ELSE 'NOT(' || also || ')' END);
    RAISE EXCEPTION 'probe_done';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'probe_done' THEN got := SQLSTATE; m := SQLERRM; END IF;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO probe_results (label, want, got, msg) VALUES (label, want, got, m);
END;
$$;

-- Account A: a vomit (v1), a second vomit 10 h later (v2), a normal stool (s1)
-- and a diarrhea (d1). Account B: a vomit (b1). Every read is stored calm, as
-- the server writes one under the tier key.
INSERT INTO auth.users (id) VALUES ('aaaaaaaa-0000-4000-8000-000000000001'), ('bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.pets (id, user_id, name, species) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001', 'A', 'cat'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000002', 'B', 'cat');
INSERT INTO public.events (id, pet_id, event_type, occurred_at) VALUES
  ('aaaaaaaa-1111-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'vomit', now() - interval '20 hours'),
  ('aaaaaaaa-1111-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'vomit', now() - interval '10 hours'),
  ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'stool_normal', now() - interval '9 hours'),
  ('aaaaaaaa-1111-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'diarrhea', now() - interval '8 hours'),
  ('bbbbbbbb-1111-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-0000000000b1', 'vomit', now() - interval '20 hours');
INSERT INTO public.event_ai_analysis
  (event_id, pet_id, incident_type, status, recommendation, tier, engine_flags, read_text, blood_present, stool_blood_present, foreign_material_present)
SELECT e.id, e.pet_id, e.event_type, 'completed', 'monitor', 'logged', '{engines_v3_en3}', 'Calm words.',
       CASE WHEN e.event_type = 'vomit' THEN 'none_visible'::vomit_blood END,
       CASE WHEN e.event_type <> 'vomit' THEN 'no'::stool_tristate END, 'no'
  FROM public.events e;

-- The two statements the app sends (buildVomitEditWrite / buildStoolEditWrite):
-- every editable column plus edited_at.
CREATE FUNCTION vomit_edit(blood text, fm text, colour text DEFAULT 'brown') RETURNS text LANGUAGE sql AS $$
  SELECT format('UPDATE public.event_ai_analysis SET colour = %L, consistency = ''soft_formed'', contents = ''{hair}'', blood_present = %L, foreign_material_present = %L, foreign_material_note = NULL, description = NULL, edited_at = now() WHERE %%R', colour, blood, fm) $$;
CREATE FUNCTION stool_edit(blood text, btype text, fm text, colour text DEFAULT 'brown') RETURNS text LANGUAGE sql AS $$
  SELECT format('UPDATE public.event_ai_analysis SET stool_consistency = ''type_4_smooth_soft'', stool_colour = %L, stool_content = NULL, stool_blood_present = %L, stool_blood_type = %L, stool_mucus_present = ''no'', foreign_material_present = %L, foreign_material_note = NULL, description = NULL, edited_at = now() WHERE %%R', colour, blood, btype, fm) $$;

\set A '''aaaaaaaa-0000-4000-8000-000000000001'''
\set B '''bbbbbbbb-0000-4000-8000-000000000002'''
\set v1 '''aaaaaaaa-1111-4000-8000-000000000001'''
\set v2 '''aaaaaaaa-1111-4000-8000-000000000002'''
\set s1 '''aaaaaaaa-1111-4000-8000-000000000003'''
\set d1 '''aaaaaaaa-1111-4000-8000-000000000004'''
\set said '''call_said_at IS NOT NULL'''
\set unsaid '''call_said_at IS NULL'''

\o /dev/null
-- 1. Every value of every red-flag column, through the app's own statement: the
-- present values raise, dated by the edit; every other value (NULL too) does not.
SELECT probe('vomit blood = ' || coalesce(x::text, 'NULL'), :v1, NULL, 'authenticated', :A, vomit_edit(x::text, 'no'),
  CASE WHEN x IN ('fresh_red', 'coffee_ground') THEN 'worth_a_call' ELSE 'monitor' END,
  CASE WHEN x IN ('fresh_red', 'coffee_ground') THEN 'call_today' ELSE 'logged' END,
  CASE WHEN x IN ('fresh_red', 'coffee_ground') THEN :said ELSE :unsaid END)
FROM unnest(enum_range(NULL::vomit_blood) || NULL::vomit_blood) x;
SELECT probe(k.name || ' blood = ' || coalesce(x::text, 'NULL'), k.ev, NULL, 'authenticated', :A, stool_edit(x::text, NULL, 'no'),
  CASE WHEN x = 'yes' THEN 'worth_a_call' ELSE 'monitor' END,
  CASE WHEN x = 'yes' THEN 'call_today' ELSE 'logged' END,
  CASE WHEN x = 'yes' THEN :said ELSE :unsaid END)
FROM (VALUES ('stool', :s1::uuid), ('diarrhea', :d1::uuid)) k(name, ev), unnest(enum_range(NULL::stool_tristate) || NULL::stool_tristate) x;
SELECT probe('vomit foreign = ' || coalesce(x::text, 'NULL'), :v1, NULL, 'authenticated', :A, vomit_edit('none_visible', x::text),
  CASE WHEN x = 'yes' THEN 'worth_a_call' ELSE 'monitor' END, CASE WHEN x = 'yes' THEN 'call_today' ELSE 'logged' END,
  CASE WHEN x = 'yes' THEN :said ELSE :unsaid END)
FROM unnest(enum_range(NULL::vomit_tristate) || NULL::vomit_tristate) x;
SELECT probe('stool foreign = ' || coalesce(x::text, 'NULL'), :s1, NULL, 'authenticated', :A, stool_edit('no', NULL, x::text),
  CASE WHEN x = 'yes' THEN 'worth_a_call' ELSE 'monitor' END, CASE WHEN x = 'yes' THEN 'call_today' ELSE 'logged' END,
  CASE WHEN x = 'yes' THEN :said ELSE :unsaid END)
FROM unnest(enum_range(NULL::vomit_tristate) || NULL::vomit_tristate) x;
SELECT probe('stool blood with its kind', :s1, NULL, 'authenticated', :A, stool_edit('yes', 'dark_tarry', 'no'), 'worth_a_call', 'call_today', :said);
SELECT probe('vomit colour alone', :v1, NULL, 'authenticated', :A, vomit_edit('none_visible', 'no', 'black_coffee_ground'), 'monitor', 'logged', :unsaid);
SELECT probe('stool colour alone', :s1, NULL, 'authenticated', :A, stool_edit('no', NULL, 'no', 'black_tarry'), 'monitor', 'logged', :unsaid);
SELECT probe('either blood column counts on either type: vomit value on a stool row', :s1, NULL, 'authenticated', :A, vomit_edit('fresh_red', 'no'), 'worth_a_call', 'call_today', :said);
SELECT probe('either blood column counts on either type: stool value on a vomit row', :v1, NULL, 'authenticated', :A, stool_edit('yes', NULL, 'no'), 'worth_a_call', 'call_today', :said);
SELECT probe('one other flag NULL does not hide the present one', :v1, NULL, 'authenticated', :A, vomit_edit(NULL, 'yes'), 'worth_a_call', 'call_today', :said);

-- 2. Whatever the stored read said, and at any status.
SELECT probe('over not_enough_to_say', :v1, $q$UPDATE public.event_ai_analysis SET recommendation = 'not_enough_to_say', tier = 'not_enough_to_say', status = 'uncertain' WHERE %R$q$,
  'authenticated', :A, vomit_edit('fresh_red', 'no'), 'worth_a_call', 'call_today', :said);
SELECT probe('over an earlier-rule quiet read (no tier, no stamp)', :v1, $q$UPDATE public.event_ai_analysis SET tier = NULL, engine_flags = NULL WHERE %R$q$,
  'authenticated', :A, vomit_edit('fresh_red', 'no'), 'worth_a_call', 'call_today', 'call_said_at IS NOT NULL AND engine_flags IS NULL');
SELECT probe('over a failed read with no verdict', :v1, $q$UPDATE public.event_ai_analysis SET recommendation = NULL, tier = NULL, status = 'failed' WHERE %R$q$,
  'authenticated', :A, vomit_edit('coffee_ground', 'no'), 'worth_a_call', 'call_today', :said);
SELECT probe('a quiet tier beside a legacy call', :v1, $q$UPDATE public.event_ai_analysis SET recommendation = 'worth_a_call', tier = 'logged' WHERE %R$q$,
  'authenticated', :A, vomit_edit('fresh_red', 'no'), 'worth_a_call', 'call_today');
SELECT probe('a call tier beside a quiet verdict', :v1, $q$UPDATE public.event_ai_analysis SET recommendation = 'monitor', tier = 'call_today' WHERE %R$q$,
  'authenticated', :A, vomit_edit('fresh_red', 'no'), 'worth_a_call', 'call_today');

-- 3. Never lower.
SELECT probe('call_now kept', :v1, $q$UPDATE public.event_ai_analysis SET recommendation = 'worth_a_call', tier = 'call_now' WHERE %R$q$,
  'authenticated', :A, vomit_edit('fresh_red', 'no'), 'worth_a_call', 'call_now');
SELECT probe('call_now kept on stool', :s1, $q$UPDATE public.event_ai_analysis SET recommendation = 'worth_a_call', tier = 'call_now' WHERE %R$q$,
  'authenticated', :A, stool_edit('yes', NULL, 'no'), 'worth_a_call', 'call_now');
SELECT probe('call_now kept beside a quiet verdict, which is raised', :v1, $q$UPDATE public.event_ai_analysis SET recommendation = 'monitor', tier = 'call_now' WHERE %R$q$,
  'authenticated', :A, vomit_edit('fresh_red', 'no'), 'worth_a_call', 'call_now');
SELECT probe('an unflagged edit leaves a call alone', :v1, $q$UPDATE public.event_ai_analysis SET recommendation = 'worth_a_call', tier = 'call_today' WHERE %R$q$,
  'authenticated', :A, vomit_edit('none_visible', 'no'), 'worth_a_call', 'call_today');
SELECT probe('clearing the flag keeps the call', :v1, $q$UPDATE public.event_ai_analysis SET recommendation = 'worth_a_call', tier = 'call_today', blood_present = 'fresh_red', edited_at = now() - interval '1 hour' WHERE %R$q$,
  'authenticated', :A, vomit_edit('none_visible', 'no'), 'worth_a_call', 'call_today');

-- 4. The other shapes of an edit.
SELECT probe('a second edit over a row corrected before 134 heals it', :v1, $q$UPDATE public.event_ai_analysis SET blood_present = 'fresh_red', edited_at = now() - interval '1 day' WHERE %R$q$,
  'authenticated', :A, 'UPDATE public.event_ai_analysis SET description = ''x'', edited_at = now() WHERE %R', 'worth_a_call', 'call_today', :said);
SELECT probe('the same on ' || k.label, k.ev, k.prep, 'authenticated', :A,
  'UPDATE public.event_ai_analysis SET description = ''x'', edited_at = now() WHERE %R', 'worth_a_call', 'call_today', :said)
FROM (VALUES
  ('stool blood', :s1::uuid, $q$UPDATE public.event_ai_analysis SET stool_blood_present = 'yes', edited_at = now() - interval '1 day' WHERE %R$q$),
  ('foreign material', :s1::uuid, $q$UPDATE public.event_ai_analysis SET foreign_material_present = 'yes', edited_at = now() - interval '1 day' WHERE %R$q$)) k(label, ev, prep);
SELECT probe('a flag moved without edited_at: ' || k.col, k.ev, NULL, 'authenticated', :A,
  format('UPDATE public.event_ai_analysis SET %I = %L WHERE %%R', k.col, k.val), 'worth_a_call', 'call_today', :said)
FROM (VALUES ('blood_present', 'fresh_red', :v1::uuid), ('stool_blood_present', 'yes', :s1::uuid), ('foreign_material_present', 'yes', :v1::uuid)) k(col, val, ev);
SELECT probe('a quiet verdict sent with the flag does not win', :v1, NULL, 'authenticated', :A,
  $q$UPDATE public.event_ai_analysis SET blood_present = 'fresh_red', recommendation = 'monitor', edited_at = now() WHERE %R$q$, 'worth_a_call', 'call_today', :said);
SELECT probe('a Hide over a stored flag is not an edit', :v1, $q$UPDATE public.event_ai_analysis SET blood_present = 'fresh_red' WHERE %R$q$,
  'authenticated', :A, 'UPDATE public.event_ai_analysis SET dismissed_at = now() WHERE %R', 'monitor', 'logged', 'dismissed_at IS NOT NULL');
-- Pinned, not endorsed: the raise does not clear a Hide (the app offers no Edit on a hidden read).
SELECT probe('an edit over a hidden read raises it and leaves the Hide', :v1, 'UPDATE public.event_ai_analysis SET dismissed_at = now() WHERE %R',
  'authenticated', :A, vomit_edit('fresh_red', 'no'), 'worth_a_call', 'call_today', 'dismissed_at IS NOT NULL');
SELECT probe('the read''s words and flags are left as they were', :v1, NULL, 'authenticated', :A, vomit_edit('fresh_red', 'no'), 'worth_a_call', 'call_today',
  $q$read_text = 'Calm words.' AND visual_flags = '{}' AND contextual_flags = '{}' AND status = 'completed' AND blood_present = 'fresh_red' AND engine_flags = '{engines_v3_en3}'$q$);

-- 5. The neighbours: 088's leave to wait, 099's stamp, 075's updated_at.
SELECT probe('leave to wait is taken back with the raise', :v1, $q$UPDATE public.event_ai_analysis SET may_wait = true WHERE %R$q$,
  'authenticated', :A, vomit_edit('fresh_red', 'no'), 'worth_a_call', 'call_today', 'may_wait IS NULL');
SELECT probe('a neighbour loses its leave and nothing else', :v2, $q$UPDATE public.event_ai_analysis SET recommendation = 'worth_a_call', tier = 'call_today', may_wait = true WHERE %R$q$,
  'authenticated', :A, replace(vomit_edit('fresh_red', 'no'), '%R', $q$event_id = 'aaaaaaaa-1111-4000-8000-000000000001'$q$), 'worth_a_call', 'call_today', 'may_wait IS NULL AND blood_present = ''none_visible''');
SELECT probe('a quiet neighbour is not raised', :v2, NULL,
  'authenticated', :A, replace(vomit_edit('fresh_red', 'no'), '%R', $q$event_id = 'aaaaaaaa-1111-4000-8000-000000000001'$q$), 'monitor', 'logged', :unsaid);

-- 6. The boundary: the freeze is still shut, other accounts and the server.
SELECT probe('a client tier write alone is refused', :v1, NULL, 'authenticated', :A, 'UPDATE public.event_ai_analysis SET tier = ''call_today'' WHERE %R', 'monitor', 'logged', :unsaid, '42501');
SELECT probe('a client tier write beside a flag is refused', :v1, NULL, 'authenticated', :A, 'UPDATE public.event_ai_analysis SET blood_present = ''fresh_red'', edited_at = now(), tier = ''call_today'' WHERE %R', 'monitor', 'logged', 'blood_present = ''none_visible''', '42501');
SELECT probe('a client cannot lower call_now beside a flag', :v1, $q$UPDATE public.event_ai_analysis SET recommendation = 'worth_a_call', tier = 'call_now' WHERE %R$q$,
  'authenticated', :A, 'UPDATE public.event_ai_analysis SET blood_present = ''fresh_red'', tier = ''logged'' WHERE %R', 'worth_a_call', 'call_now', 'true', '42501');
SELECT probe('another account reaches no row', :v1, NULL, 'authenticated', :B, vomit_edit('fresh_red', 'no'), 'monitor', 'logged', 'blood_present = ''none_visible''');
SELECT probe('anon reaches no row', :v1, NULL, 'anon', NULL, vomit_edit('fresh_red', 'no'), 'monitor', 'logged', 'blood_present = ''none_visible''');
SELECT probe('a server write keeps its own verdict', :v1, NULL, 'service_role', NULL, vomit_edit('fresh_red', 'no'), 'monitor', 'logged', :unsaid);

-- 7. Catalogue facts: posture, and the name order the behaviour stands on.
INSERT INTO probe_results (label, want, got)
SELECT 'invoker, pinned, no client execute', 'f/t/f/f', format('%s/%s/%s/%s', p.prosecdef::text::char, ('search_path=pg_catalog, pg_temp' = ANY (p.proconfig))::text::char,
         has_function_privilege('anon', p.oid, 'EXECUTE')::text::char, has_function_privilege('authenticated', p.oid, 'EXECUTE')::text::char)
  FROM pg_proc p WHERE p.proname = 'raise_call_on_owner_red_flag';
INSERT INTO probe_results (label, want, got)
SELECT 'BEFORE UPDATE triggers in firing order',
       'may_wait_edit_row,same_pet,stamps_frozen,stamps_may_wait_once,stamps_owner_raise,stamps_said_at,updated_at',
       string_agg(replace(tgname, 'trg_event_ai_analysis_', ''), ',' ORDER BY tgname COLLATE "C")
  FROM pg_trigger WHERE tgrelid = 'public.event_ai_analysis'::regclass AND NOT tgisinternal
   AND (tgtype & 2) = 2 AND (tgtype & 16) = 16 AND tgname <> 'trg_event_ai_analysis_intake_correction';  -- fires on read_text only, first by name

\o
SELECT n, label, want, got, msg FROM probe_results WHERE got IS DISTINCT FROM want ORDER BY n;
DO $$
DECLARE bad int; total int;
BEGIN
  SELECT count(*) FILTER (WHERE got IS DISTINCT FROM want), count(*) INTO bad, total FROM probe_results;
  -- The exact count, so a case that silently stops running cannot pass.
  IF total <> 58 THEN RAISE EXCEPTION '% cases ran, not 58', total; END IF;
  IF bad > 0 THEN RAISE EXCEPTION '% of % cases differ', bad, total; END IF;
END $$;
SELECT count(*) || ' cases pass' AS probe_134 FROM probe_results;
