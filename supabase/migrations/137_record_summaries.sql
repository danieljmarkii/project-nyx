-- ============================================================
-- Migration 137: where Record's written summary is kept, and the owner's yes
--   to it  (Record PR-14, CUL-3337)
-- See: docs/nyx-record-requirements.md §6.2 (storage), §6.4 (the permission),
--      §9 criterion 22; CUL-3337's plan comment (PM go 2026-12-28, option A);
--      129_vet_visit_summaries.sql (the table and guard shape);
--      112_report_summary_consent.sql (the scope swap);
--      118_vet_report_draft_lifetime.sql (the withdrawal clear, SKIP LOCKED);
--      136_record_flags.sql (record_ai, already seeded off).
-- ============================================================
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
--   §1  record_summaries: one row per pet. Hard delete only.
--   §2  The write guard: a row is written only under a standing yes, and only
--       while every note it quotes still says those words.
--   §3  The withdrawal clear: a "no" deletes the row.
--   §4  The quoted note clear: deleting an entry, or changing its note,
--       deletes a row that quotes it (option A; 129's ruling of 2026-12-08).
--   §5  RLS and grants: the owner reads; only the server writes.
--   §6  The permission scope 'record_reading' on ai_consent.
-- No change to any existing column, policy or row. Nothing reads or writes the
-- table until PR-15.
--
-- WHOSE YES
-- ------------------------------------------------------------
-- The pet's owner's (pets.user_id, which 115 makes immutable), to BOTH
-- 'ai_boundary' (every Anthropic call) and 'record_reading' (this use). A no,
-- or no row, under either is a no. The record_reading yes must also have been
-- given to the wording the row names (copy_version), so a row can never be
-- stored against a wording the owner did not answer.
--
-- RACES
-- ------------------------------------------------------------
-- The server checks consent before the model call and writes seconds later, so
-- §2 checks again at the write. It reads the two consent rows and the quoted
-- entries FOR SHARE SKIP LOCKED, so the write never waits on an owner:
--   * an owner's "no", or entry change, still in flight holds its row; the
--     write skips it, counts it missing, and is refused;
--   * a write that got there first holds the row FOR SHARE; the owner's change
--     waits for it, and §3 or §4 then runs a fresh statement that sees the new
--     row and deletes it.
-- A plain FOR SHARE could deadlock a rewrite against §3 / §4 (118 §1b measured
-- it). The cost: a write landing during any write of those rows by the owner
-- is refused, and the server writes one another time.
-- The pet's row is locked first, the same way. Without that, the foreign key
-- took it last, in the opposite order to a pet or account deletion, and the two
-- could deadlock with the deletion as the victim (rls-privacy-reviewer R1).
--
-- §3 AND §4 NEVER REFUSE THE OWNER'S WRITE
-- ------------------------------------------------------------
-- Each delete runs in its own subtransaction with a lock_timeout (2s on a "no",
-- 250ms on an entry, since a batch save fires it once per quoted entry). A
-- failure is a WARNING and the owner's write commits: losing a "no" is worse
-- than losing the clear. No client can cause one: clients hold no verb that
-- locks a row here, so only the server's own single-statement write can hold
-- it. The one exception: WHEN OTHERS does not catch a statement timeout, so a
-- row held for many seconds (an admin session) could still cancel a save of
-- dozens of quoted entries, which the app then retries (R2).
--
-- C-31 / C-38
-- ------------------------------------------------------------
-- Every message is a constant and names no value. The guard tests the columns'
-- shape itself, ahead of the table's CHECKs, because a failed CHECK puts the
-- whole row, summary and quotes included, in its DETAIL (R3). It fires on every
-- write because every write is a fresh summary from the server; it never fires
-- on an owner's write, so it can brick nothing an owner holds.
--
-- BLIND SPOTS, stated
-- ------------------------------------------------------------
--   * note_quotes is the server's word: nothing here can tell that `answer`
--     or `facts` quotes a note note_quotes does not list. PR-15's checker must
--     list every one (spec §6.1 rule 5 has it match each quote anyway).
--   * An entry changed or deleted offline removes the row when the phone syncs.
--   * An edit to anything else about an entry (its time, its type) makes the
--     row out of date, not gone; the facts hash finds it (PR-15).
--   * A no and then a new yes, both between the server's check and its write,
--     lets the write through: a yes stands when it lands.
--   * Archiving a pet (is_active = false) keeps the row: it keeps the record.
--   * service_role bypasses RLS and could write any consenting owner's pet's
--     row. That the CALLER owns the pet is the function's check (PR-15).
--   * TRUNCATE fires no row trigger; service_role still holds it on events and
--     pets (127 took it from clients only). No code path truncates either.
--   * The owner's data export (B-041, unbuilt) lists this table in its spec.
--
-- Migration Safety Pre-flight:
--   Destructive:  n  (one new table with its functions and triggers; one AFTER
--                     trigger on ai_consent and two on events that delete only
--                     from the new table; two CHECKs widened by one value.)
--   Rollback:     DROP TRIGGER trg_ai_consent_clear_record_summary ON public.ai_consent;
--                 DROP TRIGGER trg_events_record_summary_removal ON public.events;
--                 DROP TRIGGER trg_events_record_summary_removal_delete ON public.events;
--                 DROP TABLE public.record_summaries;   -- its own trigger goes with it
--                 DROP FUNCTION public.clear_record_summary_on_withdrawal();
--                 DROP FUNCTION public.record_summaries_on_event_change();
--                 DROP FUNCTION public.record_summaries_write_guard();
--                 The scope stays once anyone has answered: narrowing the
--                 CHECKs needs those answers deleted, which 100 forbids. Before
--                 any answer exists, restore 129 §5's two CHECKs.
--   Backfill:     N/A. No summary exists, and no account is given an answer:
--                 absence is "never asked" and reads as no (100; 5.1.2(i)).
--   Affected tables: ai_consent, ai_consent_events, events (above); no row
--                 changes. Check before applying:
--                   SELECT to_regclass('public.record_summaries');   -- NULL
--                   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--                     WHERE conname IN ('ai_consent_scope_check', 'ai_consent_events_scope_check');
--                   -- 2 rows, each ai_boundary / report_summary / visit_summary
--   Lock:         SHARE ROW EXCLUSIVE on events (two CREATE TRIGGERs) and
--                 ACCESS EXCLUSIVE on the two consent tables, for the length of
--                 the transaction; seconds at most.
--   After:        the VERIFY block at the foot, then get_advisors.
-- ============================================================


-- ============================================================
-- §1. The table
-- ============================================================
-- PK pet_id is the grain: a rewrite replaces the row, never adds one.
-- `answer` and `facts` are shaped by PR-15's checker; here they are only
-- bounded, so one server bug cannot store megabytes.
CREATE TABLE public.record_summaries (
  pet_id           UUID PRIMARY KEY REFERENCES public.pets(id) ON DELETE CASCADE,
  facts_hash       TEXT NOT NULL,
  answer           JSONB NOT NULL,
  facts            JSONB NOT NULL,
  note_quotes      JSONB NOT NULL DEFAULT '[]'::jsonb,
  quoted_event_ids UUID[] NOT NULL DEFAULT '{}',
  model            TEXT NOT NULL,
  copy_version     TEXT NOT NULL,
  written_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT record_summaries_facts_hash_is_sha256
    CHECK (facts_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT record_summaries_answer_is_object
    CHECK (jsonb_typeof(answer) = 'object' AND length(answer::text) <= 65536),
  CONSTRAINT record_summaries_facts_is_array
    CHECK (jsonb_typeof(facts) = 'array' AND length(facts::text) <= 262144),
  CONSTRAINT record_summaries_model_named
    CHECK (length(btrim(model)) > 0 AND length(model) <= 64),
  CONSTRAINT record_summaries_copy_version_named
    CHECK (length(btrim(copy_version)) > 0 AND length(copy_version) <= 64)
);

COMMENT ON TABLE public.record_summaries IS
  'CUL-3337 / Record spec §6.2: the stored AI summary of one pet''s record, one row per pet. Written only by the server (summarize-record, PR-15) under the owner''s yes to ai_boundary and record_reading; the owner reads. Hard delete only: gone with the pet or account (cascade), on a no to either scope (§3), and when an entry it quotes is deleted or its note changes (§4).';
COMMENT ON COLUMN public.record_summaries.facts IS
  'The facts the answer cites, as the app computed them.';
COMMENT ON COLUMN public.record_summaries.note_quotes IS
  'Every note the answer or its facts quote: [{"event_id", "quote"}], verbatim. The write is refused unless each quote is in that entry''s note now. The writer must list all of them; the database cannot check that it did.';
COMMENT ON COLUMN public.record_summaries.quoted_event_ids IS
  'Derived from note_quotes on every write (never the writer''s value). Deleting one of these entries, or changing its note, deletes the row.';
COMMENT ON COLUMN public.record_summaries.copy_version IS
  'The record_reading wording the owner agreed to; must equal their current yes.';


-- ============================================================
-- §2. The write guard
-- ============================================================
-- BEFORE INSERT OR UPDATE. INVOKER: the writer is the service role, which holds
-- the reads and row locks; no client holds INSERT or UPDATE (§5).
CREATE FUNCTION public.record_summaries_write_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_yes  integer;
  v_live integer;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.pet_id IS DISTINCT FROM OLD.pet_id THEN
    RAISE EXCEPTION 'record_summaries: a summary''s pet never changes'
      USING ERRCODE = 'check_violation';
  END IF;

  -- (a) The shape, tested before anything reads into it. IS NOT TRUE, so a NULL
  -- is refused here too. Every cast below sits behind a type test, so no
  -- refusal quotes a value.
  IF (NEW.facts_hash ~ '^[0-9a-f]{64}$'
      AND jsonb_typeof(NEW.answer) = 'object' AND length(NEW.answer::text) <= 65536
      AND jsonb_typeof(NEW.facts) = 'array' AND length(NEW.facts::text) <= 262144
      AND length(btrim(NEW.model)) > 0 AND length(NEW.model) <= 64
      AND length(btrim(NEW.copy_version)) > 0 AND length(NEW.copy_version) <= 64
      AND jsonb_typeof(NEW.note_quotes) = 'array') IS NOT TRUE THEN
    RAISE EXCEPTION 'record_summaries: a value is malformed'
      USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_array_length(NEW.note_quotes) > 64 OR EXISTS (
    SELECT 1
      FROM jsonb_array_elements(NEW.note_quotes) q
     WHERE CASE
             WHEN jsonb_typeof(q) <> 'object' THEN true
             WHEN q - 'event_id' - 'quote' <> '{}'::jsonb THEN true
             WHEN jsonb_typeof(q -> 'event_id') IS DISTINCT FROM 'string'
               OR jsonb_typeof(q -> 'quote') IS DISTINCT FROM 'string' THEN true
             WHEN (q ->> 'event_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN true
             ELSE length(btrim(q ->> 'quote')) = 0 OR length(q ->> 'quote') > 2000
           END
  ) THEN
    RAISE EXCEPTION 'record_summaries: a quote is malformed'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.quoted_event_ids := ARRAY(
    SELECT DISTINCT (q ->> 'event_id')::uuid FROM jsonb_array_elements(NEW.note_quotes) q);

  -- The pet first (header, RACES). KEY SHARE is the foreign key's own lock, so
  -- an ordinary edit of the pet never collides; a pet being deleted is skipped.
  PERFORM 1 FROM public.pets p WHERE p.id = NEW.pet_id FOR KEY SHARE SKIP LOCKED;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'record_summaries: source_gone'
      USING ERRCODE = 'check_violation';
  END IF;

  -- (b) The owner's two yeses, now. SKIP LOCKED: a row being written is not a
  -- yes (header, RACES).
  SELECT count(*) INTO v_yes
    FROM (SELECT 1
            FROM public.ai_consent c
           WHERE c.user_id = (SELECT p.user_id FROM public.pets p WHERE p.id = NEW.pet_id)
             AND c.granted
             AND (c.scope = 'ai_boundary'
               OR (c.scope = 'record_reading' AND c.copy_version = NEW.copy_version))
             FOR SHARE SKIP LOCKED) yes;
  IF v_yes <> 2 THEN
    RAISE EXCEPTION 'record_summaries: no_consent'
      USING ERRCODE = 'check_violation';
  END IF;

  -- (c) Every quoted entry: live, this pet's, and still saying each quote.
  SELECT count(*) INTO v_live
    FROM (SELECT 1
            FROM public.events e
           WHERE e.id = ANY (NEW.quoted_event_ids)
             AND e.pet_id = NEW.pet_id
             AND e.deleted_at IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM jsonb_array_elements(NEW.note_quotes) q
                WHERE (q ->> 'event_id')::uuid = e.id
                  AND strpos(coalesce(e.notes, ''), q ->> 'quote') = 0)
             FOR SHARE SKIP LOCKED) live;
  IF v_live <> cardinality(NEW.quoted_event_ids) THEN
    RAISE EXCEPTION 'record_summaries: source_gone'
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.written_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_summaries_write_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_summaries_write_guard() FROM anon;
REVOKE ALL ON FUNCTION public.record_summaries_write_guard() FROM authenticated;

COMMENT ON FUNCTION public.record_summaries_write_guard() IS
  'CUL-3337: on every summary write, fixes the pet, checks note_quotes and derives quoted_event_ids, and refuses unless the pet''s owner holds a yes to ai_boundary and to record_reading under the row''s copy_version (no_consent), and the pet and every quoted entry are live, the entries of this pet and still saying the quote (source_gone). FOR SHARE SKIP LOCKED: never waits on an owner''s write. Stamps written_at. INVOKER; constant messages (C-31).';

CREATE TRIGGER trg_record_summaries_write_guard
  BEFORE INSERT OR UPDATE ON public.record_summaries
  FOR EACH ROW EXECUTE FUNCTION public.record_summaries_write_guard();


-- ============================================================
-- §3. The withdrawal clear
-- ============================================================
-- The app writes ai_consent directly, so the database is the one place that
-- sees every "no". DEFINER: the owner holds no DELETE here. It deletes only
-- the rows of the account whose answer this is.
CREATE FUNCTION public.clear_record_summary_on_withdrawal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '2s'
AS $$
BEGIN
  BEGIN
    DELETE FROM public.record_summaries s
     USING public.pets p
     WHERE p.id = s.pet_id
       AND p.user_id = NEW.user_id;
  EXCEPTION WHEN OTHERS THEN
    -- Never refuse the "no" (header). The SQLSTATE only, never a value (C-31).
    RAISE WARNING 'ai_consent: the record summary clear failed (%)', SQLSTATE;
  END;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_record_summary_on_withdrawal() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clear_record_summary_on_withdrawal() FROM anon;
REVOKE ALL ON FUNCTION public.clear_record_summary_on_withdrawal() FROM authenticated;

COMMENT ON FUNCTION public.clear_record_summary_on_withdrawal() IS
  'CUL-3337: on a "no" to ai_boundary or record_reading, deletes the stored record summary of every pet that owner has. A failed clear is a WARNING, never a refused withdrawal. SECURITY DEFINER, search_path empty, message names no value (C-31).';

CREATE TRIGGER trg_ai_consent_clear_record_summary
  AFTER INSERT OR UPDATE ON public.ai_consent
  FOR EACH ROW
  WHEN (NEW.granted = false AND NEW.scope IN ('ai_boundary', 'record_reading'))
  EXECUTE FUNCTION public.clear_record_summary_on_withdrawal();


-- ============================================================
-- §4. The quoted note clear (option A)
-- ============================================================
-- An entry leaves by tombstone (the app) or by DELETE, which events' own
-- owner policy still admits, so both are watched. WHEN keeps the everyday
-- insert and time edit off this path. Keyed on OLD: the row was written while
-- the entry was OLD.pet_id's.
CREATE FUNCTION public.record_summaries_on_event_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '250ms'
AS $$
BEGIN
  BEGIN
    DELETE FROM public.record_summaries s
     WHERE s.pet_id = OLD.pet_id
       AND OLD.id = ANY (s.quoted_event_ids);
  EXCEPTION WHEN OTHERS THEN
    -- Never refuse the owner's save (header). The SQLSTATE only (C-31).
    RAISE WARNING 'events: the record summary clear failed (%)', SQLSTATE;
  END;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.record_summaries_on_event_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_summaries_on_event_change() FROM anon;
REVOKE ALL ON FUNCTION public.record_summaries_on_event_change() FROM authenticated;

COMMENT ON FUNCTION public.record_summaries_on_event_change() IS
  'CUL-3337: deletes the pet''s stored record summary when an entry it quotes is tombstoned, hard deleted, moved to another pet, renumbered, or has its note changed. A failure is a WARNING, never a refused save. SECURITY DEFINER, search_path empty, message names no value (C-31).';

CREATE TRIGGER trg_events_record_summary_removal
  AFTER UPDATE ON public.events
  FOR EACH ROW
  WHEN ((OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
     OR NEW.notes  IS DISTINCT FROM OLD.notes
     OR NEW.pet_id IS DISTINCT FROM OLD.pet_id
     OR NEW.id     IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.record_summaries_on_event_change();

CREATE TRIGGER trg_events_record_summary_removal_delete
  AFTER DELETE ON public.events
  FOR EACH ROW
  EXECUTE FUNCTION public.record_summaries_on_event_change();


-- ============================================================
-- §5. RLS and grants: the owner reads, the server writes
-- ============================================================
ALTER TABLE public.record_summaries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "record_summaries_owner_select" ON public.record_summaries
  FOR SELECT
  TO authenticated
  USING (pet_id IN (SELECT id FROM public.pets WHERE user_id = (select auth.uid())));

-- Supabase's default privileges grant every verb at CREATE. Take them all back,
-- so a client write fails loudly (42501). TRUNCATE ignores RLS and fires no row
-- trigger: no client and no server path holds it.
REVOKE ALL ON public.record_summaries FROM PUBLIC;
REVOKE ALL ON public.record_summaries FROM anon;
REVOKE ALL ON public.record_summaries FROM authenticated;
GRANT SELECT ON public.record_summaries TO authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.record_summaries FROM service_role;


-- ============================================================
-- §6. The permission scope
-- ============================================================
-- 112's shape: both tables, the same set, one statement each. Every existing
-- reader filters on its own scope, so this one answers for nothing else.
ALTER TABLE public.ai_consent
  DROP CONSTRAINT ai_consent_scope_check,
  ADD CONSTRAINT ai_consent_scope_check CHECK (scope IN ('ai_boundary', 'report_summary', 'visit_summary', 'record_reading'));
ALTER TABLE public.ai_consent_events
  DROP CONSTRAINT ai_consent_events_scope_check,
  ADD CONSTRAINT ai_consent_events_scope_check CHECK (scope IN ('ai_boundary', 'report_summary', 'visit_summary', 'record_reading'));

COMMENT ON COLUMN public.ai_consent.scope IS
  'CUL-552 D10: ''ai_boundary'' covers every Anthropic call. CUL-2304 (112): ''report_summary'' is the vet report''s AI summary. CUL-3023 (129): ''visit_summary'' is the visit summary''s reading. CUL-3337 (137): ''record_reading'' is the reading of the pet''s record, notes included, for Record''s summary. Each of the three needs ai_boundary granted too; a decline under either wins. A new scope is an additive migration that updates guards/aiConsent.test.ts.';


-- ============================================================
-- VERIFY (run after apply; read-only)
-- ------------------------------------------------------------
-- 1. SELECT relrowsecurity FROM pg_class WHERE oid = 'public.record_summaries'::regclass;  -- t
--    SELECT policyname, cmd FROM pg_policies WHERE tablename = 'record_summaries';
--    -- record_summaries_owner_select SELECT, and nothing else
-- 2. SELECT grantee, privilege_type FROM information_schema.role_table_grants
--     WHERE table_name = 'record_summaries' AND grantee IN ('anon', 'authenticated');
--    -- authenticated SELECT, and nothing else
-- 3. SELECT tgrelid::regclass, tgname, tgenabled FROM pg_trigger
--     WHERE tgname LIKE '%record_summar%' AND NOT tgisinternal ORDER BY 2;
--    -- 4 rows, all 'O': trg_ai_consent_clear_record_summary, trg_events_record_summary_removal,
--    -- _delete, trg_record_summaries_write_guard
-- 4. SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--     WHERE conname IN ('ai_consent_scope_check', 'ai_consent_events_scope_check');
--    -- both name the four scopes
-- 5. SELECT proname, has_function_privilege('authenticated', oid, 'EXECUTE') FROM pg_proc
--     WHERE proname IN ('record_summaries_write_guard', 'record_summaries_on_event_change',
--                       'clear_record_summary_on_withdrawal');   -- 3 rows, all f
-- ============================================================
