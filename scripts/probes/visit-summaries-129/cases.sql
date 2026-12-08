-- Probe cases for migration 129 (CUL-3023). Every case runs in its own
-- subtransaction and is rolled back, so cases never depend on each other; the
-- seed is the only shared state. A case runs one statement as a role, then
-- (as postgres) one check query, and records "ok:<check>" or the SQLSTATE.
-- Labels:
--   D  the Done-when attacks: each leaves no row
--   K  an edit that must KEEP the row (the triggers are not over-broad)
--   W  the server's write, refused unless every source is live and its own
--   C  what a client may and may not do
--   S  the permission scope and the flag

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

-- ── Seed ────────────────────────────────────────────────────────────────
-- Account A: pet a1 with visits V (notes + its own questions, files F1 read
-- and F2 not read), V2 (a booking BK holds its questions, file F3 read), V3
-- (no summary; file F4 linked) and VX (deleted). Pet a2, empty.
-- Account B: pet b1, visit VB with file FB and its own summary.
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001'), ('bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.pets (id, user_id) VALUES
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('aaaaaaaa-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000002');
INSERT INTO public.vet_visits (id, pet_id, notes, questions) VALUES
  ('aaaaaaaa-1111-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   'Call if she stops eating. Start metronidazole 250 mg twice daily. Lungs sound good.',
   '[{"id":"q1","text":"How long is the diet?","answer":"Eight weeks then recheck"}]'),
  ('aaaaaaaa-1111-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'Skin looked red.', NULL),
  ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'Recheck in two weeks.', NULL),
  ('aaaaaaaa-1111-4000-8000-0000000000de', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'Old visit.', NULL),
  ('bbbbbbbb-1111-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-0000000000b1', 'B notes here.', NULL);
UPDATE public.vet_visits SET deleted_at = now() WHERE id = 'aaaaaaaa-1111-4000-8000-0000000000de';
INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id, reason, questions) VALUES
  ('aaaaaaaa-2222-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   'aaaaaaaa-1111-4000-8000-000000000002', 'itch',
   '[{"id":"q2","text":"Is the rash allergic?","answer":"Probably food"}]');
INSERT INTO public.vet_documents (id, pet_id, vet_visit_id, document_group_id, title, storage_path) VALUES
  ('aaaaaaaa-3333-4000-8000-0000000000f1', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-1111-4000-8000-000000000001', gen_random_uuid(), 'Invoice', 'a1/f1'),
  ('aaaaaaaa-3333-4000-8000-0000000000f2', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-1111-4000-8000-000000000001', gen_random_uuid(), 'Labs', 'a1/f2'),
  ('aaaaaaaa-3333-4000-8000-0000000000f3', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-1111-4000-8000-000000000002', gen_random_uuid(), 'Discharge', 'a1/f3'),
  ('aaaaaaaa-3333-4000-8000-0000000000f4', 'aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-1111-4000-8000-000000000003', gen_random_uuid(), 'Plan', 'a1/f4'),
  ('bbbbbbbb-3333-4000-8000-0000000000fb', 'bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-1111-4000-8000-000000000001', gen_random_uuid(), 'B file', 'b1/fb');

-- The three summaries, written as the server writes them.
SET ROLE service_role;
INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, read_document_ids, model, copy_version) VALUES
  ('aaaaaaaa-1111-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   '[{"source":"notes","quote":"Call if she stops eating"},{"source":"question","quote":"Eight weeks"},{"source":"file","document_id":"aaaaaaaa-3333-4000-8000-0000000000f1"}]',
   '{}', '{aaaaaaaa-3333-4000-8000-0000000000f1}', 'm', 'v1'),
  ('aaaaaaaa-1111-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1',
   '[{"source":"question","quote":"Probably food"},{"source":"file","document_id":"aaaaaaaa-3333-4000-8000-0000000000f3"}]',
   '{}', '{aaaaaaaa-3333-4000-8000-0000000000f3}', 'm', 'v1'),
  ('bbbbbbbb-1111-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-0000000000b1',
   '[{"source":"notes","quote":"B notes"}]', '{}', '{bbbbbbbb-3333-4000-8000-0000000000fb}', 'm', 'v1');
RESET ROLE;

-- Short names for the checks.
CREATE FUNCTION left_on(v uuid) RETURNS text LANGUAGE sql AS
  $$ SELECT count(*)::text FROM public.vet_visit_summaries WHERE vet_visit_id = v $$;

DO $seed$ BEGIN
  IF (SELECT count(*) FROM public.vet_visit_summaries) <> 3 THEN RAISE EXCEPTION 'seed: 3 summaries expected'; END IF;
END $seed$;

-- ids
\set A   '''aaaaaaaa-0000-4000-8000-000000000001'''
\set B   '''bbbbbbbb-0000-4000-8000-000000000002'''

-- ── D: the Done-when attacks, each leaves no row ───────────────────────
SELECT probe('D1 delete the visit (tombstone, by its owner)', 'authenticated', :A,
  $s$UPDATE public.vet_visits SET deleted_at = now() WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('D2 delete a file it read (tombstone)', 'authenticated', :A,
  $s$UPDATE public.vet_documents SET deleted_at = now() WHERE id = 'aaaaaaaa-3333-4000-8000-0000000000f1'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('D3 unlink a file it read', 'authenticated', :A,
  $s$UPDATE public.vet_documents SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-3333-4000-8000-0000000000f1'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('D3b relink a file it read to another visit', 'authenticated', :A,
  $s$UPDATE public.vet_documents SET vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000003' WHERE id = 'aaaaaaaa-3333-4000-8000-0000000000f1'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('D4 edit a quoted line out of the notes', 'authenticated', :A,
  $s$UPDATE public.vet_visits SET notes = 'Start metronidazole 250 mg twice daily.' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('D4b notes cleared to NULL', 'authenticated', :A,
  $s$UPDATE public.vet_visits SET notes = NULL WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('D4c a quoted answer edited out of the visit''s questions', 'authenticated', :A,
  $s$UPDATE public.vet_visits SET questions = '[{"id":"q1","text":"How long is the diet?"}]' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('D4d a quoted answer edited out of the booking''s questions', 'authenticated', :A,
  $s$UPDATE public.vet_appointments SET questions = '[{"id":"q2","text":"Is the rash allergic?","answer":"Not sure"}]' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000002'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000002')$c$, 'ok:0');
SELECT probe('D4e the booking holding the quoted question is deleted', 'authenticated', :A,
  $s$UPDATE public.vet_appointments SET deleted_at = now() WHERE id = 'aaaaaaaa-2222-4000-8000-000000000002'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000002')$c$, 'ok:0');
SELECT probe('D4f the booking holding the quoted question is unlinked', 'authenticated', :A,
  $s$UPDATE public.vet_appointments SET vet_visit_id = NULL WHERE id = 'aaaaaaaa-2222-4000-8000-000000000002'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000002')$c$, 'ok:0');
SELECT probe('D4g the booking is hard deleted (service role)', 'service_role', NULL,
  $s$DELETE FROM public.vet_appointments WHERE id = 'aaaaaaaa-2222-4000-8000-000000000002'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000002')$c$, 'ok:0');
SELECT probe('D5 another pet''s visit: the server names A''s pet on B''s visit', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-0000000000b1', '[]', '{}', 'm', 'v1')$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000003')$c$, '23514');
SELECT probe('D5b another pet''s file read into A''s visit', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, read_document_ids, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1', '[]', '{}',
             '{bbbbbbbb-3333-4000-8000-0000000000fb}', 'm', 'v1')$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000003')$c$, '23514');
SELECT probe('D5c the visit moves to another pet', 'service_role', NULL,
  $s$UPDATE public.vet_visits SET pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a2' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('D5d a file it read moves to another pet', 'service_role', NULL,
  $s$UPDATE public.vet_documents SET pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a2' WHERE id = 'aaaaaaaa-3333-4000-8000-0000000000f1'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('D6 the visit is hard deleted (service role)', 'service_role', NULL,
  $s$DELETE FROM public.vet_visits WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('D7 a file it read is hard deleted (service role)', 'service_role', NULL,
  $s$DELETE FROM public.vet_documents WHERE id = 'aaaaaaaa-3333-4000-8000-0000000000f1'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('D8 the account is deleted', 'postgres', NULL,
  $s$DELETE FROM auth.users WHERE id = 'aaaaaaaa-0000-4000-8000-000000000001'$s$,
  $c$SELECT count(*)::text FROM public.vet_visit_summaries WHERE pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a1'$c$, 'ok:0');
SELECT probe('D9 the file renumbered', 'service_role', NULL,
  $s$UPDATE public.vet_documents SET id = gen_random_uuid() WHERE id = 'aaaaaaaa-3333-4000-8000-0000000000f1'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');

-- ── K: edits that keep the row ─────────────────────────────────────────
SELECT probe('K1 notes edited, every quote still there', 'authenticated', :A,
  $s$UPDATE public.vet_visits SET notes = notes || ' Weigh weekly.' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:1');
SELECT probe('K2 a file it did NOT read is deleted', 'authenticated', :A,
  $s$UPDATE public.vet_documents SET deleted_at = now() WHERE id = 'aaaaaaaa-3333-4000-8000-0000000000f2'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:1');
SELECT probe('K3 a file it read is retitled', 'authenticated', :A,
  $s$UPDATE public.vet_documents SET title = 'Invoice, Sep' WHERE id = 'aaaaaaaa-3333-4000-8000-0000000000f1'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:1');
SELECT probe('K4 the booking''s reason is edited', 'authenticated', :A,
  $s$UPDATE public.vet_appointments SET reason = 'itchy' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000002'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000002')$c$, 'ok:1');
SELECT probe('K5 a question added, the quoted answer kept', 'authenticated', :A,
  $s$UPDATE public.vet_visits SET questions = questions || '[{"id":"q3","text":"Treats?"}]'::jsonb WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:1');
SELECT probe('K6 another account''s visit tombstoned leaves A''s row', 'authenticated', :B,
  $s$UPDATE public.vet_visits SET deleted_at = now() WHERE id = 'bbbbbbbb-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001') || '/' || left_on('bbbbbbbb-1111-4000-8000-000000000001')$c$, 'ok:1/0');
SELECT probe('K7 B tries to tombstone A''s visit: RLS hides it, A''s row stays', 'authenticated', :B,
  $s$UPDATE public.vet_visits SET deleted_at = now() WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:1');

-- ── W: the server's write ───────────────────────────────────────────────
SELECT probe('W1 a good write on a live visit with its own file', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, read_document_ids, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"Recheck in two weeks"},{"source":"file","document_id":"aaaaaaaa-3333-4000-8000-0000000000f4"}]',
             '{}', '{aaaaaaaa-3333-4000-8000-0000000000f4}', 'm', 'v1')$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000003')$c$, 'ok:1');
SELECT probe('W2 a deleted visit', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-0000000000de', 'aaaaaaaa-0000-4000-8000-0000000000a1', '[]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W3 a file linked to a different visit of the same pet', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, read_document_ids, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1', '[]', '{}',
             '{aaaaaaaa-3333-4000-8000-0000000000f2}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W4 a deleted file', 'service_role', NULL,
  $s$UPDATE public.vet_documents SET deleted_at = now() WHERE id = 'aaaaaaaa-3333-4000-8000-0000000000f4';
     INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, read_document_ids, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1', '[]', '{}',
             '{aaaaaaaa-3333-4000-8000-0000000000f4}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W5 a missing file id', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, read_document_ids, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1', '[]', '{}',
             '{aaaaaaaa-3333-4000-8000-0000000000ff}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W6 a note quote not in the notes', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"Lungs sound good"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W7 a question quote found on no question', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"question","quote":"Probably food"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W8 a source outside the closed set', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"opinion","quote":"She is fine"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W9 a file line naming a file not read', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"file","document_id":"aaaaaaaa-3333-4000-8000-0000000000f4"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W10 a file line whose id is not a uuid refuses, never a cast error', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"file","document_id":"not-a-uuid"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W11 lines not an array', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1', '"x"', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W12 an empty quote', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"  "}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W13 the writer''s own quote arrays are ignored, rebuilt from lines', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version, note_quotes, question_quotes)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"two weeks"}]', '{}', 'm', 'v1', '{Recheck}', '{forged}')$s$,
  $c$SELECT note_quotes::text || question_quotes::text FROM public.vet_visit_summaries WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000003'$c$,
  'ok:{"two weeks"}{}');
SELECT probe('W14 a replace keeps the visit and pet', 'service_role', NULL,
  $s$UPDATE public.vet_visit_summaries SET pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a2' WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W14b a replace cannot move onto another visit of the same pet', 'service_role', NULL,
  $s$UPDATE public.vet_visit_summaries SET vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000003',
       lines = '[{"source":"notes","quote":"two weeks"}]', read_document_ids = '{}'
     WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT 'x'$c$, '23514');
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'W14 and W14b are refused by the key freeze itself', 'catalog', '2', count(*)::text, string_agg(msg, ' | ')
  FROM probe_results
 WHERE label ~ '^W14b? ' AND msg = 'vet_visit_summaries: a summary''s visit and pet never change';
-- A file of another pet linked to this pet's visit. 109's guard refuses that
-- row in production; the probe does not replay it, so 129 is tested alone.
SELECT probe('W18 a file of another pet, linked to this visit, is not read', 'postgres', NULL,
  $s$INSERT INTO public.vet_documents (id, pet_id, vet_visit_id, document_group_id, storage_path)
     VALUES ('aaaaaaaa-3333-4000-8000-0000000000f9', 'aaaaaaaa-0000-4000-8000-0000000000a2',
             'aaaaaaaa-1111-4000-8000-000000000003', gen_random_uuid(), 'a2/f9');
     SET LOCAL ROLE service_role;
     INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, read_document_ids, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1', '[]', '{}',
             '{aaaaaaaa-3333-4000-8000-0000000000f9}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W15 a replace re-checks its sources (notes since edited)', 'postgres', NULL,
  $s$ALTER TABLE public.vet_visits DISABLE TRIGGER trg_vet_visits_summary_removal;
     UPDATE public.vet_visits SET notes = 'Something else.' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001';
     ALTER TABLE public.vet_visits ENABLE TRIGGER trg_vet_visits_summary_removal;
     SET LOCAL ROLE service_role;
     UPDATE public.vet_visit_summaries SET model = 'm2' WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W16 a replace that passes keeps created_at and moves updated_at', 'service_role', NULL,
  $s$UPDATE public.vet_visit_summaries SET model = 'm2', created_at = '2000-01-01' WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT (created_at > '2001-01-01')::text FROM public.vet_visit_summaries WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000001'$c$,
  'ok:true');
-- V3's one file is unlinked first, so the only reference left is the summary's.
SELECT probe('W17 a visit id cannot move while it holds a summary', 'service_role', NULL,
  $s$UPDATE public.vet_documents SET vet_visit_id = NULL WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000003';
     INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"two weeks"}]', '{}', 'm', 'v1');
     UPDATE public.vet_visits SET id = gen_random_uuid() WHERE id = 'aaaaaaaa-1111-4000-8000-000000000003'$s$,
  $c$SELECT 'x'$c$, '23503');
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'W17 is refused by the summary''s own key', 'catalog', 'vet_visit_summaries_vet_visit_id_fkey',
       substring(msg from 'constraint "([a-z_]+)"'), msg
  FROM probe_results WHERE label LIKE 'W17 %';

-- rls-privacy-reviewer pass 1: words outside `quote`, and a booking of another pet.
SELECT probe('W19 a notes line''s label is tracked like its quote', 'postgres', NULL,
  $s$SET LOCAL ROLE service_role;
     UPDATE public.vet_visit_summaries
        SET lines = '[{"source":"notes","kind":"decided","quote":"Call if she stops eating","label":"metronidazole"}]', read_document_ids = '{}'
      WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000001';
     RESET ROLE;
     SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000001', true);
     SET LOCAL ROLE authenticated;
     UPDATE public.vet_visits SET notes = 'Call if she stops eating. Start the antibiotic.' WHERE id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('W20 a one-character quote is refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"."}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W21 a key outside the closed set is refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"two weeks","heading":"Recheck in two weeks"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W22 a kind that is prose is refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"two weeks","kind":"Recheck in two weeks"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W23 free text in the manifest is refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"two weeks"}]', '{"files":[{"title":"Recheck in two weeks"}]}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W24 a manifest of ids, hashes and tokens is accepted', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","kind":"decided","quote":"two weeks","start":10,"end":19,"unchecked":false}]',
             '{"notes":{"hash":"sha256:9f86d081884c7d65","status":"read"},"files":[{"id":"aaaaaaaa-3333-4000-8000-0000000000f4","pages":10,"status":"left_out"}]}', 'm', 'v1')$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000003')$c$, 'ok:1');
SELECT probe('W25 another pet''s booking linked to the visit cannot keep a quote alive', 'postgres', NULL,
  $s$INSERT INTO public.vet_appointments (id, pet_id, vet_visit_id, reason, questions) VALUES
       ('aaaaaaaa-2222-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-0000000000a2',
        'aaaaaaaa-1111-4000-8000-000000000002', 'x', '[{"id":"q9","text":"x","answer":"Probably food"}]');
     SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000001', true);
     SET LOCAL ROLE authenticated;
     UPDATE public.vet_appointments SET questions = '[{"id":"q2","text":"Is the rash allergic?"}]' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000002'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000002')$c$, 'ok:0');
SELECT probe('W26 the booking moved to another pet', 'service_role', NULL,
  $s$UPDATE public.vet_appointments SET pet_id = 'aaaaaaaa-0000-4000-8000-0000000000a2' WHERE id = 'aaaaaaaa-2222-4000-8000-000000000002'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000002')$c$, 'ok:0');

-- rls-privacy-reviewer pass 2: words in fields the triggers do not track.
SELECT probe('W27 document_id on a notes line is refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"two weeks","document_id":"Recheck in two weeks"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W28 a manifest key carrying words is refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"two weeks"}]', '{"files":[{"Recheck in two weeks":1}]}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W29 a kind of joined words is refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"two weeks","kind":"recheck_in_two_weeks"}]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W30 a manifest token of joined words is refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"notes","quote":"two weeks"}]', '{"notes":{"status":"Recheck_in_two_weeks"}}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W31 a question_id the visit does not hold is refused', 'service_role', NULL,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000a1',
             '[{"source":"question","quote":"Probably food","question_id":"Start-metronidazole-twice-daily"}]', '{}', 'm', 'v1')
     ON CONFLICT (vet_visit_id) DO UPDATE SET lines = EXCLUDED.lines, read_document_ids = '{}'$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('W32 a question_id the booking holds is accepted', 'service_role', NULL,
  $s$UPDATE public.vet_visit_summaries
        SET lines = '[{"source":"question","kind":"answer","quote":"Probably food","question_id":"q2"}]', read_document_ids = '{}'
      WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000002'$s$,
  $c$SELECT lines->0->>'question_id' FROM public.vet_visit_summaries WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000002'$c$, 'ok:q2');
-- q1 is a question V really holds, so only the notes-line rule can refuse this.
SELECT probe('W33 question_id on a notes line is refused', 'service_role', NULL,
  $s$UPDATE public.vet_visit_summaries
        SET lines = '[{"source":"notes","quote":"Call if she stops eating","question_id":"q1"}]', read_document_ids = '{}'
      WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT 'x'$c$, '23514');

-- ── C: clients ──────────────────────────────────────────────────────────
SELECT probe('C1 the owner cannot insert', 'authenticated', :A,
  $s$INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, model, copy_version)
     VALUES ('aaaaaaaa-1111-4000-8000-000000000003', 'aaaaaaaa-0000-4000-8000-0000000000a1', '[]', '{}', 'm', 'v1')$s$,
  $c$SELECT 'x'$c$, '42501');
SELECT probe('C2 the owner cannot update', 'authenticated', :A,
  $s$UPDATE public.vet_visit_summaries SET lines = '[]' WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT 'x'$c$, '42501');
SELECT probe('C3 the owner reads their two', 'authenticated', :A,
  $s$CREATE TEMP TABLE seen ON COMMIT DROP AS SELECT vet_visit_id FROM public.vet_visit_summaries$s$,
  $c$SELECT count(*)::text FROM seen$c$, 'ok:2');
SELECT probe('C4 another account reads only its own', 'authenticated', :B,
  $s$CREATE TEMP TABLE seen ON COMMIT DROP AS SELECT vet_visit_id FROM public.vet_visit_summaries$s$,
  $c$SELECT string_agg(vet_visit_id::text, ',') FROM seen$c$, 'ok:bbbbbbbb-1111-4000-8000-000000000001');
SELECT probe('C5 the owner deletes their own', 'authenticated', :A,
  $s$DELETE FROM public.vet_visit_summaries WHERE vet_visit_id = 'aaaaaaaa-1111-4000-8000-000000000001'$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:0');
SELECT probe('C6 another account cannot delete it', 'authenticated', :B,
  $s$DELETE FROM public.vet_visit_summaries$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001') || '/' || left_on('bbbbbbbb-1111-4000-8000-000000000001')$c$, 'ok:1/0');
SELECT probe('C7 anon reads nothing', 'anon', NULL,
  $s$SELECT 1 FROM public.vet_visit_summaries$s$, $c$SELECT 'x'$c$, '42501');
SELECT probe('C8 a client cannot truncate', 'authenticated', :A,
  $s$TRUNCATE public.vet_visit_summaries$s$, $c$SELECT 'x'$c$, '42501');
SELECT probe('C9 the service role cannot truncate', 'service_role', NULL,
  $s$TRUNCATE public.vet_visit_summaries$s$, $c$SELECT 'x'$c$, '42501');
SELECT probe('C10 a client cannot call the quote check', 'authenticated', :A,
  $s$SELECT public.visit_summary_quotes_found('aaaaaaaa-1111-4000-8000-000000000001', '{}', '{}')$s$, $c$SELECT 'x'$c$, '42501');
SELECT probe('C11 a client cannot call a removal function', 'authenticated', :A,
  $s$SELECT public.vet_visit_summaries_on_visit_change()$s$, $c$SELECT 'x'$c$, '42501');

-- ── S: the scope and the flag ───────────────────────────────────────────
SELECT probe('S1 the owner records a visit_summary answer', 'authenticated', :A,
  $s$INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source)
     VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'visit_summary', true, 'v1', 'backstop')$s$,
  $c$SELECT count(*)::text FROM public.ai_consent_events WHERE scope = 'visit_summary'$c$, 'ok:1');
SELECT probe('S2 a scope outside the set is refused', 'authenticated', :A,
  $s$INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source)
     VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'visit_notes', true, 'v1', 'backstop')$s$,
  $c$SELECT 'x'$c$, '23514');
SELECT probe('S3 a no to visit_summary deletes no summary', 'authenticated', :A,
  $s$INSERT INTO public.ai_consent (user_id, scope, granted, copy_version, source)
     VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'visit_summary', false, 'v1', 'settings')$s$,
  $c$SELECT left_on('aaaaaaaa-1111-4000-8000-000000000001')$c$, 'ok:1');
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'S4 the flag is seeded off', 'catalog', '{"enabled": false, "allowlist": []}', value::text, ''
  FROM public.app_config WHERE key = 'visit_summary';

-- ── C-31: no refusal from 129 names a value ─────────────────────────────
INSERT INTO probe_results (label, who, want, got, msg)
SELECT 'no 129 refusal carries a uuid', 'catalog', '0', count(*)::text, string_agg(msg, ' | ')
  FROM probe_results
 WHERE msg LIKE 'vet_visit_summaries:%'
   AND msg ~ '[0-9a-f]{8}-[0-9a-f]{4}-';
INSERT INTO probe_results (label, who, want, got, msg)
SELECT '129''s refusals are its three constants', 'catalog', '0', count(*)::text, string_agg(DISTINCT msg, ' | ')
  FROM probe_results
 WHERE got = '23514' AND label ~ '^(W|D5)'
   AND msg NOT IN ('vet_visit_summaries: source_gone', 'vet_visit_summaries: a line is malformed',
                   'vet_visit_summaries: a summary''s visit and pet never change');

SELECT n, CASE WHEN want = got THEN 'pass' ELSE 'FAIL' END AS verdict, who, label, want, got, msg
  FROM probe_results ORDER BY n;
DO $$ DECLARE bad int; total int; BEGIN
  SELECT count(*) FILTER (WHERE want <> got), count(*) INTO bad, total FROM probe_results;
  IF bad > 0 THEN RAISE EXCEPTION '% of % probe cases failed', bad, total; END IF;
  RAISE NOTICE 'all % probe cases passed', total;
END $$;
