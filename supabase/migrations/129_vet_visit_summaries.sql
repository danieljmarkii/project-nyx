-- ============================================================
-- Migration 129: a visit keeps its summary, and loses it with its sources
--   (Visit summary PR-03, CUL-3023)
-- See: docs/nyx-visit-summary-requirements.md §7.1 (the permission), §7.2
--      step 8 (the write happens only while every source is live), §7.4
--      (storage and deletion), §8 (the cap), §9 (the flag); §4.3 (an edit
--      that removes quoted words deletes the summary);
--      112_report_summary_consent.sql (the scope swap and flag seed this
--      copies); 124_vet_visits_questions.sql (the trigger shape §7.4 names);
--      044 / 045 / 109 (vet_documents and its guards); 066 (vet_appointments).
-- ============================================================
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
--   §1  vet_visit_summaries: one row per visit, pet scoped. Hard delete only.
--   §2  The write guard: a summary is written only while its visit, every file
--       it read and every word it quotes are still there (§7.2 step 8).
--   §3  The removal triggers: the row is deleted when a source goes (§7.4).
--   §4  RLS and grants: the owner reads and deletes; only the server writes.
--   §5  The permission scope 'visit_summary' on ai_consent (§7.1).
--   §6  The flag 'visit_summary', seeded off (§9).
-- No change to any existing column, policy or row.
--
-- THE CAP (§8) NEEDS NO SCHEMA. ai_usage.function is unconstrained TEXT (031),
-- and every cap is a code default overridable through app_config.ai_caps
-- (112's precedent). The function key is 'visit_summary'; its number lands
-- with the gate in PR-04, and record_ai_usage (031) counts it as written.
--
-- THE LINE SHAPE THIS PINS (the PM's go, 2026-12-08, on CUL-3023's plan)
-- ------------------------------------------------------------
-- `lines` is an array of objects. Each carries `source`, one of:
--   'notes'     a span of vet_visits.notes; `quote` is its verbatim words.
--   'question'  a question or its noted answer; `quote` is its verbatim words.
--   'file'      a vet_documents row; `document_id` names it, and it must be in
--               read_document_ids. Its quote and label (if any) are of the
--               file's text, tracked by the file's id, never by text.
-- A line may carry ONLY these keys (rls-privacy-reviewer pass 1, residual 1:
-- a word stored under any other key was invisible to the triggers):
--   source       'notes' | 'question' | 'file'
--   kind         one of 'call', 'found', 'decided', 'question', 'answer',
--                'opinion', 'file' (the line type; a closed list, so it can
--                never carry words)
--   quote        the verbatim span, 3 to 2,000 characters; required on notes
--                and question lines
--   label        a verbatim noun span (I1: a group's label), 3 to 200
--                characters; on a notes or question line it is tracked exactly
--                like the quote
--   start, end   numbers (a character span in the notes)
--   page         a number (a PDF page)
--   question_id  the id of a question the visit holds (on the visit or a live
--                booking of its pet), matched exactly at write
--   document_id  a uuid in read_document_ids; on file lines only
--   unchecked    a boolean (read from a picture; §7.3)
-- Fixed lines (the gaps, I4's line, the empty visit line, the footer) are
-- drawn by code and never stored (I3). note_quotes and question_quotes are
-- DERIVED from every notes or question line's quote AND label by §2 on every
-- write, so a writer cannot store owner words the removal triggers do not
-- watch. The manifest holds no free text (rls-privacy-reviewer pass 2): at
-- every depth, every object key is one of a closed list (MANIFEST_KEYS in §2)
-- and every string is a uuid, a lowercase hex hash (optionally 'sha256:') or
-- one of a closed list of status tokens. A title or a note cannot ride there
-- in the clear. Words deliberately ENCODED as hex by a server writer are not
-- caught by any pattern; the server is trusted not to do that, and its
-- validator (PR-04) writes only hashes of bytes it read.
--
-- WHY QUESTIONS COUNT TOO (the PM's go, choice 1)
-- ------------------------------------------------------------
-- §7.4's trigger list names the notes. §4.3's rule is wider: "an edit that
-- removes words the summary quotes deletes the summary", and other people's
-- words the owner took out are never kept in a stored quote. A question's
-- noted answer is the vet's words. A visit's questions live on the visit
-- (124) or, for a visit with a booking, on the booking (066), so both tables
-- are watched. A booking unlinked from the visit takes its questions with it:
-- when that strands a quote, the summary is deleted, not marked out of date.
--
-- RACES (§7.2 step 8)
-- ------------------------------------------------------------
-- §2 locks the visit, each file read and each live booking FOR SHARE before it
-- checks them. A delete, unlink or notes edit committed first is seen, and the
-- write is refused. One that arrives while the write is in flight waits for
-- its commit; its own AFTER trigger then runs a fresh statement that sees the
-- new row and deletes it. Either way no row outlives its source.
-- A REPLACE (an UPDATE of an existing summary) racing a source change can
-- deadlock: the replace holds the summary row and waits on the source, and
-- the source's trigger waits on the summary row. Postgres aborts one side. If
-- it aborts the replace, the earlier summary stays and the source's trigger
-- then removes it. If it aborts the owner's edit, the edit fails and syncs
-- again later, and the retry removes the row. Neither outcome keeps a row
-- past its source. The function can avoid it entirely by deleting and
-- inserting in one transaction; that is PR-04's choice.
--
-- C-31 / C-38
-- ------------------------------------------------------------
-- Every RAISE here is a constant and names no value, of NEW or of any other
-- row. The removal triggers never raise. The write guard fires on every write
-- because every write is a fresh summary from the server; it never fires on
-- an owner's write to a source table, so it can brick nothing an owner holds.
-- The removal triggers fire only on the transitions that matter (their WHEN).
--
-- BLIND SPOTS, stated (C-38: an unstated one reads as coverage)
-- ------------------------------------------------------------
--   * A delete or edit made offline on one phone removes the row only when it
--     reaches the server (§7.4's residual).
--   * Quotes are matched as text, not by position. A quote removed in one
--     place but still present elsewhere in the notes keeps the summary; it is
--     then out of date (the server's hash check, PR-04), not deleted.
--   * A file line's quote is not tracked as text: the file row's removal or
--     unlink deletes the summary by id. Its BYTES are not frozen, though: 044's
--     Storage policy lets the owner upload new bytes under the same key
--     without touching the row (rls-privacy-reviewer pass 1, residual 3). The
--     manifest's hash of the bytes read is the only witness, so PR-04 must
--     treat a hash mismatch on a read file as source gone (delete the row),
--     never as merely out of date.
--   * A file line could quote text that is also in the notes; nothing here can
--     tell. PR-04's validator checks each quote against the source it names.
--   * vet_documents.document_group_id is not watched: a page ADDED to a group
--     makes the summary out of date (PR-04), it removes no words. A page that
--     was read and is deleted or unlinked is caught by its own id.
--   * The service role bypasses RLS and could write a summary for any pet's
--     visit; §2 still refuses a pet that is not the visit's, a dead visit and
--     a dead or foreign file. Ownership of the CALLER is the function's check
--     (§7.2 step 1), not this file's.
--   * TRUNCATE fires no row trigger. The table owner (postgres) holds it
--     everywhere, and service_role still holds it on vet_visits, vet_documents
--     and vet_appointments (127 revoked it from the client roles only), so a
--     TRUNCATE there would strand summaries. No code path truncates any of
--     them; it is the standing TRUNCATE class, not new here.
--   * Question quotes are read only from bookings of the visit's own pet
--     (rls-privacy-reviewer pass 1, residual 2), so another pet's booking
--     wrongly linked to the visit cannot keep a row alive. 066 / 109's
--     same-pet guard refuses that link anyway; this does not rely on it.
--
-- RLS (§7.4): SELECT and DELETE for the owner of the row's pet; no INSERT or
-- UPDATE policy, and the client grants are only SELECT and DELETE, so a client
-- write fails loudly (42501). The row goes with the pet and the account by FK
-- cascade, and with the visit's hard delete (account deletion only, since 126).
-- No data export exists yet (B-041); when one is built it lists this table.
-- No Edge Function reads it yet; PR-04's summarize-visit is to be its one
-- reader (guards/visitReaders.test.ts gains it in that PR, §7.4).
--
-- Migration Safety Pre-flight:
--   Destructive:  n  (one new table with its own functions and triggers, three
--                     AFTER triggers on existing tables that delete only from
--                     the new table, two CHECKs widened to admit one more
--                     value, one new app_config row. Nothing dropped, renamed
--                     or retyped.)
--   Rollback:     UPDATE app_config SET value = '{"enabled": false, "allowlist": []}'::jsonb
--                   WHERE key = 'visit_summary';   -- off first, always
--                 Then, to remove it (stored summaries are lost: they are
--                 re-creatable from their sources on the owner's tap):
--                   DROP TRIGGER trg_vet_visits_summary_removal ON public.vet_visits;
--                   DROP TRIGGER trg_vet_documents_summary_removal ON public.vet_documents;
--                   DROP TRIGGER trg_vet_documents_summary_removal_delete ON public.vet_documents;
--                   DROP TRIGGER trg_vet_appointments_summary_removal ON public.vet_appointments;
--                   DROP TRIGGER trg_vet_appointments_summary_removal_delete ON public.vet_appointments;
--                   DROP TABLE public.vet_visit_summaries;   -- its own trigger goes with it
--                   DROP FUNCTION public.vet_visit_summaries_on_visit_change();
--                   DROP FUNCTION public.vet_visit_summaries_on_document_change();
--                   DROP FUNCTION public.vet_visit_summaries_on_booking_change();
--                   DROP FUNCTION public.vet_visit_summaries_write_guard();
--                   DROP FUNCTION public.visit_summary_quotes_found(uuid, text[], text[]);
--                   DELETE FROM app_config WHERE key = 'visit_summary';
--                 The scope: narrowing both CHECKs back to 112's two values
--                 needs every 'visit_summary' answer gone first, which 100
--                 forbids (a no is a record). Before any answer exists:
--                   ALTER TABLE public.ai_consent DROP CONSTRAINT ai_consent_scope_check,
--                     ADD CONSTRAINT ai_consent_scope_check CHECK (scope IN ('ai_boundary', 'report_summary'));
--                   (and the same on ai_consent_events)
--                 After one exists, the flag stays off and the scope stays.
--   Backfill:     N/A. No summary exists. No account is given a
--                 'visit_summary' answer: absence is "never asked" and reads
--                 as no (100's rule; 5.1.2(i)).
--   Affected tables: ai_consent, ai_consent_events (CHECK only); vet_visits,
--                 vet_documents, vet_appointments (one AFTER trigger each,
--                 plus an AFTER DELETE on the last two; no column, policy or
--                 row changes); app_config (INSERT only). Check before applying:
--                   SELECT to_regclass('public.vet_visit_summaries');   -- expect NULL
--                   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--                     WHERE conname IN ('ai_consent_scope_check', 'ai_consent_events_scope_check');
--                   -- expect: 2 rows, each the ai_boundary / report_summary pair
--                   SELECT key FROM app_config WHERE key = 'visit_summary';   -- expect 0 rows
--   Lock:         CREATE TRIGGER takes SHARE ROW EXCLUSIVE on vet_visits,
--                 vet_documents and vet_appointments for the length of the
--                 transaction (small tables; seconds at most). The CHECK swaps
--                 take ACCESS EXCLUSIVE on the two consent tables and validate
--                 their rows, as 112 did.
--   After:        the VERIFY block at the foot, then get_advisors (security +
--                 performance).
-- ============================================================


-- ============================================================
-- §1. The table
-- ============================================================
-- PK vet_visit_id: one row per visit (§7.4). A replace is an UPDATE of that
-- row (or a delete and insert), never a second row.
-- ON DELETE CASCADE from the visit and the pet: account deletion and the
-- visit's hard delete take the row. The FK's default ON UPDATE NO ACTION also
-- refuses moving a visit's id while it has a summary (126's open blind spot,
-- closed for visits that hold one).
-- The bounds stop one server bug from storing megabytes; they sit far above
-- any real summary (§4.4: six files, ten pages each).
CREATE TABLE public.vet_visit_summaries (
  vet_visit_id      UUID PRIMARY KEY REFERENCES public.vet_visits(id) ON DELETE CASCADE,
  pet_id            UUID NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  lines             JSONB NOT NULL,
  manifest          JSONB NOT NULL,
  read_document_ids UUID[] NOT NULL DEFAULT '{}',
  note_quotes       TEXT[] NOT NULL DEFAULT '{}',
  question_quotes   TEXT[] NOT NULL DEFAULT '{}',
  model             TEXT NOT NULL,
  copy_version      TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT vet_visit_summaries_lines_is_array
    CHECK (jsonb_typeof(lines) = 'array'),
  CONSTRAINT vet_visit_summaries_lines_bounded
    CHECK (length(lines::text) <= 262144),
  CONSTRAINT vet_visit_summaries_manifest_is_object
    CHECK (jsonb_typeof(manifest) = 'object'),
  CONSTRAINT vet_visit_summaries_manifest_bounded
    CHECK (length(manifest::text) <= 65536),
  CONSTRAINT vet_visit_summaries_read_document_ids_bounded
    CHECK (cardinality(read_document_ids) <= 64 AND array_position(read_document_ids, NULL) IS NULL),
  CONSTRAINT vet_visit_summaries_model_named
    CHECK (length(btrim(model)) > 0 AND length(model) <= 64),
  CONSTRAINT vet_visit_summaries_copy_version_named
    CHECK (length(btrim(copy_version)) > 0 AND length(copy_version) <= 64)
);

CREATE INDEX idx_vet_visit_summaries_pet ON public.vet_visit_summaries (pet_id);
-- The file triggers find a summary by a document id in its array.
CREATE INDEX idx_vet_visit_summaries_read_documents
  ON public.vet_visit_summaries USING gin (read_document_ids);

COMMENT ON TABLE public.vet_visit_summaries IS
  'CUL-3023 / visit summary spec §7.4: the stored summary of one visit, pet scoped, one row per visit. Written only by the server (summarize-visit, PR-04); the owner reads and deletes. Hard delete only: removed when the visit is deleted, a file it read is deleted or unlinked, or words it quotes leave the notes or questions (§3 triggers), and with the pet or account by cascade. Never read by generate-signal, generate-report or a share link (I6).';
COMMENT ON COLUMN public.vet_visit_summaries.lines IS
  'The validated lines. Each object carries source (notes | question | file); notes and question lines carry a verbatim quote; a file line carries document_id, which must be in read_document_ids. Fixed lines are never stored (I3). Checked by vet_visit_summaries_write_guard.';
COMMENT ON COLUMN public.vet_visit_summaries.note_quotes IS
  'Derived from lines on every write (never the writer''s value): the quotes of notes lines. An edit of vet_visits.notes that loses one deletes the row.';
COMMENT ON COLUMN public.vet_visit_summaries.question_quotes IS
  'Derived from lines on every write: the quotes of question lines. An edit of the visit''s or its booking''s questions that loses one deletes the row.';
COMMENT ON COLUMN public.vet_visit_summaries.read_document_ids IS
  'The vet_documents rows read (§4.3). Deleting, unlinking or moving any of them deletes the row. A file the owner left out is in the manifest, not here.';
COMMENT ON COLUMN public.vet_visit_summaries.copy_version IS
  'The visit_summary permission copy the owner agreed to (§7.1).';


-- ============================================================
-- The quote check, shared by §2 and §3
-- ============================================================
-- True when every note quote is in the visit's notes and every question quote
-- is in one question's text or noted answer, on the visit (124) or on a live
-- booking linked to it (066). Each quote is matched against ONE field, so a
-- quote cannot be stitched across two questions. Only bookings of the visit's
-- own pet count. A missing visit is false.
-- STABLE, INVOKER, search_path empty, EXECUTE closed to clients: its callers
-- are §2 (the service role) and §3 (DEFINER, as the table owner).
CREATE FUNCTION public.visit_summary_quotes_found(
  p_visit           uuid,
  p_note_quotes     text[],
  p_question_quotes text[]
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH visit AS (
    SELECT v.notes, v.questions, v.pet_id
      FROM public.vet_visits v
     WHERE v.id = p_visit
  ),
  question_fields AS (
    SELECT f.body
      FROM (
        SELECT q.questions FROM visit q
        UNION ALL
        SELECT a.questions
          FROM public.vet_appointments a
         WHERE a.vet_visit_id = p_visit
           AND a.deleted_at IS NULL
           AND a.pet_id = (SELECT pet_id FROM visit)
      ) src
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(src.questions) = 'array' THEN src.questions ELSE '[]'::jsonb END
      ) e
      CROSS JOIN LATERAL (VALUES (e ->> 'text'), (e ->> 'answer')) f(body)
     WHERE f.body IS NOT NULL
  )
  SELECT EXISTS (SELECT 1 FROM visit)
     AND NOT EXISTS (
       SELECT 1
         FROM unnest(coalesce(p_note_quotes, '{}'::text[])) nq(quote)
        WHERE strpos(coalesce((SELECT notes FROM visit), ''), nq.quote) = 0
     )
     AND NOT EXISTS (
       SELECT 1
         FROM unnest(coalesce(p_question_quotes, '{}'::text[])) qq(quote)
        WHERE NOT EXISTS (
          SELECT 1 FROM question_fields qf WHERE strpos(qf.body, qq.quote) > 0
        )
     );
$$;

REVOKE ALL ON FUNCTION public.visit_summary_quotes_found(uuid, text[], text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.visit_summary_quotes_found(uuid, text[], text[]) FROM anon;
REVOKE ALL ON FUNCTION public.visit_summary_quotes_found(uuid, text[], text[]) FROM authenticated;
-- §2's guard runs as its caller, the service role. Granted by name, so the
-- write never depends on Supabase's default function privileges.
GRANT EXECUTE ON FUNCTION public.visit_summary_quotes_found(uuid, text[], text[]) TO service_role;

COMMENT ON FUNCTION public.visit_summary_quotes_found(uuid, text[], text[]) IS
  'CUL-3023: true when every note quote is in vet_visits.notes and every question quote is in one question''s text or answer, on the visit or a live booking linked to it. False for a missing visit. Used by the write guard and the removal triggers. Reads only; INVOKER; EXECUTE closed to clients.';


-- ============================================================
-- §2. The write guard (§7.2 step 8)
-- ============================================================
-- BEFORE INSERT OR UPDATE on the summary. In order:
--   (a) The key never moves: vet_visit_id and pet_id are fixed on UPDATE.
--   (b) The lines are well formed (the shape in the header), and note_quotes
--       and question_quotes are rebuilt from them; the writer's arrays are
--       ignored. A line carries only the header's keys, each of its type
--       (kind from a closed list, document_id on file lines only,
--       question_id on question lines only, naming a question the visit
--       holds);
--       a quote is 3 to 2,000 characters and a label 3 to 200 (short quotes,
--       §7.4; a one-character quote would match any later notes). Every
--       manifest string is an id, a hash or a token.
--   (c) The visit is locked FOR SHARE and must be live and of NEW.pet_id
--       ("another pet's visit" lands here).
--   (d) Every file read is locked FOR SHARE and must be live, linked to this
--       visit and of the same pet.
--   (e) The visit's live bookings are locked FOR SHARE, then every quote must
--       still be found (visit_summary_quotes_found).
--   (f) created_at is kept and updated_at stamped by the database clock.
-- Any failure raises one of two constants (C-31): 'source_gone' for (c) to
-- (e), the reason code §7.2 names, and a malformed-line message for (b).
-- INVOKER: the writer is the service role, which holds the reads and the
-- row locks; no client holds INSERT or UPDATE here (§4), so a client never
-- reaches this. search_path empty, EXECUTE closed.
CREATE FUNCTION public.vet_visit_summaries_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_pet      uuid;
  v_deleted  timestamptz;
  v_bad      boolean;
  v_live     integer;
  v_ids      uuid[];
BEGIN
  -- (a)
  IF TG_OP = 'UPDATE'
     AND (NEW.vet_visit_id IS DISTINCT FROM OLD.vet_visit_id
       OR NEW.pet_id       IS DISTINCT FROM OLD.pet_id) THEN
    RAISE EXCEPTION 'vet_visit_summaries: a summary''s visit and pet never change'
      USING ERRCODE = 'check_violation';
  END IF;

  -- (b) CHECKs run after BEFORE triggers, so the array shape is tested here
  -- first, or jsonb_array_elements would throw on a scalar.
  IF jsonb_typeof(NEW.lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'vet_visit_summaries: a line is malformed'
      USING ERRCODE = 'check_violation';
  END IF;

  -- One pass over the lines. A line is bad when it is not an object, carries
  -- a key outside the closed set (header), its source is outside the closed
  -- set, a key holds the wrong type, a quoted line has no usable quote, or a
  -- file line names no document read. Every test is a CASE or a type check
  -- first, so no value is ever cast or compared before its type is known.
  SELECT EXISTS (
    SELECT 1
      FROM jsonb_array_elements(NEW.lines) l
     WHERE jsonb_typeof(l) <> 'object'
        OR EXISTS (
             SELECT 1 FROM jsonb_object_keys(CASE WHEN jsonb_typeof(l) = 'object' THEN l ELSE '{}'::jsonb END) k
              WHERE k NOT IN ('source', 'kind', 'quote', 'label', 'start', 'end',
                              'page', 'question_id', 'document_id', 'unchecked'))
        OR coalesce(l ->> 'source', '') NOT IN ('notes', 'question', 'file')
        OR (l ? 'kind' AND NOT CASE WHEN jsonb_typeof(l -> 'kind') = 'string'
                                    THEN (l ->> 'kind') IN ('call', 'found', 'decided', 'question',
                                                            'answer', 'opinion', 'file')
                                    ELSE false END)
        OR (l ? 'document_id' AND l ->> 'source' IS DISTINCT FROM 'file')
        OR (l ? 'question_id' AND l ->> 'source' IS DISTINCT FROM 'question')
        OR (l ? 'quote' AND NOT CASE WHEN jsonb_typeof(l -> 'quote') = 'string'
                                     THEN length(btrim(l ->> 'quote')) >= 3 AND length(l ->> 'quote') <= 2000
                                     ELSE false END)
        OR (l ? 'label' AND NOT CASE WHEN jsonb_typeof(l -> 'label') = 'string'
                                     THEN length(btrim(l ->> 'label')) >= 3 AND length(l ->> 'label') <= 200
                                     ELSE false END)
        OR (l ? 'start' AND jsonb_typeof(l -> 'start') IS DISTINCT FROM 'number')
        OR (l ? 'end' AND jsonb_typeof(l -> 'end') IS DISTINCT FROM 'number')
        OR (l ? 'page' AND jsonb_typeof(l -> 'page') IS DISTINCT FROM 'number')
        OR (l ? 'unchecked' AND jsonb_typeof(l -> 'unchecked') IS DISTINCT FROM 'boolean')
        OR (l ? 'question_id' AND NOT CASE WHEN jsonb_typeof(l -> 'question_id') = 'string'
                                           THEN length(l ->> 'question_id') BETWEEN 1 AND 64 ELSE false END)
        OR (l ->> 'source' IN ('notes', 'question') AND NOT (l ? 'quote'))
        -- The cast sits behind a CASE: OR does not promise its order, and a
        -- bad string must refuse here, not throw a cast error that quotes it.
        OR (l ->> 'source' = 'file'
            AND NOT CASE
              WHEN jsonb_typeof(l -> 'document_id') = 'string'
               AND (l ->> 'document_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              THEN (l ->> 'document_id')::uuid = ANY (NEW.read_document_ids)
              ELSE false
            END)
  ) OR EXISTS (
    -- The manifest carries ids, hashes and closed tokens, never free text:
    -- every value at every depth (strict $.** reaches nested arrays and
    -- objects) and every object key at every depth.
    SELECT 1
      FROM jsonb_path_query(NEW.manifest, 'strict $.**') node
     WHERE (jsonb_typeof(node) = 'string'
            AND (node #>> '{}') !~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(sha256:)?[0-9a-f]{16,128})$'
            AND (node #>> '{}') NOT IN ('read', 'left_out', 'new', 'cut', 'refused', 'notes', 'questions', 'photo', 'pdf'))
        OR (jsonb_typeof(node) = 'object'
            AND EXISTS (SELECT 1 FROM jsonb_object_keys(node) k
                         WHERE k NOT IN ('notes', 'questions', 'appointment', 'files', 'id', 'hash',
                                         'status', 'kind', 'pages', 'pages_read', 'page_count',
                                         'bytes', 'version')))
  ) INTO v_bad;
  IF v_bad THEN
    RAISE EXCEPTION 'vet_visit_summaries: a line is malformed'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Every owner word a notes or question line stores: its quote and its label.
  NEW.note_quotes := ARRAY(
    SELECT w FROM jsonb_array_elements(NEW.lines) l,
           LATERAL (VALUES (l ->> 'quote'), (l ->> 'label')) f(w)
     WHERE l ->> 'source' = 'notes' AND w IS NOT NULL);
  NEW.question_quotes := ARRAY(
    SELECT w FROM jsonb_array_elements(NEW.lines) l,
           LATERAL (VALUES (l ->> 'quote'), (l ->> 'label')) f(w)
     WHERE l ->> 'source' = 'question' AND w IS NOT NULL);

  -- (c) The visit, locked so a tombstone, a pet move or a notes edit either
  -- landed already (and is seen here) or waits for this write to commit (and
  -- then deletes it, §3).
  SELECT v.pet_id, v.deleted_at INTO v_pet, v_deleted
    FROM public.vet_visits v
   WHERE v.id = NEW.vet_visit_id
     FOR SHARE;
  IF NOT FOUND OR v_deleted IS NOT NULL OR v_pet IS DISTINCT FROM NEW.pet_id THEN
    RAISE EXCEPTION 'vet_visit_summaries: source_gone'
      USING ERRCODE = 'check_violation';
  END IF;

  -- (d) Every file read: live, linked here, same pet. Locked in id order.
  -- A row changed by a writer this waited on is re-read at its new version,
  -- so a delete or unlink that commits first drops it from the count.
  v_ids := ARRAY(SELECT DISTINCT unnest(NEW.read_document_ids));
  SELECT count(*) INTO v_live
    FROM (
      SELECT d.id
        FROM public.vet_documents d
       WHERE d.id = ANY (v_ids)
         AND d.deleted_at IS NULL
         AND d.vet_visit_id = NEW.vet_visit_id
         AND d.pet_id = NEW.pet_id
       ORDER BY d.id
         FOR SHARE
    ) live;
  IF v_live <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'vet_visit_summaries: source_gone'
      USING ERRCODE = 'check_violation';
  END IF;

  -- (e) The bookings whose questions may be quoted, locked like the rest,
  -- then every quote checked against what is there now.
  PERFORM 1
     FROM public.vet_appointments a
    WHERE a.vet_visit_id = NEW.vet_visit_id
      AND a.deleted_at IS NULL
      AND a.pet_id = NEW.pet_id
    ORDER BY a.id
      FOR SHARE;
  IF NOT public.visit_summary_quotes_found(NEW.vet_visit_id, NEW.note_quotes, NEW.question_quotes) THEN
    RAISE EXCEPTION 'vet_visit_summaries: source_gone'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Every question_id names a question the visit holds now, on the visit or a
  -- live booking of its pet, so the field can carry an id and nothing else.
  IF EXISTS (
    SELECT 1
      FROM jsonb_array_elements(NEW.lines) l
     WHERE l ? 'question_id'
       AND NOT EXISTS (
         SELECT 1
           FROM (
             SELECT v.questions FROM public.vet_visits v WHERE v.id = NEW.vet_visit_id
             UNION ALL
             SELECT a.questions FROM public.vet_appointments a
              WHERE a.vet_visit_id = NEW.vet_visit_id
                AND a.deleted_at IS NULL
                AND a.pet_id = NEW.pet_id
           ) src
           CROSS JOIN LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(src.questions) = 'array' THEN src.questions ELSE '[]'::jsonb END) q
          WHERE q ->> 'id' = l ->> 'question_id')
  ) THEN
    RAISE EXCEPTION 'vet_visit_summaries: source_gone'
      USING ERRCODE = 'check_violation';
  END IF;

  -- (f)
  IF TG_OP = 'UPDATE' THEN
    NEW.created_at := OLD.created_at;
  ELSE
    NEW.created_at := now();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.vet_visit_summaries_write_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vet_visit_summaries_write_guard() FROM anon;
REVOKE ALL ON FUNCTION public.vet_visit_summaries_write_guard() FROM authenticated;

COMMENT ON FUNCTION public.vet_visit_summaries_write_guard() IS
  'CUL-3023 / §7.2 step 8: on every summary write, fixes the key, checks the line shape, rebuilds note_quotes and question_quotes from lines, locks the visit, each file read and each live booking FOR SHARE, and refuses (source_gone) unless the visit is live and of the row''s pet, every file read is live, linked to the visit and of that pet, and every quote is still found. Stamps created_at and updated_at. INVOKER (the service role writes); constant messages (C-31).';

CREATE TRIGGER trg_vet_visit_summaries_write_guard
  BEFORE INSERT OR UPDATE ON public.vet_visit_summaries
  FOR EACH ROW EXECUTE FUNCTION public.vet_visit_summaries_write_guard();


-- ============================================================
-- §3. The removal triggers (§7.4)
-- ============================================================
-- Visits and documents soft delete, and since 126 no client hard deletes a
-- visit, so removal rides the transitions. Each is AFTER, so it judges the
-- row as committed by the statement, and SECURITY DEFINER, so it deletes
-- whatever the caller's grants (an owner's sync push, the service role, a
-- cascade). Each deletes only from vet_visit_summaries, by key, raises
-- nothing, and reads no other account's row into anything (C-31).
-- search_path empty, EXECUTE closed; a trigger fires without its caller
-- holding EXECUTE.

-- §3a. vet_visits: tombstoned, moved to another pet, or a quoted word gone
-- from the notes or the visit's own questions.
CREATE FUNCTION public.vet_visit_summaries_on_visit_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL OR NEW.pet_id IS DISTINCT FROM OLD.pet_id THEN
    DELETE FROM public.vet_visit_summaries s
     WHERE s.vet_visit_id = NEW.id;
  ELSE
    DELETE FROM public.vet_visit_summaries s
     WHERE s.vet_visit_id = NEW.id
       AND NOT public.visit_summary_quotes_found(NEW.id, s.note_quotes, s.question_quotes);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.vet_visit_summaries_on_visit_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vet_visit_summaries_on_visit_change() FROM anon;
REVOKE ALL ON FUNCTION public.vet_visit_summaries_on_visit_change() FROM authenticated;

COMMENT ON FUNCTION public.vet_visit_summaries_on_visit_change() IS
  'CUL-3023 / §7.4: deletes the visit''s summary when the visit is tombstoned or moved to another pet, or when an edit of notes or questions leaves a stored quote unfound. AFTER UPDATE, fired only on those transitions. SECURITY DEFINER, search_path empty; raises nothing.';

CREATE TRIGGER trg_vet_visits_summary_removal
  AFTER UPDATE ON public.vet_visits
  FOR EACH ROW
  WHEN ((OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
     OR NEW.pet_id    IS DISTINCT FROM OLD.pet_id
     OR NEW.notes     IS DISTINCT FROM OLD.notes
     OR NEW.questions IS DISTINCT FROM OLD.questions)
  EXECUTE FUNCTION public.vet_visit_summaries_on_visit_change();

-- §3b. vet_documents: a file read is tombstoned, unlinked or relinked, moved
-- to another pet, renumbered, or hard deleted (service role or cascade).
CREATE FUNCTION public.vet_visit_summaries_on_document_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.vet_visit_summaries s
   WHERE s.read_document_ids @> ARRAY[OLD.id];
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.vet_visit_summaries_on_document_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vet_visit_summaries_on_document_change() FROM anon;
REVOKE ALL ON FUNCTION public.vet_visit_summaries_on_document_change() FROM authenticated;

COMMENT ON FUNCTION public.vet_visit_summaries_on_document_change() IS
  'CUL-3023 / §7.4: deletes every summary that read this file when the file is tombstoned, unlinked or relinked, moved to another pet or renumbered (AFTER UPDATE, WHEN-gated), or hard deleted (AFTER DELETE). Keyed on OLD.id. SECURITY DEFINER, search_path empty; raises nothing.';

CREATE TRIGGER trg_vet_documents_summary_removal
  AFTER UPDATE ON public.vet_documents
  FOR EACH ROW
  WHEN ((OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
     OR NEW.vet_visit_id IS DISTINCT FROM OLD.vet_visit_id
     OR NEW.pet_id       IS DISTINCT FROM OLD.pet_id
     OR NEW.id           IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.vet_visit_summaries_on_document_change();

CREATE TRIGGER trg_vet_documents_summary_removal_delete
  AFTER DELETE ON public.vet_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.vet_visit_summaries_on_document_change();

-- §3c. vet_appointments: a visit with a booking keeps its questions on the
-- booking (124). An edit of them, the booking's tombstone, its link or pet moving
-- re-checks the question quotes of the visit it left (and the one it joined,
-- which can only gain words). A hard delete (service role or cascade) the same.
CREATE FUNCTION public.vet_visit_summaries_on_booking_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.vet_visit_summaries s
   WHERE s.vet_visit_id = OLD.vet_visit_id
     AND cardinality(s.question_quotes) > 0
     AND NOT public.visit_summary_quotes_found(s.vet_visit_id, s.note_quotes, s.question_quotes);
  IF TG_OP = 'UPDATE' AND NEW.vet_visit_id IS DISTINCT FROM OLD.vet_visit_id THEN
    DELETE FROM public.vet_visit_summaries s
     WHERE s.vet_visit_id = NEW.vet_visit_id
       AND cardinality(s.question_quotes) > 0
       AND NOT public.visit_summary_quotes_found(s.vet_visit_id, s.note_quotes, s.question_quotes);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.vet_visit_summaries_on_booking_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vet_visit_summaries_on_booking_change() FROM anon;
REVOKE ALL ON FUNCTION public.vet_visit_summaries_on_booking_change() FROM authenticated;

COMMENT ON FUNCTION public.vet_visit_summaries_on_booking_change() IS
  'CUL-3023 / §4.3: when a booking''s questions change, it is tombstoned, its visit link moves, or it is hard deleted, deletes the summary of each visit it touched whose question quotes are no longer all found. SECURITY DEFINER, search_path empty; raises nothing.';

CREATE TRIGGER trg_vet_appointments_summary_removal
  AFTER UPDATE ON public.vet_appointments
  FOR EACH ROW
  WHEN (NEW.questions    IS DISTINCT FROM OLD.questions
     OR NEW.deleted_at   IS DISTINCT FROM OLD.deleted_at
     OR NEW.vet_visit_id IS DISTINCT FROM OLD.vet_visit_id
     OR NEW.pet_id       IS DISTINCT FROM OLD.pet_id)
  EXECUTE FUNCTION public.vet_visit_summaries_on_booking_change();

CREATE TRIGGER trg_vet_appointments_summary_removal_delete
  AFTER DELETE ON public.vet_appointments
  FOR EACH ROW
  EXECUTE FUNCTION public.vet_visit_summaries_on_booking_change();


-- ============================================================
-- §4. RLS and grants: the owner reads and deletes, the server writes
-- ============================================================
-- Per verb, default deny. The predicate is 044's: the row's pet is the
-- caller's, evaluated once per statement. No INSERT or UPDATE policy.
ALTER TABLE public.vet_visit_summaries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "vet_visit_summaries_owner_select" ON public.vet_visit_summaries
  FOR SELECT
  TO authenticated
  USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())));

CREATE POLICY "vet_visit_summaries_owner_delete" ON public.vet_visit_summaries
  FOR DELETE
  TO authenticated
  USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())));

-- Supabase's default privileges grant every table verb at CREATE. Take them
-- all back, then give the client exactly what its two policies use, so a
-- client INSERT or UPDATE fails loudly (42501) rather than matching no policy.
-- TRUNCATE ignores RLS and fires no row trigger (100 §5, 127): no client and
-- no server path holds it.
REVOKE ALL ON public.vet_visit_summaries FROM PUBLIC;
REVOKE ALL ON public.vet_visit_summaries FROM anon;
REVOKE ALL ON public.vet_visit_summaries FROM authenticated;
GRANT SELECT, DELETE ON public.vet_visit_summaries TO authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.vet_visit_summaries FROM service_role;


-- ============================================================
-- §5. The permission scope (§7.1)
-- ============================================================
-- The shipped AI permission (ai_boundary) is the gate and fails closed; a
-- second answer is asked once at first use, because the shipped words do not
-- cover visit notes or a clinic's paperwork. 112's shape: both tables, the
-- same set, one statement each. Every existing reader filters on its own
-- scope, so a 'visit_summary' row answers for nothing else. 118's withdrawal
-- trigger names its two scopes and does not fire on this one, which is right:
-- §7.4 keeps a stored summary readable and deletable after a no.
ALTER TABLE public.ai_consent
  DROP CONSTRAINT ai_consent_scope_check,
  ADD CONSTRAINT ai_consent_scope_check CHECK (scope IN ('ai_boundary', 'report_summary', 'visit_summary'));
ALTER TABLE public.ai_consent_events
  DROP CONSTRAINT ai_consent_events_scope_check,
  ADD CONSTRAINT ai_consent_events_scope_check CHECK (scope IN ('ai_boundary', 'report_summary', 'visit_summary'));

COMMENT ON COLUMN public.ai_consent.scope IS
  'CUL-552 D10: ''ai_boundary'' covers every Anthropic call. CUL-2304 (112): ''report_summary'' is the vet report''s AI summary, which needs BOTH scopes granted; a decline under either wins. CUL-3023 (129): ''visit_summary'' is the visit summary''s reading of notes, questions and a clinic''s paperwork, which needs ai_boundary and visit_summary granted. A new scope is an additive migration that updates guards/aiConsent.test.ts.';


-- ============================================================
-- §6. The flag (§9)
-- ============================================================
-- Seeded off for everyone. The PM's account joins by a later, recorded
-- app_config UPDATE, never this seed; ON CONFLICT DO NOTHING so a re-apply
-- never resets a live allowlist (the 111/112 discipline). The allowlist
-- widens only with §7.5's policy, consent copy and App Privacy changes.
INSERT INTO app_config (key, value) VALUES
  ('visit_summary', '{"enabled": false, "allowlist": []}'::jsonb)
ON CONFLICT (key) DO NOTHING;


-- ============================================================
-- VERIFY (run after apply)
-- ------------------------------------------------------------
-- 1. The table, empty, RLS on, two policies:
--    SELECT relrowsecurity FROM pg_class WHERE oid = 'public.vet_visit_summaries'::regclass;  -- t
--    SELECT count(*) FROM public.vet_visit_summaries;                                          -- 0
--    SELECT policyname, cmd FROM pg_policies WHERE tablename = 'vet_visit_summaries' ORDER BY 1;
--    -- vet_visit_summaries_owner_delete DELETE; vet_visit_summaries_owner_select SELECT
-- 2. Client grants are SELECT and DELETE only:
--    SELECT grantee, privilege_type FROM information_schema.role_table_grants
--     WHERE table_name = 'vet_visit_summaries' AND grantee IN ('anon', 'authenticated') ORDER BY 1, 2;
--    -- authenticated DELETE; authenticated SELECT
-- 3. Six triggers bound and enabled:
--    SELECT tgrelid::regclass, tgname, tgenabled FROM pg_trigger
--     WHERE tgname LIKE 'trg_%summar%' AND NOT tgisinternal ORDER BY 2;
--    -- trg_vet_appointments_summary_removal, _delete; trg_vet_documents_summary_removal,
--    -- _delete; trg_vet_visit_summaries_write_guard; trg_vet_visits_summary_removal; all 'O'
-- 4. Both scope CHECKs read the three values:
--    SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--     WHERE conname IN ('ai_consent_scope_check', 'ai_consent_events_scope_check');
-- 5. The flag is off:
--    SELECT value FROM app_config WHERE key = 'visit_summary';
--    -- {"enabled": false, "allowlist": []}
-- 6. No function here is callable by a client:
--    SELECT p.proname, has_function_privilege('authenticated', p.oid, 'EXECUTE')
--      FROM pg_proc p WHERE p.proname LIKE 'vet_visit_summaries_%' OR p.proname = 'visit_summary_quotes_found';
--    -- every row f
-- ============================================================
