// Supabase Edge Function — generate-report  (Step 9, Phase 2 PR 5)
//
// The vet-report generator. Mirrors the generate-signal split so the load-bearing
// logic is offline-unit-testable and this file is a thin I/O shell:
//   • report.ts   — pure assembly  (rows + window → structured ReportSnapshot)
//   • render.ts   — pure render    (snapshot → canonical clinical HTML)
//   • index.ts    — THIS FILE      (auth, ownership guard, row pull, response)
//
// PR 5 is the OWNER-FACING MVP: an AUTHENTICATED call returns the rendered HTML,
// which the app shows in an in-app WebView and hands to the vet as a PDF via the
// native share sheet. There is deliberately NO public token / no unauthenticated
// path and NO Storage WRITE here — the immutable snapshot row and the public
// `view-report` route are PR 6 (the first unauthenticated path). PR 7 adds the §8
// incident photos to THIS authenticated flow (all photos baked into the report + PDF),
// gated by rls-privacy-reviewer.
//
// SECURITY — confused-deputy guard (spec §7/§8). The client stub sends a body
// `petId` (a live trap). We NEVER trust it beyond what the caller's own JWT
// authorizes: every DATA read runs through a user-scoped client, so RLS enforces pet
// ownership on every table — exactly like generate-signal. The explicit pet load
// is the ownership re-check (RLS returns nothing for a pet the caller doesn't own
// → 404).
//
// PR 7 introduces a service-role client used SOLELY to download incident-photo BYTES
// from the private nyx-event-attachments bucket. Every path it downloads is drawn ONLY
// from the user-scoped, RLS-gated `event_attachments` enumeration of the ALREADY-verified
// owner's pet (RLS binds each row to `pet_id IN (owner's pets)`; ownership is re-checked →
// 404 before the pull) — never a request-supplied path. NB the RLS binds the attachment
// ROW to the pet, not the free-text `storage_path` column, and migration 025's prefix CHECK does
// not bind the object either: storage-js puts the key in the URL unencoded, so a `..` or `%2e%2e`
// segment after a valid `${pet_id}/` prefix walks the service role into another account's folder
// (CUL-1456, which corrected the earlier "not exploitable" note here). So every download goes
// through `_shared/storageKey.ts`, which refuses any key that is not exactly
// `{verified pet}/{folder}/{uuid}.{ext}` before Storage is called. Photos are
// fetched through the EXIF-stripping/downscaling image transform (never the raw original)
// and embedded as data: URIs; NO signed URL is minted or persisted, and there is still NO
// Storage write. The service-role Storage WRITE (immutable snapshot) arrives in PR 6.

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { readEngineFlags } from '../_shared/engineFlagsRead.ts'
import { checkedDownload, eventPhotoShape, type KeyShape } from '../_shared/storageKey.ts'
import { resolveAllowlistFlagFromRows } from '../_shared/flags.ts'
import { isVetChannel, type ReportVetContactInput } from './vetContacts.ts'
// CUL-975's paged reader, lifted to _shared/ by Engines v3 PR-09 (CUL-989) so generate-signal
// and ask read their records the same way. Re-exported for index.test.ts, which drives it.
import { fetchAll, rowsOrThrow, type Pull } from '../_shared/pull.ts'
import { bowlFoodType, bowlOf, MEAL_BOWL_SELECT, type MealComponentJoin } from '../_shared/mealBowl.ts'
export { fetchAll, PULL_MAX_PAGES, PULL_PAGE } from '../_shared/pull.ts'
import {
  assembleReport,
  resolveScope,
  type OwnerSignalRead,
  type ReportInput,
  type ReportScope,
  type ReportPetInput,
  type ReportEventInput,
  type ReportMealDetail,
  type ReportMealComponent,
  type ReportAiAnalysisInput,
  type ReportWeightCheckInput,
  type ReportDoseInput,
  type ReportMedicationInput,
  type ReportMedicationItemInput,
  type ReportDietTrialInput,
  type ReportVetVisitInput,
  type ReportFeedingArrangementInput,
  type ReportConditionInput,
  type ReportAttachmentInput,
  type ReportCaptureChangeInput,
  type IncidentPhoto,
  type ReportAudience,
  type ReportLookInput,
  type Household,
  type ReportSnapshot,
  TRIAL_ANCHOR_GRACE_DAYS,
  FAB_STOOL_SPLIT_KEY,
} from './report.ts'
import { renderReport } from './render.ts'
import { applyPhotosLeftOut, parsePhotosLeftOut, photoManifestOf } from './photoLeaveOut.ts'
import {
  addDays,
  afterOf,
  composerWindowsOf,
  countsOf,
  liveOf,
  liveWindowOf,
  localDayOf,
  parseComposerRequest,
  validWindow,
  type ComposerPart,
} from './composer.ts'
import { buildDocumentV2, type DocumentV2, ownerNameOf } from './documentV2.ts'
import { draftLeadIO, leadSourceOf, parseAiLeadRequest, runAiLeadForDraft, settleLeadForKeep } from './aiLead/run.ts'
import { isUuid, keepCopy, openCopy, parseKeepRequest, parseOpenRequest, reapStaleDrafts, saveDraft, savedCopyIO, type DraftInput, type Rendered, type KeepRequest, type SaveResult, type SharedVia } from './savedCopy.ts'
import { renderPrintV2 } from './renderPrintV2.ts'
import { renderPhoneV2 } from './renderPhoneV2.ts'
import { REPORT_DOCUMENT_FLAG, reportDocumentV2On } from './documentFlag.ts'
import { v1FallbackOf } from './v2Predicates.ts'
// B-613 — the ONE "which trial is this report about?" predicate. Imported rather than
// re-implemented so the pull is stretched for exactly the trial the block describes; two
// copies of this test are what once anchored a window on an abandoned trial.
import { selectReportTrial, trialAllowedListMissing } from './trial.ts'
// B-568 — the same format-label map the app and report.ts render from (one copy,
// two runtimes; a duplicate map here is the B-103 drift class).
import { foodFormatWord } from '../../../lib/foodFormat.ts'
import { resolveIanaZone } from '../../../lib/utils.ts'
import { TRANSITION_LOOKBACK_DAYS } from '../../../lib/dietTrial.ts'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const MS_PER_DAY = 86_400_000
// Baseline event lookback — matches generate-signal (§ enough for an Established
// correlation + the detection engine's natural sub-windows).
const BASE_LOOKBACK_DAYS = 180
// Extra history pulled BEFORE the resolved window start so (a) a custom window's
// cherry-pick disclosure can count out-of-window symptom events that precede it,
// and (b) a since-visit window older than BASE_LOOKBACK_DAYS is still fully
// covered. report.ts scopes everything to the window itself; this only guarantees
// the pull is a superset of what assembly needs.
const CHERRY_PICK_LOOKBACK_DAYS = 90
// B-613 — how far past the window start the pull may be stretched to reach the START of
// the trial this report describes, so the trial-crop symptom count is a total rather than
// a floor. Capped, because the trial that needs it most is also the one that can be
// arbitrarily old: nothing auto-completes a trial (B-422), so a stale-active row from two
// years ago is the STEADY STATE, and an uncapped stretch would turn one forgotten trial
// into a two-year event pull on a `since_visit` report whose window is a fortnight.
//
// Past the cap the count does not become wrong, it becomes a FLOOR and says so — which is
// the trade this number encodes: a bounded query with an honest sentence, never an
// unbounded query for a complete one.
const TRIAL_CROP_LOOKBACK_CAP_DAYS = 400

// ── PR 7 — incident-photo embedding (spec §8 / AC-7) ─────────────────────────────
// Photos are fetched server-side, EXIF/GPS-stripped + downscaled via Supabase Storage image
// transforms (imgproxy), and base64-embedded into the report HTML (and thus the on-device PDF).
// TWO load-bearing invariants:
//  1. The transform RE-ENCODE is what strips EXIF/GPS. So we fetch ONLY through the transform and
//     NEVER fall back to the raw original (a raw download carries the camera's GPS tags — a location
//     leak). A transform failure ⇒ null ⇒ the render shows an honest placeholder, never raw bytes.
//  2. The bytes go straight into a `data:` URI — no signed URL is ever minted or persisted into the
//     stored snapshot, so there is no long-TTL URL to outlive expiry/revocation (AC-7).
const PHOTO_EMBED_EDGE_PX = 1000 // report-figure resolution — ample clinical detail, ~⅓ the analyze-vomit vision size
const PHOTO_EMBED_QUALITY = 72
// A downscaled figure is ~100–250 KB; base64 inflates ×4/3. Cap how many are embedded so a very
// large photo history can't produce a multi-tens-of-MB response/PDF. Safety-flagged photos are
// embedded FIRST and never dropped; anything beyond the cap renders as a DISCLOSED placeholder
// (never silently missing — the appendix preamble states the count). Realistic windows are well below.
const MAX_EMBEDDED_PHOTOS = 40
// Same base64 ceiling analyze-vomit uses (isolate memory + a sane per-image cap). A 1000px figure is
// comfortably under it; anything over is skipped (placeholder), never embedded raw.
const MAX_EMBED_IMAGE_BYTES = 3_900_000

/**
 * How many look rows one report pulls.
 *
 * Below Supabase's default PostgREST `max-rows` (1000) ON PURPOSE: a cap at or above the
 * server's own ceiling is undetectable — the query would come back short of the cap while
 * still being truncated, and `pullComplete` would claim a completeness nobody verified.
 * Under it, a full page is unambiguous.
 *
 * 900 answers is about two and a half years at one a day. If it ever binds, nothing on
 * the report becomes wrong: the pull is ordered newest-first, so the window keeps every
 * row it had, and the one sentence that reads further back says "at least" instead of
 * naming a date.
 */
const LOOK_PULL_CAP = 900


/** The largest positive UTC offset any IANA zone uses (+14:00, Kiritimati). Used to bound
 *  a local day key from below when it has to be compared against stored instants. */
const MAX_UTC_OFFSET_MS = 14 * 60 * 60 * 1000

// ── DB row shapes (the raw select results) ────────────────────────────────────

interface PetRow {
  id: string
  /** CUL-979 — the owner. Read ONLY so the household pull can be scoped to the subject's
   *  owner in code as well as by RLS (see `mapHouseholdRows`); never mapped onto the page. */
  user_id: string
  name: string
  species: string
  breed: string | null
  sex: string
  date_of_birth: string | null
  date_of_birth_precision?: string | null
  weight_kg: number | string | null
}

/** CUL-979 — the three columns the household pull selects. `id` exists ONLY to exclude the
 *  subject and to key the page overlap; `user_id` ONLY to keep the count to the subject's
 *  owner; neither leaves `mapHouseholdRows`. */
interface HouseholdPetRow {
  id: string
  species: string
  user_id: string
}

// B-351 slice 5 (§9, D10): the join carries the full captured protein SET plus the
// two facts that say whether that set may be read as COMPLETE — the verbatim panel
// text and the extractor's own per-field confidence. `primary_protein` stays (it is
// `proteins[0]` by migration 039's contract) so every pre-existing read is untouched.
// Without the latter two, `proteins = ['duck']` off a marketing-name-only read is
// byte-identical to a duck food whose panel was actually read, and the report would
// serve the first as a clean single-protein diet under a provenance line claiming the
// label was read — reassurance-on-absence on the surface a vet trusts most.
/** The protein-evidence columns, declared ONCE so the row types and the select string
 *  cannot drift apart — three copies of this shape is three chances to widen the query
 *  without widening the type (or the reverse, which reads as a null at runtime). */
type FoodProteinCols = {
  primary_protein: string | null
  proteins: string[] | null
  ingredients_notes: string | null
  ai_extraction_confidence: unknown
}
const FOOD_PROTEIN_COLS = 'primary_protein, proteins, ingredients_notes, ai_extraction_confidence'

type FoodItemJoin = FoodProteinCols & {
  food_type: string | null
  format: string | null
  brand: string
  product_name: string
}
type MealJoin = {
  food_item_id: string | null
  intake_rating: string | null
  quantity: string | null
  /** Mixed meals (migration 105): NULL for a single food; the components decide (§3). */
  component_count?: number | null
  food_items: FoodItemJoin | FoodItemJoin[] | null
}
interface EventRow {
  id: string
  event_type: string
  occurred_at: string
  occurred_at_confidence: string | null
  occurred_at_earliest: string | null
  occurred_at_latest: string | null
  severity: number | null
  notes: string | null
  created_at: string
  meals: MealJoin | MealJoin[] | null
  /** Every component row of a mixed bowl, tombstones included (the read rule needs them). */
  meal_components?: MealComponentJoin<FoodItemJoin>[] | null
}

interface AiAnalysisRow {
  event_id: string
  status: string
  colour: string | null
  contents: string[] | null
  consistency: string | null
  blood_present: string | null
  bile_present: string | null
  foreign_material_present: string | null
  foreign_material_note: string | null
  // Stool AI-read fields (migration 034 / analyze-stool). Null on non-stool rows.
  stool_consistency: string | null
  stool_colour: string | null
  stool_blood_present: string | null
  stool_blood_type: string | null
  stool_mucus_present: string | null
  edited_at: string | null
}

type ParentEventJoin = { occurred_at: string; deleted_at: string | null }

/**
 * A daily-look row (migration 064), joined to its parent for timing + soft-delete.
 *
 * The parent join is NOT optional decoration. After an Undo the child row and the
 * owner's sentence survive at rest with no schema-side signal, and the service role
 * sees them — so `deleted_at` on the parent is the ONLY thing standing between a note
 * the owner took back and a document made for her clinic. Same shape, same reason, as
 * `WeightRow` (the `mapWeightRows` precedent named in the N-1 privacy review).
 */
export interface LookRow {
  event_id: string
  local_day: string
  outcome: string
  words: string[] | null
  notes: string | null
  vocab_version: number | null
  created_at: string
  events: ParentEventJoin | ParentEventJoin[] | null
}

interface WeightRow {
  event_id: string
  weight_kg: number | string
  // CUL-2026 — read for the engine's weight lane, which counts by source. Optional so a row
  // without them (an older fixture) still maps for the weight block.
  source?: string | null
  source_basis?: string | null
  // CUL-3378: optional the same way; it orders two weigh-ins at one instant.
  created_at?: string | null
  events: ParentEventJoin | ParentEventJoin[] | null
}

interface DoseRow {
  event_id: string
  medication_id: string | null
  medication_item_id: string | null
  adherence: string | null
  dose_amount: string | null
  paired_event_id: string | null
  /** CUL-2509 — migration 022's `dose_route_vehicle`; optional so an older fixture still maps. */
  how_given?: string | null
  events: ParentEventJoin | ParentEventJoin[] | null
}

type MedItemJoin = { is_prescription: boolean | null; strength: string | null }
/** medication_items catalog row (migration 019) — resolves an ad-hoc dose's drug name (§3.8). */
interface MedicationItemRow {
  id: string
  generic_name: string | null
  brand_name: string | null
  strength: string | null
  default_route: string | null
  is_prescription: boolean | null
  /** §5.3 rung 4 (C3) — 'chewable' is the oral-route trial-exposure trigger. */
  form: string | null
}
interface MedicationRow {
  id: string
  medication_item_id: string | null
  drug_name: string
  dose_amount: string | null
  route: string | null
  doses_per_day: number | string | null
  schedule_notes: string | null
  indication: string | null
  prescribed_by: string | null
  started_at: string
  target_duration_days: number | null
  target_duration_doses: number | null // B-618 (migration 049) — dose-denominated fixed course
  status: string
  ended_at: string | null
  medication_items: MedItemJoin | MedItemJoin[] | null
  // CUL-2770 — the visit or contact the course was started from (migration 066). Provenance only.
  vet_visit_id?: string | null
  // Visit summary PR-15 (migration 130): read only by the S4 split under engines_v3_visit_origin.
  visit_origin?: string | null
}

/** `diet_trial_foods` (migration 040 §3.2) embedded under its parent trial — the
 *  ALLOWED SET, rung 1 of §5.3. Soft-deleted rows are excluded by the select. */
type DietTrialFoodRow = {
  food_item_id: string
  food_label: string
  role: string
  allowed_from: string
  allowed_until: string | null
  // Narrower than `FoodItemJoin` on purpose: the allowed set needs protein evidence
  // and the §5.4 brand+product identity, and nothing else. `food_type`/`format` are
  // properties of a FEEDING's classification, not of membership — a treat is on the
  // list or it is not, and how the app buckets it changes neither answer.
  food_items: TrialFoodJoin | TrialFoodJoin[] | null
}
type TrialFoodJoin = FoodProteinCols & { brand: string; product_name: string; format: string | null }

interface DietTrialRow {
  id: string
  food_item_id: string | null
  started_at: string
  target_duration_days: number
  status: string
  completed_at: string | null
  // B-455: `ended_at` is written on BOTH completed and abandoned (§3.1) and was
  // never selected, so an abandoned trial reached the report with no end date and
  // rendered as still under way.
  ended_at: string | null
  indication: string | null
  outcome: string | null
  outcome_notes: string | null
  stopped_reason: string | null
  /** §3.1's denormalized display fallback — survives archiving the trial food. */
  food_label: string | null
  vet_name: string | null
  /** B-704 migration 053 — the owner's stored trial protein + when it was set. */
  target_protein: string | null
  target_protein_set_at: string | null
  /** CUL-1037 migration 068 — the window this trial was DESIGNED against, when the
   *  window last moved, and whether the owner said a vet directed it. All three are
   *  nullable and are read only through `target_duration_set_at` (§5.1). */
  target_duration_days_initial: number | null
  target_duration_set_at: string | null
  target_duration_vet_directed: boolean | null
  food_items: FoodItemJoin | FoodItemJoin[] | null
  diet_trial_foods: DietTrialFoodRow[] | null
}

interface VetVisitRow {
  // CUL-975 — selected for `fetchAll`'s de-dupe key, not for the render: `visited_at`
  // is not unique (two visits in one day) and a non-unique key drops live rows.
  id: string
  visited_at: string
  clinic_name: string | null
  vet_name: string | null
  reason: string | null
  // CUL-2765 (migration 122) — selected so `mapVetVisitRows` can refuse a non-exam row a
  // second time, behind the query's own filter.
  channel: string | null
}

type ArrangementFoodJoin = FoodProteinCols & { brand: string; product_name: string; format: string | null }
interface ArrangementRow {
  id: string
  food_item_id: string
  method: string
  created_at: string | null
  ended_at: string | null
  active_from: string | null
  active_until: string | null
  is_shared: boolean
  food_items: ArrangementFoodJoin | ArrangementFoodJoin[] | null
}

interface ConditionRow {
  // CUL-975 — the de-dupe key; nothing else here is unique.
  id: string
  condition_name: string
  status: string
  diagnosed_at: string | null
}

/** CUL-1658 — a `capture_changes` row (migration 091), the columns the report reads. */
interface CaptureChangeRow {
  change_key: string
  first_seen_at: string
  created_at: string
}

interface AttachmentRow {
  // CUL-975 — the de-dupe key. `event_id` is NOT unique on this table (an incident can
  // carry several photos), so it cannot serve as one.
  id: string
  event_id: string
  storage_path: string
  mime_type: string | null
  sort_order: number | null
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Supabase embeds return an object or a single-element array depending on the
 * relationship cardinality — normalise both to the first (or null). */
function first<T>(v: T | T[] | null | undefined): T | null {
  if (v == null) return null
  return Array.isArray(v) ? (v[0] ?? null) : v
}

/** NUMERIC columns arrive as strings from PostgREST; coerce, preserving null. */
function num(v: number | string | null | undefined): number | null {
  if (v == null) return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * "Brand Product (Form)" for a joined food row, or null when there is nothing to name.
 *
 * B-568 — the form belongs to the NAME. This labels the diet trial's own food and the
 * standing feeding arrangements, and a prescription line stocked in both wet and dry
 * shares brand AND product name — so without the form the report cannot say WHICH
 * variant the trial is actually on, which is the first question §7 answers. Mirrors
 * report.ts's mealFoodLabel so the two naming paths cannot drift apart.
 */
function foodLabel(
  fi: { brand: string; product_name: string; format?: string | null } | null,
): string | null {
  if (!fi) return null
  const name = `${fi.brand} ${fi.product_name}`.trim()
  const form = foodFormatWord(fi.format ?? null)
  if (!name) return form ? form : null
  return form ? `${name} (${form})` : name
}


/**
 * How far back the `events` pull ACTUALLY reached — the floor a count may be spoken over.
 *
 * `lookbackIso` is the floor the query ASKED for. Before CUL-975 the two were the same
 * number, because a truncated pull kept the OLDEST rows and therefore still reached the
 * bottom of its own window. Inverting the truncation direction split them: an incomplete
 * pull now reaches only as far back as its oldest row.
 *
 * `report.ts` derives `countIsFloor` from this, for the sentence whose whole purpose is that
 * a trial-crop count is never "an incomplete answer wearing a complete one's clothes". Hand
 * it the requested floor and that count prints as a TOTAL over days nothing was read from —
 * a 300-day elimination trial cropped to 249 days, reporting "2 symptom events" over 129
 * days the pull never saw. (`adversarial-reviewer`, CUL-975.)
 */
export function reachedLookbackIso(lookbackIso: string, complete: boolean, oldestPulledMs: number): string {
  // Complete ⇒ the pull reached its own floor. No rows ⇒ nothing to narrow to, and that case
  // is refused upstream anyway when it matters.
  if (complete || !Number.isFinite(oldestPulledMs)) return lookbackIso
  // Never widen: the query was bounded at `lookbackIso`, so a row cannot predate it, but a
  // clock or a fixture that says otherwise must not push the claimed reach further back.
  const asked = Date.parse(lookbackIso)
  if (Number.isNaN(asked)) return lookbackIso
  return new Date(Math.max(asked, oldestPulledMs)).toISOString()
}


// ── Pure DB → ReportInput mappers (exported for offline deno tests) ────────────
// These are the load-bearing DB-column-to-contract translation. The clinical
// honesty logic lives in report.ts; these only rename fields and normalise
// join/enum/numeric shapes, so they are the natural unit-test seam for the shell.

export function mapPet(row: PetRow): ReportPetInput {
  return {
    id: row.id,
    name: row.name,
    species: row.species as ReportPetInput['species'],
    breed: row.breed ?? null,
    sex: row.sex as ReportPetInput['sex'],
    dateOfBirth: row.date_of_birth ?? null,
    // Whether the DOB is a witnessed birthday ('exact') or a computed anchor from an
    // approximate age entered at onboarding ('approximate', B-251 PR 9 / migration
    // 028). The report must not print a birth year for an approximate DOB. Legacy
    // rows / a null → 'exact' (every pre-028 DOB came from the calendar picker).
    dateOfBirthPrecision: row.date_of_birth_precision === 'approximate' ? 'approximate' : 'exact',
    // Neuter status is NOT stored on `pets` (spec §7.1) → render "not recorded".
    neuterStatus: null,
    // pets.weight_kg is the onboarding snapshot, NOT a weigh-in — report.ts never
    // renders it as the trend, only as the signalment "latest weight".
    weightKg: num(row.weight_kg),
  }
}

/**
 * CUL-979 — the subject's owner's other live pets, reduced to counts by species.
 *
 * THIS IS THE PRIVACY BOUNDARY, IN CODE. The pull selects `id, species, user_id` and
 * nothing else; this function drops the id and the owner on the way through, so the pure
 * layer — and the page — can only ever hold a count and a species. The subject is excluded
 * by the id of the row ownership was just verified against (after the 404 gate), never by
 * a body value, and the count is bound to that row's OWNER: a row another policy might one
 * day let the caller see (a co-carer's own animals) is not this pet's household. The
 * subject is passed as the verified row rather than as two strings, so a caller cannot
 * hand over the body's `petId` by mistake — Postgres normalises a uuid on the way in, and
 * a string compare against the request value would have failed to exclude the subject on
 * an upper-cased id. A species the enum does not know reads as `other` rather than as the
 * subject's own, which would print "another cat" about an animal the record cannot place.
 * `complete` is the pull's verdict, carried through so the render can say "at least".
 */
export function mapHouseholdRows(
  rows: HouseholdPetRow[],
  subject: Pick<PetRow, 'id' | 'user_id'>,
  complete: boolean,
): Household {
  const counts = new Map<Household['others'][number]['species'], number>()
  for (const r of rows) {
    if (r.id === subject.id || r.user_id !== subject.user_id) continue
    const species = r.species === 'cat' || r.species === 'dog' ? r.species : 'other'
    counts.set(species, (counts.get(species) ?? 0) + 1)
  }
  return { others: [...counts].map(([species, count]) => ({ species, count })), complete }
}

/** The raw protein evidence off a food join, unmapped and un-derived — report.ts owns
 *  the derivation so the whole protein view stays offline-testable in the pure layer. */
function mapFoodProteins(fi: FoodProteinCols | null | undefined): {
  proteins: string[] | null
  ingredientsNotes: string | null
  extractionConfidence: unknown
} {
  return {
    proteins: fi?.proteins ?? null,
    ingredientsNotes: fi?.ingredients_notes ?? null,
    extractionConfidence: fi?.ai_extraction_confidence ?? null,
  }
}

/**
 * A meal's detail. A MIXED BOWL (CUL-2052) is read through `bowlOf`, the server's one
 * door to the generations rule, and never from `meals.food_item_id`, which is NULL for a
 * mix (T2). Its bowl-level fields name no single food: no id, no brand, no primary, no
 * format, and the food type is the bowl's (a treat only when every component is one).
 * Every reader that needs a food reads `bowl.components`.
 */
function mapMealDetail(meal: MealJoin, componentRows: MealComponentJoin<FoodItemJoin>[] | null | undefined): ReportMealDetail {
  const bowl = bowlOf(meal, componentRows)
  if (bowl) {
    const components: ReportMealComponent[] = bowl.components.map((c) => ({
      foodItemId: c.foodItemId,
      snapshotLabel: c.foodLabel,
      foodKey: c.foodKey,
      foodType: (c.food?.food_type ?? null) as ReportMealComponent['foodType'],
      format: (c.food?.format ?? null) as ReportMealComponent['format'],
      primaryProtein: c.food?.primary_protein ?? null,
      ...mapFoodProteins(c.food),
      brand: c.food?.brand ?? null,
      productName: c.food?.product_name ?? null,
      share: c.share,
      normalizedShare: c.normalizedShare,
      shareSource: c.shareSource,
      amountValue: c.amountValue,
      amountUnit: c.amountUnit,
    }))
    const foodType = bowlFoodType(components.map((c) => c.foodType)) as ReportMealDetail['foodType']
    return {
      foodItemId: null,
      intakeRating: (meal.intake_rating ?? null) as ReportMealDetail['intakeRating'],
      quantity: meal.quantity ?? null,
      foodType,
      format: null,
      primaryProtein: null,
      proteins: null,
      ingredientsNotes: null,
      extractionConfidence: null,
      brand: null,
      productName: null,
      bowl: {
        status: bowl.status,
        components,
        compositionKey: bowl.compositionKey,
        compositionKeyWithRatio: bowl.compositionKeyWithRatio,
        writtenAtMs: bowl.writtenAtMs,
        lastRecorded: bowl.lastRecorded,
      },
    }
  }
  const fi = first(meal.food_items)
  return {
    foodItemId: meal.food_item_id ?? null,
    intakeRating: (meal.intake_rating ?? null) as ReportMealDetail['intakeRating'],
    quantity: meal.quantity ?? null,
    foodType: (fi?.food_type ?? null) as ReportMealDetail['foodType'],
    format: (fi?.format ?? null) as ReportMealDetail['format'],
    primaryProtein: fi?.primary_protein ?? null,
    ...mapFoodProteins(fi),
    brand: fi?.brand ?? null,
    productName: fi?.product_name ?? null,
  }
}

export function mapEventRows(rows: EventRow[]): ReportEventInput[] {
  return rows.map((r) => {
    const meal = first(r.meals)
    return {
      id: r.id,
      type: r.event_type,
      occurredAt: r.occurred_at,
      occurredAtConfidence: (r.occurred_at_confidence ?? null) as ReportEventInput['occurredAtConfidence'],
      occurredAtEarliest: r.occurred_at_earliest ?? null,
      occurredAtLatest: r.occurred_at_latest ?? null,
      severity: r.severity ?? null,
      notes: r.notes ?? null,
      loggedAt: r.created_at,
      meal: r.event_type === 'meal' && meal ? mapMealDetail(meal, r.meal_components) : null,
    }
  })
}

export function mapAiAnalysisRows(rows: AiAnalysisRow[]): ReportAiAnalysisInput[] {
  return rows.map((r) => ({
    eventId: r.event_id,
    status: r.status,
    colour: r.colour ?? null,
    contents: r.contents ?? null,
    consistency: r.consistency ?? null,
    bloodPresent: r.blood_present ?? null,
    bilePresent: r.bile_present ?? null,
    foreignMaterialPresent: r.foreign_material_present ?? null,
    foreignMaterialNote: r.foreign_material_note ?? null,
    stoolConsistency: r.stool_consistency ?? null,
    stoolColour: r.stool_colour ?? null,
    stoolBloodPresent: r.stool_blood_present ?? null,
    stoolBloodType: r.stool_blood_type ?? null,
    stoolMucusPresent: r.stool_mucus_present ?? null,
    editedAt: r.edited_at ?? null,
  }))
}

/** True when a parent-event instant is at/after the lookback floor. weight_checks and
 * medication_administrations carry no occurred_at column, so they can't be bounded in
 * the query the way `events` is (.gte occurred_at) — we post-filter their PARENT's
 * occurred_at here so a pet on a years-long regimen doesn't pull its entire dose/weight
 * history on every report (report.ts scopes to the window anyway; this bounds the pull's
 * processing to the same superset `events` uses). NaN/absent floor ⇒ no bound. */
function withinLookback(occurredAt: string, lookbackMs: number | undefined): boolean {
  if (lookbackMs === undefined) return true
  const ms = Date.parse(occurredAt)
  return Number.isNaN(ms) ? true : ms >= lookbackMs
}

/** weight_checks.source_basis values the weight lane reads (lib/weightStory.ts `WeightSourceBasis`). */
const WEIGHT_SOURCE_BASES: ReadonlySet<string> = new Set(['entry', 'owner', 'legacy'])

/** Weigh-ins carry their timing on the PARENT event; soft-delete is on the parent
 * too (1:1 child), so a weigh-in whose event was soft-deleted is dropped here. */
export function mapWeightRows(rows: WeightRow[], lookbackMs?: number): ReportWeightCheckInput[] {
  const out: ReportWeightCheckInput[] = []
  for (const r of rows) {
    const ev = first(r.events)
    if (!ev || ev.deleted_at) continue
    if (!withinLookback(ev.occurred_at, lookbackMs)) continue
    const kg = num(r.weight_kg)
    if (kg === null) continue
    out.push({
      eventId: r.event_id,
      weightKg: kg,
      occurredAt: ev.occurred_at,
      ...(r.created_at ? { createdAt: r.created_at } : {}),
      // Only the values the lane knows; anything else leaves the reading out of the lane (the
      // shared mapper's rule, generate-signal/pipeline.ts `mapWeightCheckRows`).
      ...(r.source === 'clinic' || r.source === 'home_scale' || r.source === 'estimate' ? { source: r.source } : {}),
      ...(typeof r.source_basis === 'string' && WEIGHT_SOURCE_BASES.has(r.source_basis)
        ? { sourceBasis: r.source_basis as NonNullable<ReportWeightCheckInput['sourceBasis']> }
        : {}),
    })
  }
  return out
}

/**
 * Daily looks → the report's input rows, soft-deleted parents dropped.
 *
 * THE DROP IS THE WHOLE PRIVACY GUARD (N-1's review, rule 2). `local_day` is read as
 * STORED and never re-derived from the parent's `occurred_at` — T-19 exists because the
 * device and this function bucket days on two different clocks, and re-deriving here
 * would put Home's answered-day count and the report's at odds over the same rows.
 *
 * NO LOOKBACK TRIM, deliberately, unlike doses and weigh-ins: the page-1 line's
 * "answered on N days before it" clause reads back past the window on purpose, and the
 * query's own floor is what bounds the pull. `generateReportForPet` passes that floor to
 * assembly so the clause degrades to a floor rather than printing a query bound as if it
 * were the record's first day.
 */
export /**
 * A note, bounded where it ENTERS the process rather than where it is printed.
 *
 * `looks.notes` has no length bound at rest — the N-1 privacy review stored a 2 MB note,
 * and the client's 300-character field is a UI constraint, not a column one. The render
 * already caps what it prints; what it could not cap was what the function HOLDS, and the
 * `rls-privacy-reviewer` measured the difference: 900 rows at ~200 KB each is ~360 MB of
 * UTF-16 in the isolate against Edge's 256 MB limit, for a bounded ~1.3 MB of output.
 * Self-inflicted only (RLS scopes the pull to the caller's own pet), so this is
 * robustness rather than a boundary — but a report that OOMs is a report the owner cannot
 * make.
 *
 * ONE CHARACTER OVER THE RENDER'S CAP, deliberately: the render decides whether to
 * disclose a shortening by comparing against `NOTICED_NOTE_CAP`, so the bound here has to
 * leave that comparison true. The disclosure is the render's, and it stays the render's.
 *
 * The slice respects code points, so a note whose cut lands inside an emoji cannot emit a
 * lone surrogate into the document (measured: `U+D83D` alone, rendering as U+FFFD).
 */
const LOOK_NOTE_PULL_BOUND = 1001
function boundNote(note: unknown): string | null {
  if (typeof note !== 'string') return null
  if (note.length <= LOOK_NOTE_PULL_BOUND) return note
  return [...note].slice(0, LOOK_NOTE_PULL_BOUND).join('')
}

export function mapLookRows(rows: LookRow[]): ReportLookInput[] {
  const out: ReportLookInput[] = []
  for (const r of rows) {
    const ev = first(r.events)
    if (!ev || ev.deleted_at) continue
    if (typeof r.local_day !== 'string' || r.local_day.length === 0) continue
    out.push({
      eventId: r.event_id,
      localDay: r.local_day,
      createdAt: r.created_at ?? ev.occurred_at,
      occurredAt: ev.occurred_at,
      // The column is CHECK-bounded to these two values (064); anything else is a
      // corrupt read, and 'observed' is the safe direction — an absence day is the only
      // one a surface may describe as "nothing unusual", and it must never be inferred.
      // Mirrors `hydrateLooks` (lib/looks.ts) rather than deciding again.
      outcome: r.outcome === 'nothing_unusual' ? 'nothing_unusual' : 'observed',
      words: Array.isArray(r.words) ? r.words.filter((w): w is string => typeof w === 'string') : [],
      vocabVersion: typeof r.vocab_version === 'number' ? r.vocab_version : 1,
      notes: boundNote(r.notes),
    })
  }
  return out
}

/** Doses carry timing on the parent event; drop soft-deleted parents. The clinical
 * on-board filtering (missed/refused/in-doubt-combo) stays in report.ts/detection. */
export function mapDoseRows(rows: DoseRow[], lookbackMs?: number): ReportDoseInput[] {
  const out: ReportDoseInput[] = []
  for (const r of rows) {
    const ev = first(r.events)
    if (!ev || ev.deleted_at) continue
    if (!withinLookback(ev.occurred_at, lookbackMs)) continue
    out.push({
      eventId: r.event_id,
      occurredAt: ev.occurred_at,
      medicationId: r.medication_id ?? null,
      medicationItemId: r.medication_item_id ?? null,
      adherence: r.adherence ?? null,
      doseAmount: r.dose_amount ?? null,
      pairedEventId: r.paired_event_id ?? null,
      howGiven: r.how_given ?? null,
    })
  }
  return out
}

export function mapMedicationItemRows(rows: MedicationItemRow[]): ReportMedicationItemInput[] {
  return rows.map((r) => ({
    id: r.id,
    genericName: r.generic_name ?? null,
    brandName: r.brand_name ?? null,
    strength: r.strength ?? null,
    route: r.default_route ?? null,
    isPrescription: r.is_prescription ?? null,
    form: r.form ?? null,
  }))
}

export function mapMedicationRows(rows: MedicationRow[]): ReportMedicationInput[] {
  return rows.map((r) => {
    const item = first(r.medication_items)
    return {
      id: r.id,
      medicationItemId: r.medication_item_id ?? null,
      drugName: r.drug_name,
      doseAmount: r.dose_amount ?? null,
      route: r.route ?? null,
      dosesPerDay: num(r.doses_per_day),
      scheduleNotes: r.schedule_notes ?? null,
      indication: r.indication ?? null,
      prescribedBy: r.prescribed_by ?? null,
      startedAt: r.started_at,
      targetDurationDays: r.target_duration_days ?? null,
      targetDurationDoses: r.target_duration_doses ?? null,
      status: r.status,
      endedAt: r.ended_at ?? null,
      isPrescription: item?.is_prescription ?? null,
      strength: item?.strength ?? null,
      vetVisitId: r.vet_visit_id ?? null,
      visitOrigin: r.visit_origin ?? null,
    }
  })
}

export function mapDietTrialRows(rows: DietTrialRow[]): ReportDietTrialInput[] {
  return rows.map((r) => {
    const fi = first(r.food_items)
    return {
      id: r.id,
      foodItemId: r.food_item_id ?? null,
      startedAt: r.started_at,
      targetDurationDays: r.target_duration_days,
      status: r.status,
      completedAt: r.completed_at ?? null,
      // B-455. `completed_at` alone is null on an ABANDONED trial, which the
      // downstream span logic reads as open-ended.
      endedAt: r.ended_at ?? null,
      indication: (r.indication ?? null) as ReportDietTrialInput['indication'],
      outcome: (r.outcome ?? null) as ReportDietTrialInput['outcome'],
      outcomeNotes: r.outcome_notes ?? null,
      stoppedReason: r.stopped_reason ?? null,
      vetName: r.vet_name ?? null,
      // `diet_trials.food_label` is the §3.1 denormalized fallback, and it is what
      // survives archiving the trial food (`food_item_id` is ON DELETE SET NULL).
      // The live join wins when it is there; the stored label is not a second-class
      // value, it is the one that outlives the row.
      foodLabel: foodLabel(fi) ?? r.food_label ?? null,
      primaryProtein: fi?.primary_protein ?? null,
      // B-704 (migration 053) — the owner's stored trial protein, read STORED-FIRST by
      // `trialTargetProtein`; null derives, exactly as today. Never permits (TG-1).
      targetProtein: r.target_protein ?? null,
      targetProteinSetAt: r.target_protein_set_at ?? null,
      // CUL-1041 (migration 068) — §5.1's window provenance. `?? null` on all three,
      // because PostgREST omits a column it cannot read and `undefined` would then
      // reach a reader that switches on `!= null`.
      targetDurationDaysInitial: r.target_duration_days_initial ?? null,
      targetDurationSetAt: r.target_duration_set_at ?? null,
      targetDurationVetDirected: r.target_duration_vet_directed ?? null,
      ...mapFoodProteins(fi),
      allowedFoods: (r.diet_trial_foods ?? []).map((f) => {
        const ffi = first(f.food_items)
        return {
          foodItemId: f.food_item_id,
          foodLabel: f.food_label,
          role: f.role,
          allowedFrom: f.allowed_from,
          allowedUntil: f.allowed_until ?? null,
          primaryProtein: ffi?.primary_protein ?? null,
          brand: ffi?.brand ?? null,
          productName: ffi?.product_name ?? null,
          ...mapFoodProteins(ffi),
        }
      }),
    }
  })
}

/**
 * The scope cascade's rung-1 input: EXAMS ONLY (CUL-2765, R8). A call, text or email the
 * owner logged is not an exam and must never become "since the last visit", so a row whose
 * channel is anything but 'in_clinic' (a missing one included: it fails closed, the window
 * falls to the next rung rather than shortening to a contact) is dropped here, behind the
 * pull's own `.eq('channel', 'in_clinic')`. Two filters on purpose: the query is what the
 * visit-readers guard can see, and this is what the Deno suite can drive.
 */
export function mapVetVisitRows(rows: VetVisitRow[]): ReportVetVisitInput[] {
  return rows.filter((r) => r.channel === 'in_clinic').map((r) => ({
    visitedAt: r.visited_at,
    clinicName: r.clinic_name ?? null,
    vetName: r.vet_name ?? null,
    reason: r.reason ?? null,
  }))
}

/** CUL-2770 — a `vet_visits` row of ANY channel, for the contacts list (never the window). */
export interface VetContactRowIn {
  id: string
  visited_at: string
  channel: string | null
  reason: string | null
  clinic_name: string | null
  vet_name: string | null
}

/** CUL-2770 — a `vet_documents` link, and only the link: no title, date, path or file (Vet Files D14). */
export interface VetDocumentLinkRow {
  id: string
  vet_visit_id: string | null
}

/**
 * CUL-2770 — the contacts list's rows. A channel outside migration 122's CHECK cannot exist on the
 * server; one that somehow did is dropped rather than printed as anything, because printing it as
 * an exam is the one error this feature exists to prevent and printing it as a contact names a
 * channel the record does not hold.
 */
export function mapVetContactRows(rows: VetContactRowIn[], docs: VetDocumentLinkRow[]): ReportVetContactInput[] {
  const linked = new Set(docs.map((d) => d.vet_visit_id).filter((v): v is string => typeof v === 'string'))
  const out: ReportVetContactInput[] = []
  for (const r of rows) {
    if (!isVetChannel(r.channel)) continue
    out.push({
      id: r.id,
      visitedAt: r.visited_at,
      channel: r.channel,
      reason: r.reason ?? null,
      clinicName: r.clinic_name ?? null,
      vetName: r.vet_name ?? null,
      hasDocuments: linked.has(r.id),
    })
  }
  return out
}

/** The rollout flag (migration 122's seed; `lib/appConfig.ts` holds the client's copy of the key). */
export const VET_CONTACTS_FLAG = 'vet_contacts_enabled'

/**
 * CUL-2770 — the contacts list's two pulls, only when `vet_contacts_enabled` resolves on for the
 * pet's OWNER (the verified row's user_id, never a body value). Fails CLOSED: a failed read, a
 * missing key or a malformed value is "off", and off is the report every owner got before PR-08
 * (spec AC 1). `contacts: null` is off; an empty array is on with nothing to list.
 */
export async function pullVetContacts(
  supabase: SupabaseClient,
  petId: string,
  ownerUid: string,
): Promise<{ contacts: ReportVetContactInput[] | null; incomplete: string[] }> {
  let on = false
  try {
    const res = await supabase.from('app_config').select('key, value').eq('key', VET_CONTACTS_FLAG)
    on = !res.error && resolveAllowlistFlagFromRows(res.data as { key: string; value: unknown }[] | null, VET_CONTACTS_FLAG, ownerUid, false)
  } catch {
    on = false
  }
  if (!on) return { contacts: null, incomplete: [] }
  // A failed read is DISCLOSED, never thrown: it is not one of the window's pulls, so it cannot move
  // the window, and refusing a clinic its report over a provenance list is the wrong trade. The
  // section then says in place that the record could not be read in full (render.ts).
  const settle = <T,>(p: Promise<Pull<T>>): Promise<{ rows: T[]; complete: boolean }> =>
    p.catch((e: unknown) => {
      console.error('generate-report vet contacts pull failed:', e instanceof Error ? e.message : String(e))
      return { rows: [] as T[], complete: false }
    })
  const [contactsPull, docsPull] = await Promise.all([
    // visit-read: anyContact — the "Vet contacts in this period" list and a course's source line name every call, text and email as such; the window never reads this pull (it reads the exam-only one above).
    settle(fetchAll<VetContactRowIn>('vet_visits', (r) => r.id, (from, to) =>
      supabase.from('vet_visits').select('id, visited_at, channel, reason, clinic_name, vet_name', { count: 'exact' })
        .eq('pet_id', petId).is('deleted_at', null)
        .order('visited_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to))),
    settle(fetchAll<VetDocumentLinkRow>('vet_documents', (r) => r.id, (from, to) =>
      supabase.from('vet_documents').select('id, vet_visit_id', { count: 'exact' })
        .eq('pet_id', petId).is('deleted_at', null).not('vet_visit_id', 'is', null)
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to))),
  ])
  const incomplete: string[] = []
  if (!contactsPull.complete) incomplete.push('vet_contacts')
  if (!docsPull.complete) incomplete.push('vet_documents')
  return { contacts: mapVetContactRows(contactsPull.rows, docsPull.rows), incomplete }
}

export function mapFeedingArrangementRows(rows: ArrangementRow[]): ReportFeedingArrangementInput[] {
  return rows.map((r) => {
    const fi = first(r.food_items)
    return {
      id: r.id,
      foodItemId: r.food_item_id,
      method: r.method,
      createdAt: r.created_at ?? null,
      endedAt: r.ended_at ?? null,
      activeFrom: r.active_from ?? null,
      activeUntil: r.active_until ?? null,
      isShared: r.is_shared,
      primaryProtein: fi?.primary_protein ?? null,
      ...mapFoodProteins(fi),
      foodLabel: foodLabel(fi),
    }
  })
}

export function mapConditionRows(rows: ConditionRow[]): ReportConditionInput[] {
  return rows.map((r) => ({
    conditionName: r.condition_name,
    status: r.status,
    diagnosedAt: r.diagnosed_at ?? null,
  }))
}

export function mapAttachmentRows(rows: AttachmentRow[]): ReportAttachmentInput[] {
  return rows.map((r) => ({
    id: r.id,
    eventId: r.event_id,
    storagePath: r.storage_path,
    mimeType: r.mime_type ?? null,
    sortOrder: r.sort_order ?? 0,
  }))
}

export function mapCaptureChangeRows(rows: CaptureChangeRow[]): ReportCaptureChangeInput[] {
  return rows.map((r) => ({
    changeKey: r.change_key,
    firstSeenAt: r.first_seen_at,
    createdAt: r.created_at,
  }))
}

// ── PR 7 — incident-photo fetch/strip/embed (the ONLY I/O between assemble + render) ──

type PhotoMediaType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'

/**
 * Sniff the transform output's real format from its magic bytes. imgproxy may hand back JPEG,
 * WebP or PNG regardless of the stored mime_type (which we treat as advisory only), so we detect
 * the actual bytes and label the data: URI accordingly. Pure + exported for offline tests.
 */
export function detectPhotoMediaType(bytes: Uint8Array): PhotoMediaType {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif'
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return 'image/webp'
  // Unknown → default to jpeg (the transform's usual output); the WebView/PDF sniff the bytes too.
  return 'image/jpeg'
}

/** Base64 a Uint8Array in chunks (String.fromCharCode(...bytes) blows the arg limit on a big image). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

/**
 * Fetch ONE photo as an EXIF/GPS-stripped, downscaled data: URI — or null on ANY failure.
 *
 * The Supabase Storage image transform (imgproxy) RE-ENCODES the image, stripping all EXIF/GPS
 * metadata AND downscaling it — the load-bearing privacy control (spec §8). We fetch ONLY through
 * the transform and NEVER fall back to the raw original (which carries the camera's GPS tags), so a
 * transform failure yields null (→ the render's honest placeholder), never a leaked raw frame.
 *
 * Service role is required to read a private-bucket object; it is safe here because `path` came
 * from an RLS-scoped enumeration of the VERIFIED owner's pet (event_attachments, RLS by ownership),
 * never a request-supplied path. No signed URL is minted or persisted (AC-7). Paths are never logged.
 */
async function fetchStrippedPhotoDataUri(adminClient: SupabaseClient, path: string, shape: KeyShape): Promise<string | null> {
  try {
    // CUL-1456: only a key of exactly this pet's photo shape reaches Storage. A refused
    // key reads as a failed transform: the disclosed placeholder, never another account's photo.
    const { data, error } = await checkedDownload(adminClient, 'nyx-event-attachments', path, shape, {
      transform: {
        width: PHOTO_EMBED_EDGE_PX,
        height: PHOTO_EMBED_EDGE_PX,
        resize: 'contain',
        quality: PHOTO_EMBED_QUALITY,
      },
    })
    if (error || !data) {
      console.warn(`generate-report: photo transform unavailable (${error?.message ?? 'no data'}) — placeholder`)
      return null
    }
    if (data.size === 0 || data.size > MAX_EMBED_IMAGE_BYTES) {
      console.warn(`generate-report: transformed photo out of size bounds (${data.size} bytes) — placeholder`)
      return null
    }
    const bytes = new Uint8Array(await data.arrayBuffer())
    return `data:${detectPhotoMediaType(bytes)};base64,${bytesToBase64(bytes)}`
  } catch (err) {
    console.warn(`generate-report: photo fetch failed (${err instanceof Error ? err.message : String(err)}) — placeholder`)
    return null
  }
}

/**
 * Populate each incident photo's data: URI (mutates the snapshot's manifest in place — the ONE I/O
 * step between pure assembly and pure render). Safety-flagged photos are attempted FIRST so a blood/
 * foreign frame is never the one dropped by the cap; the rest follow the manifest's most-recent-first
 * order. Attempts are capped at MAX_EMBEDDED_PHOTOS (bounds response size + isolate work); photos left
 * unembedded (over the cap OR a failed transform) keep dataUri=null → a DISCLOSED render placeholder.
 * Sequential — one transient blob at a time; the accumulated base64 is bounded by the cap.
 */
export async function embedIncidentPhotos(
  adminClient: SupabaseClient,
  photos: IncidentPhoto[],
  petId: string,
): Promise<{ total: number; embedded: number; omitted: number }> {
  const total = photos.length
  if (total === 0) return { total: 0, embedded: 0, omitted: 0 }
  // Safety-flagged first, else preserve the snapshot's most-recent-first order (stable sort).
  const order = [...photos].sort((a, b) => (a.safety ? 0 : 1) - (b.safety ? 0 : 1))
  let embedded = 0
  let attempts = 0
  for (const p of order) {
    if (attempts >= MAX_EMBEDDED_PHOTOS) break
    attempts++
    const uri = await fetchStrippedPhotoDataUri(adminClient, p.storagePath, eventPhotoShape(petId))
    if (uri) {
      p.dataUri = uri
      embedded++
    }
  }
  return { total, embedded, omitted: total - embedded }
}

/**
 * CUL-1548 — whether the owner asked for their Noticed notes in this report. TRUE ONLY ON AN
 * EXPLICIT `true`; absent, `null`, `"true"`, `1` and every other shape mean OFF.
 *
 * The default used to be ON (CUL-875), so "an older client that sends nothing" kept the
 * spec's default. No such client exists: every build that can show the notes switch sends
 * the field (since #830, 2026-09-11), and every build from before it has no Noticed surface
 * at all, so its silence means "there is no control", never "the control is on". A server
 * that prints notes on silence prints them behind a control nobody was shown. Failing
 * closed is the only direction a privacy toggle may fail (the `rls-privacy-reviewer`).
 *
 * `includeNotes` wins over the snake_case alias when both are present, as before.
 */
export function parseIncludeNotes(body: { includeNotes?: unknown; include_notes?: unknown }): boolean {
  const raw = body.includeNotes ?? body.include_notes
  return raw === true
}

/**
 * The event-pull floor: far enough back to fully cover the resolved window (even a
 * long since-visit range) plus CHERRY_PICK_LOOKBACK_DAYS of pre-window history for
 * the custom-window out-of-range disclosure, and at least BASE_LOOKBACK_DAYS.
 * Pure + exported so the boundary math is unit-tested, not asserted.
 *
 * DELIBERATE BOUND (Data Scientist sign-off, PR 5): the §6 cherry-pick disclosure
 * ("N symptom events outside this range") is therefore computed over at most ~this
 * lookback, not the pet's full record — so for a pet tracked well beyond it with an
 * old symptom cluster and a recent custom window, the out-of-window count can
 * UNDERstate. Accepted for v1: it mirrors generate-signal's own 180-day precedent,
 * keeps the query on the (pet_id, occurred_at) index, and the disclosure is a
 * trust signal, not a load-bearing count. Revisit if real-vet feedback wants
 * full-history cherry-pick accounting (would widen the pull for long-tracked pets).
 *
 * B-613 ADDS A THIRD TERM, and only for the trial. `since_visit` truncates a long trial
 * by construction, and the trial block now discloses what was logged in the days it
 * crops — a count that is only honest if the pull actually reached them. The stretch is
 * bounded by TRIAL_CROP_LOOKBACK_CAP_DAYS and is a floor, not a target: assembly compares
 * this instant against the trial's start and renders "at least N" when the pull fell
 * short, so the cap costs a word rather than a claim.
 *
 * `trialStartIso` is the start of the trial `selectReportTrial` picks — the SAME predicate
 * the block itself is built from, called with the same arguments, never a second
 * "which trial is this report about?" test. A divergent copy is what once anchored a
 * window on an abandoned trial while the block described an active one.
 */
export function computeLookbackIso(
  scope: ReportScope,
  nowMs: number,
  trialStartIso: string | null = null,
): string {
  const windowStartMs = Date.parse(`${scope.startDate}T00:00:00.000Z`)
  const windowFloor = Number.isNaN(windowStartMs)
    ? nowMs
    : windowStartMs - CHERRY_PICK_LOOKBACK_DAYS * MS_PER_DAY
  const baseFloor = nowMs - BASE_LOOKBACK_DAYS * MS_PER_DAY
  // The trial term never RAISES the floor — `Math.min` over all three — so a trial that
  // starts inside the window (the first report of any trial) leaves the pull exactly as
  // it was, and this can only ever widen.
  // Mixed meals (CUL-2052, spec §6.1): the switch ONTO the trial diet happens before Day 1,
  // so the pull reaches `TRANSITION_LOOKBACK_DAYS` behind the trial's start. Floored at Day 1
  // it made "first fed" come back empty for every trial older than the window, and the
  // disclosure silently vanished (pass 1, break 6b, one layer down).
  const trialMs = trialStartIso === null ? NaN : Date.parse(trialStartIso) - TRANSITION_LOOKBACK_DAYS * MS_PER_DAY
  const trialFloor = Number.isNaN(trialMs)
    ? Infinity
    : Math.max(
        trialMs,
        Number.isNaN(windowStartMs) ? -Infinity : windowStartMs - TRIAL_CROP_LOOKBACK_CAP_DAYS * MS_PER_DAY,
      )
  return new Date(Math.min(windowFloor, baseFloor, trialFloor)).toISOString()
}

// The generation body, factored out of the HTTP handler so it is unit-testable with
// an injected client + reference `now` (no Deno.serve, no Date.now()).
export async function generateReportForPet(
  supabase: SupabaseClient,
  petId: string,
  nowMs: number,
  requestedWindow: { startDate: string; endDate: string } | null,
  /**
   * CUL-875 / §9 rule 4 — who this render is for. REQUIRED, with no default, and
   * positioned AHEAD of the optional arguments so it cannot become one.
   *
   * IT HAD A DEFAULT AND THE DEFAULT WAS THE BREAK. The reasoning written here was that
   * the `shared_link` arm carries no notes field, so a mint "cannot reach the owner
   * default by omission — it has to be constructed, and constructing it excludes the
   * notes". That is true of `ReportInput.audience`, which is required in the pure layer;
   * it was transplanted one level up onto a signature where it stopped holding. The
   * `rls-privacy-reviewer` proved it end to end: a seven-argument call
   * (`generateReportForPet(c, pet, now, null, null, null, 'UTC')`) type-checked under
   * `--strict`, took the owner arm by omission, and printed the owner's private sentence
   * into the artifact. The union forbids WRITING `shared_link + notes`; the default handed
   * you `owner + notes` for writing nothing at all.
   *
   * So the safety is back where it can be checked: `tsc` now makes PR 6's mint decide,
   * because it cannot call this function without saying who is reading. A default on a
   * privacy decision is not a convenience — it is the decision, taken silently.
   */
  audience: ReportAudience,
  callerJwt: string | null = null,
  // PR 7 — service-role client used ONLY to download incident-photo bytes (private bucket) for the
  // paths RLS already scoped to the verified owner's pet. Null ⇒ photos are not embedded (their
  // dataUri stays null → the render shows placeholders): the report still generates. The unit tests
  // pass null (no live Storage); the handler passes a real admin client.
  adminClient: SupabaseClient | null = null,
  // B-443 — the caller's device IANA zone, preferred over the stored profile zone so the
  // report's trial "Day N" buckets by the same clock the owner's card does. Default null ⇒
  // stored zone (the pre-B-443 behaviour), so every existing call site is unaffected.
  requestTimezone: string | null = null,
  // CUL-2290 (PM ruling (a)): the layout the caller ASKED for. v2 renders only when this is 'v2'
  // AND `report_document_v2` resolves on for the JWT-verified caller; anything else is v1. The
  // default is v1, the layout every caller already gets, so omitting it changes nothing.
  documentRequest: 'v1' | 'v2' = 'v1',
  // VR2-20 (CUL-2300): keeps the v2 render as a draft saved copy (savedCopy.ts). Null ⇒ nothing is
  // saved and the colophon carries no short id, the render every caller before PR-20 got. Only the
  // handler passes one, bound to the JWT-verified uid; it runs only on the v2 document.
  saveCopy: SaveCopy | null = null,
  // PR-23b (CUL-2454): the attachment ids the owner left out, already parsed (`parsePhotosLeftOut`).
  // Honoured on the v2 document only; see `applyPhotosLeftOut`. Default none, every caller before.
  photosLeftOut: readonly string[] = [],
): Promise<{ status: number; body: Record<string, unknown> }> {
  const built = await buildReportSnapshotForPet(supabase, petId, nowMs, requestedWindow, audience, callerJwt, requestTimezone)
  if (built.kind === 'response') return { status: built.status, body: built.body }
  const { timezone } = built

  // CUL-2290 — which document. v2 needs BOTH the request and the flag; the flag is read only when
  // v2 was asked for, so a v1 request costs no extra read. PR-23b (R5): read BEFORE the embed, so
  // the owner's choice is applied (v2) or dropped (v1) before any photo is fetched.
  const documentV2On = documentRequest === 'v2' ? await reportDocumentV2On(supabase, callerJwt) : null
  // The past-window stopgap (PM ruling (a) on CUL-2370, past windows only by ruling (b)): a past window renders as
  // v1 even with the flag on, exactly as a flag-off account gets it. Decided here and only here, so
  // print, phone, preview, exam room and saved copy all follow this one response.
  const v1Fallback = documentV2On === true ? v1FallbackOf(built.snapshot) : null
  const renderV2 = documentV2On === true && v1Fallback === null
  // PR-23b (CUL-2454): the picker's list is every photo the report held before the owner's choice,
  // so a photo left out can be offered back. v2 only: v1 has no picker.
  const photos = renderV2 ? photoManifestOf(built.snapshot.incidentPhotos) : null
  // The split, on the assembled manifest, before the embed (R1): a left-out photo is never fetched
  // and never takes an embed slot. v1 gets the snapshot back untouched (CUL-2590 guard 2).
  const { snapshot, leftOutCount } = applyPhotosLeftOut(built.snapshot, photosLeftOut, renderV2)

  // 4. (PR 7) embed the incident-photo bytes → pure render.
  //    assembleReport built the photo MANIFEST (which incidents, order, safety class); the ONE I/O
  //    step is fetching each photo through the EXIF-stripping/downscaling transform (never the raw
  //    original) and setting its data: URI in place; renderReport then bakes them into the HTML/PDF.
  let photoStats = { total: snapshot.incidentPhotos.length, embedded: 0, omitted: snapshot.incidentPhotos.length }
  if (adminClient && snapshot.incidentPhotos.length > 0) {
    photoStats = await embedIncidentPhotos(adminClient, snapshot.incidentPhotos, petId)
  }
  // VR2-17 (CUL-2297): the v2 path builds ONE document and lays it out twice, the printed page
  // (`html`, what the PDF and every caller before the preview read) and the phone reflow
  // (`phone_html`, the preview's main frame). One build, so the two can never disagree on a word,
  // a flag or an order (spec §3.4, §10.2). v1 has no phone layout: `phone_html` is null there.
  // VR2-20 (CUL-2300): with a saver, the draft row is written first so its short id prints in the
  // colophon, and the print HTML stored is byte-for-byte the `html` returned (the copy that is sent).
  let saved: SaveResult<DocumentV2> | null = null
  if (renderV2) {
    // The surname ONLY from `last_name` (spec §5.7): never the email fallback `ownerName` takes.
    const owner = await readOwnerNames(supabase)
    const render = (shortId: string | null): Rendered<DocumentV2> => {
      const d = buildDocumentV2(snapshot, { owner, shortId, questions: [] })
      return { doc: d, html: renderPrintV2(d) }
    }
    saved = saveCopy !== null
      ? await saveCopy({
          petId,
          startDate: snapshot.scope.startDate,
          endDate: snapshot.scope.endDate,
          scopeBasis: snapshot.scope.basis,
          params: {
            requested_window: requestedWindow,
            timezone: requestTimezone,
            include_look_notes: audience.kind === 'owner' ? audience.includeLookNotes : false,
          },
          snapshot,
          photosLeftOut: leftOutCount,
        }, render)
      : { saved: false, rendered: render(null) }
  }
  const doc = saved !== null ? saved.rendered.doc : null
  const html = saved !== null ? saved.rendered.html : renderReport(snapshot)
  const phoneHtml = doc !== null ? renderPhoneV2(doc) : null

  return {
    status: 200,
    body: {
      html,
      phone_html: phoneHtml,
      // Spec §3.6: which renderer ran and the flag it read (null: not read, because v1 was asked for).
      report_version: renderV2 ? 'v2' : 'v1',
      report_flags_read: { [REPORT_DOCUMENT_FLAG]: documentV2On },
      // Why a v2 request with the flag on got v1 (the past-window stopgap); null otherwise.
      report_v1_fallback: v1Fallback,
      // VR2-20 (CUL-2300): the draft saved copy this render is, for `mode: 'keep'` at send. Null:
      // not saved (v1, or the save failed), and the report still sends.
      report_id: saved !== null && saved.saved ? saved.reportId : null,
      pet_name: snapshot.signalment.name,
      start_date: snapshot.scope.startDate,
      end_date: snapshot.scope.endDate,
      scope_basis: snapshot.scope.basis,
      // Owner-visibility (spec §8 "the mitigation is owner visibility"): the app surfaces the count
      // so the owner knows how many of their photos this report hands to the vet. The interactive
      // "tap to exclude any" review is the deferred fast-follow (B-243) that builds on this count.
      // PR-23b: the photos THIS report hands over, after the owner's choice.
      photo_count: photoStats.total,
      photo_embedded: photoStats.embedded,
      photo_omitted: photoStats.omitted,
      // PR-23b (CUL-2454, R7, R4): the picker's list, v2 only, null on v1. Every photo held before
      // the owner's choice; no storage path, no URL, no mark of which were left out.
      photos,
      // R-16 (CUL-998 / CUL-861) — the report's own verdict that its trial has no
      // allowed-food list, returned so the owner hears it on the report screen BEFORE
      // Send, with a door to set the list up, rather than reading it in front of the vet.
      // Scoped to a running trial and to the list's absence (never the unhydrated-set
      // heuristic) — the reasons are on `trialAllowedListMissing`. The app treats an
      // absent field as false, so a client built before this deploys shows nothing.
      trial_allowed_list_missing: trialAllowedListMissing(snapshot.trial, nowMs, timezone),
    },
  }
}

/** VR2-20 (CUL-2300) — saves the v2 render as a draft copy; see `saveDraft`. */
export type SaveCopy = (input: DraftInput, render: (shortId: string | null) => Rendered<DocumentV2>) => Promise<SaveResult<DocumentV2>>

/** What `buildReportSnapshotForPet` hands back: the assembled snapshot, or the response to send. */
export type BuiltReportSnapshot =
  | {
      kind: 'snapshot'
      snapshot: ReportSnapshot
      timezone: string | null
      vetVisits: ReportVetVisitInput[]
      dietTrials: ReportDietTrialInput[]
      /** The §6 cascade's own window, resolved when no window was requested; null otherwise. */
      defaultScope: ReportScope | null
    }
  | { kind: 'response'; status: number; body: Record<string, unknown> }

/**
 * Steps 1 to 4 of the report: the ownership re-check, the window, the pulls and the pure assembly,
 * stopping before any photo byte is fetched or any HTML is written. `generateReportForPet` renders
 * from it; the composer (VR2-16, `composer.ts`) reads its counts and flags. One build, so the
 * composer's numbers are the report's numbers (spec §3.1).
 */
export async function buildReportSnapshotForPet(
  supabase: SupabaseClient,
  petId: string,
  nowMs: number,
  requestedWindow: { startDate: string; endDate: string } | null,
  /** Required, no default: the same rule as `generateReportForPet`'s (CUL-875). */
  audience: ReportAudience,
  callerJwt: string | null,
  requestTimezone: string | null,
): Promise<BuiltReportSnapshot> {
  const nowIso = new Date(nowMs).toISOString()

  // 1. Ownership re-check (confused-deputy guard) + signalment + the window-
  //    determining rows. All RLS-scoped by the caller's JWT — a pet the caller
  //    does not own returns null → 404. Owner name + tz come from the caller's own
  //    profile (RLS: auth.uid() = id), the PIMS-filing identity (spec §7.1).
  //
  //    CUL-975 — `vet_visits` and `diet_trials` paginate like every other pull, and these
  //    two matter MORE than a count does: they are the scope cascade's rungs 1 and 2, so a
  //    truncated pull here does not shorten a number, it MOVES THE REPORT'S WINDOW. `pets`
  //    and `user_profiles` are `.maybeSingle()` and cannot truncate.
  const [petRes, profileRes, vetVisitsPull, dietTrialsPull, householdPull] = await Promise.all([
    supabase
      .from('pets')
      .select('id, user_id, name, species, breed, sex, date_of_birth, date_of_birth_precision, weight_kg')
      .eq('id', petId)
      .maybeSingle(),
    supabase.from('user_profiles').select('display_name, timezone').maybeSingle(),
    // CUL-899 VV-1 — `.is('deleted_at', null)` is the most consequential member of
    // that PR's reader sweep: these rows ARE the scope cascade's rung 1, so a visit
    // the owner deleted would keep setting the report's window start. It lands on
    // `main` INERT — live is v13 (Jul 18) and this function's redeploy rides CUL-19,
    // which gains this reader as a third rider. That inertness is exactly why the
    // delete CONTROL waits for VV-6: shipping the control first would hide a visit
    // in the app while the deployed report still counted it.
    // visit-read: exam — rung 1 and the composer's since-visit window (CUL-2765, R8).
    fetchAll<VetVisitRow>('vet_visits', (r) => r.id, (from, to) =>
      supabase.from('vet_visits').select('id, visited_at, clinic_name, vet_name, reason, channel', { count: 'exact' })
        .eq('pet_id', petId).is('deleted_at', null).eq('channel', 'in_clinic')
        .order('visited_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to)),
    // A NOTE FOR WHOEVER ADDS THE NEXT COMMENT TO THIS CHAIN, not about the columns
    // (the select says what they are): `guards/reportPullPagination.test.ts` reads
    // 2,000 characters from `.from(` and a rationale written INSIDE the select pushed
    // `count: 'exact'` out of that window — the guard went red on a pull that pages
    // perfectly well (measured, CUL-1038). Its bound is deliberate (C-4: a fixed
    // window that reaches into the next query is not a slice of the object under
    // test), so prose about this pull belongs here, above the call, and never in the
    // chain. `target_duration_days_initial` is the coverage freeze's input (CUL-1038);
    // its two siblings are the window-change sentence's (CUL-1041).
    fetchAll<DietTrialRow>('diet_trials', (r) => r.id, (from, to) =>
      supabase
      .from('diet_trials')
      .select(
        'id, food_item_id, started_at, target_duration_days, status, completed_at, ended_at, ' +
          'indication, outcome, outcome_notes, stopped_reason, food_label, vet_name, ' +
          // B-704 migration 053 — the owner's stored trial protein feeds the report's
          // stored-first naming (§7.4). Selecting it is inert until `generate-report` is
          // redeployed; that redeploy rides the standing B-494 gate, never on its own.
          'target_protein, target_protein_set_at, ' +
          // CUL-1041 migration 068 — the window's provenance (§5.1). `set_at` is THE
          // predicate for "did this window move?"; `initial` is never compared against
          // the current target to decide that, and NULL means "not recorded" rather
          // than a number. Selecting these is inert until `generate-report` redeploys.
          'target_duration_days_initial, target_duration_set_at, target_duration_vet_directed, ' +
          `food_items(food_type, format, ${FOOD_PROTEIN_COLS}, brand, product_name), ` +
          // The allowed set (§3.2) — rung 1 of §5.3, and the only reason the report
          // can tell a vet-permitted treat from a contaminant. Soft-deleted rows are
          // filtered in the embed: a food the owner REMOVED from the list must stop
          // permitting feedings, and `allowed_until` is not written on a delete.
          'diet_trial_foods(food_item_id, food_label, role, allowed_from, allowed_until, ' +
          `food_items(${FOOD_PROTEIN_COLS}, brand, product_name, format))`,
        { count: 'exact' },
      )
      .is('diet_trial_foods.deleted_at', null)
      .eq('pet_id', petId)
      // Newest-first on a TOTAL key. `started_at` alone is not one (two trials can start
      // the same day), and an unstable sort repeats and skips rows at every page seam.
      .order('started_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // CUL-979 — THE HOUSEHOLD, and the first read in this function outside the subject
    // pet's own row. It stays on the USER-SCOPED client, so RLS (`pets_owner`:
    // `auth.uid() = user_id`, migration 001) is its scope — the caller's own pets and
    // nobody else's, with no user id taken from anywhere but the JWT and no id taken from
    // the request body. It selects a species, an id and an owner: the id only so the
    // subject can be excluded below by the row ownership is verified against, the owner
    // only so the count is bound to THE SUBJECT'S OWNER in code as well as by policy;
    // `mapHouseholdRows` drops both, so a name, a weight, a condition or an event of
    // another animal has no path to the page. The owner predicate is defence in depth the
    // `rls-privacy-reviewer` measured rather than argued: this is the one query here with
    // no tenant predicate of its own, and under a widened `pets` policy (the shared-care
    // Open Question) or a bypassed one it printed another household's animals onto this
    // pet's signalment. `is_active = true` is the archive filter, and it is the only
    // liveness filter the table CAN take: `pets` has no soft-delete column (account
    // deletion hard-purges). Paged like every pull here (CUL-975) — a household is a
    // handful of rows, but "a handful" is a judgement the deployed function cannot
    // re-check, and a short read is disclosed on page 1 as one.
    fetchAll<HouseholdPetRow>('pets', (r) => r.id, (from, to) =>
      supabase.from('pets').select('id, species, user_id', { count: 'exact' })
        .eq('is_active', true)
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to)),
  ])

  // A real error on the pet load must NOT masquerade as a 404 ("you don't own this
  // pet") — that would hide a backend fault as an authorization result. Throw → 500;
  // only a genuine null (not found OR not owned) is the 404.
  if (petRes.error) throw new Error(`pets read failed: ${petRes.error.message}`)
  const petRow = petRes.data as PetRow | null
  if (!petRow) {
    // Not found OR not owned — indistinguishable by design (no ownership oracle).
    return { kind: 'response', status: 404, body: { error: 'Pet not found' } }
  }
  if (profileRes.error) throw new Error(`user_profiles read failed: ${profileRes.error.message}`)

  // EN-F (Engines v3 PR-11a): the Engines flag for the pet's OWNER (the verified row's
  // user_id, never a body value), failing closed. Required on ReportInput and read by
  // nothing yet, so the report is unchanged; see ReportInput.engineFlags.
  const engineFlags = await readEngineFlags(supabase, petRow.user_id)
  // CUL-2770 — started here, awaited after the main pulls: it reads nothing they need.
  const vetContactsP = pullVetContacts(supabase, petId, petRow.user_id)

  // CUL-2676 — the card Home showed: the pet's latest Signal row, read with the caller's JWT
  // like every read here (RLS scopes it to the owner), the query generate-signal reads its prior
  // row with. Home holds a burden card at the previous Signal's tier over an incomplete read, and
  // the report's burden row states the louder of that tier and its own (report.ts
  // `burdenTierFromCard`). Logged, never thrown: the card can only raise a tier or qualify the
  // row, so a failed read costs the report a confirmation, never the report.
  // JWT CLIENT ONLY; never the admin client. The read is scoped by RLS alone (ai_signals_owner):
  // a service-role caller (a future share-link view) must pair it with the verified pet's owner,
  // or skip it and state the computed tier (rls-privacy-reviewer, CUL-2676).
  let ownerSignal: OwnerSignalRead | null = null
  // A failed read is unknown, never "no card": the burden row then says it could not check the
  // ask against the card (adversarial pass, CUL-2676).
  try {
    const { data: signalRow, error: signalError } = await supabase
      .from('ai_signals')
      .select('findings, generated_at')
      .eq('pet_id', petId)
      .order('expires_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (signalError) {
      ownerSignal = { readFailed: true }
      console.warn('generate-report: ai_signals read failed; the burden row says so:', signalError.message)
    } else if (signalRow) {
      const row = signalRow as { findings: unknown; generated_at: string | null }
      ownerSignal = { findings: row.findings, generatedAt: row.generated_at }
    }
  } catch (signalErr) {
    ownerSignal = { readFailed: true }
    const detail = signalErr instanceof Error ? signalErr.message : String(signalErr)
    console.warn('generate-report: ai_signals read failed; the burden row says so:', detail)
  }

  const profile = profileRes.data as { display_name: string | null; timezone: string | null } | null
  const pet = mapPet(petRow)
  let ownerName = profile?.display_name?.trim() || null
  // §7.1 PIMS-filing fallback (PM, 2026-07-03): when no display name is set, fall back to
  // the caller's account email — a filing/contact identity beats "Owner: not recorded",
  // and the JWT is already gateway-verified (verify_jwt=true). A failure here must never
  // sink the report: a report without an owner line beats no report.
  if (!ownerName && callerJwt) {
    try {
      const { data: userData, error: userErr } = await supabase.auth.getUser(callerJwt)
      if (!userErr) ownerName = userData.user?.email?.trim() || null
    } catch (_err) {
      // Leave null → renders "Owner: not recorded".
    }
  }
  // Prefer the request's device zone, then the stored profile zone, then null (→ UTC). The
  // stored zone can lag the device (a never-stamped profile still carries migration 001's
  // `America/New_York` default), so trusting it alone let the report disagree with the card
  // for a non-New-York owner; the device zone the client sends is the one the card uses (B-443).
  const timezone = resolveIanaZone(requestTimezone, profile?.timezone)
  const vetVisits = mapVetVisitRows(vetVisitsPull.rows)
  const dietTrials = mapDietTrialRows(dietTrialsPull.rows)

  // 2. Resolve the window (§6 cascade) from the small window-determining rows, so
  //    the heavy event pull can be bounded to cover exactly that window (+ buffer).
  //    The five fields the cascade actually reads (`ScopeResolutionInput`), not a stub
  //    report with a dozen empty arrays: the window has never depended on events, doses,
  //    photos or the render's audience, and the stub only existed because the parameter
  //    was typed as the whole input.
  const scope = resolveScope({ now: nowIso, timezone, requestedWindow, dietTrials, vetVisits })
  // The trial the block will describe, resolved HERE only to bound the pull (B-613). One
  // predicate, one call shape — `report.ts` calls the same function with the same window
  // and grace, so the pull is stretched for exactly the trial the block reports on.
  const reportTrialForPull = selectReportTrial(dietTrials, scope, timezone, TRIAL_ANCHOR_GRACE_DAYS)
  const lookbackIso = computeLookbackIso(scope, nowMs, reportTrialForPull?.startedAt ?? null)

  // 3. Pull the remaining rows — every read RLS-scoped by the caller's JWT.
  //
  //    CUL-975 — every pull below except `looks` goes through `fetchAll`: it pages until
  //    the result set is exhausted and reports whether it got there. Each one is ordered
  //    NEWEST-FIRST ON A TOTAL KEY (`<time> DESC, id DESC`); the direction makes any
  //    residual shortfall drop the OLDEST rows, and the `id` tiebreaker is what makes the
  //    paging itself sound — none of these time columns is unique, and under a non-total
  //    sort tied rows can come back in a different order per page, repeating some and
  //    skipping others at every seam. `looks` keeps its deliberate single-page cap.
  const [
    eventsPull,
    aiPull,
    weightPull,
    dosesPull,
    medsPull,
    arrangementsPull,
    conditionsPull,
    attachmentsPull,
    looksRes,
    captureChangeRes,
  ] = await Promise.all([
    // All non-deleted events over the lookback (every type — report.ts scopes,
    // dedups and filters by type internally; meals carry their food join).
    // THE PULL CUL-975 WAS ABOUT. It was bare — no `.order()`, no `.limit()`, no
    // `.range()` — so PostgREST capped it at `max-rows` and, with no ORDER BY, Postgres
    // returned physical (insertion) order: the cap kept the OLDEST 1,000 and dropped the
    // NEWEST. `events` is the pull that crosses the cap first, and this document is the
    // one where that reads as a pet getting better.
    fetchAll<EventRow>('events', (r) => r.id, (from, to) =>
      supabase
      .from('events')
      .select(
        'id, event_type, occurred_at, occurred_at_confidence, occurred_at_earliest, occurred_at_latest, ' +
          'severity, notes, created_at, ' +
          `meals(food_item_id, intake_rating, quantity, component_count, food_items(food_type, format, ${FOOD_PROTEIN_COLS}, brand, product_name)), ` +
          MEAL_BOWL_SELECT(`food_type, format, ${FOOD_PROTEIN_COLS}, brand, product_name`),
        { count: 'exact' },
      )
      .eq('pet_id', petId)
      .is('deleted_at', null)
      .gte('occurred_at', lookbackIso)
      // The one pull that can order by the clinical instant itself — every count on
      // page 1 is derived from these rows, so this is the ordering that matters most.
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Vomit phenotype source (migration 013). Keyed by pet_id; report.ts looks each
    // up by event_id. No occurred_at column → pulled for the pet (bounded, sparse).
    // No `occurred_at` here (it lives on the parent event), so the order is by when the
    // read was WRITTEN. `created_at` is not the incident's instant — a backdated incident
    // analysed today sorts newest — so the newest-first claim is "most recently analysed",
    // not "most recent incident". `event_id` is UNIQUE on this table (1:1 with events).
    fetchAll<AiAnalysisRow>('event_ai_analysis', (r) => r.event_id, (from, to) =>
      supabase
      .from('event_ai_analysis')
      .select(
        'event_id, status, colour, contents, consistency, blood_present, bile_present, ' +
          'foreign_material_present, foreign_material_note, ' +
          'stool_consistency, stool_colour, stool_blood_present, stool_blood_type, stool_mucus_present, ' +
          'edited_at',
        { count: 'exact' },
      )
      .eq('pet_id', petId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Weigh-ins (migration 024) — timing + soft-delete come from the parent event.
    fetchAll<WeightRow>('weight_checks', (r) => r.event_id, (from, to) =>
      supabase
      .from('weight_checks')
      .select('event_id, weight_kg, source, source_basis, created_at, events(occurred_at, deleted_at)', { count: 'exact' })
      .eq('pet_id', petId)
      // `created_at`, not the weigh-in's instant — that is on the embedded parent and
      // PostgREST cannot ORDER a page by an embedded column reliably. `event_id` is UNIQUE.
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Administered doses (migration 020/023) — timing + soft-delete from the parent.
    // medication_administrations has TWO FKs to events (event_id + B-156's
    // paired_event_id), so the embed MUST name the constraint or PostgREST 201s
    // (the B-196 ambiguity crash) — disambiguate to the parent-dose FK.
    fetchAll<DoseRow>('medication_administrations', (r) => r.event_id, (from, to) =>
      supabase
      .from('medication_administrations')
      .select(
        'event_id, medication_id, medication_item_id, adherence, dose_amount, paired_event_id, how_given, ' +
          'events!medication_administrations_event_id_fkey(occurred_at, deleted_at)',
        { count: 'exact' },
      )
      .eq('pet_id', petId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Regimens (migration 020) — spans + the item join for strength/is_prescription.
    // No deleted_at (a regimen is "ended", not soft-deleted) and no lookback filter
    // (an old completed course is a valid historical confounder; report.ts scopes).
    fetchAll<MedicationRow>('medications', (r) => r.id, (from, to) =>
      supabase
      .from('medications')
      .select(
        'id, medication_item_id, drug_name, dose_amount, route, doses_per_day, schedule_notes, ' +
          'indication, prescribed_by, started_at, target_duration_days, target_duration_doses, ' +
          'status, ended_at, vet_visit_id, visit_origin, medication_items(is_prescription, strength)',
        { count: 'exact' },
      )
      .eq('pet_id', petId)
      // `created_at` rather than the clinically nicer `started_at`, which is nullable —
      // NULLs sort together and would make the newest-first claim untrue for exactly the
      // rows that carry no start date.
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Free-fed / meal-fed standing facts (B-040). No lookback: a bowl set long ago
    // and still down is a current standing exposure; the window overlap is resolved
    // in report.ts. Soft-deleted arrangements excluded.
    fetchAll<ArrangementRow>('feeding_arrangements', (r) => r.id, (from, to) =>
      supabase
      .from('feeding_arrangements')
      .select(
        `id, food_item_id, method, created_at, ended_at, active_from, active_until, is_shared, food_items(${FOOD_PROTEIN_COLS}, brand, product_name, format)`,
        { count: 'exact' },
      )
      .eq('pet_id', petId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    fetchAll<ConditionRow>('conditions', (r) => r.id, (from, to) =>
      supabase.from('conditions').select('id, condition_name, status, diagnosed_at', { count: 'exact' })
        .eq('pet_id', petId)
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to)),
    // Incident-photo attachments (migration 003, PR 7). RLS-scoped by pet ownership, so this
    // enumerates ONLY the verified owner's pet's attachments — the trusted path set later handed
    // to the service-role Storage download. report.ts scopes to window observation incidents; a
    // meal/food photo pulled here is simply never surfaced as an incident. Metadata rows are tiny,
    // so no lookback bound is needed (the storage fetch itself is capped in embedIncidentPhotos).
    fetchAll<AttachmentRow>('event_attachments', (r) => r.id, (from, to) =>
      supabase.from('event_attachments').select('id, event_id, storage_path, mime_type, sort_order', { count: 'exact' })
        .eq('pet_id', petId)
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(from, to)),
    // CUL-875 — the daily looks (migration 064). THE ONE PLACE IN supabase/functions/
    // WHERE A LOOK'S NOTE IS SELECTED (guards/lookNotes.test.ts pins it at exactly one;
    // spec T-22 / §9 rule 1 — the note's only home on this document is its appendix).
    //
    // The `events` embed is load-bearing, not metadata: `looks` has no soft-delete of
    // its own, so a look the owner took back — and the sentence she typed with it —
    // survives at rest, and `mapLookRows` drops it on the parent's `deleted_at`. The
    // embed names no constraint because `looks` has a single FK to `events` (unlike
    // medication_administrations' two, the B-196 ambiguity crash).
    //
    // NO DATE BOUND, and an EXPLICIT ORDER + CAP instead. The pre-first-day coverage
    // clause ("answered on 118 days before it since May 3") reads back past the window
    // by design, so a `.gte` would make that sentence a statement about the query. The
    // cap is what stops an unbounded pull, and the ORDER is what makes it safe:
    // newest-first means anything the cap drops is the OLDEST, so every window-scoped
    // number — the page-1 counts, the bars, the strip, the appendix — is untouched, and
    // the single clause that reads older than the window is the single clause that
    // degrades (to a floor with no start date, `pullComplete: false` below).
    supabase
      .from('looks')
      .select('event_id, local_day, outcome, words, notes, vocab_version, created_at, events(occurred_at, deleted_at)', {
        // EXACT, and it is what makes `lookRowsComplete` sound. Inferring completeness
        // from `rows.length < LOOK_PULL_CAP` only works while the cap is below the
        // project's PostgREST `max-rows`, which this function cannot observe and which an
        // admin can change — and if it were ever lower, a truncated pull would report
        // itself complete and the report would print a start date that is a query
        // artifact. The count answers the question directly instead of reasoning about a
        // setting (the `rls-privacy-reviewer` named this as unverifiable from the repo).
        count: 'exact',
      })
      .eq('pet_id', petId)
      .order('local_day', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(LOOK_PULL_CAP),
    // CUL-1658 (FAB PR-29c) — the day this pet's fan made a normal stool one tap to log
    // (migration 091). `.maybeSingle()` cannot truncate: the table's UNIQUE (pet_id,
    // change_key) means at most one row matches. Caller-JWT like every read here; the
    // `capture_changes_read_own` policy scopes it to the caller's pets, and the pet itself
    // was ownership-checked above.
    supabase
      .from('capture_changes')
      .select('change_key, first_seen_at, created_at')
      .eq('pet_id', petId)
      .eq('change_key', FAB_STOOL_SPLIT_KEY)
      .maybeSingle(),
  ])

  // weight_checks / medication_administrations carry no occurred_at column (it lives on
  // the parent event), so they can't be .gte-bounded in the query the way `events` is —
  // bound them here against the same lookback floor so a chronic-regimen pet doesn't
  // process its entire dose/weight history (report.ts scopes to the window regardless).
  const lookbackMs = Date.parse(lookbackIso)

  // The DB query already returns EVERY dose (medication_administrations can't be .gte-bounded — a
  // dose's instant lives on its parent event), so `doseRows` is the pet's whole dose history. Map it
  // TWICE off the one pull: `doses` trimmed to the lookback for the windowed sections, and
  // `lifetimeDoses` untrimmed for the §4.4 window-ignoring medication-history table (B-140 PR 5).
  // The KNOWN LIMIT that used to be recorded here — "the query carries no explicit .limit(),
  // so a pet with more doses than PostgREST's default max-rows would truncate" — is CLOSED
  // by CUL-975: the pull pages. It was right about the hazard and wrong about which table
  // would meet it first; `events` did, on a real record, on the day before an appointment.
  // The table's copy still says "the medications logged" rather than "every dose ever",
  // which is now a modest claim rather than a necessary one.
  const doseRows = dosesPull.rows
  const doses = mapDoseRows(doseRows, lookbackMs)
  const lifetimeDoses = mapDoseRows(doseRows)
  // §3.8 orphan-dose gap: resolve names for the medication_items behind the doses so an ad-hoc dose
  // logged with NO regimen still reports by drug name (a daily OTC antihistamine otherwise vanished
  // from the report). Keyed off the LIFETIME set (a superset of `doses`) so a course whose only doses
  // predate the lookback still names its drug in the lifetime table. Same RLS the regimen→
  // medication_items join relies on; skipped when there are no doses.
  const doseItemIds = [...new Set(lifetimeDoses.map((d) => d.medicationItemId).filter((v): v is string => v !== null))]
  let medicationItems: ReportMedicationItemInput[] = []
  let medicationItemsComplete = true
  if (doseItemIds.length > 0) {
    // Bounded by the dose set rather than by the pet's whole catalogue, so this one was
    // never near the cap — it pages anyway, because "near the cap" is a judgement the
    // deployed function cannot re-check and this whole issue is what that costs.
    const medItemsPull = await fetchAll<MedicationItemRow>('medication_items', (r) => r.id, (from, to) =>
      supabase
      .from('medication_items')
      .select('id, generic_name, brand_name, strength, default_route, is_prescription, form', { count: 'exact' })
      .in('id', doseItemIds)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to))
    medicationItems = mapMedicationItemRows(medItemsPull.rows)
    medicationItemsComplete = medItemsPull.complete
  }

  // CUL-1658 — a failed read here neither refuses the report nor drops the line silently. It
  // costs the stool strip one disclosure, never a count, so refusing would hand an owner at a
  // clinic no report to protect a sentence, and the page-wide partial-record banner would tell
  // the vet every count is a minimum, which is false here. So the strip itself says the change
  // could not be checked, and the error is logged for us.
  if (captureChangeRes.error) {
    console.error('generate-report capture_changes read failed:', captureChangeRes.error.message)
  }
  const captureChanges: ReportCaptureChangeInput[] | 'unreadable' = captureChangeRes.error
    ? 'unreadable'
    : mapCaptureChangeRows(captureChangeRes.data ? [captureChangeRes.data as CaptureChangeRow] : [])

  const rawLookRows = rowsOrThrow<LookRow>(looksRes, 'looks')
  const lookRows = mapLookRows(rawLookRows)
  // Exact when PostgREST returned a count; otherwise the cap heuristic, which is the
  // conservative direction (it can only under-claim completeness, never over-claim it,
  // as long as the cap is not above the server's own ceiling).
  const looksTotal = (looksRes as { count?: number | null }).count
  const lookRowsComplete =
    typeof looksTotal === 'number' ? looksTotal <= rawLookRows.length : rawLookRows.length < LOOK_PULL_CAP

  // ── CUL-975 · did every pull read everything, and does it matter? ─────────────
  //
  // THE PM'S (a') RULING, 2026-09-15: refuse to render ONLY where the shortfall could
  // have cut the report's own window; disclose otherwise.
  //
  // The two arms are not a hedge, they are two different documents. A pull that came up
  // short off the OLD end leaves every page-1 count correct — the window is at the new
  // end and every pull is ordered newest-first — and costs the baseline its reach, which
  // is a sentence. A shortfall that reaches INTO the window makes every count on page 1 a
  // query artifact, and there is no sentence that repairs that; the cold read's finding
  // was that such a report is internally consistent and therefore unfalsifiable by its
  // reader. So one is disclosed and the other is refused.
  //
  // Failing closed on BOTH was the issue's own recommendation and was not taken, for a
  // measured reason: the shipped client maps every error to one generic line with a retry
  // button (`app/report.tsx`), so a refusal is indistinguishable from a network fault —
  // and the likeliest trigger of an incomplete pull is now a row being DELETED during
  // generation, which skips at most one row and always the oldest of the window in flight
  // (see `fetchAll`). Refusing there would hand an owner at a clinic no report at all, to
  // protect them from one whose window was intact.
  const incompletePulls = (
    [
      ['events', eventsPull.complete],
      ['event_ai_analysis', aiPull.complete],
      ['weight_checks', weightPull.complete],
      ['medication_administrations', dosesPull.complete],
      ['medications', medsPull.complete],
      ['medication_items', medicationItemsComplete],
      ['feeding_arrangements', arrangementsPull.complete],
      ['conditions', conditionsPull.complete],
      ['event_attachments', attachmentsPull.complete],
      ['vet_visits', vetVisitsPull.complete],
      ['diet_trials', dietTrialsPull.complete],
      ['pets', householdPull.complete],
    ] as [string, boolean][]
  )
    .filter(([, complete]) => !complete)
    .map(([table]) => table)
  const vetContactsRead = await vetContactsP
  incompletePulls.push(...vetContactsRead.incomplete)

  if (incompletePulls.length > 0) {
    // Server-side only: the owner sees the page-1 disclosure, and we see WHICH pull, which
    // is the thing that was missing when this defect ran for a week (no error, no caveat,
    // no log line). A cap that cannot be observed will be crossed again.
    console.error('generate-report incomplete pulls:', incompletePulls.join(','))
  }

  // The refusal test, and it is the `events` pull's alone: page 1's counts are computed
  // from those rows and from nothing else. `noticed.ts`'s `windowTruncated` asks exactly
  // this question of the look pull (`!pullComplete && oldestPulledNum > startDayNum`);
  // this is the same question over the rows that carry the clinical counts.
  //
  // MIN over the rows rather than "the last one", so the test does not depend on the
  // driver preserving the ORDER BY it was given.
  //
  // THE ASYMMETRY THIS TEST CANNOT RESOLVE, stated because it is a cliff rather than a bug
  // (`adversarial-reviewer`). It cannot tell "the pull was cut at day 40" from "the record
  // simply starts at day 40" — so any pet whose oldest in-window event falls after the
  // window start refuses on ANY events-pull incompleteness, with nothing actually missing.
  // What keeps that off the common path is that a single-page pull takes its count and its
  // rows from one request and is therefore exact, so the spurious case needs >500 events AND
  // a record starting inside the window AND a race. The systemic version is worth naming:
  // if PostgREST ever stopped returning a count, every pull would report incomplete and that
  // population would get a permanent 503 behind the client's one generic line. Fail-closed,
  // and undiagnosable from the client — which is what the console.error above is for.
  let oldestPulledMs = Infinity
  for (const row of eventsPull.rows) {
    const t = Date.parse(row.occurred_at)
    if (!Number.isNaN(t) && t < oldestPulledMs) oldestPulledMs = t
  }
  // The earliest instant the window's opening LOCAL day can begin in any zone — UTC+14,
  // the maximum positive offset in use. The window start is a local day key and these rows
  // are instants, so the comparison needs a bound rather than a conversion; erring EARLY
  // makes the test fire more readily, which is the direction that cannot mislead.
  const windowStartFloorMs = Date.parse(`${scope.startDate}T00:00:00.000Z`) - MAX_UTC_OFFSET_MS
  const windowMayBeCut =
    !eventsPull.complete && (!Number.isFinite(oldestPulledMs) || oldestPulledMs > windowStartFloorMs)
  if (windowMayBeCut) {
    console.error(
      `generate-report refusing: the events pull is incomplete and its oldest row is inside the window ` +
        `(window opens ${scope.startDate}, ${eventsPull.rows.length} rows read)`,
    )
    // 503 rather than 500: the likeliest cause is a write landing mid-pull, and a retry
    // genuinely clears that. The `error` code is for our logs and for the future client
    // that can say more than "something went wrong" — today's client renders its own line
    // for any non-2xx, so nothing here is owner-facing.
    return {
      kind: 'response',
      status: 503,
      body: {
        error: 'record_incomplete',
        detail: 'The record could not be read completely, so no report was produced.',
      },
    }
  }

  const input: ReportInput = {
    now: nowIso,
    timezone,
    pet,
    ownerName,
    // CUL-979 — a count and a species per other live animal of the subject's owner; the
    // subject is excluded, and the owner bound, by the verified row itself. See the pull
    // above for why this is the only read here that reaches outside the subject pet's row.
    household: mapHouseholdRows(householdPull.rows, petRow, householdPull.complete),
    requestedWindow,
    events: mapEventRows(eventsPull.rows),
    aiAnalyses: mapAiAnalysisRows(aiPull.rows),
    weightChecks: mapWeightRows(weightPull.rows, lookbackMs),
    // CUL-2026 — the weight lane's whole history (its window is a year). Passed on an incomplete
    // pull too, unlike Home (which carries its earlier card instead, and the report has none to
    // carry): a loss between two real readings is still one, and the incomplete-read note already
    // names weigh-ins (adversarial pass: silence here hid a card Home was carrying).
    weightHistory: mapWeightRows(weightPull.rows),
    doses,
    lifetimeDoses,
    medications: mapMedicationRows(medsPull.rows),
    medicationItems,
    dietTrials,
    vetVisits,
    // CUL-2770 — absent (not null) when the flag is off, so the input is key-for-key the old one.
    ...(vetContactsRead.contacts ? { vetContacts: vetContactsRead.contacts } : {}),
    feedingArrangements: mapFeedingArrangementRows(arrangementsPull.rows),
    conditions: mapConditionRows(conditionsPull.rows),
    attachments: mapAttachmentRows(attachmentsPull.rows),
    captureChanges,
    // B-613 — how far back `events` actually reaches, so assembly can tell "nothing was
    // logged in the cropped trial days" apart from "the cropped days were never pulled".
    //
    // CUL-975 MADE THIS TWO DIFFERENT NUMBERS. It used to be safe to pass the floor the
    // query ASKED for, because a truncated pull kept the OLDEST rows and therefore still
    // reached it. Now truncation drops the oldest, so an incomplete pull reaches only as far
    // back as its oldest row — and `report.ts` derives `countIsFloor` from this field for
    // exactly the sentence that must not be "an incomplete answer wearing a complete one's
    // clothes". Passing the requested floor here would print a trial-crop count as a TOTAL
    // over days the pull never read. (`adversarial-reviewer`, this PR.)
    eventsSinceIso: reachedLookbackIso(lookbackIso, eventsPull.complete, oldestPulledMs),
    lookRows,
    // EARNED, never assumed — see `lookRowsComplete` above. Counted on the RAW rows,
    // before `mapLookRows` drops soft-deleted parents: it is the QUERY that was capped,
    // and a page filled with undone looks truncated the pull exactly as much as a page of
    // live ones.
    lookRowsComplete,
    incompletePulls,
    audience,
    engineFlags,
    ownerSignal,
  }

  // 4. Pure assembly. The I/O after it (photo bytes, the render) is the caller's: the report
  //    route embeds and renders; the composer (VR2-16) reads counts and flags and renders nothing.
  return {
    kind: 'snapshot',
    snapshot: assembleReport(input),
    timezone,
    vetVisits,
    dietTrials,
    defaultScope: requestedWindow ? null : scope,
  }
}



// ── The composer (VR2-16, CUL-2296) ─────────────────────────────────────────

/**
 * The composer's outline, built from the report's own snapshots (`composer.ts` explains each).
 * `open`: the 56-day live-flag set first, then the windows it offers, then the first window's
 * counts. `window`: one window's counts, and the days after it when it ends before today.
 */
export async function composeForPet(
  supabase: SupabaseClient,
  petId: string,
  nowMs: number,
  part: ComposerPart,
  requestedWindow: { startDate: string; endDate: string } | null,
  /** The handler's one owner arm (§9 rule 4): the composer prints nothing, so it is handed one
   *  that pulls no notes. */
  audience: ReportAudience,
  callerJwt: string | null,
  requestTimezone: string | null,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const build = (w: { startDate: string; endDate: string }) =>
    buildReportSnapshotForPet(supabase, petId, nowMs, w, audience, callerJwt, requestTimezone)

  // The window first, then the days after it: "today" is the window build's own report date, the
  // zone the build resolved, so a window and its tail can never disagree about where today is
  // (adversarial pass 1, F7).
  const countsFor = async (w: { startDate: string; endDate: string }) => {
    const inWindow = await build(w)
    if (inWindow.kind === 'response') return inWindow
    const today = inWindow.snapshot.atAGlance.recordEdge.reportDate
    const end = inWindow.snapshot.scope.endDate
    if (end >= today) return { kind: 'counts' as const, counts: countsOf(inWindow.snapshot), after: null }
    const after = await build({ startDate: addDays(end, 1), endDate: today })
    if (after.kind === 'response') return after
    return { kind: 'counts' as const, counts: countsOf(inWindow.snapshot), after: afterOf(after.snapshot, inWindow.snapshot) }
  }

  if (part === 'window') {
    if (!requestedWindow || !validWindow(requestedWindow)) {
      return { status: 400, body: { error: 'window required' } }
    }
    const r = await countsFor(requestedWindow)
    if (r.kind === 'response') return { status: r.status, body: r.body }
    return { status: 200, body: { composer: { counts: r.counts, after: r.after } } }
  }

  // Today in the device zone the request names, only to place the live window; the live build's
  // own report date then anchors every window offered.
  const guessToday = localDayOf(new Date(nowMs).toISOString(), resolveIanaZone(requestTimezone, null)) ??
    new Date(nowMs).toISOString().slice(0, 10)
  const live = await build(liveWindowOf(guessToday))
  if (live.kind === 'response') return { status: live.status, body: live.body }
  const today = live.snapshot.atAGlance.recordEdge.reportDate
  const windows = composerWindowsOf({
    today,
    timezone: live.timezone,
    vetVisits: live.vetVisits,
    dietTrials: live.dietTrials,
    firstEntryDate: live.snapshot.v2.firstEntryDate,
    // The cascade exactly as the report resolves it with no override: same rows, same zone, same now.
    defaultScope: resolveScope({
      now: new Date(nowMs).toISOString(),
      timezone: live.timezone,
      requestedWindow: null,
      dietTrials: live.dietTrials,
      vetVisits: live.vetVisits,
    }),
  })
  const first = windows[0]
  const r = await countsFor({ startDate: first.startDate, endDate: first.endDate })
  if (r.kind === 'response') return { status: r.status, body: r.body }
  return {
    status: 200,
    body: {
      composer: {
        today,
        petName: live.snapshot.signalment.name,
        live: liveOf(live.snapshot),
        windows,
        counts: r.counts,
        after: r.after,
      },
    },
  }
}

// ── Handler ───────────────────────────────────────────────────────────────────

const handler = async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers: CORS_HEADERS })
  }

  let petId: string
  let requestedWindow: { startDate: string; endDate: string } | null = null
  let requestTimezone: string | null = null
  let includeNotes = false
  let composer: { part: ComposerPart } | null = null
  let documentRequest: 'v1' | 'v2' = 'v1'
  let aiLead: { reportId: string | null; leaveOut: boolean } | null = null
  let keep: KeepRequest | null = null
  let open: { reportId: string | null } | null = null
  let photosLeftOut: string[] = []
  try {
    const body = (await req.json()) as {
      petId?: string
      // Owner override (§6) — a hand-picked window triggers the cherry-pick guard
      // inside report.ts. Absent ⇒ the default cascade. Accept snake_case too, so a
      // future caller can pass either.
      startDate?: string
      endDate?: string
      start_date?: string
      end_date?: string
      // B-443 — the caller's device IANA zone (validated in resolveIanaZone before use).
      timezone?: string
      // CUL-875 — the owner's *Include your notes* option, governing whether her daily-
      // look notes appear in the report's Noticed appendix. Read by `parseIncludeNotes`.
      includeNotes?: boolean
      include_notes?: boolean
      // VR2-16 — the composer's outline instead of a report (`composer.ts`).
      mode?: string
      part?: string
      // CUL-2290 — 'v2' asks for the v2 document; the server still checks the flag.
      reportVersion?: string
      // VR2-25 (CUL-2305) — `mode: 'ai_lead'` writes the AI lead onto this draft (aiLead/run.ts).
      reportId?: string
      report_id?: string
      leaveOut?: boolean
      leave_out?: boolean
      // VR2-20 (CUL-2300) — `mode: 'keep'` keeps this draft as sent (savedCopy.ts).
      // VR2-21 (CUL-2301) — `mode: 'open'` returns one kept copy's stored HTML (savedCopy.ts).
      sharedVia?: string
      shared_via?: string
      sharedAt?: string
      // PR-23b (CUL-2454) — the attachment ids the owner left out of this preview. Read only by
      // the report path, and honoured only on the v2 document (`applyPhotosLeftOut`); `keep`,
      // `open`, the AI lead and the composer never see it (R6).
      photosLeftOut?: unknown
      photos_left_out?: unknown
    }
    keep = parseKeepRequest(body)
    open = parseOpenRequest(body)
    aiLead = parseAiLeadRequest(body)
    composer = parseComposerRequest(body)
    petId = body.petId ?? ''
    const start = body.startDate ?? body.start_date
    const end = body.endDate ?? body.end_date
    if (start && end) requestedWindow = { startDate: start, endDate: end }
    requestTimezone = typeof body.timezone === 'string' ? body.timezone : null
    includeNotes = parseIncludeNotes(body)
    // The composer prints nothing, so it never pulls the owner's notes, whatever the body says.
    // Nor does the AI lead: owner words never reach its fact table (R-12, spec §9.1).
    if (composer !== null || aiLead !== null) includeNotes = false
    documentRequest = body.reportVersion === 'v2' ? 'v2' : 'v1'
    photosLeftOut = documentRequest === 'v2' ? parsePhotosLeftOut(body) : []
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400, headers: CORS_HEADERS })
  }
  if (!petId || typeof petId !== 'string') {
    return Response.json({ error: 'petId required' }, { status: 400, headers: CORS_HEADERS })
  }

  // User-scoped client — RLS enforces pet ownership on EVERY read (the whole
  // access-control boundary; never trust the body petId beyond what it authorizes).
  const supabase: SupabaseClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } },
  )
  // Service-role client, for three things only, each scoped without RLS's help:
  //   · PR 7: incident-photo bytes from nyx-event-attachments, at the exact paths the RLS-scoped
  //     rows named (ownership is re-checked before any pull);
  //   · VR2-25 (CUL-2305): the AI lead's read and write of one draft (aiLead/run.ts);
  //   · VR2-20 (CUL-2300): the saved copy's rows and its nyx-vet-reports object (savedCopy.ts);
  //   · VR2-21 (CUL-2301): one kept copy's stored object, opened for its owner (savedCopy.ts).
  // Every vet_reports query names its row by id PAIRED WITH its pet and the uid auth.getUser()
  // verified on the request JWT (C-27); 113's trigger refuses a maker who does not own the pet.
  const adminClient: SupabaseClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  try {
    const callerJwt = authHeader.replace(/^Bearer\s+/i, '').trim() || null
    // This route is authenticated and owner-facing; PR 6's public `view-report` route is a
    // different entry point and must construct the `shared_link` arm, which has no notes field to
    // carry (§9 rule 4).
    const ownerArm: ReportAudience = { kind: 'owner', includeLookNotes: includeNotes }
    if (open !== null) {
      // The Reports library: no report is built, nothing is written, no model is called.
      const out = await openForPet(supabase, adminClient, petId, open, callerJwt)
      return Response.json(out.body, { status: out.status, headers: { ...CORS_HEADERS, 'Cache-Control': 'private, no-store' } })
    }
    if (keep !== null) {
      // After the report left the phone: no report is built and no model is called.
      const out = await keepForPet(supabase, adminClient, petId, keep, callerJwt)
      return Response.json(out.body, { status: out.status, headers: { ...CORS_HEADERS, 'Cache-Control': 'private, no-store' } })
    }
    if (aiLead !== null) {
      // Its own request, after Preview; the report and Send never wait on it (spec §9.2).
      const out = await aiLeadForPet(supabase, adminClient, petId, aiLead, ownerArm, callerJwt, requestTimezone)
      return Response.json(out.body, { status: out.status, headers: { ...CORS_HEADERS, 'Cache-Control': 'private, no-store' } })
    }
    if (composer !== null) {
      // No photo bytes and no render: the composer never needs the service-role client.
      const outline = await composeForPet(supabase, petId, Date.now(), composer.part, requestedWindow, ownerArm, callerJwt, requestTimezone)
      return Response.json(outline.body, {
        status: outline.status,
        headers: { ...CORS_HEADERS, 'Cache-Control': 'private, no-store' },
      })
    }
    const { status, body } = await generateReportForPet(
      supabase,
      petId,
      Date.now(),
      requestedWindow,
      ownerArm,
      callerJwt,
      adminClient,
      requestTimezone,
      documentRequest,
      documentRequest === 'v2' ? draftSaver(supabase, adminClient, petId, callerJwt) : null,
      photosLeftOut,
    )
    return Response.json(body, {
      status,
      // no-store: the report is a snapshot of health data; never cache it at any hop.
      headers: { ...CORS_HEADERS, 'Cache-Control': 'private, no-store' },
    })
  } catch (err) {
    // Log the detail server-side; return a GENERIC message. A report-assembly error
    // string can interpolate a data value, and this is a health-data function — never
    // echo raw internal error text to the caller (rls-privacy-reviewer hygiene, PR 5).
    const message = err instanceof Error ? err.message : String(err)
    console.error('generate-report error:', message)
    return Response.json(
      { error: 'Report generation failed' },
      { status: 500, headers: CORS_HEADERS },
    )
  }
}

/**
 * VR2-25 (CUL-2305) — the AI lead for one draft. The uid is the one `auth.getUser()` verifies on
 * the request JWT, never a body value. The draft is read first (CUL-2628): its facts come from the
 * draft's own copy, never from the request body's window (`leadSourceOf`): its stored snapshot when
 * it was saved with notes off, else a rebuild, notes off, over the window the draft was requested
 * with; and the copy's own record rule refuses a lead whatever the facts say (`copyRefusalOf`, in
 * `runAiLeadForDraft`). aiLead/ builds the lead's own document (no incident notes, no questions),
 * so no owner words reach the fact table (R-12). The gate, the model calls and the write are aiLead/'s.
 */
async function aiLeadForPet(
  supabase: SupabaseClient,
  adminClient: SupabaseClient,
  petId: string,
  req: { reportId: string | null; leaveOut: boolean },
  /** The handler's one owner arm, notes already forced off for this mode. */
  audience: ReportAudience,
  callerJwt: string | null,
  requestTimezone: string | null,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (req.reportId === null) return { status: 400, body: { error: 'reportId required' } }
  const { data: userData, error: userErr } = await supabase.auth.getUser(callerJwt ?? undefined)
  const user = userData?.user
  if (userErr || !user) return { status: 401, body: { error: 'Unauthorized' } }
  const io = draftLeadIO(adminClient, supabase, { reportId: req.reportId, petId, uid: user.id })
  const draft = await io.readDraft()
  if (!draft.found) return { status: 404, body: { error: 'Draft not found' } }
  const source = leadSourceOf(draft.copy)
  let snapshot: ReportSnapshot
  let includeLookNotes: boolean
  if (source.kind === 'stored') {
    snapshot = source.snapshot
    includeLookNotes = false // leadSourceOf takes the stored copy only when it was saved with notes off
  } else {
    const built = await buildReportSnapshotForPet(supabase, petId, Date.now(), source.window, audience, callerJwt, requestTimezone)
    if (built.kind === 'response') return { status: built.status, body: built.body }
    snapshot = built.snapshot
    // Fails closed: anything but an owner arm without notes reads as notes on, which is refused.
    includeLookNotes = audience.kind === 'shared_link' ? true : audience.includeLookNotes
  }
  const result = await runAiLeadForDraft(io, snapshot, includeLookNotes, req.leaveOut, draft.copy)
  if (result.outcome === 'draft_not_found') return { status: 404, body: { error: 'Draft not found' } }
  return { status: 200, body: { ...result } }
}

/**
 * VR2-20 (CUL-2300) — the Preview's saver, bound to the uid `auth.getUser()` verifies on the
 * request JWT (never a body value). An unverifiable caller gets an unsaved render, never a row.
 * After a save it reaps this owner's stale drafts of this pet; a failed reap costs nothing.
 */
function draftSaver(supabase: SupabaseClient, adminClient: SupabaseClient, petId: string, callerJwt: string | null): SaveCopy {
  return async (input, render) => {
    const { data, error } = await supabase.auth.getUser(callerJwt ?? undefined)
    const uid = data?.user?.id
    if (error || !uid) return { saved: false, rendered: render(null) }
    const io = savedCopyIO(adminClient, { petId, uid })
    const result = await saveDraft(io, input, render)
    try {
      await reapStaleDrafts(io)
    } catch (e) {
      console.warn('vet_reports draft reap failed:', e instanceof Error ? e.message : String(e))
    }
    return result
  }
}

/**
 * VR2-20 (CUL-2300) — keep a draft as sent. The uid is the verified one; the row is named by id,
 * pet and maker (savedCopy.ts), and the lead's columns are settled in the keep's one write
 * (aiLead/run.ts builds them, CUL-2436).
 */
async function keepForPet(
  supabase: SupabaseClient,
  adminClient: SupabaseClient,
  petId: string,
  req: KeepRequest,
  callerJwt: string | null,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (req.reportId === null || req.sharedVia === null) return { status: 400, body: { error: 'reportId and sharedVia required' } }
  const { data: userData, error: userErr } = await supabase.auth.getUser(callerJwt ?? undefined)
  const user = userData?.user
  if (userErr || !user) return { status: 401, body: { error: 'Unauthorized' } }
  const reportId = req.reportId
  const leadIO = draftLeadIO(adminClient, supabase, { reportId, petId, uid: user.id })
  const out = await keepCopy(savedCopyIO(adminClient, { petId, uid: user.id }), req, (html) => settleLeadForKeep(leadIO, html))
  return { status: out.status, body: out.body }
}

/**
 * VR2-21 (CUL-2301) — open one kept copy for its owner. Three locks, each sufficient alone for the
 * pet half: the uid is the one `auth.getUser()` verifies on the request JWT; the pet must be one
 * the caller's own RLS-scoped client can read (a pet that is not theirs answers 404, exactly as a
 * missing id does); and the service-role row read pairs the id with that pet AND that maker (C-27).
 * Only a kept copy opens, and only bytes that still match its frozen hash (savedCopy.ts).
 */
export async function openForPet(
  supabase: SupabaseClient,
  adminClient: SupabaseClient,
  petId: string,
  req: { reportId: string | null },
  callerJwt: string | null,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (req.reportId === null || !isUuid(petId)) return { status: 400, body: { error: 'petId and reportId required' } }
  const { data: userData, error: userErr } = await supabase.auth.getUser(callerJwt ?? undefined)
  const user = userData?.user
  if (userErr || !user) return { status: 401, body: { error: 'Unauthorized' } }
  const { data: pet, error: petErr } = await supabase.from('pets').select('id').eq('id', petId).maybeSingle()
  if (petErr) return { status: 500, body: { error: 'Saved copy could not be read' } }
  if (!pet) return { status: 404, body: { error: 'Saved copy not found' } }
  const out = await openCopy(savedCopyIO(adminClient, { petId: petId.toLowerCase(), uid: user.id }), req)
  return { status: out.status, body: out.body }
}

/**
 * CUL-2290 — the v2 colophon's owner, read only on the v2 path (a v1 request never reads these
 * columns). `display_name` is the name she last gave (CUL-3436): the parts count only while they
 * still spell it, since a build older than that fix saved Settings to `display_name` alone and
 * left the sign up parts behind. Changed, it prints whole; cleared, "Kept by the owner". The
 * surname comes ONLY from `last_name` (spec §5.7), never the email fallback v1's owner line takes.
 * RLS scopes the row to the caller. A failed read prints "Kept by the owner": the name is
 * omitted, never guessed, and the report still renders.
 */
async function readOwnerNames(supabase: SupabaseClient): Promise<{ firstName: string | null; lastName: string | null } | null> {
  try {
    const { data, error } = await supabase.from('user_profiles').select('display_name, first_name, last_name').maybeSingle()
    if (error || !data) return null
    const row = data as { display_name: string | null; first_name: string | null; last_name: string | null }
    const shown = row.display_name?.trim() || null
    const parts = { firstName: row.first_name?.trim() || null, lastName: row.last_name?.trim() || null }
    return shown === ownerNameOf(parts) ? parts : { firstName: shown, lastName: null }
  } catch {
    return null
  }
}

// Guard the listener so importing this module for `deno test` does not try to
// bind a server (which crashes the test runner). `import.meta.main` is true only
// when this file is the deployed entrypoint, false on test import (B-180).
if (import.meta.main) {
  Deno.serve(handler)
}
