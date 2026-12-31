// generate-signal — the PURE Signal pipeline (Engines v3 PR-11b, EN-F, CUL-1267).
//
// Rows, the prior cache, a clock value and the Engines flags in; the findings out. No I/O,
// no clock, no environment: index.ts runs the reads, the model calls and the cache write,
// and hands this file what it read. Before this file every step between the reads and the
// phrasing lived inside the handler, so the only way to run the Signal over a scenario was
// a database; the EN-1 harness and the guard corpus (_shared/engineCorpus/) call it
// directly instead.
//
// The code below moved here unchanged from index.ts, in the order it ran there, and the
// existing suites passing (index.test.ts apart from its one source pin, which follows the
// gate to this file) are the refactor proof. Two things are new:
//
//   • `careRecord` carries EN-9's inputs (PR-23, CUL-1417): the owner's answers, the trial or
//     course an answer names, and lethargy instants. It is a required input so no caller can
//     forget it (C-37), and it is read only by the care-state step (3d), behind
//     `engines_v3_en9`; flag off, the pipeline's output is independent of it
//     (signalPipeline.test.ts (c-en9)).
//   • The stand-down's two halves are split by what they need. The prior row is READ by the
//     shell (a failed read arrives as `prior: null`, which mints nothing: today's wordless
//     vanish), and RESOLVED here, inside the same fence the handler had (a throw costs the
//     marker, never the run). The merge is `assembleSignal`, after the shell has phrased.
//
// EN-11 (PR-32, CUL-1141), behind `engines_v3_en11`, is the first key that changes what is
// detected: it picks the detection config (EN11_CONFIG), so it is a SIGNAL_ENGINE_KEYS key and
// no stand-down is minted across its flip. Its C-36 guard is signalPipeline.test.ts (c-en11).
//
// The first gated step is EN-10's context lines (PR-22, CUL-1420), behind `engines_v3_en10`:
// `careContextFacts` (the last visit's DATE and the days with anything logged) is read by the
// shell only while that key is on, and the step decorates the findings after everything else
// has run, so it changes no finding's presence, rank or sentence. The corpus guard is now the
// C-36 absence guard (signalPipeline.test.ts (c)): flag-off equals the pipeline with the step
// absent, even when a step that changes everything is handed in.
//
// The vet report does not use this file: generate-report runs its own detection over its
// own window (report.ts) and never reads the Signal's cache.

import {
  chronicSymptomTypes,
  compareSafetyFindings,
  detectSignals,
  foldedWorsening,
  detectWorsening,
  detectCoverage,
  chronicityFloorsFor,
  risingBelowCardFloor,
  stripInternalOnsets,
  computeReflectionDensity,
  computeChronicityCompare,
  doseToMedicationWindow,
  DEFAULT_CONFIG,
  EN11_CONFIG,
  withEn5Config,
  type Finding,
  type CoverageDiagnostic,
  type SymptomEvent,
  type MealEvent,
  type FeedingArrangement,
  type MedicationWindow,
  type SymptomType,
  type IntakeRating,
  type FoodFormat,
  type Species,
  type OccurredAtConfidence,
  type IncidentAnalysisInput,
  type IncidentCall,
  type DetectionInput,
  type DetectionConfig,
  type ReflectionDensity,
  type ChronicityCompare,
  type MedOnBoardContext,
  type PhotoComposition,
  type WeightLaneInput,
} from './detection.ts'
import type { WeightReading } from '../../../lib/weightStory.ts'
// SR-4 (B-721 §5.4) — the medication-on-board payload decoration. Pure, offline-tested
// (medContext.test.ts); attaches the additive med context + carries the density onto the
// findings AFTER detection, so the engine's output is untouched.
import {
  computeMedOnBoard,
  decorateFinding,
  resolveDrugLabel,
  type MedDoseFact,
} from './medContext.ts'
// L3 (Signals v2 / CUL-9 §2 L3) — photo-record composition evidence decoration. Pure, offline-tested
// (photoComposition.test.ts); attaches retained-food/hair/bile counts (present-only, tristate) onto
// the vomit timing findings AFTER detection, so the engine's output is untouched.
import { computePhotoComposition, type PhotoAnalysisInput } from './photoComposition.ts'
import { stampAskSince } from './askSince.ts'
import { lastSeen, memoryApart, photoCardFrom, photoMemoryOf, withMemory, withPhotoReads, type PhotoCard, type PhotoMemory, type PhotoRun } from './photoMemory.ts'
import { findingIdentity } from '../../../lib/findingIdentity.ts'
import { hasWarningField, INSIGHT_TYPES, isInsight, isNotEating, isPhotoMarked, keptReadings, mostlyEating, mostlyPhoto } from '../../../lib/savedInsight.ts'
import { DEFERENTIAL_ASK, FLOOR_ASK } from '../../../lib/incidentAskWords.ts'
import { urgencyOf, WARNING_URGENCY } from '../../../lib/warningClock.ts'
import { intakeMeetsCatFloor as intakeFloorAt } from '../../../lib/warningClock.ts'
import { isTieredRow, tierDisplayOf } from '../../../lib/incidentTierWords.ts'
// B-422's effective end, from the ONE module that owns it. Imported across the
// function boundary exactly as `./protein.ts` already re-exports `lib/protein.ts`
// — a second copy of `start + target + grace` living here is the failure mode.
import { isTrialRunning } from '../../../lib/dietTrial.ts'
import { bowlFoodType, bowlOf, MEAL_BOWL_SELECT, type MealBowl, type MealComponentJoin } from '../_shared/mealBowl.ts'
import {
  buildBuildingText,
  canRenderCarried,
  curateFindings,
  incidentRedFlagAsk,
  INTAKE_TRIGGERS,
  intakeMeetsCatFloor,
  mendCarried,
  templateCarried,
  templateForFinding,
  type CachedFinding,
} from './phrasing.ts'
import {
  mergeStandDowns,
  priorForStandDowns,
  readPriorEntries,
  resolveStandDowns,
  type CachedEntry,
  type StoodDownMarker,
} from './standDown.ts'
import { buildSummaryPacket, summaryTemplate, type CachedSummary, type SummaryFactPacket } from './summary.ts'
// The flag half only: engineFlags.ts has no remote import, so the harness can run this file
// with no network (pipeline.test.ts walks the closure). engineStamps.ts imports supabase-js.
import { isEngineKeyOn, SIGNAL_ENGINE_KEYS, standDownMintAllowed, type EngineFlags } from '../_shared/engineFlags.ts'
// Visit summary PR-15: which regimens may confound (the S4 split). Pure half only.
import { confounderCourses } from '../_shared/visitOriginCourses.ts'
// EN-10 (PR-22): the context lines. Pure; the visit reaches it as a DATE only (AC 10 amended).
import {
  EN9_CARE_STATE_STEP,
  careStateOf,
  careStateText,
  concernSignOf,
  isWatched,
  latchOf,
  priorCareCarry,
  followedSigns,
  unreadRunMarkers,
  readPriorMarkers,
  storedInstant,
  type CareRecord,
  type CareStateStep,
} from './careState.ts'
import {
  EN10_CONTEXT_STEP,
  type CareContextFacts,
  type CareContextStep,
  type CourseFact,
  type TrialFact,
} from './careContext.ts'

const MS_PER_DAY = 86_400_000

// ── DB → DetectionInput mapping ───────────────────────────────────────────────

export interface SymptomRow {
  id: string
  event_type: string
  occurred_at: string
  occurred_at_confidence: string | null
  severity: number | null
}

export type FoodItemJoin = {
  primary_protein: string | null
  // B-351 slice 1's captured set. Detection reads it through readProteinSet, which
  // hoists primary_protein to position 0 — so a legacy row where the column is still
  // NULL/empty degrades to exactly today's single-protein behavior.
  proteins: string[] | null
  food_type: string | null
  // B-102 PR 5: physical-form enum. Read so detection can derive the human-food provenance
  // covariate (computeHumanFoodProvenance); ignored by every existing detector.
  format: string | null
  brand: string
  product_name: string
}
export type MealJoin = {
  food_item_id: string | null
  intake_rating: string | null
  /** Mixed meals (migration 105): NULL for a single food; the components decide. */
  component_count?: number | null
  food_items: FoodItemJoin | FoodItemJoin[] | null
}
export interface MealEventRow {
  id: string
  occurred_at: string
  occurred_at_confidence: string | null
  meals: MealJoin | MealJoin[] | null
  /** A mixed bowl's component rows, tombstones included (CUL-2052). */
  meal_components?: MealComponentJoin<FoodItemJoin>[] | null
}

/** The food columns every meal read selects, for a meal's food and a component's alike. */
export const MEAL_FOOD_COLUMNS = 'primary_protein, proteins, food_type, format, brand, product_name'

/** The meals pull's select: the meal, its food, and a mixed bowl's components. */
export const MEAL_EVENTS_SELECT =
  `id, occurred_at, occurred_at_confidence, meals(food_item_id, intake_rating, component_count, food_items(${MEAL_FOOD_COLUMNS})), ` +
  MEAL_BOWL_SELECT(MEAL_FOOD_COLUMNS)

export function first<T>(v: T | T[] | null | undefined): T | null {
  if (v == null) return null
  return Array.isArray(v) ? (v[0] ?? null) : v
}

export function mapSymptomRows(rows: SymptomRow[]): SymptomEvent[] {
  return rows.map((r) => ({
    id: r.id,
    type: r.event_type as SymptomType,
    occurredAt: r.occurred_at,
    // B-010 timestamp confidence (B-078): gates timed-eligibility for the descriptive
    // lane (⑤). NULL/absent ⇒ ignored by ①–④, ineligible for ⑤'s strict witnessed gate.
    occurredAtConfidence: (r.occurred_at_confidence ?? null) as OccurredAtConfidence | null,
    severity: r.severity,
  }))
}

export interface ArrangementRow {
  id: string
  food_item_id: string | null
  created_at: string | null
  is_shared: boolean
  active_from: string | null
  active_until: string | null
  ended_at: string | null
  food_items:
    | { primary_protein: string | null; proteins: string[] | null }
    | { primary_protein: string | null; proteins: string[] | null }[]
    | null
}

// Map active free_choice arrangements to standing exposures (B-040 R1, PR 4). Only
// free_choice rows are fetched (meal_fed is vet-report metadata, not a standing
// exposure — its intake IS the discrete meal stream). is_shared → 'low' attribution
// (multi-cat shared bowl, deferred); in R1 is_shared is always FALSE → 'high'
// (single-pet free-fed: no other pet could have eaten it). Forward-compatible for free.
export function mapArrangementRows(rows: ArrangementRow[]): FeedingArrangement[] {
  return rows.map((r) => {
    const fi = first(r.food_items)
    return {
      id: r.id,
      primaryProtein: fi?.primary_protein ?? null,
      // B-351 slice 6 — every protein a standing bowl carries is uncontrolled background.
      proteins: fi?.proteins ?? null,
      activeFrom: r.active_from,
      activeUntil: r.active_until,
      attributionConfidence: r.is_shared ? 'low' : 'high',
      // CUL-1086 — the intake lane tells a bowl's rating from a watched meal by instant: the
      // toggle-on (`created_at`) and the toggle-off (`ended_at`, migration 076).
      foodItemId: r.food_item_id,
      createdAt: r.created_at,
      endedAt: r.ended_at,
    }
  })
}

// ── Medication confounder windows (B-117 PR 9, §8) ────────────────────────────
// Two DB shapes resolve to one MedicationWindow span set (see detection.ts):
//   • a `medications` regimen row → a continuous span [started_at, ended_at].
//   • an administered `medication` dose event → a POINT at occurred_at.
// Both run with the caller's JWT, so medications_owner / medication_administrations_owner
// RLS scope them to the owner's pets — no service role, like every other read here.

export interface RegimenRow {
  // SR-4 (§5.4): `id` + `drug_name` are read so an administered dose linked to this regimen
  // can be named ("{drug} course"). drug_name is NOT NULL on the regimen (migration 020),
  // the reliable owner-facing label; both are inert to the confounder pass.
  id: string
  drug_name: string
  medication_item_id: string | null
  started_at: string | null // DATE; parses to that day's UTC midnight = start-of-day (correct span start)
  ended_at: string | null // DATE; the drug is on board through the WHOLE day → end-of-day-inclusive below
  // EN-10 (PR-22): read for the course lines only, inert to the confounder pass. `status`
  // ends a course the owner stopped without a date; the library item's names let the drug
  // table resolve a regimen whose own name is a nickname. Optional: the corpus predates them.
  status?: string | null
  medication_items?: MedItemJoin | MedItemJoin[] | null
  // Visit summary PR-15 (CUL-3036, migration 130): 'summary_made', 'summary_added' or null. Read
  // ONLY by `confounderCourses` (_shared/visitOriginCourses.ts) under `engines_v3_visit_origin`.
  // Optional: the corpus and every row before 130 carry none, which is null.
  visit_origin?: string | null
}

export type MedItemJoin = { generic_name: string | null; brand_name: string | null }
export type MedAdminJoin = {
  // SR-4 (§5.4): `medication_id` links the dose to its regimen (→ drug_name); the nested
  // `medication_items` names an ad-hoc / regimen-unlinked dose (brand, else generic). Both
  // are label sources for the med-on-board context, inert to the confounder pass.
  medication_id: string | null
  medication_item_id: string | null
  medication_items: MedItemJoin | MedItemJoin[] | null
  adherence: string | null
  // B-156 PR C1: the meal/treat event this dose rode inside (a pill in a Delectable), or null
  // for a standalone dose. Migration 023; nullable FK → events(id). Used to (a) attribute the
  // vehicle food to the drug and (b) reconcile an in-doubt combo dose's on-board status (B-174).
  paired_event_id: string | null
}
export interface MedDoseEventRow {
  occurred_at: string
  medication_administrations: MedAdminJoin | MedAdminJoin[] | null
}

// A regimen's DATE end is inclusive of the whole ended_at day (the pet took it that day), so
// push activeUntil to that day's END — mirrors classifyArrangements' free-feeding +1-day. Done
// HERE (not in the engine) because dose windows are precise instants the engine must NOT widen;
// keeping the DATE-vs-timestamp knowledge in the caller lets classifyMedicationWindows stay a
// pure instant-span parser. An unparseable end is passed through raw → the engine drops it.
export function regimenEndIso(endedAt: string | null): string | null {
  if (endedAt == null) return null // still active → on board through now (engine: +Infinity)
  const ms = Date.parse(endedAt)
  if (Number.isNaN(ms)) return endedAt
  return new Date(ms + MS_PER_DAY).toISOString()
}

export function mapMedicationWindows(
  regimens: RegimenRow[],
  doseEvents: MedDoseEventRow[],
  // B-156 PR C1 / B-174: meal/treat event id → its intake rating, for resolving a combo dose's
  // paired vehicle. A vehicle that is soft-deleted or out-of-lookback is simply absent here →
  // the lookup is null → the dose keeps the §5.1 default (the safe, conservative on-board read).
  mealIntakeById: Map<string, IntakeRating | null>,
): MedicationWindow[] {
  const windows: MedicationWindow[] = regimens.map((r) => ({
    medicationItemId: r.medication_item_id,
    activeFrom: r.started_at,
    activeUntil: regimenEndIso(r.ended_at),
  }))
  for (const e of doseEvents) {
    const admin = first(e.medication_administrations)
    if (!admin) continue // a medication event with no child (shouldn't happen — 1:1); nothing to place
    // doseToMedicationWindow DROPS missed/refused (drug not given → not on board), DROPS an
    // unconfirmed combo dose whose vehicle was refused/picked (B-174 — carrier not eaten → drug
    // not delivered), and returns a point window for the rest. The clinically load-bearing
    // filter lives in that pure, tested helper, never inline here.
    const pairedVehicleIntake = admin.paired_event_id
      ? (mealIntakeById.get(admin.paired_event_id) ?? null)
      : null
    const w = doseToMedicationWindow({
      medicationItemId: admin.medication_item_id,
      occurredAt: e.occurred_at,
      adherence: admin.adherence,
      pairedVehicleIntake,
    })
    if (w) windows.push(w)
  }
  return windows
}

// SR-4 (§5.4) — the administered, NAMEABLE dose facts for the med-on-board context, built
// from the SAME regimen + dose rows the confounder pass reads. It reuses doseToMedicationWindow
// as the on-board filter, so a fact here is EXACTLY a dose the engine treats as on-board
// (missed / refused / the B-174 in-doubt combo dose all dropped identically — one definition,
// never a second). Each surviving dose is named regimen-first (medication_id → the regimen's
// NOT-NULL drug_name), else by its library item (brand, else generic). A dose that names
// neither is EXCLUDED (it cannot fill "{drug}" — never a blank or guessed name). Empty ⇒
// computeMedOnBoard returns null ⇒ no context line, byte-identical to pre-SR-4.
export function mapMedDoseFacts(
  regimens: RegimenRow[],
  doseEvents: MedDoseEventRow[],
  mealIntakeById: Map<string, IntakeRating | null>,
): MedDoseFact[] {
  const drugNameByRegimenId = new Map<string, string>()
  for (const r of regimens) {
    if (r.id && r.drug_name) drugNameByRegimenId.set(r.id, r.drug_name)
  }
  const facts: MedDoseFact[] = []
  for (const e of doseEvents) {
    const admin = first(e.medication_administrations)
    if (!admin) continue
    const pairedVehicleIntake = admin.paired_event_id
      ? (mealIntakeById.get(admin.paired_event_id) ?? null)
      : null
    const onBoard = doseToMedicationWindow({
      medicationItemId: admin.medication_item_id,
      occurredAt: e.occurred_at,
      adherence: admin.adherence,
      pairedVehicleIntake,
    })
    if (!onBoard) continue // not administered / not on board — never named as a logged dose
    const item = first(admin.medication_items)
    const label = resolveDrugLabel(
      admin.medication_id ? drugNameByRegimenId.get(admin.medication_id) : undefined,
      item?.generic_name,
      item?.brand_name,
    )
    if (!label) continue // unnameable — excluded from the context
    facts.push({ occurredAt: e.occurred_at, drugLabel: label })
  }
  return facts
}

// `pairedEventIds` = the set of meal/treat event ids that are the VEHICLE for a live (non-soft-
// deleted) medication dose (B-156 PR C1). A meal in this set is the drug's carrier, so detection
// attributes its protein to the drug rather than crediting it as a food correlate. Empty (no
// combos logged) ⇒ no meal is flagged ⇒ byte-identical to pre-B-156 behavior.
export function mapMealRows(rows: MealEventRow[], pairedEventIds: Set<string>): MealEvent[] {
  return rows.map((r) => {
    const meal = first(r.meals)
    const bowl = bowlOf(meal, r.meal_components)
    if (bowl) return mapBowlRow(r, meal, bowl, pairedEventIds)
    const fi = first(meal?.food_items)
    return {
      id: r.id,
      occurredAt: r.occurred_at,
      // B-156 PR C1: this meal/treat carried a co-logged dose → attribute it to the drug.
      isMedicationVehicle: pairedEventIds.has(r.id),
      // B-010 timestamp confidence (B-078): a feeding is timed-eligible when 'witnessed'
      // OR NULL (meals are inherently witnessed; legacy NULL carries the same semantics).
      occurredAtConfidence: (r.occurred_at_confidence ?? null) as OccurredAtConfidence | null,
      foodItemId: meal?.food_item_id ?? null,
      primaryProtein: fi?.primary_protein ?? null,
      // B-351 slice 6 — the food's FULL captured protein set, so a hidden secondary
      // (the chicken in a "duck" formula) enters the case-crossover exposure set
      // instead of being dropped on the floor. NULL/absent degrades to the primary.
      proteins: fi?.proteins ?? null,
      intakeRating: (meal?.intake_rating ?? null) as IntakeRating | null,
      foodType: (fi?.food_type ?? null) as 'meal' | 'treat' | 'other' | null,
      // B-102 PR 5: feeds the human-food provenance covariate. Not yet surfaced anywhere
      // (no card — requirements §7); detectors ①–⑥ ignore it, so this is inert to the live
      // Signal today. The covariate (computeHumanFoodProvenance) is exported + tested for a
      // future detector / the Step-9 vet report to consume.
      format: (fi?.format ?? null) as FoodFormat | null,
      foodLabel: fi ? `${fi.brand} ${fi.product_name}`.trim() : null,
      // attributionConfidence omitted → 'high' (today's per-pet logging
      // semantics). B-040 will supply 'low' for shared / free-fed bowls.
    }
  })
}

/**
 * A MIXED BOWL (CUL-2052, spec §5.3). Exposure is presence: the bowl's protein set is the
 * UNION of every component's, so a minor component never turns an exposed day into a
 * control day. No single food stands for the bowl (T2): no food id, no primary, no
 * format. The food type is the bowl's: a treat only when every component is one.
 */
function mapBowlRow(
  r: MealEventRow,
  meal: MealJoin | null,
  bowl: MealBowl<FoodItemJoin>,
  pairedEventIds: Set<string>,
): MealEvent {
  // A bowl read as its last recorded foods (CUL-2096) hands the engine no protein, exactly
  // as the all-tombstone bowl did before: the set is stale, and its proteins grew the
  // candidate family, split collinear clusters and withheld forward cards (adversarial
  // passes 1 and 2). It stays incomplete, so its window is still never a control.
  const proteins: string[] = []
  for (const c of bowl.lastRecorded ? [] : bowl.components) {
    for (const p of [c.food?.primary_protein ?? null, ...(c.food?.proteins ?? [])]) {
      if (p && !proteins.includes(p)) proteins.push(p)
    }
  }
  const foodType = bowlFoodType(bowl.components.map((c) => c.food?.food_type)) as 'meal' | 'treat' | 'other' | null
  const labelOf = (c: MealBowl<FoodItemJoin>['components'][number]): string =>
    (c.food ? `${c.food.brand} ${c.food.product_name}`.trim() : '') || c.foodLabel
  const labels = bowl.components.map(labelOf)
  return {
    id: r.id,
    occurredAt: r.occurred_at,
    isMedicationVehicle: pairedEventIds.has(r.id),
    occurredAtConfidence: (r.occurred_at_confidence ?? null) as OccurredAtConfidence | null,
    foodItemId: null,
    primaryProtein: null,
    proteins,
    intakeRating: (meal?.intake_rating ?? null) as IntakeRating | null,
    foodType,
    format: null,
    foodLabel: labels.length > 1 ? `${labels.slice(0, -1).join(', ')} mixed with ${labels[labels.length - 1]}` : labels[0] ?? null,
    bowl: {
      status: bowl.status,
      compositionKey: bowl.compositionKey,
      components: bowl.components.map((c) => ({ foodItemId: c.foodItemId, foodLabel: labelOf(c) })),
    },
  }
}

// ── Per-incident visual red flags (B-340) ─────────────────────────────────────
// The Home safety-lane input for a blood / foreign-material flag the owner photographed. Read from
// event_ai_analysis (RLS-scoped by the caller's JWT, like every read here — the row's own
// event_ai_analysis_owner policy), INNER-joined to events so we get the incident's occurred_at AND
// enforce the two contracts the pure engine relies on: the analyzed event must be NON-soft-deleted
// (deleted_at IS NULL) and within the lookback. We filter to the analysed incident families —
// 'vomit' (B-340) and the two stool event types 'stool_normal' / 'diarrhea' (B-364, migration 034).
// We do NOT filter on status or on the cached visual_flags/recommendation — the engine DERIVES the
// flag from the owner-editable structured fields (blood_present for vomit, stool_blood_present for
// stool, foreign_material_present shared), which is exactly what makes an owner override clear the
// Home card by construction (B-339). Absent rows ⇒ [] ⇒ the detector is silent.
export type IncidentEventJoin = { occurred_at: string } | { occurred_at: string }[] | null
export interface IncidentAnalysisRow {
  event_id: string
  incident_type: string
  status: string // async pipeline state — L3 (CUL-9) reads only 'completed'; the red-flag lane ignores it
  blood_present: string | null // vomit blood (vomit_blood)
  stool_blood_present: string | null // stool blood (stool_tristate, migration 034) — B-364
  foreign_material_present: string | null // shared across families (013)
  contents: string[] | null // vomit_content[] — L3 hair/retained-food (CUL-9); null on non-vomit / illegible
  bile_present: string | null // vomit_tristate — L3 bile (CUL-9); the authoritative bile field (013)
  // Engines v3 PR-30a (CUL-1511): the read's verdict, its tier and its rule stamp, so the red-flag
  // lane can say a new-rule call in the record's own words and carry a call the record raised.
  // Optional: a row read without them resolves to no call, which is today's lane exactly.
  recommendation?: string | null
  tier?: string | null
  engine_flags?: string[] | string | null
  // PR-30c (CUL-1739): when this row was last written. A call now's clock runs from the later of
  // this and the event, so a call raised after its event is never dated on its first render.
  updated_at?: string | null
  // CUL-1759: the row's own "call said at" stamp (099); NULL on a row not stamped since then.
  call_said_at?: string | null
  events: IncidentEventJoin
}

export function mapIncidentAnalyses(rows: IncidentAnalysisRow[]): IncidentAnalysisInput[] {
  const out: IncidentAnalysisInput[] = []
  for (const r of rows) {
    const ev = first(r.events)
    if (!ev?.occurred_at) continue // no joined (non-deleted, in-window) event → skip defensively
    out.push({
      eventId: r.event_id,
      incidentType: r.incident_type, // raw ('vomit'|'stool_normal'|'diarrhea'); the engine maps → family
      occurredAt: ev.occurred_at,
      bloodPresent: r.blood_present, // read only for the vomit family
      stoolBloodPresent: r.stool_blood_present, // read only for the stool family (B-364)
      foreignMaterialPresent: r.foreign_material_present,
      call: newRuleCallOf(r),
      writtenAt: r.updated_at ?? null,
      callSaidAt: r.call_said_at ?? null,
    })
  }
  return out
}

/**
 * The call a NEW-RULE read stands on, in the record's own resolution (`tierDisplayOf`, the one the
 * record, History and Ask use), or null. A stamped row holding a value this build does not know is
 * call now. An earlier-rule call (`worth_a_call`, or a value this build does not know, on an
 * unstamped row) is null here on purpose: it keeps today's lane and today's words (spec §4, §5).
 * The one unstamped row that IS a call is a stored `tier = 'call_now'` (CUL-1516, GAP-34): only a
 * write under `engines_v3_en3` stores one, so the owner was shown it, and the record keeps its
 * words over a later flag-off write. Home follows the record. Nothing on Home moves until a read
 * has been written under the key (CUL-1407).
 */
export function newRuleCallOf(r: Pick<IncidentAnalysisRow, 'status' | 'recommendation' | 'tier' | 'engine_flags'>): IncidentCall | null {
  // The row itself, never a rebuilt literal: the stamp is only READ here, and the one-writer guard
  // (`_shared/engineStamps.guard.test.ts`) reads a stamp key in an object literal as a write.
  const display = tierDisplayOf(r)
  if (display === 'call_now' || display === 'call_today') return display
  // A stamped row whose value this build does not know: the record draws it as a call
  // ("Worth a call", CUL-1277), and spec §1 ranks an unknown value as call now. Home must not be
  // silent beside it (adversarial pass, #8), so it carries the loudest call.
  if (display === 'worth_a_call' && isTieredRow(r)) return 'call_now'
  return null
}

/**
 * L3 (CUL-9) — project the SAME event_ai_analysis rows into the photo-composition input. Separate
 * from mapIncidentAnalyses so the red-flag lane's projection stays clean (blood/foreign only); this
 * one carries the completed/vomit gate's raw material (status + contents + the authoritative bile
 * field) and the parsed occurred ms. computePhotoComposition applies the completed/vomit filter, so
 * this maps every row; a row with no joined event is skipped defensively (occurredMs would be NaN).
 */
export function mapPhotoAnalyses(rows: IncidentAnalysisRow[]): PhotoAnalysisInput[] {
  const out: PhotoAnalysisInput[] = []
  for (const r of rows) {
    const ev = first(r.events)
    if (!ev?.occurred_at) continue
    out.push({
      occurredMs: Date.parse(ev.occurred_at),
      status: r.status,
      incidentType: r.incident_type,
      contents: r.contents,
      bilePresent: r.bile_present,
    })
  }
  return out
}

// ── The input contract ────────────────────────────────────────────────────────

// EN-8 (PR-19, CUL-1413): a `weight_checks` row as index.ts reads it, embedded with its parent
// event's instant (the soft-delete filter is the query's). `source` arrived with migration 081;
// an unknown value, or a non-positive or unreadable weight, is dropped here rather than guessed.
export interface WeightCheckRow {
  id: string
  weight_kg: number | string
  source: string | null
  source_basis: string | null
  created_at: string
  events: { occurred_at: string } | { occurred_at: string }[] | null
}

const WEIGHT_SOURCES = new Set(['clinic', 'home_scale', 'estimate'])
const WEIGHT_SOURCE_BASES = new Set(['entry', 'owner', 'legacy'])

export function mapWeightCheckRows(rows: readonly WeightCheckRow[]): WeightReading[] {
  const out: WeightReading[] = []
  for (const r of rows) {
    const ev = first(r.events)
    // PostgREST returns NUMERIC as a number today; a string is parsed rather than dropped.
    const kg = typeof r.weight_kg === 'number' ? r.weight_kg : Number(r.weight_kg)
    if (!ev || !Number.isFinite(kg) || kg <= 0) continue
    if (typeof r.source !== 'string' || !WEIGHT_SOURCES.has(r.source)) continue
    out.push({
      kg,
      occurredAt: ev.occurred_at,
      source: r.source as WeightReading['source'],
      ...(typeof r.source_basis === 'string' && WEIGHT_SOURCE_BASES.has(r.source_basis)
        ? { sourceBasis: r.source_basis as NonNullable<WeightReading['sourceBasis']> }
        : {}),
      createdAt: r.created_at,
    })
  }
  return out
}

// The active diet trial row (`diet_trials`, status 'active', limit 1).
export interface ActiveTrialRow {
  started_at: string
  target_duration_days: number
  // EN-10 (PR-22): which signs the trial line sits beside, and the name it prints. Read by
  // the context step only; optional because the corpus predates them.
  indication?: string | null
  target_protein?: string | null
}

// The reads, exactly as PostgREST returns them to index.ts (each `data ?? []`). Every
// soft-delete and lookback filter is the QUERY's (detection's documented contract, and
// detectionSoftDelete.test.ts reads the queries in index.ts); this file trusts it.
export interface SignalRows {
  pet: { name: string; species: string }
  symptoms: SymptomRow[]
  meals: MealEventRow[]
  activeTrials: ActiveTrialRow[]
  arrangements: ArrangementRow[]
  // The owner's IANA zone (`user_profiles.timezone`). Null or empty ⇒ detector ⑥ is silent.
  timezone: string | null
  regimens: RegimenRow[]
  doseEvents: MedDoseEventRow[]
  incidentAnalyses: IncidentAnalysisRow[]
}

// The previous cache row (`findings`, `generated_at`, `engine_flags`), as read back and
// untyped. Null when there is none OR the read failed: both mint no stand-down.
export interface PriorSignal {
  findings: unknown
  generatedAt: unknown
  engineFlags: unknown
}

// EN-9's care record (PR-23, CUL-1417): the owner's answers, the trial or course an answer
// names, lethargy instants and (once CUL-1531 lands a legal read) the appointments about a sign.
// The shell reads it only while `engines_v3_en9` is on; the types live with the step.
export type { AckFact, AppointmentFact, CareRecord } from './careState.ts'

export interface SignalPipelineInput {
  rows: SignalRows
  // CUL-989 — the pulls behind `rows` that did NOT read to the end (_shared/pull.ts). Empty on a
  // complete read, which is byte-identical to the pipeline before this field existed (pinned by
  // signalPipeline.test.ts, the with-and-without diff). Required, so no caller can forget to say
  // (C-37). Non-empty applies the step-3 ruling below: `applyIncompleteRead`.
  incompletePulls: readonly string[]
  prior: PriorSignal | null
  // CUL-1663: the shell asked for the previous row and the read FAILED (an error or a throw),
  // as distinct from `prior: null` with no row yet. Under `engines_v3_en9` the care step treats
  // it as continuity unknown and lapses every answer written before this run (ruled expire,
  // 2026-10-08). Required, so no caller forgets to say: a default here would be the decision (C-37).
  priorReadFailed: boolean
  nowMs: number
  engineFlags: EngineFlags
  // EN-9 (PR-23): read by the shell only while `engines_v3_en9` is on; EMPTY_CARE_RECORD otherwise.
  careRecord: CareRecord
  // EN-10 (PR-22): the facts the context lines need beyond `rows`. The shell reads them while
  // `engines_v3_en10` OR `engines_v3_en9` is on (the care state counts over the same logging),
  // and passes null otherwise. Each step re-checks its own key. Required, so no caller forgets
  // to say (C-37).
  careContextFacts: CareContextFacts | null
  // EN-8 (PR-19, CUL-1413): the weight lane's facts (weigh-ins with their source, the
  // birthday). The shell reads them only while `engines_v3_en8` is on, and passes null
  // otherwise or when the read did not answer in full. Required, so no caller forgets (C-37).
  weightFacts: WeightLaneInput | null
  // Visit summary PR-15 (CUL-3036; S4 split, CUL-3054): the ids of the courses a summary made
  // that have a dose logged (any date), read by the shell ONLY while `engines_v3_visit_origin`
  // is on. Absent or null means the read did not happen or did not answer in full, and then no
  // course is excluded: the shipped engine (`confounderCourses`). It is optional rather than
  // required (C-37) because absence IS the documented fail direction, the one every key-off run
  // takes; index.test.ts pins that the shell passes it.
  courseDoseCredit?: ReadonlySet<string> | null
}

export interface RankedFinding {
  rank: number
  finding: Finding
}

export interface SignalPipelineResult {
  petName: string
  // What detection ran on (the harness's view of the mapping).
  input: DetectionInput
  // Curated, decorated and stripped, in rank order: what the shell phrases, one each.
  findings: RankedFinding[]
  summaryPacket: SummaryFactPacket | null
  // Empty findings = building/stale (§3.3), NEVER an all-clear (§9).
  isBuilding: boolean
  hasRecentActivity: boolean
  coverage: CoverageDiagnostic[]
  standDowns: StoodDownMarker[]
  // The message when resolving the stand-downs threw; the run keeps its findings and
  // writes no marker. The shell logs it.
  standDownError: string | null
  // CUL-989 — over an incomplete read, the previous Signal's safety cards that this run did not
  // reproduce, carried forward verbatim (text and finding as shown). Always [] on a complete read.
  carried: CachedFinding[]
  // CUL-3538: over an incomplete read, the date of the previous row that held something this run could
  // not read, so it may have been a warning. Null when nothing was lost, and on a complete read.
  priorLostFromIso: string | null
  // CUL-3651: the warnings among them, which cannot be named but still ask for something. The most urgent first.
  priorUnnamed: UnnamedWarning[]
  // CUL-989 — over an incomplete read, the summary slot's deterministic disclosure (the owner-
  // visible "says so"), replacing the summary. Null on a complete read.
  incompleteDisclosure: CachedSummary | null
}

// ── The pipeline ──────────────────────────────────────────────────────────────

/** The one detection config for a run's flags: EN-11's under `engines_v3_en11`, plus I5 under
 *  `engines_v3_en5` (PR-30s, CUL-1725). Shared by the pipeline and the shell's fingerprint, so the
 *  config fingerprinted is the config detected with. Both flags off, DEFAULT_CONFIG itself. */
export function signalDetectionConfig(engineFlags: EngineFlags, en11Config: DetectionConfig = EN11_CONFIG): DetectionConfig {
  const base = isEngineKeyOn(engineFlags, 'engines_v3_en11') ? en11Config : DEFAULT_CONFIG
  return isEngineKeyOn(engineFlags, 'engines_v3_en5') ? withEn5Config(base) : base
}

// `careContextStep` exists for the flag-off guard, which hands in a step that changes every
// finding so its running is always visible; production always takes EN10_CONTEXT_STEP.
// `en11Config` likewise (Engines v3 PR-32, CUL-1141): the guard hands in a config that throws on
// any read, so a gate that lets it through is a red test, never a quiet difference; production
// always takes EN11_CONFIG. The one read with the key not on is a failed flag read over a row whose
// answers it would vouch for (CUL-3569); that one decides a stamp, never a card.
export function runSignalPipeline(
  args: SignalPipelineInput,
  careContextStep: CareContextStep = EN10_CONTEXT_STEP,
  en11Config: DetectionConfig = EN11_CONFIG,
  careStateStep: CareStateStep = EN9_CARE_STATE_STEP,
): SignalPipelineResult {
  const { prior: priorSignal, nowMs, engineFlags } = args
  const rows = canonicalRows(args.rows)
  const readIncomplete = args.incompletePulls.length > 0
  const petName = rows.pet.name || 'your pet'

  const mealRows = rows.meals
  const doseRows = rows.doseEvents
  // B-156 PR C1 — the dose↔vehicle pairing, derived ONCE from the two already-fetched,
  // RLS-scoped, non-soft-deleted sets. A dose's `paired_event_id` names the meal/treat event
  // it rode inside. Two uses below, both keyed off this one join:
  //   • `pairedEventIds` → which meals are drug vehicles (attribute the food to the drug).
  //   • `mealIntakeById` → the vehicle's intake, to reconcile an in-doubt combo dose (B-174).
  // No combos logged ⇒ both empty ⇒ detection behaves exactly as before B-156.
  const pairedEventIds = new Set<string>()
  for (const e of doseRows) {
    const pid = first(e.medication_administrations)?.paired_event_id
    if (pid) pairedEventIds.add(pid)
  }
  const mealIntakeById = new Map<string, IntakeRating | null>()
  for (const r of mealRows) {
    mealIntakeById.set(r.id, (first(r.meals)?.intake_rating ?? null) as IntakeRating | null)
  }

  const symptomEvents = mapSymptomRows(rows.symptoms)
  const mealEvents = mapMealRows(mealRows, pairedEventIds)
  const arrangementRows = rows.arrangements
  const feedingArrangements = mapArrangementRows(arrangementRows)
  // Foods CURRENTLY free-fed (active_until IS NULL) — the §11 #6 exclusion set for the
  // summary's finished-rate. Matches the client's getActiveArrangementsForPet definition
  // (free_choice + active_until IS NULL + not deleted) so the dashboard card and the
  // summary agree on which foods' intake isn't directly observed.
  const freeFedFoodIds = new Set<string>(
    arrangementRows.filter((r) => r.active_until === null && r.food_item_id).map((r) => r.food_item_id as string),
  )
  // B-079 (⑥): the owner's IANA timezone. A non-string / empty value ⇒ undefined ⇒ ⑥ silent.
  const timezone = rows.timezone || undefined
  // B-422 — `dietTrialActive` MEANS "on a diet trial today", and `status =
  // 'active'` stopped meaning that the moment nothing auto-completed a trial.
  //
  // What this flag buys is entirely suppression and promotion: it fully mutes
  // detectors ⑧ staple-washout, ⑨ meal-type-collapse and ⑩ diet-churn (each
  // correctly — during a trial the constant staple IS the elimination diet, and
  // telling the owner to vary it sabotages the trial), and it promotes
  // `food_symptom_correlation` to band 1. Read off a trial that finished in
  // March, all four of those are wrong in the same direction: the engine stays
  // quiet about a real dietary pattern, and leads with a weak correlation,
  // forever. A stale flag here does not produce a wrong sentence — it produces
  // a permanently missing one, which is why it went unnoticed.
  //
  // The zone is the owner's, matching every other day boundary in this function
  // (§5.1 / B-421); absent ⇒ the shared helper's own UTC fallback, which is the
  // same posture `dietTrialStatus` takes — a day counter off by one beats no
  // answer.
  const trialRow = rows.activeTrials[0]
  const dietTrialActive =
    trialRow !== undefined &&
    isTrialRunning(
      { startedAt: trialRow.started_at, targetDurationDays: trialRow.target_duration_days },
      nowMs,
      timezone,
    )
  // B-117 PR 9 (§8): medication confounder windows — regimen spans + administered dose points.
  // Empty (no meds logged) ⇒ detectCorrelations behaves exactly as before.
  const regimenRows = rows.regimens
  // Visit summary PR-15 (S4 split): under `engines_v3_visit_origin`, a course a summary made with
  // no dose logged does not build the confounder windows, so it neither suppresses a correlation
  // nor caps its tier. Every OTHER use below (the dose facts, the course lines, EN-10's context,
  // the care state's masking) still reads `regimenRows`, every course, so zero withholding and
  // masking keep it. Key off: the same array, by identity.
  const confounderRegimens = confounderCourses(
    regimenRows,
    isEngineKeyOn(engineFlags, 'engines_v3_visit_origin'),
    args.courseDoseCredit ?? null,
  )
  const medicationWindows = mapMedicationWindows(confounderRegimens, doseRows, mealIntakeById)
  // SR-4 (§5.4): the med-on-board context's dose facts — administered, nameable doses from
  // the SAME rows above. Purely additive; nothing here feeds detection.
  const medDoseFacts = mapMedDoseFacts(regimenRows, doseRows, mealIntakeById)
  // B-340: per-incident visual red-flag inputs (vomit blood / foreign material), derived
  // downstream from the owner-editable structured fields. Empty ⇒ the red-flag lane is silent.
  const incidentAnalysisRows = rows.incidentAnalyses
  const incidentAnalyses = mapIncidentAnalyses(incidentAnalysisRows)
  // L3 (CUL-9): the photo-composition projection of the same rows — completed VOMIT reads only
  // (the filter lives in computePhotoComposition). Empty ⇒ no timing card carries composition.
  const photoAnalyses = mapPhotoAnalyses(incidentAnalysisRows)

  // 2. Detect — the pure engine ranks already-true findings (safety leads).
  const input: DetectionInput = {
    pet: { name: petName, species: rows.pet.species as Species, dietTrialActive },
    symptomEvents,
    mealEvents,
    feedingArrangements,
    medicationWindows,
    incidentAnalyses,
    // Signals v2 (CUL-8) — the active trial for the L2 trial-response lane. The SAME row
    // `dietTrialActive` is derived from (id/started_at/target_duration_days), passed through so the
    // lane can place its trial-era-vs-baseline windows and count "day N of M". The detector
    // re-checks `isTrialRunning` itself (the one predicate) — passing the row when it exists, and
    // letting the lane gate, keeps the trial-active flag and the lane on ONE definition. Absent
    // (no active trial) ⇒ the lane is silent, byte-identical to pre-CUL-8.
    dietTrial: trialRow
      ? { startedAt: trialRow.started_at, targetDurationDays: trialRow.target_duration_days }
      : undefined,
    timezone,
    now: new Date(nowMs).toISOString(),
    // EN-8 (PR-19, CUL-1413): the weight lane reads `weight` and nothing else, so the key is
    // absent from the input, never `undefined`, unless `engines_v3_en8` is on and the shell read
    // the facts: flag off is the input from before the lane existed (signalPipeline.test.ts c-en8).
    ...(args.weightFacts !== null && isEngineKeyOn(engineFlags, 'engines_v3_en8') ? { weight: args.weightFacts } : {}),
  }
  // EN-11 (Engines v3 PR-32, CUL-1141): the one config every step below reads. DEFAULT_CONFIG
  // unless `engines_v3_en11` is on, so flag off is the same object as before.
  const config = signalDetectionConfig(engineFlags, en11Config)
  // Engines v3 PR-14d (CUL-1410): one card per sign where the burden card and ④ say the same week.
  const detectWith = (cfg: DetectionConfig) =>
    suppressWorseningUnderBurden(detectSignals(input, cfg), (exclude) => detectWorsening(input, cfg, exclude))
  const detected = detectWith(config)
  // CUL-989 step 3, BEFORE curation so a withheld card never holds a slot under the cap.
  const ranked = readIncomplete ? withholdOverIncompleteRead(detected) : detected

  // 3. Curate — cap the insight tail; safety findings always kept.
  const curated = curateFindings(ranked)

  // 3b. Decorate (SR-4, B-721 §5.4 + §3.3) — attach the additive payload to the curated
  //     findings BEFORE phrasing, so templateReflection sees the falling-comparison density
  //     gate and each cached finding carries medContext for the client (SR-5). Both facts are
  //     computed POST-detection from data already in hand: the density from the same events
  //     the reflection detector reads, the med context from the same medication rows the
  //     confounder pass reads. `ranked` is untouched — nothing here changes what fires or how
  //     it ranks (§11 AC). A null density / medContext leaves the finding unchanged.
  const reflectionDensity: ReflectionDensity | null = computeReflectionDensity(input, config)
  const medOnBoard: MedOnBoardContext | null = computeMedOnBoard(nowMs, medDoseFacts)
  const decoratedWithOnsets = curated.map((r) => {
    // L3 (CUL-9): photo composition is PER-FINDING (each vomit timing finding has its own window +
    // long-episode set), unlike the once-per-regen density/medContext, so it is computed here inside
    // the map. It reads the finding's `longEpisodeOnsets` for the retained-food join, which is why
    // detectSignals leaves the onsets in place (see its note) and the strip happens just below. Null
    // for every non-timing finding and whenever no marker was seen (present-only).
    const photoComposition: PhotoComposition | null = computePhotoComposition(
      r.finding,
      photoAnalyses,
      nowMs,
    )
    // v1.1-b (CUL-787): the counted 4-week halves of ⑦'s lookback, PER chronicity finding (each
    // has its own symptom type), computed from the same events the detector read. Attached here,
    // after detection, so the valve that mutes ③ while ⑦ fires is untouched — the change an
    // easing course shows lives inside the safety card's expand, never as a second calm card.
    // CUL-989: not over an incomplete read. The compare is the one place an easing course is
    // shown, and an easing shown from a partial record is the reassurance the ruling withholds.
    const chronicityCompare: ChronicityCompare | null =
      r.finding.type === 'symptom_chronicity' && !readIncomplete
        ? computeChronicityCompare(input, r.finding.symptomType, config)
        : null
    return {
      rank: r.rank,
      finding: decorateFinding(
        r.finding,
        reflectionDensity,
        medOnBoard,
        photoComposition,
        chronicityCompare,
      ),
    }
  })
  // Strip the internal onset arrays now that BOTH consumers have run — the episode-set-aware
  // suppression (inside detectSignals) and L3's retained-food join (just above). This is
  // detectSignals's old final step, relocated here (CUL-9) because L3 needs the onsets alive through
  // decoration; it keeps the raw per-episode timestamps out of the phrasing / cache / HTTP layer
  // (CUL-7 finding ②), including the copy that rides on a merged timing_story's `long` block.
  const strippedFindings = stripInternalOnsets(decoratedWithOnsets.map((r) => r.finding))
  // CUL-989: over an incomplete read every count is a floor, and the finding says so; and no
  // safety card is softened below the tier the previous Signal showed (holdPriorTiers).
  //
  // NOT gated on the flag state (Engines v3 PR-32 adversarial pass, D1). Carrying the previous
  // safety cards only ever keeps a warning, so it is right across a flag change and over a flag
  // read that did not answer. Gating it on `standDownMintAllowed` was harmless while no Signal key
  // existed; once engines_v3_en11 became one, a failed flag read during an incomplete read dropped
  // 7 of 8 carried safety cards for EVERY account, flag off included. The gate belongs to the one
  // sentence that says a finding went away (the stand-down mint below), and only there.
  const { entries: priorEntries, lostFromIso: priorLostFromIso, unnamed: priorUnnamed }: PriorSafetyRead =
    readIncomplete && priorSignal
      ? readPriorSafetyEntries(priorSignal.findings, priorSignal.generatedAt, nowMs)
      : { entries: [], lostFromIso: null, unnamed: [] }
  const priorSafety = priorEntries.flatMap((p) => stillSaid(p, input, config))
  // CUL-3567: a card this run states more softly, whose louder ask cannot honestly sit on it, gives
  // its place to the previous one (`carriedInstead`, by card key).
  const carriedInstead = new Map<string, PriorSafetyEntry>()
  const reached: Reached = {
    photos: {
      photos: incidentAnalyses,
      whole: !args.incompletePulls.includes('incidentAnalyses'),
      settled: args.incompletePulls.every((name) => OTHER_PULLS.has(name)),
      input,
      config,
    },
    bowlsWhole: !args.incompletePulls.includes('arrangements'),
  }
  const held = decoratedWithOnsets.flatMap((r, i) => {
    if (!readIncomplete) {
      const f = strippedFindings[i]
      return [{ rank: r.rank, finding: f.type === 'incident_red_flag' ? withPhotoReads(f, reached.photos) : f }]
    }
    const kept = holdPriorAsk({ ...strippedFindings[i], countIsFloor: true } as Finding, priorSafety, reached, nowMs)
    if (!('carry' in kept)) return [{ rank: r.rank, finding: kept.finding }]
    carriedInstead.set(safetyKey(strippedFindings[i]), kept.carry)
    return []
  })
  // A held tier can turn a card's ask back into a call today, so the band is put in order again.
  const decoratedBase = readIncomplete ? orderSafetyBand(held) : held
  // 3c. EN-10 (PR-22, CUL-1420): the context lines, behind `engines_v3_en10`. Last, so the
  //     step sees the finished findings and nothing downstream reads what it adds (the summary
  //     packet is built from `curated`, the stand-down from `curated` and `input`). Not over an
  //     incomplete read: every count on a line would be a floor, and a zero there the very
  //     reassurance CUL-989 withholds. The facts arrive only while the key is on (the shell).
  const withContext =
    !readIncomplete && args.careContextFacts !== null && isEngineKeyOn(engineFlags, 'engines_v3_en10')
      ? careContextStep(decoratedBase, {
        facts: args.careContextFacts,
        symptoms: symptomEvents,
        courses: regimenRows.map(courseFactOf),
        trial: trialRow && dietTrialActive ? trialFactOf(trialRow) : null,
        timezone,
        nowMs,
        episodeGapHours: config.symptomEpisodeGapHours,
      })
      : decoratedBase
  // 3d. EN-9 (PR-23, CUL-1417): the care state, behind `engines_v3_en9`. Last of all, so it sees
  //     the finished findings: each concern gains `careState`, a watched one ranks below every
  //     other safety finding, and nothing else changes. Not over an incomplete read: a count
  //     that is a floor cannot say "with your vet" honestly, and the re-raise tests need the
  //     whole record, so the concern keeps asking (a kill switch makes Home louder, never
  //     quieter). Not without the logging facts either, for the same reason.
  const careFacts = args.careContextFacts
  const en9On = isEngineKeyOn(engineFlags, 'engines_v3_en9')
  const careStepRuns = !readIncomplete && careFacts !== null && en9On
  const stepped =
    careStepRuns
      ? careStateStep(withContext, {
        record: args.careRecord,
        symptoms: symptomEvents,
        loggedAt: careFacts.loggedAt,
        readSinceIso: careFacts.readSinceIso,
        lastVisitOn: careFacts.lastVisitOn,
        lastContactOn: careFacts.lastContactOn,
        courses: regimenRows.map(courseFactOf),
        timezone,
        nowMs,
        petName,
        episodeGapHours: config.symptomEpisodeGapHours,
        recencyDaysFor: (sign) => chronicityFloorsFor(sign, rows.pet.species as Species, config.chronicity).ongoingRecencyDays,
        priorFindings: priorSignal?.findings ?? null,
        priorGeneratedAtMs: priorMs(priorSignal),
        priorReadFailed: args.priorReadFailed,
        wasChronicAt: chronicAsOf(input, config),
        // CUL-2898: a chronicity card whose sign is rising on its own stats keeps its ask past a booking.
        risingOnSign: (sign) => foldedWorsening(input, config, sign),
      })
      : withContext
  // CUL-1600: a run that skips the step under the key still writes the row the next run reads.
  // Every concern card it writes, reproduced or carried, keeps the prior row's re-raise marker as
  // a bare `raisedAgainLatch` (no state, so nothing on the card is quieter and the client reads
  // the lane's own ask), so one skipped night cannot drop the latch. The step also rebuilds the
  // marker from the record; this covers what the record cannot replay (the cough/vomit pair, a
  // failed care-history read). Flag off writes nothing new.
  //
  // CUL-3569: a flag read that did not answer is a skipped run too, never the key turned off. It
  // reads as every key off, so the step does not run, and the row it wrote forgot the return: a later
  // answer about an old visit then quieted it. Each stamp needs a care fact, a latch or a carry on the
  // prior row, so an account whose rows never had one writes the row it always did.
  const keepsCareMemory = !careStepRuns && (en9On || !engineFlags.readOk)
  const priorMarkers = keepsCareMemory ? readPriorMarkers(priorSignal?.findings ?? null, priorMs(priorSignal) ?? nowMs, timezone) : null
  const recencyDaysFor = (sign: SymptomType) => chronicityFloorsFor(sign, rows.pet.species as Species, config.chronicity).ongoingRecencyDays
  const priorLatches = priorMarkers && !engineFlags.readOk
    ? unreadRunMarkers({
      markers: priorMarkers,
      prior: priorSignal?.findings ?? null,
      priorGeneratedAtMs: priorMs(priorSignal),
      findings: stepped.map((r) => r.finding),
      record: { symptoms: symptomEvents, episodeGapHours: config.symptomEpisodeGapHours, recencyDaysFor },
      wasChronicAt: chronicAsOf(input, config),
      nowMs,
      tz: timezone,
    })
    : priorMarkers
  const withLatch = (f: Finding): Finding => {
    const sign = priorLatches ? concernSignOf(f) : null
    const m = sign === null ? undefined : priorLatches?.get(sign)
    return m ? ({ ...f, raisedAgainLatch: latchOf(m) } as unknown as Finding) : f
  }
  // CUL-2662 (ruled A): and every concern card it DETECTED keeps the prior row's answer state as a
  // bare `careCarry` (no state, so this card is not quieter), when that prior vouched for the
  // sign. The next full run then reads continuity as intact instead of lapsing every answer. A
  // card carried from the prior row (below) gets none: this read did not see that concern.
  const priorCarry = keepsCareMemory
    ? priorCareCarry(priorSignal?.findings ?? null, priorMs(priorSignal), args.priorReadFailed, !engineFlags.readOk)
    : null
  // CUL-3569: with the flags unread this run detected on the default config, whose ④ fires sooner than
  // EN-11's. A concern only the default holds may have left the set, which lapses its answers, so the
  // carry vouches only for one EN-11's config holds too. (The latch is louder, so it needs no such test.)
  if (priorCarry && priorCarry.size > 0 && !engineFlags.readOk) {
    const heldEitherWay = new Set(detectWith(en11Config).map((r) => concernSignOf(r.finding)))
    for (const sign of [...priorCarry.keys()]) if (!heldEitherWay.has(sign as SymptomType)) priorCarry.delete(sign)
  }
  // CUL-3569: a sign the prior row followed and this one cannot vouch for keeps that much, as a null
  // carry (`followedSigns`): its answers lapse, and the next full run still looks for a return. Handed
  // on by every skipped run; nothing but a failed flag read starts one.
  const followed = keepsCareMemory ? followedSigns(priorSignal?.findings ?? null, engineFlags.readOk) : null
  const withUnvouched = (f: Finding): Finding => {
    const sign = followed ? concernSignOf(f) : null
    return sign !== null && followed?.has(sign) && !priorCarry?.has(sign) ? ({ ...f, careCarry: null } as unknown as Finding) : f
  }
  const withCarry = (f: Finding): Finding => {
    const sign = priorCarry ? concernSignOf(f) : null
    const c = sign === null ? undefined : priorCarry?.get(sign)
    return c ? ({ ...f, careCarry: c } as unknown as Finding) : withUnvouched(f)
  }
  // CUL-2834 (ruling A): each safety card's `askSinceIso`, stamped LAST, on the card as this row
  // will show it: after the tier hold, the care state, the latch and the carry (adversarial pass 1,
  // B1: a care state that returns the ask is a louder ask too). Read by the phone's contact line
  // only (lib/vetContactLine.ts); nothing here or downstream computes a sentence, count, ask or
  // rank from it.
  const priorRowFindings = priorSignal?.findings ?? null
  const stamped = stampAskSince((priorLatches && priorLatches.size > 0) || (priorCarry && priorCarry.size > 0) || (followed && followed.size > 0)
    ? stepped.map((r) => ({ ...r, finding: withCarry(withLatch(r.finding)) }))
    : stepped, priorRowFindings, nowMs)
  // CUL-989: and no safety card the previous Signal showed disappears on an incomplete read.
  // Its absence here may be the rows the read did not reach, which is the resolution the ruling
  // withholds, so the prior card is carried forward as it was shown. It drops its care state
  // (EN-9 D1), so its stamp is taken again against the card as now shown (CUL-2834 B1).
  const carried: CachedFinding[] = readIncomplete
    ? stampAskSince(carryPriorSafety(priorSafety, stamped.map((r) => r.finding), petName, carriedInstead).map((c) => ({
      ...c,
      finding: withUnvouched(withLatch(c.finding)),
    })), priorRowFindings, nowMs)
    : []
  // CUL-3463: a carried weight warning stands alone. "One reading so far" beside it would read as
  // taking it back.
  const decorated = carried.some((c) => c.finding.type === 'weight_loss')
    ? stamped.filter((r) => r.finding.type !== 'weight_recheck').map((r, i) => ({ ...r, rank: i }))
    : stamped

  // 4a. AI summary (B-023 PR 4). Assemble a DETERMINISTIC fact packet from the curated
  //     findings + the descriptive intake aggregates (computed over the same in-memory
  //     meal/symptom arrays — no second DB read), which the shell phrases (Haiku join-and-smooth,
  //     validateSummary-gated, deterministic template fallback). Null when nothing is
  //     substantive — the client then renders its own "still gathering" state. Reads only
  //     the cards' data, so it is grounded in what the dashboard shows.
  // CUL-989: no packet over an incomplete read. Its clauses are counts and a finished-meal rate
  // over the partial set, and its quiet path is the reassuring shape; the disclosure replaces it.
  // EN-9 (CUL-1538): the packet still reads `curated` (so EN-10's lines and the decoration stay
  // out of it), and takes from 3d only the one thing the card shows: a watched concern's sentence.
  const summaryPacket = readIncomplete ? null : buildSummaryPacket({
    petName,
    findings: curated.map((r) => r.finding),
    mealEvents,
    symptomEvents,
    freeFedFoodIds,
    nowMs,
    risingBelowCardFloor: risingBelowCardFloor(input, config),
    watchedSentenceFor: watchedSentenceLookup(decorated),
  })

  // 5. Cache. Empty findings = building/stale (§3.3), NEVER an all-clear (§9).
  const isBuilding = decorated.length === 0 && carried.length === 0
  const hasRecentActivity = [...symptomEvents, ...mealEvents].some(
    (e) => nowMs - Date.parse(e.occurredAt) <= 2 * MS_PER_DAY,
  )

  // Coverage diagnostics (B-053) — the "why no signal yet?" reasons. We compute
  // them whenever there are NO findings (isBuilding); the server cannot know which
  // empty-state the client will derive (building/no_pattern/stale needs the local
  // hasSubstantialHistory the server doesn't have), so it caches coverage for any
  // empty result and the CLIENT renders the top diagnostic only on no_pattern. The
  // detectors are individually safe on a truly-empty pet (rate_meals needs ≥1 meal,
  // staple_washout needs a single protein + symptoms), so a pure building pet
  // yields []. Per §9 these describe DATA COVERAGE, never wellness.
  const coverage: CoverageDiagnostic[] = isBuilding ? detectCoverage(input, config) : []

  // 5b. The labeled stand-down (CUL-786): mint a marker for a chronicity course that
  //     stopped on its recency floor with logging held across the gap (standDown.ts
  //     carries the four conditions). The prior row is the only memory the engine has of
  //     what the card said last time; the shell read it before this run. `isBuilding`,
  //     the summary packet and the headline are computed over the REAL findings and stay
  //     byte-identical; only the cached array gains the marker, in the card's former slot
  //     (assembleSignal). An older client renders the unknown type as nothing (the G10 pin).
  //     Fenced (code review, 2026-09-03): a throw here must cost the marker, never the
  //     regen, or the pet's Signal blanks over a bug in the one part of the payload that is
  //     decoration on the record rather than the record.
  let standDowns: StoodDownMarker[] = []
  let standDownError: string | null = null
  // CUL-989: no stand-down over an incomplete read. A marker says a course went quiet, and a
  // read that stops short of the record cannot tell quiet from unread.
  if (!readIncomplete) {
    try {
      let prior: ReturnType<typeof readPriorEntries> = []
      let priorGeneratedAtMs: number | null = null
      if (priorSignal) {
        prior = priorForStandDowns(
          readPriorEntries(priorSignal.findings),
          standDownMintAllowed(priorSignal.engineFlags, engineFlags, SIGNAL_ENGINE_KEYS),
        )
        const gen = Date.parse(String(priorSignal.generatedAt ?? ''))
        priorGeneratedAtMs = Number.isFinite(gen) ? gen : null
      }
      standDowns = resolveStandDowns({
        prior,
        priorGeneratedAtMs,
        current: curated.map((r) => r.finding),
        input,
        config,
        nowMs,
      })
    } catch (err) {
      standDowns = []
      standDownError = err instanceof Error ? err.message : String(err)
    }
  }

  return {
    petName,
    input,
    findings: decorated,
    summaryPacket,
    isBuilding,
    hasRecentActivity,
    coverage,
    standDowns,
    standDownError,
    carried,
    priorLostFromIso,
    priorUnnamed,
    incompleteDisclosure: readIncomplete
      ? incompleteReadDisclosure(petName, decorated.some((r) => r.finding.priorityClass === 'safety') || carried.length > 0 || priorLostFromIso !== null)
      : null,
  }
}

// The cough/vomit pair's transition (EN-9, adversarial D6): was the other sign's chronicity lane
// firing when the answer was written? Detection over the record as it stood then (events up to
// that instant, `now` at it), so a skipped run can never lose the change. Memoised per call.
function chronicAsOf(input: DetectionInput, config: DetectionConfig): (sign: SymptomType, ms: number) => boolean {
  const memo = new Map<string, boolean>()
  return (sign, ms) => {
    const key = `${sign}:${ms}`
    const hit = memo.get(key)
    if (hit !== undefined) return hit
    const upTo = (iso: string) => Date.parse(iso) <= ms
    const then: DetectionInput = {
      ...input,
      symptomEvents: input.symptomEvents.filter((e) => upTo(e.occurredAt)),
      mealEvents: input.mealEvents.filter((e) => upTo(e.occurredAt)),
      incidentAnalyses: (input.incidentAnalyses ?? []).filter((e) => upTo(e.occurredAt)),
      now: new Date(ms).toISOString(),
    }
    const was = detectSignals(then, config).some((r) => r.finding.type === 'symptom_chronicity' && r.finding.symptomType === sign)
    memo.set(key, was)
    return was
  }
}

// EN-9 (CUL-1538): what the summary says for a concern the owner has told the vet about. The
// card shows the care state's sentence (`with_vet`, `recheck_booked`) and stops asking, so the
// summary says that card's HEAD ("Rex's vomiting, your vet knows.") rather than the lane's "talk
// to your vet". The head only: the card's own sentence runs to three (the source and the since
// line), and two watched signs would then overrun the summary's cap (adversarial pass); the
// detail stays on the card. The head is cut from the card's text, never re-spelled here, and a
// text without it is said whole (still not an ask). Keyed on the card's type and sign, since
// `curated` holds the undecorated finding and CUL-2652 can quiet one card of a sign but not the other. Null for every other finding, `raised`
// and `raised_again` included: those cards still ask, and so does the summary. Flag off, no
// finding carries a care state, so this is null for all of them.
export const WATCHED_HEAD_END = ', your vet knows.'
export function watchedSentenceLookup(rows: { finding: Finding }[]): (f: Finding) => string | null {
  // Keyed on the CARD (type and sign), not the sign alone (CUL-2652's adversarial pass): a booked
  // visit quiets the chronicity card and leaves the worsening card for the same sign asking, so a
  // sign-keyed lookup handed the worsening card's summary clause the quiet sentence, ask and all gone.
  const byCard = new Map<string, string>()
  const key = (f: Finding, sign: SymptomType) => `${f.type}:${sign}`
  for (const r of rows) {
    const sign = concernSignOf(r.finding)
    const care = careStateOf(r.finding)
    if (sign === null || care === null || !isWatched(care.state) || !care.text) continue
    const end = care.text.indexOf(WATCHED_HEAD_END)
    byCard.set(key(r.finding, sign), end < 0 ? care.text : care.text.slice(0, end + WATCHED_HEAD_END.length))
  }
  return (f) => {
    const sign = concernSignOf(f)
    return sign === null ? null : byCard.get(key(f, sign)) ?? null
  }
}

function priorMs(p: PriorSignal | null): number | null {
  if (!p) return null
  const ms = Date.parse(String(p.generatedAt ?? ''))
  return Number.isFinite(ms) ? ms : null
}

// ── EN-10's fact mapping (PR-22) ──────────────────────────────────────────────

// A regimen as the context step sees it. The drug table matches on every name the course
// has: the owner's own `drug_name` and the linked library item's generic and brand names.
export function courseFactOf(r: RegimenRow): CourseFact {
  const item = first(r.medication_items ?? null)
  const names = [item?.generic_name, item?.brand_name].filter((n): n is string => typeof n === 'string' && n.trim() !== '')
  return { drugLabel: r.drug_name, names, startedOn: r.started_at, endedOn: r.ended_at, status: r.status ?? null }
}

export function trialFactOf(t: ActiveTrialRow): TrialFact {
  return {
    startedOn: t.started_at,
    targetDurationDays: t.target_duration_days,
    indication: t.indication ?? null,
    targetProtein: t.target_protein ?? null,
  }
}

// ── The incomplete read (CUL-989 step 3) ──────────────────────────────────────
//
// THE RULING (PM, 2026-09-26, the Engines v3 plan review's defaults): an incomplete read never
// produces a reassuring or resolving finding; it withholds and says so. Escalations still fire
// on a partial read, with their counts stated as "at least N".
//
// WHY THE ASYMMETRY IS SOUND. A pull is ordered newest-first, so a shortfall drops the OLDEST
// rows (or, rarely, a row a concurrent delete shifted past the cursor). Either way the read is
// a SUBSET of the record: every count on it is at most the truth, which makes "at least N" true
// by construction, and an escalation computed from a subset is one the full record would carry
// at least as strongly on the counts it names. What a subset cannot support is a comparison
// that ends in "less" or "gone": the missing rows are exactly what a fall or a stand-down would
// need to rule out. That is the n=1 asymmetry (clinical-guardrails), applied to a query's edge.
//
// WHAT IS WITHHELD, and each is named rather than inferred from a word list:
//   • `reflection` — flat or improving by construction (③ never emits worsening).
//   • `trial_response` in the `fewer_during_trial` direction; `more_during_trial` is the
//     escalation direction and stays.
//   • the stand-down marker (runSignalPipeline), the chronicity compare's easing halves
//     (decoration), and the summary packet, whose quiet path is the reassuring shape.
// Everything else keeps firing: the safety lanes, and the descriptive timing / correlation /
// gap cards, whose sentences are counts over what was read and claim no improvement.

/** A finding the incomplete-read rule withholds. Exported for the with-and-without diff. */
export function isReassuringOrResolving(f: Finding): boolean {
  if (f.type === 'reflection') return true
  if (f.type === 'trial_response') return f.comparisonDirection === 'fewer_during_trial'
  return false
}

function withholdOverIncompleteRead(ranked: DetectedRanked[]): DetectedRanked[] {
  return ranked.filter((r) => !isReassuringOrResolving(r.finding))
}

type DetectedRanked = ReturnType<typeof detectSignals>[number]

/**
 * The owner-facing half of "says so": the summary slot's text over an incomplete read. The one
 * text slot that carries it with no migration and no client change (a CachedSummary is already
 * rendered wherever the summary is). Deterministic, never the model. `hasSafety` keeps the
 * safety styling cue honest; `quiet` is false because this line is not a quiet summary.
 */
export function incompleteReadDisclosure(petName: string, hasSafety: boolean): CachedSummary {
  return {
    text:
      `Part of ${petName}'s record didn't load for this update. The cards below count at least ` +
      `what came through, and none of them says a symptom has eased or settled.`,
    source: 'template',
    evidence: [],
    hasSafety,
    quiet: false,
  }
}

// ── Row order (CUL-989) ───────────────────────────────────────────────────────
//
// The pulls used to arrive in physical order and now arrive newest-first on (time, id). Neither
// order may matter, and one did: two rows of the same food at the same minute (a picker rounds to
// the minute) decided whether the intake-refusal card fired by which came last (adversarial pass,
// this PR; `toConfidenceEpisodes` has the same shape). So the pipeline puts every array into ONE
// canonical order before anything reads it: ascending instant, then the row's full content as a
// total tie-break. The detectors are unchanged and can no longer see the order a read chose.

function canonicalOrder<T>(
  rows: readonly T[],
  instantOf: (row: T) => string | null | undefined,
  concernOf: (row: T) => number = () => 0,
): T[] {
  const keyed = rows.map((row) => {
    const ms = Date.parse(String(instantOf(row) ?? ''))
    return { row, ms: Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY, concern: concernOf(row), tie: JSON.stringify(row) }
  })
  keyed.sort((a, b) =>
    a.ms !== b.ms
      ? a.ms - b.ms
      : a.concern !== b.concern
        ? a.concern - b.concern
        : a.tie < b.tie ? -1 : a.tie > b.tie ? 1 : 0
  )
  return keyed.map((k) => k.row)
}

// Among meals at the SAME instant, the worse intake sorts LATER, so a detector reading "the latest
// meal" reads the concerning one. Deterministic by content alone was not enough: the same-minute
// twin then fired or not by its UUID (adversarial re-check, this PR). The tie falls toward
// escalation, the direction the whole engine fails in.
const INTAKE_CONCERN: Record<string, number> = { all: 0, most: 1, some: 2, picked: 3, refused: 4 }
const mealConcern = (r: MealEventRow): number => INTAKE_CONCERN[String(first(r.meals)?.intake_rating ?? '')] ?? -1

/** The rows in canonical order (exported for the order-invariance guard). Never mutates. */
export function canonicalRows(rows: SignalRows): SignalRows {
  return {
    ...rows,
    symptoms: canonicalOrder(rows.symptoms, (r) => r.occurred_at),
    meals: canonicalOrder(rows.meals, (r) => r.occurred_at, mealConcern),
    activeTrials: canonicalOrder(rows.activeTrials, (r) => r.started_at),
    arrangements: canonicalOrder(rows.arrangements, (r) => r.created_at),
    regimens: canonicalOrder(rows.regimens, (r) => r.started_at),
    doseEvents: canonicalOrder(rows.doseEvents, (r) => r.occurred_at),
    incidentAnalyses: canonicalOrder(rows.incidentAnalyses, (r) => first(r.events)?.occurred_at),
  }
}

// ── The prior Signal's safety cards over an incomplete read (CUL-989) ─────────
//
// A read that stopped short can make a safety card weaker (fewer weeks, so `firm` → `standard`)
// or make it vanish (a course whose older episodes were not read no longer clears its floor).
// Both are the reassuring direction: the owner is told less than before, because of rows the
// read did not reach. The engine's only memory of what it told the owner is the previous cache
// row, so over an incomplete read that row sets a floor under the safety cards: a card the prior
// showed keeps at least its prior tier, and one this run did not reproduce is carried forward
// under a dated sentence, for at most CARRY_MAX_DAYS from the read that computed it. On a
// complete read none of this runs, and the record decides alone.

const TIER_RANK: Record<string, number> = { soft: 0, standard: 1, firm: 2 }
const BURDEN_TIER_RANK: Record<string, number> = { soon: 0, today: 1 }

// A card's lane key is its finding identity (CUL-1213): the same derivation the phone folds on
// and the shown log writes, so the carry can never treat two findings as one. A hand-rolled
// `type:symptom|incident` key made a consecutive-low decline and a refusal one card, and over an
// incomplete read that reproduced only the refusal the eating-less card was dropped as "shown".
const safetyKey = (f: Finding): string => findingIdentity(f)

/** The lanes whose card may be held or carried: the five safety lanes, by name. A prior row is
 *  written by the engine but readable and writable by its owner (ai_signals_owner), so a card of
 *  any other type, or a malformed one, is never re-emitted as engine output (adversarial re-check). */
// EN-8 (PR-19): the weight card is a safety card like the five before it; a failed weight read
// (the shell names it 'weights') carries it rather than dropping it.
const CARRYABLE = new Set(['symptom_chronicity', 'symptom_worsening', 'symptom_burden', 'intake_decline', 'incident_red_flag', 'weight_loss'])

/**
 * How long a carried card may be carried, from the read that last COMPUTED it (`carriedFrom`,
 * which does not reset when a carried card is carried again). A record past the page ceiling is
 * incomplete on every read, so without a bound a card would outlive the lookback that produced
 * it. Past this the card drops and the headline is the disclosure, which never claims recovery.
 * Two weeks: the chronicity lane's own recency floor for vomiting (14 days), the span over which
 * the engine already treats a sign's absence as meaningful.
 */
export const CARRY_MAX_DAYS = 14

/** `photos`: what a red flag card was built from (photoMemory.ts). `wrongName`: an eating card's name on
 *  another warning, so its sentence never says eating (`isNotEating`). `saidCall`: its own words made a call. */
type PriorSafetyEntry = { rank: number; finding: Finding; carriedFromIso: string; photos?: PhotoMemory; wrongName?: true; saidCall?: true }

/**
 * Whether an entry saved as one of the engine's insights is that insight, by the rule all three readers
 * share (`isInsight`). One the phone cannot draw (a week with no readable count) it already calls unread.
 * The saved words are only looked at here, never sent on.
 */
function isPlainInsight(f: Record<string, unknown>, text: unknown): boolean {
  if (f.priorityClass !== 'insight' || typeof f.type !== 'string' || !isInsight(f.type, f, text)) return false
  return f.type !== 'reflection' || [f.currentCount, f.priorCount].every((n) => n === undefined || n === null || typeof n === 'number')
}

interface PriorSafetyRead {
  entries: PriorSafetyEntry[]
  /** The latest date of an entry that could not be read and may have been a warning, or null. */
  lostFromIso: string | null
  /** What is left of each lost entry that was a warning (CUL-3651), the most urgent first. */
  unnamed: UnnamedWarning[]
}

/** The asks a warning nobody can name may make, the most urgent first. */
const UNNAMED_ASKS = {
  call_now: incidentRedFlagAsk({ tier: 'call_now' }),
  call_today: FLOOR_ASK.inline,
  firm: 'worth booking a vet visit',
  standard: 'worth a word with your vet',
} as const
type UnnamedTier = keyof typeof UNNAMED_ASKS

/** A warning whose kind cannot be named: how soon it asked for the vet, and the read that said so. `ownCard` is
 *  the softer card it stood in for, held until its own days end, as a carried card holds one. */
interface UnnamedWarning {
  tier: UnnamedTier
  fromIso: string
  ownCard?: object
}

/**
 * How soon a warning nobody can name asked for the vet, or null when nothing in the entry says it was one
 * (CUL-3651). Only its tier is read, never its words, since the owner can write the row; a call in them is `callLeftOut`'s. A tier that is not
 * there or cannot be read asks for today, as a lane's own lost tier asks at its loudest (`mendCarried`), but
 * not under an insight's name with nothing of a warning's on it: there the class may be all that is damaged,
 * and the card a calm one.
 */
function unnamedTierOf(saved: Record<string, unknown>, tier: unknown, named: string): UnnamedTier | null {
  const calls = tier === 'call_now' || tier === 'call_today' || tier === 'today'
  // An entry with a class and a date alone is the one `unreadEntry` leaves for what had no words at all.
  const blank = Object.keys(saved).every((k) => k === 'priorityClass' || k === 'carriedFrom')
  if (blank || !(calls || CARRYABLE.has(named) || isUnnamedWarning(saved, named))) return null
  if (calls) return tier === 'call_now' ? 'call_now' : 'call_today'
  if (tier === 'firm' || tier === 'soon') return 'firm'
  return tier === 'standard' || tier === 'soft' || (INSIGHT_TYPES.has(named) && !hasWarningField(saved)) ? 'standard' : 'call_today'
}

/** Whether an entry under no lane's name is a warning all the same: its class says so, or a field only a warning
 *  has. One named and classed as one of the engine's insights is left to `isInsight`. */
const isUnnamedWarning = (saved: Record<string, unknown>, named: string): boolean =>
  saved.priorityClass === 'safety' || (!(INSIGHT_TYPES.has(named) && saved.priorityClass === 'insight') && hasWarningField(saved))

const isIntakeTrigger = (trigger: unknown): boolean => typeof trigger === 'string' && Object.hasOwn(INTAKE_TRIGGERS, trigger)

/**
 * An entry under a calm name, classed one too, that is a whole photo or eating card (CUL-3664): its core fields are
 * all there and can be read, which a stray field or two on a calm card never makes. `carry` when it calls, and is
 * said as itself. An eating card that does not is left the general line instead, since under its own name it would
 * lead in Ask over a card that asks for more: a cat's hours can run out while it is held, so it asks for today.
 * One that lost a core field too, with three or more of either card's own left (CUL-3675), leaves that line as well:
 * a photo's at the call it made, "now" for a tier that is there and cannot be read (`callLeftOut` has the rest).
 */
function wholeWarningOf(f: Record<string, unknown>, nowMs: number): 'carry' | UnnamedTier | null {
  if ((f.incidentType === 'vomit' || f.incidentType === 'stool') && Array.isArray(f.flags) && Number.isFinite(storedInstant(f.mostRecentFlaggedIso)) && typeof f.flaggedIncidentCount === 'number') return 'carry'
  const whole = isIntakeTrigger(f.trigger) && typeof f.species === 'string' && typeof f.daysBelowBaseline === 'number' && typeof f.ratedMealsConsidered === 'number'
  const calls = urgencyOf({ ...f, type: 'intake_decline' }, false, nowMs) === WARNING_URGENCY.call
  if (whole && calls) return 'carry'
  if (mostlyPhoto(f)) return f.tier != null && f.tier !== 'call_today' && f.tier !== 'today' ? 'call_now' : 'call_today'
  if (!whole && !mostlyEating(f)) return null
  return f.species === 'dog' && !calls && !isPhotoMarked(f) ? 'standard' : 'call_today'
}

/** The calls a card's saved words make. */
function callIn(text: unknown): { now: boolean; today: boolean } {
  const said = typeof text === 'string' ? text.toLowerCase() : ''
  return { now: said.includes(UNNAMED_ASKS.call_now), today: [FLOOR_ASK.inline, DEFERENTIAL_ASK.inline].some((ask) => said.includes(ask.toLowerCase())) }
}

/**
 * A call the saved card made to Ask (`safetyCardsAt`) that the card carried as `type` cannot make, or null
 * (CUL-3664). A tier that is a call is one on any lane, words that make one are too, and a photo's tier that is
 * there and cannot be read may have said "now", unless its words name a call. The card itself is never raised: a
 * photo with no tier to read stays a call today (PM ruling A, CUL-3537). The words are only looked at. `named` is
 * the name it was saved under, which is how Ask read a photo's tier (CUL-3675).
 */
function callLeftOut(type: string, named: string, fields: Record<string, unknown>, text: unknown, nowMs: number): UnnamedTier | null {
  const { tier } = fields
  const { now: saysNow, today: saysToday } = callIn(text)
  const tierToday = tier === 'call_today' || tier === 'today'
  if (type === 'incident_red_flag' && tier === 'call_now') return null
  if (tier === 'call_now' || saysNow) return 'call_now'
  if ((type === 'incident_red_flag' || named === 'incident_red_flag') && tier != null && !tierToday && !saysToday) return 'call_now'
  if (type === 'incident_red_flag') return null
  // A burden card with any other tier is carried at today, and an eating card that calls says so by its own clock.
  if (type === 'symptom_burden' && tier !== 'soon') return null
  const eatingCalls = type === 'intake_decline' && urgencyOf({ ...fields, type }, false, nowMs) === WARNING_URGENCY.call
  return tierToday || (saysToday && !eatingCalls) ? 'call_today' : null
}

/**
 * The read that computed a saved card. A carried card says its own date; a computed one takes its
 * row's. The engine only writes a `carriedFrom` inside the CARRY_MAX_DAYS before its row, so any other
 * value was not read and the row's date stands in. A row's date that cannot be read, or that this
 * run's clock has not reached (a fast server clock writes one on a healthy row), is taken as now: the
 * card is then carried from here for CARRY_MAX_DAYS at most, and never dropped for its date alone.
 */
function originOf(carriedFrom: unknown, generatedMs: number, nowMs: number): number {
  const rowMs = Number.isFinite(generatedMs) ? Math.min(generatedMs, nowMs) : nowMs
  const ms = storedInstant(carriedFrom)
  if (!Number.isFinite(ms) || ms > rowMs) return rowMs
  return Number.isFinite(generatedMs) && rowMs - ms > CARRY_MAX_DAYS * MS_PER_DAY ? rowMs : ms
}

/**
 * The prior row's safety cards that may be held or carried, and whether anything in it was lost.
 *
 * CUL-3538: a damaged entry is a possible warning, as it is on the phone (`readEntry`,
 * lib/signalEntry.ts) and in Ask (`safetyCardsAt`): the TYPE settles the class, and a field that
 * cannot be read is mended to its louder reading (`mendCarried`). What still cannot be named in the
 * engine's own words (no type, an unknown one, a sign or a photo's kind it does not know, a list that is
 * not a list) is never sent out again, since the owner can write this row; it is reported lost, and a
 * warning among them leaves how soon it asked for the vet (`unnamed`, CUL-3651). Only a
 * card that is plainly one of the engine's insights is passed over (`isPlainInsight`). All three readings are held
 * together by lib/savedEntryReaders.test.ts.
 */
export function readPriorSafetyEntries(raw: unknown, priorGeneratedAt: unknown, nowMs: number): PriorSafetyRead {
  const generatedMs = Date.parse(String(priorGeneratedAt ?? ''))
  const recent = (originMs: number) => nowMs - originMs <= CARRY_MAX_DAYS * MS_PER_DAY
  const entries: PriorSafetyEntry[] = []
  let lostMs = -Infinity
  const lost = (originMs: number) => {
    if (recent(originMs)) lostMs = Math.max(lostMs, originMs)
  }
  const isoOf = (at: number) => new Date(at).toISOString()
  const fromOf = (from: unknown) => isoOf(originOf(from, generatedMs, nowMs))
  const unnamed: UnnamedWarning[] = []
  // One line for each ask, at its latest day. A card that holds another keeps its own line, and so its own days;
  // the engine holds one only beside a warning, so with no tier to go by it asks for today.
  const lostWarning = (originMs: number, tier: UnnamedTier | null, own: object | null) => {
    lost(originMs)
    if (!recent(originMs)) return
    if (own !== null) unnamed.push({ tier: tier ?? 'call_today', fromIso: isoOf(originMs), ownCard: own })
    else if (tier !== null) {
      const said = unnamed.find((w) => w.tier === tier && w.ownCard === undefined)
      if (said === undefined) unnamed.push({ tier, fromIso: isoOf(originMs) })
      else if (Date.parse(said.fromIso) < originMs) said.fromIso = isoOf(originMs)
    }
  }
  const visit = (e: unknown, i: number): void => {
    const { finding, rank, text, memory } = (e && typeof e === 'object' ? e : {}) as { finding?: unknown; rank?: unknown; text?: unknown; memory?: unknown }
    const saved = (finding && typeof finding === 'object' ? finding : {}) as Record<string, unknown>
    const whole = withMemory(saved, memory)
    const named = typeof whole.type === 'string' ? whole.type : ''
    const calm = INSIGHT_TYPES.has(named) && saved.priorityClass === 'insight' ? wholeWarningOf(saved, nowMs) : null
    // A warning under another's name is carried as what it is (CUL-3598), or as the one of the two that can
    // be said. So is a warning under a name no lane has, where its own fields say what it is (CUL-3651), and a
    // whole one that calls under a calm name and class (CUL-3664).
    const readings = CARRYABLE.has(named) || isUnnamedWarning(saved, named) || calm === 'carry' ? keptReadings(named, whole, text, nowMs) : [{ type: named, fields: whole }]
    const { type, fields: f } = readings.find((r) => canRenderCarried(mendCarried({ ...r.fields, type: r.type }).finding)) ?? readings[0]
    // Asked of the card as saved too: a memory field on the card itself is taken off `f`, and it is a warning's.
    // So is any other kept beside it, which `withMemory` leaves behind.
    if (!hasWarningField(memory) && isPlainInsight({ ...saved, ...f }, text)) return
    const originMs = originOf(f.carriedFrom, generatedMs, nowMs)
    // A carried weight or eating card past its days gives way to the softer one it stood in for, which has its own
    // name: this card's may be the damage (CUL-3651).
    const own = f.ownCard as { finding?: unknown; from?: unknown } | null | undefined
    const held = own && typeof own === 'object' && own.finding && typeof own.finding === 'object' ? { ...own, from: fromOf(own.from) } : null
    if (!recent(originMs) && held && own) {
      const { ownCard: _spent, ...softer } = held.finding as Record<string, unknown>
      return visit({ rank, finding: { ...softer, ...(CARRYABLE.has(String(softer.type)) || !CARRYABLE.has(type) ? {} : { type }), carriedFrom: own.from } }, i)
    }
    const leftOut = callLeftOut(type, named, f, text, nowMs)
    if (!CARRYABLE.has(type)) return lostWarning(originMs, leftOut ?? (calm === 'carry' ? null : calm) ?? unnamedTierOf(saved, f.tier, named), held)
    const { finding: mended, lostSome: lostField } = mendCarried({ ...f, type })
    const lostSome = lostField || type !== readings[0].type || !CARRYABLE.has(named)
    if (!canRenderCarried(mended)) return lostWarning(originMs, leftOut ?? unnamedTierOf(saved, mended.tier, named), held)
    const wrongName = type === 'intake_decline' && isNotEating(f)
    // The general line makes that call beside the card, for Ask; Home has the unread mark. A card under the wrong
    // name already asks for today in that line. A photo under a calm name keeps its line for the full days, whatever a
    // later read of it says, as it did when only the line was left: every photo card calls.
    const beside = leftOut ?? (calm === 'carry' && type === 'incident_red_flag' ? (f.tier === 'call_now' ? 'call_now' : 'call_today') : null)
    if (beside !== null && !(wrongName && beside === 'call_today')) lostWarning(originMs, beside, null)
    // An eating card has no tier, so one on it under no lane's name may be another warning's: its ask is kept too.
    else if (!CARRYABLE.has(named) && type === 'intake_decline' && f.tier != null) lostWarning(originMs, unnamedTierOf(saved, f.tier, named), null)
    else if (lostSome) lost(originMs)
    if (!recent(originMs)) return
    const card = mended as unknown as PhotoCard & { ownCard?: object }
    const photos = type === 'incident_red_flag'
      ? photoMemoryOf(card, isoOf(originMs), fromOf, (iso) => recent(Date.parse(iso)))
      : undefined
    // What this row dated by itself takes its date now, before the card can go onto a later row.
    if (photos !== undefined && Array.isArray(card.photoReads)) card.photoReads = photos.reads
    if (own && typeof own === 'object') card.ownCard = { ...own, from: fromOf(own.from) }
    entries.push({
      rank: typeof rank === 'number' && Number.isFinite(rank) ? rank : i,
      finding: card as unknown as Finding,
      carriedFromIso: isoOf(originMs),
      ...(photos === undefined ? {} : { photos }),
      ...(wrongName ? { wrongName } : {}),
      ...(Object.values(callIn(text)).some(Boolean) ? { saidCall: true as const } : {}),
    })
  }
  if (!Array.isArray(raw)) lost(originOf(undefined, generatedMs, nowMs))
  else raw.forEach(visit)
  const order = Object.keys(UNNAMED_ASKS)
  unnamed.sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier))
  return { entries: entries.sort((a, b) => a.rank - b.rank), lostFromIso: lostMs === -Infinity ? null : new Date(lostMs).toISOString(), unnamed }
}

/**
 * The entry that hands a loss on (CUL-3538). The disclosure does not: no phone reads the row's
 * `summary`, so over an empty row Home could draw its quiet line where the damaged row before it had
 * said it could not read everything. An entry with no type is what the phone already reads as unread,
 * in the words it already has. It is dated like a carried card, so it ends with CARRY_MAX_DAYS however
 * many incomplete reads hand it on, and a complete read never writes one.
 */
function unreadEntry(lostFromIso: string, rank: number): CachedEntry {
  return { rank, text: '', finding: { priorityClass: 'safety', carriedFrom: lostFromIso } } as unknown as CachedEntry
}

/**
 * The same entry for a warning nobody can name (CUL-3651), which keeps its ask: the carried card's own
 * sentence for a lane it does not know, with the ask of the tier. Still no type, so every phone reads it as
 * unread; Ask says the words. The tier goes on it for the next incomplete read, which says it all again.
 */
function unnamedEntry({ tier, fromIso, ownCard }: UnnamedWarning, petName: string, rank: number): CachedEntry {
  const text = generalLine(tier, petName, fromIso)
  return { rank, text, finding: { priorityClass: 'safety', tier, carriedFrom: fromIso, ...(ownCard ? { ownCard } : {}) } } as unknown as CachedEntry
}

/** The carried card's sentence for a lane it does not know, with the ask of `tier`. */
const generalLine = (tier: UnnamedTier, petName: string, fromIso: string): string =>
  askingFor(tier, templateCarried({} as Finding, petName, fromIso))

/**
 * A carried card's sentence. An eating card whose trigger is lost asks for today (CUL-3538), and is still said to be
 * about what its own facts say (CUL-3675): vomiting after a refusal, or a food turned down. With neither fact on it, it is "eating less".
 */
function carriedLine(finding: Finding, petName: string, fromIso: string): string {
  const said = templateCarried(finding, petName, fromIso)
  if (finding.type !== 'intake_decline' || isIntakeTrigger(finding.trigger) || (finding.allRefused as unknown) === true) return said
  const { refusedThenVomited: vomited, refusedFoodLabel: food } = finding as { refusedThenVomited?: unknown; refusedFoodLabel?: unknown }
  const trigger = typeof vomited === 'object' && vomited !== null ? 'refused_then_vomited' : typeof food === 'string' && food.trim() !== '' ? 'refused_normal_food' : null
  if (trigger === null) return said
  const known = { ...finding, trigger } as Finding
  const about = templateCarried(known, petName, fromIso)
  return intakeMeetsCatFloor(known as Parameters<typeof intakeMeetsCatFloor>[0]) ? about : askingFor('call_today', about)
}

/** A carried sentence that asks for a word with the vet, asking for `tier` instead. */
function askingFor(tier: UnnamedTier, said: string): string {
  // The last one: a pet's name comes before it, and can be anything.
  const at = said.lastIndexOf(UNNAMED_ASKS.standard)
  return said.slice(0, at) + UNNAMED_ASKS[tier] + said.slice(at + UNNAMED_ASKS.standard.length)
}

/**
 * An earlier red flag card with anything past its days let go, built again from what is left, or
 * nothing when nothing is. Every other entry, and a card whose reads all still stand, is as saved.
 */
function stillSaid(p: PriorSafetyEntry, input: DetectionInput, config: DetectionConfig): PriorSafetyEntry[] {
  if (!p.photos?.expired) return [p]
  const card = photoCardFrom(p.finding as PhotoCard, [p.photos], { photos: [], whole: false, settled: false, input, config })
  return card === null ? [] : [{ ...p, finding: card, carriedFromIso: lastSeen(p.photos) }]
}

/** The server's own pulls that hold no photo. Any other name (the photos, or entries still on the phone)
 *  leaves a photo that is not there unexplained. */
const OTHER_PULLS: ReadonlySet<string> = new Set(['symptoms', 'meals', 'arrangements', 'regimens', 'doseEvents', 'weights'])

/** What this run reached: its photo reads, and whether every free-fed bowl loaded. */
interface Reached {
  photos: PhotoRun
  bowlsWhole: boolean
}

/**
 * Whether this run's weight or eating card asks for less than the earlier one. Those sentences state
 * the facts of their own read (a latest weigh-in, a meal just turned down), so a louder ask is never
 * put on them: the earlier card is carried in their place, dated.
 *
 * The eating card is judged as the phone reads it (`lib/warningClock.ts`), at the read that wrote it.
 * A call the hours alone raised since then is not held: this run's card can only sit under the floor
 * by a meal eaten well that it read, which is the owner's own answer. Unless the free-fed bowls did
 * not all load, when such a meal may be a bowl nobody watched, and the call stands. Or unless the card's
 * own words made the call, or it was all refused under a trigger the engine never says that of (CUL-3675): then
 * the read that wrote it made the call, and the field that says why is lost.
 */
function asksForLess(f: Finding, p: PriorSafetyEntry, bowlsWhole: boolean, nowMs: number): boolean {
  const prior = p.finding
  if (f.type === 'weight_loss' && prior.type === 'weight_loss') return TIER_RANK[prior.tier] > TIER_RANK[f.tier]
  if (f.type !== 'intake_decline' || prior.type !== 'intake_decline') return false
  return (lostItsReason(p) || intakeFloorAt(prior, bowlsWhole ? Date.parse(p.carriedFromIso) : nowMs)) && !intakeFloorAt(f, nowMs)
}

/** Whether an eating card called when it was saved and no longer says why: at its own date nothing on it calls, but
 *  its words did, or it is all refused, which the engine says of no other trigger and calls on for all but a dog. */
function lostItsReason(p: PriorSafetyEntry): boolean {
  const { trigger, species, allRefused } = p.finding as { trigger?: unknown; species?: unknown; allRefused?: unknown }
  const odd = allRefused === true && trigger !== 'consecutive_low' && species !== 'dog'
  return (p.saidCall === true || odd) && urgencyOf(p.finding, false, Date.parse(p.carriedFromIso)) !== WARNING_URGENCY.call
}

/**
 * CUL-989's floor for one of this run's cards: over an incomplete read it never asks for less than the
 * previous Signal's card with the same key. Every entry for the key is read, not the first: a damaged
 * row can hold a card twice. `carry` names the earlier card that takes this one's place.
 */
function holdPriorAsk(f: Finding, prior: readonly PriorSafetyEntry[], reached: Reached, nowMs: number): { finding: Finding } | { carry: PriorSafetyEntry } {
  const same = prior.filter((p) => safetyKey(p.finding) === safetyKey(f))
  if (f.type === 'incident_red_flag') return { finding: photoCardFrom(f, same.flatMap((p) => (p.photos ? [p.photos] : [])), reached.photos) ?? f }
  const louder = same.find((p) => asksForLess(f, p, reached.bowlsWhole, nowMs))
  if (louder === undefined) return { finding: holdPriorTier(f, prior) }
  // The carried sentence has no clock, so a call only the phone's reading raised is written on the card.
  const byClock = louder.finding.type === 'intake_decline' && !intakeMeetsCatFloor(louder.finding)
  // One that lost its reason gives none (CUL-3675): this run may have read a good meal since its last one. With its
  // trigger taken as unread it asks for today, in the words of an eating card.
  const { trigger: _odd, lastGoodMealIso: _old, ...called } = louder.finding as unknown as Record<string, unknown>
  const held = louder.finding.type === 'intake_decline' && lostItsReason(louder) ? called : { ...louder.finding, ...(byClock ? { noGoodMeal24h: true } : {}) }
  // This run's own card goes with it: when the earlier one's days end, that card is the warning left.
  // It is dated by its row, as a photo card's own reads are (photoMemory.ts).
  return { carry: { ...louder, finding: { ...held, ownCard: { finding: f } } as unknown as Finding } }
}

/** A floored card never shows a lower tier than the prior card for the same lane and symptom. */
function holdPriorTier(f: Finding, prior: readonly PriorSafetyEntry[]): Finding {
  if (f.type !== 'symptom_chronicity' && f.type !== 'symptom_worsening' && f.type !== 'symptom_burden') return f
  const ranks = f.type === 'symptom_burden' ? BURDEN_TIER_RANK : TIER_RANK
  // Every entry for the card, not the first: a damaged row can hold it twice, once at a mended tier.
  return prior.filter((p) => safetyKey(p.finding) === safetyKey(f)).reduce<typeof f>((held, p) => {
    const { tier } = p.finding as { tier?: unknown }
    if (typeof tier !== 'string' || !Object.prototype.hasOwnProperty.call(ranks, tier)) return held
    return ranks[tier] > ranks[held.tier] ? ({ ...held, tier } as typeof f) : held
  }, f)
}

/** The safety band (the prefix `rankFindings` put first) in its own order again; the rest stands. */
function orderSafetyBand<T extends { rank: number; finding: Finding }>(rows: readonly T[]): T[] {
  const isSafety = (r: T) => r.finding.priorityClass === 'safety'
  const band = rows.filter(isSafety).sort((a, b) => compareSafetyFindings(a.finding, b.finding))
  return [...band, ...rows.filter((r) => !isSafety(r))].map((r, i) => ({ ...r, rank: i }))
}

/** The prior safety cards this run did not reproduce, in their prior order, then those that take a
 *  softer card's place (`instead`): the finding marked with the date of the read that computed it, and a dated sentence (never its old one). */
function carryPriorSafety(prior: readonly PriorSafetyEntry[], current: readonly Finding[], petName: string, instead: ReadonlyMap<string, PriorSafetyEntry>): CachedFinding[] {
  const shown = new Set(current.map(safetyKey))
  // A same-sign ④ this run's burden card replaced is not missing: the burden card says it.
  const burdenSigns = new Set(current.flatMap((f) => (f.type === 'symptom_burden' ? [String(f.symptomType)] : [])))
  return [...prior.filter((p) => !instead.has(safetyKey(p.finding))), ...instead.values()]
    .filter((p) => !shown.has(safetyKey(p.finding)))
    .filter((p) => !(p.finding.type === 'symptom_worsening' && burdenSigns.has(String(p.finding.symptomType))))
    .map((p, i) => {
      // EN-9 (PR-23, adversarial D1): a carried card never carries a care state. It is the
      // previous row's, owner-writable, and over an incomplete read no answer may quiet anything:
      // the card comes back asking.
      // Nor a care carry (CUL-2662): the carry vouches that a read saw the concern, and this one did not.
      // Nor a booked visit (CUL-2794): the date is the prior read's, and a booking since cancelled,
      // or a phantom, would sit beside the ask for up to CARRY_MAX_DAYS. A fresh read restores it.
      const { careState: _dropped, careCarry: _carry, bookedVisit: _booked, ...rest } = p.finding as Finding & { careState?: unknown; careCarry?: unknown; bookedVisit?: unknown }
      const finding = { ...rest, carriedFrom: p.carriedFromIso } as Finding
      return { rank: i, text: p.wrongName ? generalLine('call_today', petName, p.carriedFromIso) : carriedLine(finding, petName, p.carriedFromIso), finding }
    })
}

/**
 * Engines v3 PR-14d (CUL-1410): on Home, a same-sign ④ card is dropped under a burden card.
 *
 * Both state the same current week of the same sign, so showing both is two cards about one
 * week with two different asks. The burden card keeps it, because its QUIETEST ask ("worth
 * booking a vet visit soon") is ④'s LOUDEST (firm), so the drop never lowers what the owner is
 * asked to do; and ④'s count comparison ("up from 1 last week") is the only thing lost, which a
 * card saying "vomited 5 times in the last 7 days" does not need to be honest.
 *
 * Here and not in detectSignals, on purpose: generate-report runs detectSignals and reads ④ into
 * its safety band, and does not read the burden type. Dropping ④ in the engine would take a flag
 * off the vet report with nothing in its place. Chronicity is NOT dropped (duration and this
 * week's burden are different statements, and the ⑦ valve and stand-down depend on it).
 */
export function suppressWorseningUnderBurden<T extends { rank: number; finding: Finding }>(
  ranked: readonly T[],
  repick?: (exclude: ReadonlySet<SymptomType>) => Finding[],
): T[] {
  const burdenSigns = new Set<SymptomType>(
    ranked.flatMap((r) => (r.finding.type === 'symptom_burden' ? [r.finding.symptomType] : [])),
  )
  if (burdenSigns.size === 0) return [...ranked]
  // CUL-2022: the dropped ④ was the ONE getting-worse card, so a second sign rising behind it
  // was flagged nowhere. Its slot goes to ④'s pick over the signs no other card speaks for (not
  // under a burden card, not ongoing: those ④s were folded already). Same type, so the same
  // place in the safety band rankFindings would give it; never a second ④ card.
  const absorbed = new Set<SymptomType>([...burdenSigns, ...chronicSymptomTypes(ranked.map((r) => r.finding))])
  const out: T[] = []
  for (const r of ranked) {
    if (!(r.finding.type === 'symptom_worsening' && burdenSigns.has(r.finding.symptomType))) {
      out.push(r)
      continue
    }
    const next = repick?.(absorbed)[0]
    if (next) out.push({ ...r, finding: next })
  }
  return out.map((r, i) => ({ ...r, rank: i }))
}

// ── After the phrasing ────────────────────────────────────────────────────────

export interface SignalPayload {
  signalText: string
  isBuilding: boolean
  findings: CachedEntry[]
  coverage: CoverageDiagnostic[]
  summary: CachedSummary | null
  // Why this row carries no marker it should have: resolving the stand-downs or merging them
  // threw. Null when neither did. Not written to the row; the shell logs it (no silent
  // failures), as the handler's single fence did before the split.
  standDownError: string | null
}

// The cache row's content, from the pipeline's result and the shell's phrasing: `texts[i]`
// is the sentence for `result.findings[i]`. The stand-down merge is fenced as it was in the
// handler: a throw writes the findings without a marker.
export function assembleSignal(
  result: SignalPipelineResult,
  texts: readonly string[],
  summary: CachedSummary | null,
): SignalPayload {
  if (texts.length !== result.findings.length) {
    throw new Error(`assembleSignal: ${texts.length} texts for ${result.findings.length} findings`)
  }
  const cachedFindings: CachedFinding[] = result.findings.map((r, i) => ({
    rank: r.rank,
    text: texts[i],
    finding: r.finding,
  }))
  // Carried cards (CUL-989) sit inside this run's safety band and before its insight cards. Each
  // takes its place by the band's own order (CUL-2605): a carried call today goes ahead of a fresh
  // "if it carries on", so Home's lead and Ask's safety line never drop the louder ask for a card
  // the read reproduced. A fresh card is never moved, and the carried keep their prior order.
  const safetyCount = cachedFindings.filter((f) => f.finding.priorityClass === 'safety').length
  const withCarried: CachedFinding[] = result.carried.length === 0
    ? cachedFindings
    : [...placeCarried(cachedFindings.slice(0, safetyCount), result.carried), ...cachedFindings.slice(safetyCount)]
        .map((f, i) => ({ ...f, rank: i }))
  // The headline. Over an incomplete read with nothing to show it is the disclosure, never the
  // "still getting to know" line: Home's one sentence must not describe an unread record as new.
  const signalText = result.isBuilding
    ? (result.incompleteDisclosure?.text ?? buildBuildingText(result.petName, result.hasRecentActivity))
    : withCarried[0].text
  let entries: CachedEntry[] = withCarried
  let standDownError = result.standDownError
  if (standDownError === null) {
    try {
      entries = mergeStandDowns(withCarried, result.standDowns, result.petName)
    } catch (err) {
      entries = withCarried
      standDownError = err instanceof Error ? err.message : String(err)
    }
  }
  for (const w of result.priorUnnamed) entries = [...entries, unnamedEntry(w, result.petName, entries.length)]
  // One of those marks the loss too. Without words only when what was lost last has none.
  if (result.priorLostFromIso !== null && !result.priorUnnamed.some((w) => w.fromIso === result.priorLostFromIso)) {
    entries = [...entries, unreadEntry(result.priorLostFromIso, entries.length)]
  }
  return { signalText, isBuilding: result.isBuilding, findings: entries.map(memoryApart), coverage: result.coverage, summary, standDownError }
}

/**
 * CUL-2605: the safety band with the carried cards placed in it. The carried are put in the band's
 * order first (`compareSafetyFindings`, the ranker's own rule; the prior row's order breaks a tie),
 * since a row written before a rank change can hold them softest-first. Each then goes in front of
 * the first fresh card it strictly outranks, and never in front of a carried card placed before it;
 * with nothing to outrank it goes last. A tie leaves the fresh card first. The fresh cards keep
 * their order: the merge only inserts.
 */
export function placeCarried(fresh: readonly CachedFinding[], carried: readonly CachedFinding[]): CachedFinding[] {
  const out: CachedFinding[] = [...fresh]
  const ordered = carried
    .map((c, i) => ({ c, i }))
    .sort((a, b) => compareSafetyFindings(a.c.finding as Finding, b.c.finding as Finding) || a.i - b.i)
    .map((x) => x.c)
  let floor = 0
  for (const c of ordered) {
    let at = out.length
    for (let i = floor; i < out.length; i++) {
      if (carried.includes(out[i])) continue
      if (compareSafetyFindings(c.finding as Finding, out[i].finding as Finding) < 0) {
        at = i
        break
      }
    }
    out.splice(at, 0, c)
    floor = at + 1
  }
  return out
}

// Every card's deterministic sentence: what the shell writes when the model is off, fails
// or is skipped (phraseFinding's fallback). For the harness, which never calls a model.
export function templateTexts(result: SignalPipelineResult): string[] {
  // A care state's sentence is template-only (EN-9 AC 8); every other card is its lane's template.
  return result.findings.map((r) => careStateText(r.finding) ?? templateForFinding(r.finding, result.petName))
}

// The summary's deterministic form: what phraseSummaryText returns whenever it does not
// use the model (every run today: SUMMARY_MODEL_PHRASING_ENABLED is false).
export function templateSummary(packet: SummaryFactPacket): CachedSummary {
  return {
    evidence: packet.evidence,
    hasSafety: packet.hasSafety,
    quiet: packet.quiet,
    text: summaryTemplate(packet),
    source: 'template',
  }
}

// The whole cache row with no model: the harness's view of what Home is handed.
export function templatePayload(result: SignalPipelineResult): SignalPayload {
  return assembleSignal(
    result,
    templateTexts(result),
    result.incompleteDisclosure ?? (result.summaryPacket ? templateSummary(result.summaryPacket) : null),
  )
}
