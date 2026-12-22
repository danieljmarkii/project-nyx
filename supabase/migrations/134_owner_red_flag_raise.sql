-- ============================================================
-- Migration 134: an owner edit that shows a red flag raises the read to a call
-- See: CUL-3318 (the issue and the plan, PM "Go" 2026-12-22); CUL-2141 (the
--      ruling, PM 2026-11-29, option (a)); 088_may_wait_owner_edit.sql (the same
--      shape: the database answers an owner edit in the edit's own statement).
-- Probe: scripts/probes/owner-red-flag-raise-134/ (run.sh, mutants.sh).
-- ============================================================
--
-- THE GAP
-- ------------------------------------------------------------
-- An owner edit (lib/analysis.ts: saveVomitFieldEdits / saveStoolFieldEdits) is
-- a client UPDATE of the structured fields with no server call after it. A read
-- the model called quiet, corrected by the owner to show blood, therefore kept
-- `recommendation = monitor`, and the record said "Keep an eye out" beside the
-- blood while Home and the vet report already called it.
--
-- THE RULE
-- ------------------------------------------------------------
-- When: a client UPDATE that moves `edited_at` or a red-flag column and leaves
-- the row holding a red flag. Keyed on PRESENT AFTER THE EDIT, not newly added:
-- it errs loud, and a row corrected before this migration heals on its next edit.
-- A Hide (`dismissed_at`) is not an edit. Server writes are not touched: the
-- pipeline decides its own verdict and already refuses to lower a stored call.
--
-- Red flag: the present values of presentFlagsFromStructured (analyze-vomit,
-- analyze-stool) and generate-signal's deriveIncidentFlags. 'unsure', 'no',
-- 'none_visible', NULL and colour alone raise nothing (absence and doubt are not
-- presence). Read whatever the incident_type: each family writes only its own
-- blood column, so a present value in either is a finding, never a mismatch.
--
-- What: both columns, raise only. `recommendation` -> 'worth_a_call' (installed
-- 1.2.0 builds and Ask read only this one). `tier` -> 'call_today', the shipped
-- floor for photo blood and foreign material (tierForVerdict, lib/incidentTier.ts),
-- only from NULL or a named quiet tier: an allowlist, so call_now, and any louder
-- tier a later migration adds, is left alone. An edit that clears the flag lowers
-- nothing (CUL-409's question). `engine_flags` is not written, so which rule's
-- words a row speaks (isTieredRow) does not change.
--
-- THE ORDER IS LOAD-BEARING
-- ------------------------------------------------------------
-- BEFORE triggers fire in name order. This one sorts:
--   after  trg_event_ai_analysis_stamps_frozen, which refuses any client change
--          to `tier`: it judges what the client SENT, so the freeze stays shut
--          and only this function's own write gets past it;
--   before trg_event_ai_analysis_stamps_said_at (099), which stamps
--          `call_said_at` when the call level rises: the call dates from the edit.
-- Renaming it can turn every owner edit that shows blood into a 42501, or leave
-- the call undated. The probe runs both misorderings as mutants.
--
-- ------------------------------------------------------------
-- R-5, THE PRIVACY LINE
-- ------------------------------------------------------------
--   RLS / grants: unchanged. INVOKER; reads and writes only the row under edit,
--                 which 013's policy already admitted. No lookup, no other table.
--   Freeze:       unchanged. The one thing an owner gains is making their own
--                 read louder, by saying they saw blood.
--   Errors:       raises nothing (C-31).
--   Model reads:  none.
--
-- Migration Safety Pre-flight:
--   Destructive:  n (one new function, one new trigger; no column, row or data
--                 changed on apply).
--   Rollback:
--     BEGIN;
--     DROP TRIGGER trg_event_ai_analysis_stamps_owner_raise ON public.event_ai_analysis;
--     DROP FUNCTION public.raise_call_on_owner_red_flag();
--     COMMIT;
--     Reads already raised stay calls, the louder side; nothing to restore.
--   Backfill:     N/A. Counted in production 2026-12-22: no owner-edited row
--                 holds a red flag beside a quiet verdict.
-- ============================================================

CREATE FUNCTION public.raise_call_on_owner_red_flag()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF NOT (NEW.edited_at                IS DISTINCT FROM OLD.edited_at
       OR NEW.blood_present            IS DISTINCT FROM OLD.blood_present
       OR NEW.stool_blood_present      IS DISTINCT FROM OLD.stool_blood_present
       OR NEW.foreign_material_present IS DISTINCT FROM OLD.foreign_material_present) THEN
    RETURN NEW;
  END IF;

  -- A NULL column makes its arm NULL, never true, and IF takes NULL as false.
  IF NEW.blood_present::text IN ('fresh_red', 'coffee_ground')
     OR NEW.stool_blood_present::text = 'yes'
     OR NEW.foreign_material_present::text = 'yes' THEN
    NEW.recommendation := 'worth_a_call';
    IF NEW.tier IS NULL OR NEW.tier IN ('logged', 'not_enough_to_say') THEN
      NEW.tier := 'call_today';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.raise_call_on_owner_red_flag() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.raise_call_on_owner_red_flag() FROM anon;
REVOKE ALL ON FUNCTION public.raise_call_on_owner_red_flag() FROM authenticated;

CREATE TRIGGER trg_event_ai_analysis_stamps_owner_raise
  BEFORE UPDATE ON public.event_ai_analysis
  FOR EACH ROW EXECUTE FUNCTION public.raise_call_on_owner_red_flag();

COMMENT ON FUNCTION public.raise_call_on_owner_red_flag() IS
  'CUL-3318 (134): a client UPDATE that moves edited_at or a red-flag column and leaves blood (vomit fresh_red / coffee_ground, stool yes) or foreign material (yes) on the row sets recommendation = worth_a_call and lifts a NULL or quiet tier to call_today, in the same statement. Raise only: call_now stays, clearing a flag lowers nothing. Its trigger must sort after ..._stamps_frozen and before ..._stamps_said_at. INVOKER; service_role writes untouched; raises nothing.';
