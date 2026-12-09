-- ============================================================
-- Migration 130: a course or trial remembers that it came from a visit
--   summary (CUL-3035, Visit summary PR-14; spec
--   docs/nyx-visit-summary-requirements.md §6)
-- See: 066 (the vet_visit_id links and their same-pet guard), 109 (that
--      guard's caller arm), 128 (a link to a deleted visit is released),
--      lib/visitDelete.ts (the visit delete's release), lib/visitClaim.ts
--      (every visit link goes through the claim check, CUL-3053).
-- ============================================================
--
-- WHY
-- ------------------------------------------------------------
-- Phase 3 of the visit summary lets the owner confirm a proposal into a real
-- record: a course made from the summary's "medicine started" line, or an
-- existing course or trial added to the visit. Spec §6: "A confirmed row
-- carries an origin marker and a pointer to the visit. It holds no quote."
-- The pointer already exists (vet_visit_id, 066). This file adds the marker.
--
-- The engine reads it (PM ruling S4 split, 2026-12-08, CUL-3054): a course
-- saved from a visit with no dose logged is excluded from correlation
-- suppression and the tier cap, and kept for zero withholding and masking.
-- That read is a later row; until a writer ships, no row carries a value.
--
-- WHAT THIS ADDS
-- ------------------------------------------------------------
-- On medications and on diet_trials:
--   * visit_origin text, nullable, no default. NULL is every row today and
--     every row not confirmed from a summary.
--       'summary_made'   the row was created from a summary's proposal
--       'summary_added'  an existing row was added to the visit from one
--     Explicit values, not a boolean (round 7 critique, CUL-3034): the two
--     claim different things, and a third kind must not reuse either.
--   * CHECK visit_origin IN (the two values).
--   * CHECK visit_origin IS NULL OR vet_visit_id IS NOT NULL: an origin never
--     outlives its link.
--   * One trigger function, public.visit_origin_follows_link(), bound BEFORE
--     INSERT OR UPDATE on both tables.
-- No quote, note or other text column. No policy, grant or index change: the
-- column is read and written under each table's existing owner policies.
--
-- THE TRIGGER: THE ORIGIN FOLLOWS THE LINK
-- ------------------------------------------------------------
-- Round 7's rule: every take off, move and Undo clears the origin in the same
-- statement as the link. PR-15's writers do that. But several writers move
-- the link without knowing this column exists, and on each the CHECK alone
-- would refuse the write with a 23514, which the client treats as terminal and
-- quarantines (lib/sync.ts): a bricked row (C-38). They are:
--   1. the visit delete's release (lib/visitDelete.ts sets vet_visit_id NULL);
--   2. 128's release (a link to a deleted visit lands as the stored link, or
--      as NULL on a new row or a row moved to another pet);
--   3. the FK's ON DELETE SET NULL (its UPDATE fires row triggers);
--   4. an app build older than PR-15, whose upsert never sends visit_origin,
--      so the stored value rides along under whatever link it sends.
-- So the trigger, which runs after every other BEFORE trigger on the table,
-- makes the origin follow the link:
--   * the link ends NULL                        -> the origin is NULL;
--   * UPDATE, the link changed, and the same write did not change the origin
--                                               -> the origin is NULL;
--   * UPDATE, the link did not change, and the write sent no origin
--                                               -> the stored origin stays.
-- An origin leaves only with its link. The third rule is the reviewer's F1
-- (2026-12-09): a stale phone's whole row, or 128 restoring the stored link
-- under a stale one, would otherwise drop the origin while the course stays
-- on the visit, and under the S4 split a lost origin is the quiet direction.
-- A write that changes both (PR-15 adding a course to a visit with its
-- origin, or Undo clearing both) keeps what it sent. The CHECK is then
-- unreachable through these paths and stays as the floor for any path that
-- skips triggers.
--
-- Otherwise last write wins, as on every synced column: a stale phone that
-- sends the whole old row (link and origin as they were) restores both. That
-- is the shipped behaviour of vet_visit_id itself, unchanged here.
--
-- ORDER. Row triggers of one timing fire in name order (byte order). Today's
-- BEFORE triggers on these tables (production, read 2026-12-09):
--   diet_trials: trg_diet_trials_initial_ratchet, trg_diet_trials_updated_at,
--                trg_diet_trials_visit_same_pet,
--                trg_diet_trials_visit_tombstone_guard
--   medications: trg_medications_updated_at, trg_medications_visit_same_pet,
--                trg_medications_visit_tombstone_guard
-- The new names put `zz_` after the table name, so each sorts last and sees
-- the link 128 left. A LATER TRIGGER THAT REWRITES vet_visit_id MUST SORT
-- BEFORE trg_<table>_zz_visit_origin, OR THIS FILE'S RULE IS SKIPPED FOR IT.
--
-- POSTURE. The function reads no other row and raises nothing: it only
-- clears a field of NEW. SECURITY INVOKER is therefore enough (nothing to see
-- past RLS), there is no message to leak (C-31 has no surface), and
-- search_path is pinned to '' all the same. EXECUTE is revoked from PUBLIC,
-- anon and authenticated, as 128's are; a trigger function is not called
-- directly. It runs for every role: no Edge Function writes either column
-- (checked 2026-12-09).
--
-- The upsert. The sync push is INSERT ... ON CONFLICT (id) DO UPDATE. The
-- INSERT arm's BEFORE trigger and the CHECKs run on the proposed row before
-- the conflict is found, so the INSERT arm must also leave a valid row: it
-- clears the origin when the sent link is NULL (or 128 nulled it). The
-- conflict's UPDATE arm then compares against the stored row as above.
--
-- BLIND SPOTS, stated (C-38)
-- ------------------------------------------------------------
--   * The trigger cannot tell a deliberate origin from a stale one: a write
--     that sends a changed link and a changed origin keeps both, whoever sent
--     it. Which visit a course may be added to is visitClaim's check
--     (CUL-3053), not this file's.
--   * A link moved straight from one visit to another, with the origin sent
--     unchanged, loses the origin. That is the rule (a move clears it); a
--     writer that means to keep it must send it again.
--   * The marker says nothing about doses. "No dose logged" is the engine's
--     read of the dose log (CUL-3054), never stored here.
--   * An origin set on a row whose link is unchanged (a row already linked by
--     hand) is accepted. PR-15 decides whether a proposal ever does that.
--   * An origin cannot be cleared while the link stays: a write that sends
--     NULL with the same link keeps the stored origin. Undo and take off clear
--     the link too, so no writer needs it. Swapping one value for the other
--     with the link unchanged is accepted.
--   * An origin sent on a row with no link is dropped without an error
--     (first rule). PR-15's writer sends the link and the origin together.
--   * The primary key is not frozen (125, 126, 128 state the same).
--
-- ------------------------------------------------------------
-- Migration Safety Pre-flight
-- ------------------------------------------------------------
--   Destructive y/n:  n. Two nullable columns, four CHECKs, one function, two
--                     triggers. No column, row, policy or grant is dropped,
--                     renamed or altered.
--   Backfill:         N/A. No stored row came from a summary.
--   Lock:             ADD COLUMN with no default is a catalog change; its two
--                     CHECKs validate by one scan of each table under ACCESS
--                     EXCLUSIVE (both tables hold at most hundreds of rows).
--                     CREATE TRIGGER takes SHARE ROW EXCLUSIVE, no scan.
--   Rollback plan:    DROP TRIGGER trg_medications_zz_visit_origin ON public.medications;
--                     DROP TRIGGER trg_diet_trials_zz_visit_origin ON public.diet_trials;
--                     DROP FUNCTION public.visit_origin_follows_link();
--                     ALTER TABLE public.medications DROP COLUMN visit_origin;
--                     ALTER TABLE public.diet_trials DROP COLUMN visit_origin;
--                     -- Drops the column's CHECKs with it. Safe while no
--                     -- writer sets the column; after PR-15 it erases which
--                     -- rows came from a summary.
-- ============================================================

-- ============================================================
-- 1. The columns and their CHECKs
-- ============================================================
ALTER TABLE public.medications
  ADD COLUMN visit_origin text
    CONSTRAINT medications_visit_origin_value
      CHECK (visit_origin IN ('summary_made', 'summary_added')),
  ADD CONSTRAINT medications_visit_origin_needs_link
    CHECK (visit_origin IS NULL OR vet_visit_id IS NOT NULL);

ALTER TABLE public.diet_trials
  ADD COLUMN visit_origin text
    CONSTRAINT diet_trials_visit_origin_value
      CHECK (visit_origin IN ('summary_made', 'summary_added')),
  ADD CONSTRAINT diet_trials_visit_origin_needs_link
    CHECK (visit_origin IS NULL OR vet_visit_id IS NOT NULL);

COMMENT ON COLUMN public.medications.visit_origin IS
  'CUL-3035 (130): set when the owner confirmed this course from a visit summary proposal. summary_made: created from the proposal; summary_added: an existing course added to the visit from one. NULL otherwise. Requires vet_visit_id (CHECK); cleared by trigger whenever the link is removed or moved without a new origin. A pointer only: never a quote. Read by the engine under PM ruling S4 split (CUL-3054).';
COMMENT ON COLUMN public.diet_trials.visit_origin IS
  'CUL-3035 (130): set when the owner confirmed this trial from a visit summary proposal. summary_made: created from the proposal; summary_added: an existing trial added to the visit from one. NULL otherwise. Requires vet_visit_id (CHECK); cleared by trigger whenever the link is removed or moved without a new origin. A pointer only: never a quote.';

-- ============================================================
-- 2. The origin follows the link
-- ============================================================
CREATE FUNCTION public.visit_origin_follows_link()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  -- No link, no origin: every release, take off and FK SET NULL lands here.
  IF NEW.vet_visit_id IS NULL THEN
    NEW.visit_origin := NULL;
    RETURN NEW;
  END IF;

  -- The link moved and this write did not say where the origin stands: a
  -- writer that does not know the column (an older build, a move). Clear it.
  IF TG_OP = 'UPDATE'
     AND NEW.vet_visit_id IS DISTINCT FROM OLD.vet_visit_id
     AND NEW.visit_origin IS NOT DISTINCT FROM OLD.visit_origin THEN
    NEW.visit_origin := NULL;
  END IF;

  -- The link stands and the write sent no origin: keep the stored one. An
  -- origin leaves only with its link (Undo, take off, move). Without this a
  -- stale phone's whole row, or 128 restoring the stored link under a stale
  -- one, would drop the origin while the course stays on the visit.
  IF TG_OP = 'UPDATE'
     AND NEW.vet_visit_id IS NOT DISTINCT FROM OLD.vet_visit_id
     AND NEW.visit_origin IS NULL THEN
    NEW.visit_origin := OLD.visit_origin;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.visit_origin_follows_link() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.visit_origin_follows_link() FROM anon, authenticated;

COMMENT ON FUNCTION public.visit_origin_follows_link() IS
  'CUL-3035 (130), bound to medications and diet_trials: keeps visit_origin from outliving or travelling with vet_visit_id. Clears the origin when the link ends NULL, and on UPDATE when the link changed while the origin was sent unchanged; keeps the stored origin on UPDATE when the link is unchanged and no origin was sent. A write that changes both keeps both. Bound under trg_<table>_zz_visit_origin so it fires after every other BEFORE trigger on the table (128''s release included) and sees the final link. Reads no other row and raises nothing, so SECURITY INVOKER; search_path pinned to ''''; EXECUTE revoked from PUBLIC/anon/authenticated.';

-- `zz_` sorts each after the table's other BEFORE triggers. See the header.
CREATE TRIGGER trg_medications_zz_visit_origin
  BEFORE INSERT OR UPDATE ON public.medications
  FOR EACH ROW
  EXECUTE FUNCTION public.visit_origin_follows_link();

CREATE TRIGGER trg_diet_trials_zz_visit_origin
  BEFORE INSERT OR UPDATE ON public.diet_trials
  FOR EACH ROW
  EXECUTE FUNCTION public.visit_origin_follows_link();

-- ============================================================
-- VERIFY (run after apply)
-- ------------------------------------------------------------
-- 1. Each table's BEFORE triggers in firing order; zz_visit_origin is last:
--    SELECT c.relname, t.tgname, t.tgenabled FROM pg_trigger t
--      JOIN pg_class c ON c.oid = t.tgrelid
--     WHERE c.relname IN ('medications', 'diet_trials') AND NOT t.tgisinternal
--     ORDER BY c.relname, t.tgname;
-- 2. The columns are empty:
--    SELECT (SELECT count(*) FROM public.medications WHERE visit_origin IS NOT NULL)
--         + (SELECT count(*) FROM public.diet_trials WHERE visit_origin IS NOT NULL);
--    -- 0
-- 3. get_advisors (security and performance): nothing new.
-- ============================================================
