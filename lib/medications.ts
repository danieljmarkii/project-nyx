// Medication local-mirror plumbing (B-117 PR 2).
//
// This module is deliberately FREE of expo-sqlite / supabase imports so its two
// load-bearing, bug-prone pieces are unit-testable in plain jest without the
// native stack — the same pure-split rationale as lib/hydration.ts (reconcile
// logic) and lib/foodQueries.ts (the extracted SQL string):
//
//   1. MEDICATION_SCHEMA_SQL — the EXACT local DDL lib/db.ts initDb runs, so the
//      FK CASCADE / UNIQUE(event_id) / soft-delete-via-parent behaviours can be
//      exercised against an in-memory node:sqlite (see medications.test.ts).
//   2. The local-row → Supabase-upsert payload mappers, where the INTEGER↔BOOLEAN
//      / null / enum coercion of the sync round trip lives.
//
// Everything mirrors the food model 1:1 (spec §3, migration 020):
//   food_items_cache → medication_items_cache  (global catalog cache)
//   diet_trials      → medications             (pet-scoped regimen)
//   meals            → medication_administrations (1:1 dose-event child)

// `lib/utils` is itself import-free, so pulling the day-index primitives in keeps
// this module's plain-jest testability intact (B-441).
//
// The `.ts` extension is deliberate (B-140 PR 1): it makes this module — and now
// its dose-attribution predicates — importable under Deno, the way `lib/dietTrial.ts`
// already is, so `lib/medicationHistory.ts` (which reads `attributeDoses` here) and
// through it `generate-report` can pull this whole chain. Jest/Metro resolve the
// explicit extension too (`allowImportingTsExtensions`), so no app consumer changes.
import { localDayIndex, localDayIndexOf } from './utils.ts';

// ── Local schema (mirrors supabase/migrations/020_medication_logging.sql) ─────
//
// Extracted as a string (not inlined in initDb like events/meals) ONLY so the
// production DDL itself is testable — initDb runs this verbatim. Enums are plain
// TEXT locally exactly as events.event_type is; timestamps are ISO/UTC TEXT so
// LWW (parseTs) compares them on one clock. medication_items_cache mirrors
// food_items_cache: no `synced`/`pet_id` (it's a globally-shared read-through
// cache, pull-refreshed by refreshMedicationCache, pushed only as an FK pre-sync).
// medications carries `synced` + a `status` lifecycle (a regimen is "ended", never
// soft-deleted — migration 020). medication_administrations is the meal pattern:
// 1:1 child of an event via UNIQUE event_id, `synced`, and NO own deleted_at — a
// dose's deletedness is read through its parent event's deleted_at.
export const MEDICATION_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS medication_items_cache (
    id              TEXT PRIMARY KEY,
    generic_name    TEXT NOT NULL,
    brand_name      TEXT,
    strength        TEXT,
    form            TEXT,
    default_route   TEXT,
    is_prescription INTEGER NOT NULL DEFAULT 1,
    is_critical     INTEGER NOT NULL DEFAULT 0,
    photo_path      TEXT,
    notes           TEXT,
    cached_at       TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS medications (
    id                   TEXT PRIMARY KEY,
    pet_id               TEXT NOT NULL,
    medication_item_id   TEXT,
    drug_name            TEXT NOT NULL,
    dose_amount          TEXT,
    route                TEXT,
    doses_per_day        REAL,
    schedule_notes       TEXT,
    indication           TEXT,
    prescribed_by        TEXT,
    started_at           TEXT NOT NULL,
    target_duration_days INTEGER,
    -- B-618 — a fixed course denominated in DOSES ("#28, until gone") rather than
    -- days; the sibling of target_duration_days, migration 049. At most one of the
    -- two is ever set (the server's medications_one_duration_denomination CHECK);
    -- both NULL = ongoing. Nullable, no default, so every existing local row reads
    -- NULL — the honest value for a days- or ongoing-denominated regimen. Local
    -- SQLite does NOT enforce the server's mutual-exclusion CHECK (SQLite CHECKs
    -- aren't mirrored here); the entry path (§5, PR 3) is what writes exactly one.
    target_duration_doses INTEGER,
    status               TEXT NOT NULL DEFAULT 'active',
    ended_at             TEXT,
    notes                TEXT,
    -- CUL-899 VV-1 / migration 066 — PROVENANCE: the visit this course came from.
    -- Never a source of numbers (CUL-746; TG-5 — a link never moves a date), which
    -- guards/visitReaders.test.ts pins. Declared HERE as well as in COLUMN_UPGRADES:
    -- the upgrade path is what reaches an already-installed device, this is what a
    -- fresh device and anything building from the DDL constants get. Both halves
    -- are load-bearing — the source_filename precedent (migration 048).
    vet_visit_id         TEXT,
    -- CUL-3037 / migration 130 — 'summary_made' | 'summary_added' | NULL: the course was
    -- confirmed from a visit summary's proposal. Never outlives its link: every local
    -- writer of vet_visit_id names this column too (guards/visitOriginWriters.test.ts),
    -- as the server's trigger does. Declared here AND in COLUMN_UPGRADES (the 066 shape).
    visit_origin         TEXT,
    created_at           TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at           TEXT NOT NULL DEFAULT (datetime('now')),
    synced               INTEGER NOT NULL DEFAULT 0,
    -- B-398 quarantine pair (see lib/syncQueue.ts). sync_attempts counts SERVER
    -- REFUSALS only, never a network failure; a non-NULL sync_error drops the row
    -- out of the push queue while leaving it on the device, honestly synced = 0.
    sync_attempts        INTEGER NOT NULL DEFAULT 0,
    sync_error           TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_medications_unsynced
    ON medications(synced)
    WHERE synced = 0;

  CREATE INDEX IF NOT EXISTS idx_medications_active
    ON medications(pet_id, status)
    WHERE status = 'active';

  -- Only event_id is a local FK (mirrors meals: a dose dies with its event).
  -- medication_id / medication_item_id are plain TEXT, NOT local FKs, on purpose —
  -- a dose can hydrate before its regimen / library row does, and a SQLite FK would
  -- reject that insert; the server holds the real (SET NULL) FKs.
  CREATE TABLE IF NOT EXISTS medication_administrations (
    id                  TEXT PRIMARY KEY,
    event_id            TEXT NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,
    pet_id              TEXT NOT NULL,
    medication_id       TEXT,
    medication_item_id  TEXT,
    adherence           TEXT,
    dose_amount         TEXT,
    -- B-156 Slice B (PR A2): how the dose was administered (the vehicle) —
    -- 'direct'/'in_food'/'in_treat'/'in_pill_pocket'/'other'. Plain TEXT locally
    -- (the dose_route_vehicle enum lives server-side, migration 022) exactly as
    -- adherence mirrors the dose_adherence enum. Nullable with no default, so a
    -- dose logged without it renders clean — the column captures the clinical
    -- "with food" fact when the owner sets it and is simply absent otherwise.
    how_given           TEXT,
    -- B-156 Slice C (PR B2): the co-logged meal/treat event this dose was given
    -- INSIDE (a pill in a Delectable / pill pocket / crushed in wet food) — the
    -- "with food" combo. Plain TEXT locally (a UUID string); the FK to events and
    -- the same-pet integrity trigger live server-side (migration 023). Nullable,
    -- no default, so the ~99% of standalone doses read back a clean NULL. A per-
    -- EVENT fact (never a property of food_items), so it lives on the historical
    -- dose record, not the catalog — the recent-treats trap is dissolved by this
    -- placement (§3): re-adding a food from Recent logs a bare treat, never a
    -- phantom dose.
    paired_event_id     TEXT,
    notes               TEXT,
    created_at          TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
    synced              INTEGER NOT NULL DEFAULT 0,
    -- B-398 quarantine pair — see medications above.
    sync_attempts       INTEGER NOT NULL DEFAULT 0,
    sync_error          TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_medication_administrations_unsynced
    ON medication_administrations(synced)
    WHERE synced = 0;

  -- CUL-1920: a label photo whose upload failed at capture (offline), queued so it
  -- uploads on its own later. Keyed by the medication item it belongs to (one label
  -- slot per drug). Local only, no server mirror: the drain uploads the object, then
  -- sets medication_items.photo_paths, then marks the row synced. Insert-only (no
  -- updated_at): a row is written once at save and never edited in place. local_uri
  -- names the copy in the app's own attachments directory, which is what puts the
  -- file under the sign-out wipe (clearLocalData walks every local_uri column).
  CREATE TABLE IF NOT EXISTS medication_label_uploads (
    id                  TEXT PRIMARY KEY,
    local_uri           TEXT NOT NULL,
    storage_path        TEXT NOT NULL,
    created_at          TEXT NOT NULL DEFAULT (datetime('now')),
    synced              INTEGER NOT NULL DEFAULT 0,
    sync_attempts       INTEGER NOT NULL DEFAULT 0,
    sync_error          TEXT
  );
`;

// ── Local row shapes (the columns the sync push reads via SELECT) ─────────────
// Booleans are SQLite INTEGER 0/1; timestamps/dates are TEXT. `synced` is omitted
// from these read-shapes — the mappers below intentionally never forward it.

export interface LocalMedicationItem {
  id: string;
  generic_name: string;
  brand_name: string | null;
  strength: string | null;
  form: string | null;
  default_route: string | null;
  is_prescription: number; // INTEGER 0/1
  is_critical: number; // INTEGER 0/1
}

export interface LocalMedication {
  id: string;
  pet_id: string;
  medication_item_id: string | null;
  drug_name: string;
  dose_amount: string | null;
  route: string | null;
  doses_per_day: number | null;
  schedule_notes: string | null;
  indication: string | null;
  prescribed_by: string | null;
  started_at: string;
  target_duration_days: number | null;
  target_duration_doses: number | null; // B-618 — the doses-denominated sibling (migration 049)
  status: string;
  ended_at: string | null;
  notes: string | null;
  // CUL-899 VV-1 (migration 066) — PROVENANCE: the visit this course came from.
  // Never a source of numbers. `started_at`, the dose counts and the course's own
  // dates stay its own (CUL-746: one population, one owner; TG-5: a link never
  // moves a date). Nothing writes it until VV-3.
  vet_visit_id: string | null;
  /** CUL-3037 (migration 130): the course came from a visit summary's proposal. */
  visit_origin: string | null;
  created_at: string;
  updated_at: string;
}

export interface LocalMedicationAdministration {
  id: string;
  event_id: string;
  pet_id: string;
  medication_id: string | null;
  medication_item_id: string | null;
  adherence: string | null;
  dose_amount: string | null;
  how_given: string | null; // B-156 — vehicle (dose_route_vehicle enum, server-side)
  paired_event_id: string | null; // B-156 Slice C (PR B2) — the co-logged meal/treat event this dose was given inside
  logged_via: string; // B-289 — capture-surface provenance (migration 038); local DEFAULT 'app'
  notes: string | null;
  created_at: string;
  updated_at: string;
}

// ── Supabase upsert payloads (pure mappers) ───────────────────────────────────

export interface RemoteMedicationItemUpsert {
  id: string;
  generic_name: string;
  brand_name: string | null;
  strength: string | null;
  form: string | null;
  default_route: string | null;
  is_prescription: boolean;
  is_critical: boolean;
  created_by_user_id: string;
}

// FK pre-sync payload (supabase-sync Pattern 6): guarantees the medication_items
// row exists server-side before a medications / medication_administrations upsert
// references it. Coerces the two SQLite-INTEGER booleans to real booleans for the
// Postgres BOOLEAN columns (the Boolean(0/1) trap the food pre-sync handles too).
// Used with { ignoreDuplicates: true } so it never clobbers a richer server row
// (photo_paths / ai_extraction_*) written by the PR 5 capture path — which is why
// those columns are deliberately NOT forwarded here.
export function medicationItemRowToRemote(
  row: LocalMedicationItem,
  userId: string,
): RemoteMedicationItemUpsert {
  return {
    id: row.id,
    generic_name: row.generic_name,
    brand_name: row.brand_name,
    strength: row.strength,
    form: row.form,
    default_route: row.default_route,
    is_prescription: Boolean(row.is_prescription),
    is_critical: Boolean(row.is_critical),
    created_by_user_id: userId,
  };
}

export interface RemoteMedicationUpsert {
  id: string;
  pet_id: string;
  medication_item_id: string | null;
  drug_name: string;
  dose_amount: string | null;
  route: string | null;
  doses_per_day: number | null;
  schedule_notes: string | null;
  indication: string | null;
  prescribed_by: string | null;
  started_at: string;
  target_duration_days: number | null;
  target_duration_doses: number | null; // B-618 — the doses-denominated sibling (migration 049)
  status: string;
  ended_at: string | null;
  notes: string | null;
  vet_visit_id: string | null; // CUL-899 VV-1 — provenance only (migration 066)
  // CUL-3037 (migration 130). Always sent: with the link unchanged the server keeps a stored
  // origin under a NULL, and with the link moved a NULL clears it (130's trigger), so a NULL
  // here never erases a marker the server holds for the same link.
  visit_origin: string | null;
  created_at: string;
  updated_at: string;
}

// Regimen → upsert payload (LWW, onConflict id). No booleans; the guard this
// mapper encodes is COMPLETENESS — it forwards every server column and drops the
// local-only `synced` flag, so no column silently desyncs (the B-057
// placeholder/param-drift class, asserted by the key-set test). The server
// set_updated_at trigger rewrites updated_at on the conflict-update branch
// (server-time LWW — see lib/hydration.ts header), so the value we send is
// authoritative only for a brand-new INSERT.
export function medicationRowToRemote(row: LocalMedication): RemoteMedicationUpsert {
  return {
    id: row.id,
    pet_id: row.pet_id,
    medication_item_id: row.medication_item_id,
    drug_name: row.drug_name,
    dose_amount: row.dose_amount,
    route: row.route,
    doses_per_day: row.doses_per_day,
    schedule_notes: row.schedule_notes,
    indication: row.indication,
    prescribed_by: row.prescribed_by,
    started_at: row.started_at,
    target_duration_days: row.target_duration_days,
    target_duration_doses: row.target_duration_doses, // B-618 — forwarded as-is (null when days- or ongoing-denominated)
    status: row.status,
    ended_at: row.ended_at,
    notes: row.notes,
    vet_visit_id: row.vet_visit_id, // CUL-899 — forwarded as-is; NULL until VV-3 sets it
    visit_origin: row.visit_origin ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export interface RemoteMedicationAdministrationUpsert {
  id: string;
  event_id: string;
  pet_id: string;
  medication_id: string | null;
  medication_item_id: string | null;
  adherence: string | null;
  dose_amount: string | null;
  how_given: string | null; // B-156 — vehicle; forwarded as-is, never coerced
  paired_event_id: string | null; // B-156 Slice C — combo link; forwarded as-is (a UUID or NULL)
  logged_via: string; // B-289 — capture-surface provenance
  notes: string | null;
  created_at: string;
  updated_at: string;
}

// Dose-event child → upsert payload. adherence is nullable like meals.intake_rating
// and is forwarded AS-IS: a dose logged before the owner taps a chip is NULL and
// must stay NULL on the wire — it must never default to 'given', or an unrated dose
// would read as a confirmed-given one (the n=1 never-reassures invariant, spec §6).
// how_given (B-156 Slice B) follows the same as-is/never-coerced rule: NULL means
// "vehicle not recorded" and must stay NULL — it is a descriptive fact, never a
// safety verdict, so an absent value is simply absent, never defaulted. paired_event_id
// (B-156 Slice C) is the same: a plain UUID-or-NULL combo link forwarded verbatim —
// the server-side same-pet trigger (migration 023), not this mapper, is what validates
// it. Carries NO deleted_at: a dose's soft-delete rides its parent event's deleted_at
// (migration 020), so there is nothing to send here.
export function administrationRowToRemote(
  row: LocalMedicationAdministration,
): RemoteMedicationAdministrationUpsert {
  return {
    id: row.id,
    event_id: row.event_id,
    pet_id: row.pet_id,
    medication_id: row.medication_id,
    medication_item_id: row.medication_item_id,
    adherence: row.adherence,
    dose_amount: row.dose_amount,
    how_given: row.how_given,
    paired_event_id: row.paired_event_id,
    // B-289 — provenance rides the push; 'app' for every pre-W3 row via the
    // local default. Nullish-guard for a row read before the ALTER ran.
    logged_via: row.logged_via ?? 'app',
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ── PR 5 capture confirm gate (§6.5 — never silently trust an AI-extracted dose) ─
// Pure predicates behind app/medication-capture.tsx's dose-confirm-required gate.
// Extracted here ON PURPOSE so the safety invariant is pinned by a unit test
// (clinical-guardrails Pattern 8 — "the invariant is a test, not a comment"),
// not by which setStep() the navigation happens to call. The screen wires these
// into applyExtraction (the seed) and BOTH the confirm and edit screens' canSave,
// so no screen can save an unverified AI strength and a future confirm→edit route
// can't silently smuggle one past the gate.

// The seed for `strengthConfirmed` when an AI extraction arrives. A PRESENT
// (non-empty) AI strength must be verified by the owner before save, so the gate
// starts CLOSED (false). No AI strength = nothing to mistrust = gate OPEN (true);
// a missing strength is safe, a wrong one is not (spec §6.5).
export function initialStrengthConfirmed(aiStrength: string | null | undefined): boolean {
  return (aiStrength ?? '').trim().length === 0;
}

// Whether a captured medication may be saved. generic name is the required
// display key; strengthConfirmed is the §6.5 gate. The gate applies whenever a
// strength is PRESENT — AI-extracted OR hand-typed — because a transposed dose
// (5 mg → 50 mg) is a 10× error regardless of who keyed it, so the owner must
// deliberately confirm their own entry too, not just the AI's. An empty strength
// has nothing to confirm, so it never blocks save.
export function canSaveMedicationCapture(params: {
  genericName: string;
  strength: string;
  strengthConfirmed: boolean;
}): boolean {
  const hasStrength = params.strength.trim().length > 0;
  return params.genericName.trim().length > 0 && (!hasStrength || params.strengthConfirmed);
}

// ── Shared form/route option lists (the medication_form / medication_route enum
// members, migration 020) ─────────────────────────────────────────────────────
// Single source of truth for both the capture confirm screen (app/medication-
// capture.tsx) and the PR 6 detail/edit screen (app/medication/[id].tsx). Kept
// here — not duplicated per screen — because the VALUES must match the DB enums
// exactly; one list can't drift from the other. Plain {value,label} data, no
// imports, so lib/medications.ts stays I/O-free and unit-testable.
export const MEDICATION_FORM_OPTIONS: { value: string; label: string }[] = [
  { value: 'tablet',      label: 'Tablet' },
  { value: 'capsule',     label: 'Capsule' },
  { value: 'liquid',      label: 'Liquid' },
  { value: 'chewable',    label: 'Chewable' },
  { value: 'transdermal', label: 'Transdermal' },
  { value: 'injection',   label: 'Injection' },
  { value: 'drops',       label: 'Drops' },
  { value: 'ointment',    label: 'Ointment' },
  { value: 'powder',      label: 'Powder' },
  { value: 'other',       label: 'Other' },
];

export const MEDICATION_ROUTE_OPTIONS: { value: string; label: string }[] = [
  { value: 'oral',       label: 'Oral' },
  { value: 'topical',    label: 'Topical' },
  { value: 'otic',       label: 'Ear' },
  { value: 'ophthalmic', label: 'Eye' },
  { value: 'injectable', label: 'Injectable' },
  { value: 'inhaled',    label: 'Inhaled' },
  { value: 'rectal',     label: 'Rectal' },
  { value: 'other',      label: 'Other' },
];

// ── B-160 — common-medication NAME suggestions (medication-details helper) ──────
// A curated, owner-recognizable list of frequently-prescribed companion-animal
// drugs, surfaced as tap-to-FILL NAME chips on the medication-details free-text
// field (app/medication-capture.tsx step='edit'/'confirm' + the regimen modal).
// Pure data, no imports — unit-testable like MEDICATION_FORM_OPTIONS.
//
// THIS IS A SPELLING AID, NOT A FORMULARY OR CLINICAL ADVICE. It lists names of
// drugs a pet may ALREADY be prescribed so the owner can fill the field without
// mistyping a long/unfamiliar spelling — a misspelling fractures the organically-
// built medication_items library, weakens the PR 9 Signal confounder key (which
// keys on a stable name/id), and reads sloppy on the vet report. It recommends no
// drug and no dose. Tapping a chip fills the NAME text field ONLY — it creates no
// medication_items row, sets no medication_item_id, and fills no strength/form/
// route; the library stays organically built (parent §D2; B-160 §5).
//
// THE ONE CLINICAL CATCH (§3): NAMES get chips; STRENGTH never does. A given drug
// ships in many strengths (prednisolone 1/5/20 mg), so a tappable strength VALUE
// would invite picking *a* strength instead of reading *the* label — and a chip
// tap feels like confirmation, eroding the §6.5 dose-confirm gate. A name typo is
// a data-hygiene problem; a wrong strength is a 10× dosing hazard. They are not
// the same class of error and never get the same affordance. The "strength
// especially" lever is FORMAT helper copy on the screen, never value chips here.
//
// `name` is the owner-recognizable name (generic where owners know it, brand where
// that's what's on the bottle). `species` drives ORDERING only — it is a UNION,
// never a filter; a cross-species ('both') drug is never hidden
// (commonMedicationsForSpecies). `critical` is forward-looking ONLY: a reuse
// candidate for the PR 9 is_critical curated-match (parent §10/S2; B-160 §7) — it
// is NOT rendered here and wires no escalation.
export interface CommonMedication {
  name: string;
  species: 'dog' | 'cat' | 'both';
  critical?: boolean;
}

// Dr. Chen S1 trim of the §4.1 starter set (≤16, curated — not a formulary):
// "Gabapentin / Trazodone" was a protocol, not a drug NAME (and Gabapentin is
// already listed), so it's recorded as its real, separately-bottled member
// **Trazodone**. Order is rough owner-frequency; commonMedicationsForSpecies
// re-orders it for the active pet's species at render time.
export const COMMON_MEDICATIONS: CommonMedication[] = [
  { name: 'Apoquel',       species: 'both' },                  // oclacitinib — allergy / itch
  { name: 'Prednisolone',  species: 'both' },                  // steroid
  { name: 'Gabapentin',    species: 'both' },                  // pain / anxiety
  { name: 'Metronidazole', species: 'both' },                  // GI / antibiotic
  { name: 'Clavamox',      species: 'both' },                  // amox-clav antibiotic
  { name: 'Carprofen',     species: 'dog'  },                  // NSAID (Rimadyl)
  { name: 'Meloxicam',     species: 'both' },                  // NSAID (Metacam)
  { name: 'Cerenia',       species: 'both' },                  // maropitant — anti-nausea
  { name: 'Mirtazapine',   species: 'cat'  },                  // appetite stimulant
  { name: 'Methimazole',   species: 'cat'  },                  // hyperthyroid (Felimazole)
  { name: 'Trazodone',     species: 'dog'  },                  // anxiety / sedation
  { name: 'Fluoxetine',    species: 'both' },                  // behavior (Prozac)
  { name: 'Insulin',       species: 'both', critical: true },  // diabetes
  { name: 'Furosemide',    species: 'both', critical: true },  // cardiac / diuretic (Lasix)
  { name: 'Pimobendan',    species: 'dog',  critical: true },  // cardiac (Vetmedin)
  { name: 'Levetiracetam', species: 'both', critical: true },  // anti-seizure (Keppra)
];

// Order the curated names for an active pet's species: the pet's species-specific
// drugs FIRST (so a cat owner sees methimazole/mirtazapine in the visible peek, a
// dog owner carprofen/pimobendan), then the cross-species 'both' drugs, then the
// opposite species — each group kept in stable COMMON_MEDICATIONS order. It is a
// UNION: EVERY drug is always returned (the horizontal row scrolls; nothing is
// hidden), so the §9 "never hides a 'both' drug" AC holds by construction.
// 'other'/null/undefined match nothing, so 'both' leads (the broadly-applicable
// set first). Pure → unit-tested.
export function commonMedicationsForSpecies(
  species: 'dog' | 'cat' | 'other' | null | undefined,
): CommonMedication[] {
  const matches: CommonMedication[] = [];
  const both: CommonMedication[] = [];
  const rest: CommonMedication[] = [];
  for (const m of COMMON_MEDICATIONS) {
    if (m.species === species) matches.push(m);
    else if (m.species === 'both') both.push(m);
    else rest.push(m);
  }
  return [...matches, ...both, ...rest];
}

// ── B-156 Slice B — dose vehicle ("How was it given?") ──────────────────────────
// The dose_route_vehicle enum (migration 022). ONE source of truth shared by the
// capture chip (MedicationCompletionCard), the dose-event edit (app/event/[id].tsx),
// the History read display, and the insertMedicationDose / updateDoseHowGiven write
// params — the VALUES must match the server enum exactly, so this list is never
// copied per screen (the same stance as the form/route lists, and the reason the
// write helpers alias this type rather than re-declaring the union).
//
// A DESCRIPTIVE fact only: the vehicle records HOW a dose was given (the clinical
// "with food" absorption note) and carries no adherence/safety meaning on its own —
// the intake→adherence coupling is the gated combo (Phase B), not this slice. So an
// unrecorded vehicle is simply absent (NULL), never inferred.
export type DoseVehicle = 'direct' | 'in_food' | 'in_treat' | 'in_pill_pocket' | 'other';

export const MEDICATION_VEHICLE_OPTIONS: { value: DoseVehicle; label: string }[] = [
  { value: 'direct',         label: 'Directly' },
  { value: 'in_food',        label: 'In food' },
  { value: 'in_treat',       label: 'In a treat' },
  { value: 'in_pill_pocket', label: 'In a pill pocket' },
  { value: 'other',          label: 'Other' },
];

// Narrow a loose stored/wire value (TEXT from the local mirror) to the DoseVehicle
// union, deriving the valid set from MEDICATION_VEHICLE_OPTIONS so it can never drift
// from the chips/enum (the single coercion site for read screens; keeps the literal
// union out of every consumer). Returns null for an unrecorded or unrecognized/legacy
// value — read surfaces render nothing rather than trusting a garbage token.
export function asDoseVehicle(value: string | null | undefined): DoseVehicle | null {
  if (!value) return null;
  return MEDICATION_VEHICLE_OPTIONS.some((o) => o.value === value) ? (value as DoseVehicle) : null;
}

// Owner-facing label for a stored vehicle, for the History/detail READ display.
// Returns null for an unrecorded (NULL) OR unrecognized value so the surface renders
// nothing rather than a raw enum token — an unset vehicle stays as quiet as an
// unrated dose ("reads clean when unset", the A3 AC).
export function vehicleLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return MEDICATION_VEHICLE_OPTIONS.find((o) => o.value === value)?.label ?? null;
}

// B-171 — THE drug-naming rule for every owner-facing surface: the word the owner
// actually uses. Brand when we have one ("Zyrtec"), generic otherwise ("gabapentin").
// PM ruling (option b, 2026-07-26): a confirmation card's job is reassurance-by-
// recognition, so naming a drug by a word the owner doesn't use ("cetirizine" for the
// tile Sam picked as Zyrtec) weakens it on the worst morning. The generic remains the
// CLINICAL primary — the vet report builds its own names server-side (generate-report)
// and is deliberately not on this path.
// Returns null when neither name is known, so a nameless dose renders no label rather
// than an empty one (the "no value → nothing" rule the label twins use).
export function drugDisplayName(
  genericName: string | null | undefined,
  brandName: string | null | undefined,
): string | null {
  // Coalesce empty/whitespace to null so a blank name never wins over a real one
  // (`??` alone would let a '' brand through and render an empty label).
  return (brandName?.trim() || null) ?? (genericName?.trim() || null);
}

// B-161 — the owner-facing drug label for a dose ROW (History via EventRow, the Home
// "Today" strip via TodayZone, the day sheet via dayEvents). One source so those
// surfaces can't drift on how a dose names its drug — the multi-med pet's two
// "Medication" rows are distinguished by this.
//
// DELIBERATELY STILL GENERIC-FIRST (B-171, 2026-07-26). The obvious move when the card
// went brand-first was to reorder this so the row's first word matched. It was tried and
// REVERTED: adversarial review found the reorder drifts at two call sites this rule does
// not reach (the regimen card's `medications.drug_name`, and the paired-dose cross-link's
// `pdmi.generic_name`), and — the real cost — the shared leading generic is the only
// visual cue that two library items are the same active ingredient, which `getDoubleDoseFlag`
// cannot catch because it keys on `medication_item_id`. Every consumer truncates at
// numberOfLines={1}, so brand-first is exactly what drops the generic. Reordering is a
// clinical call, not a copy one → B-522. Do not "fix" the mismatch here without it.
export function formatDrugLabel(
  genericName: string | null | undefined,
  brandName: string | null | undefined,
): string | null {
  // Coalesce empty/whitespace to null so a blank name never produces a label
  // (`??` alone would let a '' brand through).
  const generic = genericName?.trim() || null;
  const brand = brandName?.trim() || null;
  if (generic) {
    // Skip the suffix when brand and generic are the same string — the extractor is
    // told to copy a brand into generic_name when no generic is visible, so this
    // collision is common by design and used to render "Zyrtec · Zyrtec".
    return brand && brand !== generic ? `${generic} · ${brand}` : generic;
  }
  return brand;
}

// B-156 Slice C (the combo) — infer the dose vehicle from the co-logged food's type
// when a med is logged WITH a meal/treat from the completion card. A pill given with
// a meal is in_food; with a treat, in_treat. The combo affordance is gated to
// meal/treat foods (the same gate as the intake-chip row), so 'other'/null never
// reach a real combo write — they return null defensively, so an absent inference
// stays a clean NULL how_given, never a fabricated 'direct' (the same never-coerce
// rule the wire mapper enforces). This is a best-guess SEED the owner can correct on
// the dose card's vehicle chips: descriptive only, carrying no adherence/safety
// meaning — the intake→adherence coupling is the gated B3, not this slice.
// Param is `string | null | undefined` (not the narrow food_type union) so it accepts
// both a typed payload value AND a loose route-param string at the call site without a
// cast; any value other than the two mapped types returns null (defensive — an absent
// or unexpected type never fabricates a vehicle).
export function inferDoseVehicleFromFoodType(
  foodType: string | null | undefined,
): DoseVehicle | null {
  if (foodType === 'meal') return 'in_food';
  if (foodType === 'treat') return 'in_treat';
  return null;
}

// ── B-156 Slice C (PR B3) — intake → adherence SAFETY coupling ──────────────────
// The load-bearing safety logic for a COMBO dose (a pill given inside a meal/treat,
// linked by paired_event_id). A dose hidden in food the pet did NOT finish is a DOSE
// IN DOUBT: the owner's combo tap meant "I gave it in this food", and if that food was
// refused or barely picked at, the drug most likely did not go down with it. The combo
// is the only surface where we can honestly couple this — the intake truth ("did she
// eat it?") and the adherence truth ("did the drug get in?") are captured in the same
// act (investigation §2; spec §6.2).
//
// These are pure + unit-tested HERE (not buried in a screen) because the asymmetry is
// clinically load-bearing — the medication analog of analyze-vomit's escalation floor
// (clinical-guardrails Pattern 2: there must be NO PATH to a reassuring "given" by
// construction; Pattern 8: the invariant is a TEST, not a comment). A refused/picked
// vehicle is a possible DISEASE signal AND a dose-delivery failure — never softened to
// "fussy"/"picky" (intake-is-not-preference, for drugs).

// The two WSAVA intake ratings that leave a co-logged dose IN DOUBT: the food the pill
// rode in was refused (ate none) or picked (barely touched), so we cannot assert the
// drug was consumed with it. 'some'/'most'/'all' = enough went down to carry a pill;
// null/unrated = no owner-reported evidence either way (NOT treated as in-doubt — there
// is no positive signal the vehicle failed). The set is the load-bearing boundary the
// adversarial review probes, so it lives in one named place, not inline at each site.
const VEHICLE_NOT_FINISHED: ReadonlySet<string> = new Set(['refused', 'picked']);

export function isVehicleNotFinished(vehicleIntake: string | null | undefined): boolean {
  return vehicleIntake != null && VEHICLE_NOT_FINISHED.has(vehicleIntake);
}

// The adherence a NEW combo dose must START at, given its vehicle's intake at log time.
// THE LOAD-BEARING RULE: a dose whose vehicle was not finished must NEVER auto-default
// to 'given' — it starts UNCONFIRMED (null), so that if the completion card auto-
// dismisses unanswered the dose is recorded unconfirmed, never a false 'given' (the
// n=1-never-reassures invariant, for drugs). A finished OR not-yet-rated vehicle keeps
// the affirmative 'given' default (the owner's combo tap, the same basis a standalone
// one-tap dose uses). The ONLY transition INTO 'given' for a not-finished vehicle is an
// explicit owner tap on the card prompt (they pilled directly after the refusal, say) —
// never an inference. This is the construction that makes a reassuring verdict
// unreachable by default (clinical-guardrails Pattern 2).
export function initialComboDoseAdherence(
  vehicleIntake: string | null | undefined,
): DoseAdherence | null {
  return isVehicleNotFinished(vehicleIntake) ? null : 'given';
}

// Is a logged combo dose currently IN DOUBT (unconfirmed)? True only when ALL hold: it
// is a combo dose (given inside a vehicle), the owner reported that vehicle as not
// finished (refused/picked), AND the dose has no explicit adherence yet (null). This is
// the derived "unconfirmed" state the resurface reads (History row tag + the dose-detail
// note) and the completion card uses to sharpen its prompt — no new enum value or column
// needed (null adherence already counts as un-given toward compliance).
//
// An EXPLICIT adherence — INCLUDING 'given' — means the owner ANSWERED the prompt, so it
// is their call and is NOT in doubt: they may legitimately have pilled directly after the
// food refusal. We never re-open or auto-flip an answered dose (never-auto-flip; honoring
// the owner's own statement).
//
// DOCUMENTED RESIDUAL (sibling of G4, the "ate-around-the-pill" gap): a combo dose that
// auto-defaulted 'given' (vehicle finished/unrated at log time) and whose vehicle is
// marked refused/picked AFTERWARD is NOT re-flagged here, because a stored 'given' cannot
// be told apart from an explicit owner 'given' without an adherence-provenance field (a
// future schema PR). We err toward never-nagging an explicit answer; the creation-time
// path — the dominant combo flow, where the intake chips sit directly above the combo
// entry on the meal card — is fully covered. The read-time join means a dose CREATED
// in-doubt (null) self-heals if its vehicle rating changes either way.
export function isComboDoseInDoubt(params: {
  isCombo: boolean;
  vehicleIntake: string | null | undefined;
  adherence: string | null;
}): boolean {
  return (
    params.isCombo &&
    isVehicleNotFinished(params.vehicleIntake) &&
    params.adherence == null
  );
}

// CUL-382 — the same state read from the VEHICLE's side: is ANY dose given inside this
// meal still in doubt? Routed through `isComboDoseInDoubt` rather than restating it (one
// predicate, so the meal's tag and the dose's own note cannot disagree): a dose with no
// adherence answer, inside a vehicle reported not finished, is in doubt. The count is the
// paired doses with null adherence (`paired_dose_unrated_count`); the intake is the
// meal's own, read live so changing it on the meal's screen moves the tag at once.
export function isAnyPairedDoseInDoubt(params: {
  vehicleIntake: string | null | undefined;
  unratedDoseCount: number;
}): boolean {
  return (
    params.unratedDoseCount > 0 &&
    isComboDoseInDoubt({ isCombo: true, vehicleIntake: params.vehicleIntake, adherence: null })
  );
}

// The adherence-row line on a dose completion card (and the retroactive confirm sheet).
//
// THE RULE (B-172): we ASSERT only what the owner asserted, and ASK whenever the record
// is genuinely open. A logged dose already carries a state — the owner's affirmative tap
// pre-lights `given` — so a question underneath it ("Did Pixel take it?") makes the card
// ask something its own chips have already answered. The `pm-feature-review` catch: the
// header says "Logged together", the vehicle chip is lit, and then the card asks if it
// happened, so the owner taps nothing and the DOWNGRADE affordance — the whole safety
// point of the row — is easy to miss. Restating the state and naming the affordance
// ("tap to change") makes the correction path the readable thing on the card.
//
// The two branches that still ASK are the two where nothing has been asserted:
//   • inDoubt — a combo dose whose vehicle was refused/picked. Chips start unselected
//     (initialComboDoseAdherence → null) and the prompt sharpens to "still get it?",
//     acknowledging the food didn't go down. Never softened, never reassuring
//     (clinical-guardrails Pattern 2: no path to a reassuring verdict by construction).
//   • adherence null without that evidence — nothing to restate, so ask plainly.
//
// Restating is safe precisely because it is an ECHO of the owner's own tap, never an
// app-generated wellness claim: this line asserts nothing the lit chip beneath it does
// not already assert, and it changes no default. It is also adherence-DRIVEN rather than
// pinned to `given`, so during the 1500ms confirm hold after a downgrade the line follows
// the chips instead of contradicting them ("Pixel took it" over a lit `Missed`).
//
// nyx-voice: pet by name, specific over generic, no exclamation. `missed` is the one
// state that does NOT name the pet — AdherenceChipRow deliberately splits the pet-driven
// states (`refused`, `partial`) from the owner-driven `missed`, so blaming the pet for a
// dose the household forgot would be both wrong and unkind.
// Is this dose's `given` an APP DEFAULT set under uncertainty, rather than the owner's
// own statement? True only for a COMBO dose whose vehicle has NO intake rating yet.
//
// This is the gap adversarial review broke the first cut of B-172 on, and it is the
// CANONICAL flow, not an edge case: the intake chips and "+ Add a med given with this"
// sit on the same meal card, so an owner who hid the pill in the food taps combo at
// SERVING time — before the bowl has been touched and before intake can be rated
// honestly. `initialComboDoseAdherence(null)` then returns 'given' because there is no
// positive evidence the vehicle FAILED (correctly — it must not fabricate an in-doubt
// state either). But "the app had nothing to go on" is not "the owner said so", and in a
// combo, administration does not imply consumption — that asymmetry is the entire premise
// of PR B3. So this dose keeps the QUESTION.
//
// A refused/picked vehicle is deliberately NOT assumed: that dose reaches 'given' only
// by the owner explicitly answering the sharpened in-doubt prompt, which is the strongest
// assertion on this surface — re-asking there would resurrect the very "asks twice" defect
// B-172 exists to fix.
export function isGivenAssumed(params: {
  isCombo: boolean;
  vehicleIntake: string | null | undefined;
  adherence: string | null;
}): boolean {
  return params.isCombo && params.adherence === 'given' && params.vehicleIntake == null;
}

export function doseAdherencePrompt(params: {
  petName: string;
  inDoubt: boolean;
  adherence?: DoseAdherence | null;
  // From isGivenAssumed — the 'given' is the app's default under uncertainty, so there is
  // no owner assertion to restate and the honest form is still a question.
  givenIsAssumed?: boolean;
}): string {
  if (params.inDoubt) return `Did ${params.petName} still get it?`;
  if (params.givenIsAssumed) return `Did ${params.petName} take it?`;
  switch (params.adherence) {
    case 'given':   return `${params.petName} took it — tap to change.`;
    case 'partial': return `${params.petName} took part of it — tap to change.`;
    case 'missed':  return `This dose was missed — tap to change.`;
    case 'refused': return `${params.petName} refused it — tap to change.`;
    // No state to restate (adherence null, no not-finished evidence) → ask plainly.
    default:        return `Did ${params.petName} take it?`;
  }
}

// The faint reason sub-line under the sharpened card prompt, so the owner doesn't have
// to remember they marked the food refused on the (now-dismissed) meal card. States the
// fact plainly — the food (named in the card header) wasn't finished — which is what
// makes the "still get it?" ask legible. NEVER softens to "fussy"/"picky" and never
// reassures (clinical-guardrails Pattern 6/8); the food is "the food" (an object, not
// the pet, so nyx-voice Pattern 1's "the pet" ban doesn't apply).
export function comboInDoubtReason(params: { petName: string }): string {
  return `${params.petName} didn't finish the food.`;
}

// The calm RESURFACE note for an in-doubt combo dose, shown on the dose's detail screen
// with the adherence chips directly above it to resolve. Names the food when known
// (nyx-voice Pattern 2 — specific over generic). It NEVER reassures (no "probably
// fine"), never asserts the dose was given, and never softens the refusal to
// "picky"/"fussy" — it states the fact and asks the owner to resolve it
// (clinical-guardrails Pattern 6 / Pattern 8). The food fallback is "the food" (a thing,
// not the pet — Pattern 1's "the pet" ban doesn't apply to objects).
export function doseInDoubtNote(params: {
  petName: string;
  foodName: string | null | undefined;
}): string {
  const food = (params.foodName ?? '').trim();
  const vehicle = food.length > 0 ? food : 'the food';
  // Lead with the dose (the detail screen's subject), then the fact, then the ask —
  // the "which {pet} didn't finish" relative clause reads cleanly for both a named
  // food ("Churu, which Pixel didn't finish") and the fallback ("the food, which …").
  return `This dose was given in ${vehicle}, which ${params.petName} didn't finish — confirm above whether it still got in.`;
}

// The heads-up line atop the retroactive combo-confirm sheet (B-325) — shown when an
// owner adds a med to an ALREADY-logged meal/treat the pet didn't finish. Names the
// specific food (nyx-voice Pattern 2 — specific over generic), so the owner knows which
// not-finished vehicle we're asking about; falls back to "the food". Mirrors
// doseInDoubtNote's no-article vehicle handling. States the fact ONLY — never reassures,
// never softens the refusal to "picky"/"fussy" (clinical-guardrails Pattern 6/8); the
// food is "the food" (an object, so nyx-voice Pattern 1's "the pet" ban doesn't apply).
export function comboConfirmHeadsUp(params: {
  petName: string;
  foodName: string | null | undefined;
}): string {
  const food = (params.foodName ?? '').trim();
  const vehicle = food.length > 0 ? food : 'the food';
  return `${params.petName} didn't finish ${vehicle}.`;
}

// The terse rose state tag for an in-doubt dose on a scan surface (History row). Calm,
// never an alarm word; the row tag flags that the dose's adherence is unresolved, and
// the detail screen carries the full ask. A constant (not interpolated) so the History
// list stays cheap; kept here beside the logic it labels.
export const DOSE_IN_DOUBT_TAG = 'Unconfirmed';

// ── B-156 PR B4 — combo cross-link labels (History rows + detail screens) ───────
// A combo is TWO events (the dose + its vehicle meal/treat), cross-linked by
// paired_event_id — the G2 model: two independent, cross-linked instances, NEVER one
// merged row. To keep the owner's "one act" legible across those two History instances
// without merging them, each side shows a quiet, tappable cross-link to the other. These
// are PURE label builders so the load-bearing "drop the label cleanly when the other side
// is gone" rule — the soft-delete AC — is a tested function, not a render-time conditional
// that can rot. BOTH return null when there is nothing to point at, so the surface renders
// nothing (no dangling affordance to a removed or unhydrated event). Descriptive /
// navigational only — neither carries adherence or safety meaning (that's B3's coupling).

// Dose → vehicle ("Given with Churu"). The label under a dose given inside a meal/treat.
// Returns null when the vehicle's food name is absent — which is exactly the soft-deleted-
// vehicle case: getTimeline joins paired_food_name through `events … AND deleted_at IS NULL`,
// so removing the vehicle nulls the name and this drops the link cleanly (the dose survives,
// its link just no longer points at a meal gone from History). nyx-voice: plain, specific.
export function pairedVehicleLinkLabel(foodName: string | null | undefined): string | null {
  const food = (foodName ?? '').trim();
  return food.length > 0 ? `Given with ${food}` : null;
}

// Vehicle → dose ("Given with a Cetirizine dose"). The label on a meal/treat that carried
// co-logged dose(s). Names the single drug when there is exactly one; falls back to "a dose"
// when that dose's drug name hasn't hydrated locally; summarizes as a plain count for the
// rare N-doses-in-one-bowl case (B1 allows N doses per vehicle — no uniqueness on
// paired_event_id). Returns null when no NON-DELETED dose is paired, so a soft-deleted dose
// drops the link cleanly (the reverse join excludes it → count 0).
//
// Copy: deliberately mirrors pairedVehicleLinkLabel's "Given with …" so the two sides of one
// combo read as the SAME bidirectional relationship (Designer/pm-feature-review B4 call). The
// earlier "+ {drug} dose" shorthand (spec §10) was dropped because its leading "+" collided
// with B2b's "+ Add a med given with this" CREATE affordance — a navigation link must not read
// as an add action. nyx-voice: plain, specific, no exclamation.
export function pairedDoseLinkLabel(params: {
  count: number;
  drugName?: string | null;
}): string | null {
  if (params.count <= 0) return null;
  if (params.count === 1) {
    const drug = (params.drugName ?? '').trim();
    return drug.length > 0 ? `Given with a ${drug} dose` : 'Given with a dose';
  }
  return `Given with ${params.count} doses`;
}

// ── PR 6 detail/edit allow-list (app/medication/[id].tsx) ──────────────────────
// The medication_items columns the owner may edit on the detail screen, and the
// pure builder for the UPDATE payload. Extracted here — NOT inlined in the screen
// — so the ownership / privacy boundary is a TEST, not a comment (the same
// "invariant is a test" stance as initialStrengthConfirmed above, and
// clinical-guardrails Pattern 8). The builder's key set IS the allow-list:
//
//  • B-131 — `created_by_user_id` (and any ownership field) is NEVER writable.
//    migration 020's medication_items_update is `USING (auth.uid() =
//    created_by_user_id)` with NO `WITH CHECK`, so Postgres does not constrain the
//    post-update row — the ONLY thing preventing a row from being "given away" by
//    rewriting created_by_user_id is that the client never sends it. This builder
//    is that guarantee (pinned by medications.test.ts).
//  • B-122 — `notes` is globally-readable catalog free-text that outlives a B-039
//    hard delete, so it is deliberately NOT editable here (no pet/owner identity
//    into the shared catalog; identifying notes belong on the pet-scoped,
//    RLS-protected medications/medication_administrations rows).
//  • is_critical — owner-set critical classification is OUT OF SCOPE for v1 (spec
//    §10 / open sub-decision S2): it is a clinical, curated-match judgement that
//    gates the §6.3 missed-critical-dose escalation, derived at PR 9, never an
//    owner toggle. Omitted from the allow-list on purpose.
//  • photo_paths / ai_extraction_* — capture-path provenance; the photo is
//    replaced through a separate, explicit write, never this descriptive update.
export interface MedicationItemEdit {
  generic_name: string;
  brand_name: string | null;
  strength: string | null;
  form: string | null;
  default_route: string | null;
  is_prescription: boolean;
}

function trimOrNull(s: string | null): string | null {
  const t = (s ?? '').trim();
  return t.length > 0 ? t : null;
}

export function buildMedicationItemUpdate(edit: MedicationItemEdit): MedicationItemEdit {
  return {
    generic_name: edit.generic_name.trim(),
    brand_name: trimOrNull(edit.brand_name),
    strength: trimOrNull(edit.strength),
    form: edit.form,
    default_route: edit.default_route,
    is_prescription: edit.is_prescription,
  };
}

// Did anything the detail screen can edit actually change? Lets Save short-circuit
// to a plain back-navigation when nothing did (no needless write — mirrors
// food/[id].tsx). Compares the NORMALIZED payloads so a whitespace-only edit
// correctly reads as no change.
export function hasMedicationItemChanges(a: MedicationItemEdit, b: MedicationItemEdit): boolean {
  const na = buildMedicationItemUpdate(a);
  const nb = buildMedicationItemUpdate(b);
  return (
    na.generic_name !== nb.generic_name ||
    na.brand_name !== nb.brand_name ||
    na.strength !== nb.strength ||
    na.form !== nb.form ||
    na.default_route !== nb.default_route ||
    na.is_prescription !== nb.is_prescription
  );
}

// Save-button enabled state for the detail edit. generic_name is the required
// display key; strength needs NO confirm gate here (unlike capture §6.5) — a
// human typing a value on the edit screen IS the verification, and the detail
// screen has no AI re-extraction path that could smuggle an unverified strength
// past it.
export function canSaveMedicationItemEdit(edit: { generic_name: string }): boolean {
  return edit.generic_name.trim().length > 0;
}

// ── PR 7 regimen compliance (pet-profile "Current medications" card, §5.4) ─────
// The medication analog of the diet-trial compliance % in app/(tabs)/profile.tsx,
// extracted here as PURE, clock-free logic because it is CLINICALLY LOAD-BEARING:
// an adherence read feeds the owner's sense of whether their pet is being treated,
// and the §6 invariants forbid it from ever reassuring on absence. Pinning it in a
// unit test (not a screen) is the clinical-guardrails Pattern 8 stance — the
// never-reassure / never-"fussy" rules are assertions, not comments.
//
// Two safety decisions are baked in here, NOT in the spec's loose "doses logged ÷
// expected" phrasing (which, read literally, would count a logged *missed* dose as
// adherence and violate §6.1):
//
//   1. The numerator is ADMINISTERED doses (adherence='given') ONLY — never the
//      raw count of logged rows. A 'missed'/'refused'/'partial'/unrated dose is
//      NOT adherence. This makes the % under-read when an owner gives but doesn't
//      log a dose — the SAFE direction (§6.1: absence of a logged dose ≠ wellness;
//      we never assume an unlogged dose was given, and never over-reassure).
//   2. The denominator is EXPECTED doses — the dispensed TOTAL for a dose-denominated
//      course (target_duration_doses, B-618), else doses_per_day × elapsed days (§5.4).
//      Either way a regimen with zero logged doses is "not tracked" (percent=null),
//      never "0% = compliant" and never "100% = all good".
//
// A DOSE-denominated course ("#28, until gone") measures against its dispensed total,
// so a completed 28-of-28 course reads "100% given · 28 of 28" instead of the calendar
// pace running past the prescription ("28 of 36 · 78%") and contradicting the dose
// counter on the same card — the reported bug (see the targetDoses field comment). PRN/
// as-needed regimens (no doses_per_day AND no dose target) have no adherence
// denominator, so they report a dose COUNT and never a %.

export type DoseAdherence = 'given' | 'partial' | 'missed' | 'refused';

// Per-regimen counts of its dose-event children, bucketed by adherence. `unrated`
// is a logged dose with NULL adherence (rare — the one-tap path defaults 'given' —
// but a real state the wire mapper preserves; it counts as logged, never as given).
export interface AdherenceTally {
  given: number;
  partial: number;
  missed: number;
  refused: number;
  unrated: number;
}

export interface RegimenComplianceInput {
  // medications.doses_per_day — NULL = PRN/as-needed (no calendar compliance target).
  dosesPerDay: number | null;
  // Whole days the regimen has been running, ≥1 (caller derives from started_at,
  // mirroring the diet-trial card). Kept as a number so this stays clock-free.
  daysElapsed: number;
  tally: AdherenceTally;
  // B-618 — medications.target_duration_doses for a DOSE-denominated fixed course
  // ("#28, until gone"), or null/undefined for a days-/ongoing-/PRN-denominated one.
  // When set (> 0), it is the compliance DENOMINATOR: adherence is measured against
  // the DISPENSED COURSE TOTAL, never the calendar pace (doses_per_day × daysElapsed).
  // On a dose course the pace denominator keeps climbing past the prescribed total, so
  // an owner who had given all 28 prescribed doses ("Dose 28 of 28", course done) saw
  // "78% given · 28 of 36 doses" — behind, on the SAME card the counter calls complete
  // (the reported bug: those 8 "missing" doses were never prescribed). Re-basing to the
  // total makes the two lines agree AND keeps the line off the D3-punted "pace" framing:
  // it now reads "% of the prescribed course delivered", not "% of what you should have
  // given by now". The numerator is unchanged (given-only, the stricter rate — D1).
  targetDoses?: number | null;
}

export interface RegimenCompliance {
  isPrn: boolean;
  expectedDoses: number;     // doses_per_day × daysElapsed; 0 when PRN
  administeredDoses: number; // adherence='given' only (the conservative numerator)
  flaggedDoses: number;      // partial + missed + refused (the §6.2 attention bucket)
  loggedDoses: number;       // every administration considered (given+flagged+unrated)
  // null = not computable as a %: PRN, OR a scheduled regimen with nothing logged
  // yet. A null percent must render as "not tracked", NEVER as "compliant" (§6.1).
  percent: number | null;
}

// Whole days the regimen has been running, counting the start day as day 1.
//
// B-441 — this used to live inline in `app/(tabs)/profile.tsx` carrying the exact
// flaw B-421 removed from the diet-trial counter, and it is moved here so it is
// unit-testable and so the profile card and the Home strip (B-614) cannot drift
// apart. The old shape was:
//
//     const start = new Date(startedAt); start.setHours(0, 0, 0, 0);
//     ... Math.floor((today - start) / MS_PER_DAY) + 1
//
// which is wrong twice. `medications.started_at` is a date-only Postgres DATE, so
// `new Date('2026-07-31')` parses as UTC midnight and the subsequent floor to LOCAL
// midnight lands on the PREVIOUS local day for anyone behind UTC — every count one
// too high. And differencing two midnights in milliseconds loses a day across a DST
// transition, because a local day can be 23h or 25h.
//
// `localDayIndexOf` indexes a 'YYYY-MM-DD' verbatim and everything else by the
// calendar day it falls on, so neither failure is reachable.
//
// This is not cosmetic: the return value is the DENOMINATOR of
// `computeRegimenCompliance`, so an inflated day count understates adherence —
// which is the safe direction, but wrong, and it is what the clinical-guardrails
// copy on the profile card is computed from.
//
// Returns null on ANY unusable input — an unparseable `startedAt` or a non-finite
// `nowMs` — never NaN. Unreachable through the app
// (the column is a NOT NULL DATE), but the caller reports "unknown" rather than
// counting from a guessed day — the same contract `localDayIndexOf` states.
// `timeZone` mirrors the primitives' own optional zone and exists for the same
// reason: the day boundary is a parameter of this problem, not a constant. OMIT IT
// in the app — the device's zone IS the owner's midnight, and that is the production
// path. Stating it explicitly is what lets the zone cases be pinned by a test that
// does not have to mutate the process clock.
export function regimenDaysElapsed(
  startedAt: string,
  nowMs: number = Date.now(),
  timeZone?: string,
): number | null {
  // A 'YYYY-MM-DD' DATE is indexed verbatim (zone-independently); the zone applies
  // to `nowMs`, which is a real instant and does fall on different days by zone.
  const startIndex = localDayIndexOf(startedAt, timeZone);
  // BOTH inputs are checked, and `nowMs` is the one that matters going forward:
  // today's only caller takes the `Date.now()` default, but the B-614 Home strip
  // will pass an explicit instant, and a non-finite one would flow through
  // `Math.max(1, NaN)` to return NaN. NaN is worse than a wrong number here — the
  // render guard is `!= null`, and `NaN != null` is TRUE, so it would sail past the
  // check and print "Day NaN of 14". Matches `getDietTrialProgress`'s guard, which
  // is the parity this extraction exists to hold.
  if (startIndex === null || !Number.isFinite(nowMs)) return null;
  // ≥1: a regimen started today is on day 1, and a start date in the future (an
  // owner back-filling a prescription) counts as day 1 rather than day 0 or -3.
  return Math.max(1, localDayIndex(nowMs, timeZone) - startIndex + 1);
}

export function computeRegimenCompliance(input: RegimenComplianceInput): RegimenCompliance {
  const { dosesPerDay, daysElapsed, tally, targetDoses } = input;

  // B-618 — a positive target_duration_doses means the course is denominated in DOSES,
  // so its denominator is the dispensed TOTAL, not the calendar pace. A dose course
  // therefore always has a real denominator (even with no daily cadence), so it is never
  // "PRN" for compliance — a "#30, give as directed" course reports "N of 30", not a
  // bare count. Guard is `> 0` (not just `!= null`) so a corrupt/legacy 0 — the local
  // SQLite mirror does not enforce the server CHECK — falls back to the pace path rather
  // than a zero denominator (which the percent guard below nulls out anyway).
  const isDoseDenominated = targetDoses != null && targetDoses > 0;
  const isPrn = !isDoseDenominated && dosesPerDay == null;

  const administeredDoses = tally.given;
  const flaggedDoses = tally.partial + tally.missed + tally.refused;
  const loggedDoses = totalTally(tally); // === administeredDoses + flaggedDoses + unrated

  const safeDays = Math.max(1, Math.floor(daysElapsed));
  const expectedDoses = isDoseDenominated
    ? (targetDoses as number)
    : isPrn
      ? 0
      : Math.round((dosesPerDay as number) * safeDays);

  let percent: number | null = null;
  // Only a regimen with a real denominator AND at least one logged dose gets a %. Zero
  // logged doses → null → "not tracked" (never "0% = compliant"); PRN → null → show a
  // count. A dose course is never PRN, so it takes this branch as soon as one dose lands.
  if (!isPrn && expectedDoses > 0 && loggedDoses > 0) {
    percent = Math.round((administeredDoses / expectedDoses) * 100);
    // Clamp: an owner can log more 'given' doses than the denominator expects — extra
    // doses / same-day catch-up on the pace path, or administrations past a dose target;
    // a >100% adherence reads as nonsense.
    percent = Math.max(0, Math.min(100, percent));
  }

  return { isPrn, expectedDoses, administeredDoses, flaggedDoses, loggedDoses, percent };
}

// ── B-618 §4 — the ONE dose-count predicate for a fixed doses-denominated course ──
// "Dose {n} of {target}" (PR 4) where n = dosesTowardTarget(tally). There is exactly
// ONE definition of "does this administration advance the count", exported here, and
// every consumer reads it — the PR-4 profile card, B-394's forward projection, the
// vet report if it ever renders course targets. No surface re-derives it (D6 — the
// diet-trial §5.3 lesson, where a second, contradictory off-diet definition shipped
// and had to be re-based).
//
// D1 (PM-ratified 2026-07-31): the counter means THERAPY DELIVERED. `given` AND
// `partial` advance it — the same "administered = given + partial" the vet report
// already ships (render.ts). `refused` / `missed` / `unrated` (and the derived
// `unconfirmed`, which is stored as `unrated`) NEVER advance it; they stay visible
// through regimenFlagLine, so a refused tail can never let a course read as complete
// and Sam's bottle number stays honest.
//
// DELIBERATELY NOT the compliance numerator. computeRegimenCompliance.administeredDoses
// is `given` ONLY — a stricter *rate* statistic (D1) — so the two disagree by exactly
// `tally.partial`, on purpose: a partial dose is therapy delivered toward the bottle
// (it counts here) but is not a cleanly-given dose for the adherence rate (it does not
// count there). They answer two different questions and MUST NOT be reconciled. The §4
// test pins the exact-`partial` gap so a future "make these consistent" edit trips a
// red test and reads this comment before changing either.
//
// The count follows the record: a soft-deleted dose event has already fallen out of
// the tally at the query layer (attributeDosesToRegimens skips deleted_at), so deleting
// a mislogged dose correctly decrements the count. That is a property, not a bug — §4
// asserts it.
export function dosesTowardTarget(tally: AdherenceTally): number {
  return tally.given + tally.partial;
}

// Every logged administration, whatever its adherence — the count of dose EVENTS behind a
// tally (distinct from dosesTowardTarget, which is delivered = given + partial). The ONE
// definition of "how many doses were logged"; computeRegimenCompliance.loggedDoses and the
// med-history doorway gate both read it rather than re-summing the five buckets (the H4 /
// §5.3 one-predicate rule — a second inline sum is a bucket the next AdherenceTally field
// would silently miss).
export function totalTally(tally: AdherenceTally): number {
  return tally.given + tally.partial + tally.missed + tally.refused + tally.unrated;
}

// ── B-618 §6 — the profile card's dose-course progress (PR 4) ────────────────────
// The one place the "Dose {n} of {target}" line + its bar are formatted, so the line
// and the bar always state the same n (the diet-trial bar lesson: never bind a bar to
// one number and label it with another). `count` reads dosesTowardTarget — it does NOT
// re-derive the D6 predicate.
//
// D7 (Dr. Chen, non-negotiable): reaching the target renders NO completion or stop
// language. At n == target the line is "Dose 28 of 28" with a full bar — no checkmark,
// no "complete", no dismissal, no path to a stop instruction (end-of-course is the
// vet's call; `status` stays the only lifecycle authority). This helper can emit no
// such word by construction — read the two format strings below and keep it that way.
//
// Past-target (n > target): extra administrations are EVIDENCE and are never hidden.
// The rule is cap-the-bar / disclose-the-extras / render-no-error — the line switches
// to "28 of 28 doses · 2 more logged" (barFraction clamped to 1), never falls back to
// "Started …" the way the days path must ("Day 30 of 7" is nonsense; "28 of 28" is
// still true), and never renders an error state for a course an owner is still on.
export interface DoseCourseProgress {
  count: number;          // dosesTowardTarget(tally) — therapy delivered (D1)
  target: number;         // medications.target_duration_doses (> 0, DB-checked)
  line: string;           // "Dose {n} of {target}" | "{t} of {t} doses · {x} more logged"
  barFraction: number;    // min(count / target, 1), in [0, 1] — the bar width
  pastTarget: boolean;    // count > target — extras are being disclosed
  /** B-643: NOTHING has been logged on this course — not given, not refused, not
   *  unrated. The line is the designed forward-looking zero state, and the render
   *  site suppresses the compliance line's "No doses logged yet" (the same fact
   *  twice on a freshly-added regimen). Deliberately NOT `count === 0`: a course
   *  of 14 refusals also has count 0, and it keeps the plain "Dose 0 of 14" —
   *  a warm "log the first" line over a refusal record is one of the four things
   *  the med surfaces must never say (med-strip spec §6). */
  fresh: boolean;
  /** B-642 / B-719: count has reached (or passed) the target, so the bar is full —
   *  a full bar reads as "done", the early-stop risk D7 addresses. B-642 met it with a
   *  passive "vet's call" note; B-719 replaces that note with the confirm-in-the-loop
   *  finish prompt (courseReachedPlannedEnd reads this flag as the DOSE trigger). D7
   *  still holds: this helper emits no completion or stop word. */
  atTarget: boolean;
}

// Callers pass a POSITIVE target (the DB CHECK guarantees `target_duration_doses > 0`,
// and the profile card gates on `> 0` so a corrupt local row degrades to the ongoing
// path rather than rendering "Dose n of 0"). barFraction still guards `target > 0`
// defensively for the exported B-394 consumer.
export function doseCourseProgress(tally: AdherenceTally, target: number): DoseCourseProgress {
  const count = dosesTowardTarget(tally);
  const pastTarget = count > target;
  const atTarget = count >= target;
  const fresh =
    tally.given + tally.partial + tally.missed + tally.refused + tally.unrated === 0;
  const barFraction = target > 0 ? Math.min(count / target, 1) : 0;
  // The fresh zero state is a designed empty state (Principle 5), not a countdown
  // label (B-643): forward-looking, names the course, points at the one action the
  // card already carries. It survives D7's scan — no completion or stop word here.
  const line = pastTarget
    ? `${target} of ${target} ${target === 1 ? 'dose' : 'doses'} · ${count - target} more logged`
    : fresh
      ? target === 1
        ? '1 dose ahead — log it when you give it'
        : `${target} doses ahead — log the first when you give it`
      : `Dose ${count} of ${target}`;
  return { count, target, line, barFraction, pastTarget, fresh, atTarget };
}

// ── B-719 — has an ACTIVE course reached its planned end? ─────────────────────
// The ONE predicate behind the confirm-in-the-loop finish prompt on the profile
// "Current medications" card (docs/culprit-med-course-end-mockups.html). A course
// with a defined end — a dose count OR a day span — reaches it, and the card then
// offers a calm "Is this course finished?" affordance. It NEVER auto-ends (H1/B-422 —
// an ending comes only from the owner's End action) and the copy NEVER asserts
// completion (D7); this predicate only decides WHEN the offer appears.
//
// Extracted here — pure, unit-tested, read by buildRegimenDisplay — for the same
// reason every other course predicate in this module is: a "reached its end" read that
// drives an owner-facing action must be pinned by a test, never re-derived per surface
// (the diet-trial §5.3 one-predicate lesson). It COMPOSES the two existing definitions
// rather than restating them: DoseCourseProgress.atTarget for the dose trigger, and
// regimenDaysElapsed (passed in as daysElapsed) for the day trigger.
//
// THE DOSE-vs-DAY THRESHOLD ASYMMETRY IS DELIBERATE and load-bearing:
//   • Dose course: reached when count >= target (atTarget, INCLUSIVE). Delivering the
//     target-th dose completes an N-dose course — a 1-dose course is done the instant
//     its single dose is given.
//   • Day course: reached when daysElapsed > target (STRICTLY past). regimenDaysElapsed
//     counts the start day as day 1, so the full prescribed span has elapsed only AFTER
//     the last day passes: a 14-day course finishes when day 15 arrives, not on day 14.
//     A `>=` here would fire "Is this course finished?" on the START day of a 1-day
//     course (daysElapsed 1) and would make the day lede ("the 14 days are up") FALSE on
//     day 14 — the day isn't up until it's over. That is why the day trigger is strict
//     and the dose trigger is not; the 1-day course is the proof the two must differ.
//
// A null daysElapsed (unparseable start date, B-441) is NEVER reached — the app must not
// guess an ending. Only status 'active' is prompted: a 'completed' course has already
// left the Current list, and no other status is "running toward an end".
export type CourseEndDenomination = 'doses' | 'days';

export interface PlannedEndState {
  reached: boolean;
  // Which trigger fired, for the denomination-specific lede; null when not reached.
  denomination: CourseEndDenomination | null;
}

const COURSE_NOT_ENDED: PlannedEndState = { reached: false, denomination: null };

export function courseReachedPlannedEnd(input: {
  status: string;
  // reg.doseCourse — non-null iff the course is dose-denominated (target_duration_doses
  // set); carries atTarget, the one dose-count predicate. Never re-derived here.
  doseCourse: DoseCourseProgress | null;
  targetDurationDays: number | null;
  // regimenDaysElapsed(started_at) — start day = day 1; null when the start did not parse.
  daysElapsed: number | null;
}): PlannedEndState {
  if (input.status !== 'active') return COURSE_NOT_ENDED;

  // Dose-denominated wins outright when present. Exactly one denomination is ever set
  // (the medications_one_duration_denomination CHECK); were a corrupt local row to carry
  // both, the dose course is the more specific signal. Reached iff therapy delivered has
  // met the dispensed target.
  if (input.doseCourse) {
    return input.doseCourse.atTarget
      ? { reached: true, denomination: 'doses' }
      : COURSE_NOT_ENDED;
  }

  // Day-denominated: STRICTLY past the planned span (see the asymmetry note above).
  if (input.targetDurationDays != null && input.targetDurationDays > 0) {
    return input.daysElapsed != null && input.daysElapsed > input.targetDurationDays
      ? { reached: true, denomination: 'days' }
      : COURSE_NOT_ENDED;
  }

  // Ongoing / PRN — no defined end, so nothing to confirm (mock State 4).
  return COURSE_NOT_ENDED;
}

// B-719 — the finish-prompt copy. A short FACT lede per denomination, then the shared
// question, a vet-deferral hedge, and the action. The lede states the RECORD/CALENDAR
// fact and never the pet's wellness (clinical-guardrails):
//   • The DOSE lede says the prescribed doses are all LOGGED — never "has had"/"given".
//     dosesTowardTarget counts `partial` (§4/D1), so a course reaches its target WITH
//     partial doses in the count; "has had all N doses" would overstate delivery (worst
//     case given=0/partial=30/target=28 → "had all 28" when none were fully given), and
//     the prompt text renders MORE prominently than the flag line that would correct it.
//     "are all logged" is true regardless of the given/partial split (adversarial-reviewer
//     B-719, finding ③).
//   • The DAY lede speaks only to the calendar, so it stays true even when doses were
//     missed — it must never imply full compliance (the misses show on the flag/compliance
//     line, never here).
// nyx-voice: pet by name on the dose lede, specific over generic, no exclamation.
//
// THE HEDGE IS LOAD-BEARING, not decoration (adversarial-reviewer B-719, finding ④).
// B-642's note ("when the course ends is your vet's call") existed to stop a full bar
// reading as "stop now"; the PM's first call was to drop it as redundant with the dosing
// schedule. The adversarial pass found the exception that reopens it: on a course the app
// CANNOT tell apart from a simple one — a prednisolone that must be TAPERED, an antibiotic
// to "finish till the recheck" — the prescribed span's end is NOT "stop", so an un-hedged
// "Is this course finished?" nudges an abrupt stop that can harm. So a short vet-deferral
// is kept beside the question. Exact wording is a PM / Dr. Chen call (session record
// 2026-08-06); these constants are the one edit point.
export const COURSE_END_PROMPT_QUESTION = 'Is this course finished?';
export const COURSE_END_PROMPT_HEDGE = 'Your vet has the final say.';
export const COURSE_END_PROMPT_ACTION = 'Mark as finished';

export function courseEndPromptLede(params: {
  denomination: CourseEndDenomination;
  petName: string;
  targetDoses: number | null;
  targetDays: number | null;
}): string {
  if (params.denomination === 'doses') {
    const n = params.targetDoses ?? 0;
    // "are all logged", never "has had all" — the record framing is true whether the
    // target was reached with given or partial doses (see the header note, finding ③).
    return n === 1
      ? `${params.petName}'s dose is logged.`
      : `${params.petName}'s ${n} doses are all logged.`;
  }
  const d = params.targetDays ?? 0;
  return d === 1
    ? 'The day for this course is up.'
    : `The ${d} days for this course are up.`;
}

// ── Dose → regimen attribution (compliance counting) ───────────────────────────
// The Current-medications card counts a regimen's doses by matching on
// medication_item_id within the regimen's window — NOT on medication_id. The
// one-tap log path writes medication_id = NULL (doses are regimen-unlinked, B-135),
// so a medication_id join counted ZERO and every regimen read "no doses logged yet"
// despite real doses (the bug the PM hit). Pure + unit-tested here because a silent
// zero-count is exactly the load-bearing miscount a test must pin.

export interface RegimenWindow {
  id: string;
  medication_item_id: string | null;
  started_at: string;       // DATE; inclusive lower bound for a dose's occurred_at
  ended_at: string | null;  // DATE or null (open-ended); inclusive upper bound
}

export interface AttributableDose {
  // The explicit regimen link (B-153/B-154). When set, it is AUTHORITATIVE — the
  // dose was logged against this regimen, so it is attributed directly and never
  // re-matched by drug/window. NULL = a legacy/unlinked one-tap dose → fall back to
  // the item+window match below.
  medication_id: string | null;
  medication_item_id: string | null;
  adherence: string | null;
  deleted_at: string | null; // parent event's soft-delete → not counted
  occurred_at: string;       // parent event timestamp (window test)
}

// The PostgREST row shape when a dose is read with its parent event embedded by the
// DISAMBIGUATED FK — `events!medication_administrations_event_id_fkey(deleted_at,
// occurred_at)` — for the soft-delete flag + timestamp attribution needs. The FK name
// is required because migration 023 added a SECOND medication_administrations→events FK
// (paired_event_id), so a bare `events(...)` embed is ambiguous (PGRST201, B-196).
export interface DoseEmbedRow {
  medication_id: string | null;
  medication_item_id: string | null;
  adherence: string | null;
  // supabase-js surfaces a to-one embed as EITHER an object OR a 1-element array.
  events:
    | { deleted_at: string | null; occurred_at: string }
    | { deleted_at: string | null; occurred_at: string }[]
    | null;
}

// Map embedded dose rows to `AttributableDose[]`, flattening the object-or-array embed
// and lifting the parent event's soft-delete + timestamp onto the dose. Shared by every
// screen that reads doses for attribution (the profile's Current + Past medication
// loaders) so the embed-shape handling — the exact class of bug B-196 was — lives in ONE
// place. A missing embed (unreachable with the non-null event_id FK) yields
// occurred_at = '' (ordered out by attribution, ignored by the tally), never a throw.
export function mapDoseRowsToAttributable(rows: DoseEmbedRow[] | null | undefined): AttributableDose[] {
  return (rows ?? []).map((d) => {
    const ev = Array.isArray(d.events) ? d.events[0] : d.events;
    return {
      medication_id: d.medication_id,
      medication_item_id: d.medication_item_id,
      adherence: d.adherence,
      deleted_at: ev?.deleted_at ?? null,
      occurred_at: ev?.occurred_at ?? '',
    };
  });
}

// A dose's calendar day and a regimen's DATE bounds, as epoch-day indexes in ONE frame.
//
// `occurred_at` is a UTC instant; `started_at` / `ended_at` are Postgres DATEs standing for the
// OWNER'S calendar days. The comparison has to happen in the owner's frame, so the dose is
// indexed by the day it falls on in `timeZone` and each bound is indexed verbatim
// (`localDayIndexOf` reads a 'YYYY-MM-DD' as the calendar day it names, never as UTC midnight).
//
// Two bugs lived here, one inside the other:
//   • CUL-976, a string-WIDTH bug: `occurred_at > ended_at` compared a full instant against a bare
//     date, so every dose on a course's final day sorted after the end and was dropped, in every
//     zone. Indexing both sides makes the bounds symmetric and inclusive.
//   • CUL-991, a FRAME bug: the CUL-976 fix sliced the instant's first ten characters, which is
//     its UTC day. Behind UTC an evening dose read one day LATE (a 21:00 New York dose on the
//     final day left its own course and surfaced as a phantom "no regimen configured" line);
//     ahead of UTC a morning dose read one day EARLY.
//
// `timeZone` follows `localDayIndex`: OMIT IT in the app, where the device's zone is the owner's
// midnight and every other day key on screen is device-local; an Edge Function has no device
// clock and passes the zone its own day keys use (`user_profiles.timezone`, UTC fallback). The
// B-514 non-UTC jest job cannot see this class on its own — the fixtures that do are instants
// whose UTC day differs from their local day, under an explicit zone (`medications.test.ts`).
//
// Null means "no usable day": an absent or unparseable instant, or a malformed bound. A dose
// with no day matches no window and stays unattributed, exactly as the empty-string instant did.
function doseDayIndex(occurredAt: string, timeZone: string | undefined): number | null {
  return occurredAt ? localDayIndexOf(occurredAt, timeZone) : null;
}

function bucketAdherence(t: AdherenceTally, adherence: string | null): void {
  switch (adherence) {
    case 'given': t.given++; break;
    case 'partial': t.partial++; break;
    case 'missed': t.missed++; break;
    case 'refused': t.refused++; break;
    default: t.unrated++; break; // NULL = logged-but-unrated (never counts as given)
  }
}

export function emptyTally(): AdherenceTally {
  return { given: 0, partial: 0, missed: 0, refused: 0, unrated: 0 };
}

// Bucket a bare list of doses into an AdherenceTally, using the SAME `bucketAdherence`
// switch the attribution pass uses — so a consumer that already knows which doses
// belong together (an orphan drug group in lib/medicationHistory) never re-implements
// the given/partial/missed/refused/unrated bucketing and can never drift from it. The
// count on top of this stays `dosesTowardTarget` (the one dose-count predicate). Only
// `adherence` is read, so a caller may pass any dose-shaped rows.
export function tallyDoses(doses: readonly { adherence: string | null }[]): AdherenceTally {
  const t = emptyTally();
  for (const d of doses) bucketAdherence(t, d.adherence);
  return t;
}

// Tally each regimen's doses in two passes of precedence:
//
//   1. EXPLICIT LINK (B-153/B-154). A dose carrying a medication_id is attributed
//      straight to that regimen — the owner logged it against that regimen (via the
//      one-tap path's active-regimen resolver or the "Log a dose" card affordance),
//      so the link is authoritative and is NEVER re-matched by drug/window. This is
//      the only path that lets a FREE-TEXT regimen (medication_item_id NULL) ever
//      accumulate doses — the residual gap the item+window match structurally can't
//      close, and the bug the PM hit ("No doses logged yet" forever). A dose linked
//      to a regimen not in this set (e.g. an ended one) counts toward nothing here,
//      rather than being silently reassigned to a different active regimen.
//
//   2. ITEM + WINDOW FALLBACK (legacy/unlinked one-tap doses, pre-B-153). Attribute
//      to the regimen for the SAME drug (medication_item_id) that was in effect when
//      it occurred: started on/before it, not past its end, both bounds inclusive and
//      compared on the owner's calendar day (`doseDayIndex`, CUL-976 / CUL-991). With the usual
//      one-active-regimen-per-drug this is a direct match; if two regimens share a
//      drug, the most-recently-started in-window one wins, so a dose is never
//      double-counted. An ad-hoc dose with no item id and no link never matches.
// The full result of one attribution pass. `attributeDosesToRegimens` returns only
// `tallies` (its historical contract, unchanged); `attributeDoses` exposes the whole
// partition so a course-grain consumer (lib/medicationHistory, B-140) can read the
// SAME single attribution decision rather than re-deriving a second, drift-prone one
// (the diet-trial §5.3 "one predicate" lesson — a rival off-diet definition shipped
// there and had to be re-based). The three fields together partition every NON-deleted
// dose exactly once:
//   • tallies      — per-regimen AdherenceTally (id → tally); the count feeds dosesTowardTarget.
//   • grouped      — the actual attributed doses per regimen (id → doses), so a consumer
//                    can read a regimen's first/last dose without re-running the match.
//   • unattributed — every live dose that matched NO regimen: an ad-hoc dose (no drug
//                    identity), a drug with no in-window regimen, or a dose linked to a
//                    regimen absent from `regimens`. Surfaced, never dropped — the report's
//                    §3.8 orphan-dose stance ("nothing logged is silently lost").
// Soft-deleted doses appear in none of the three (their event is gone).
export interface DoseAttribution {
  tallies: Map<string, AdherenceTally>;
  grouped: Map<string, AttributableDose[]>;
  unattributed: AttributableDose[];
}

// The ONE attribution pass. Same two-precedence logic as before (explicit link, then
// item+window fallback), now also recording which doses landed where. `attributeDoses`
// is the primitive; `attributeDosesToRegimens` is the thin tally-only accessor every
// existing caller already uses — its returned Map is byte-for-byte what it always was,
// because the added `grouped`/`unattributed` bookkeeping never touches `tallies`.
export function attributeDoses(
  regimens: RegimenWindow[],
  doses: AttributableDose[],
  timeZone?: string,
): DoseAttribution {
  const tallies = new Map<string, AdherenceTally>(regimens.map((r) => [r.id, emptyTally()]));
  const grouped = new Map<string, AttributableDose[]>(regimens.map((r) => [r.id, []]));
  const unattributed: AttributableDose[] = [];
  // Each window's bounds as day indexes, once. A bound that will not index (a malformed DATE, or
  // Ask's absent start) is `null` and its regimen holds no window; an explicit link still reaches it.
  const bounds = new Map(regimens.map((r) => [r.id, {
    start: localDayIndexOf(r.started_at, timeZone),
    end: r.ended_at ? localDayIndexOf(r.ended_at, timeZone) : undefined,
  }]));

  for (const d of doses) {
    if (d.deleted_at) continue; // soft-deleted dose — its event is gone

    // 1. Explicit regimen link wins outright.
    if (d.medication_id) {
      const t = tallies.get(d.medication_id);
      if (t) {
        bucketAdherence(t, d.adherence);
        grouped.get(d.medication_id)!.push(d);
      } else {
        // Linked to a regimen NOT in this set (an ended one the caller didn't pass, or a
        // hard-deleted row). It counts toward nothing here (no silent reassignment — the
        // B-153 test pins that), but it is surfaced as an orphan of its own drug rather
        // than dropped, so a course-grain reader never loses a logged dose.
        unattributed.push(d);
      }
      continue;
    }

    // 2. Unlinked dose → match by the same drug, in-window.
    if (!d.medication_item_id) {
      unattributed.push(d); // ad-hoc dose, no drug identity to match → its own group
      continue;
    }
    const doseDay = doseDayIndex(d.occurred_at, timeZone);
    if (doseDay === null) {
      unattributed.push(d); // no usable day → no window can hold it; surfaced, never dropped
      continue;
    }
    let best: RegimenWindow | null = null;
    let bestStart = -Infinity;
    for (const reg of regimens) {
      if (reg.medication_item_id !== d.medication_item_id) continue;
      const { start, end } = bounds.get(reg.id)!;
      if (start === null || doseDay < start) continue;                // before this regimen began
      if (end !== undefined && (end === null || doseDay > end)) continue; // after it ended (INCLUSIVE)
      if (!best || start > bestStart) {
        best = reg;
        bestStart = start;
      }
    }
    if (!best) {
      unattributed.push(d); // no regimen for this drug in-window → orphan
      continue;
    }
    const t = tallies.get(best.id);
    // best.id came from `regimens`, which seeded both maps, so `t` is always present;
    // the guard mirrors the original and keeps the types honest.
    if (t) {
      bucketAdherence(t, d.adherence);
      grouped.get(best.id)!.push(d);
    }
  }

  return { tallies, grouped, unattributed };
}

export function attributeDosesToRegimens(
  regimens: RegimenWindow[],
  doses: AttributableDose[],
  timeZone?: string,
): Map<string, AdherenceTally> {
  return attributeDoses(regimens, doses, timeZone).tallies;
}

// Headline adherence line for a regimen card. FACTUAL only — counts and a plain
// "given", never an evaluation ("great", "on track", "doing well"): a wellness
// verdict on adherence is the forbidden n=1 reassurance (§6.1). nyx-voice: no
// exclamation marks, specific over generic.
export function regimenComplianceLine(c: RegimenCompliance): string {
  if (c.isPrn) {
    if (c.loggedDoses === 0) return 'No doses logged yet';
    return c.loggedDoses === 1 ? '1 dose logged' : `${c.loggedDoses} doses logged`;
  }
  if (c.percent == null) {
    // Scheduled regimen, nothing logged. "Not tracked", never "compliant"/"0% fine".
    return 'No doses logged yet';
  }
  // Over-logged (more given doses than the elapsed-days estimate expects — extra
  // taps, same-day catch-up, or a genuine double-dose): "5 of 2 doses" reads broken,
  // so drop the "of N". This is NOT a double-dose flag — detecting that needs
  // per-dose interval timing this card's count-only tally doesn't carry (spec §6.4,
  // deferred to a timestamp-bearing PR). The clamp keeps percent at 100, never 250.
  if (c.administeredDoses > c.expectedDoses) {
    const n = c.administeredDoses;
    return `${c.percent}% given · ${n} ${n === 1 ? 'dose' : 'doses'} logged`;
  }
  return `${c.percent}% given · ${c.administeredDoses} of ${c.expectedDoses} doses`;
}

// The attention line when doses were logged as anything other than cleanly given.
// Returns null when there is nothing to flag. Splits the two clinically-distinct
// buckets per §6.2: refused/partial is a possible DISEASE signal (a pet too
// nauseated or in too much pain to take a pill) → it points to the vet and is NEVER
// softened to "fussy"/"picky"/"stubborn"; a pure owner-skip ('missed') is an
// adherence gap, surfaced plainly without escalation (critical-drug escalation is
// PR 9's curated-match job, not this card's). One calm line, clinical-guardrails.
export function regimenFlagLine(tally: AdherenceTally): string | null {
  const notTaken = tally.refused + tally.partial; // pet didn't (fully) take it
  const missed = tally.missed;                    // owner skipped
  const parts: string[] = [];
  if (notTaken > 0) {
    parts.push(`${notTaken} ${notTaken === 1 ? 'dose' : 'doses'} not fully taken`);
  }
  if (missed > 0) {
    parts.push(`${missed} missed`);
  }
  if (parts.length === 0) return null;
  // refused/partial leans on a health signal → route to the vet, never to "fussy".
  const tail = notTaken > 0 ? ' — worth a word with your vet' : '';
  return parts.join(', ') + tail;
}

// ── PR 7 regimen-setup payload (AddMedicationModal → medications insert/update) ──
// Pure builder + validity check for the regimen write, mirroring the food-model's
// "configure the structured fields ONCE" stance (§3). Extracted so the trimming /
// null-coercion of the many optional fields is testable and one screen can't drift
// from another. NOTE: this builds the COLUMN payload only; pet_id is added by the
// caller from the ACTIVE pet (never from free input) and the write is RLS-gated by
// medications_owner (B-123 — caller-ownership is re-validated by RLS on every
// INSERT/UPDATE; PR 7 has no service-role write path to confuse).

export interface RegimenFormValues {
  drugName: string;
  medicationItemId: string | null; // linked library drug, or null for free-text
  doseAmount: string;
  route: string | null;
  dosesPerDay: number | null;      // null = PRN/as-needed
  scheduleNotes: string;
  indication: string;
  prescribedBy: string;
  startedAt: string;               // 'YYYY-MM-DD'
  // B-618 — exactly ONE of these is ever non-null (the entry form's job, §5/PR 3;
  // the DB's medications_one_duration_denomination CHECK is the backstop). Both
  // null = ongoing. This builder is a pure forwarder — it does not enforce the
  // exclusion, mirroring how it already trusts the form for medicationItemId.
  targetDurationDays: number | null;
  targetDurationDoses: number | null;
}

// The medications columns a regimen write sets. Deliberately omits status/ended_at
// (lifecycle, set by the create default 'active' and the End action) and the
// server-managed id/created_at/updated_at.
export interface RegimenWritePayload {
  medication_item_id: string | null;
  drug_name: string;
  dose_amount: string | null;
  route: string | null;
  doses_per_day: number | null;
  schedule_notes: string | null;
  indication: string | null;
  prescribed_by: string | null;
  started_at: string;
  target_duration_days: number | null;
  target_duration_doses: number | null; // B-618 — the doses-denominated sibling (migration 049)
}

export function buildRegimenPayload(v: RegimenFormValues): RegimenWritePayload {
  return {
    // medication_item_id only when the typed name still matches the linked library
    // drug (the modal unlinks on edit), so a free-text name never carries a stale id.
    medication_item_id: v.medicationItemId,
    drug_name: v.drugName.trim(),
    dose_amount: trimOrNull(v.doseAmount),
    route: v.route,
    doses_per_day: v.dosesPerDay,
    schedule_notes: trimOrNull(v.scheduleNotes),
    indication: trimOrNull(v.indication),
    prescribed_by: trimOrNull(v.prescribedBy),
    started_at: v.startedAt,
    // B-618 — both forwarded verbatim; the form guarantees at most one is set.
    target_duration_days: v.targetDurationDays,
    target_duration_doses: v.targetDurationDoses,
  };
}

// drug_name is the required display/report key (medications.drug_name is NOT NULL,
// and the vet report §7 must always name the drug). Everything else is optional.
export function canSaveRegimen(v: { drugName: string }): boolean {
  return v.drugName.trim().length > 0;
}

// ── B-618 §5 — the entry form's course-length → the two denomination columns ─────
// AddMedicationModal's course-length controls are a mode (Ongoing / Set an end), a
// unit (days / doses), and a raw number field. This resolves them to the exactly-one-
// denomination write. Extracted here — not inlined in formValues() — so the two
// load-bearing rules are pinned by a unit test rather than living as modal-local
// state assembly (the same "invariant is a test, not a comment" stance the rest of
// this module takes):
//
//   1. AT MOST ONE denomination is non-null. Both columns branch on the SAME `unit`,
//      so a two-unit row is UNREPRESENTABLE from this form — the client half of the
//      DB's medications_one_duration_denomination CHECK, satisfied by construction
//      (the CHECK is the backstop, never the thing the owner trips).
//   2. A BLANK / ZERO / non-integer field, or an Ongoing course, writes BOTH null —
//      "Set an end" with no number never fakes a course (the same rule the pre-B-618
//      target_duration_days path already enforced). Only a positive integer counts.
//
// The field text is digit-stripped upstream (onChangeText), so `value` is digits or
// empty; parseInt('') → NaN → Number.isFinite false → null, and '0' → 0 → not >0 →
// null. Nothing else here needs to know about days vs doses — the unit only picks
// which column the single resolved number lands in.
export function resolveDurationColumns(params: {
  mode: 'ongoing' | 'fixed';
  unit: 'days' | 'doses';
  value: string;
}): { target_duration_days: number | null; target_duration_doses: number | null } {
  const parsed = parseInt(params.value, 10);
  const n =
    params.mode === 'fixed' && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  return {
    target_duration_days: n != null && params.unit === 'days' ? n : null,
    target_duration_doses: n != null && params.unit === 'doses' ? n : null,
  };
}

// ── PR 8 double-dose detection (§6.4 "a double-dose is a flag, not normalized") ──
// B-135. The PR 7 compliance card counts adherence BUCKETS only (AdherenceTally, no
// per-dose times), so it structurally can't see two doses landing too close together;
// PR 8 is the first surface with the per-dose events.occurred_at this needs. Pure and
// clock-free so the safety invariant ("never silently normalize a double dose") is
// pinned by a unit test, not by which screen happens to compute it (the
// clinical-guardrails Pattern 8 stance — the invariant is a test, not a comment).
//
// Two design decisions, both clinically load-bearing:
//   1. The match key is the DRUG (medication_item_id), NOT the regimen. One-tap doses
//      are ad-hoc (medication_id NULL) today, so same-drug is the only reliable group —
//      and two given doses of the same drug close together is the real concern whether
//      or not a regimen was ever set up. (Regimen-keyed matching is a PR 9 refinement,
//      once dose-logging links a regimen.)
//   2. Only two 'given' doses count. A missed/refused/partial/unrated dose near a given
//      one is NOT an over-dose, and downgrading the focal dose on the detail screen must
//      clear the flag — so the focal dose must be 'given' for the check to fire.

// Conservative bounds on the window. The adversarial review of the first cut
// (half-the-interval, uncapped) BROKE it on over-firing: real owners cluster q8h/q12h
// doses into waking hours (a "with breakfast / with dinner" BID pair is often 5–7h
// apart, not 12h), so a legitimate, on-schedule early dose lands inside half the
// interval and trips the flag — the alarm-fatigue failure that trains owners to
// ignore the very signal it exists to raise. The reviewer's recommended shape is
// schedule-relative with a clinical CAP and FLOOR, applied here:
//   • CAP (2h) sits below the tightest legitimately-early scheduled gap we saw
//     (~3h on a compressed q6h day), so a normal early dose never fires.
//   • FLOOR (1h) keeps an ultra-dense (>q6h) schedule from narrowing so far it
//     misses a clear repeat.
// The deliberate, DOCUMENTED tradeoff: a wide-gap double on a SPARSE schedule (a
// once-daily drug given twice ~6h apart) is NOT flagged — catching it needs a window
// wide enough to re-introduce the over-fire on tighter schedules, which requires
// reliable per-regimen schedule data (PR 9's regimen-linked doses + a Dr. Chen
// window-shape call; logged on B-135). Under-firing is the SAFE direction here: it is
// silence, never a false "all clear" (§6.1 — absence of a flag is never reassurance).
export const DOUBLE_DOSE_WINDOW_CAP_HOURS = 2;
export const DOUBLE_DOSE_WINDOW_FLOOR_HOURS = 1;
// The window with no schedule to derive one from (PRN, or no active regimen hydrated
// locally yet) — the conservative cap. A named constant so Dr. Chen / the PM can tune
// it without hunting through the detector.
export const DEFAULT_DOUBLE_DOSE_WINDOW_HOURS = DOUBLE_DOSE_WINDOW_CAP_HOURS;

// Derive the "too close" window (hours) from a regimen's doses_per_day: HALF the
// scheduled interval (24/dpd), clamped to [FLOOR, CAP] (see above). For common
// schedules the cap binds (q24h/q12h/q8h/q6h → 2h); only an ultra-dense schedule
// narrows it (q3h → 1.5h, q2h → 1h). PRN / unknown / non-positive dpd → the default.
export function doubleDoseWindowHours(dosesPerDay: number | null | undefined): number {
  if (dosesPerDay == null || dosesPerDay <= 0) return DEFAULT_DOUBLE_DOSE_WINDOW_HOURS;
  const halfInterval = 24 / dosesPerDay / 2;
  return Math.min(DOUBLE_DOSE_WINDOW_CAP_HOURS, Math.max(DOUBLE_DOSE_WINDOW_FLOOR_HOURS, halfInterval));
}

// CUL-572 — which recorded doses MAY HAVE GONE IN, the one predicate both sides of the
// repeat check read. Given and Some of it put drug in the pet; an UNANSWERED dose (NULL:
// a pill in food left unresolved, or a phone that never answered) might have, so it counts
// too — an unknown is never read as "nothing went in" (the round 4 critique: two offline
// phones that each log the 7:30 dose unanswered must still pair after sync). Not given
// (missed) and None of it (refused) do NOT count: a refused pill is often meant to be given
// again, and the note would lean the owner away from a needed dose (PM, 2026-12-15, brief 2
// A). `undefined` is not NULL — an absent value is a caller bug, never an inferred dose.
// guards: lib/medications.test.ts fails if this narrows back to 'given' alone.
export const DOSE_ADHERENCES_THAT_MAY_HAVE_GONE_IN = ['given', 'partial'] as const;
export function doseMayHaveGoneIn(adherence: string | null | undefined): boolean {
  if (adherence === null) return true;
  return (DOSE_ADHERENCES_THAT_MAY_HAVE_GONE_IN as readonly (string | undefined)[]).includes(adherence);
}

// CUL-572 — a drug name's comparison key: case, padding and runs of spaces only (Class A,
// orthographic — CLAUDE.md "Canonical keys"). Never a semantic merge: "Apoquel" and
// "oclacitinib" stay two keys, because asserting they are one drug is a Class B call. Blank
// → null, so an empty name never groups with another empty name. Convergent: f(f(x)) === f(x).
export function drugNameKey(name: string | null | undefined): string | null {
  const key = (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  return key.length > 0 ? key : null;
}

// CUL-572 — which doses count as "the same drug" for the repeat check. Before this, the
// check grouped ONLY on the library item, so a typed-in course (no item: the default shape
// from the Pet tab's add form) could never pair, from the likeliest double tap in the app.
// Now the group is: the focal dose's own library item and course, plus every library item
// and every course of this pet whose name KEY (drugNameKey) matches one of the focal drug's
// names (its item's generic and brand, its course's typed name). Exact key equality only, so
// the group widens only toward a louder check: two copies of one typed course, a typed
// course and the library entry spelled the same, two library entries sharing a generic.
// Returns null when the focal dose has neither an item nor a course (nothing to group on).
export interface DoseGroupCourse { id: string; medication_item_id: string | null; drug_name: string | null }
export interface DoseGroupItem { id: string; generic_name: string | null; brand_name: string | null }
export function doseGroup(params: {
  focalItemId: string | null;
  focalCourseId: string | null;
  courses: readonly DoseGroupCourse[];
  items: readonly DoseGroupItem[];
}): { itemIds: string[]; courseIds: string[] } | null {
  const { focalItemId, focalCourseId, courses, items } = params;
  if (!focalItemId && !focalCourseId) return null;
  const names = new Set<string>();
  const addName = (n: string | null | undefined) => {
    const k = drugNameKey(n);
    if (k) names.add(k);
  };
  const focalItem = focalItemId ? items.find((i) => i.id === focalItemId) : undefined;
  if (focalItem) { addName(focalItem.generic_name); addName(focalItem.brand_name); }
  const focalCourse = focalCourseId ? courses.find((c) => c.id === focalCourseId) : undefined;
  if (focalCourse) addName(focalCourse.drug_name);
  const itemIds = new Set<string>(focalItemId ? [focalItemId] : []);
  const courseIds = new Set<string>(focalCourseId ? [focalCourseId] : []);
  for (const i of items) {
    const g = drugNameKey(i.generic_name);
    const b = drugNameKey(i.brand_name);
    if ((g && names.has(g)) || (b && names.has(b))) itemIds.add(i.id);
  }
  for (const c of courses) {
    const k = drugNameKey(c.drug_name);
    if (k && names.has(k)) courseIds.add(c.id);
  }
  return { itemIds: [...itemIds], courseIds: [...courseIds] };
}

// One nearby same-drug dose, as fed to detectDoubleDose. The caller's query already
// scopes these to same-drug / same-pet / non-deleted / focal-excluded; adherence is
// carried so the given-only rule is enforced (and testable) in the pure function.
export interface NearbyDose {
  eventId: string;
  occurredAt: string; // ISO/UTC
  adherence: string | null;
}

export interface DoubleDoseResult {
  conflict: boolean;
  // The CLOSEST conflicting other given-dose (for an optional "view it" link), and
  // the absolute gap to it — both null when there is no conflict.
  otherEventId: string | null;
  gapMinutes: number | null;
}

const NO_DOUBLE_DOSE: DoubleDoseResult = { conflict: false, otherEventId: null, gapMinutes: null };

// Is the focal dose part of a same-drug pair within windowHours? Fires only when BOTH the
// focal dose and at least one OTHER dose may have gone in (doseMayHaveGoneIn: Given, Some
// of it, or unanswered; CUL-572); returns the closest such dose. The boundary is inclusive
// (gap == window counts). `others` should already be same-drug (doseGroup) / non-deleted /
// focal-excluded; the adherence re-check here is the defensive backstop and the testable
// "a nearby missed or refused dose is not a double" guarantee.
export function detectDoubleDose(params: {
  focalOccurredAt: string;
  focalAdherence: string | null;
  others: NearbyDose[];
  windowHours: number;
}): DoubleDoseResult {
  const { focalOccurredAt, focalAdherence, others, windowHours } = params;
  if (!doseMayHaveGoneIn(focalAdherence)) return NO_DOUBLE_DOSE;
  const focalMs = new Date(focalOccurredAt).getTime();
  if (Number.isNaN(focalMs)) return NO_DOUBLE_DOSE;
  const windowMs = windowHours * 60 * 60 * 1000;

  let closest: { eventId: string; gapMs: number } | null = null;
  for (const o of others) {
    if (!doseMayHaveGoneIn(o.adherence)) continue;
    const oMs = new Date(o.occurredAt).getTime();
    if (Number.isNaN(oMs)) continue;
    const gapMs = Math.abs(oMs - focalMs);
    if (gapMs > windowMs) continue;
    if (!closest || gapMs < closest.gapMs) closest = { eventId: o.eventId, gapMs };
  }
  if (!closest) return NO_DOUBLE_DOSE;
  return { conflict: true, otherEventId: closest.eventId, gapMinutes: Math.round(closest.gapMs / 60000) };
}

// Human, approximate gap for the double-dose note — "about 2 hours", never false
// precision. nyx-voice: plain words, no exclamation.
export function formatDoseGap(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 1) return 'a moment';
  if (m < 60) return m === 1 ? 'a minute' : `${m} minutes`;
  const hours = Math.round(m / 60);
  return hours === 1 ? 'about an hour' : `about ${hours} hours`;
}

// The calm double-dose check copy (§6.4: a flag, never an alarm). Specific (the gap
// + the drug), warm, no exclamation, never accusatory ("you over-dosed!"): it points
// the owner to look, and the detail screen's own adherence-edit + Remove actions are
// how they fix a mistaken log. clinical-guardrails + nyx-voice.
export function doubleDoseNote(params: { drugName: string | null; gapMinutes: number }): string {
  const gap = formatDoseGap(params.gapMinutes);
  const drug = (params.drugName ?? '').trim();
  const other = drug.length > 0 ? `another ${drug} dose` : 'another dose';
  return `Logged within ${gap} of ${other} — worth double-checking it wasn't a repeat.`;
}
