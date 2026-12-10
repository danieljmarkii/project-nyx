-- ============================================================
-- Migration 131: a stored summary line may be of kind 'concern'
--   (CUL-3097, the migration half of CUL-3052; PM ruling A on CUL-3052,
--   2026-12-10; the brief is on CUL-3050)
-- See: 129 (vet_visit_summaries, its write guard and its removal triggers),
--      guards/visitSummaryRemoval.test.ts (CI's text guard over both).
-- ============================================================
--
-- WHY
-- ------------------------------------------------------------
-- A visit where the vet's notes hold nothing the summary can show still has
-- the owner's own reasons for going. The summary shows them as 'concern'
-- lines, quoted from the owner's notes. 129's write guard takes `kind` from a
-- closed list, so a concern line is refused at write today. This file adds
-- 'concern' to that list and changes nothing else.
--
-- THE LINE SHAPE (129's header, carried forward; only `kind` changes)
-- ------------------------------------------------------------
-- `lines` is an array of objects. Each carries `source`, one of:
--   'notes'     a span of vet_visits.notes; `quote` is its verbatim words.
--   'question'  a question or its noted answer; `quote` is its verbatim words.
--   'file'      a vet_documents row; `document_id` names it, and it must be in
--               read_document_ids. Its quote and label (if any) are of the
--               file's text, tracked by the file's id, never by text.
-- A line may carry ONLY these keys:
--   source       'notes' | 'question' | 'file'
--   kind         one of 'call', 'found', 'decided', 'question', 'answer',
--                'opinion', 'file', 'concern' (the line type; a closed list,
--                so it can never carry words). 'concern' is new here: the
--                owner's reason for the visit, a span of the notes.
--   quote        the verbatim span, 3 to 2,000 characters; required on notes
--                and question lines
--   label        a verbatim noun span, 3 to 200 characters; on a notes or
--                question line it is tracked exactly like the quote
--   start, end   numbers (a character span in the notes)
--   page         a number (a PDF page)
--   question_id  the id of a question the visit holds, matched exactly at write
--   document_id  a uuid in read_document_ids; on file lines only
--   unchecked    a boolean (read from a picture)
--
-- WHY A CONCERN LINE'S WORDS ARE ERASED LIKE ANY OTHER'S
-- ------------------------------------------------------------
-- note_quotes and question_quotes are rebuilt on every write from each line's
-- `source`, never its `kind`: every notes line's quote and label land in
-- note_quotes whatever its kind. 129's removal triggers read only those
-- arrays (a notes edit that drops a quoted word deletes the summary), so a
-- concern notes line is tracked exactly like a found one. Nothing about the
-- removal path depends on the kind list, and this file touches no removal
-- trigger.
--
-- WHAT THIS CHANGES
-- ------------------------------------------------------------
-- public.vet_visit_summaries_write_guard() is re-created with 129's body
-- verbatim except one word: 'concern' joins the kind IN list. CREATE OR
-- REPLACE keeps the function's owner, its ACL, its comment and the trigger
-- that calls it (trg_vet_visit_summaries_write_guard binds by oid, which
-- REPLACE keeps). The three REVOKEs are re-run to state the posture; they are
-- no-ops on a database that applied 129.
--
-- MIGRATION SAFETY PRE-FLIGHT
-- ------------------------------------------------------------
--   Destructive:      n. No table, column, policy, grant or trigger changes;
--                     the function is replaced in place. Every row valid
--                     under 129 is valid under 131 (the list only grows).
--   Backfill:         none. No stored row has a concern line until the
--                     summarize-visit change (CUL-3098) writes one.
--   Lock:             CREATE OR REPLACE FUNCTION takes no table lock; a
--                     summary write in flight finishes on the old body.
--   Rollback plan:    re-run 129's CREATE FUNCTION block for
--                     vet_visit_summaries_write_guard() as CREATE OR REPLACE
--                     (the same body without 'concern'). Safe only while no
--                     row holds a concern line: once one does, every later
--                     write of that row is refused as malformed, so first
--                     run  DELETE FROM public.vet_visit_summaries
--                          WHERE lines @> '[{"kind":"concern"}]';
--                     (a summary holds nothing but words drawn from its sources).
-- ============================================================

CREATE OR REPLACE FUNCTION public.vet_visit_summaries_write_guard()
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
                                                            'answer', 'opinion', 'file',
                                                            'concern')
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

