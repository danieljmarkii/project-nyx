-- Probe cases for migration 137 (CUL-3337), spec §9 criterion 22. Each case runs
-- in its own subtransaction and is rolled back; the seed is the only shared
-- state. A case runs one statement as a role, then (as postgres) one check, and
-- records "ok:<check>" or the SQLSTATE. Labels:
--   D  deletions that must leave no row      K  changes that must KEEP the row
--   W  the server's write                    C  what a client may do
--   S  the permission scope

CREATE TABLE probe_results (n serial, label text, who text, want text, got text, msg text);

CREATE FUNCTION probe(label text, who text, sub uuid, stmt text, chk text, want text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  got text;
  m   text;
  r   text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', coalesce(sub::text, ''), true);
    IF who <> 'postgres' THEN
      EXECUTE format('SET LOCAL ROLE %I', who);
    END IF;
    EXECUTE stmt;
    EXECUTE 'RESET ROLE';
    EXECUTE chk INTO r;
    RAISE EXCEPTION 'probe_ok %', coalesce(r, 'null');
  EXCEPTION WHEN others THEN
    IF SQLERRM LIKE 'probe_ok %' THEN got := 'ok:' || substr(SQLERRM, 10); m := '';
    ELSE got := SQLSTATE; m := SQLERRM; END IF;
  END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO probe_results (label, who, want, got, msg) VALUES (label, who, want, got, m);
END;
$$;


-- ── Seed ── account A: pets a1 (summary, quotes E1), a2 (summary, no quote);
-- account B: pet b1 (summary). Both accounts hold both yeses. ───────────────
INSERT INTO auth.users (id) VALUES ('aaaaaaaa-0000-4000-8000-000000000001'), ('bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.pets (id, user_id) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001'), ('aaaaaaaa-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-000000000001'), ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.events (id, pet_id, notes, deleted_at) VALUES
  ('aaaaaaaa-1111-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'Threw up her breakfast on the rug.', NULL),
  ('aaaaaaaa-1111-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'Slept all day.', NULL),
  ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a2', 'Other cat note.', NULL),
  ('aaaaaaaa-1111-4000-8000-0000000000de', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'A deleted note.', now()),
  ('bbbbbbbb-1111-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-0000000000b1', 'B private note.', NULL);
INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'ai_boundary', true, 'b1', 'onboarding'), ('aaaaaaaa-0000-4000-8000-000000000001', 'record_reading', true, 'v1', 'backstop'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'ai_boundary', true, 'b1', 'onboarding'), ('bbbbbbbb-0000-4000-8000-000000000002', 'record_reading', true, 'v1', 'backstop');
CREATE FUNCTION h() RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT repeat('a', 64) $$;
SET ROLE service_role;
INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"A1"}', '[]', '[{"event_id":"aaaaaaaa-1111-4000-8000-000000000001","quote":"breakfast on the rug"}]', 'm', 'v1'),
  ('aaaaaaaa-0000-4000-8000-0000000000a2', public.h(), '{"s":"A2"}', '[]', '[]', 'm', 'v1'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', public.h(), '{"s":"B1"}', '[]', '[]', 'm', 'v1');
RESET ROLE;
CREATE FUNCTION left_all() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(answer ->> 's', ',' ORDER BY answer ->> 's'), 'none') FROM public.record_summaries $$;
DO $$ BEGIN IF left_all() <> 'A1,A2,B1' THEN RAISE EXCEPTION 'seed: 3 summaries expected'; END IF; END $$;


-- ── D: criterion 22, and option A
SELECT probe('D1 the pet is deleted', 'service_role', NULL,
  $s$DELETE FROM public.pets WHERE id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$s$, $c$SELECT left_all()$c$, 'ok:A2,B1');
SELECT probe('D2 the account is deleted', 'service_role', NULL,
  $s$DELETE FROM auth.users WHERE id = 'aaaaaaaa-0000-4000-8000-000000000001'$s$, $c$SELECT left_all()$c$, 'ok:B1');
SELECT probe('D3 a no to record_reading, by upsert, clears every pet of that owner only', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'record_reading', false, 'v1', 'settings') ON CONFLICT (user_id, scope) DO UPDATE SET user_id = EXCLUDED.user_id, scope = EXCLUDED.scope, granted = EXCLUDED.granted, copy_version = EXCLUDED.copy_version, source = EXCLUDED.source$s$, $c$SELECT left_all()$c$, 'ok:B1');
SELECT probe('D4 a no to ai_boundary clears them too', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'ai_boundary', false, 'v1', 'settings') ON CONFLICT (user_id, scope) DO UPDATE SET user_id = EXCLUDED.user_id, scope = EXCLUDED.scope, granted = EXCLUDED.granted, copy_version = EXCLUDED.copy_version, source = EXCLUDED.source$s$, $c$SELECT left_all()$c$, 'ok:B1');
SELECT probe('D5 a no by plain UPDATE', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$UPDATE public.ai_consent SET granted = false WHERE scope = 'record_reading'$s$, $c$SELECT left_all()$c$, 'ok:B1');
SELECT probe('D6 a no is still recorded in the history', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'record_reading', false, 'v1', 'settings') ON CONFLICT (user_id, scope) DO UPDATE SET user_id = EXCLUDED.user_id, scope = EXCLUDED.scope, granted = EXCLUDED.granted, copy_version = EXCLUDED.copy_version, source = EXCLUDED.source$s$, $c$SELECT count(*)::text FROM public.ai_consent_events WHERE scope = 'record_reading' AND NOT granted$c$, 'ok:1');
SELECT probe('D7 a quoted entry is tombstoned', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$UPDATE public.events SET deleted_at = now() WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$, $c$SELECT left_all()$c$, 'ok:A2,B1');
SELECT probe('D8 a quoted entry is hard deleted by its owner', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$DELETE FROM public.events WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$, $c$SELECT left_all()$c$, 'ok:A2,B1');
SELECT probe('D9 a quoted note is rewritten', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$UPDATE public.events SET notes = 'Threw up.' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$, $c$SELECT left_all()$c$, 'ok:A2,B1');
SELECT probe('D10 a quoted note is cleared', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$UPDATE public.events SET notes = NULL WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$, $c$SELECT left_all()$c$, 'ok:A2,B1');
SELECT probe('D11 a quoted entry moves to another pet', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$UPDATE public.events SET pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a2' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$, $c$SELECT left_all()$c$, 'ok:A2,B1');
SELECT probe('D12 a quoted entry is renumbered', 'service_role', NULL,
  $s$UPDATE public.events SET id = gen_random_uuid() WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$, $c$SELECT left_all()$c$, 'ok:A2,B1');

-- ── K: what must keep the row
SELECT probe('K1 a quoted entry changes its time only', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$UPDATE public.events SET occurred_at = now() - interval '1 day' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$, $c$SELECT left_all()$c$, 'ok:A1,A2,B1');
SELECT probe('K2 an entry it does not quote is rewritten', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$UPDATE public.events SET notes = 'x' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000002'$s$, $c$SELECT left_all()$c$, 'ok:A1,A2,B1');
SELECT probe('K3 an entry it does not quote is deleted', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$DELETE FROM public.events WHERE id = 'aaaaaaaa-1111-4000-8000-000000000002'$s$, $c$SELECT left_all()$c$, 'ok:A1,A2,B1');
SELECT probe('K4 the pet is archived', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$UPDATE public.pets SET is_active = false WHERE id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$s$, $c$SELECT left_all()$c$, 'ok:A1,A2,B1');
SELECT probe('K5 a no to another use', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'visit_summary', false, 'v1', 'settings') ON CONFLICT (user_id, scope) DO UPDATE SET user_id = EXCLUDED.user_id, scope = EXCLUDED.scope, granted = EXCLUDED.granted, copy_version = EXCLUDED.copy_version, source = EXCLUDED.source$s$, $c$SELECT left_all()$c$, 'ok:A1,A2,B1');
SELECT probe('K6 a repeated yes', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'record_reading', true, 'v1', 'settings') ON CONFLICT (user_id, scope) DO UPDATE SET user_id = EXCLUDED.user_id, scope = EXCLUDED.scope, granted = EXCLUDED.granted, copy_version = EXCLUDED.copy_version, source = EXCLUDED.source$s$, $c$SELECT left_all()$c$, 'ok:A1,A2,B1');

-- ── W: the server's write
SELECT probe('W1 a rewrite with both yeses', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"aaaaaaaa-1111-4000-8000-000000000002","quote":"Slept all"}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT (answer ->> 's') || '|' || quoted_event_ids::text FROM public.record_summaries WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$c$, 'ok:new|{aaaaaaaa-1111-4000-8000-000000000002}');
SELECT probe('W1b a first write', 'service_role', NULL,
  $s$WITH d AS (SELECT 1) INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a2', public.h(), '{"s":"new"}', '[]', '[]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, 'ok:A1,B1,new');
SELECT probe('W2 quoted_event_ids is never the writer''s', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version, quoted_event_ids) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a2', public.h(), '{"s":"new"}', '[]', '[]', 'm', 'v1', '{aaaaaaaa-1111-4000-8000-000000000003}') ON CONFLICT (pet_id) DO UPDATE SET quoted_event_ids = EXCLUDED.quoted_event_ids$s$, $c$SELECT quoted_event_ids::text FROM public.record_summaries WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a2'$c$, 'ok:{}');
SELECT probe('W3 written_at is the database''s', 'service_role', NULL,
  $s$UPDATE public.record_summaries SET written_at = '2001-01-01' WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$s$, $c$SELECT (written_at = now())::text FROM public.record_summaries WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$c$, 'ok:true');
-- To a free pet with nothing quoted, so only the key rule can refuse it.
SELECT probe('W4 the pet never moves', 'service_role', NULL,
  $s$DO $d$ BEGIN
       DELETE FROM public.record_summaries WHERE pet_id = 'bbbbbbbb-0000-4000-8000-0000000000b1';
       UPDATE public.record_summaries SET pet_id = 'bbbbbbbb-0000-4000-8000-0000000000b1' WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a2';
     END $d$$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W5 a quote of a deleted entry', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"aaaaaaaa-1111-4000-8000-0000000000de","quote":"A deleted note"}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W6 a quote of another account''s entry', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"bbbbbbbb-1111-4000-8000-000000000001","quote":"B private"}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W7 a quote of the owner''s other pet''s entry', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"aaaaaaaa-1111-4000-8000-000000000003","quote":"Other cat"}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W8 a quote the note does not say', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"aaaaaaaa-1111-4000-8000-000000000001","quote":"dinner on the rug"}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W9 a quote of a missing entry', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"aaaaaaaa-1111-4000-8000-0000000000ff","quote":"x"}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W10 one good quote and one bad, same entry', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"aaaaaaaa-1111-4000-8000-000000000001","quote":"breakfast"},{"event_id":"aaaaaaaa-1111-4000-8000-000000000001","quote":"nope"}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W11.1 a malformed quote list: not an array', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '{}', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W11.2 a malformed quote list: not an object', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '["x"]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W11.3 a malformed quote list: an extra key', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"aaaaaaaa-1111-4000-8000-000000000001","quote":"rug","why":"x"}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W11.4 a malformed quote list: no quote', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"aaaaaaaa-1111-4000-8000-000000000001"}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W11.5 a malformed quote list: a bad id', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"x","quote":"rug"}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W11.6 a malformed quote list: a blank quote', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"aaaaaaaa-1111-4000-8000-000000000001","quote":"  "}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W11.7 a malformed quote list: a number as a quote', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[{"event_id":"aaaaaaaa-1111-4000-8000-000000000001","quote":1}]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W12 a wording the owner did not answer', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[]', 'm', 'v2') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W13 a facts hash that is not one', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', 'abc', '{"s":"new"}', '[]', '[]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W14 an answer that is not an object', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '[]', '[]', '[]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W15 facts that are not a list', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '{}', '[]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W15b a missing answer', 'service_role', NULL,
  $s$UPDATE public.record_summaries SET answer = NULL WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W16 a pet that does not exist', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('dddddddd-0000-4000-8000-0000000000d1', public.h(), '{"s":"new"}', '[]', '[]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W17 after a no to record_reading', 'service_role', NULL,
  $s$DO $d$ BEGIN UPDATE public.ai_consent SET granted = false WHERE user_id = 'aaaaaaaa-0000-4000-8000-000000000001' AND scope = 'record_reading'; INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version; END $d$$s$, $c$SELECT left_all()$c$, '23514');
SELECT probe('W18 after a no to ai_boundary', 'service_role', NULL,
  $s$DO $d$ BEGIN UPDATE public.ai_consent SET granted = false WHERE user_id = 'aaaaaaaa-0000-4000-8000-000000000001' AND scope = 'ai_boundary'; INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version; END $d$$s$, $c$SELECT left_all()$c$, '23514');
-- Never asked: B's rows removed outright by the table owner.
BEGIN;
DELETE FROM public.ai_consent WHERE user_id = 'bbbbbbbb-0000-4000-8000-000000000002' AND scope = 'record_reading';
SELECT probe('W19 never asked for record_reading', 'service_role', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('bbbbbbbb-0000-4000-8000-0000000000b1', public.h(), '{"s":"new"}', '[]', '[]', 'm', 'v1') ON CONFLICT (pet_id) DO UPDATE SET facts_hash = EXCLUDED.facts_hash, answer = EXCLUDED.answer, facts = EXCLUDED.facts, note_quotes = EXCLUDED.note_quotes, model = EXCLUDED.model, copy_version = EXCLUDED.copy_version$s$, $c$SELECT left_all()$c$, '23514');
INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source) VALUES ('bbbbbbbb-0000-4000-8000-000000000002', 'record_reading', true, 'v1', 'backstop');
COMMIT;

-- ── C: what a client may do
SELECT probe('C1 the owner reads their pets'' rows only', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$DO $d$ BEGIN PERFORM set_config('probe.seen', (SELECT coalesce(string_agg(answer ->> 's', ',' ORDER BY answer ->> 's'), 'none') FROM public.record_summaries), true); END $d$$s$, $c$SELECT current_setting('probe.seen')$c$, 'ok:A1,A2');
SELECT probe('C2 another account reads its own only', 'authenticated', 'bbbbbbbb-0000-4000-8000-000000000002',
  $s$DO $d$ BEGIN PERFORM set_config('probe.seen', (SELECT coalesce(string_agg(answer ->> 's', ',' ORDER BY answer ->> 's'), 'none') FROM public.record_summaries), true); END $d$$s$, $c$SELECT current_setting('probe.seen')$c$, 'ok:B1');
SELECT probe('C3 an account with no pet reads none', 'authenticated', 'cccccccc-0000-4000-8000-000000000003',
  $s$DO $d$ BEGIN PERFORM set_config('probe.seen', (SELECT coalesce(string_agg(answer ->> 's', ',' ORDER BY answer ->> 's'), 'none') FROM public.record_summaries), true); END $d$$s$, $c$SELECT current_setting('probe.seen')$c$, 'ok:none');
SELECT probe('C4 anon cannot read', 'anon', NULL,
  $s$SELECT * FROM public.record_summaries$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C5 the owner cannot insert', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[]', 'm', 'v1')$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C6 the owner cannot update', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$UPDATE public.record_summaries SET model = 'x' WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C7 the owner cannot delete', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$DELETE FROM public.record_summaries WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C8 the owner cannot truncate', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$TRUNCATE public.record_summaries$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C9 the owner cannot lock a row', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$SELECT 1 FROM public.record_summaries FOR KEY SHARE$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C5 another account cannot insert', 'authenticated', 'bbbbbbbb-0000-4000-8000-000000000002',
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[]', 'm', 'v1')$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C6 another account cannot update', 'authenticated', 'bbbbbbbb-0000-4000-8000-000000000002',
  $s$UPDATE public.record_summaries SET model = 'x' WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C7 another account cannot delete', 'authenticated', 'bbbbbbbb-0000-4000-8000-000000000002',
  $s$DELETE FROM public.record_summaries WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C8 another account cannot truncate', 'authenticated', 'bbbbbbbb-0000-4000-8000-000000000002',
  $s$TRUNCATE public.record_summaries$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C9 another account cannot lock a row', 'authenticated', 'bbbbbbbb-0000-4000-8000-000000000002',
  $s$SELECT 1 FROM public.record_summaries FOR KEY SHARE$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C5 anon cannot insert', 'anon', NULL,
  $s$INSERT INTO public.record_summaries (pet_id, facts_hash, answer, facts, note_quotes, model, copy_version) VALUES ('aaaaaaaa-0000-4000-8000-0000000000a1', public.h(), '{"s":"new"}', '[]', '[]', 'm', 'v1')$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C6 anon cannot update', 'anon', NULL,
  $s$UPDATE public.record_summaries SET model = 'x' WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C7 anon cannot delete', 'anon', NULL,
  $s$DELETE FROM public.record_summaries WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C8 anon cannot truncate', 'anon', NULL,
  $s$TRUNCATE public.record_summaries$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C9 anon cannot lock a row', 'anon', NULL,
  $s$SELECT 1 FROM public.record_summaries FOR KEY SHARE$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C10 the service role cannot truncate', 'service_role', NULL,
  $s$TRUNCATE public.record_summaries$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C11 a client cannot call record_summaries_write_guard', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$SELECT public.record_summaries_write_guard()$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C11 a client cannot call clear_record_summary_on_withdrawal', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$SELECT public.clear_record_summary_on_withdrawal()$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C11 a client cannot call record_summaries_on_event_change', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$SELECT public.record_summaries_on_event_change()$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C12 another account''s no does not touch these rows', 'authenticated', 'bbbbbbbb-0000-4000-8000-000000000002',
  $s$INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source) VALUES ('bbbbbbbb-0000-4000-8000-000000000002', 'record_reading', false, 'v1', 'settings') ON CONFLICT (user_id, scope) DO UPDATE SET user_id = EXCLUDED.user_id, scope = EXCLUDED.scope, granted = EXCLUDED.granted, copy_version = EXCLUDED.copy_version, source = EXCLUDED.source$s$, $c$SELECT left_all()$c$, 'ok:A1,A2');
SELECT probe('C13 another account cannot answer for the owner', 'authenticated', 'bbbbbbbb-0000-4000-8000-000000000002',
  $s$INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'record_reading', false, 'v1', 'settings')$s$, $c$SELECT left_all()$c$, '42501');
SELECT probe('C14 another account cannot delete the quoted entry', 'authenticated', 'bbbbbbbb-0000-4000-8000-000000000002',
  $s$DELETE FROM public.events WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$, $c$SELECT left_all()$c$, 'ok:A1,A2,B1');
SELECT probe('C15 the owner cannot unquote by moving another account''s entry in', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$UPDATE public.events SET pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1' WHERE id = 'bbbbbbbb-1111-4000-8000-000000000001'$s$, $c$SELECT left_all()$c$, 'ok:A1,A2,B1');

-- ── S: the scope
SELECT probe('S1 a scope outside the set is refused', 'authenticated', 'aaaaaaaa-0000-4000-8000-000000000001',
  $s$INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'record_notes', true, 'v1', 'settings')$s$, $c$SELECT left_all()$c$, '23514');

-- ── C-31: no refusal names a value ─────────────────────────────────────────
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'the refusals are 137''s constants, never a table CHECK', 'catalog', '0', count(*)::text, string_agg(DISTINCT msg, ' | ')
  FROM probe_results
 WHERE got = '23514' AND label ~ '^W'
   AND msg NOT IN ('record_summaries: no_consent', 'record_summaries: source_gone',
                   'record_summaries: a quote is malformed', 'record_summaries: a value is malformed',
                   'record_summaries: a summary''s pet never changes');
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'each refusal is for its own reason', 'catalog', '0', count(*)::text, string_agg(label || ': ' || msg, ' | ')
  FROM probe_results
 WHERE (label ~ '^W(5|6|7|8|9|10|16) ' AND msg <> 'record_summaries: source_gone')
    OR (label ~ '^W(12|17|18|19) ' AND msg <> 'record_summaries: no_consent')
    OR (label ~ '^W4 ' AND msg <> 'record_summaries: a summary''s pet never changes')
    OR (label ~ '^W1(1|3|4|5)' AND msg NOT IN ('record_summaries: a value is malformed', 'record_summaries: a quote is malformed'));

SELECT n, CASE WHEN want = got THEN 'pass' ELSE 'FAIL' END AS verdict, who, label, want, got, msg
  FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE want <> got), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  RAISE NOTICE 'all % probe cases passed', total;
END $$;
