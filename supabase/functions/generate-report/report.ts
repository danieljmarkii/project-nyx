// Vet Report (Build Step 9) — pure data / assembly layer.
//
// This is the report's analog of generate-signal/detection.ts: a PURE module
// (no I/O, no DB access, no LLM, no rendering) that takes already-fetched, plain-
// shaped rows plus a report window and returns the structured report SNAPSHOT.
// The I/O shell (generate-report/index.ts, PR 5) pulls the rows and calls this;
// render.ts (PR 2) turns the snapshot into HTML. Splitting the load-bearing
// assembly out here is what makes it offline `deno test`-able and keeps every
// honesty invariant in one auditable place — see docs/nyx-vet-report-requirements.md
// (hereafter "the spec"): §7 (architecture), §7.1 (the real-data data-layer
// requirements the Nyx dry-run surfaced), §5 (the honesty rules), §6 (scope).
//
// THE HONESTY INVARIANTS (spec §5) ARE BAKED IN HERE, DETERMINISTICALLY — there
// is NO generative phrasing on clinical content (the report's `validatePhrasing`
// analog is "assemble only already-true structured facts"). Enforced by construction:
//   §5.1  Denominators + window on every count — every symptom aggregate carries
//         windowDays + loggedDays; a bare count is never emitted alone.
//   §5.3  Absence ≠ wellness — the safety-leads slot is EMPTY when no flag is
//         present (never a fabricated "all clear"); an empty section is a designed
//         empty state, never a reassuring blank.
//   §5.5  Frequency over severity — trend is read from frequency; severity is
//         carried ONLY per-event in the appendix log, NEVER averaged (there is no
//         severity-average field anywhere in the snapshot, by design).
//   §5.9  Present-only for blood / foreign / mucus — these render only when
//         PRESENT in an incident; the snapshot exposes them as arrays of the
//         present incidents ONLY, so a "0 of N" is structurally unrepresentable
//         (the enum emits `unsure`, which a shared "0 of N" would fold into a
//         reassuring zero).
//   §5.10 Assessed denominators for AI reads — the vomit phenotype aggregates over
//         the `completed` set; completed / uncertain / failed / pending stay
//         distinct and are disclosed, never collapsed into the denominator.
//   §5.11 De-duplicate before counting — near-simultaneous duplicate logs of the
//         same event type collapse to one incident before ANY count (pseudo-
//         replication makes a frequency look worse and a "0 of N" look safer).
//
// THE CORRELATION / SAFETY line reuses generate-signal's engine over the report
// window (spec §7): ONE statistical METHOD (detection.ts) computes both surfaces, so
// they can never disagree on HOW a finding is derived. They can differ at the margin on
// WHAT is derived, and by design: the report additionally de-dups its input (§5.11) —
// the more-correct input — before calling the engine, whereas the rolling Signal feeds
// raw rows and leans on the engine's own 3-hour episode-collapse (which already subsumes
// same-minute symptom duplicates for the correlation/chronicity/worsening EPISODE counts,
// and meal exposures are protein-keyed sets, so the divergence is bounded and, where it
// exists, the report's de-duped version is the intended clinical truth). The report reads
// `Established`-tier correlations as findings, `Early` ones only as a qualifier on the null
// line (CUL-1978, PM 2026-10-18, unseating spec §8.5's "Early never reaches the report")
// and the safety-class findings (chronicity / intake-decline / worsening) for the
// safety-leads slot; it NEVER reads the rolling Signal cache (the windows differ).
// Window-consistency is load-bearing (Data Scientist sign-off, spec §7): see
// buildDetectionInput for the exact windowing contract (windowed events, now = window end).

import {
  detectSignals,
  detectCoverage,
  doseToMedicationWindow,
  DEFAULT_CONFIG,
  EN11_CONFIG,
  LANE_SYMPTOM_TYPES,
  chronicityFloorsFor,
  computeChronicityCompare,
  computeReflectionDensity,
  detectChronicity,
  detectWorsening,
  risingBelowCardFloor,
  foldedWorsening,
  chronicitySpanTier,
  weekComparisonMeasurable,
  type WorseningOnSign,
  type ChronicityTier,
  type DetectionConfig,
  CORRELATION_SYMPTOM_TYPES,
  type Species,
  type IntakeRating,
  type FoodFormat,
  type OccurredAtConfidence,
  type SymptomType,
  type SymptomEvent,
  type MealEvent,
  type FeedingArrangement,
  type MedicationWindow,
  type DetectionInput,
  type CorrelationFinding,
  type IntakeDeclineFinding,
  type SustainedRefusalFacts,
  type SymptomChronicityFinding,
  type SymptomWorseningFinding,
  type SymptomBurdenFinding,
  detectWeightLoss,
  type WeightLossFinding,
  type WeightLaneInput,
  type PostprandialTimingFinding,
  type TimeOfDayClusteringFinding,
  type EmptyStomachTimingFinding,
  type TimingStoryFinding,
  type StapleWashoutDiagnostic,
  floorAllRefused,
  INTAKE_TRIGGER_RANK,
  intakeCheckCoverage,
  detectIntakeDecline,
  withEn5Config,
} from '../generate-signal/detection.ts'
// The SHARED protein canonicalizer (lib/protein.ts via the generate-signal re-export —
// same path detection.ts uses, so esbuild inlines one copy). The appendix-B tally MUST
// key off the canonical protein, or one real protein fragments across case/qualifier
// variants and junk sentinels print as proteins ("chicken ×238, null ×24, Chicken ×11,
// Chicken By-Product Meal ×15" on the first real artifact — B-052's exact bug class).
import {
  canonicalizeProtein,
  readProteinSet,
  mayClaimCompleteProteinSet,
} from '../generate-signal/protein.ts'
// The SAME off-trial predicate the client's contaminant flag runs (B-351 slice 4).
// Re-deriving "which proteins here aren't the trial protein?" locally is the exact
// failure B-417 §5.3 documents — three contradictory off-diet predicates, one of
// them already shipped in this file. One implementation, imported.
import { proteinSourceBase } from '../../../lib/proteinRelation.ts'
import {
  offTrialProteins,
  offTrialProteinsInTrialFood,
  trialTargetProtein,
  trialFoodProteinMismatches,
  type TrialProteinSource,
} from '../../../lib/trialProtein.ts'
// B-568 — the SAME format-label map the app renders from (lib/foodFormat.ts is
// dependency-free precisely so both runtimes share one copy; a second map here is the
// B-103 drift class, where a new enum value reaches one surface and not the other).
import { foodFormatWord } from '../../../lib/foodFormat.ts'
import { isFreeFedIntakeMeal, parseFreeFedIntakeSpans, type FreeFedIntakeSpan } from '../../../lib/freeFedIntake.ts'
import { isKnownIntakeRating, isRefusedOrPickedRating } from '../../../lib/intakeEvidence.ts'
import { collapseToEpisodeOnsets } from '../../../lib/symptomEpisodes.ts'
import { dateTimeFormat } from '../../../lib/utils.ts'
// CUL-226 — the SHARED vomit-contents presence leaves: the SAME food/hair/bile atoms L3's
// photoComposition reads (same dependency-free, both-runtimes rationale as foodFormat above), so
// the report's contents descriptor and the Signal card can't drift on a future token edit. Only the
// LEAVES are shared — classifyVomitContents keeps its own mutually-exclusive priority aggregation.
import { hasBile, hasFood, hasHair } from '../../../lib/vomitContents.ts'
// B-140 PR 5 — the ONE shared medication-course derivation, read (never re-derived) by
// the report's lifetime "Medication history" table (§4.4). `lib/medicationHistory.ts` is
// React-Native-free by construction precisely so `generate-report` imports it directly,
// the way this file already imports `lib/dietTrial.ts` — so the report's course counts and
// end registers can never contradict the profile / med-detail / rundown surfaces (H4/H1,
// the diet-trial §5.3 one-predicate lesson applied to medications). It pulls in only
// `lib/medications.ts` + `lib/utils.ts`, both already in this bundle.
import {
  deriveMedicationCourses,
  type MedicationCourse,
  type MedicationHistoryRegimen,
  type CourseSource,
} from '../../../lib/medicationHistory.ts'
// CUL-976 — `attributeDoses` is the ONE dose→regimen attribution pass, and page 1 now reads it
// instead of the private `medicationId === regimen.id` filter it used to run. That filter WAS the
// bug this module's own header warns about ("a medication_id join counted ZERO"): a dose logged
// before the owner created the regimen row carries `medication_id = NULL` forever, so page 1
// could not see it while the §4.4 lifetime table — which goes through this same primitive — could.
// One drug, two populations, two irreconcilable adherence figures on one document (C-4).
import { attributeDoses, type AttributableDose, type DoseAttribution } from '../../../lib/medications.ts'
// The diet-trial answer (B-417 PR 7). `trial.ts` is the seam onto `lib/dietTrial.ts`
// — the one shared predicate — and imports NOTHING from this file, so the two are a
// tree rather than a cycle.
import {
  buildTrialBlock,
  halfPartition,
  openedAfter,
  selectReportTrial,
  trialEndValue,
  trialLastDayNum,
  type TrialBlock,
} from './trial.ts'
// B-494's flag carries the refusal fact verbatim rather than flattening it, so the
// band and the trial block on the same page cannot state different numbers.
import { carriesTrialDiet, COVERAGE_FLOOR, REFUSAL_MIN_RATED, REFUSAL_MIN_SPAN_MS, VEHICLE_HOW_GIVEN, type TrialDietRefusal, type TrialSpecies } from '../../../lib/dietTrial.ts'
import { collapseWeighIns, weighInsRead, weightStory, type WeightPoint, type WeightReading } from '../../../lib/weightStory.ts'
import { isEngineKeyOn, type EngineFlags } from '../_shared/engineFlags.ts'
// Visit summary PR-15: the S4 split's predicate, shared with generate-signal (pure).
import { doseCreditOf, mayConfound } from '../_shared/visitOriginCourses.ts'
export type {
  TrialBlock,
  TrialExposure,
  TrialLoggingDensity,
  TrialMedicationOverlap,
  TrialPermittedFood,
} from './trial.ts'
// CUL-1979 — lives in trial.ts (which this file imports) so both can stamp a food's source.
export { proteinSourceOf, type ProteinSource } from './trial.ts'
import { proteinSourceOf, type ProteinSource } from './trial.ts'
// CUL-2770 (Vet contacts PR-08) — the contacts list and a course's source. Pure, like `trial.ts`.
import {
  courseSourceOf,
  vetContactRowsOf,
  type ContactSource,
  type ReportVetContactInput,
  type VetContactsBlock,
} from './vetContacts.ts'
export type { ContactSource, ReportVetContactInput, VetContactRow, VetContactsBlock } from './vetContacts.ts'
// CUL-875 (Noticed N-6) — the daily look's block. Pure assembly, like `trial.ts`.
// The types are re-exported below so the I/O shell has one import surface for the
// report's inputs, exactly as it does for every other row shape.
import {
  buildNoticed,
  type NoticedBlock,
  type ReportAudience,
  type ReportLookInput,
} from './noticed.ts'
export type {
  NoticedBlock,
  NoticedDay,
  NoticedEntry,
  NoticedIntake,
  NoticedStrip,
  NoticedStripDay,
  NoticedWordCount,
  ReportAudience,
  ReportLookInput,
} from './noticed.ts'
export { NOTICED_BARS_MIN_ANSWERED_DAYS, NOTICED_STRIP_DAYS, lookNotesIncluded } from './noticed.ts'

// ── Constants ────────────────────────────────────────────────────────────────

const MS_PER_DAY = 86_400_000
const WEEK_DAYS = 7

/**
 * §6 default scope cascade, rung 3: the 90-day fallback (bumped from discovery's
 * 30d by the synthetic GP — "a snapshot, not the full year"). Ship 90; the exact
 * number is a real-vet-confirmable input (spec §14 S3). Inclusive calendar days.
 */
export const FALLBACK_DAYS = 90

/**
 * §6 rung-2 floor (B-423, B-417 §7). The shortest window a diet-trial-anchored
 * report may cover, extending BACKWARDS from today.
 *
 * A trial started today would otherwise anchor a one-day report at the moment the
 * owner is most likely to send one — the clinic car park. 28 days is the ACVIM
 * ≥2-weeks-exclusive-feeding bar doubled, so a floored window always carries at
 * least a fortnight of pre-trial baseline for the vet to read the trial against.
 * It never widens what counts AS the trial: §5.1's overlap range still opens at
 * `max(scope start, trial start)`.
 */
export const MIN_TRIAL_SCOPE_DAYS = 28

/**
 * How long after a trial ENDS it still anchors the window (§7 AC: "a report
 * generated the day after completion still renders the trial section").
 *
 * NINETY DAYS — R5 (PM, 2026-07-27; B-538). The first cut was 14, argued as
 * "the report that matters is the one sent in the days after the milestone" —
 * and the recheck-slip case showed that sizes the grace off the wrong clock.
 * Vet appointments book three-plus weeks out, so at day 15 the most valuable
 * report the feature produces — the full trial report, for the recheck the
 * trial was run FOR — silently degraded to symptom monitoring before the owner
 * could be in the room to hand it over. 90 matches `FALLBACK_DAYS`: any recheck
 * within three months still produces the full trial report.
 *
 * DELIBERATELY NOT the card's number. `ENDED_TRIAL_GRACE_DAYS`
 * (`lib/dietTrialFacts.ts`) is 30 — report availability is the clinical need,
 * the card is a UI presence, and the report screen stays reachable after the
 * card retires. `selectReportTrial`'s default must still match THIS constant,
 * or the window anchors on a trial the block refuses to render.
 */
export const TRIAL_ANCHOR_GRACE_DAYS = 90

/**
 * §5.11 de-dup window. Two events of the SAME type whose derived occurred_at points
 * fall within this delta collapse to ONE incident — a duplicate-log guard (an
 * offline-sync retry, a double-tap), NOT clinical episode-collapsing (that lives in
 * the detection engine's `symptomEpisodeGapHours` and stays there). The spec names
 * "same minute"; 60s is that, robust to a minute-boundary straddle (10:00:59 vs
 * 10:01:01 are 2s apart but different minute buckets). Meals additionally require the
 * SAME food_item_id to collapse (two different foods a few seconds apart are two real
 * feedings). Tunable; the reference dry-run (Nyx: same-minute vomit re-logs on May 15
 * / May 30 / Jun 21) is what it must catch.
 */
export const DEDUP_WINDOW_MS = 60_000

/**
 * B-213 — cap on the recent-meals intake appendix (most-recent-first). The intake flag's
 * evidence is always recent (a decline is measured over days), so the most-recent N rows
 * carry it; older rated meals beyond the cap are COUNTED and disclosed (intakeLogHiddenOlder),
 * never silently dropped (the "no silent caps" house rule). 40 rows ≈ 20 days of twice-daily
 * feeding — ample to show the baseline-then-decline the flag rests on.
 */
export const INTAKE_LOG_CAP = 40

/** ms per hour — the "hours since last full meal" unit (B-213). */
const MS_PER_HOUR = 3_600_000

/**
 * B-532 — the shortest window that gets a first-vs-last-half delta at all.
 *
 * 8 is not a new judgement: it is exactly where the old bucket-derived delta started
 * rendering (`weeklyBuckets.length >= 2` ⟺ `windowDays >= 8`), preserved so this change
 * fixes the arithmetic without silently adding or removing a delta from any report. Below
 * it the two halves are three days each, which is noise, and the chart plus the per-day
 * counts already carry everything a reader can honestly take from a week.
 */
const TREND_HALF_MIN_WINDOW_DAYS = 8

/**
 * The symptom types the report's frequency section covers. Superset of the engine's
 * CORRELATION_SYMPTOM_TYPES (which drives the reused correlation line) by `lethargy`
 * — a real symptom an owner logs and a vet wants counted, but one the correlation
 * engine deliberately does not correlate. Detection reuse is scoped to
 * CORRELATION_SYMPTOM_TYPES only; the frequency aggregation covers all of these.
 *
 * `cough` + `sneeze` join in W1-PR-3b session 2 (CUL-676), and the two arrive for
 * DIFFERENT reasons — which is the point of this list being separate from the engine's:
 *
 *   • `cough` MUST be here, because it joined the engine's fetch union in the same PR
 *     (§10.5 / HR-3 — "a lane-membership change is report work"). `buildDetectionInput`
 *     filters this report's detection input on CORRELATION_SYMPTOM_TYPES, so the report
 *     now runs ⑦ over cough and can render an "ongoing 52 days" chronicity flag. Had this
 *     list not moved with it, the report would print a safety flag about a sign its own
 *     §3.5 frequency table never counts — a zone that advertises itself and then cannot
 *     show its evidence. That is squarely the B-494 class, and it is why "add the leaf
 *     here OR exclude it from detection, never neither" is a rule rather than a
 *     preference.
 *   • `sneeze` is here on §10.2's plain reason instead — a real symptom an owner logs and
 *     a vet wants counted — exactly the ground `lethargy` stands on. It is NOT in the
 *     engine's fetch union (data-only at W1, §9), and nothing here changes that: this
 *     list feeds counting, not detection.
 */
/**
 * The daily look's own event type (migration 064).
 *
 * Named once so the one place that excludes it from this report's counts cannot drift
 * from a string literal. It is deliberately NOT in `REPORT_SYMPTOM_TYPES` below (the
 * membership walk carries that decision) and not in the engine's correlation set, so this
 * constant is the third and last exclusion: the type-agnostic denominators.
 */
const LOOK_EVENT_TYPE = 'check_in'

export const REPORT_SYMPTOM_TYPES = [
  'vomit',
  'diarrhea',
  'itch',
  'scratch',
  'skin_reaction',
  'cough',
  'sneeze',
  'lethargy',
] as const
export type ReportSymptomType = (typeof REPORT_SYMPTOM_TYPES)[number]

/** Stool event types feeding the stool-characteristics strip (§3.7). */
const STOOL_NORMAL_TYPE = 'stool_normal'
const DIARRHEA_TYPE = 'diarrhea'

const CORRELATION_TYPE_SET = new Set<string>(CORRELATION_SYMPTOM_TYPES)
const REPORT_SYMPTOM_SET = new Set<string>(REPORT_SYMPTOM_TYPES)

/**
 * Event types where "same type, same minute" genuinely means a DUPLICATE LOG (§5.11) —
 * the observation events: an owner logs the SAME vomit/diarrhea/stool bout twice and the
 * two rows are indistinguishable, so they collapse. This is DELIBERATELY narrow: a
 * `medication` event or a `weight_check` carries a distinguishing identity (which drug,
 * which reading) that is NOT on the event row (it lives on the joined child), so collapsing
 * two of them by type-and-minute would DESTROY real data — two different drugs given
 * together (the B-156 combo) or two genuine weigh-ins are NOT duplicates. Meals are handled
 * separately (keyed by food_item_id). Every other type passes through un-clustered.
 */
const DEDUP_OBSERVATION_TYPES = new Set<string>([...REPORT_SYMPTOM_TYPES, STOOL_NORMAL_TYPE])

// ── Input row types (plain, DB-projected; the PR-5 I/O shell maps supabase → these) ──

/** Pet signalment. `neuterStatus` is NOT stored today (spec §7.1 gap) → undefined/null ⇒ "not recorded". */
export interface ReportPetInput {
  id: string
  name: string
  species: Species
  breed: string | null
  sex: 'male' | 'female' | 'unknown'
  dateOfBirth: string | null // DATE 'YYYY-MM-DD'
  /** 'approximate' ⇒ DOB is a computed anchor from an entered age, not a witnessed birthday (B-251). Absent ⇒ 'exact'. */
  dateOfBirthPrecision?: 'exact' | 'approximate'
  neuterStatus?: 'neutered' | 'intact' | null
  /** pets.weight_kg onboarding snapshot. NOT a weigh-in — never rendered as the weight trend (spec §7.1). */
  weightKg: number | null
}

/**
 * CUL-979 — the caller's OTHER live pets, as counts by species.
 *
 * The vet report's first read outside the subject pet's own row, and this shape is what
 * keeps it a structural fact rather than a disclosure: it has no field a name, an id, a
 * weight or an event could travel in. "Lives with 1 other cat" is the central compliance
 * question of an elimination trial (can she get at the other animal's food?), and the
 * account already holds the answer; what it does NOT hold is whether any of that food was
 * eaten, which is why the render only ever states availability.
 *
 * `complete` is the pull's own verdict: a short read makes the count a floor, and the
 * render says "at least". Absent on the input ⇒ UNKNOWN ⇒ nothing renders — never "one
 * pet", which would be a claim the caller did not make.
 */
export interface Household {
  others: { species: Species; count: number }[]
  complete: boolean
}

/** Subject's own species first (the "other cat" is the one a vet asks about first), then
 *  cat, dog, other — a stable order for one sentence. The mapper merges by species, so no
 *  two entries share a rank. */
function householdRank(species: Species, subject: Species): number {
  if (species === subject) return 0
  return species === 'cat' ? 1 : species === 'dog' ? 2 : 3
}

/**
 * The three stored facts every protein-set decision needs (B-351 slice 5, D10).
 *
 * Carried RAW through the input layer and derived here in the pure module, so the
 * completeness gate is exercised by `deno test` rather than only in production.
 * OPTIONAL on purpose: every one of these interfaces is a public input shape with
 * existing callers (and a large fixture corpus), and a food whose columns are
 * absent must degrade to "nothing captured" — which is exactly what the gate
 * already does with a null. A missing field is never read as "assume it was fine".
 */
export interface ReportFoodProteinInput {
  /** `food_items.proteins` — prominence-ordered canonical keys (migration 039). */
  proteins?: string[] | null
  /** `food_items.ingredients_notes` — the verbatim panel, if it was ever captured. */
  ingredientsNotes?: string | null
  /** `food_items.ai_extraction_confidence` — untyped jsonb; the gate is tolerant. */
  extractionConfidence?: unknown
}

/** Meal detail (events⋈meals⋈food_items). Present only on a type==='meal' event. */
export interface ReportMealDetail extends ReportFoodProteinInput {
  foodItemId: string | null
  intakeRating: IntakeRating | null
  quantity: string | null
  foodType: 'meal' | 'treat' | 'other' | null
  format: FoodFormat | null
  primaryProtein: string | null
  brand: string | null
  productName: string | null
  /** Present only for a mixed bowl. Then the fields above describe the BOWL: no single
   *  food id, brand, primary or format (T2), and no reader may read them as one food. */
  bowl?: ReportMealBowl | null
}

/** One food in a mixed bowl (Mixed meals, CUL-2052): the component's OWN food row. */
export interface ReportMealComponent extends ReportFoodProteinInput {
  foodItemId: string | null
  /** `meal_components.food_label`: the name at logging time; survives a purged food. */
  snapshotLabel: string
  /** The component's food identity (id, else folded snapshot name). */
  foodKey: string
  foodType: 'meal' | 'treat' | 'other' | null
  format: FoodFormat | null
  primaryProtein: string | null
  brand: string | null
  productName: string | null
  /** The owner's estimate, as entered and normalised (null when unknown: never 50/50, T8). */
  share: number | null
  normalizedShare: number | null
  shareSource: string
  amountValue: number | null
  amountUnit: string | null
}

/** A mixed bowl, as `_shared/mealBowl.ts` read it. `incomplete` is never one food. */
export interface ReportMealBowl {
  status: 'mix' | 'incomplete'
  components: ReportMealComponent[]
  compositionKey: string
  compositionKeyWithRatio: string
  /** When the current set was written; an edit more than 24h after the meal is disclosed. */
  writtenAtMs: number | null
  /** No component is live: these are the foods as last recorded (CUL-2096), always
   *  `incomplete`. Absent reads as false. */
  lastRecorded?: boolean
}

/** One event row from reference query [4] (caller pre-filters deleted_at IS NULL). */
export interface ReportEventInput {
  id: string
  type: string // event_type
  occurredAt: string // ISO — the derived point (events.occurred_at)
  occurredAtConfidence: OccurredAtConfidence | null
  occurredAtEarliest: string | null // window lower edge (confidence='window')
  occurredAtLatest: string | null // window upper edge
  severity: number | null // owner-reported 1–5; NULL = unrated (never invented, never averaged)
  notes: string | null
  loggedAt: string // events.created_at — the "logged" column of appendix A (occurred-vs-logged)
  meal: ReportMealDetail | null
}

/** event_ai_analysis row (migration 013), keyed by eventId — the vomit phenotype source. */
export interface ReportAiAnalysisInput {
  eventId: string
  status: string // 'pending' | 'completed' | 'failed' | 'uncertain'
  colour: string | null // vomit_colour
  contents: string[] | null // vomit_content[]
  consistency: string | null // vomit_consistency
  bloodPresent: string | null // vomit_blood: 'none_visible'|'fresh_red'|'coffee_ground'|'unsure'
  bilePresent: string | null // vomit_tristate
  foreignMaterialPresent: string | null // vomit_tristate
  foreignMaterialNote: string | null
  // Stool AI-read fields (migration 034 / analyze-stool). Present only on stool rows; null on
  // vomit rows. The event_ai_analysis table is incident-agnostic, so these ride the same input.
  stoolConsistency: string | null // stool_consistency: Bristol 'type_1_hard_lumps'…'type_7_watery'|'unsure'
  stoolColour: string | null // stool_colour: 'brown'…'black_tarry'|'grey_pale'|'red_streaked'|'unsure'
  stoolBloodPresent: string | null // stool_tristate: 'yes'|'no'|'unsure'
  stoolBloodType: string | null // 'fresh_red' (haematochezia) | 'dark_tarry' (melena) | null
  stoolMucusPresent: string | null // stool_tristate: 'yes'|'no'|'unsure'
  editedAt: string | null // owner-edited ⇒ "owner-reviewed"; else raw AI ("owner-reviewable")
}

/** weight_checks row (migration 024) joined to its parent event's occurred_at. */
export interface ReportWeightCheckInput {
  eventId: string
  weightKg: number
  occurredAt: string // ISO, from the parent event
  /** When the entry was made: at one instant, the entry made last is the later reading (CUL-3378).
   *  Optional so older fixtures compile; every pulled row carries it. */
  createdAt?: string
  /** weight_checks.source / source_basis (CUL-2026): what the weight lane reads to decide which
   *  readings count. Optional so older fixtures compile; a reading without one never reaches it. */
  source?: WeightLaneInput['readings'][number]['source']
  sourceBasis?: WeightLaneInput['readings'][number]['sourceBasis']
}

/** medication_administrations row (migration 020/023) joined to its parent event. */
export interface ReportDoseInput {
  eventId: string
  occurredAt: string // parent event occurred_at
  medicationId: string | null // the regimen (medications.id); NULL = ad-hoc dose
  medicationItemId: string | null
  adherence: string | null // dose_adherence: 'given'|'partial'|'missed'|'refused'|null(unconfirmed)
  doseAmount: string | null
  pairedEventId: string | null // B-156 combo: the meal/treat this dose rode inside
  /** CUL-2509 — `medication_administrations.how_given` (migration 022): 'direct' | 'in_food' |
   *  'in_treat' | 'in_pill_pocket' | 'other', or null (unanswered). Optional for older fixtures. */
  howGiven?: string | null
}

/**
 * medication_items row (global catalog, migration 019) — the drug IDENTITY behind a dose. A dose
 * carries only `medicationItemId`; a REGIMEN carries the human-readable `drugName`. So an ad-hoc dose
 * logged with NO regimen (`medicationId` null) has no name until we resolve it through this lookup —
 * the gap that made a real owner's daily OTC antihistamine invisible on the report (it had doses but
 * no regimen). index.ts fetches these for the item ids referenced by doses; report.ts names the
 * unlinked-dose groups from them.
 */
export interface ReportMedicationItemInput {
  id: string
  genericName: string | null
  brandName: string | null
  strength: string | null
  route: string | null
  isPrescription: boolean | null
  /**
   * `medication_items.form`. §5.3 rung 4 (C3): 'chewable' is the ruled trigger for
   * an oral-route trial exposure — chewables are flavoured with something, and eight
   * guideline sources call them trial-invalidating. Optional so every pre-existing
   * fixture compiles; absent ⇒ rung 4 fires only on a B-156 food vehicle.
   */
  form?: string | null
}

/** medications regimen row (migration 020). `isPrescription`/`strength` come from the joined item. */
export interface ReportMedicationInput {
  id: string
  medicationItemId: string | null
  drugName: string
  doseAmount: string | null
  route: string | null
  dosesPerDay: number | null // NULL = PRN/as-needed
  scheduleNotes: string | null
  indication: string | null
  prescribedBy: string | null
  startedAt: string // DATE 'YYYY-MM-DD'
  targetDurationDays: number | null
  /**
   * B-618 (migration 049) — a DOSE-denominated fixed course ("#28, until gone"). The
   * CHECK constraint makes this mutually exclusive with `targetDurationDays`, so a regimen
   * is days- XOR dose-denominated. Read by the §4.4 lifetime table to say "28 doses
   * planned" vs "14 days". Optional so every pre-B-140-PR-5 fixture keeps compiling; absent
   * ⇒ treated as null (ongoing / days-denominated), exactly as an unset column would be.
   */
  targetDurationDoses?: number | null
  status: string // 'active'|'completed'|'stopped'
  endedAt: string | null // DATE
  isPrescription?: boolean | null // false ⇒ treated as a supplement (concurrent intervention)
  strength?: string | null
  /**
   * Visit summary PR-15 (CUL-3036, migration 130): 'summary_made', 'summary_added' or null. Read
   * ONLY by the confounder windows under `engines_v3_visit_origin` (the S4 split,
   * `_shared/visitOriginCourses.ts`). Optional: every fixture before it is a course with none.
   */
  visitOrigin?: string | null
  /** CUL-2770 — `medications.vet_visit_id`: the visit or contact the course was started from.
   *  Provenance only (guards/visitReaders.test.ts): it names a source line and moves no date. */
  vetVisitId?: string | null
}

/**
 * One `diet_trial_foods` row (migration 040 §3.2) + the food's protein evidence —
 * the ALLOWED SET, which is rung 1 of §5.3 and the only permit path there is.
 *
 * Without it the report has no representation of "the vet said this one treat is
 * fine", so `classifyFeeding` cannot run and the off-diet computation falls back
 * to the treat-or-human-food heuristic. Optional on `ReportDietTrialInput` for the
 * same reason every protein field is: an absent set degrades to "no allowed set
 * captured" (the heuristic), never to "nothing was allowed" (every meal off-diet).
 */
export interface ReportDietTrialFoodInput extends ReportFoodProteinInput {
  foodItemId: string
  /** `diet_trial_foods.food_label`, captured at write time — it outlives the food. */
  foodLabel: string
  role: string // diet_trial_food_role: 'primary_diet'|'permitted_treat'|'permitted_other'|'supplement'
  allowedFrom: string // DATE — membership is DATED (§3.2)
  allowedUntil: string | null
  primaryProtein: string | null
  /** The food's own brand/product, for the §5.4 case-folded identity key. Null when
   *  the food row was archived out from under the trial (`ON DELETE CASCADE` keeps
   *  the row, the join can still be thin) — membership then falls back to the id. */
  brand: string | null
  productName: string | null
}

/** diet_trials row (schema migration 001 + migration 040) + optional joined food label/protein. */
export interface ReportDietTrialInput extends ReportFoodProteinInput {
  id: string
  foodItemId: string | null
  startedAt: string // DATE
  targetDurationDays: number
  status: string // 'active'|'completed'|'abandoned'
  completedAt: string | null
  /**
   * `diet_trials.ended_at` (migration 040) — written on BOTH `completed` and
   * `abandoned` (§3.1). B-455: this reader never selected it, so an abandoned trial
   * reached `buildConcurrentChanges` with a NULL end and rendered to the vet as
   * "the trial diet (X) — ongoing since <start>". A cat pulled off the diet at day
   * 19 read as an intervention still under way.
   */
  endedAt?: string | null
  vetName: string | null
  foodLabel?: string | null
  primaryProtein?: string | null
  /**
   * `diet_trials.target_protein` (migration 053, B-704) — the owner's STORED trial
   * protein, or null (never set / cleared / "no single protein (hydrolyzed)"). A
   * canonical key (TG-4). Read STORED-FIRST through `trialTargetProtein`; null falls to
   * the derivation arm, byte-identical to the pre-PR-5 report. NEVER a permit (TG-1).
   */
  targetProtein?: string | null
  /** `diet_trials.target_protein_set_at` (migration 053) — when the protein was set or
   *  last changed, or null when `targetProtein` is null. Dates the provenance
   *  disclosure ("protein confirmed day N" when it falls after day 1, §7.4); it never
   *  versions the value (TP-3: one value, whole-trial, disclosed not versioned). */
  targetProteinSetAt?: string | null
  /**
   * CUL-1041 / migration 068 — §5.1's WINDOW PROVENANCE, three fields read as one.
   *
   * `targetDurationSetAt` is THE predicate: "did this window move?" is
   * `targetDurationSetAt != null`, never a comparison of `targetDurationDaysInitial`
   * against `targetDurationDays` (two equal numbers are also what a corrected typo
   * looks like, and a trial created between 068 and the PR 2 write path lands with a
   * NULL initial and a real move). On null, the other two are not read at all.
   *
   * `targetDurationDaysInitial` is the window the trial was DESIGNED against — the
   * value immediately before the first RECORDED change. NULL means "not recorded" and
   * is never rendered as a number.
   *
   * `targetDurationVetDirected` is TRUE only when the owner checked the box. NULL and
   * FALSE are indistinguishable downstream and both mean SILENCE — an unchecked box is
   * never rendered as "the owner did this on their own" (§5.1's two-sided rule).
   */
  targetDurationDaysInitial?: number | null
  targetDurationSetAt?: string | null
  targetDurationVetDirected?: boolean | null
  /** What the trial is FOR (migration 040). Renders verbatim to a clinician and
   *  decides whether an antibiotic course is worth naming (§7). */
  indication?: 'skin' | 'gi' | 'other' | null
  /** Owner-reported at completion (D6). Rendered AS the owner's, never as a finding. */
  outcome?: 'improved' | 'no_change' | 'worse' | 'unsure' | null
  outcomeNotes?: string | null
  /** PR 3's structured token: 'completed'|'vet_advised'|'refused'|'other'. `refused`
   *  is load-bearing — §4.3 routes it to the intake-decline health lane and forbids
   *  rendering it as a compliance outcome. */
  stoppedReason?: string | null
  /** The allowed set (§3.2). Absent ⇒ no §5.3 classification; see the interface note. */
  allowedFoods?: ReportDietTrialFoodInput[]
}

/** vet_visits row (schema migration 001) — feeds the scope cascade rung 1. EXAMS ONLY
 *  (CUL-2765, R8): `mapVetVisitRows` drops every call, text and email, so nothing here can
 *  anchor the window on a contact. A future printed list of contacts is a separate input. */
export interface ReportVetVisitInput {
  visitedAt: string // DATE
  clinicName: string | null
  vetName: string | null
  reason: string | null
}

/** feeding_arrangements row (migration 018) + joined food label/protein — B-040. */
export interface ReportFeedingArrangementInput extends ReportFoodProteinInput {
  id: string
  foodItemId: string
  method: string // 'free_choice'|'meal_fed'
  /** CUL-1086 — ISO instant the row was written (the toggle-on); opens the intake span. */
  createdAt?: string | null
  /** CUL-1396 / migration 076 — ISO instant of the toggle-off; closes it. */
  endedAt?: string | null
  activeFrom: string | null // DATE
  activeUntil: string | null // DATE; NULL = still active (bowl still down)
  isShared: boolean
  primaryProtein: string | null
  foodLabel: string | null
}

/** conditions row (schema migration 001) — WSAVA appendix context. */
export interface ReportConditionInput {
  conditionName: string
  status: string // 'active'|'monitoring'|'resolved'
  diagnosedAt: string | null // DATE
}

/**
 * event_attachments row (migration 003), keyed by eventId — the Appendix E incident-photo
 * source (PR 7). The pure layer only needs the storage PATH + ordering; the actual image
 * bytes are fetched, EXIF-stripped, downscaled and base64-embedded by the index.ts I/O shell
 * (never here — report.ts stays pure). mimeType is the stored declared type (advisory only;
 * index.ts re-sniffs the transform output).
 */
export interface ReportAttachmentInput {
  /** PR-23b (CUL-2454, R3): `event_attachments.id` from the RLS-scoped pull. The ONLY key a photo
   *  the owner left out is matched on; never a request value, never rendered. */
  id: string
  eventId: string
  storagePath: string
  mimeType: string | null
  sortOrder: number
}

/**
 * CUL-1658 (FAB PR-29c) — a `capture_changes` row (migration 091): the day this pet's capture
 * surface first offered a change. The report reads one key today, `fab_stool_split`, the day the
 * fan's stool pill split into Normal and Loose and a normal stool became one tap to log.
 * `firstSeenAt` is the phone's clock, `createdAt` the server's; see `normalShortcutDisclosure`.
 */
export interface ReportCaptureChangeInput {
  changeKey: string
  firstSeenAt: string
  createdAt: string
}

/**
 * The full pure-assembly input. The caller pulls a GENEROUS lookback (≥ the
 * report window; the live Signal pulls 180d) so the detection reuse has enough
 * history for its natural sub-windows; report.ts scopes everything to the resolved
 * window itself. `requestedWindow` present ⇒ owner override (custom scope + the
 * cherry-pick guard, §6); absent ⇒ the default cascade.
 */
export interface ReportInput {
  now: string // ISO — injected reference "now" (determinism; no Date.now() in this module)
  timezone: string | null // owner IANA tz (user_profiles.timezone) — day-boundary + local-week math
  pet: ReportPetInput
  ownerName: string | null // profile/auth display name — PIMS filing (spec §7.1); NULL ⇒ "not recorded"
  /**
   * CUL-979 — the caller's other live pets, counted by species (never named). Optional so
   * every pre-existing fixture keeps compiling; ABSENT ⇒ unknown ⇒ the signalment says
   * nothing about the household and the trial block carries no housemate caveat. That is
   * the direction that cannot mislead: silence here is the pre-R-5 report, not a claim of
   * a single-pet home.
   */
  household?: Household
  requestedWindow?: { startDate: string; endDate: string } | null // owner override (DATE strings)
  events: ReportEventInput[]
  aiAnalyses: ReportAiAnalysisInput[]
  weightChecks: ReportWeightCheckInput[]
  /**
   * CUL-2026 — every live weigh-in, UNTRIMMED by the lookback, for the engine's weight lane (its
   * own window is a year, wider than any report's lookback). Read under `engines_v3_en8` only, the
   * key Home's weight card sits behind, so the report and Home flag the same loss. Passed even on
   * an incomplete pull (the incomplete-read note says so). Absent (an older caller) ⇒ no lane.
   */
  weightHistory?: ReportWeightCheckInput[]
  doses: ReportDoseInput[]
  /**
   * B-140 PR 5 — the pet's ENTIRE live dose history, UNTRIMMED by the lookback, for the
   * window-ignoring lifetime "Medication history" table (§4.4). The DB already pulls every
   * `medication_administrations` row (index.ts sets no `.gte` — a dose's instant lives on
   * its parent event, so the lookback is an in-memory trim of `doses` for the windowed
   * sections); this field carries the un-trimmed set so a course that ended before the
   * ~180-day window still appears (the vet's "has she ever been on steroids?" question).
   * Absent ⇒ the table derives over `doses` (older fixtures / callers) — correct but
   * lookback-bounded, never wrong, just narrower.
   */
  lifetimeDoses?: ReportDoseInput[]
  medications: ReportMedicationInput[]
  /**
   * Names/metadata for the medication_items referenced by `doses` — so an ad-hoc dose with no
   * regimen can still be reported by drug name (§3.8, the orphan-dose gap). Optional so every
   * pre-existing fixture keeps compiling; absent ⇒ unlinked doses render as "Unspecified medication".
   */
  medicationItems?: ReportMedicationItemInput[]
  dietTrials: ReportDietTrialInput[]
  vetVisits: ReportVetVisitInput[]
  /**
   * CUL-2770 (Vet contacts PR-08) — every live `vet_visits` row of ANY channel, for the "Vet
   * contacts in this period" list and a course's source line. NEVER a window input: `vetVisits`
   * above (exams only) is the scope cascade's rung 1 and nothing here reaches it. ABSENT or null ⇒
   * `vet_contacts_enabled` is off for the owner (or this is an older fixture) ⇒ no section and no
   * source line, the report every owner got before PR-08 (spec AC 1).
   */
  vetContacts?: ReportVetContactInput[] | null
  feedingArrangements: ReportFeedingArrangementInput[]
  conditions: ReportConditionInput[]
  /**
   * PR 7 — event_attachments for the pet (photo incident source). Optional so every
   * pre-PR-7 test fixture + the resolveScope() pre-pull in index.ts keep compiling;
   * absent ⇒ no incident photos (an empty Appendix E, which simply does not render).
   */
  attachments?: ReportAttachmentInput[]
  /**
   * CUL-1658 — this pet's `capture_changes` rows, or `'unreadable'` when the read FAILED.
   * Optional so every earlier fixture and the `resolveScope` pre-pull keep compiling; ABSENT ⇒
   * no row ⇒ no disclosure, which is the report for a pet whose fan never changed. A failed read
   * is never absent: the stool strip then says the change could not be checked, in place of the
   * dated line (adversarial F5: the page-wide partial-record banner calls every count a minimum,
   * which is false when only this date is missing).
   */
  captureChanges?: ReportCaptureChangeInput[] | 'unreadable'
  /**
   * B-613 — the instant `events` was pulled from (`index.ts`'s `computeLookbackIso`).
   *
   * Assembly needs it for exactly one question: is the trial-crop symptom count a total
   * or a floor? The pull floor is the only reason that count can be short, and this module
   * otherwise has no way to tell "no symptoms were logged in the cropped days" apart from
   * "the cropped days were never fetched" — the CUL-575 class, in a clinical count.
   *
   * Optional so every pre-B-613 fixture keeps compiling; ABSENT ⇒ the extent is unknown ⇒
   * the count is treated as a floor. That is the direction that cannot mislead: an "at
   * least N" over a complete count understates a disclosure, while a total over an
   * incomplete one is a false negative on the axis the guard exists for.
   */
  eventsSinceIso?: string | null
  /**
   * CUL-875 — every LIVE look row the pull returned (soft-deleted parents already
   * dropped by the I/O shell). NOT window-scoped: the page-1 line's "answered on N days
   * before it" clause reads back past the window on purpose.
   *
   * Optional so every pre-N-6 fixture and the `resolveScope` pre-pull keep compiling;
   * absent ⇒ no Noticed block, which is simply a report for an account that never
   * answered.
   */
  lookRows?: ReportLookInput[]
  /**
   * Did `lookRows` come back as the pet's WHOLE live look record?
   *
   * The B-613 discipline applied to the one sentence on the Noticed block that reads
   * outside the window: when the pull may have been truncated, the pre-first-day
   * coverage count becomes a floor and names no start date, rather than printing a
   * query's edge as though it were the record's own beginning (C-19).
   *
   * ABSENT ⇒ unknown ⇒ treated as INCOMPLETE, the direction that cannot mislead. The
   * caller earns `true` by observing its query was not capped, never by assuming it.
   */
  lookRowsComplete?: boolean
  /**
   * CUL-975 — the tables whose pull could NOT prove it read every matching row, named so
   * the disclosure can say which part of the record is partial rather than "some data".
   *
   * `lookRowsComplete` above is the same idea for the one pull that had it first; this is
   * the rest of the block, after the pull that did not have it printed a vet report with
   * every event after Sep 7 missing and no sign anywhere that anything was absent.
   *
   * EMPTY ⇒ every pull reached the end of its result set. It is not defaulted for the
   * caller: `generateReportForPet` always passes it, and where the shortfall could have
   * cut the report's own WINDOW that caller refuses to render at all rather than
   * disclosing (the PM's (a') ruling), so what arrives here is always the survivable kind.
   */
  incompletePulls?: string[]
  /**
   * CUL-875 D3 / §9 rule 4 — who this render is for, and therefore whether the owner's
   * own sentences may appear on it.
   *
   * REQUIRED, with no default anywhere, because it describes a value every call makes
   * (C-10). A new render path — the share-link mint of PR 6 above all — must decide
   * rather than inherit; and the `shared_link` arm carries no notes field at all, so
   * "an unauthenticated render excludes the note by construction" is checked by `tsc`
   * rather than remembered.
   */
  audience: ReportAudience
  /**
   * EN-F (Engines v3 PR-11a, CUL-1267) — the Engines v3 flag state, resolved for the
   * pet's OWNER, failing closed (`_shared/engineFlags.ts`). The report runs its own
   * detection (`assembleReport`), so it is an engine entry point like generate-signal and
   * the analyze functions, and a phase that changes what the engines say must be able to
   * gate the report on the same key.
   *
   * REQUIRED, never defaulted, like `audience`: PR 6's share-link mint (view-report) must
   * resolve the owner's flags rather than inherit "off" by omission. EN-11 (`engines_v3_en11`,
   * PR-32, CUL-1141) is the first phase that reads it: the detection config (`runDetection`'s
   * call site), and it ran `vet-report-cold-read` in its PR, as every later phase that reads
   * this field must. With every key off the report is byte-identical to before this field existed
   * (report.test.ts, "EN-11 — the report drops…").
   */
  engineFlags: EngineFlags
  /**
   * CUL-2676 — the pet's latest Signal row (`ai_signals`), read with the owner's JWT: the card
   * Home showed. Over an incomplete read Home HOLDS a burden card at the tier the previous
   * Signal showed (generate-signal/pipeline.ts `holdPriorTier`), or CARRIES it unchanged, so
   * the report, which runs its own detection, could say the owner was told "soon" while the
   * card said "today". The burden row takes the louder of the two (`burdenTierFromCard`).
   * Null: the pet has no Signal row. `readFailed`: the read did not answer, and the row says
   * the ask it states could not be checked against the card. Absent: not read (fixtures and
   * the composer's callers that predate it); the computed tier, stated as before.
   * `generateReportForPet` always passes it.
   */
  ownerSignal?: OwnerSignalRead | null
}

/** The owner's latest Signal row as read: its findings, untyped (any shape is tolerated), and
 *  the time the row was generated; or a read that failed. */
export type OwnerSignalRead =
  | { findings: unknown; generatedAt: string | null; readFailed?: false }
  | { readFailed: true }

const BURDEN_TIER_LOUDNESS: Record<SymptomBurdenFinding['tier'], number> = { soon: 0, today: 1 }

/** Where the burden row's tier came from: this report's own run, the owner's card (louder than
 *  the run), or the run while the card could not be read. */
export type BurdenTierSource = 'computed' | 'card' | 'card_unread'

/**
 * CUL-2676 — the tier the burden row states: the louder of the one this report computed and the
 * one the owner's card shows for the same sign. Never lowers a tier.
 *
 * NO AGE BOUND (adversarial pass 2). The latest row IS what Home shows: the app renders it
 * whatever its age (a regen that fails, or has not run, leaves it up), and generate-signal's own
 * CARRY_MAX_DAYS bounds only what it may WRITE into a new row. Two bounds were tried here and
 * both dropped a card Home was showing: the row's 7-day window (pass 1) and CARRY_MAX_DAYS
 * measured from the report's clock (pass 2: a card carried at 13d 23h, still on Home an hour
 * later). An old ask is instead DATED on the row (`cardReadIso`), so the vet sees how old it is.
 *
 * The card counts only when the report's window ends today: a past window's row is about that
 * window and the card is about now (CUL-2677). A malformed row, another sign's card or an unknown
 * tier is ignored, which leaves the computed tier. A failed read on a window that ends today says
 * so (`card_unread`): the row cannot vouch that its ask is the one the owner saw.
 */
export function burdenTierFromCard(
  f: Pick<SymptomBurdenFinding, 'symptomType' | 'tier'>,
  ownerSignal: OwnerSignalRead | null | undefined,
  windowEndsToday: boolean,
): { tier: SymptomBurdenFinding['tier']; source: BurdenTierSource; cardReadIso: string | null } {
  const computed = { tier: f.tier, source: 'computed' as BurdenTierSource, cardReadIso: null }
  if (!windowEndsToday || !ownerSignal) return computed
  if (ownerSignal.readFailed === true) return { ...computed, source: 'card_unread' }
  if (!Array.isArray(ownerSignal.findings)) return computed
  let out = computed as { tier: SymptomBurdenFinding['tier']; source: BurdenTierSource; cardReadIso: string | null }
  for (const e of ownerSignal.findings) {
    const card = e && typeof e === 'object' ? (e as { finding?: unknown }).finding : undefined
    if (!card || typeof card !== 'object') continue
    const c = card as { type?: unknown; symptomType?: unknown; tier?: unknown; carriedFrom?: unknown }
    if (c.type !== 'symptom_burden' || c.symptomType !== f.symptomType) continue
    if (typeof c.tier !== 'string' || !Object.prototype.hasOwnProperty.call(BURDEN_TIER_LOUDNESS, c.tier)) continue
    const cardTier = c.tier as SymptomBurdenFinding['tier']
    if (BURDEN_TIER_LOUDNESS[cardTier] <= BURDEN_TIER_LOUDNESS[out.tier]) continue
    // The read that computed the card: a carried card keeps its own, a held one is the row's.
    const origin = typeof c.carriedFrom === 'string' ? c.carriedFrom : ownerSignal.generatedAt
    const originOk = typeof origin === 'string' && Number.isFinite(Date.parse(origin))
    out = { tier: cardTier, source: 'card', cardReadIso: originOk ? origin : null }
  }
  return out
}

// ── Date / window helpers (tz-aware calendar-day math) ───────────────────────
// Timestamps are stored UTC (hard constraint); day boundaries and week buckets
// are the OWNER's local calendar days (schema note: "convert at the app layer").
// tz absent/invalid ⇒ fall back to UTC day-keys so the report STILL RENDERS (a
// missing tz never blanks a clinical count — unlike detector ⑥, which goes silent).

/** Milliseconds since epoch, or null when the ISO is unparseable. */
function parseMs(iso: string | null | undefined): number | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? null : ms
}

/** Local calendar day 'YYYY-MM-DD' for an instant, in the owner's tz (UTC fallback). */
function localDayKey(iso: string, tz: string | null): string | null {
  const ms = parseMs(iso)
  if (ms === null) return null
  if (tz) {
    try {
      // en-CA renders as YYYY-MM-DD; timeZone converts the UTC instant to the local day.
      return dateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(ms))
    } catch {
      // Invalid IANA zone — fall through to UTC.
    }
  }
  return new Date(ms).toISOString().slice(0, 10)
}

/** The `capture_changes` key for the fan's split stool pill (migration 091's CHECK). */
export const FAB_STOOL_SPLIT_KEY = 'fab_stool_split'

/**
 * CUL-1658 — what the stool strip says about the fan's split stool pill:
 *   `on`       the change's day is known (both clocks agree on it) and inside the window
 *   `between`  the earlier clock's day is inside the window but the clocks disagree on the day
 *   `by`       only the server's clock is inside: the change landed on or before that day
 *   `spans`    the two clocks straddle the whole window, so the day cannot be placed in it
 *   `unknown`  the read failed: the strip says the change could not be checked
 */
export type NormalShortcutDisclosure =
  | { kind: 'on'; at: string; split: StoolShortcutSplit | null }
  | { kind: 'between'; from: string; to: string }
  | { kind: 'by'; at: string }
  | { kind: 'spans' }
  | { kind: 'since'; at: string; exact: boolean }
  | { kind: 'unknown' }

/**
 * CUL-1658 ruling 1a (PM, 2026-10-09) — the strip's counts on each side of the change day, so a
 * vet reads the ratio inside each logging regime rather than the pooled bar (the cold read: a
 * 4 / 4 then 20 / 2 record pooled to "20% loose", which described neither period). Same
 * population as the strip's totals (collapsed in-window incidents), so before + from always sums
 * to them; `loggedDays` is the strip's own coverage measure (a day with any log), split the same
 * way, because coverage moves across the date too. Only when the day is KNOWN (`on`): an "on or
 * before" day would put post-change stools on the before side.
 */
export interface StoolShortcutSplit {
  before: StoolPeriodCounts
  from: StoolPeriodCounts
}
export interface StoolPeriodCounts {
  normal: number
  loose: number
  days: number
  loggedDays: number
}

/**
 * CUL-1658 ruling 2a (PM, 2026-10-09) — how long after the change a report whose whole window
 * is after it still says so, because a vet compares it with a report from before (adversarial
 * F3: Aug 10 normal / 8 loose against Oct 40 / 8 reads as improvement). 180 days covers the
 * usual recheck interval; measured from the change's server day to the window's last day.
 */
export const NORMAL_SHORTCUT_SINCE_DAYS = 180

/**
 * CUL-1658 — the stool strip's disclosure for the fan's split stool pill, from the pet's
 * `capture_changes` row and the window.
 *
 * THE TWO CLOCKS BOUND A SPAN, they are not two guesses at a point. `first_seen_at` is the
 * phone's clock, which can run fast OR slow; `created_at` is the server's, which is never early
 * but can be days late (an offline push). Migration 091's rule (disclose the EARLIER) is safe at
 * the window's END and unsafe at its START: a phone a week slow dates a mid-window change before
 * the window and the line vanishes (adversarial F2). So the line prints whenever the span
 * [earlier, later] reaches into the window, and names the earlier day only when that day is
 * itself inside; otherwise it says "on or before" the later one, which the server's clock makes
 * true. Over-disclosing a change that in fact preceded the window costs a sentence; missing one
 * costs a vet a ratio read across two logging regimes.
 *
 * BEFORE the window (both clocks) ⇒ `since`, for NORMAL_SHORTCUT_SINCE_DAYS (ruling 2a), then
 * null. AFTER (both) ⇒ null: no window day had it. `on`'s split is filled by assembly, which
 * holds the events. Instants are parsed, never compared as text (C-40). Day keys are fixed-width
 * `YYYY-MM-DD`, so comparing them as text is comparing days.
 */
export function normalShortcutDisclosure(
  rows: ReportCaptureChangeInput[] | 'unreadable' | undefined,
  scope: Pick<ReportScope, 'startDate' | 'endDate'>,
  tz: string | null,
): NormalShortcutDisclosure | null {
  if (rows === 'unreadable') return { kind: 'unknown' }
  const row = (rows ?? []).find((r) => r.changeKey === FAB_STOOL_SPLIT_KEY)
  if (!row) return null
  const clocks = [row.firstSeenAt, row.createdAt]
    .map((iso) => ({ iso, ms: parseMs(iso) }))
    .filter((c): c is { iso: string; ms: number } => c.ms !== null)
    .sort((x, y) => x.ms - y.ms)
  // Neither clock readable: the row exists, so the change happened, and when is unknown.
  if (clocks.length === 0) return { kind: 'unknown' }
  const early = clocks[0]
  const late = clocks[clocks.length - 1]
  const earlyDay = localDayKey(early.iso, tz)
  const lateDay = localDayKey(late.iso, tz)
  if (earlyDay === null || lateDay === null) return { kind: 'unknown' }
  if (earlyDay > scope.endDate) return null
  if (lateDay < scope.startDate) {
    // Wholly before the window: within one report the counts share a footing, but a vet holding
    // an earlier report does not (ruling 2a). The LATER clock's day is named (the server's, or a
    // fast phone's): neither clock can precede the change, so "by" that day is true either way.
    const lateNum = dayNumber(lateDay)
    const endNum = dayNumber(scope.endDate)
    if (lateNum === null || endNum === null || endNum - lateNum > NORMAL_SHORTCUT_SINCE_DAYS) return null
    return { kind: 'since', at: late.iso, exact: earlyDay === lateDay }
  }
  // The day is KNOWN only when both clocks agree on it. When they disagree, neither can be trusted
  // as the day (a slow phone and a late push look identical), so the span is named and nothing is
  // split: a split at either end would put days of one logging regime on the other side
  // (adversarial round 2, M1).
  if (earlyDay >= scope.startDate) {
    return earlyDay === lateDay ? { kind: 'on', at: early.iso, split: null } : { kind: 'between', from: early.iso, to: late.iso }
  }
  if (lateDay <= scope.endDate) return { kind: 'by', at: late.iso }
  return { kind: 'spans' }
}

/**
 * CUL-1658 ruling 1a — fill `on`'s split from the strip's own incidents and logged days. No split
 * when the change falls on the window's first day: there is no "before" to show.
 */
function withStoolSplit(
  d: NormalShortcutDisclosure | null,
  stoolIncidents: Array<{ type: string; occurredAt: string }>,
  loggedDayNums: Set<number>,
  scope: Pick<ReportScope, 'startDayNum' | 'endDayNum'>,
  tz: string | null,
): NormalShortcutDisclosure | null {
  if (!d || d.kind !== 'on') return d
  const changeNum = eventDayNumber(d.at, tz)
  if (changeNum === null || changeNum <= scope.startDayNum) return d
  const period = (lo: number, hi: number): StoolPeriodCounts => {
    const inside = (dn: number | null) => dn !== null && dn >= lo && dn <= hi
    const rows = stoolIncidents.filter((e) => inside(eventDayNumber(e.occurredAt, tz)))
    return {
      normal: rows.filter((e) => e.type === STOOL_NORMAL_TYPE).length,
      loose: rows.filter((e) => e.type === DIARRHEA_TYPE).length,
      days: hi - lo + 1,
      loggedDays: [...loggedDayNums].filter((dn) => inside(dn)).length,
    }
  }
  return {
    ...d,
    split: { before: period(scope.startDayNum, changeNum - 1), from: period(changeNum, scope.endDayNum) },
  }
}

/** A calendar-day key ('YYYY-MM-DD', already a local day OR a DATE column) → an integer day index. */
function dayNumber(dayKey: string): number | null {
  const ms = Date.parse(`${dayKey}T00:00:00Z`)
  return Number.isNaN(ms) ? null : Math.round(ms / MS_PER_DAY)
}

/** Inverse of dayNumber — an integer day index → 'YYYY-MM-DD'. */
function dayKeyFromNumber(n: number): string {
  return new Date(n * MS_PER_DAY).toISOString().slice(0, 10)
}

/** The local-day index of an event instant (null when unparseable). */
function eventDayNumber(iso: string, tz: string | null): number | null {
  const key = localDayKey(iso, tz)
  return key === null ? null : dayNumber(key)
}

// ── §6 scope cascade ─────────────────────────────────────────────────────────

export type ScopeBasis = 'since_visit' | 'diet_trial' | 'fallback_90d' | 'custom'

export interface ReportScope {
  basis: ScopeBasis
  /** Inclusive local calendar-day bounds of the window. */
  startDate: string
  endDate: string
  startDayNum: number
  endDayNum: number
  /** Inclusive calendar-day count of the window (the "N of D days" denominator). */
  windowDays: number
  /** The instant handed to the detection engine as `now` (window end, ≤ input.now). */
  detectionNowIso: string
  /** Rung-1 anchor: the most-recent vet visit before today, when basis==='since_visit'. */
  lastVisitDate: string | null
  /** Rung-2 anchor: the active diet trial's start, when basis==='diet_trial'. */
  trialStartDate: string | null
  /** True when basis==='custom' — triggers the §6 cherry-pick disclosure. */
  isCustomOverride: boolean
}

/**
 * Resolve the report window (spec §6). Default cascade:
 *   (1) since the most-recent vet visit strictly before today  → basis 'since_visit'
 *   (2) else the most-recent active diet trial's start          → basis 'diet_trial'
 *   (3) else a 90-day fallback                                   → basis 'fallback_90d'
 * A `requestedWindow` overrides all three → basis 'custom' (the cherry-pick guard fires).
 * All bounds are inclusive local calendar days; detectionNow is the window end instant.
 */
/**
 * What `resolveScope` actually reads — five fields, not the whole report input.
 *
 * NARROWED AT CUL-875, and the narrowing is the honest version of a signature that was
 * already misleading: the window cascade has never touched events, doses, photos or the
 * render's audience, and typing it as `ReportInput` made every caller construct a whole
 * report just to ask "what window is this?" — including `index.ts`'s own pre-pull, which
 * builds a stub with a dozen empty arrays for exactly that reason.
 *
 * It is a WIDENING for every existing caller (a `ReportInput` still satisfies it), so
 * nothing had to change at a call site; what it stops is a new REQUIRED field on
 * `ReportInput` — `audience` was the first — forcing a decision on a function that will
 * never read it.
 */
export type ScopeResolutionInput = Pick<
  ReportInput,
  'now' | 'timezone' | 'requestedWindow' | 'vetVisits' | 'dietTrials'
>

export function resolveScope(input: ScopeResolutionInput): ReportScope {
  const tz = input.timezone
  const nowMs = parseMs(input.now) ?? 0
  const todayKey = localDayKey(input.now, tz) ?? new Date(nowMs).toISOString().slice(0, 10)
  const todayNum = dayNumber(todayKey) ?? Math.round(nowMs / MS_PER_DAY)

  // Owner override — a hand-picked window. Clamp the end to today (a report never
  // covers the future) and take the window verbatim; the cherry-pick disclosure is
  // computed by the caller against the full symptom set.
  if (input.requestedWindow) {
    const reqStart = input.requestedWindow.startDate
    const reqEndNum = Math.min(dayNumber(input.requestedWindow.endDate) ?? todayNum, todayNum)
    const startNum = dayNumber(reqStart) ?? todayNum
    const endNum = Math.max(startNum, reqEndNum)
    return {
      basis: 'custom',
      startDate: dayKeyFromNumber(startNum),
      endDate: dayKeyFromNumber(endNum),
      startDayNum: startNum,
      endDayNum: endNum,
      windowDays: endNum - startNum + 1,
      detectionNowIso: detectionNowFor(endNum, todayNum, input.now, tz),
      lastVisitDate: null,
      trialStartDate: null,
      isCustomOverride: true,
    }
  }

  // Rung 1 — since the most-recent vet visit strictly before today.
  let lastVisit: string | null = null
  for (const v of input.vetVisits) {
    const vNum = dayNumber(v.visitedAt)
    if (vNum === null || vNum >= todayNum) continue // ignore today/future-dated visits
    if (lastVisit === null || vNum > (dayNumber(lastVisit) ?? -Infinity)) lastVisit = v.visitedAt
  }
  if (lastVisit !== null) {
    const startNum = dayNumber(lastVisit) as number
    return scopeFromRange('since_visit', startNum, todayNum, input.now, {
      lastVisitDate: lastVisit,
      trialStartDate: null,
    })
  }

  // Rung 2 — the diet trial this report is about. Reachable for the first time in
  // production as of B-417 (before PR 1–3 nothing could write a `diet_trials` row).
  //
  // TWO CHANGES FROM THE ORIGINAL `status === 'active'` TEST, both from §7's ACs:
  //
  //  (a) A RECENTLY-ENDED TRIAL STILL ANCHORS THE WINDOW. §11: "completing a trial
  //      currently deletes it from the report — the day after the owner taps
  //      Complete the trial section, coverage, off-diet list and clinical framing
  //      all vanish and the window falls to the 90-day fallback. The most valuable
  //      report this feature produces would be the one it destroys." The report an
  //      owner sends the morning after finishing an 8-week elimination is the whole
  //      point of the feature. The grace window is deliberately short — a trial
  //      that ended two months ago is history, not the report's subject.
  //
  //  (b) A MINIMUM WINDOW (B-423). A trial started today otherwise collapses the
  //      report to a ONE-DAY window at the highest-intent moment in the product:
  //      the owner walks out of the clinic, starts the trial, and taps Share. Every
  //      denominator on the page would then be 1, the symptom chart would hold a
  //      single bucket, and the vet would receive a report that says nothing about
  //      the animal. Floored at MIN_TRIAL_SCOPE_DAYS, which extends BACKWARDS —
  //      pre-trial days are baseline, which is exactly what "is this trial working?"
  //      needs. The trial's own facts are unaffected: §5.1's overlap range opens at
  //      `max(scope start, trial start)`, so nothing before day 1 is ever counted
  //      as trial coverage or as an exposure.
  // RANK EXACTLY AS `selectReportTrial` DOES. The two used different orders — this
  // one max-start-only, that one active-first-then-max-start — and the adversarial
  // pass produced the divergence from a real input: an abandoned trial that ran
  // 20–28 Jun alongside an ACTIVE trial started 29 Jun but back-dated to 1 Jun (the
  // car-park case PR 3 supports) anchored the window on the abandoned one while the
  // block described the active one, so the abandoned trial's feedings were scored
  // against the active trial's allowed list. Ties break on `id`, because the query
  // carries no ORDER BY and array order is not a decision (the B-188 shape).
  let best: { startedAt: string; rank: number; startNum: number; id: string } | null = null
  for (const t of input.dietTrials) {
    const tNum = dayNumber(t.startedAt)
    if (tNum === null) continue
    // B-422 DELIBERATELY DOES NOT REACH THIS TEST EITHER, and the reason is the
    // one round-1 finding that has survived every revision: this picks the WINDOW
    // and `selectReportTrial` picks the BLOCK, and THE TWO MUST RANK IDENTICALLY.
    // An adversarial pass produced the divergence from a real input once already
    // — an abandoned trial anchoring the window while an active one described the
    // block, so the abandoned trial's feedings were scored against the active
    // trial's allowed list.
    //
    // `selectReportTrial` had to keep ranking on `status` (dropping an un-ended
    // trial drops the `trial_diet_refusal` SAFETY FLAG with it — see the long note
    // there), so this must too. Gating only this one is how the pair silently
    // diverges again.
    //
    // The consequence is a real and separate problem: a trial nobody ended still
    // anchors every future report on its own start, so an owner who ran a trial in
    // 2024 and never tapped Complete gets a two-year window with every denominator
    // on the page scaled to it. That is NOT one of the three harms B-422 was filed
    // for, it needs `selectReportTrial` moved in the same PR, and it wants a
    // `vet-report-cold-read` on the re-rendered artifact — so it is filed rather
    // than smuggled in here → B-594, alongside B-538's grace windows.
    if (t.status !== 'active') {
      const endNum = dayNumber(t.endedAt ?? t.completedAt ?? '')
      // No end date on a non-active trial means we cannot place it in time (B-455
      // is exactly this column going unread) — leave the window to rung 3 rather
      // than anchor on a trial that may have finished a year ago.
      if (endNum === null || todayNum - endNum > TRIAL_ANCHOR_GRACE_DAYS) continue
    }
    const cand = { startedAt: t.startedAt, rank: t.status === 'active' ? 1 : 0, startNum: tNum, id: t.id }
    if (
      best === null ||
      cand.rank > best.rank ||
      (cand.rank === best.rank && cand.startNum > best.startNum) ||
      (cand.rank === best.rank && cand.startNum === best.startNum && cand.id > best.id)
    ) {
      best = cand
    }
  }
  const trialStart: string | null = best?.startedAt ?? null
  if (trialStart !== null) {
    const anchored = Math.min(dayNumber(trialStart) as number, todayNum)
    const startNum = Math.min(anchored, todayNum - (MIN_TRIAL_SCOPE_DAYS - 1))
    return scopeFromRange('diet_trial', startNum, todayNum, input.now, {
      lastVisitDate: null,
      trialStartDate: trialStart,
    })
  }

  // Rung 3 — the 90-day fallback (inclusive calendar days).
  const startNum = todayNum - (FALLBACK_DAYS - 1)
  return scopeFromRange('fallback_90d', startNum, todayNum, input.now, {
    lastVisitDate: null,
    trialStartDate: null,
  })
}

function scopeFromRange(
  basis: ScopeBasis,
  startNum: number,
  endNum: number,
  nowIso: string,
  anchors: { lastVisitDate: string | null; trialStartDate: string | null },
): ReportScope {
  const s = Math.min(startNum, endNum)
  return {
    basis,
    startDate: dayKeyFromNumber(s),
    endDate: dayKeyFromNumber(endNum),
    startDayNum: s,
    endDayNum: endNum,
    windowDays: endNum - s + 1,
    detectionNowIso: nowIso,
    lastVisitDate: anchors.lastVisitDate,
    trialStartDate: anchors.trialStartDate,
    isCustomOverride: false,
  }
}

/**
 * The instant handed to detection as `now`. For the default cascade the window
 * ends today, so it is input.now (the live reference). For a custom window ending
 * in the PAST, it is the last instant of that day IN THE OWNER'S ZONE, so the report
 * reads "as of the window end" — chronicity's "still ongoing" recency floor and its
 * lookback are then measured from the window end, not real-now.
 *
 * CUL-2027: this was `endDay T23:59:59.999Z`, the end of the UTC day. West of UTC that
 * instant falls in the owner's last afternoon, so an 8 pm vomit on the last day sat in
 * the window's counts (its LOCAL day is inside) but after the detectors' `now`, and every
 * safety check, and the "Not triggered" row beside them, ran without it.
 */
function detectionNowFor(endNum: number, todayNum: number, nowIso: string, tz: string | null): string {
  if (endNum >= todayNum) return nowIso
  const end = localDayEndMs(endNum, tz)
  const nowMs = parseMs(nowIso)
  // A past last day ends before real-now by construction; the min only keeps a bad clock from
  // ever handing detection a future `now`.
  return new Date(nowMs === null ? end : Math.min(end, nowMs)).toISOString()
}

/**
 * The last millisecond of local calendar day `dayNum` in `tz` (UTC when the zone is absent or
 * invalid, the same fallback `localDayKey` takes, so the window's days and its end agree).
 * Searched rather than computed from an offset: the next local midnight lies within ±15 h of
 * the UTC one in every zone, a local day number never decreases as the instant grows, and a
 * search needs no DST arithmetic to land on the exact boundary.
 */
function localDayEndMs(dayNum: number, tz: string | null): number {
  const utcNextMidnight = (dayNum + 1) * MS_PER_DAY
  const past = (ms: number): boolean => (eventDayNumber(new Date(ms).toISOString(), tz) ?? dayNum + 1) > dayNum
  let lo = utcNextMidnight - 15 * MS_PER_HOUR // still on the day (or earlier)
  let hi = utcNextMidnight + 15 * MS_PER_HOUR // past it
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (past(mid)) hi = mid
    else lo = mid
  }
  return hi - 1
}

// ── §5.11 de-duplication ─────────────────────────────────────────────────────

/**
 * Collapse near-simultaneous duplicate logs of the same event type to ONE incident
 * (spec §5.11). Deterministic: events are grouped (§DEDUP_OBSERVATION_TYPES by type,
 * meals by food_item_id, everything else never clusters) then swept in occurred_at
 * order; an event within DEDUP_WINDOW_MS **of the cluster's FIRST member** joins it —
 * anchoring to the first (not the running previous) bounds a cluster's total span to
 * one DEDUP_WINDOW_MS, so a slow chain of sub-window gaps can never collapse an
 * arbitrarily long run of distinct incidents (adversarial finding 3).
 *
 * The REPRESENTATIVE (which anchors the incident's id + timing) is chosen WINDOW-FIRST:
 * an in-window member is preferred over an out-of-window one, so a duplicate that
 * straddles the window boundary at local midnight can NEVER pull a genuine in-window
 * bout out of the window (adversarial finding 1). Then completed-AI, then earliest,
 * then id — a total, input-order-independent order. The clinical read is NOT tied to
 * the representative: the survivor carries `memberEventIds` (every raw member of the
 * collapsed bout), and assembleReport reads the phenotype across ALL of them — the
 * four-state/assessed aggregate from the best-status member, and present blood/foreign
 * escalating on a flag in ANY member (§5.9 escalate-on-presence), so a photographed
 * flag on a dropped duplicate is never lost regardless of which member represents.
 *
 * Owner-entered severity/notes on a dropped duplicate are merged onto the survivor
 * (severity = MAX across the cluster — never understate; note = first non-null), so
 * the collapse loses no clinically-relevant owner input.
 *
 * Returns the surviving events (each tagged with dupCount + memberEventIds) AND the
 * set of dropped event ids (so every downstream join — AI analyses, doses, weight —
 * excludes the collapsed duplicates too).
 */
export interface DedupResult {
  events: Array<ReportEventInput & { dupCount: number; memberEventIds: string[] }>
  droppedEventIds: Set<string>
}

export function dedupeEvents(
  events: ReportEventInput[],
  completedAnalysisEventIds: Set<string>,
  // Window predicate — makes the representative window-aware (default: everything
  // in-window, so the pure-dedup unit tests behave identically). See finding 1.
  isInWindow: (e: ReportEventInput) => boolean = () => true,
): DedupResult {
  // Group key. Meals cluster by food_item_id (two DIFFERENT foods seconds apart are two
  // real feedings). Observation events (vomit/diarrhea/stool/…) cluster by type (a bout
  // logged twice). EVERYTHING ELSE (medication, weight_check, other) gets a UNIQUE key so
  // it never clusters — its distinguishing identity is on the joined child, not the event
  // row, so a type-and-minute collapse would silently drop a real dose/reading (the B-156
  // "two drugs together" data-loss bug this narrow scope closes).
  const groupKey = (e: ReportEventInput): string => {
    // A MIXED BOWL keys on its composition (the sorted set of its foods), never on a
    // food id it does not have (T2): a plain rabbit meal and a rabbit-and-chicken bowl a
    // minute apart are two feedings, and collapsing them would lose the chicken. Kept in
    // lockstep with the client's same-minute collapse (`lib/sameMinuteDuplicates.ts`).
    if (e.type === 'meal' && e.meal?.bowl) return `meal|bowl|${e.meal.bowl.compositionKey}`
    if (e.type === 'meal') return `meal|${e.meal?.foodItemId ?? 'null'}`
    if (DEDUP_OBSERVATION_TYPES.has(e.type)) return e.type
    return `keep|${e.id}`
  }

  // A stable, total order for picking the representative: in-window first (never let a
  // duplicate pull the incident out of the window), then completed-AI, then earliest, then id.
  const rank = (e: ReportEventInput): [number, number, number, string] => [
    isInWindow(e) ? 0 : 1,
    completedAnalysisEventIds.has(e.id) ? 0 : 1,
    parseMs(e.occurredAt) ?? Number.POSITIVE_INFINITY,
    e.id,
  ]
  const rankLess = (a: ReportEventInput, b: ReportEventInput): boolean => {
    const ra = rank(a)
    const rb = rank(b)
    for (let i = 0; i < 4; i++) {
      if (ra[i] !== rb[i]) return ra[i] < rb[i]
    }
    return false
  }

  const byGroup = new Map<string, ReportEventInput[]>()
  for (const e of events) {
    const k = groupKey(e)
    const arr = byGroup.get(k)
    if (arr) arr.push(e)
    else byGroup.set(k, [e])
  }

  const survivors: Array<ReportEventInput & { dupCount: number; memberEventIds: string[] }> = []
  const droppedEventIds = new Set<string>()

  for (const arr of byGroup.values()) {
    // Sweep in occurred_at order so "near-simultaneous" is a local comparison.
    const sorted = [...arr].sort((a, b) => {
      const am = parseMs(a.occurredAt) ?? Number.POSITIVE_INFINITY
      const bm = parseMs(b.occurredAt) ?? Number.POSITIVE_INFINITY
      if (am !== bm) return am - bm
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })
    let cluster: ReportEventInput[] = []
    const flush = () => {
      if (cluster.length === 0) return
      let rep = cluster[0]
      for (const e of cluster) if (rankLess(e, rep)) rep = e
      for (const e of cluster) if (e.id !== rep.id) droppedEventIds.add(e.id)
      // Merge owner-entered severity/notes so the collapse loses no clinical input.
      let severity = rep.severity
      for (const e of cluster) {
        if (e.severity != null && (severity == null || e.severity > severity)) severity = e.severity
      }
      const note = rep.notes ?? cluster.find((e) => e.notes != null)?.notes ?? null
      // And the intake rating, FILLED only when the twins agree (CUL-1274 adversarial review,
      // three rounds). The earliest twin wins the collapse, so a one-tap logged unrated and
      // re-logged "refused" thirty seconds later lost the refusal from every intake surface,
      // and page 1's "intake last recorded" date then named a day before it. A missing rating
      // now takes the twins' rating when they all carry the same one. Where they CONFLICT the
      // representative's own rating stands, rated or not, exactly as before: choosing between
      // them had no safe side. The lower one lowered the relative detector's baseline when
      // the pair sat in a food's history (a refusal of the usual food stopped flagging); the
      // earlier one let "ate it all" logged twenty seconds before a "refused" become the
      // meal, and a cat three days off full meals went quiet. Home counts both; whether a
      // conflicting pair should collapse at all is CUL-1328.
      const twinRatings = new Set(cluster.map((e) => e.meal?.intakeRating).filter((r): r is IntakeRating => r != null))
      const intakeRating = rep.meal?.intakeRating ?? (twinRatings.size === 1 ? [...twinRatings][0] : null)
      const meal = rep.meal ? { ...rep.meal, intakeRating } : rep.meal
      // Every raw member id (sorted, deterministic). assembleReport reads the phenotype
      // across ALL of them — best-status member for the four-state/assessed aggregate, and
      // present blood/foreign unioned over any member (§5.9 escalate-on-presence).
      const memberEventIds = cluster.map((e) => e.id).sort()
      survivors.push({ ...rep, severity, notes: note, meal, dupCount: cluster.length, memberEventIds })
      cluster = []
    }
    let clusterAnchorMs: number | null = null
    for (const e of sorted) {
      const ms = parseMs(e.occurredAt)
      if (cluster.length === 0) {
        cluster = [e]
        clusterAnchorMs = ms
        continue
      }
      // Join iff within DEDUP_WINDOW_MS of the cluster's FIRST member (the anchor stays
      // fixed for the cluster's life), bounding total span to one window. An unparseable
      // time never absorbs into a cluster (it can't be "near" anything).
      if (ms !== null && clusterAnchorMs !== null && ms - clusterAnchorMs <= DEDUP_WINDOW_MS) {
        cluster.push(e)
      } else {
        flush()
        cluster = [e]
        clusterAnchorMs = ms
      }
    }
    flush()
  }

  // Restore chronological order for the appendix log + weekly bucketing.
  survivors.sort((a, b) => {
    const am = parseMs(a.occurredAt) ?? Number.POSITIVE_INFINITY
    const bm = parseMs(b.occurredAt) ?? Number.POSITIVE_INFINITY
    if (am !== bm) return am - bm
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
  return { events: survivors, droppedEventIds }
}

// ── Output snapshot types ─────────────────────────────────────────────────────

export interface Signalment {
  name: string
  species: Species
  breed: string | null
  sex: 'male' | 'female' | 'unknown'
  /** NOT stored today (spec §7.1) → 'not_recorded', rendered honestly, never guessed. */
  neuterStatus: 'neutered' | 'intact' | 'not_recorded'
  ageYears: number | null
  ageMonths: number | null
  dateOfBirth: string | null
  /** 'approximate' ⇒ age was estimated, not born-on a witnessed date → the renderer omits the birth year (B-251 honesty rule). */
  dateOfBirthPrecision: 'exact' | 'approximate'
  ownerName: string | null
  /** Latest weigh-in overall (weight_checks), NEVER the pets.weight_kg onboarding snapshot (spec §7.1). */
  latestWeight: { kg: number; lbs: number; date: string } | null
  /** CUL-979 — the other live animals on the account, by species. `null` ⇒ unknown, which
   *  renders as nothing; an empty `others` ⇒ a one-pet home, which ALSO renders as nothing. */
  household: Household | null
}

export interface ScopeInfo extends ReportScope {
  /**
   * §6 cherry-pick guard: on a CUSTOM window only, the count of this pet's in-record
   * symptom incidents that fall OUTSIDE the chosen window (so a vet can see the owner
   * did not crop to a good week). 0 on the principled default cascade (guard not shown).
   */
  outOfWindowSymptomCount: number
  outOfWindowMostRecent: string | null
  /**
   * B-613 — WHAT THE MOST RECENT EXCLUDED EVENT WAS, not just when.
   *
   * The type is read one line above in the counting loop and used to be dropped there.
   * Two cold reads (rounds 14 + 15) ranked its absence the top non-blocking item both
   * times, on the same reasoning: "5 symptom events fall outside this window (most
   * recent May 28)" over a completed trial is read as bookkeeping, while "most recent:
   * loose stool, May 28" is read as a relapse in the final week. The count says the
   * window is incomplete; the type says whether the incompleteness matters.
   *
   * Scoped to the MOST RECENT excluded event only, deliberately — not a per-type
   * breakdown. The guard is a pointer to appendix A, not a second symptom table, and
   * the recent tail is the part a cropped window hides that the reader cannot infer.
   */
  outOfWindowMostRecentType: ReportSymptomType | null
  /**
   * The cherry-pick count, SPLIT (B-600, cold read round 11).
   *
   * A one-ended crop is adequately served by a scalar — everything excluded is on the
   * side the reader can infer. A BOTH-ENDS crop is not, and the hand-picked window is
   * the only basis that produces one: a completed 56-day trial reported through a
   * window closing eleven days early rendered "5 symptom events fall outside (most
   * recent May 28)" over a page whose visible trend ends on a zero week. The most
   * recent excluded event was eight days past the window edge and three days before
   * the trial ended, and nothing said which side any of them fell.
   *
   * The report advertises this guard by name — "shown so nothing is cropped to a good
   * week" — and B-494's rule binds an advertised guard: a zone the report teaches the
   * reader to scan may not be left under-specified, because an advertised guard reads
   * as a complete one. The rows are in hand at the counting loop; the split is free.
   */
  outOfWindowBefore: number
  outOfWindowAfter: number
  /**
   * B-613 — THE TRIAL-CROP HALF OF THE GUARD, which the fields above cannot reach.
   *
   * Everything above is gated on `isCustomOverride`, because the question it answers is
   * "did the owner crop to a good week?" — an owner's question about an owner's choice.
   * But `since_visit` truncates a long trial BY CONSTRUCTION (it is the second report of
   * any trial, the one sent at or after a recheck), and there the app picked the window,
   * so no cherry-pick reading applies and none was offered: the trial block said "42
   * trial days fall before it, outside this report's window" and nothing anywhere said
   * what was logged in those 42 days.
   *
   * That is B-494's rule arriving one section down. The block ADVERTISES the crop, and an
   * advertised guard reads as a complete one — a reader told exactly how much of the trial
   * is missing, and never told the missing part holds six vomits, has been handed the
   * shape of a disclosure with the disclosure taken out.
   *
   * `null` ⇒ there is no trial, or this window covers all of it (the first report of any
   * trial, and every client surface). Non-null ⇒ the block's truncation sentence carries
   * this clause. Counted over the TRIAL's elapsed span minus this report's window, never
   * over all history: outside the trial is outside this block's subject.
   */
  trialCropSymptoms: {
    count: number
    mostRecentIso: string | null
    mostRecentType: ReportSymptomType | null
    /**
     * THE MIX, not just the most recent (cold read round 16). On a GI-indication trial,
     * "5 vomits" and "3 vomits and 2 itch" are different patients, and the loop holds
     * every type already — naming one and dropping four was the same withholding this
     * field exists to end, one notch smaller. Descending by count, then by type name so
     * the same record always renders in the same order.
     */
    byType: Array<{
      type: ReportSymptomType
      count: number
      /**
       * CUL-2510 — of `count`, the episodes in the trial days BEFORE this window, and the earliest
       * of them. The chronicity flag's floor is the window's; these say how far back the same
       * report shows the sign. Optional: a copy stored before them is unknown, never "none".
       */
      beforeWindow?: number
      earliestBeforeWindowIso?: string | null
    }>
    /**
     * THE DENOMINATOR (cold read round 16, BLOCKING). "5 symptom events over 42 days" is
     * a rate if those days were logged and an unknown if they were not, and nothing said
     * which — while the report's own legend promises "a count is never read without
     * knowing how long and how completely it was tracked". An advertised rule the page
     * then breaks for the one count a reader most needs it on is worse than no rule,
     * because it stops them looking for the qualifier.
     *
     * MEAL-logged days, not any-logged days, on the C5 precedent: "days with any log" on a
     * real record IS largely the symptom series, so it would circle back on the very count
     * it is qualifying and inflate toward "well tracked" exactly when symptoms are dense.
     */
    cropDays: number
    mealLoggedDaysInCrop: number
    /**
     * The count is a FLOOR — the event pull did not reach back to the trial's start, so
     * cropped days exist that nothing counted. Rendered as "at least N", never as a total.
     *
     * It is not decoration: `computeLookbackIso` floors the pull at
     * `min(windowStart - 90d, now - 180d)`, and a `since_visit` report on a long-running
     * elimination can crop more than that off the trial's head. Printing the short count
     * as a total would be the same failure this field exists to close, one layer further
     * in — an incomplete answer wearing a complete one's clothes.
     *
     * TRUE WHEN THE PULL EXTENT IS UNKNOWN (`ReportInput.eventsSinceIso` absent). Silence
     * about the floor is not evidence of completeness, and this report may not claim a
     * total it cannot support (CUL-708's shape: where a value describes what the call
     * unconditionally writes, absence has no safe reading).
     */
    countIsFloor: boolean
  } | null
}

export type ClinicalQuestionType = 'diet_trial_working' | 'symptom_monitoring'

export interface ClinicalQuestion {
  question: ClinicalQuestionType
  primarySymptom: ReportSymptomType | null
}

/** One reading on the weight flag (CUL-2026). `day` is the owner's local 'YYYY-MM-DD'. */
export interface WeightFlagReading {
  kg: number
  source: WeightLossFinding['latest']['source']
  single: boolean
  day: string
}

export type SafetyFlag =
  | {
      kind: 'present_blood'
      /** Which incident family this blood was seen in — selects the anatomy framing + noun in the band row. */
      source: 'vomit' | 'stool'
      /**
       * PRESENT-only (§5.9): the incidents where blood was actually seen; never a "0 of N". Vomit uses
       * fresh_red/coffee_ground; stool uses fresh_red (haematochezia) / dark_tarry (melena), or `null`
       * when present but the subtype was unread.
       */
      incidents: Array<{ eventId: string; occurredAt: string; kind: 'fresh_red' | 'coffee_ground' | 'dark_tarry' | null }>
    }
  | {
      kind: 'present_foreign'
      incidents: Array<{ eventId: string; occurredAt: string; note: string | null }>
    }
  | {
      kind: 'intake_decline'
      trigger: IntakeDeclineFinding['trigger']
      species: Species
      baselineScore: number
      recentScore: number
      daysBelowBaseline: number
      refusedFoodLabel: string | null
      ratedMealsConsidered: number
      /** B-213 — occurred_at of the most recent fully-eaten meal, or null when none in the window. */
      lastFullMealIso: string | null
      /**
       * B-213 — whole hours from the report's `now` (the window end, = scope.detectionNowIso, the
       * SAME instant the detector used) to the last full meal; null when there is no full meal. The
       * "how long off food?" number that sets urgency inside the feline hepatic-lipidosis window.
       * Computed here (not in the finding) so the finding stays a raw fact and the report owns the
       * window-relative arithmetic. Never negative (clamped).
       */
      hoursSinceLastFullMeal: number | null
      /**
       * The sustained-refusal floor's counts (the stopgap for a record with no good meals), or
       * null on every other trigger. That trigger has no baseline, so `baselineScore` and
       * `ratedMealsConsidered` describe the window itself and the band row reads these instead.
       */
      sustainedRefusal?: SustainedRefusalFacts | null
      /**
       * CUL-2424: the engine's refusal fact: every recent rated meal (`consecutive_low`) or every
       * meal the not-eating floor counts (`sustained_refusal`, CUL-2394) was refused. The band row
       * reads it to say "refused", never "reduced intake". Null where no such fact is carried.
       */
      allRefused?: boolean | null
      /** CUL-2394: the cat also turned down a food she normally eats. The floor leads the row a day
       *  past her last good meal, so the food is carried beside it rather than lost. */
      refusedUsualFood?: { label: string | null; baselineMeals: number } | null
    }
  | {
      /**
       * B-494 — THE REFUSED PRESCRIBED DIET, AS A SAFETY FLAG.
       *
       * The cold read that produced this: an 8-year-old cat, 38 of 38 rated feedings of the
       * prescribed diet logged as refused across 19 days, ~7% of body weight lost, active
       * chronic vomiting — and an EMPTY safety band. `detectIntakeDecline` is a RELATIVE-decline
       * detector, so a diet refused from day 1 is uniformly low rather than falling and returns
       * `{status:'none'}`; the trial's own `trialDietRefusal` existed for exactly that patient and
       * was not a `SafetyFlag`, so it never reached the band.
       *
       * The ruling (2026-07-26): the report TEACHES the reader to scan the flag zone, and the
       * legend then states affirmatively that no reduced-intake flag fired — so an empty band on
       * this patient reads as a NEGATIVE RESULT rather than as silence. That is
       * reassurance-on-absence at the report layer, which `clinical-guardrails` forbids, and
       * *intake is not preference* routes refusal toward a health flag by invariant.
       *
       * PRESENCE-ONLY, like every other flag here: it fires on logged evidence (the ratified
       * `REFUSAL_*` floors, or the owner's own "wouldn't eat it" at completion) and its absence is
       * never an all-clear. It does NOT replace `intake_decline` — both can fire, and they answer
       * different questions (a fall from baseline vs. a diet that was never eaten).
       */
      kind: 'trial_diet_refusal'
      /**
       * The counts, or null when the ONLY evidence is the owner's stopped-reason. Null is not
       * "no refusal": it is a refusal the owner reported and the intake log cannot corroborate,
       * which is a real and common shape (the owner who stops rating once she gives up).
       */
      refusal: TrialDietRefusal | null
      /** The trial was ENDED because the pet would not eat the diet (`stopped_reason`). */
      stoppedForRefusal: boolean
      species: TrialSpecies
      /** Every `primary_diet` label in force — the food to name. Never rendered under a
       *  `meal_record` population, where the app has admitted it cannot identify the diet. */
      trialDietLabels: string[]
      /** The EVIDENCE span the refusal counts were taken over — named for what the
       *  value IS (round 4's finding ③): round 3 fixed the VALUE here (evidence,
       *  not the clipped coverage range) but kept the `range*` name, leaving one
       *  snapshot where `trial.rangeEndDate` and this field disagreed by 145 days
       *  under the same name. The branch's own rule is that `range*` may only ever
       *  appear next to the word "coverage" — so the name follows the value. */
      evidenceStartDate: string
      evidenceEndDate: string
    }
  | {
      kind: 'chronicity'
      symptomType: SymptomType
      episodeCount: number
      spanDays: number
      activeWeeks: number
      symptomDays: number
      daysSinceLastEpisode: number
      /** BELIEF anchor: the first onset the DETECTOR saw, bounded by its own `windowDays`
       *  lookback. Kept because every count beside it is measured from here. Never rendered
       *  as the record's start — see `firstLoggedIso` (CUL-69). */
      firstOnsetIso: string
      /**
       * EVIDENCE anchor: the earliest logged entry of this symptom in the REPORT window —
       * the same rows appendix A prints. Separate from `firstOnsetIso` for the reason
       * `TrialFacts.exposureRange` is separate from `range`: one bounds what the engine
       * counted, the other bounds what the record holds, and rendering the first as the
       * second understates a course by the gap between the two windows (CUL-69).
       *
       * REQUIRED, not optional-by-omission: it describes the very value the flag always
       * states, so silence here would be a claim about the record (the CUL-708 rule). The
       * one producer answers it; a fixture that omits it fails to compile rather than
       * quietly re-inheriting the lookback edge.
       */
      firstLoggedIso: string
      tier: SymptomChronicityFinding['tier']
      windowDays: number
      /** §9 cough↔vomit adjacency — set on the leading flag when both courses are chronic
       *  (CUL-676). The report states it in the vet register; the Signal card states it in
       *  the owner's. Both read off the same engine fact, so they cannot disagree. */
      coughVomitAdjacent?: true
    }
  | {
      /** CUL-1410's absolute-burden card: a high count, or a run of days, with no earlier week
       *  needed. Counts only, never causal. */
      kind: 'symptom_burden'
      symptomType: SymptomType
      count: number
      days: number
      runDays: number
      windowDays: number
      tier: SymptomBurdenFinding['tier']
      /** CUL-2676: `card` when the owner's card held a louder tier than this run; `card_unread`
       *  when the card could not be read, so the row cannot vouch the ask is the owner's. */
      tierSource: BurdenTierSource
      /** With `card`: the owner's local day of the read that computed the card, when known. */
      cardReadDay: string | null
    }
  | {
      /** Home's weight card (CUL-2026): the last reading that read low and the highest before it, each with its
       *  local day, its source and whether it stands alone, and the ask the owner was given. */
      kind: 'weight_loss'
      /** `now`: the card Home shows today (the owner was told). `window_end`: found only as of a
       *  past window's end, which Home may never have shown. */
      asOf: 'now' | 'window_end'
      latest: WeightFlagReading
      highBefore: WeightFlagReading
      tier: WeightLossFinding['tier']
      planned: boolean
      /** A weigh-in newer than `latest`, as of this flag's own date, that did not end the loss
       *  (CUL-3547). Absent when `latest` is the newest, and on a copy stored before the field. */
      since?: WeightFlagReading
      /** One reading at the clinic, the other on a home scale: the lane widened its band for it. */
      mixedInstruments: boolean
      windowDays: number
    }
  | {
      /** The weight check ran on a weigh-in record that did not load in full (CUL-2026). */
      kind: 'weight_unchecked'
    }
  | {
      /** A safety finding the report does not detail (e.g. `incident_red_flag`), named so the band
       *  never implies nothing else fired. */
      kind: 'engine_other'
      findingTypes: string[]
    }
  | {
      kind: 'symptom_worsening'
      symptomType: SymptomType
      currentCount: number
      priorCount: number
      currentDays: number
      priorDays: number
      trigger: SymptomWorseningFinding['trigger']
      tier: SymptomWorseningFinding['tier']
      windowDays: number
    }
  | {
      /**
       * B-704 §6 — THE TARGET-VS-LABEL MISMATCH, AS A SAFETY FLAG.
       *
       * The owner recorded one trial protein and the trial food's own label names another
       * (a wrong-primary trial food). Made a flag, not just a disclosure line, for the
       * B-494 reason its sibling was: the report TEACHES the reader to scan the flag zone,
       * and the legend advertises "a prescribed diet going uneaten" as a trigger — so a
       * trial where the pet may have eaten the WRONG protein for the whole window, left out
       * of the band, reads as a negative result on a fast scan. `vet-report-cold-read`
       * (2026-08-05) ruled the disclosure-line-only treatment a false-reassurance trap: the
       * exposure counts (measured against the food's label) look "nearly clean" while, if
       * the recorded protein is the true antigen, every trial-diet feeding is itself
       * off-target and the elimination never happened.
       *
       * TRIAL-LEVEL, never per-feeding (TG-3) — like chronicity, it is an aggregate standing
       * fact, not an alarm on any one meal. It NEVER moves a count or a feeding's
       * classification (TG-1): it names a discrepancy the record cannot resolve and states
       * which baseline the exposure figures use, so a vet is not misled by them.
       */
      kind: 'protein_mismatch'
      /** The owner's recorded protein (what they believe the trial tests). */
      recordedProtein: string
      /** The trial food's own designated primary — what the exposure figures measure against. */
      foodProtein: string
      /** Every `primary_diet` label in force — the bag to name. */
      trialDietLabels: string[]
    }

export interface SymptomAggregate {
  type: ReportSymptomType
  /** Deduped incidents of this type in the window (§5.11). */
  count: number
  /** Distinct local-days carrying an incident of this type (density). */
  symptomDays: number
  /** §5.1 denominators, on every aggregate. */
  windowDays: number
  loggedDays: number
  firstOnset: string | null
  lastOnset: string | null
  /** Bar heights: incident count per 7-day bucket from the window start (§3.5). */
  weeklyBuckets: number[]
  /** The local start date of each bucket (the date anchors under the chart). */
  bucketStartDates: string[]
  /**
   * Days with ANY logged event in each bucket — the chart's own denominator (B-532).
   *
   * A zero bar answered two completely different questions with one glyph: "the owner logged
   * this week and there were no episodes" and "nobody logged anything". The cold read caught
   * the second reading at the worst possible place — the terminus of a descending curve on a
   * trial the owner had stopped logging a week early — where a flat `0` nub is the visual
   * conclusion of the trend and reads as *resolved*. Absence of a log is not evidence a
   * symptom did not occur, and the chart is the element a 60-second scan actually takes.
   *
   * Window-scoped and symptom-agnostic (any event counts, not just this type), which is the
   * right denominator for "was this week observed at all".
   */
  loggedDaysByBucket: number[]
  /** The window days each bucket covers: 7, except a trailing part week (1–7). The `/7 d` under
   *  each column, so a column's logged days are always read over the days it actually spans. */
  bucketDays: number[]
  /**
   * The entries of this type logged a day or more after the time given for them (CUL-2001).
   *
   * Every count, date and timing read on page 1 rests on `occurredAt`, and only appendix A
   * printed `created_at`. The demo record's four vomits were all entered in one sitting, 3 to 16
   * days late, and page 1 read them as caught as they happened — so a vet trusted the trend and
   * the food timing as observed when they were recalled, and a recalled record can miss
   * episodes. A de-duplicated bout counts as late only when NO row of it was logged within
   * `LATE_LOG_MIN_HOURS`: one prompt log of the bout means it was seen as it happened.
   * Null when none was late, so the page is silent rather than claiming "all logged on time".
   */
  lateLogged: {
    count: number
    minDays: number
    maxDays: number
    /** The local day every late entry was entered on, when there are two or more and all were
     *  entered within `ONE_SITTING_HOURS` of each other — a reconstruction, not a lagging log
     *  (cold read r2). Null otherwise. */
    oneSittingDay: string | null
  } | null
  /**
   * The first-vs-last-half comparison, over EQUAL-LENGTH halves (B-532).
   *
   * THE RENDER USED TO DERIVE THIS FROM THE WEEKLY BUCKETS, and weekly buckets do not
   * halve a window: with `mid = floor(nBuckets/2)` the first half was `mid × 7` days and
   * the last half was everything else, so the LAST window was systematically the LONGER
   * one — by up to 6 days on a normal report, and by 7-vs-1 on a nine-day one. Two raw
   * counts over unequal exposures are not a comparison, and the error has a direction: a
   * longer late window inflates the late count, which understates a real fall. The cold
   * read caught it hiding a 44% improvement in episode RATE behind a flat-looking pair
   * of numbers — and on a diet trial, "no improvement" is the reading that ends the diet.
   *
   * So the split is day-exact and symmetric: `days` from each END of the window. When
   * `windowDays` is odd the middle day is in NEITHER half — deliberately, because the
   * alternative is to give the spare day to one side and reintroduce the same bias in
   * miniature. That day is not deleted from anything: it is in `count`, in the chart, and
   * in appendix A. It is excluded only from this comparison, and the render prints the
   * two date spans so the partition is legible rather than assumed.
   *
   * Null when the window is too short to halve meaningfully (< 8 days) — the same floor
   * the bucket-derived delta had, so no report gains or loses a delta from this change.
   */
  trendHalves: {
    /** The length of EACH half, identical by construction. */
    days: number
    firstCount: number
    lastCount: number
    /** Local day keys bounding each half — rendered, so the reader can see the partition. */
    firstStartDate: string
    firstEndDate: string
    lastStartDate: string
    lastEndDate: string
    /**
     * Events on the excluded middle day of an ODD window (B-600, cold read round 13).
     *
     * The exclusion is right — handing the spare day to one side reintroduces the bias
     * the equal halves exist to remove — but it is only right while the page does not
     * let the comparison contradict the total. Rendered: a 31-day window whose ONE
     * symptom event fell on the median day printed "first 15 d 0 → last 15 d 0" three
     * centimetres under "1 / 31 d". The delta had swallowed 100% of the evidence, and
     * a 60-second scan reads two zeroes as no episodes.
     *
     * So the day is DISCLOSED beside the comparison rather than given to a half or
     * hidden — C5's disclose-don't-adjudicate, applied to a denominator instead of a
     * rate. Zero on an even window, where there is no middle day.
     */
    middleCount: number
    /** The excluded day, when the window is odd; null when it is even. */
    middleDate: string | null
    /**
     * Weeks overlapping each half whose logging is under `SYMPTOM_WEEK_MIN_LOGGED_DAYS` (CUL-1995).
     *
     * The chart refuses to draw a `0` for such a week, so the comparison above it must not quietly
     * count one as a measured absence. The demo record's first half held Sep 20–26, logged on 2 of
     * 7 days, under a "1 → 3" the cold read took as "the vomiting began on the new diet". The
     * render decides by direction what that costs: a fall is withheld, a rise or a flat pair keeps
     * its numbers and names the week (PM, 2026-10-19).
     */
    thinWeeks: { first: ThinWeek[]; last: ThinWeek[] }
  } | null
}

/** One safety check that did not flag, with the floors it applied (CUL-2003). */
/**
 * CUL-2565: the outcome of each intake and weight check, fired or not, so a sheet with no flag can
 * say whether anyone looked. `safetyChecks` covers the symptom checks; these are the rest. Each
 * count is the one the check itself read, through the detector's own exported helper, and each
 * floor is the detector's own (never retyped here). `flagged` is in the band already.
 */
export interface CheckOutcome {
  check: 'intake_decline' | 'trial_diet_refusal' | 'weight_loss'
  /** `found_not_flagged`: the check's own logic fired, but this report carries no flag for it
   *  (adversarial pass 1 on CUL-2565): said apart, never as "did not trigger". */
  state: 'flagged' | 'not_flagged' | 'too_few' | 'found_not_flagged'
  /** With `found_not_flagged`: what the check found, and why the band does not carry it. */
  found?:
    | { kind: 'one_bout'; unfinished: number; rated: number; spanHours: number }
    | { kind: 'refused_then_vomited'; episodes: number; days: number; windowMinutes: number; firstLocalDay: string }
  /** What the check read: rated meals, rated trial-diet feedings (or rated feedings, on the meal
   *  record when the trial diet could not be identified), or weigh-ins. */
  seen: number
  /** The least the check needs to read at all. */
  needed: number
  /** The days back from the check's end that `seen` covers; null for the trial's whole range. */
  windowDays: number | null
  /** The check's end (the detector's `now`), so the render can name both instants (CUL-2368). */
  endIso: string | null
  /** The refusal check's population (`TrialRefusalPopulation`). */
  population?: 'trial_diet' | 'meal_record'
}

export type SafetyCheck =
  | {
      kind: 'ongoing'
      symptomType: SymptomType
      /** `not_triggered`: the engine measured a course and it stayed under a floor.
       *  `too_few_days`: the engine could not measure one (too few logged days across the
       *  episodes' span, or a single episode). `window_short`: the report window is shorter than
       *  the span floor, so the check cannot fire on what this report holds. */
      state: 'not_triggered' | 'too_few_days' | 'window_short'
      /** Collapsed episodes the check counted: over its lookback, or the report window when that
       *  is shorter (the engine only sees the window's entries). */
      episodes: number
      /** CUL-2348: the days with any log (the population and local-day reading of
       *  `atAGlance.loggedDays`) among entries whose instant falls in the span the check saw,
       *  `[now − min(lookback, window) days, now)`: the same bounds as `episodes`, so a counted
       *  episode always sits on a counted day. "2 episodes in the last 8 weeks" on a record that
       *  began four days ago read as eight weeks of watching. */
      loggedDays: number
      /** The engine's lookback, and the report window it was handed. */
      lookbackDays: number
      windowDays: number
      minEpisodes: number
      minSpanDays: number
      minActiveWeeks: number
      ongoingRecencyDays: number
    }
  | {
      kind: 'worsening'
      symptomType: SymptomType
      windowDays: number
      /** `not_flagged`: both weeks were logged enough to compare and no sign reached the floor.
       *  `too_few_days`: the engine could not compare them. `not_separate`: the engine reports
       *  one getting-worse finding, the steepest rise among the symptoms not flagged as ongoing
       *  (CUL-2022), and it was another symptom's, so this one was not assessed apart.
       *  `below_card_floor`: a sign rose in the last week but under the flag's floor (EN-11). */
      state: 'not_flagged' | 'too_few_days' | 'not_separate' | 'below_card_floor'
      /** The current-week count the flag needs. */
      minEpisodes: number
      /** CUL-2348: the owner-local dates the two compared windows end on. The windows are
       *  `windowDays` × 24h back from the detection `now` (the generation instant on a default
       *  window), never from the record's last day, so on a record that stopped two weeks ago
       *  "0 of the last 7" means nothing was logged in the week to the report date. */
      endDate: string
      priorEndDate: string
      /** CUL-2368: the instants the two windows end on (`now`, and `now` − `windowDays` × 24h).
       *  Each window starts partway through a day, so a sentence naming only the date reads as a
       *  calendar week the check did not measure; the page names the clock time too. Null only
       *  when the detection `now` does not parse. */
      endIso: string | null
      priorEndIso: string | null
      /** The prior window's start (`now` − 2 × `windowDays` × 24h): with the two ends above, each
       *  window is named start to end, so a week across a clock change cannot hide an hour. */
      priorStartIso: string | null
      currentLoggingDays: number
      priorLoggingDays: number
      minLoggingDays: number
    }

/** An entry logged this many hours or more after the time given for it is "logged late"
 *  (CUL-2001). A day: a vomit at night logged the next morning is still a same-day record. */
export const LATE_LOG_MIN_HOURS = 24

/** Late entries all logged within this many hours of each other were entered in one sitting. */
export const ONE_SITTING_HOURS = 3

/** One under-floor week of the symptom chart, as the half trend names it (CUL-1995). */
export interface ThinWeek {
  startDate: string
  endDate: string
  loggedDays: number
  days: number
}

/**
 * The fewest logged days a week of the symptom chart needs before an empty week may print `0`
 * (CUL-1995). Below it the week reads "not read", never a measured zero.
 *
 * MIRRORED from `COVERAGE_FLOOR` (`lib/dietTrial.ts`) for the reason the off-diet chart's
 * `OFF_DIET_ZERO_MIN_MEAL_DAYS` mirrors it: both ask whether a week is logged densely enough that
 * an absence may be read. Same question, same value; the off-diet chart counts meal days and this
 * one counts days with any log, because a symptom can be logged on a day no meal was. Held
 * ABSOLUTE rather than scaled to a part week, so a three-day tail can never print a `0` that looks
 * like a full week's.
 */
export const SYMPTOM_WEEK_MIN_LOGGED_DAYS = Math.ceil(COVERAGE_FLOOR * 7)

export type VomitContentCategory = 'food' | 'bile' | 'hairball' | 'foam_liquid' | 'grass' | 'unsure'

export interface VomitPhenotype {
  totalIncidents: number
  withAnalysis: number
  /** The four AI-pipeline states, kept DISTINCT (§5.10). Sum === withAnalysis. */
  states: { completed: number; uncertain: number; failed: number; pending: number }
  /** The assessed denominator = states.completed (a legible AI read). */
  assessedCount: number
  /** Primary contents category per assessed incident; the counts sum to assessedCount. */
  contentsMix: Record<VomitContentCategory, number>
  consistencyDistribution: Record<string, number>
  /**
   * Colour distribution over ASSESSED incidents; 'unsure' excluded (no legible colour) — the
   * stool sibling's field, one enum over (CUL-981).
   *
   * THE PIPELINE ALREADY READ THIS AND THE AGGREGATE SKIPPED THE COLUMN. `event_ai_analysis.colour`
   * is populated on every legible vomit read and reached only the per-incident rows in appendix A,
   * so a vet tallied "tan, tan, green, tan, yellow" by eye from a page of rows while the box
   * directly above did contents and consistency for them — in the same box that raises the blood
   * question ("digested (coffee-ground) blood photographs poorly"), which is the one place colour
   * is worth most. DESCRIPTIVE ONLY: nothing keys an escalation off a colour. The authoritative
   * blood field is `bloodPresent`, present-only and derived from the owner-editable structured
   * column (clinical-guardrails Pattern 9) — a colour is never a second, weaker route to that flag.
   */
  colourDistribution: Record<string, number>
  /** PRESENT-only (§5.9) — arrays of the incidents where it was actually seen. Empty ⇒ render a de-weighted limitation note, NEVER "0 of N". */
  bloodPresent: Array<{ eventId: string; occurredAt: string; kind: 'fresh_red' | 'coffee_ground' }>
  foreignPresent: Array<{ eventId: string; occurredAt: string; note: string | null }>
  /** Assessed analyses the owner has edited (owner-reviewed); the rest are raw AI ("owner-reviewable", §5.10). */
  reviewedCount: number
}

export interface StoolCharacteristics {
  total: number
  normalCount: number
  looseCount: number
  windowDays: number
  loggedDays: number
  /**
   * CUL-1658 — whether, and when, a normal stool got its own shortcut in the owner's fan inside
   * this window (`capture_changes.fab_stool_split`); null when the change sits wholly outside the
   * window or the pet has no row. The counts above are never adjusted for it: the line beside them
   * discloses, it never corrects. REQUIRED, so a fixture or a new builder decides rather than
   * inheriting silence. See `normalShortcutDisclosure` for the four arms.
   */
  normalShortcut: NormalShortcutDisclosure | null
  /**
   * AI photo-read enrichment (migration 034 / analyze-stool). Null when NO stool incident has a
   * photo the AI could read — the section then renders the owner-described counts + an honest "not
   * an exam finding" limitation, exactly as before this data source existed (§3.7 gating). The
   * counts above are always owner-described; this sub-object is the automated photo read layered on.
   */
  ai: StoolAiReads | null
}

/**
 * The automated stool photo-read aggregate — the stool sibling of VomitPhenotype, scoped to the
 * two AI-read dimensions the vet report carries (Bristol consistency + colour descriptively;
 * blood + mucus present-only). Same §5.9/§5.10 discipline as vomit: descriptive aggregates are
 * over the ASSESSED (completed) set only; blood/mucus are PRESENT-only (never "0 of N"), unioned
 * across every member of a collapsed incident so a flag on a dropped duplicate still surfaces.
 */
export interface StoolAiReads {
  totalIncidents: number // stool incidents in window (normal + loose), = StoolCharacteristics.total
  withAnalysis: number
  /** The four AI-pipeline states, kept DISTINCT (§5.10). Sum === withAnalysis. */
  states: { completed: number; uncertain: number; failed: number; pending: number }
  /** The assessed denominator = states.completed (a legible AI read). */
  assessedCount: number
  /** Bristol type distribution over ASSESSED incidents; 'unsure' excluded (no legible type). */
  consistencyDistribution: Record<string, number>
  /** Colour distribution over ASSESSED incidents; 'unsure' excluded. */
  colourDistribution: Record<string, number>
  /**
   * PRESENT-only (§5.9) — the incidents where blood was actually seen. `kind` distinguishes
   * haematochezia (fresh_red) from melena (dark_tarry); null when present but the subtype is
   * unread. Empty ⇒ render a de-weighted limitation note, NEVER "0 of N".
   */
  bloodPresent: Array<{ eventId: string; occurredAt: string; kind: 'fresh_red' | 'dark_tarry' | null }>
  /** PRESENT-only — incidents where mucus was seen. Monitor-tier (D5): surfaced, never dropped, never an escalation on its own. */
  mucusPresent: Array<{ eventId: string; occurredAt: string }>
  /** Assessed analyses the owner has edited (owner-reviewed); the rest are raw AI. */
  reviewedCount: number
}

/** Present-only safety class carried by a photographed incident — also LEADS the safety band. */
export type IncidentPhotoSafety = 'blood' | 'foreign'

/** A photo the owner left out of one report (PR-23, R-10): which, when, and its safety class. */
export interface IncidentPhotoLeftOut {
  attachmentId: string
  eventId: string
  type: string
  occurredAt: string
  /** CUL-2455: the incident's time as the owner recorded it, so the dated line beside a flag
   *  says it as the photo's caption would have ("sometime between …"). Optional only for a
   *  copy saved before the fields existed, which falls back to the day. */
  occurredAtConfidence?: OccurredAtConfidence | null
  occurredAtEarliest?: string | null
  occurredAtLatest?: string | null
  safety: IncidentPhotoSafety | null
}

/**
 * One photographed incident, for Appendix E (PR 7). Built PURELY here (which incidents, order,
 * per-photo metadata + the present-only safety class); the actual image bytes are fetched,
 * EXIF/GPS-stripped, downscaled and base64-embedded by the index.ts I/O shell into `dataUri`
 * AFTER assembly, so report.ts stays I/O-free and unit-testable. One entry per attachment (an
 * incident with two photos yields two entries sharing the incident's date/type/phenotype/safety).
 */
export interface IncidentPhoto {
  /** PR-23b (CUL-2454, R3, R8): the `event_attachments.id` this photo is, from the RLS-scoped pull
   *  (`ReportAttachmentInput.id`). What the owner's leave-out choice is matched on and what the
   *  saved copy records. NEVER rendered. */
  attachmentId: string
  eventId: string
  /** Storage object path (nyx-event-attachments). Consumed only by index.ts for the signed fetch — NEVER rendered. */
  storagePath: string
  /** event_type of the incident (drives the caption label). */
  type: string
  occurredAt: string
  occurredAtConfidence: OccurredAtConfidence | null
  occurredAtEarliest: string | null
  occurredAtLatest: string | null
  /** Owner note on the incident (may be null). */
  notes: string | null
  /**
   * Present-only safety class (§5.9) on THIS incident — a photo the render also surfaces IN the
   * safety band on page 1 (prominence is orthogonal to inclusion, §2). Null = no safety flag.
   */
  safety: IncidentPhotoSafety | null
  /**
   * Owner-reviewable AI phenotype for the incident (vomit only; present-only fields). NEVER an
   * n=1 verdict/recommendation — the single-incident read stays in the app, off the report (§4).
   * Null for a non-vomit photo or a vomit with no analysis.
   */
  phenotype: SymptomLogPhenotype | null
  /**
   * The EXIF/GPS-stripped, downscaled image as a `data:` URI — populated by index.ts (I/O) after
   * pure assembly. NULL in pure assembly, and NULL when the server-side transform fetch failed: a
   * null-dataUri photo renders as an honest "photo could not be embedded" placeholder (metadata +
   * AI read still shown), and the raw original (which may carry GPS) is NEVER embedded as a fallback.
   */
  dataUri: string | null
}

/**
 * The in-window readings, for the sparkline and its stated scale ONLY. It carries no change:
 * the first-to-last delta it used to carry was the anchor the weight lane retired (spec §5.2,
 * GAP-21), so every change on the page reads `WeightSection.change` instead.
 */
export interface WeightTrendView {
  readingCount: number
  seriesLbs: number[]
  seriesKg: number[]
  latestLbs: number | null
  latestKg: number | null
  earliestDate: string | null
  latestDate: string | null
}

/** One end of a weight change, as the sentence names it (WG-5): value, day, source, one reading or not. */
export interface WeightChangeEnd {
  /** The stored NUMERIC(5,2) kilograms. */
  kg: number
  /** Pounds to 0.1, the app's one rounding rule (`lib/weightUnits.ts`). */
  lbs: number
  /** The owner's local 'YYYY-MM-DD'. */
  day: string
  source: 'clinic' | 'home_scale'
  /** The story's "one reading" flag (`WeightPoint.confirmed === false`). */
  single: boolean
}

/**
 * CUL-2286 (VR2-6) — a weight change, from `weightStory()` and nothing else (spec §5.8, WG-1):
 * the latest counted reading and the highest counted reading before it, never the earliest
 * (a kitten that grew then fell has lost weight, attack 10b).
 */
export interface WeightChangeView {
  latest: WeightChangeEnd
  /** Null when only one counted reading is in the story's window. */
  highBefore: WeightChangeEnd | null
  /** latest − highBefore, at the stored 2 dp. Null without `highBefore`. */
  deltaKg: number | null
  /** The difference of the two ends' pounds, to 0.1 (what an owner reading Home subtracts). */
  deltaLbs: number | null
  /**
   * |deltaKg| as a whole percent of `highBefore`, the EARLIER end the change is measured from
   * (the higher one on a loss, the lower one on a gain), rounded to the whole number: 0 means
   * under 1%, never "no change" (the renderer says which). No floor: the 0.15 kg floor it
   * replaces hid a 7% loss on a 2 kg cat (BRK-12). Null without `highBefore`.
   */
  pct: number | null
  /** The days back the story read, so the line says how far (CUL-3478: past 365 while a raised loss
   *  is open). Absent on a snapshot frozen before the field. */
  windowDays?: number
  /** The story's `within_noise` state: the ONLY state that carries the lane's noise caveat (WG-6). */
  withinNoise: boolean
}

export interface WeightSection {
  /** No weigh-ins anywhere ⇒ a designed logging-nudge empty state (spec §7.1), never a fabricated value. */
  isEmpty: boolean
  latest: { kg: number; lbs: number; date: string } | null
  /** In-window readings for the sparkline; null when the window has none. */
  trend: WeightTrendView | null
  /** The change as of the window's end, over the story's 12-month window. Null when nothing counted. */
  change: WeightChangeView | null
  /**
   * The change over the diet trial's evidence range only. Null without a trial or two counted
   * readings in it. Its `withinNoise` is NOT the lane's state (a day-bounded subset), so the
   * renderer never prints the noise caveat from it (adversarial pass 1).
   */
  trialChange: WeightChangeView | null
  /**
   * CUL-2511 — the change ACROSS the trial's start: the story's latest counted reading up to the
   * trial's evidence end, from the highest counted reading before it, kept only when that earlier
   * end falls before the trial began and the latest inside it. `trialChange` is bounded to the trial
   * span, so two readings straddling the start (Nyx: Jun 15 → Sep 16, about 15% down) reached no
   * trial sentence. Optional: a copy stored before it is unknown, never "none".
   */
  acrossTrialStart?: WeightChangeView | null
  /** In-window owner estimates: listed beside the block, never counted, plotted or used as the latest. */
  notCounted: Array<{ kg: number; lbs: number; day: string }>
}

/**
 * One food's captured protein exposure, as every render surface consumes it
 * (B-351 slice 5 — spec §9, gated by D10).
 *
 * THE WHOLE POINT OF `complete` IS THAT THE ARRAY CANNOT SPEAK FOR ITSELF.
 * `proteins: ['duck']` read off a real ingredient panel and `['duck']` typed from
 * the front of the bag are byte-identical, and the report is served under a
 * provenance line saying "as read from product labels" — so rendering the second
 * as a clean single-protein diet tells a vet a possibly-contaminated elimination
 * food is clean. That is reassurance-on-absence (`clinical-guardrails`) on the
 * surface with the highest consequence. `complete` is the ONLY licence to say
 * anything about what is NOT in a food; every other claim here is present-only.
 *
 * `offTrial` is likewise PRESENT-ONLY and never causal (Dr. Chen's §9 condition
 * 3): it names proteins that are in the food and are not the trial protein. It
 * asserts nothing about whether they caused anything, and an EMPTY `offTrial` is
 * never an all-clear — under `complete: false` it mostly means nobody read the
 * label.
 */
export interface ProteinSetView {
  /** Canonical, prominence-ordered, deduped. `[0]` is the primary (§9 condition 2). */
  proteins: string[]
  /** D10's gate. FALSE ⇒ no surface may claim this set is everything in the food. */
  complete: boolean
  /** Off-trial proteins present in THIS food, prominence-ordered. Empty when there
   *  is no active trial, no resolvable target protein, or none are present. */
  offTrial: string[]
  /**
   * CUL-1979 — where this set came from, so a protein claim promoted to page 1 names its
   * real source instead of a constant "read from the owner's photo of the label".
   * Optional for the fixture corpus; absent renders the neutral either-source wording,
   * never the photo line.
   */
  source?: ProteinSource
}


export interface DietSummary {
  /**
   * CUL-1979 — how many distinct foods fed in this window had their proteins read from a
   * label photo vs entered by the owner. The antigen tally pools every food fed, so its
   * provenance note is decided over this. Optional for the fixture corpus.
   */
  proteinSources?: { photo: number; owner: number }
  /**
   * The active trial's canonical target protein — the one key every `offTrial` on this
   * snapshot was computed against, resolved once (B-351 slice 5).
   *
   * NULL whenever the off-trial check is disabled: no active trial, or a trial food
   * whose main protein the owner never designated (or cleared). Null means SILENCE,
   * never an all-clear — a render must not conclude anything from an empty `offTrial`
   * when this is null, because nothing was compared.
   */
  trialTargetProtein: string | null
  /**
   * How `trialTargetProtein` was resolved (B-704 §7.4), so the report renders the
   * provenance a vet needs to weigh it: an OWNER's stated antigen ("owner-confirmed")
   * reads differently from the app's best guess off the label ("from the trial diet"),
   * and a mid-trial confirmation is disclosed ("protein confirmed day N").
   *
   * NULL exactly when `trialTargetProtein` is null (no protein resolved) — the two
   * travel together, so a null here is the same silence, never an all-clear (TG-2).
   * `confirmedDay` is the 1-based trial day the owner set/changed the protein when
   * `target_protein_set_at` falls AFTER day 1; null for a derived target, an owner set
   * at/before day 1, or a missing/unparseable set-at.
   *
   * OPTIONAL, unlike `trialTargetProtein` above: this is display-only provenance metadata
   * (no code path keys a decision off it), so it is additive. `buildSnapshot` always sets
   * it; an older fixture that omits it renders the identity without a provenance word —
   * the same graceful degradation as a null. `trialTargetProtein` stays required because
   * the off-trial naming is built on it.
   */
  trialProteinProvenance?: { source: TrialProteinSource; confirmedDay: number | null } | null
  /**
   * The target-vs-label tension (B-704 §6 / TG-3), when live: the owner stored a
   * protein and the trial food's own designated primary names a DIFFERENT one. A
   * TRIAL-LEVEL standing fact, rendered as one disclosure line — NEVER a per-feeding
   * flag, and it never changes a count or a feeding's classification (TG-1). Null/absent
   * when there is no tension (derived target, no stored value, or they agree). Optional
   * for the same reason as `trialProteinProvenance` — additive display metadata.
   */
  trialProteinMismatch?: { target: string; foodProtein: string; foodLabel: string | null } | null
  /**
   * The PROTEIN-SET VIEW of the trial this report describes — the half B-351's
   * off-trial marking is built on. Non-null exactly when `ReportSnapshot.trial` is:
   * they are two views of one selected trial and can never disagree about whether
   * there is one.
   *
   * NOT "the active trial" any more, despite what every reader used to assume: a
   * trial that ended inside the window still describes the report (§7's "a report
   * generated the day after completion still renders the trial section"). Read
   * `snapshot.trial.status` before writing anything present-tense about it.
   *
   * NO DAY MATH LIVES HERE. `daysElapsed` used to, and it was a second, unclamped
   * implementation of the counter — the exact shape B-421 spent a PR deleting from
   * the client. Day N, the target and the overrun all come from `snapshot.trial`.
   */
  /**
   * CUL-2581 (stopgap, wording and classification await a clinical ruling): the trial diet reads
   * as HYDROLYSED (its label, panel or protein keys say so), and these other foods list the same
   * protein source with nothing saying it is hydrolysed. The protein model keys the trial as plain
   * `chicken`, so a bowl of ordinary chicken beside a hydrolysed-chicken trial matched the target
   * and was never marked: the exposure that breaks such a trial went unsaid. Display only: no
   * count and no off-diet verdict moves on it. Null when the trial is not read as hydrolysed, or
   * its protein names no usable source. Optional: absent on an older snapshot.
   */
  hydrolysedTrial?: {
    /** The source the trial diet hydrolyses (`chicken`), as a canonical key. */
    protein: string
    /** Each other food listing that source intact, most-fed first; `feedings` is 0 for a bowl. */
    intactFoods: Array<{ foodLabel: string; kind: 'free_fed' | 'meal' | 'treat'; feedings: number }>
  } | null
  trial: {
    foodLabel: string | null
    primaryProtein: string | null
    startedAt: string
    targetDurationDays: number
    vetName: string | null
    /** The trial food's OWN set — shape ① (§8): the "duck" trial diet that also
     *  lists chicken. `offTrial` here is the trial diet contaminating itself. */
    proteinSet: ProteinSetView
  } | null
  /** Active free_choice arrangements → "Intake not directly observed" (B-040, verbatim in render). */
  freeFed: Array<{
    foodLabel: string | null
    primaryProtein: string | null
    activeFrom: string | null
    activeUntil: string | null
    proteinSet: ProteinSetView
    /** B-040: the bowl is shared with another pet, so a protein in it is available to
     *  this pet but not evidence this pet ate it. Reaches detection as a low
     *  attribution confidence; carried here so the RENDER can qualify a promoted
     *  claim too — an adversarial pass found the page-1 line asserting consumption
     *  from a communal bowl with its "intake not directly observed" caveat left a
     *  block below, on the very line a scanner stops before. */
    isShared: boolean
  }>
  intakeNotDirectlyObserved: boolean
  /**
   * MEALS-ONLY completion (treats + free-fed excluded, B-040). Null when no rated meals.
   *
   * The ratings feed the render's descriptive free-fed feeding line (R2-3), so a grazing cat's
   * discrete meals read "typically ate some" rather than a scary bare "0 of N fully eaten."
   * Descriptive texture, never a scored completion figure and never reassurance.
   *
   * RATED ONLY, and never the number of meals fed (CUL-1274). The meals logged are
   * `mealItems`' counts; this is the subset an owner rated, which on a record where rating
   * has lapsed is a handful of meals chosen because something went wrong.
   */
  mealCompletion: {
    ratedMeals: number
    finishedMeals: number
    rate: number
    /**
     * CUL-1978 — how many of the MOST RECENT rated meals, in a row, were not fully eaten.
     * `40 of 44` over a window whose last four meals were the four left reads as a dog who
     * eats fine; the run is what a vet acts on, so the page leads with it. Same predicate
     * as `finishedMeals` (`intakeRating === 'all'`), so the two never disagree. Optional
     * only for the fixture corpus: `buildSnapshot` always sets it.
     */
    recentNotFullyEatenRun?: number
    /** The ratings behind the figures, for `summariseIntake` — the one predicate both
     *  surfaces read. Replaces the pre-CUL-497 `intakeMode`, whose null could not tell a
     *  tie from an empty set. */
    intakeBreakdown: Array<{ rating: IntakeRating; count: number }>
  } | null
  /**
   * Grouped meal items (#7/#8) — the actual foods fed AS MEALS (e.g. a wet diet),
   * grouped by food item like Appendix B treats: label · protein · feeding count · date span ·
   * typical intake. Previously the rated meals were reduced to a bare count and their food
   * identity discarded before render, so a substantial wet diet was invisible in the diet picture
   * and the feeding line cited a non-existent appendix. Named in the diet history + itemised in
   * the meals appendix (E). Descriptive only — this does NOT touch the intake-decline engine.
   *
   * EVERY LOGGED MEAL, RATED OR NOT (CUL-1274). This list was built from the rated meals
   * alone, which was a small bias when owners rated three meals in four and became the
   * whole picture once rating lapsed: page 1, the diet history's "Meals logged" row and
   * appendix E each printed the rated subset as the meals fed, and a food fed only in
   * unrated meals was missing from the protein panel a vet scans for overlap. `count` is
   * the meals logged; `intakeBreakdown` holds the ratings that exist, so the unrated
   * remainder is `count` minus its sum, and is never read as eaten or as refused.
   */
  mealItems: Array<{
    foodLabel: string | null
    primaryProtein: string | null
    count: number
    firstDate: string | null
    lastDate: string | null
    /**
     * The last local day this food's intake was RECORDED (CUL-1274), null when never. Beside
     * `lastDate` it says whether the ratings are current: rating lapses, so on a real record
     * seven "ate it all" taps from the trial's first week can sit under three more weeks of
     * the same food fed unrated, and page 1 printed them as if they described today.
     */
    lastRatedDate: string | null
    /**
     * EVERY rating this food was given, with its count — not the mode (B-532).
     *
     * The mode field this note was written against is GONE (CUL-497); the warning is why.
     * A strict plurality can stand for as little as 51% of the
     * feedings and it SILENTLY DELETES the rest: the cold read hit a cat whose 38
     * feedings of a prescribed diet rendered one word, "Refused", while four "ate some"
     * meals — the only intake this animal took in nineteen days — had no cell on the
     * page. The report points three separate readers at this appendix "for the intake
     * ratings", so a column that can hide 49% of them is a circular dead end, not a
     * summary.
     *
     * Ordered along the intake scale (all → most → some → picked → refused), which is
     * how a clinician reads it, never by count — a count sort puts the modal rating
     * first and re-creates the impression the mode column gave.
     *
     * Its sum is the RATED meals of this food, which may be fewer than `count` or zero
     * (CUL-1274); an unrated meal adds nothing here.
     */
    intakeBreakdown: Array<{ rating: IntakeRating; count: number }>
    proteinSet: ProteinSetView
    /** CUL-3169 — a mixed bowl row's gaps (`proteinGapsOf`'s reasons). Absent on a single
     *  food's row and on a stored copy: the set's own `complete` speaks for it. */
    proteinGaps?: ProteinGap[]
    /** CUL-292 — decides WHICH incompleteness marker is true of this row, nothing else. */
    format: FoodFormat | null
    /** A MIXED BOWL row (CUL-2052): one row per composition, every share named. Its
     *  ratings are the bowl's and belong to neither food (§5.4). */
    mix?: MixRow
  }>
  treats: { count: number; distinctItems: number }
  /** The #1 diet-trial confounder, on its own line (B-102). */
  humanFood: { count: number; days: number; items: Array<{ date: string; label: string | null }> }
  /**
   * The WSAVA "Previous diet" row, DERIVED from the meals logged before the trial started
   * (CUL-851). Null when there is no trial, or when the pull held no pre-trial meal.
   *
   * The field itself is not captured — CUL-330 is that work and stays separate — but the
   * record answers the question anyway, and appendix B printed a hardcoded "Not recorded."
   * over a document whose own meal log showed what the pet ate every day up to the trial.
   * Rendered as a DERIVATION, never as an entered field: the appendix's sub-head promises
   * that uncaptured fields are marked rather than guessed, so the row has to say which it is.
   *
   * `firstDay` is the pull's floor, not the record's: the meal pull is a generous lookback,
   * so an older diet can sit behind it. Rendered as a span rather than a start, so nothing
   * here reads as "this is when the previous diet began".
   */
  previousDiet: {
    /** Distinct food labels, most-fed first. */
    labels: string[]
    /** Meals counted (foodType `meal` only — a treat is not the diet). */
    feedings: number
    /** Local day keys of the first and last pre-trial meal the pull could see. */
    firstDay: string
    lastDay: string
  } | null
  /**
   * The WSAVA "Food used to give medication" row (CUL-852) — null when no dose in the
   * window was logged as riding inside a food.
   *
   * `isMedicationVehicle` has existed since B-156, computed inside `buildDetectionInput`
   * from each dose's `pairedEventId` and reaching only the correlation engine. Appendix B
   * had no row for it, so a field the standard diet form asks for was computed on every
   * report and printed on none. It matters clinically because a pill vehicle is a food the
   * animal eats on a schedule the PRESCRIPTION sets, which is exactly the shape that breaks
   * an elimination trial without ever looking like a treat.
   */
  medicationVehicles: {
    /** Distinct food labels used to carry a dose, most-used first. */
    labels: string[]
    /** Feedings that carried a dose. */
    feedings: number
    /**
     * How many of those feedings the OFF-DIET member set already holds — i.e. how many
     * reach appendix C and the protein tally. Counted, never widened: membership is
     * decided by `confounderFeedings` and nowhere else, and this exists so the row can
     * SAY which, the way the oral-route disclosure names its own exclusion.
     */
    countedInTally: number
    /**
     * CUL-2509 — doses in this window given in food whose food the row cannot name (logged "in
     * food / a treat / a pill pocket" with no meal paired, or paired to no meal logged here). The
     * row then exists with `feedings: 0` when these are its only content. Optional on older copies.
     */
    unresolvedDoses?: number
    /**
     * CUL-2525 (cold read) — per vehicle food: its dosed feedings and the first and last of them,
     * so the row can place each vehicle against the trial's end (a chicken treat dosed after the
     * trial read as an in-trial exposure). Same labels and order as `labels`. Optional on older copies.
     */
    byFood?: Array<{ label: string; feedings: number; firstAt: string; lastAt: string }>
  } | null
}

export interface MedicationAdherence {
  regimenId: string
  drugName: string
  strength: string | null
  /** CUL-2770 — set only when the course was started from a call, texts or an email (and the
   *  vet contacts flag is on). Absent or null ⇒ no source line. */
  sourceContact?: ContactSource | null
  doseAmount: string | null
  route: string | null
  dosesPerDay: number | null
  scheduleNotes: string | null
  indication: string | null
  startedAt: string
  endedAt: string | null
  status: string
  isSupplement: boolean
  overlapsWindow: boolean
  /**
   * 'not_tracked' when the course has ZERO attributed dose events ANYWHERE in the record —
   * NEVER read as "compliant" (spec §4 trap).
   *
   * The basis changed with CUL-976, and widened rather than narrowed: it used to mean "zero doses
   * in the WINDOW", which reported a fully-dosed course as untracked whenever the report's window
   * happened to open after the dosing finished. The trap's intent is that silence must never read
   * as compliance, and that still holds by construction — a course with no dose ever still lands
   * here, and a course with doses outside the window states its count with its basis named rather
   * than claiming anything about the window. `windowDosesLogged === 0` is what the render reads to
   * say "no doses in this window"; it is a separate, weaker fact and is never an ending.
   */
  adherenceState: 'tracked' | 'not_tracked'
  elapsedDaysInWindow: number
  daysWithDose: number
  /**
   * The course's days inside the window, split three ways by PRECEDENCE (CUL-1550, PM ruling
   * (a′)) — see `partitionCourseDays`. Page 1 and Appendix D both state this split and nothing
   * else, so a ratio of given days never sits beside an unstated remainder.
   */
  courseDays: CourseDayPartition
  /**
   * The local days an ADMINISTERED dose (given | partial) was logged, ascending (B-532).
   *
   * Appendix D had a dose COUNT and no dose DATES, which on a derm trial is the difference
   * between an answerable question and an unanswerable one: two doses of an antipruritic in
   * the first week and two in the last week produce the same "4" against a symptom curve
   * they explain completely differently. The count told a vet how much; nothing on the page
   * told them when. Same population as `daysWithDose` — an unconfirmed dose is not an
   * administered one and does not put a date here (adversarial finding 4).
   */
  doseDays: string[]
  /**
   * ── The CANONICAL adherence claim (CUL-976) ──────────────────────────────────────────
   *
   * The report used to state adherence against `Math.round(dosesPerDay × elapsedDaysInWindow)` —
   * a denominator PRORATED to the report's own window, printed bare as "N of M doses" with
   * nothing saying M was a proration. That is how one document came to say "9 of 30" on page 5
   * and "28 of 28" on page 10 for the same drug, with the in-window denominator LARGER than the
   * whole prescription — a subset with a bigger denominator than its set, which is unexplainable
   * to a reader and reads as undertreated to a clinician who only gets to page 5.
   *
   * So there is now ONE denominator on this document, and it is the prescription: the course's
   * own `target_duration_doses`, or `doses_per_day × target_duration_days`, via the shared
   * `plannedDoses` (`lib/medicationHistory.ts`) that the §4.4 lifetime table already used. The
   * window surfaces state COUNTS and DATES and no second ratio — two ratios over one drug is the
   * shape that caused this (C-4: precedence is the only honest resolution, and the loser is
   * deleted rather than kept alongside).
   *
   * `prescribedDoses` is null for an ongoing / PRN / target-less course. That is not a gap to
   * fill with the old proration: there is no prescription to divide by, so the report states the
   * count alone. Where the record cannot settle a question, the page does not answer it.
   */
  prescribedDoses: number | null
  /** Administered (given + partial) across the WHOLE record — the canonical claim's numerator. */
  lifetimeDosesLogged: number
  /**
   * CUL-2480 instance 3: the PARTIAL doses among `lifetimeDosesLogged`, across the whole record, so a
   * course whose partials all fall outside this window still says how many of its doses were
   * partial. Optional: a snapshot frozen before it existed falls back to the window's count.
   */
  lifetimePartialDoses?: number
  /**
   * The first and last local day an ADMINISTERED dose (given | partial) was logged, across the
   * WHOLE record — the dosing span (CUL-994 Part 2). ONE population for both ends, and the same
   * population as `lifetimeDosesLogged` beside it: the gap sentence the render prints from these
   * can never take its start from administered rows and its end from any row, which is the C-37
   * asymmetry R-2's second review found ("Dosed Jul 17 – Jul 27" over one administered dose and
   * twenty refusals). Null when nothing was administered. Record-scoped, not window-scoped, so a
   * window that truncates a course cannot manufacture a gap.
   */
  lifetimeFirstDoseDay: string | null
  lifetimeLastDoseDay: string | null
  /**
   * How many DISTINCT local days carry an administered dose across the whole record — the
   * density the span alone cannot carry (CUL-994 Part 2, adversarial round 3): a first and a
   * last date read as a continuous range, and ten dosing days with a nineteen-day hole between
   * them printed as a 29-day span. Same population and same writer as the two endpoints.
   */
  lifetimeDoseDayCount: number
  /** Administered doses inside the report window. A count, never a ratio's numerator. */
  windowDosesLogged: number
  /**
   * EVERY dose event inside the window — administered, missed, refused and unconfirmed alike.
   *
   * Distinct from `windowDosesLogged` because "nothing was administered" and "nothing was logged"
   * are different facts and the second is the stronger claim. A window holding two refusals has
   * `windowDosesLogged === 0`, and reporting that as "no doses logged" would both contradict
   * itself (the refusals print in the same sentence) and bury the most clinically loaded rows on
   * the page under a phrase that reads as nothing-to-see.
   */
  windowDosesTotal: number
  /**
   * Whether the owner ENDED this course (H1: `status` completed/stopped) — the same register the
   * §4.4 table's `ended` reads, from the same derivation, so a course that merely went quiet can
   * never be read as finished. `statesPrescriptionRatio` switches on it: a delivered-vs-planned
   * ratio is a retrospective fact, and mid-course it reads as a countdown (B-618 D7).
   */
  courseEnded: boolean
  givenDoses: number
  partialDoses: number
  missedDoses: number
  refusedDoses: number
  /** Unconfirmed ≠ missed ≠ refused (adherence null) — kept distinct (spec §4). */
  unconfirmedDoses: number
  /**
   * CUL-2529 instance 5 — WHERE THE PARTIAL DOSES WENT, AND WHAT IS KNOWN OF THAT MEAL'S INTAKE.
   * Over the whole record, the same population as `lifetimePartialDoses`. Nyx's prednisolone read
   * "15 of 15 given, 11 partial" with nothing joining a dose to the meal it rode in, whose intake was
   * unrecorded on 65 of 66 meals: in a cat losing weight, repeated partial doses may mean she is not
   * finishing the dosed food, and the page could not say. Optional and additive: a stored copy
   * without it renders nothing new (never a zero).
   */
  partialDoseVehicles?: PartialDoseVehicles
}

/** CUL-2529 — the partial doses of one course, sorted by what carried them. Counts partition `partial`. */
/** CUL-2529 — one rated feeding that carried the trial diet (`trialDietRatings`). */
export interface TrialDietRating {
  eventId: string
  occurredAt: string
  foodLabel: string | null
  intakeRating: IntakeRating
  isTreat: boolean
}

export interface PartialDoseVehicles {
  partial: number
  /** Logged as given inside a meal or treat this report read. */
  inMeal: number
  /** Of `inMeal`: the meal's intake rating, each with its count, worst first; unrated counted apart. */
  rated: Array<{ rating: IntakeRating; n: number }>
  unrated: number
  /** Paired to an event this report did not read (deleted, or before its lookback). */
  pairedUnread: number
  /** Not paired to any meal or treat. */
  notPaired: number
}

export interface EstablishedCorrelation {
  symptomType: SymptomType
  /** Owner/vet-facing LABEL — one protein, or a joint cluster named together
   *  ("chicken and duck"). Never a representative member (B-351 slice 6). */
  protein: string
  /** The candidate's protein cluster, ascending. Length ≥2 ⟺ the engine could not
   *  separate the members; the report must say so rather than let a vet read a joint
   *  candidate as two independently-implicated antigens. Optional so a signal row
   *  cached before slice 6 still renders. */
  proteins?: string[]
  matchedPairs: number
  caseExposed: number
  controlExposed: number
  riskDifference: number
  pValue: number
  symptomEventCount: number
  correlationWindowHours: number
}

/**
 * The §3.8 associational vomit-timing finding(s), extracted from the shared detection engine. A
 * discriminated union on `kind` so each variant's `detail` narrows by the tag (the lanes carry
 * different evidence). ⑤ `postprandial_timing` (≤30 min after eating) and its Signals v2 mirror
 * `empty_stomach_timing` (L1 — ≥`longGapHours` after eating) both render; a same-symptom ⑤+L1 pair
 * arrives already merged as `timing_story` (CUL-564 — the merged card the report would otherwise
 * silently drop). ⑥ `timeofday_clustering` is extracted but NOT rendered (see `timingLine`); L2
 * `trial_response` + L4 `gap_shortening` are deliberately not surfaced on the report (see
 * `runDetection`). All four are associational/band-named only — never a syndrome name, never cause.
 */
export type TimingFinding =
  | {
      kind: 'postprandial_timing'
      symptomType: SymptomType
      windowDays: number
      detail: { rapidCount: number; eligibleCount: number; totalEpisodes: number; rapidWindowMinutes: number; medianMinutesSinceFeeding: number }
    }
  | {
      kind: 'timeofday_clustering'
      symptomType: SymptomType
      windowDays: number
      detail: { clusterStartLocalHour: number; clusterWindowHours: number; clusterCount: number; eligibleCount: number; totalEpisodes: number; timezone: string }
    }
  | {
      kind: 'empty_stomach_timing'
      symptomType: SymptomType
      windowDays: number
      detail: { longCount: number; eligibleCount: number; totalEpisodes: number; longGapHours: number; medianHoursSinceFeeding: number }
    }
  | {
      kind: 'timing_story'
      symptomType: SymptomType
      windowDays: number
      detail: {
        rapidCount: number
        longCount: number
        eligibleCount: number
        totalEpisodes: number
        rapidWindowMinutes: number
        longGapHours: number
        medianMinutesSinceFeeding: number
        medianHoursSinceFeeding: number
      }
    }

export interface CorrelationSummary {
  /** `Established`-tier: the only tier the report states as a finding (spec §8.5). */
  established: EstablishedCorrelation[]
  /**
   * CUL-1978 — `Early`-tier correlations over the same window. Not a finding: the null line
   * names them, with their counts and "short of the established threshold, so not confirmed", because "no food reached
   * the established threshold" alone read as a negative over a record whose beef weeks
   * mirrored its vomit weeks. Optional for the fixture corpus; `buildSnapshot` always sets it.
   */
  early?: EstablishedCorrelation[]
  hasEstablished: boolean
  /** Honest "no established threshold over this window" state when established is empty. */
  noThreshold: boolean
  /** The dominant staple that washes out (from the reused staple-washout diagnostic) — for the honest "X is in most of what the pet eats". */
  stapleProtein: string | null
  /** The §3.8 "associational timing finding" (descriptive lanes ⑤/⑥). */
  timing: TimingFinding[]
}

/**
 * `diet_allowed` (R-14, CUL-291) is a MID-TRIAL change to the trial's allowed set — a food the
 * vet permitted after the trial started. It is a diet change by the chart legend's own
 * definition, and the cold read's sharpest case: a chicken-bearing treat entered the allowed
 * list on Jun 8 and was fed 25 times, while the chart drew nothing and "Reading the trend"
 * still said two changes overlapped. It is its own kind rather than a second `diet_trial`
 * because the label differs — "the trial diet (Greenies)" would be a false sentence about a
 * treat — and because the chart's face says `diet added`, never `diet start`.
 */
export type InterventionKind = 'diet_trial' | 'medication' | 'supplement' | 'free_fed' | 'diet_allowed' | 'new_food'

export interface ConcurrentChange {
  kind: InterventionKind
  label: string
  /** `new_food` only (CUL-2512): the distinct local days in this window the food was logged as fed. */
  fedDays?: number
  /**
   * CUL-2509 — BUILDER-WRITTEN PROVENANCE on a medication / supplement row: true when it came from
   * an ad-hoc dose group, false from a regimen; absent on other kinds and on older copies.
   */
  adHoc?: boolean
  itemId?: string | null
  /**
   * RENDER-LAYER ONLY, never written by the builder (CUL-2440). Set by `withRecordOverlaps`
   * (medicationFacts.ts) on an ad-hoc drug whose record reaches before this window: `startDate`
   * is then the first dose IN the window, and this is the earliest one on record.
   */
  recordStart?: { firstDoseDay: string; atHistoryFloor: boolean }
  /** The intervention's start date; NULL when a standing arrangement's start was never recorded (a free-fed bowl "always down") — rendered "ongoing (start not recorded)". */
  startDate: string | null
  /** The 7-day bucket index where this intervention started (the dashed marker, §3.5); null if it started outside the window (a standing confounder gets no marker). */
  bucketIndex: number | null
  /**
   * True when the intervention STARTED before the window but is active within it — a
   * STANDING confounder (e.g. a steroid begun before the report range, running throughout).
   * It carries no chart marker (there is no start point in-window) but MUST still be named in
   * the "Reading the trend" note; otherwise a drug that suppresses the very signs the trial
   * measures is invisible and the diet silently takes its credit — spec §4/B-117, the
   * single highest-consequence misread. false ⇒ the intervention started inside the window.
   */
  ongoing: boolean
  /**
   * The end date IF the intervention STOPPED strictly before the window end (a trial completed
   * mid-window, a course that ended). NULL ⇒ still active at the window end. Without it a
   * pre-window drug that stopped mid-window rendered a false present-tense "ongoing since …"
   * (adversarial finding) — the note must say "until <date>" instead.
   */
  endInWindow: string | null
  /**
   * The 7-day bucket index where this intervention STOPPED (the stop marker, §3.5) — non-null
   * exactly when `endInWindow` is, and derived from the SAME `bucketIndexOfDay` closure that
   * places `bucketIndex`. R-14 (CUL-291): the chart needs a bucket and `endInWindow` is a date,
   * so the alternative was re-deriving the bucket in the renderer off `bucketStartDates`. That
   * is a second answer to a question the report already answered, and the two can only be
   * argued equal — this way they are the same call.
   */
  endBucketIndex: number | null
  /**
   * Did the OWNER declare this end, or did the logging merely stop? (R-14 adversarial finding,
   * the highest-severity one this change turned up.)
   *
   * An ad-hoc course has no regimen row, so its span is derived from doses and its end is
   * `UnlinkedMedicationGroup.lastDate` — "the latest dose in window", a LOGGING fact over rows
   * that include refusals. An owner who keeps giving a drug and stops logging it produces the
   * same value as one who stopped the drug. §4.4's H1 invariant already refuses to let silence
   * fill that field — *"a course shown with no end date is one whose end the owner never
   * recorded, not one still under way"* — and R-14's first cut would have drawn `med stop ·
   * May 20` for a drug still on board, in the most-read element on the page, contradicting the
   * lifetime table over the same dose rows on the same document.
   *
   * So the chart draws a stop only where this is true, and `changeTiming` says "last dose
   * logged" rather than "stopped" where it is false. False is not "still running" either — it
   * is "the record does not say", which is why the date is still printed.
   */
  endIsDeclared: boolean
}

/**
 * THE change predicate — "did this intervention transition inside the window?" (R-14, CUL-291).
 *
 * One function, three surfaces: the trend chart's marker set, the marker legend's gate, and
 * "Reading the trend"'s `N changes overlap this window` count. They disagreed before this
 * existed, and the disagreement was visible on the page: a drug that started before the window
 * and stopped inside it was counted as a change in the prose and drawn by nothing, so a vet
 * comparing the sentence to the chart found one more change than the chart had marks for.
 *
 * Because the count and the drawing now switch on the same call, inverting it reds both guards
 * (C-4). Its complement is exactly the STANDING set — present across the window with no dated
 * transition — which is why `readingTheTrend` can split on this one predicate rather than two
 * filters that have to be kept each other's negation by hand.
 */
export function isWindowChange(c: ConcurrentChange): boolean {
  return !c.ongoing || c.endInWindow !== null
}

/**
 * Does this change draw a STOP glyph? An in-window end the owner DECLARED (R-14).
 *
 * Deliberately narrower than `isWindowChange`: a dose-derived end is a real dated fact and
 * belongs in the prose with an honest verb, but it is not an ending, and a glyph cannot hedge.
 * A change with an undeclared end is still a change — it just draws only its start.
 */
export function drawsStopMark(c: ConcurrentChange): boolean {
  return c.endBucketIndex !== null && c.endInWindow !== null && c.endIsDeclared
}

export interface SymptomLogPhenotype {
  /** Which analyzed incident type this phenotype describes — selects the field subset the renderer shows. */
  kind: 'vomit' | 'stool'
  status: string
  contentsCategory: VomitContentCategory | null
  consistency: string | null
  colour: string | null
  bloodPresent: 'fresh_red' | 'coffee_ground' | null // vomit blood, PRESENT-only; null when not present or not assessed
  /** PRESENT-only: true when foreign material was seen; null on absence/uncertainty (never a positive "no", §5.9). */
  foreignPresent: boolean | null
  foreignNote: string | null
  // Stool fields (migration 034); null on a vomit phenotype. Same present-only discipline.
  /** Bristol Stool Scale type key (stool_consistency); null when not a legible read. */
  bristol: string | null
  /** stool_colour enum; null when not a legible read. */
  stoolColour: string | null
  /** PRESENT-only stool blood: 'fresh_red' (haematochezia) / 'dark_tarry' (melena) / 'unread' (present, subtype unread); null on absence/uncertainty. */
  stoolBlood: 'fresh_red' | 'dark_tarry' | 'unread' | null
  /** PRESENT-only: true when mucus was seen; null on absence/uncertainty. Monitor-tier (D5), never an escalation. */
  mucusPresent: boolean | null
  /** edited_at present ⇒ owner-reviewed; else raw AI (owner-reviewable). */
  edited: boolean
}

export interface SymptomLogEntry {
  eventId: string
  type: string
  /**
   * This incident was photographed and READ, and the owner has since removed the photo
   * (CUL-634). The row still carries its full photo findings — the analysis outlives the
   * image — so without the marker the appendix showed a complete read beside an appendix
   * that said one photo was gone, and named neither.
   */
  photoRemoved: boolean
  /**
   * CUL-2442: a photo is attached to this incident (any member of a de-duplicated bout). With no
   * read on record the row says "no photo" or "photo attached, no read on record" in words, never
   * a dash. Optional: absent on an older snapshot, where the row cannot tell and says so.
   */
  photoAttached?: boolean
  occurredAt: string
  occurredAtConfidence: OccurredAtConfidence | null
  occurredAtEarliest: string | null
  occurredAtLatest: string | null
  loggedAt: string
  /** Owner-reported 1–5; NULL renders BLANK — never invented, never averaged (§5.5). */
  severity: number | null
  notes: string | null
  /** How many raw logs collapsed into this incident (§5.11 transparency; 1 = no duplicate). */
  dupCount: number
  phenotype: SymptomLogPhenotype | null
}

export interface ConfounderExposure {
  eventId: string
  occurredAt: string
  dayKey: string | null
  foodLabel: string | null
  primaryProtein: string | null
  format: FoodFormat | null
  foodType: 'meal' | 'treat' | 'other' | null
  note: string | null
  /** The full captured set for this feeding's food (B-351 slice 5). `primaryProtein`
   *  above is unchanged and still `proteinSet.proteins[0]`'s stored spelling. */
  proteinSet: ProteinSetView
  /**
   * Which §5.3 rung classified this feeding off-diet, when the set is TRIAL-DERIVED.
   * Null on a heuristic (no-trial) report, where "off-diet" means treat-or-human-food
   * and there is no rung to name.
   *
   * `unrecognised` is the MODAL case on a real library, not the edge case: most foods
   * carry no captured protein panel, so "not recognised as trial food" is what a vet
   * will read most often — and it must never render as a contaminant assertion.
   *
   * OPTIONAL, like every other field added to a public input/snapshot shape here: an
   * absent value degrades to "heuristic report", which is the pre-PR-7 behaviour and
   * the safe direction — it can only ever withhold a trial-specific claim, never
   * invent one.
   */
  rung?: 'derived_protein' | 'unrecognised' | null
  /** D-B — the unsanctioned proteins this feeding carried. Empty is NOT an all-clear:
   *  a dark protein arm records the feeding and loses only the attribution. */
  antigens?: string[]
  /** A symptom was logged inside the species' forward challenge window after this
   *  feeding. TIMING ONLY — never a cause, never an attribution (see `TrialExposure`). */
  symptomInChallengeWindow?: boolean
  /** The food's ingredient panel WAS captured, so a rung-3 verdict means "read, and
   *  nothing in it is outside the trial diet" rather than "we never looked". */
  panelWasRead?: boolean
  /** CUL-2814 (QUIET) — every off-diet food in this feeding has a COMPLETE protein set on file
   *  (`mayClaimCompleteProteinSet`: a captured ingredient list read with confidence), and a mixed
   *  bowl's record holds all of its foods. `panelWasRead` is only "some protein is on file", which a
   *  product name or an owner's typing satisfies; appendix C's "its label carries nothing the trial
   *  diet does not" needs this too. Absent counts as NOT complete. */
  labelComplete?: boolean
  /** B-529/R7(c) — the antigen arm was consulted for this feeding. Absent on a
   *  heuristic (non-trial) report, where there is no arm to be dark. */
  attributionChecked?: boolean
  /** This same food became permitted on a LATER date, so the row is here because the
   *  feeding predates permission — the reason that outranks the rung. */
  permittedLaterFrom?: string | null
  /** A mixed bowl whose foods were edited more than 24h after the meal: the day of the
   *  edit (CUL-2052, §7.3). The record changed after the fact, so the row says when. */
  editedOn?: string | null
  /** A mixed bowl's recorded intake (the bowl's, never a food's); null when unrated.
   *  Absent on a plain feeding. */
  bowlIntake?: IntakeRating | null
  /**
   * CUL-3108 (QUIET) — WHY `proteinSet.complete` is false, so every reader (the Protein cell,
   * the floor counts, the Why column) asks one field instead of re-deriving it from the foods
   * the row names. `unread`: a named food's ingredient list was never captured. `no_protein`:
   * a named food has no protein on file at all (CUL-2816: "beyond the one on the front of the
   * pack" is false of it). `missing_food`: a mixed bowl whose record lacks one of its foods, so
   * that food's proteins are unknown however well the named ones were read. Empty iff
   * complete. Absent on a stored copy: read as `complete ? [] : ['unread']`, the old meaning.
   */
  proteinGaps?: ProteinGap[]
}

export type ProteinGap = 'unread' | 'no_protein' | 'missing_food'

/** A food's own gap, from its protein view: nothing on file, or a list not read. */
function viewGaps(v: ProteinSetView): ProteinGap[] {
  if (v.complete) return []
  return [v.proteins.length === 0 ? 'no_protein' : 'unread']
}

/** The gaps a row carries, with a stored copy's absent field read as the old meaning. */
export function proteinGapsOf(c: Pick<ConfounderExposure, 'proteinGaps' | 'proteinSet'>): ProteinGap[] {
  return c.proteinGaps ?? (c.proteinSet.complete ? [] : ['unread'])
}

/**
 * B-213 — one rated meal, for the recent-meals intake appendix. Populated ONLY when an
 * intake-decline flag is present (the traceability the cold-read asked for: the page-1
 * intake figures — "declined N of last M", the last full meal — must trace to real meal
 * rows). Raw ratings only; no derived "below baseline" verdict (two co-firing findings can
 * carry different baselines, and the vet reads the decline directly from the ratings).
 */
export interface IntakeFlagTrialMeals {
  trialDietUnfinished: Array<{ occurredAt: string; intakeRating: IntakeRating }>
  otherInTrial: number
  afterTrialUnfinished: number
}

export interface IntakeLogEntry {
  eventId: string
  occurredAt: string
  foodLabel: string | null
  intakeRating: IntakeRating
  /**
   * True for the page-1 anchor — the most recent fully-eaten meal (the same meal detection.ts
   * anchors `lastFullMealIso` on). Render tags this row "last full meal" so the page-1 "how long
   * off food" number always points at a VISIBLE row (adversarial finding: the anchor can predate
   * the 40 most-recent meals in a chronic-inappetence case).
   */
  isLastFullMeal: boolean
  /**
   * CUL-1086 — a rating of a currently free-fed food in the flag population: listed so the vet
   * sees it (a bowl "ate it all" after the anchor is theirs to weigh), not counted by the flag,
   * never the anchor, and left out of page 1's recent-meals trajectory.
   */
  notCountedFreeFed: boolean
  /**
   * CUL-2568: a free-fed bowl's rating in EITHER scope (`notCountedFreeFed` is the flag scope's
   * marker only). `mealCompletion.recentNotFullyEatenRun` skips a bowl's "ate it all" (and only
   * that), so a reader indexing the log against the run skips those rows too. Absent on an older
   * snapshot (read as false).
   */
  freeFed?: boolean
  /**
   * True when this row is the anchor PINNED back in past the most-recent cap (it is older than
   * every other shown row, with omitted meals between). Render draws an "earlier meals omitted"
   * break before it so it never reads as contiguous with the recent rows.
   */
  pinned: boolean
}

export interface Provenance {
  ownerReported: true
  totalSymptomIncidents: number
  /** Count of in-window symptom incidents whose time is estimated/windowed (B-010) — a limitation disclosed on the report. */
  estimatedOrWindowCount: number
  deletedExcluded: true
  /** Appendix A — every in-window symptom incident, occurred-vs-logged, with per-event phenotype. */
  symptomLog: SymptomLogEntry[]
  /**
   * In-window observations the owner logged as `other` (R-15 brief 7(b), PM-ruled 2026-09-16).
   *
   * `REPORT_SYMPTOM_TYPES` is an allow-list of eight leaves and `other` is not among them, so
   * such a row reaches no count, no chart and no appendix — while Appendix A's preamble claims
   * "every symptom event in the window". On the PM's own record, the day before a real
   * appointment, that silently dropped two dated rows naming the ear ("Tipping ear down",
   * "Shaking her head"), which is the sign a clinician most wants because it separates otitis
   * from general pruritus.
   *
   * A COUNT, AND ONLY A COUNT. The ruling was (c) with (b): the owner is told at Send so the
   * cause is fixed, and the vet is told the record is wider than the page. The notes
   * themselves are un-normalised owner text of unknown clinical quality — promoting them into
   * the clinical artifact is CUL-848's question and was explicitly not what was ruled.
   */
  uncategorisedObservations: number
  /**
   * B-213 — rated meals for the intake appendix, most-recent-first. Capped; older rated meals
   * beyond the cap are counted in intakeLogHiddenOlder, never silently dropped.
   *
   * NO LONGER GATED ON THE INTAKE-DECLINE FLAG (B-532). It used to be, with the rationale
   * "no meal dump when there's no intake concern" — and that rationale is right about a
   * calm record and wrong about the one the cold read failed on. Three separate strings
   * send the reader here for the ratings (the `trial_diet_refusal` safety row, the trial
   * block's refusal sentence, and the legend's own "read the intake recorded against each food in appendix E"),
   * and NONE of them is gated on `intake_decline` — `detectIntakeDecline` is a RELATIVE
   * detector, so a diet refused from day 1 is uniformly low and never fires it. The result
   * was a circular dead end on a chronically vomiting cat: page 1 pointed at an appendix
   * that held one word.
   *
   * `intakeLogScope` says which population is listed, so the appendix can caption itself
   * honestly instead of always claiming to be "the meals behind the reduced-intake flag".
   */
  intakeLog: IntakeLogEntry[]
  /** Count of in-window rated meals older than the intakeLog cap (disclosed, never a silent truncation). */
  intakeLogHiddenOlder: number
  /**
   * CUL-1086 — in-window ratings of a currently free-fed food in the `intake_flag` population,
   * which the detector does not count (§11 #6). They stay listed, marked `notCountedFreeFed`;
   * this count is what page 1's flag and the list's note say. Always 0 for the other scopes,
   * which do not claim to be the detector's input.
   */
  intakeLogFreeFedExcluded: number
  /**
   * CUL-1086 — of those, the ones logged AFTER page 1's last full meal: inside the gap page 1
   * states, which a vet weighs (cold read r2). Counted over every bowl row, never the shown
   * ones, so a cap cannot shrink it (C-3). 0 without an anchor or outside the flag scope.
   */
  intakeLogFreeFedAfterAnchor: number
  /**
   * WHICH meals `intakeLog` holds — never inferred from its contents:
   *   • `intake_flag`   — every rated meal (most recent first), because the page-1 decline
   *                       figures need their meal-by-meal home and the last-full-meal anchor
   *                       has to be visible even when it predates the cap.
   *   • `unfinished`    — the rated meals that were NOT fully eaten. No flag fired, so there
   *                       is no page-1 figure to trace; what the report points at is the
   *                       ratings themselves, and a list of "ate it all" rows buries them.
   *   • `null`          — nothing rated below "all", so there is nothing to itemise.
   */
  intakeLogScope: 'intake_flag' | 'unfinished' | null
  /**
   * CUL-2479 — the intake flag's meals against the trial, counted over EVERY meal the flag counted
   * after its last-full-meal anchor (never the capped list above): the trial diet's unfinished
   * ratings inside the trial span, oldest first; the other in-trial rated meals; and the unfinished
   * rated meals after the trial ended. Null when the flag did not fire or there is no trial; absent
   * on a stored copy from before it (read as unknown).
   */
  intakeFlagTrialMeals?: IntakeFlagTrialMeals | null
  /**
   * CUL-2529 instance 7 — every RATED feeding that carried the trial diet, treats included, oldest
   * first: the Diet-not-eaten flag's population, listed. The flag read "2 of 4 rated feedings …
   * between Sep 21 and Oct 8" while appendix E (meals only) held two trial-diet ratings and nothing
   * on Oct 8, so two of the four appeared nowhere. Optional: absent on a stored copy, and the
   * appendix then prints nothing new.
   */
  trialDietRatings?: TrialDietRating[]
  /** Appendix B — off-diet exposures (treats + human food). */
  confounders: ConfounderExposure[]
  /**
   * CUL-3119 (QUIET) — mixed bowls whose record lacks a food and that are NOT in `confounders`
   * (no visible food qualifies): an unknown exposure. Listed by appendix C on its own line, never
   * in the tally or the off-diet count. Under a classified trial, the trial block's own list; off
   * one, every incomplete bowl the heuristic left out. Absent reads as empty.
   */
  unknownExposureBowls?: UnknownExposureBowl[]
  /**
   * Protein tally over non-meal feedings (the poultry-antigen reconciliation, appendix B),
   * keyed by the CANONICAL protein (lib/protein.ts) so one real protein never fragments
   * across case/qualifier variants and junk sentinels ("null") never print as proteins.
   */
  proteinExposureTally: Record<string, number>
  /** Feedings with no usable protein (junk sentinel or nothing recorded) — disclosed in appendix B, never silently dropped (§5.1). */
  proteinUnknownCount: number
  /** Appendix C context — active/monitored conditions. */
  conditions: Array<{ name: string; status: string; diagnosedAt: string | null }>
}

export interface AtAGlance {
  primarySymptom: { type: ReportSymptomType; count: number } | null
  totalSymptomIncidents: number
  windowDays: number
  loggedDays: number
  /**
   * Distinct in-window days carrying a symptom of ANY type — the union, not the
   * per-type maximum. Appendix C's dagger footnote discloses its own base rate, and it
   * was reading `max(symptomDays)` over the per-type aggregates: on a record with 16
   * itching days plus one separate loose-stool day it printed "16 of 46" where the
   * marker itself fires on any symptom, so the footnote understated the denominator and
   * made the marker look more discriminating than it is — inside the footnote whose
   * whole purpose is to admit that it is not (cold read round 5).
   */
  anySymptomDays: number
  /**
   * §5.1 COVERAGE numerator for the trial: distinct local days in the overlap range
   * carrying ≥1 logged NON-TREAT feeding. Null when no trial describes this report.
   *
   * Its denominator is `ReportSnapshot.trial.coverage.daysElapsed`, NOT the window
   * length and NOT the trial length — v0.9 computed a window-scoped numerator over a
   * trial-scoped denominator, so a well-logged 8-week trial with a week-4 recheck
   * rendered "27 / 56". Both sides now come from `computeTrialFacts` over one range.
   *
   * TREATS ARE EXCLUDED, which is not a detail: on live data 82% of feedings are
   * treats and 15.7% of covered days are treat-only, so a "days with food logged"
   * count is clearable entirely by treat data.
   */
  trialDaysLogged: number | null
  weightState: 'trend' | 'single' | 'empty'
  // ── R2-2: the no-trial / symptom-monitoring At-a-glance tile set inputs ──────────
  // (round-2 design PR, B-221). These derive the shape-conditional tiles the render
  // shows when there is NO active trial: episodes-since-onset, trajectory, and the
  // adversarial-gated days-since-last-episode tile (which must never read as recovery).
  /** Local days from the PRIMARY symptom's first onset → window end (inclusive). Null when no symptom. */
  sinceOnsetDays: number | null
  /**
   * Local days from the most recent episode of ANY symptom type → window end (0 = today). Null when
   * no symptom. Across-all (not primary-only) so the generic "most recent episode" tile can never
   * overstate a symptom-free stretch by ignoring a more-recent secondary symptom (adversarial fix).
   */
  daysSinceLastEpisode: number | null
  /**
   * Logged days strictly AFTER the last episode day, through the window end — the adversarial
   * guard behind the days-since tile: a long gap over sparsely-logged days is a LOGGING gap,
   * not a recovery, so the render co-locates this coverage rather than let "N days since" read
   * as improvement. Null when there is no primary symptom.
   */
  loggedDaysSinceLastEpisode: number | null
  /**
   * Logged days (any event) in the FIRST vs SECOND half of the window, over the SAME day-exact
   * partition as `SymptomAggregate.trendHalves` (B-532 — previously a bucket midpoint, which the
   * delta also used but which halved nothing). The unlogged-early-window caveat (R2-6): a
   * "2 → 20" acceleration over an unlogged early window is an artifact, so the render caveats
   * the trajectory when the first half is sparsely logged; its mirror (a FALL over an unlogged
   * late window — an artefactual improvement) is the more dangerous direction and is caveated
   * too. On an odd-length window the middle day is in neither count, matching the delta.
   */
  firstHalfLoggedDays: number
  secondHalfLoggedDays: number
  /**
   * The UNLOGGED TAIL (CUL-2101): local days after the last day with ANY log, through the window
   * end; the whole window when nothing was logged. A recency or count claim that spans this stretch
   * reads the silence as quiet days ("most recent 10 days ago" over seven days nobody logged), so
   * the render names it where each such claim is printed, from at least `UNLOGGED_TAIL_MIN_DAYS`.
   * Same `loggedDayNums` as `loggedDays`, so the tail can never disagree with "N of M days logged".
   * Required, not optional: a fixture that omits it would silently claim a fully logged window.
   */
  unloggedTailDays: number
  /** The last local day with any log in the window ('YYYY-MM-DD'), null when nothing was logged.
   *  The render names the tail by this DATE, which no window or lookback can overstate (C-19). */
  lastLoggedDate: string | null
  /**
   * THE RECORD EDGE (CUL-2283, VR2-2; v2 spec §5.3 reuses this field). Everything above is measured
   * to the WINDOW END, which on a hand-picked window can sit weeks before the day the report is
   * made: Mira's owner picks Jun 1 to Jun 19 on Jul 2, nothing was logged after Jun 19, and the page
   * read "19 of 19 days logged" with the thirteen silent days of a cat refusing food nowhere on it.
   * This measures the record's own silence to the REPORT DATE, whatever the window.
   * Required, not optional: a fixture that omits it would silently claim a record logged to today.
   */
  recordEdge: RecordEdge
}

export interface RecordEdge {
  /** The local calendar day the report was generated ('YYYY-MM-DD'). */
  reportDate: string
  /**
   * The newest local day with an entry of ANY kind, on or before the report date, read across the
   * whole pull (not the window). Same population as `loggedDays` (deduped, looks excluded, CUL-891),
   * so the edge can never disagree with "N of M days logged". A row dated after the report date is
   * not counted: leaving it out can only make the stated silence longer, never shorter.
   * null when the pull holds no dateable entry at all.
   */
  lastEntryDate: string | null
  /** Report date minus `lastEntryDate`, in local days; null with it. */
  lastEntryDaysBeforeReport: number | null
  /** Report date minus the window end, in local days; 0 on every window that runs to the report date. */
  windowEndDaysBeforeReport: number
  /**
   * Entries of any kind on local days after the window end, through the report date. Rows dated
   * after the report are kept apart (`futureDated*`, below): one such row may not turn "nothing
   * logged after Jun 12" into "1 entry after it" (adversarial pass 2, R3).
   */
  afterWindowEntries: number
  /** Of those, the symptom entries (`REPORT_SYMPTOM_TYPES`). A meal logged as refused is NOT one. */
  afterWindowSymptomEntries: number
  /**
   * Of those, the meals; the rated ones not finished (any rating but 'all'); of THOSE the refused;
   * and the meals with no rating. Adversarial pass 1: a cat eating in a hand-picked window and
   * refusing 42 meals after it read "42 entries, none of them a symptom entry" beside "20 of 20
   * fully eaten". Pass 2: without the unrated count, "1 not finished" of 11 meals read as 10 eaten.
   * Intake is not preference; the refusal is the accusing number, counted wherever symptoms are.
   */
  afterWindowMeals: number
  afterWindowMealsNotFinished: number
  afterWindowMealsRefused: number
  afterWindowMealsUnrated: number
  /**
   * Of those, the owner's free observations ('other', "What did you notice?"): in none of the
   * report's symptom counts, so "none is a symptom entry" alone read as "nothing clinical" over a
   * logged collapse (adversarial pass 3). The in-window twin is `uncategorisedObservations`.
   */
  afterWindowObservations: number
  /** Doses after the window recorded missed, refused or partly given (dose_adherence). */
  afterWindowDosesNotGiven: number
  /** The newest local day among the after-window entries through the report date; null when none. */
  afterWindowLastDate: string | null
  /**
   * Entries dated after the report date (any window), their symptom entries and the latest such day.
   * Never the last entry. The symptom count joins `afterWindowSymptomEntries` to equal the
   * cherry-pick guard's "after it" count, which has no report cap.
   */
  futureDatedEntries: number
  futureDatedSymptomEntries: number
  futureDatedLastDate: string | null
  /**
   * Daily looks (CUL-891 keeps them out of every count above), read from the stored look rows by
   * their stored `local_day` (T-19). The newest look day on or before the report date; the distinct
   * look days after the window end; and of those, the days where the owner MARKED something
   * ('observed'), or whose answer could not be read. Pass 2: eleven days of "hiding, won't touch food"
   * after the window rendered byte-identical to eleven "nothing unusual" days.
   */
  lastLookDate: string | null
  afterWindowLookDays: number
  afterWindowLookDaysMarked: number
  afterWindowLookDaysUnread: number
}

/**
 * The shortest unlogged tail the report names ON THIS REPORT (CUL-2125). `UNLOGGED_TAIL_MIN_DAYS`
 * rests on "the window's last day is today, and today is not over"; on a window that ends before the
 * report date that day is a whole elapsed day nobody logged, so one day is already a tail.
 */
export function unloggedTailFloor(edge: Pick<RecordEdge, 'windowEndDaysBeforeReport'>): number {
  return edge.windowEndDaysBeforeReport > 0 ? 1 : UNLOGGED_TAIL_MIN_DAYS
}

/**
 * The shortest unlogged tail the report names (CUL-2101, PM ruling 2026-10-22). One day is the
 * window's own last day, which on the default basis is TODAY and is unlogged on almost every report
 * made before the owner's first log of the day; naming it would say nothing about the pet and would
 * change most reports. Two days is the first tail that includes a whole elapsed day nobody logged.
 */
export const UNLOGGED_TAIL_MIN_DAYS = 2

/**
 * Off-diet protein exposure binned by the SAME weekly buckets as the symptom chart (#9) — the
 * data behind the "protein exposure over time" stacked bar. Tells the temporal story a table
 * can't ("a lot of proteins early, then collapsed"). Off-diet only (treats + human food, the
 * confounder set), so sum-over-bins reconciles to the Appendix C protein tally (§5.6).
 */
/**
 * SET-MEMBERSHIP SINCE B-351 SLICE 5 (§9): a feeding contributes ONE to EVERY
 * protein its food contains, not one to its primary. A duck-and-chicken treat is
 * a chicken exposure — that is the entire clinical point, and counting it only
 * under "duck" is what made the contaminant invisible.
 *
 * The consequence is a reconciliation change the render must state, not hide:
 * sum-over-proteins is now an EXPOSURE count and can exceed the FEEDING count, so
 * the two are carried separately (`totalByProtein` vs `feedingsByWeek` /
 * `totalFeedings`) and §5.6 reconciles feedings-to-feedings. Appendix C's row
 * count still equals `totalFeedings`.
 *
 * And every count here is a FLOOR, never a total: a food whose ingredient panel
 * was never read contributes only its primary, so its hidden secondaries are
 * missing from the tally. `incompleteFeedings` is what lets the render say so
 * rather than presenting an under-count as complete (D10).
 */
export interface ProteinTimeline {
  /** One week-start day key per bucket — shares the symptom chart's x-axis exactly. */
  weekStartDates: string[]
  /** Canonical protein keys present, ordered by total desc (largest sits on the stack baseline). */
  proteins: string[]
  /** bins[weekIndex][proteinIndex] = off-diet feedings that week CONTAINING that protein. */
  bins: number[][]
  /** Per-week count of off-diet feedings with no recorded protein (disclosed, never dropped, §5.1). */
  unknownByWeek: number[]
  /** Distinct local days with a non-treat MEAL-type event logged, per weekly bucket (CUL-1779: the
   *  trial coverage tile's day predicate, `foodType !== 'treat'`). This is the "was the DIET
   *  observed?" signal — deliberately NOT the symptom chart's any-log `loggedDaysByBucket`, which
   *  would count a logged vomit as diet observation and assert a clean off-diet week over a diet
   *  nobody watched (B-497, adversarial-reviewer). A week with zero off-diet feedings AND a meal
   *  logged is a CLEAN week (draw a `0`); with zero off-diet feedings and no meal it is UNOBSERVED
   *  (draw "not logged", never a `0`). Treats/human food are themselves off-diet feedings, so on a
   *  zero-total week the only meal-type events left are on-diet meals — exactly the right denominator. */
  mealDaysByBucket: number[]
  /** Days of each bucket inside the chart's scope (CUL-1779): 7 for a full in-scope week, fewer for
   *  a part-week or a week the trial's evidence range only partly covers, 0 for a week outside it.
   *  The denominator under every column. */
  scopeDaysByBucket: number[]
  /** The chart's scope: the trial's evidence range ∩ the window on a trial-classified report (the
   *  only span its off-diet set exists over), else the window. Stated in the caption. */
  scopeStartDate: string
  scopeEndDate: string
  trialScoped: boolean
  /** True when the trial module withholds the clean-record statement (`mayStateRecordClean`
   *  false). No week may then print a measured `0` (CUL-1779). */
  zeroWithheld: boolean
  /** Per-week count of off-diet FEEDINGS (each counted once) — the honest denominator
   *  behind a stack whose segments may now sum higher than the feedings that produced it. */
  feedingsByWeek: number[]
  /** Sum over the window per protein — reconciles to provenance.proteinExposureTally. */
  totalByProtein: Record<string, number>
  hasUnknown: boolean
  totalFeedings: number
  /**
   * The HOME-PREPARED subset of `totalFeedings` / `incompleteFeedings` (CUL-292).
   *
   * Home food has no ingredient panel, so "the list was never read" reports a capture
   * failure that never happened, and folding these rows into the floor disclosure's
   * numerator inflates a figure whose whole job is to say how much of the PACKAGED record
   * went unverified. The two counts partition one population and the render states each
   * against its own denominator (C-3, C-4); neither is dropped, because a home-cooked diet
   * really is a protein blind spot — it is a different one.
   */
  humanFoodFeedings: number
  incompleteHumanFoodFeedings: number
  /**
   * THE FLOOR RATIO'S OWN TWO NUMBERS (adversarial review), so the render divides one
   * population rather than subtracting its way to two.
   *
   * `incompleteFeedings` counts only feedings whose food had at least one protein — a
   * feeding with none is "unknown", not "unread", and is disclosed separately. So a
   * denominator derived as `totalFeedings − humanFoodFeedings` silently included the
   * unknown ones the numerator had already skipped: ten packaged feedings with two read,
   * three unread and five with nothing captured printed "3 of 10" on the one sentence whose
   * job is to stop the antigen tally reading as complete, when eight of the ten had no
   * complete panel. Both halves are now counted in the same pass over the same members.
   */
  packagedReadable: number
  packagedUnread: number
  /** CUL-2816 — of `packagedUnread`, the feedings where a food had NO protein on file at all,
   *  so "proteins beyond the one on the front of the pack" is false of them. Optional for the
   *  fixture corpus and stored copies; absent reads as 0, the old wording. */
  packagedNoProtein?: number
  /** CUL-3108 — off-diet feedings that were a mixed bowl with a food missing from the record,
   *  counted ahead of the no-protein skip: a bowl whose named foods carry no protein is here and
   *  NOT in `incompleteFeedings` (it is "no recorded protein" there). Absent reads as 0. */
  missingFoodFeedings?: number
  /** Off-diet feedings whose food's protein set may NOT be read as complete (D10).
   *  > 0 ⇒ the tally is a floor and the render must disclose it. */
  incompleteFeedings: number
}

/**
 * A drug the owner dosed WITHOUT a configured regimen — logged doses whose `medicationId` matches no
 * regimen (§3.8). Grouped by drug so a daily OTC antihistamine reads as one line ("3 doses, Jul 2–10")
 * instead of vanishing. Counts mirror MedicationAdherence exactly: `administeredDoses` = given +
 * partial only (an UNCONFIRMED dose is never bundled as given — the compliance-over-read trap), the
 * others stay itemised so the render is honest about what's uncertain. No adherence RATE is computed
 * (there's no regimen schedule to divide by — a rate here would be fabricated).
 */
export interface UnlinkedMedicationGroup {
  itemId: string | null
  drugName: string // resolved from medicationItems, else "Unspecified medication"
  isSupplement: boolean // is_prescription === false ⇒ OTC/supplement
  strength: string | null
  route: string | null
  administeredDoses: number // given + partial
  partialDoses: number
  unconfirmedDoses: number
  refusedDoses: number
  missedDoses: number
  totalDoses: number
  firstDate: string // local day key of the earliest dose in window
  lastDate: string // local day key of the latest dose in window
  /** The local days an ADMINISTERED dose was logged, ascending — mirrors
   *  `MedicationAdherence.doseDays` so Appendix D's date column has one meaning (B-532). */
  doseDays: string[]
}

/**
 * B-140 PR 5 (D2) — one row of the lifetime "Medication history" table (§4.4, mock §05).
 *
 * WINDOW-IGNORING by design: derived over the pet's ENTIRE logged record (all regimens +
 * `lifetimeDoses`), NOT the report window — so a course that ended months before the
 * window still appears. It sits beside the windowed Appendix D (dose-level detail), never
 * replaces it: this is the "what has she been on, ever?" overview; Appendix D is the
 * "how was the current course dosed?" detail.
 *
 * These are FACTS; `render.ts` formats the Dates / Course / Doses cells. Two invariants are
 * STRUCTURAL here so the renderer cannot break them:
 *   • H1 — `ended` / `endStatus` / `endedDay` come SOLELY from an owner action (a
 *     completed/stopped regimen). A course that merely went quiet carries `ended: false`
 *     and a null `endedDay`; there is no field silence can fill, so no code path prints an
 *     ending the owner never made. `lastDoseDay` carries the honest "last dose" instead.
 *   • H4 — `dosesLogged` is the derivation's `dosesTowardTarget` (given + partial), the
 *     same predicate the profile card / med strip / Appendix D count, so no two surfaces
 *     can disagree on how many doses a course delivered.
 */
export interface MedicationHistoryEntry {
  key: string
  source: CourseSource
  /** Clinical name — a regimen's own `drug_name`, or the generic-first `medicationItemName`
   *  for a dose-derived (orphan) course. Never a guessed name. */
  drugName: string
  isActive: boolean
  // ── H1 — owner-action ending ONLY ──
  ended: boolean
  endStatus: 'completed' | 'stopped' | null
  endedDay: string | null // regimen `ended_at` DATE; null unless `ended`
  // ── Dates (all 'YYYY-MM-DD' local day keys, or null) ──
  startedDay: string | null // regimen `started_at` DATE; null on a dose-derived course
  firstDoseDay: string | null
  lastDoseDay: string | null
  singleDay: boolean // exactly one distinct logged dose day (→ a bare "Feb 11" cell)
  // ── Course description facts (all null on a dose-derived course) ──
  targetDurationDays: number | null
  targetDurationDoses: number | null
  dosesPerDay: number | null
  scheduleNotes: string | null
  runDays: number | null // inclusive start→end span, ENDED regimens only (never a countdown)
  /** target_duration_doses OR dosesPerDay×days — the "of N" for an ended course's count. */
  plannedDoses: number | null
  // ── Dose evidence (H4) ──
  dosesLogged: number // dosesTowardTarget (given + partial)
  /** CUL-2480 instance 3: the partial doses among `dosesLogged`, over the whole record. Optional
   *  so a snapshot frozen before it existed still renders (the window's count, scoped as such). */
  partialDoses?: number
}

export interface MedicationHistoryTable {
  /** Active-first, then most-recent last dose first — the derivation's own order. */
  entries: MedicationHistoryEntry[]
  /**
   * The earliest dated point across all entries (a regimen start or a first dose), for the
   * "Lifetime of record (since <month year>)" note. Null when nothing is dated. It is
   * genuinely lifetime: `lifetimeDoses` is untrimmed and regimens are unbounded, so this is
   * the floor of the actual record, not the lookback.
   */
  sinceDay: string | null
}

export interface ReportSnapshot {
  generatedAt: string
  timezone: string | null
  scope: ScopeInfo
  signalment: Signalment
  clinicalQuestion: ClinicalQuestion
  /** §5.3: EMPTY when no flag is present — never a fabricated "all clear". Ordered: present blood/foreign lead, then engine safety order. */
  safetyFlags: SafetyFlag[]
  /** The ongoing and getting-worse checks that ran on a symptom in the window and did not flag
   *  (CUL-2003). Rendered with the band, or in its place when no flag fired; never a clearance. */
  safetyChecks: SafetyCheck[]
  /** CUL-2565: the intake, trial-refusal and weight checks' outcomes. Optional so a snapshot frozen
   *  before it existed still renders; v1 never reads it (its page prints nothing for them). */
  checkOutcomes?: CheckOutcome[]
  weight: WeightSection
  atAGlance: AtAGlance
  symptoms: SymptomAggregate[]
  vomitPhenotype: VomitPhenotype | null
  stool: StoolCharacteristics | null
  diet: DietSummary
  /**
   * B-417 §7 — the diet trial this report describes, or null when none overlaps the
   * window. Every trial-shaped number on the report (coverage, exposures, the antigen
   * tally, the permitted-food counts, the interpretability statement) reads from here,
   * and here reads from `lib/dietTrial.ts`. `diet.trial` keeps the protein-set VIEW of
   * the same trial, which the B-351 off-trial marking is built on.
   */
  trial: TrialBlock | null
  medications: MedicationAdherence[]
  /**
   * §3.8 — doses the owner logged that belong to NO configured regimen (ad-hoc / OTC). Distinct
   * from `medications` (regimens) so the regimen adherence math is untouched; these are surfaced
   * separately on page 1 + Appendix D so nothing logged goes unreported. Empty ⇒ nothing to show.
   */
  unlinkedMedications: UnlinkedMedicationGroup[]
  /**
   * B-140 PR 5 (D2) — the window-ignoring lifetime medication table (§4.4), or null when the
   * pet has no medication record at all (no regimen ever configured, no dose ever logged).
   * Renders beside Appendix D; every count reads `lib/medicationHistory.ts` (H4).
   */
  medicationHistory: MedicationHistoryTable | null
  correlation: CorrelationSummary
  concurrentChanges: ConcurrentChange[]
  /**
   * CUL-2512 — foods FIRST LOGGED inside this window, after at least `NEW_FOOD_MIN_PRIOR_DAYS` of
   * meal record before them, and not already a change above (the trial diet, an allowed food, a
   * free-fed bowl). Each is a `new_food` change: dated start, no end claimed (a food is not a course).
   * Kept beside `concurrentChanges`, not in it, so a consumer that draws every change as a span
   * (v2's chart) reads it by choice. Optional: a copy stored before it is unknown, never "none".
   */
  windowNewFoods?: ConcurrentChange[]
  proteinTimeline: ProteinTimeline
  provenance: Provenance
  /** CUL-975 — `ReportInput.incompletePulls`, carried through for the page-1 disclosure. */
  incompletePulls: string[]
  /**
   * CUL-2770 — the "Vet contacts in this period" list. Null when `ReportInput.vetContacts` is
   * absent (the flag is off). Optional so a copy stored before PR-08 reads as "no section", never
   * as "no contacts".
   */
  vetContacts?: VetContactsBlock | null
  /**
   * PR 7 — every photographed in-window incident, most-recent-first (Appendix E). `dataUri` is
   * populated by the index.ts I/O shell after assembly.
   */
  incidentPhotos: IncidentPhoto[]
  /**
   * PR 7 — count of in-window incidents that have an AI read but NO retained photo (owner removed
   * the photo post-analysis). Appendix E DISCLOSES these so its "every photographed incident" claim
   * never silently contradicts Appendix A's "Photo:" lines / the phenotype counts (which are
   * analysis-scoped). Appendix E renders when `incidentPhotos.length > 0 OR this > 0`.
   */
  /**
   * Incidents that WERE photographed and read, whose photo the owner has since removed
   * (CUL-634) — the list, not a count, because the disclosure has to name them.
   *
   * The count alone left a vet with "1 further incident" on the photos sheet and an unmarked
   * full photo read on appendix A, with no way to join the two: the cross-check the
   * disclosure exists to enable was the one thing it did not support. The list is built in
   * the same pass that used to produce the count, so the number in the sentence and the
   * incidents named beside it can never disagree (C-4) — and `SymptomLogEntry.photoRemoved`
   * is set from this same set, so the appendix A marker cannot drift from either.
   *
   * It is a SUPERSET of the rows appendix A can mark: this pass runs over every deduped
   * observation type, and appendix A lists the report's symptom types, so a normal stool
   * with a removed photo is counted and named here with no row to mark. That is why the
   * disclosure names dates rather than relying on the marker alone.
   */
  incidentPhotosRemoved: Array<{ eventId: string; type: string; occurredAt: string }>
  /**
   * Vet report v2 PR-23 (CUL-2303, R-10) — the photos the owner left out of THIS report before
   * sending. Assembly always returns none; only index.ts, after it splits the manifest on the
   * owner's choice, moves a photo here from `incidentPhotos`. Each still exists (unlike
   * `incidentPhotosRemoved`), so the v2 document dates a flagged one beside its band line and
   * counts every one on the record sheet. No storage path, note, read or bytes.
   */
  incidentPhotosLeftOut: IncidentPhotoLeftOut[]
  /**
   * CUL-875 — the owner's daily looks: the page-1 line, the graph and the appendix.
   * NULL when no look falls in the window (no designed empty state, deliberately — a
   * section headed *Owner's observations* over a zero invites the reader to score her).
   *
   * It sits BESIDE the record and enters nothing in it: no symptom count, no
   * denominator of another section, no safety flag, no detector (§10.5).
   */
  noticed: NoticedBlock | null
  /**
   * CUL-2289 (VR2-9) — the facts the v2 predicates (`v2Predicates.ts`) need that no v1 field
   * carries. Computed here, beside every other number, so the predicates only read (v2 spec §3.1:
   * `assembleReport` stays the only place a number is computed). v1's render never reads it.
   * Required, not optional: a snapshot without it would let the R-11 exemption read silence as
   * "no worsening was folded in".
   */
  v2: ReportV2Facts
}

/** CUL-2289 — one row per chronicity flag: what the composed finding set no longer says. */
export interface ReportV2ChronicityFact {
  symptomType: SymptomType
  /** Would ④ flag this sign on its own (`foldedWorsening`)? `not_measured` is never "not rising". */
  worsening: WorseningOnSign
  /** The tier the course's span alone earns (`chronicitySpanTier`). A flag whose `tier` differs
   *  was lent its tier by the composition layer (inheritance or the hold). */
  spanTier: ChronicityTier
}

export interface ReportV2Facts {
  chronicity: ReportV2ChronicityFact[]
  /** Meals logged in the window (`foodType === 'meal'`, plus a meal event whose child row has not
   *  synced), rated or not. */
  loggedMeals: number
  /** Of those, the meals with a rating. Equal to `diet.mealCompletion.ratedMeals` when that is non-null. */
  ratedMeals: number
  /** Distinct local days in the window carrying a rated meal NOT fully eaten (`!== 'all'`, the
   *  same predicate as `finishedMeals`). The count `changesInWindowOf` reads. */
  mealNotFinishedDays: number
  /** The earliest local day with an entry of any kind in the pull, on or before the report date:
   *  the same population as `recordEdge.lastEntryDate` (deduped, looks excluded). The pull reaches
   *  at least 90 days before the window, so a date under 14 days before the report is the record's
   *  own start. null when the pull holds no dateable entry. */
  firstEntryDate: string | null
  /**
   * Could the checks that compare weeks run, read without any symptom (adversarial pass 2,
   * finding B): `safetyChecks` exists only for a logged sign in an engine lane, so a sparse or short
   * record with no such entry had nothing to say the checks could not run.
   *   - `weeksComparable`: ④'s logging floor holds for this week and the last (`weekComparisonMeasurable`).
   *   - `ongoingWindowShort`: the window is no longer than the ongoing check's base span floor, the
   *     same test `safetyChecks` applies per sign (`windowDays <= minSpanDays`).
   */
  weeksComparable: boolean
  ongoingWindowShort: boolean
  /**
   * CUL-2290 (VR2-10): the in-window local days carrying any log, ascending. The SAME
   * `loggedDayNums` as `atAGlance.loggedDays` (its length, always), so the sheet's day row and
   * coverage row hatch exactly the days "N of M days logged" leaves out. The composer's coverage
   * strip and calendar dots read it too (VR2-16).
   */
  loggedDayKeys: string[]
  /**
   * CUL-2290: per symptom chart week (the same buckets as `SymptomAggregate.weeklyBuckets`), the
   * rated meals, those not fully eaten (`!== 'all'`, the `finishedMeals` predicate) and, of those,
   * the ones refused outright. The intake row's part-of-whole bars (spec v2 §5.4) read only this.
   */
  intakeWeeks: Array<{ rated: number; notFinished: number; refused: number }>
  /** Ratings of a free-fed bowl left out of `intakeWeeks`: the intake detector never reads them
   *  (CUL-1086, §11 #6), so the bar a flag is drawn on counts what the flag counted. Disclosed. */
  intakeWeeksBowlExcluded: number
  /**
   * CUL-2293 (spec v2 §6.1, GAP-35): the most recent WATCHED rated meal in the window that was not
   * in the refusal class (`lib/intakeEvidence.ts` `isRefusedOrPickedRating`: refused or picked at),
   * so the intake sheet can say when a refusing pet last ate something, for the feline 48 to 72 hour
   * window. Read over every rated meal, never a capped list; a free-fed bowl's ratings are left out
   * (not observed, CUL-1086). Null when no watched rated meal reached "ate some".
   */
  lastMealAboveRefusal: { occurredAt: string; rating: IntakeRating; foodLabel: string | null } | null
  /** The watched rated meals that line reads over (0: the line has nothing to say). */
  watchedRatedMeals: number
  /** A free-fed bowl was down at some point after that meal (or, with none, after the first watched
   *  rated meal), by the same spans the intake detector reads: only then may the sheet say the pet
   *  may have eaten since (adversarial pass 2 on CUL-2293: a bowl taken up 14 days before the last
   *  full meal still softened six days without one). */
  freeFedDownSinceLastMeal: boolean
  /** CUL-2293: per local day, the watched rated meals not fully eaten (`!== 'all'`, the predicate
   *  `intakeWeeks` counts), so the sheet 2 ledger can draw intake on its days when intake leads. */
  mealNotFinishedDayCounts: Array<{ day: string; count: number; refused: number; rated: number }>
  /** CUL-2290: in-window symptom incidents per local day, for the day row under a 14-day window.
   *  The same deduped incidents as `SymptomAggregate.count` (they sum to it, per type). */
  symptomDayCounts: Array<{ type: ReportSymptomType; day: string; count: number }>
}

/** CUL-2289 — the record's first entry, read exactly as `recordEdgeOf` reads its last. */
export function firstEntryDateOf(
  events: ReadonlyArray<Pick<ReportEventInput, 'occurredAt'>>,
  nowIso: string,
  tz: string | null,
): string | null {
  const nowMs = parseMs(nowIso) ?? 0
  const reportKey = localDayKey(nowIso, tz) ?? new Date(nowMs).toISOString().slice(0, 10)
  const reportDayNum = dayNumber(reportKey) ?? Math.round(nowMs / MS_PER_DAY)
  let firstDn: number | null = null
  for (const e of events) {
    const dn = eventDayNumber(e.occurredAt, tz)
    if (dn === null || dn > reportDayNum) continue
    if (firstDn === null || dn < firstDn) firstDn = dn
  }
  return firstDn === null ? null : dayKeyFromNumber(firstDn)
}

// ── Small pure helpers ────────────────────────────────────────────────────────

const LBS_PER_KG = 2.20462
/** kg → lbs, rounded to 0.1 lb — the SAME rule as lib/weight.ts so the report and the app agree. */
function kgToLbsNum(kg: number): number {
  return Math.round(kg * LBS_PER_KG * 10) / 10
}

/**
 * "Brand Product (Form)" for a food, or null when nothing is set — one home for the label rule.
 *
 * B-568 — the form is part of the NAME here, not decoration. Brand + product do not
 * identify a food: one prescription line stocked in both wet and dry shares both fields,
 * so without the form two genuinely different foods render as one string throughout the
 * report — the meal appendix, the off-diet exposure list, and the free-fed grouping. Under
 * a diet trial the two formats are separately adherent, which is precisely the question
 * §7 exists to answer, so collapsing them is a clinical loss, not a cosmetic one.
 *
 * Note this also sharpens the fallback grouping key at the free-fed rollup, where the key is
 * `foodItemId ?? mealFoodLabel(m)`: two formats of one product no longer collide into a
 * single group when the id is absent. An unspecified/unmapped form adds nothing (null tag).
 */
function mealFoodLabel(
  meal: { brand: string | null; productName: string | null; format?: FoodFormat | null; bowl?: ReportMealBowl | null },
): string | null {
  if (meal.bowl) return bowlLabel(meal.bowl)
  const name = `${meal.brand ?? ''} ${meal.productName ?? ''}`.trim()
  const form = foodFormatWord(meal.format ?? null)
  if (!name) return form ? form : null
  return form ? `${name} (${form})` : name
}

/** Off a trial, the heuristic's off-diet test, per component: a treat or human food. */
function isHeuristicConfounder(c: ReportMealComponent): boolean {
  return c.foodType === 'treat' || c.format === 'treat' || c.format === 'human_food'
}

/** One component's name: its food's label, else the snapshot taken when it was logged
 *  (a purged food keeps its name, §3). */
/** CUL-3119 — one unknown-exposure bowl, as appendix C lists it. */
export interface UnknownExposureBowl {
  eventId: string
  /** Null only for an unparseable time; the row then says so rather than dropping the bowl. */
  dayKey: string | null
  label: string
}

export function componentLabel(c: ReportMealComponent): string {
  return mealFoodLabel({ brand: c.brand, productName: c.productName, format: c.format }) ?? c.snapshotLabel
}

/**
 * A mixed bowl's name (Mixed meals, CUL-2052): every food, in the order the owner logged
 * them, and "mixed" so no reader takes it for one food. An incomplete bowl says so: its
 * live components are fewer than it held, so the list is not the whole bowl (§3). A bowl
 * with no live component names its foods as last recorded (CUL-2096): the list may be
 * stale, never complete.
 */
export function bowlLabel(bowl: ReportMealBowl): string {
  const names = bowl.components.map(componentLabel)
  if (bowl.lastRecorded) return `${names.join(' + ')}, mixed (as last recorded; record incomplete)`
  return bowl.status === 'incomplete'
    ? `${names.join(' + ')} + another food, mixed (record incomplete)`
    : `${names.join(' + ')}, mixed`
}

type MixPhase = 'none' | 'before' | 'during' | 'after'
const MIX_PHASE_SUFFIX: Record<MixPhase, string> = {
  none: '',
  before: ', before Day 1 (the switch)',
  during: ', during the trial',
  after: ', after the trial',
}

interface MixRowBuild {
  incomplete: boolean
  /** CUL-3169 — the row's bowls; one record state per row (the group key carries it). */
  bowls: number
  record: MixRecord
  first: ReportMealBowl
  last: ReportMealBowl
  firstMs: number
  lastMs: number
}

/** The owner's ratio for one food in one bowl, as entered (T8): never filled in. */
export interface MixShare {
  normalizedShare: number | null
  shareSource: string
  amountValue: number | null
  amountUnit: string | null
}

/**
 * CUL-3169 — what the record holds of a mix row's bowls, one state per row: `whole` (every
 * food recorded), `missing_food` (a food is missing, so a normalised share speaks for the
 * visible foods only), `last_recorded` (no live component, CUL-2096). From `bowl.status`,
 * the one completeness source appendix C reads (#1745).
 */
export type MixRecord = 'whole' | 'missing_food' | 'last_recorded'

export function mixRecordOf(bowl: Pick<ReportMealBowl, 'status' | 'lastRecorded'>): MixRecord {
  if (bowl.lastRecorded) return 'last_recorded'
  return bowl.status === 'incomplete' ? 'missing_food' : 'whole'
}

/** Appendix E's mix row: each food with its share in the first and the last bowl. */
export interface MixRow {
  incomplete: boolean
  /** CUL-3169 — how many bowls the row holds, and what the record holds of them. Optional
   *  for a stored copy: absent reads from `incomplete` (missing a food, count unknown). */
  bowls?: number
  record?: MixRecord
  foods: Array<{ label: string; first: MixShare | null; last: MixShare | null }>
}

function mixRowOf(b: MixRowBuild): MixRow {
  const shareOf = (bowl: ReportMealBowl, key: string): MixShare | null => {
    const c = bowl.components.find((x) => x.foodKey === key)
    return c
      ? { normalizedShare: c.normalizedShare, shareSource: c.shareSource, amountValue: c.amountValue, amountUnit: c.amountUnit }
      : null
  }
  return {
    incomplete: b.incomplete,
    bowls: b.bowls,
    record: b.record,
    foods: b.first.components.map((c) => ({
      label: componentLabel(c),
      first: shareOf(b.first, c.foodKey),
      last: shareOf(b.last, c.foodKey),
    })),
  }
}

export type { IntakeRating }

/**
 * What a set of rated meals supports SAYING about it (CUL-497) — the one predicate behind
 * page 1's "typically …" clause and appendix E's intake cell.
 *
 * Its ancestor, `strictPluralityIntake`, returned a rating or NULL, and null carried two
 * unrelated meanings: "the ratings tie, so there is no honest typical" and "there are no
 * ratings at all". Every consumer then had to guess which, and each guessed differently —
 * appendix E rendered an em-dash indistinguishable from *not recorded*, and page 1 simply
 * dropped the clause, so ninety rated meals on a chronic-GI patient could reach the page as
 * one dash beside a silence. Three states, named, is the whole fix: a caller can no longer
 * collapse two of them by accident.
 *
 *   none      no rating at all — the ONLY state the em-dash is for
 *   typical   one rating repeats and outnumbers the rest, so "typically X" is honest
 *   itemised  every rating with its count — a tie, or a set too small to call habitual
 *
 * THE TIE IS NEVER BROKEN, in either direction. Breaking it toward the calmer rating would
 * manufacture reassurance, which the intake floor forbids outright; breaking it toward the
 * worse one would manufacture a finding. Itemising is the honest render and it is also the
 * more informative one — a record evenly split between finishing and refusing is a clinical
 * picture no single adverb can carry.
 */
export type IntakeSummary =
  | { kind: 'none' }
  | { kind: 'typical'; rating: IntakeRating; count: number }
  | { kind: 'itemised'; ratings: Array<{ rating: IntakeRating; count: number }> }

export function summariseIntake(
  breakdown: ReadonlyArray<{ rating: IntakeRating; count: number }>,
): IntakeSummary {
  let top = 0
  for (const b of breakdown) if (b.count > top) top = b.count
  if (top === 0) return { kind: 'none' }
  const tied = breakdown.filter((b) => b.count === top)
  // A SUMMARY MAY NEVER DELETE A RATING (adversarial review). The first cut returned the
  // TIED ratings on a tie, and the render said "split between A and B" — which reads as an
  // exhaustive two-way partition. On `all×3 most×3 some×2 picked×2 refused×2` that dropped
  // six of twelve meals including both refusals, and dropped them in the CALM direction,
  // because `intakeBreakdownOf` orders best-to-worst and the tie is resolved by count. It was
  // the B-532 defect this predicate exists to kill, with two survivors instead of one, and
  // arguably worse: "typically X" is grammatically a partial claim and "split between A and
  // B" is not. Where no rating is habitual, every rating goes, with its count.
  //
  // AND "TYPICALLY" NEEDS A REPEATED RATING. A single rated meal is a fact, not a habit, and
  // "typically ate it all" over one meal is an n=1 reassurance on the intake axis — which the
  // clinical floor forbids by construction, and which the plurality rule permitted at its
  // limit. Two is the floor because it is what the word means, not a tuned threshold.
  if (tied.length === 1 && top >= 2) return { kind: 'typical', rating: tied[0].rating, count: top }
  return { kind: 'itemised', ratings: [...breakdown] }
}

/**
 * The intake scale, most-eaten first. Kept here rather than imported from detection's
 * `INTAKE_SCORE` because this is a RENDER ORDER, not a score: the report never scores
 * intake, and a shared constant would invite one to be derived from the other.
 */
const INTAKE_SCALE: readonly IntakeRating[] = ['all', 'most', 'some', 'picked', 'refused']

/**
 * Did the owner record this meal as LEFT — picked at or refused (CUL-875, §5 rule 12)?
 *
 * Derived from `INTAKE_SCALE`'s own ordering rather than a copied list of ratings, so
 * this and the client's `isRefusedOrPickedMeal` (`lib/analytics.ts`) share a SHAPE — "at
 * or below picked" — instead of two literals that can drift apart. Deliberately NOT
 * `!== 'all'` and not the inverse of "finished": a cat who ate half her dinner (`some`)
 * is not a cat whose eating needs attention, and folding `some` in here would put a
 * disagreement clause on the report for an ordinary supper.
 *
 * An unrated meal never reaches this — the caller filters on `intakeRating != null`
 * first — because defaulting an unknown rating to a refusal is the "a logging gap is not
 * anorexia" defect T-20 struck an entire arm for.
 */
function leftMostOfIt(rating: IntakeRating): boolean {
  const pickedAt = INTAKE_SCALE.indexOf('picked')
  const at = INTAKE_SCALE.indexOf(rating)
  return at >= 0 && pickedAt >= 0 && at >= pickedAt
}

/**
 * Every rating in a group, counted, along the intake scale (B-532). Ratings with zero
 * feedings are omitted — a "0 refused" cell is a negative claim, and this report does not
 * make those.
 */
/**
 * CUL-1978 — the trailing run of rated meals not fully eaten, newest first. Sorted here
 * rather than trusted from the caller, because the window's events are not guaranteed to
 * arrive in time order and a run read off an unsorted list is a run of nothing.
 */
/** CUL-2581: the word that marks a food, panel or protein key as hydrolysed (either spelling). */
const HYDROLYSED_WORD = /\bhydroly[sz]\w*/i

export function recentNotFullyEatenRun(
  rated: Array<{ occurredAt: string; meal: { intakeRating: IntakeRating | null; foodItemId?: string | null } | null }>,
  freeFedSpans: readonly FreeFedIntakeSpan[] = [],
): number {
  const newestFirst = [...rated].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
  let run = 0
  for (const e of newestFirst) {
    // CUL-2568: a free-fed bowl's "ate it all" never ENDS the run. Intake from a bowl left down is
    // not directly observed (the detector sets bowls aside, §11 #6), so a bowl "all" ended the run and
    // a cat refusing every watched meal printed none. A bowl rating BELOW "all" still counts: it is an
    // owner's observation of food left, and skipping it hid a bowl-only cat refusing for three days
    // (adversarial pass 1, QUIET). Asymmetric on purpose: a bowl may only lengthen the run.
    const isBowl = isFreeFedIntakeMeal(e.meal?.foodItemId ?? null, Date.parse(e.occurredAt), freeFedSpans)
    if (e.meal?.intakeRating === 'all') {
      if (isBowl) continue
      break
    }
    run++
  }
  return run
}

function intakeBreakdownOf(ratings: IntakeRating[]): Array<{ rating: IntakeRating; count: number }> {
  const counts = new Map<IntakeRating, number>()
  for (const r of ratings) counts.set(r, (counts.get(r) ?? 0) + 1)
  const out: Array<{ rating: IntakeRating; count: number }> = []
  for (const r of INTAKE_SCALE) {
    const c = counts.get(r)
    if (c) out.push({ rating: r, count: c })
  }
  // A rating outside the known scale (a future enum value) is rendered rather than dropped:
  // a value this file has not been taught about must never become a silent blank on a
  // clinical page. Appended after the scale, in first-seen order.
  for (const [r, c] of counts) {
    if (!INTAKE_SCALE.includes(r)) out.push({ rating: r, count: c })
  }
  return out
}

function computeAge(dob: string | null, nowMs: number): { years: number | null; months: number | null } {
  if (!dob) return { years: null, months: null }
  const dobMs = Date.parse(`${dob}T00:00:00Z`)
  if (Number.isNaN(dobMs) || dobMs > nowMs) return { years: null, months: null }
  const d0 = new Date(dobMs)
  const d1 = new Date(nowMs)
  let months = (d1.getUTCFullYear() - d0.getUTCFullYear()) * 12 + (d1.getUTCMonth() - d0.getUTCMonth())
  if (d1.getUTCDate() < d0.getUTCDate()) months -= 1
  if (months < 0) months = 0
  return { years: Math.floor(months / 12), months: months % 12 }
}

/**
 * Map a raw event_ai_analysis into its single PRIMARY vomit-contents category (mutually exclusive).
 *
 * The food / hair / bile leaves come from the SHARED predicate (lib/vomitContents.ts, CUL-226) — the
 * SAME atoms L3's readFlags reads, so this descriptor and the Signal card can't drift on a token edit.
 * The AGGREGATION is this function's own and stays here: a priority ladder collapsing to ONE category,
 * a deliberately different shape from L3's three independent present-only rates. Priority order is
 * load-bearing — "bilious" means bile AND no food (empty-stomach bilious vomiting), enforced by food
 * returning first. foam/liquid + grass are report-only categories (no Signal-card equivalent), so
 * their single-caller leaves stay local rather than joining the shared vocabulary.
 */
function classifyVomitContents(a: ReportAiAnalysisInput): VomitContentCategory {
  if (hasHair(a.contents)) return 'hairball' // most distinctive marker → highest priority
  if (hasFood(a.contents)) return 'food'
  if (hasBile(a.contents, a.bilePresent)) return 'bile' // bile, and no food/hair above ⇒ empty-stomach bilious
  const contents = new Set(a.contents ?? [])
  if (contents.has('foam') || contents.has('liquid_only')) return 'foam_liquid'
  if (contents.has('grass_or_plant')) return 'grass'
  return 'unsure'
}

/** Status informativeness for picking a collapsed incident's representative analysis (completed = most informative). */
const AI_STATUS_PRIORITY: Record<string, number> = { completed: 0, uncertain: 1, failed: 2, pending: 3 }

/**
 * The single analysis that represents a (possibly de-duplicated) incident's four-state /
 * assessed aggregate — the best-status member (completed > uncertain > failed > pending),
 * earliest-id on ties, or null when no member was analysed. Reading across ALL member ids
 * (not just the representative log) means a photographed bout keeps its read even when the
 * representative is an empty duplicate log.
 */
function pickIncidentAnalysis(
  memberEventIds: string[],
  analysisByEvent: Map<string, ReportAiAnalysisInput>,
): ReportAiAnalysisInput | null {
  let best: ReportAiAnalysisInput | null = null
  let bestPri = Number.POSITIVE_INFINITY
  for (const id of memberEventIds) {
    const a = analysisByEvent.get(id)
    if (!a) continue
    const pri = AI_STATUS_PRIORITY[a.status] ?? 4
    if (pri < bestPri || (pri === bestPri && best !== null && a.eventId < best.eventId)) {
      bestPri = pri
      best = a
    }
  }
  return best
}

/**
 * Union present blood / foreign across ALL members of a collapsed incident (§5.9
 * escalate-on-presence). ANY member's flag counts, REGARDLESS of that member's status —
 * a `fresh_red` on a `failed` read still escalates; only 'yes'/present values are folded,
 * never `unsure`/`none_visible`/`no`, so absence is never manufactured. This is why a bout
 * logged twice cannot hide a blood/foreign flag behind whichever duplicate got dropped.
 */
function unionPresentFlags(
  memberEventIds: string[],
  analysisByEvent: Map<string, ReportAiAnalysisInput>,
): { bloodKind: 'fresh_red' | 'coffee_ground' | null; foreignPresent: boolean; foreignNote: string | null } {
  let bloodKind: 'fresh_red' | 'coffee_ground' | null = null
  let foreignPresent = false
  let foreignNote: string | null = null
  for (const id of memberEventIds) {
    const a = analysisByEvent.get(id)
    if (!a) continue
    // fresh_red (acute) outranks coffee_ground (digested) when both appear across duplicates.
    if (a.bloodPresent === 'fresh_red') bloodKind = 'fresh_red'
    else if (a.bloodPresent === 'coffee_ground' && bloodKind !== 'fresh_red') bloodKind = 'coffee_ground'
    if (a.foreignMaterialPresent === 'yes') {
      foreignPresent = true
      if (foreignNote == null) foreignNote = a.foreignMaterialNote
    }
  }
  return { bloodKind, foreignPresent, foreignNote }
}

/**
 * Stool sibling of unionPresentFlags — union present blood / mucus across ALL members of a
 * collapsed stool incident (§5.9 escalate-on-presence). ANY member's flag counts regardless of
 * that member's status; only `'yes'` folds, never `'no'`/`'unsure'` (absence is never manufactured).
 * Blood kind is derived from the structured `stoolBloodType` (fresh_red = haematochezia,
 * dark_tarry = melena) exactly as generate-report derives vomit blood from its structured field —
 * NEVER from a stale visual_flags array (the B-247 seam / B-340 override-aware rule); fresh_red
 * (acute) outranks dark_tarry when both appear across duplicates, and a present-but-unread subtype
 * stays `null` (still counts as blood, unknown kind).
 */
function stoolUnionPresentFlags(
  memberEventIds: string[],
  analysisByEvent: Map<string, ReportAiAnalysisInput>,
): { bloodPresent: boolean; bloodKind: 'fresh_red' | 'dark_tarry' | null; mucusPresent: boolean } {
  let bloodPresent = false
  let bloodKind: 'fresh_red' | 'dark_tarry' | null = null
  let mucusPresent = false
  for (const id of memberEventIds) {
    const a = analysisByEvent.get(id)
    if (!a) continue
    if (a.stoolBloodPresent === 'yes') {
      bloodPresent = true
      if (a.stoolBloodType === 'fresh_red') bloodKind = 'fresh_red'
      else if (a.stoolBloodType === 'dark_tarry' && bloodKind !== 'fresh_red') bloodKind = 'dark_tarry'
    }
    if (a.stoolMucusPresent === 'yes') mucusPresent = true
  }
  return { bloodPresent, bloodKind, mucusPresent }
}

const STOOL_PHENOTYPE_TYPES = new Set<string>([STOOL_NORMAL_TYPE, DIARRHEA_TYPE])

/**
 * The owner-reviewable per-incident phenotype (present-only fields), shared by Appendix A's
 * symptom log AND Appendix E's incident-photo manifest so the two can never drift. Built for the
 * two analyzed incident families — vomit and stool (migration 034) — as a `kind`-discriminated
 * shape; null for any other type or an incident with no analysis. Reads the BEST-status member for
 * the four-state disclosure and UNIONS present blood/foreign/mucus across all members (§5.9
 * escalate-on-presence — a flag on a dropped duplicate still shows), NEVER folding
 * `unsure`/`none_visible`/`no` into a positive "no" (the reassurance-on-absence §5.9 forbids).
 */
function buildIncidentPhenotype(
  type: string,
  memberEventIds: string[],
  analysisByEvent: Map<string, ReportAiAnalysisInput>,
): SymptomLogPhenotype | null {
  if (STOOL_PHENOTYPE_TYPES.has(type)) {
    const a = pickIncidentAnalysis(memberEventIds, analysisByEvent)
    if (!a) return null
    const present = stoolUnionPresentFlags(memberEventIds, analysisByEvent)
    const stoolBlood: SymptomLogPhenotype['stoolBlood'] = present.bloodPresent
      ? present.bloodKind ?? 'unread'
      : null
    return {
      kind: 'stool',
      status: a.status,
      contentsCategory: null,
      consistency: null,
      colour: null,
      bloodPresent: null,
      foreignPresent: null,
      foreignNote: null,
      bristol: a.status === 'completed' && a.stoolConsistency !== 'unsure' ? a.stoolConsistency : null,
      stoolColour: a.status === 'completed' && a.stoolColour !== 'unsure' ? a.stoolColour : null,
      stoolBlood,
      mucusPresent: present.mucusPresent ? true : null,
      edited: a.editedAt != null,
    }
  }
  const a = type === 'vomit' ? pickIncidentAnalysis(memberEventIds, analysisByEvent) : null
  if (!a) return null
  const present = unionPresentFlags(memberEventIds, analysisByEvent)
  return {
    kind: 'vomit',
    status: a.status,
    contentsCategory: a.status === 'completed' ? classifyVomitContents(a) : null,
    consistency: a.consistency,
    colour: a.colour,
    bloodPresent: present.bloodKind,
    foreignPresent: present.foreignPresent ? true : null,
    foreignNote: present.foreignNote,
    bristol: null,
    stoolColour: null,
    stoolBlood: null,
    mucusPresent: null,
    edited: a.editedAt != null,
  }
}

// ── Detection reuse (spec §7 / §8.5) ─────────────────────────────────────────
// Build a DetectionInput from the WINDOWED rows and run the shared engine, so the
// report's correlation line and safety flags come from the ONE statistical source
// (detection.ts) and can never contradict the rolling Signal. WINDOWING CONTRACT
// (Data Scientist sign-off, spec §7): the engine sees exactly the symptom/meal
// events whose local day falls in [scope.start, scope.end], with now = the window
// end. Correlations therefore span exactly the report window; the safety detectors'
// own natural sub-windows (chronicity's 56d lookback, worsening's week-over-week)
// are measured backward FROM the window end and intersected with it — for the
// primary cases (90-day fallback ⊃ 56d chronicity window; a 21–84d diet trial) this
// reproduces the live Signal's firing exactly. A short custom window can legitimately
// under-fire a safety detector; that is honest to the chosen scope, not a bug.

export interface DetectionExtract {
  established: EstablishedCorrelation[]
  /** CUL-1978 — Early-tier correlations, carried ONLY so the null line can stop reading
   *  as a negative result. Never rendered as a finding. */
  early: EstablishedCorrelation[]
  timing: TimingFinding[]
  intakeDecline: IntakeDeclineFinding | null
  /** The refusal of a normally-eaten food, when another intake finding leads the row (CUL-2394). */
  refusedUsualFood: IntakeDeclineFinding | null
  /** EVERY chronic course, not just the longest (R4 both-stated, CUL-676). Was a
   *  singular; a `| null` here quietly discarded the engine's second card, so the
   *  report could print one problem line while the Signal showed two. Mirrors
   *  `worsening`, which has always been a list. */
  chronicity: SymptomChronicityFinding[]
  worsening: SymptomWorseningFinding[]
  /** The absolute-burden safety card (CUL-1410), carried as a flag since adversarial pass 2 of
   *  CUL-1995's row: the report had no case for it, so a cat vomiting three days running got a
   *  silent band, and that row's "Not triggered" line then spoke over it. */
  burden: SymptomBurdenFinding[]
  /** Home's weight card (CUL-2026), present only when the lane ran (see `weightLaneFor`). */
  weightLoss: WeightLossFinding[]
  /** Any other SAFETY-class finding type the report does not detail, named in the band so its
   *  absence is never read as "nothing flagged". */
  otherSafety: string[]
  stapleProtein: string | null
}

/** EXPORTED for the suite only, alongside `resolveScope` and `dedupeEvents`.
 *  `pet.dietTrialActive` decides three whole-detector suppressions and a
 *  priority-band promotion, and its only other observable is the ABSENCE of a
 *  finding — which is exactly why B-422 sat here unnoticed. A test that has to
 *  construct a correlation to observe a missing one is a test nobody writes. */
/**
 * Visit summary PR-15: the ids of courses with a dose logged, off the untrimmed dose history, or
 * null when that history is absent or its pull did not read to the end (then no course is
 * excluded). Exported for its test.
 */
export function reportCourseDoseCredit(input: Pick<ReportInput, 'lifetimeDoses' | 'incompletePulls'>): Set<string> | null {
  if (!input.lifetimeDoses || (input.incompletePulls ?? []).includes('medication_administrations')) return null
  return doseCreditOf(input.lifetimeDoses.map((d) => ({ medication_id: d.medicationId, adherence: d.adherence })))
}

export function buildDetectionInput(
  input: ReportInput,
  scope: ReportScope,
  windowEvents: Array<ReportEventInput & { dupCount: number }>,
  droppedEventIds: Set<string>,
  /**
   * CUL-2403 — the deduped pull up to the window's end, for the intake lane only. The window's
   * meals feed the correlation and timing lanes, which are window-scoped on purpose; the intake
   * question needs the 14-day normal and the floor's 72 hours behind the window's end, so a short
   * custom range never quiets a flag the record holds. Absent, the intake lane reads the window.
   */
  intakeEvents?: Array<ReportEventInput & { dupCount: number }>,
): DetectionInput {
  const tz = input.timezone

  const symptomEvents: SymptomEvent[] = windowEvents
    .filter((e) => CORRELATION_TYPE_SET.has(e.type))
    .map((e) => ({
      id: e.id,
      type: e.type as SymptomType,
      occurredAt: e.occurredAt,
      severity: e.severity,
      occurredAtConfidence: e.occurredAtConfidence,
    }))

  // Which in-window meals are drug VEHICLES (a dose rode inside), and each meal's
  // intake — mirrors generate-signal/index.ts exactly (B-156 PR C1 / B-174).
  const liveDoses = input.doses.filter((d) => !droppedEventIds.has(d.eventId))
  const pairedEventIds = new Set<string>()
  for (const d of liveDoses) if (d.pairedEventId) pairedEventIds.add(d.pairedEventId)

  const mealEvents: MealEvent[] = []
  const mealIntakeById = new Map<string, IntakeRating | null>()
  const toMealEvent = (e: ReportEventInput & { meal: NonNullable<ReportEventInput['meal']> }): MealEvent => ({
      id: e.id,
      occurredAt: e.occurredAt,
      isMedicationVehicle: pairedEventIds.has(e.id),
      occurredAtConfidence: e.occurredAtConfidence,
      foodItemId: e.meal.foodItemId,
      // STILL THE PRIMARY ONLY, deliberately. B-351 slice 5 widened what the report
      // DISPLAYS to the full captured set; keying the CORRELATION on set membership is
      // slice 6 (Phase B), which needs the collinearity clustering that stops the engine
      // falsely blaming duck when it cannot separate duck from chicken (§7) — and is
      // `adversarial-reviewer`-mandatory. Feeding sets in here without that guardrail
      // would inflate the candidate family and credit collinear proteins. So the report
      // currently shows a wider exposure picture than it correlates over, which is the
      // spec's intended phase boundary, not an oversight.
      primaryProtein: e.meal.primaryProtein,
      // A MIXED BOWL (CUL-2052): the union of its components' primaries, on the same
      // primary-only footing as every plain meal above, so a minor component is never
      // the exposure the engine misses (§5.3). No food id stands for the bowl (T2).
      ...(e.meal.bowl
        ? {
            // A bowl read as its last recorded foods (CUL-2096) gives the engine no protein,
            // as the signal pipeline's `mapBowlRow` does: the set is stale.
            proteins: e.meal.bowl.lastRecorded
              ? []
              : [...new Set(e.meal.bowl.components.map((c) => c.primaryProtein).filter((p): p is string => !!p))],
            bowl: {
              status: e.meal.bowl.status,
              compositionKey: e.meal.bowl.compositionKey,
              components: e.meal.bowl.components.map((c) => ({ foodItemId: c.foodItemId, foodLabel: componentLabel(c) })),
            },
          }
        : {}),
      intakeRating: e.meal.intakeRating,
      foodType: e.meal.foodType,
      format: e.meal.format,
      foodLabel: mealFoodLabel(e.meal),
    })
  for (const e of windowEvents) {
    if (e.type !== 'meal' || !e.meal) continue
    mealIntakeById.set(e.id, e.meal.intakeRating)
    mealEvents.push(toMealEvent(e as ReportEventInput & { meal: NonNullable<ReportEventInput['meal']> }))
  }
  const intakeMealEvents: MealEvent[] | undefined = intakeEvents
    ?.filter((e) => e.type === 'meal' && e.meal)
    .map((e) => toMealEvent(e as ReportEventInput & { meal: NonNullable<ReportEventInput['meal']> }))

  // Free-fed standing exposures overlapping the window (B-040). meal_fed rows are
  // vet-report metadata, never standing exposures (detection contract).
  //
  // CUL-1086 (adversarial round 4, E3) — OR the bowl's INSTANTS cover a meal in the window. The
  // dates above are the toggling device's local days and the window is the requesting device's,
  // so across zones a bowl taken up late on the window's eve (LA) is dropped by date while its
  // instants still reach the window's first hours (New York): the bowl's "ate it all" then
  // became page 1's last full meal, where the live Signal (no filter) set it aside. Asked of the
  // shared intake predicate, over the meals actually in the window, so the report reads exactly
  // the arrangements the intake question can see.
  const windowMealEvents = windowEvents.filter((e) => e.type === 'meal' && e.meal)
  const coversAWindowMeal = (a: ReportFeedingArrangementInput): boolean => {
    const spans = parseFreeFedIntakeSpans([
      { foodItemId: a.foodItemId, createdAt: a.createdAt ?? null, activeFrom: a.activeFrom, activeUntil: a.activeUntil, endedAt: a.endedAt ?? null },
    ])
    return spans.length > 0 &&
      windowMealEvents.some((e) => isFreeFedIntakeMeal(e.meal!.foodItemId ?? null, Date.parse(e.occurredAt), spans))
  }
  const feedingArrangements: FeedingArrangement[] = input.feedingArrangements
    .filter((a) => a.method === 'free_choice')
    .filter((a) => {
      const fromNum = a.activeFrom ? dayNumber(a.activeFrom) : -Infinity
      const untilNum = a.activeUntil ? dayNumber(a.activeUntil) : Infinity
      return ((fromNum ?? -Infinity) <= scope.endDayNum && scope.startDayNum <= (untilNum ?? Infinity)) || coversAWindowMeal(a)
    })
    .map((a) => ({
      id: a.id,
      primaryProtein: a.primaryProtein,
      activeFrom: a.activeFrom,
      activeUntil: a.activeUntil,
      attributionConfidence: a.isShared ? ('low' as const) : ('high' as const),
      // CUL-1086 — the intake lane excludes a bowl's rating by instant (toggle-on to toggle-off).
      // The window-overlap filter above is right for it too: a bowl whose local dates miss the
      // window has instants that miss every meal inside it.
      foodItemId: a.foodItemId,
      createdAt: a.createdAt ?? null,
      endedAt: a.endedAt ?? null,
    }))

  // Medication confounder windows — regimen spans + administered dose POINTS in the
  // window (spec §8 / B-117 PR 9). Regimen DATE end pushed to end-of-day-inclusive,
  // and refused/missed/in-doubt-combo doses dropped, exactly as index.ts does.
  //
  // Visit summary PR-15 (S4 split, CUL-3054), the same rule as the Signal: under
  // `engines_v3_visit_origin`, a course a summary made with no dose logged builds no window, so it
  // neither suppresses a correlation nor caps its tier. "Logged" is read off the untrimmed dose
  // history, and a dose pull that did not read to the end excludes nothing (the shipped report).
  // Every other section still reads `input.medications` whole.
  const visitOriginOn = isEngineKeyOn(input.engineFlags, 'engines_v3_visit_origin')
  const dosed = visitOriginOn ? reportCourseDoseCredit(input) : null
  const medicationWindows: MedicationWindow[] = []
  for (const m of input.medications) {
    if (!mayConfound(m.id, m.visitOrigin, visitOriginOn, dosed)) continue
    medicationWindows.push({
      medicationItemId: m.medicationItemId,
      activeFrom: m.startedAt,
      activeUntil: regimenEndIso(m.endedAt),
    })
  }
  for (const d of liveDoses) {
    const dn = eventDayNumber(d.occurredAt, tz)
    if (dn === null || dn < scope.startDayNum || dn > scope.endDayNum) continue
    const w = doseToMedicationWindow({
      medicationItemId: d.medicationItemId,
      occurredAt: d.occurredAt,
      adherence: d.adherence,
      pairedVehicleIntake: d.pairedEventId ? (mealIntakeById.get(d.pairedEventId) ?? null) : null,
    })
    if (w) medicationWindows.push(w)
  }

  return {
    pet: {
      name: input.pet.name,
      species: input.pet.species,
      // B-422 — the same gate `generate-signal/index.ts` applies to the same flag,
      // because this feeds the SAME engine: it fully mutes detectors ⑧/⑨/⑩ and
      // promotes correlation to band 1. A trial nobody ended would otherwise
      // silence three dietary-pattern detectors on the vet report permanently.
      dietTrialActive: input.dietTrials.some((t) => {
        const endNum = trialLastDayNum(t, tz)
        return t.status === 'active' && (endNum === null || scope.endDayNum <= endNum)
      }),
    },
    symptomEvents,
    mealEvents,
    feedingArrangements,
    ...(intakeMealEvents
      ? {
          intakeMealEvents,
          // Every free-fed row: the intake lane sets a rating aside only inside its food's span,
          // by instant, so a row outside the meals' reach excludes nothing.
          intakeFeedingArrangements: input.feedingArrangements
            .filter((a) => a.method === 'free_choice')
            .map((a) => ({
              id: a.id,
              primaryProtein: a.primaryProtein,
              activeFrom: a.activeFrom,
              activeUntil: a.activeUntil,
              attributionConfidence: a.isShared ? ('low' as const) : ('high' as const),
              foodItemId: a.foodItemId,
              createdAt: a.createdAt ?? null,
              endedAt: a.endedAt ?? null,
            })),
        }
      : {}),
    medicationWindows,
    ...weightLaneFor(input, droppedEventIds, scope.detectionNowIso === input.now ? undefined : scope.detectionNowIso),
    timezone: input.timezone ?? undefined,
    now: scope.detectionNowIso,
  }
}

/**
 * CUL-2026 — the weight lane's input, under the key Home's weight card sits behind
 * (`engines_v3_en8`, generate-signal/index.ts 1f), so a loss Home shows leads the band too and a
 * loss Home cannot show yet stays off both. Every live reading with a source, not the window's:
 * the lane anchors on the highest reading in its own year, measured back from `now`. On a past
 * window `cutoffIso` (the window's end) drops later readings; assembly runs it again at real-now.
 */
export function weightLaneFor(
  input: ReportInput,
  droppedEventIds: Set<string>,
  cutoffIso?: string,
): { weight?: WeightLaneInput } {
  if (!isEngineKeyOn(input.engineFlags, 'engines_v3_en8') || !input.weightHistory) return {}
  // As of a past window's end, a reading after that end is not the window's (the lane's own
  // 10-minute future slack would otherwise date a flag on the next local day: adversarial pass).
  const cutoffMs = cutoffIso === undefined ? null : parseMs(cutoffIso)
  const readings: WeightLaneInput['readings'] = []
  for (const w of input.weightHistory) {
    if (droppedEventIds.has(w.eventId) || w.source === undefined) continue
    const ms = parseMs(w.occurredAt)
    if (cutoffMs !== null && ms !== null && ms > cutoffMs) continue
    readings.push({
      kg: w.weightKg,
      occurredAt: w.occurredAt,
      source: w.source,
      ...(w.sourceBasis !== undefined ? { sourceBasis: w.sourceBasis } : {}),
      ...(w.createdAt !== undefined ? { createdAt: w.createdAt } : {}),
    })
  }
  return { weight: { readings, dateOfBirth: input.pet.dateOfBirth } }
}

/** A regimen's DATE end is inclusive of the whole day → push to end-of-day (mirrors generate-signal/index.ts). */
function regimenEndIso(endedAt: string | null): string | null {
  if (endedAt == null) return null
  const ms = Date.parse(`${endedAt}T00:00:00Z`)
  if (Number.isNaN(ms)) return endedAt
  return new Date(ms + MS_PER_DAY).toISOString()
}

function runDetection(detInput: DetectionInput, config: DetectionConfig): DetectionExtract {
  // Signals v2 composition (CUL-564). The report renders the v2 timing taxonomy: a lone ⑤
  // (`postprandial_timing`), its empty-stomach mirror `empty_stomach_timing` (L1), and the merged
  // ⑤+L1 `timing_story` — which is the point of the adoption, since the pre-v2 path silently dropped
  // a ⑤ once it merged into a story the report ignored. The two OTHER v2 lanes are deliberately NOT
  // surfaced here (the switch drops them explicitly, below): L2 `trial_response` (the report's
  // dedicated diet-trial section answers that at higher fidelity — PM 2026-08-21) and L4
  // `gap_shortening` (a sub-floor watching row the report's §8.5 Established-only discipline excludes;
  // Appendix A + the §3.5 trend chart already carry the cadence — Dr. Chen 2026-08-21).
  const ranked = detectSignals(detInput, config)
  const established: EstablishedCorrelation[] = []
  const early: EstablishedCorrelation[] = []
  const timing: TimingFinding[] = []
  let intakeDecline: IntakeDeclineFinding | null = null
  let refusedUsualFood: IntakeDeclineFinding | null = null
  const chronicity: SymptomChronicityFinding[] = []
  const worsening: SymptomWorseningFinding[] = []
  const burden: SymptomBurdenFinding[] = []
  const weightLoss: WeightLossFinding[] = []
  const otherSafety: string[] = []

  for (const { finding } of ranked) {
    switch (finding.type) {
      case 'food_symptom_correlation': {
        const f = finding as CorrelationFinding
        // §8.5 as amended by CUL-1978 (PM, 2026-10-18): Established is a finding; Early is
        // carried apart, so the null line can name it instead of telling a vet to stop
        // looking while Home shows the same protein as an early pattern.
        ;(f.tier === 'established' ? established : early).push({
          symptomType: f.symptomType,
          protein: f.protein,
          proteins: f.proteins,
          matchedPairs: f.matchedPairs,
          caseExposed: f.caseExposed,
          controlExposed: f.controlExposed,
          riskDifference: f.riskDifference,
          pValue: f.pValue,
          symptomEventCount: f.symptomEventCount,
          correlationWindowHours: f.correlationWindowHours,
        })
        break
      }
      case 'intake_decline':
        intakeDecline = reportIntakeOf(intakeDecline, finding as IntakeDeclineFinding)
        if ((finding as IntakeDeclineFinding).trigger === 'refused_normal_food') refusedUsualFood ??= finding as IntakeDeclineFinding
        break
      case 'symptom_chronicity':
        // Every course, in the engine's rank order — the ranked list is already sorted
        // (longest span leads), so the report's flag order matches Home's card order.
        chronicity.push(finding as SymptomChronicityFinding)
        break
      case 'symptom_worsening':
        worsening.push(finding as SymptomWorseningFinding)
        break
      case 'postprandial_timing': {
        const f = finding as PostprandialTimingFinding
        timing.push({
          kind: 'postprandial_timing',
          symptomType: f.symptomType,
          windowDays: f.windowDays,
          detail: {
            rapidCount: f.rapidCount,
            eligibleCount: f.eligibleCount,
            totalEpisodes: f.totalEpisodes,
            rapidWindowMinutes: f.rapidWindowMinutes,
            medianMinutesSinceFeeding: f.medianMinutesSinceFeeding,
          },
        })
        break
      }
      case 'timeofday_clustering': {
        const f = finding as TimeOfDayClusteringFinding
        timing.push({
          kind: 'timeofday_clustering',
          symptomType: f.symptomType,
          windowDays: f.windowDays,
          detail: {
            clusterStartLocalHour: f.clusterStartLocalHour,
            clusterWindowHours: f.clusterWindowHours,
            clusterCount: f.clusterCount,
            eligibleCount: f.eligibleCount,
            totalEpisodes: f.totalEpisodes,
            timezone: f.timezone,
          },
        })
        break
      }
      case 'empty_stomach_timing': {
        // L1 (Signals v2, CUL-564) — the ⑤ mirror: vomiting ≥ longGapHours after the last meal (the
        // empty-stomach / long-fast band). Band-named only — the report states the timing, the vet
        // makes the bilious/BVS inference.
        const f = finding as EmptyStomachTimingFinding
        timing.push({
          kind: 'empty_stomach_timing',
          symptomType: f.symptomType,
          windowDays: f.windowDays,
          detail: {
            longCount: f.longCount,
            eligibleCount: f.eligibleCount,
            totalEpisodes: f.totalEpisodes,
            longGapHours: f.longGapHours,
            medianHoursSinceFeeding: f.medianHoursSinceFeeding,
          },
        })
        break
      }
      case 'timing_story': {
        // The merged ⑤+L1 card (Signals v2, CUL-564). The report renders both bands in one line; the
        // per-phenotype `rapid`/`long` evidence blocks are always present in a story (the merge fires
        // only when both lanes did). This is the card the pre-v2 report path silently dropped, taking
        // the ⑤ with it.
        const f = finding as TimingStoryFinding
        timing.push({
          kind: 'timing_story',
          symptomType: f.symptomType,
          windowDays: f.windowDays,
          detail: {
            rapidCount: f.rapid.count,
            longCount: f.long.count,
            eligibleCount: f.eligibleCount,
            totalEpisodes: f.totalEpisodes,
            rapidWindowMinutes: f.rapidWindowMinutes,
            longGapHours: f.longGapHours,
            medianMinutesSinceFeeding: f.rapid.medianMinutesSinceFeeding,
            medianHoursSinceFeeding: f.long.medianHoursSinceFeeding,
          },
        })
        break
      }
      // The v2 lanes the report deliberately does NOT surface (CUL-564), made explicit so the
      // exclusion is an auditable decision, not an accidental `default` drop:
      //  • trial_response (L2) — the report's dedicated diet-trial section renders this at higher
      //    fidelity; a second count block would duplicate it and risk a contradicting denominator.
      //  • gap_shortening (L4) — a sub-floor watching row; §8.5's Established-only discipline keeps
      //    it off the report, and Appendix A + the §3.5 trend chart already carry the cadence.
      case 'trial_response':
      case 'gap_shortening':
      // CUL-3463: a request to the owner for a second weigh-in, not a finding. The report prints
      // every reading, and its weight flag stays a confirmed drop.
      case 'weight_recheck':
        break
      case 'symptom_burden':
        burden.push(finding as SymptomBurdenFinding)
        break
      case 'weight_loss':
        weightLoss.push(finding as WeightLossFinding)
        break
      // 'reflection' is owner-side only — never on the clinical report. A SAFETY finding that
      // lands here is one the report does not detail; it is still named in the band.
      default:
        if (finding.priorityClass === 'safety' && !otherSafety.includes(finding.type)) otherSafety.push(finding.type)
        break
    }
  }

  // The honest "no established threshold — X is in most of what the pet eats" needs the
  // staple. Reuse the coverage engine (it computes exactly this), don't re-derive — but
  // only when there's NO established correlation, since the staple line is the copy for
  // exactly the no-threshold case (skip the extra engine pass otherwise).
  let stapleProtein: string | null = null
  if (established.length === 0) {
    for (const c of detectCoverage(detInput, config)) {
      if (c.type === 'staple_washout') {
        stapleProtein = (c as StapleWashoutDiagnostic).protein
        break
      }
    }
  }

  return { established, early, timing, intakeDecline, refusedUsualFood, chronicity, worsening, burden, weightLoss, otherSafety, stapleProtein }
}

// ── Top-level assembly ────────────────────────────────────────────────────────

/**
 * Assemble the immutable report snapshot from pulled rows + the resolved window.
 * Pure and deterministic — the ONLY entry point. Order of operations matters:
 *   1. resolve the scope window (§6)
 *   2. de-dup ALL events (§5.11), then scope to the window
 *   3. aggregate every section over the deduped, windowed set (denominators baked in)
 *   4. reuse the detection engine over the window for correlations + safety flags
 *   5. compose safety flags (present blood/foreign lead, §2/§5.9), never a false all-clear (§5.3)
 */
/**
 * The record edge (CUL-2283): the record's last entry and its silence, measured to the REPORT DATE.
 *
 * Reads `events` already deduped across the whole pull, which runs from the lookback to `now` with
 * no upper bound, so every entry after a window that closes early is in hand. The report day is
 * derived exactly as `resolveScope` derives "today", so the custom window's clamp and this agree.
 */
/** A look, as the record edge reads it: its stored day and its outcome (null when unread). */
export interface RecordEdgeLook {
  localDay: string | null
  occurredAt: string
  outcome: string | null
}

export function recordEdgeOf(
  events: ReadonlyArray<Pick<ReportEventInput, 'type' | 'occurredAt' | 'meal'>>,
  looks: ReadonlyArray<RecordEdgeLook>,
  doses: ReadonlyArray<Pick<ReportDoseInput, 'occurredAt' | 'adherence'>>,
  windowEndDayNum: number,
  nowIso: string,
  tz: string | null,
): RecordEdge {
  const nowMs = parseMs(nowIso) ?? 0
  const reportKey = localDayKey(nowIso, tz) ?? new Date(nowMs).toISOString().slice(0, 10)
  const reportDayNum = dayNumber(reportKey) ?? Math.round(nowMs / MS_PER_DAY)
  let lastDn: number | null = null
  let afterLastDn: number | null = null
  let futureLastDn: number | null = null
  let afterWindowEntries = 0
  let afterWindowSymptomEntries = 0
  let afterWindowMeals = 0
  let afterWindowMealsNotFinished = 0
  let afterWindowMealsRefused = 0
  let afterWindowMealsUnrated = 0
  let afterWindowObservations = 0
  let futureDatedEntries = 0
  let futureDatedSymptomEntries = 0
  for (const e of events) {
    const dn = eventDayNumber(e.occurredAt, tz)
    if (dn === null) continue
    // A row dated after the report is disclosed on its own, never the last entry and never "after
    // the window": it may neither shorten the stated silence nor stand in for logging that did not happen.
    if (dn > reportDayNum) {
      futureDatedEntries++
      if (REPORT_SYMPTOM_SET.has(e.type)) futureDatedSymptomEntries++
      if (futureLastDn === null || dn > futureLastDn) futureLastDn = dn
      continue
    }
    if (lastDn === null || dn > lastDn) lastDn = dn
    if (dn <= windowEndDayNum) continue
    afterWindowEntries++
    if (afterLastDn === null || dn > afterLastDn) afterLastDn = dn
    if (REPORT_SYMPTOM_SET.has(e.type)) afterWindowSymptomEntries++
    if (e.type === 'other') afterWindowObservations++
    // By the EVENT's type, not the meal row: a meal whose child row has not synced yet carries
    // `meal: null` and is still a meal, with no rating anyone can read (adversarial pass 3).
    if (e.type === 'meal') {
      afterWindowMeals++
      const rating = e.meal?.intakeRating ?? null
      if (rating === null) afterWindowMealsUnrated++
      else if (rating !== 'all') {
        afterWindowMealsNotFinished++
        if (rating === 'refused') afterWindowMealsRefused++
      }
    }
  }
  let afterWindowDosesNotGiven = 0
  for (const d of doses) {
    const dn = eventDayNumber(d.occurredAt, tz)
    if (dn === null || dn <= windowEndDayNum || dn > reportDayNum) continue
    if (d.adherence === 'missed' || d.adherence === 'refused' || d.adherence === 'partial') afterWindowDosesNotGiven++
  }
  let lastLookDn: number | null = null
  const lookDays = new Map<number, { marked: boolean; unread: boolean }>()
  for (const l of looks) {
    const dn = l.localDay !== null ? dayNumber(l.localDay) : eventDayNumber(l.occurredAt, tz)
    if (dn === null || dn > reportDayNum) continue
    if (lastLookDn === null || dn > lastLookDn) lastLookDn = dn
    if (dn <= windowEndDayNum) continue
    const day = lookDays.get(dn) ?? { marked: false, unread: false }
    if (l.outcome === 'observed') day.marked = true
    else if (l.outcome !== 'nothing_unusual') day.unread = true
    lookDays.set(dn, day)
  }
  const key = (dn: number | null): string | null => (dn === null ? null : dayKeyFromNumber(dn))
  return {
    reportDate: dayKeyFromNumber(reportDayNum),
    lastEntryDate: key(lastDn),
    lastEntryDaysBeforeReport: lastDn === null ? null : reportDayNum - lastDn,
    windowEndDaysBeforeReport: Math.max(0, reportDayNum - windowEndDayNum),
    afterWindowEntries,
    afterWindowSymptomEntries,
    afterWindowMeals,
    afterWindowMealsNotFinished,
    afterWindowMealsRefused,
    afterWindowMealsUnrated,
    afterWindowObservations,
    afterWindowDosesNotGiven,
    afterWindowLastDate: key(afterLastDn),
    futureDatedEntries,
    futureDatedSymptomEntries,
    futureDatedLastDate: key(futureLastDn),
    lastLookDate: key(lastLookDn),
    afterWindowLookDays: lookDays.size,
    afterWindowLookDaysMarked: [...lookDays.values()].filter((d) => d.marked).length,
    // A day marked by one look is marked, whatever its other looks say; only an unmarked day is unread.
    afterWindowLookDaysUnread: [...lookDays.values()].filter((d) => !d.marked && d.unread).length,
  }
}

export function assembleReport(input: ReportInput): ReportSnapshot {
  const tz = input.timezone
  const nowMs = parseMs(input.now) ?? 0
  const scope = resolveScope(input)
  const { startDayNum, endDayNum, windowDays } = scope

  const inWindowDay = (dn: number | null): boolean => dn !== null && dn >= startDayNum && dn <= endDayNum
  const inWindow = (iso: string): boolean => inWindowDay(eventDayNumber(iso, tz))

  // Analysis lookups + the completed set (drives dedup representative choice).
  const analysisByEvent = new Map<string, ReportAiAnalysisInput>()
  const completedAnalysisEventIds = new Set<string>()
  for (const a of input.aiAnalyses) {
    analysisByEvent.set(a.eventId, a)
    if (a.status === 'completed') completedAnalysisEventIds.add(a.eventId)
  }

  // ── The look's own parent event never enters this report's counts (§5.6, §10.5) ──
  //
  // `index.ts` pulls `events` with EVERY type, so production always hands assembly one
  // `check_in` row per look — and the type-agnostic denominators counted them. Measured
  // on one record, 28 answered days over a 46-day window: the letterhead went from "3
  // days with a log" to "31", the trend's second half from "0 of 23 days logged" to "23
  // of 23", and the caveat from "nothing was logged on 43 of 46 days, which could mask
  // events" to "on 15 of 46". The strongest do-not-read-this-fall-as-improvement
  // disclosure the report has, bought by tapping a chip once a day — CUL-787's cough
  // defect re-created by the app's own prompt.
  //
  // §5.6 forbids it in one line: a look "joins no coverage line of any other surface".
  // Filtered HERE, at the input boundary, rather than at each denominator: a look is not
  // an event this report counts ANYWHERE, and a type-by-type exclusion is a list that the
  // next type-agnostic count forgets to join. Its own block reads `input.lookRows`, which
  // is a different pull entirely.
  //
  // This is the report half of CUL-891.
  const countableEvents = input.events.filter((e) => e.type !== LOOK_EVENT_TYPE)

  // §5.11 — de-dup across the full pull (window-aware representative so a boundary-
  // straddling duplicate can't drop a genuine in-window bout), then scope to the window.
  const { events: dedupedAll, droppedEventIds } = dedupeEvents(
    countableEvents,
    completedAnalysisEventIds,
    (e) => inWindow(e.occurredAt),
  )
  const windowEvents = dedupedAll.filter((e) => inWindow(e.occurredAt))

  // Logging-coverage denominators (§5.1) — distinct local days with ANY logged event.
  const loggedDayNums = new Set<number>()
  let firstLoggedDayNum: number | null = null
  let lastLoggedDayNum: number | null = null
  for (const e of windowEvents) {
    const dn = eventDayNumber(e.occurredAt, tz)
    if (dn === null) continue
    loggedDayNums.add(dn)
    if (firstLoggedDayNum === null || dn < firstLoggedDayNum) firstLoggedDayNum = dn
    if (lastLoggedDayNum === null || dn > lastLoggedDayNum) lastLoggedDayNum = dn
  }
  const loggedDays = loggedDayNums.size

  const numBuckets = Math.max(1, Math.ceil(windowDays / WEEK_DAYS))
  const bucketIndexOfDay = (dn: number): number =>
    Math.min(numBuckets - 1, Math.max(0, Math.floor((dn - startDayNum) / WEEK_DAYS)))
  const bucketStartDates = Array.from({ length: numBuckets }, (_, i) =>
    dayKeyFromNumber(startDayNum + i * WEEK_DAYS),
  )

  // ── The ONE window partition (B-532) ─────────────────────────────────────────
  // Day-exact, symmetric, and computed once: the per-symptom delta, the delta's own
  // sparse-logging caveats and `atAGlance.firstHalfLoggedDays`/`secondHalfLoggedDays`
  // all read it, so the caveat can never qualify a partition other than the one it is
  // printed under. `halfDays === 0` (a window under 8 days) means no comparison.
  // Logged days per weekly bucket — shared by every symptom's chart (B-532). Counted once
  // over `loggedDayNums`, so it cannot disagree with `atAGlance.loggedDays` or with the
  // per-half counts below.
  const loggedDaysByBucket = new Array(numBuckets).fill(0)
  for (const dn of loggedDayNums) loggedDaysByBucket[bucketIndexOfDay(dn)]++

  // ONE RULE, TWO SPANS (B-600). The arithmetic lives in `trial.ts.halfPartition`
  // because a second copy of it existed here and in `loggingDensity`, and the two
  // disagreed about the odd middle day — invisible while their spans differed, a
  // self-contradiction on the same page the moment a truncated window made them
  // coincide. The MINIMUM is still this caller's own.
  const partition = halfPartition(startDayNum, endDayNum)
  const halfDays = windowDays >= TREND_HALF_MIN_WINDOW_DAYS ? partition.halfDays : 0
  const firstHalfEndDayNum = partition.firstEndDayIndex
  const lastHalfStartDayNum = partition.lastStartDayIndex
  const inFirstHalf = (dn: number): boolean => halfDays > 0 && dn <= firstHalfEndDayNum
  const inLastHalf = (dn: number): boolean => halfDays > 0 && dn >= lastHalfStartDayNum

  // The days each bucket spans, and the under-floor weeks overlapping each half (CUL-1995). One
  // derivation, shared by every symptom like `loggedDaysByBucket`, so the chart's "not read" mark
  // and the half trend's named week cannot disagree about which weeks are thin.
  const bucketDays = Array.from({ length: numBuckets }, (_, i) => Math.min(WEEK_DAYS, windowDays - i * WEEK_DAYS))
  const thinWeeksIn = (fromDn: number, toDn: number): ThinWeek[] => {
    const out: ThinWeek[] = []
    for (let i = 0; i < numBuckets; i++) {
      const bStart = startDayNum + i * WEEK_DAYS
      const bEnd = bStart + bucketDays[i] - 1
      if (bEnd < fromDn || bStart > toDn) continue
      // A part week (the window's 1–3-day tail) is held to the same SHARE, not the absolute 4:
      // fully logged, it is not thin, or every falling pair on a 7k+1..7k+3-day window would be
      // withheld for ever (adversarial pass 1, finding 6). The chart's bar keeps the absolute
      // floor, so a short tail still never draws a `0` that looks like a full week's.
      const floor = Math.min(SYMPTOM_WEEK_MIN_LOGGED_DAYS, Math.ceil(COVERAGE_FLOOR * bucketDays[i]))
      if ((loggedDaysByBucket[i] ?? 0) >= floor) continue
      out.push({
        startDate: dayKeyFromNumber(bStart),
        endDate: dayKeyFromNumber(bEnd),
        loggedDays: loggedDaysByBucket[i] ?? 0,
        days: bucketDays[i],
      })
    }
    return out
  }
  const thinWeeks =
    halfDays > 0
      ? { first: thinWeeksIn(startDayNum, firstHalfEndDayNum), last: thinWeeksIn(lastHalfStartDayNum, endDayNum) }
      : { first: [], last: [] }

  // ── Late logging (CUL-2001) ──────────────────────────────────────────────────
  // Each kept entry's EARLIEST logged instant across the raw rows it stands for, so a bout one
  // row of which was logged promptly reads as prompt (the record did catch it as it happened).
  const loggedAtById = new Map(countableEvents.map((e) => [e.id, e.loggedAt]))
  const lateLagDays = (e: (typeof windowEvents)[number]): { days: number; loggedMs: number } | null => {
    // A found entry ("sometime in this window") is measured from the window's LATEST edge: a pile
    // found this morning and logged ten minutes later was recorded when it was found, and its
    // midpoint `occurredAt` would call it a day late (adversarial pass 1, finding 7).
    const anchor = e.occurredAtConfidence === 'window' && e.occurredAtLatest ? e.occurredAtLatest : e.occurredAt
    const occurredMs = Date.parse(anchor)
    if (!Number.isFinite(occurredMs)) return null
    let firstLoggedMs: number | null = null
    for (const id of e.memberEventIds.length > 0 ? e.memberEventIds : [e.id]) {
      const ms = Date.parse(loggedAtById.get(id) ?? '')
      if (Number.isFinite(ms) && (firstLoggedMs === null || ms < firstLoggedMs)) firstLoggedMs = ms
    }
    if (firstLoggedMs === null) return null
    const lagMs = firstLoggedMs - occurredMs
    return lagMs >= LATE_LOG_MIN_HOURS * 3_600_000 ? { days: Math.floor(lagMs / 86_400_000), loggedMs: firstLoggedMs } : null
  }

  // ── Per-symptom aggregates (§3.5, §5.1) ──────────────────────────────────────
  const symptoms: SymptomAggregate[] = []
  for (const type of REPORT_SYMPTOM_TYPES) {
    const incidents = windowEvents.filter((e) => e.type === type)
    if (incidents.length === 0) continue
    const dayNums = new Set<number>()
    const weeklyBuckets = new Array(numBuckets).fill(0)
    let firstOnset: string | null = null
    let lastOnset: string | null = null
    let firstHalfCount = 0
    let lastHalfCount = 0
    let middleCount = 0
    let lateCount = 0
    let lateMin = Infinity
    let lateMax = 0
    let lateLoggedFirstMs = Infinity
    let lateLoggedLastMs = -Infinity
    for (const e of incidents) {
      const lag = lateLagDays(e)
      if (lag !== null) {
        lateCount++
        lateMin = Math.min(lateMin, lag.days)
        lateMax = Math.max(lateMax, lag.days)
        lateLoggedFirstMs = Math.min(lateLoggedFirstMs, lag.loggedMs)
        lateLoggedLastMs = Math.max(lateLoggedLastMs, lag.loggedMs)
      }
      const dn = eventDayNumber(e.occurredAt, tz)
      if (dn !== null) {
        dayNums.add(dn)
        weeklyBuckets[bucketIndexOfDay(dn)]++
        if (inFirstHalf(dn)) firstHalfCount++
        else if (inLastHalf(dn)) lastHalfCount++
        // THE EXCLUDED MIDDLE DAY IS COUNTED, NOT DISCARDED (B-600, cold read r13).
        else if (halfDays > 0) middleCount++
      }
      if (firstOnset === null || e.occurredAt < firstOnset) firstOnset = e.occurredAt
      if (lastOnset === null || e.occurredAt > lastOnset) lastOnset = e.occurredAt
    }
    symptoms.push({
      type,
      count: incidents.length,
      symptomDays: dayNums.size,
      windowDays,
      loggedDays,
      firstOnset,
      lastOnset,
      weeklyBuckets,
      bucketStartDates,
      loggedDaysByBucket,
      bucketDays,
      lateLogged:
        lateCount > 0
          ? {
              count: lateCount,
              minDays: lateMin,
              maxDays: lateMax,
              oneSittingDay: (() => {
                if (lateCount < 2 || lateLoggedLastMs - lateLoggedFirstMs > ONE_SITTING_HOURS * 3_600_000) return null
                const dn = eventDayNumber(new Date(lateLoggedFirstMs).toISOString(), tz)
                return dn === null ? null : dayKeyFromNumber(dn)
              })(),
            }
          : null,
      trendHalves:
        halfDays > 0
          ? {
              days: halfDays,
              firstCount: firstHalfCount,
              lastCount: lastHalfCount,
              firstStartDate: dayKeyFromNumber(startDayNum),
              firstEndDate: dayKeyFromNumber(firstHalfEndDayNum),
              lastStartDate: dayKeyFromNumber(lastHalfStartDayNum),
              lastEndDate: dayKeyFromNumber(endDayNum),
              middleCount,
              middleDate: windowDays % 2 === 1 ? dayKeyFromNumber(firstHalfEndDayNum + 1) : null,
              thinWeeks,
            }
          : null,
    })
  }
  symptoms.sort((a, b) => b.count - a.count || a.type.localeCompare(b.type))
  const primarySymptom = symptoms.length > 0 ? { type: symptoms[0].type, count: symptoms[0].count } : null
  const totalSymptomIncidents = symptoms.reduce((s, x) => s + x.count, 0)

  // ── Vomit phenotype (§3.6, §5.9, §5.10) ──────────────────────────────────────
  const vomitIncidents = windowEvents.filter((e) => e.type === 'vomit')
  let vomitPhenotype: VomitPhenotype | null = null
  if (vomitIncidents.length > 0) {
    const states = { completed: 0, uncertain: 0, failed: 0, pending: 0 }
    const contentsMix: Record<VomitContentCategory, number> = {
      food: 0,
      bile: 0,
      hairball: 0,
      foam_liquid: 0,
      grass: 0,
      unsure: 0,
    }
    const consistencyDistribution: Record<string, number> = {}
    const colourDistribution: Record<string, number> = {}
    const bloodPresent: VomitPhenotype['bloodPresent'] = []
    const foreignPresent: VomitPhenotype['foreignPresent'] = []
    let withAnalysis = 0
    let reviewedCount = 0
    for (const e of vomitIncidents) {
      // §5.9 present-only — escalate on blood/foreign present in ANY member of the collapsed
      // bout (any status), NEVER folding `unsure`/`none_visible`/`no` into a "0 of N". A flag
      // on a dropped duplicate must still lead the safety band.
      const present = unionPresentFlags(e.memberEventIds, analysisByEvent)
      if (present.bloodKind) bloodPresent.push({ eventId: e.id, occurredAt: e.occurredAt, kind: present.bloodKind })
      if (present.foreignPresent) foreignPresent.push({ eventId: e.id, occurredAt: e.occurredAt, note: present.foreignNote })

      // The four-state disclosure + assessed aggregate use the incident's BEST-status member
      // (completed preferred) — read across all members so a photographed bout keeps its read
      // even when the representative log is an empty duplicate.
      const a = pickIncidentAnalysis(e.memberEventIds, analysisByEvent)
      if (!a) continue
      withAnalysis++
      switch (a.status) {
        case 'completed':
          states.completed++
          break
        case 'uncertain':
          states.uncertain++
          break
        case 'failed':
          states.failed++
          break
        default:
          states.pending++
          break
      }
      // §5.10 — the descriptive contents/consistency aggregate is over the ASSESSED
      // (completed) set only; uncertain/failed/pending contribute NO phenotype content.
      if (a.status === 'completed') {
        contentsMix[classifyVomitContents(a)]++
        if (a.consistency) consistencyDistribution[a.consistency] = (consistencyDistribution[a.consistency] ?? 0) + 1
        // 'unsure' is NOT a legible colour and never enters the tally — the stool loop's rule
        // (below), applied to the enum migration 013 gives this field. A read that could not
        // name a colour is already disclosed by the assessed denominator; counting it as a
        // category would invent a reading the photo does not carry.
        if (a.colour && a.colour !== 'unsure') colourDistribution[a.colour] = (colourDistribution[a.colour] ?? 0) + 1
        if (a.editedAt) reviewedCount++
      }
    }
    vomitPhenotype = {
      totalIncidents: vomitIncidents.length,
      withAnalysis,
      states,
      assessedCount: states.completed,
      contentsMix,
      consistencyDistribution,
      colourDistribution,
      bloodPresent,
      foreignPresent,
      reviewedCount,
    }
  }

  // ── Stool characteristics (§3.7) — normal vs loose; null when no stool events ─
  // Counts are over COLLAPSED incidents (survivors), owner-described. The AI photo-read layer
  // (migration 034 / analyze-stool, PR 7) is aggregated below with the same §5.9/§5.10 discipline
  // as vomit: descriptive Bristol/colour over the assessed set only; blood/mucus present-only,
  // unioned across every member of a collapsed incident so a flag on a dropped duplicate surfaces.
  const stoolIncidents = windowEvents.filter((e) => e.type === STOOL_NORMAL_TYPE || e.type === DIARRHEA_TYPE)
  const stoolNormal = windowEvents.filter((e) => e.type === STOOL_NORMAL_TYPE).length
  const stoolLoose = windowEvents.filter((e) => e.type === DIARRHEA_TYPE).length
  let stool: StoolCharacteristics | null = null
  if (stoolNormal + stoolLoose > 0) {
    const states = { completed: 0, uncertain: 0, failed: 0, pending: 0 }
    const consistencyDistribution: Record<string, number> = {}
    const colourDistribution: Record<string, number> = {}
    const bloodPresent: StoolAiReads['bloodPresent'] = []
    const mucusPresent: StoolAiReads['mucusPresent'] = []
    let withAnalysis = 0
    let reviewedCount = 0
    for (const e of stoolIncidents) {
      // §5.9 present-only — blood/mucus present in ANY member of the collapsed bout (any status).
      const present = stoolUnionPresentFlags(e.memberEventIds, analysisByEvent)
      if (present.bloodPresent) bloodPresent.push({ eventId: e.id, occurredAt: e.occurredAt, kind: present.bloodKind })
      if (present.mucusPresent) mucusPresent.push({ eventId: e.id, occurredAt: e.occurredAt })

      // Four-state disclosure + descriptive aggregate use the incident's BEST-status member.
      const a = pickIncidentAnalysis(e.memberEventIds, analysisByEvent)
      if (!a) continue
      withAnalysis++
      switch (a.status) {
        case 'completed':
          states.completed++
          break
        case 'uncertain':
          states.uncertain++
          break
        case 'failed':
          states.failed++
          break
        default:
          states.pending++
          break
      }
      // §5.10 — Bristol/colour aggregate over ASSESSED (completed) only; 'unsure' is not a legible read.
      if (a.status === 'completed') {
        if (a.stoolConsistency && a.stoolConsistency !== 'unsure') {
          consistencyDistribution[a.stoolConsistency] = (consistencyDistribution[a.stoolConsistency] ?? 0) + 1
        }
        if (a.stoolColour && a.stoolColour !== 'unsure') {
          colourDistribution[a.stoolColour] = (colourDistribution[a.stoolColour] ?? 0) + 1
        }
        if (a.editedAt) reviewedCount++
      }
    }
    const ai: StoolAiReads | null =
      withAnalysis > 0
        ? {
            totalIncidents: stoolNormal + stoolLoose,
            withAnalysis,
            states,
            assessedCount: states.completed,
            consistencyDistribution,
            colourDistribution,
            bloodPresent,
            mucusPresent,
            reviewedCount,
          }
        : null
    stool = {
      total: stoolNormal + stoolLoose,
      normalCount: stoolNormal,
      looseCount: stoolLoose,
      windowDays,
      loggedDays,
      normalShortcut: withStoolSplit(normalShortcutDisclosure(input.captureChanges, scope, tz), stoolIncidents, loggedDayNums, scope, tz),
      ai,
    }
  }

  // ── Weight (§3.3, B-186) ──────────────────────────────────────────────────────
  // Weigh-ins arrive in their OWN array (weightChecks), NOT in input.events, so the
  // type-and-minute event de-dup never sees them — and it deliberately excludes
  // weight_check anyway, because a distinct weight VALUE means two genuine readings are
  // not duplicates (DEDUP_OBSERVATION_TYPES note). But a double-tap / offline-sync retry
  // produces two near-simultaneous rows for ONE weigh-in, which would inflate readingCount
  // and draw a phantom point on the sparkline (adversarial finding A5). So collapse readings
  // under a minute apart, keeping the one ENTERED last (last-write-wins, the project's
  // sync-conflict rule) — a correction wins whichever clock time it carries, a retry of the
  // same value is idempotent. Distinct readings minutes+ apart are always preserved.
  // First drop any weigh-in whose PARENT event was collapsed by the type-and-minute event
  // de-dup (only reachable if the I/O shell also placed the weight_check event in input.events
  // — weight_check is in DEDUP_OBSERVATION_TYPES; a no-op when weightChecks is a standalone
  // pull), then apply the near-simultaneous collapse below for the standalone-array case.
  // An owner's ESTIMATE is listed, never counted (weight lane §4.2, §6.5): it is never plotted,
  // never the "latest weigh-in" on the signalment or the tile, and never decides the empty state.
  // Adversarial pass 1 on CUL-2286: an estimate of 5.00 kg read as the latest weigh-in on the tile
  // and the signalment line over a confirmed 20% loss.
  // Estimates leave BEFORE the retry collapse, never after (adversarial pass 2, QUIET): the collapse
  // keeps the last entered of two rows under a minute apart, so a scale reading of 4.10 kg followed 30 s
  // later by an estimate was collapsed into the estimate, and dropping the estimate then erased an
  // 18% loss. A scale reading and an estimate are never one weigh-in; each list collapses its own.
  const isEstimate = (r: ReportWeightCheckInput): boolean => r.source === 'estimate'
  const allReadings = dedupeWeighIns(input.weightChecks.filter((r) => !isEstimate(r)), droppedEventIds)
  const latestOverall = allReadings.length > 0 ? allReadings[allReadings.length - 1] : null
  const windowReadings = allReadings.filter((r) => inWindow(r.occurredAt))
  // CUL-2286 (VR2-6) — EVERY weight change on the page comes from `weightStory()` (spec §5.8,
  // WG-1), at the window's end, over the lane's whole read when the shell passed it (its window
  // is 12 months, wider than the lookback) and through the SAME retry collapse: a double-tap
  // pair that differs by a correction must never confirm itself as a level.
  // With the lane on it gets the flag's own list instead, replaced entries and all (the story
  // collapses them itself): a list already collapsed can lose the raise the flag stands on
  // (CUL-3478, adversarial pass 1).
  const weightLaneOn = isEngineKeyOn(input.engineFlags, 'engines_v3_en8')
  const storyReadings = input.weightHistory && weightLaneOn
    ? input.weightHistory.filter((r) => !isEstimate(r) && !droppedEventIds.has(r.eventId))
    : input.weightHistory
    ? dedupeWeighIns(input.weightHistory.filter((r) => !isEstimate(r)), droppedEventIds)
    : allReadings
  const weightChange = weightChangeOf(storyReadings, scope.detectionNowIso, input.pet.dateOfBirth, tz, weightLaneOn)
  const weight = buildWeightSection(latestOverall, windowReadings, weightChange, tz)
  weight.notCounted = dedupeWeighIns(input.weightChecks.filter(isEstimate), droppedEventIds)
    .filter((r) => inWindow(r.occurredAt))
    .map((r) => ({ kg: r.weightKg, lbs: kgToLbsNum(r.weightKg), day: localDayKey(r.occurredAt, tz) ?? r.occurredAt.slice(0, 10) }))

  // ── Medications (§3.8, B-117 §7, §4.4) ───────────────────────────────────────
  // ONE attribution pass feeds every medication surface on the document (CUL-976) — page 1,
  // Appendix D, the §3.8 orphan lines and the §4.4 lifetime table. Each surface scopes and
  // phrases what it needs; none of them decides which doses belong to which drug.
  const medPass = buildMedicationPass(input, droppedEventIds, tz)
  // The lookback-trimmed live dose set, kept for the trial block's medication-overlap confounder
  // (below), which reasons over the trial's own span rather than the whole record. The medication
  // sections deliberately do NOT use this: attribution must see every dose a drug ever had, or a
  // course configured after dosing began loses its early doses — the CUL-976 defect.
  const windowLookbackDoses = input.doses.filter((d) => !droppedEventIds.has(d.eventId))
  // Every meal read, twins included: a dose paired to a de-duplicated twin rode in that meal, and
  // reads the CLUSTER's worst rating (adversarial pass 1, QUIET: a dose paired to the unrated twin
  // of a "refused" re-log read "never rated" while the diet table said refused).
  const INTAKE_WORST: readonly IntakeRating[] = ['refused', 'picked', 'some', 'most', 'all']
  const worse = (a: IntakeRating | null, b: IntakeRating | null): IntakeRating | null =>
    a === null ? b : b === null ? a : INTAKE_WORST.indexOf(a) <= INTAKE_WORST.indexOf(b) ? a : b
  // Normalised as `feedingWasFinished` reads them; a value outside the five is unrecorded, never
  // ranked above "refused" (adversarial pass 2, hardening).
  const norm = (r: string | null): IntakeRating | null => {
    const k = r?.trim().toLowerCase() ?? null
    return k !== null && (INTAKE_WORST as readonly string[]).includes(k) ? (k as IntakeRating) : null
  }
  const rawIntake = new Map<string, IntakeRating | null>()
  for (const e of input.events) {
    if (e.type === 'meal' && e.meal) rawIntake.set(e.id, norm(e.meal.intakeRating))
  }
  const mealIntakeOf = new Map<string, IntakeRating | null>(rawIntake)
  for (const e of dedupedAll) {
    if (e.type !== 'meal' || !e.meal) continue
    const ids = [e.id, ...e.memberEventIds]
    let r: IntakeRating | null = norm(e.meal.intakeRating)
    for (const id of ids) r = worse(r, rawIntake.get(id) ?? null)
    for (const id of ids) mealIntakeOf.set(id, r)
  }
  const medications = input.medications.map((m) => {
    const attributed = medPass.byRegimen.get(m.id) ?? []
    const adherence = buildMedicationAdherence(
      m,
      attributed,
      medPass.courseByRegimen.get(m.id) ?? null,
      scope,
      tz,
    )
    const vehicles = partialDoseVehiclesOf(attributed, mealIntakeOf)
    const withVehicles = vehicles ? { ...adherence, partialDoseVehicles: vehicles } : adherence
    // CUL-2770 — the source line, only with the flag on (input.vetContacts present). Spread only
    // when there IS a source, so a flag-off snapshot carries no new key at all.
    const source = input.vetContacts ? courseSourceOf({ vetVisitId: m.vetVisitId ?? null, startedAt: m.startedAt }, input.vetContacts, scope) : null
    return source ? { ...withVehicles, sourceContact: source } : withVehicles
  })
  // Ad-hoc / OTC doses that belong to no configured regimen — surfaced separately so a drug the
  // owner logged (but never set up as a regimen) is still reported, not silently dropped (§3.8).
  // The set is the pass's OWN `unattributed` bucket, so this section and the regimen sections
  // partition the record's doses instead of each filtering it independently.
  const unlinkedMedications = buildUnlinkedMedications(
    medPass.unattributed,
    input.medicationItems ?? [],
    scope,
    tz,
  )
  // §4.4 (D2) — the LIFETIME medication table, window-ignoring on purpose: derived over the
  // pet's whole record (all regimens + the untrimmed `lifetimeDoses`), not the scoped window.
  const medicationHistory = buildMedicationHistory(input, medPass.courses, tz)

  // ── Diet / confounder summary (§3.8) ─────────────────────────────────────────
  // The trial this report DESCRIBES — active, or ended inside the window (B-417 §7).
  // `find(status === 'active')` was the old test and it deleted the most valuable
  // report the feature produces: the one sent the morning after the trial finished.
  const reportTrialInput = selectReportTrial(input.dietTrials, scope, tz, TRIAL_ANCHOR_GRACE_DAYS)

  // ── B-704 §7.4 — the trial's protein: naming, provenance, and the mismatch ──────
  //
  // TWO protein values live here and conflating them produces a self-contradictory
  // report (the adversarial finding on a stored-first marking baseline):
  //
  //   • the EXPOSURE BASELINE (`trialProteinTarget`) — the ONE key every off-trial
  //     marking and the antigen footnote are measured against. DERIVED-FIRST (the trial
  //     food's own designated primary), because the antigen COUNTS are closed-world on
  //     the food list (`sanctionedProteinsOn`, TG-1) and never move for any stored value.
  //     Marking against a DIFFERENT protein than the counts use is how one Appendix C
  //     row read "carries nothing the trial diet does not" beside "Duck* — other than the
  //     trial protein (Rabbit)". One baseline for every exposure surface, so the markings,
  //     the footnote and the counts can never disagree. The owner's stored value is only a
  //     FALLBACK — for a THIN trial food whose own primary is unknown, where there is no
  //     count to contradict (the antigen arm is dark) and the stored value rescues the
  //     naming (§7.4's "survives thin food data" intent, preserved without the incoherence).
  //
  //   • the OWNER'S STORED PROTEIN (`trialProteinResolved`) — what the owner recorded the
  //     trial as testing. It drives the identity's "owner-confirmed" provenance and, when
  //     it DISAGREES with the baseline, the `protein_mismatch` safety flag. It never moves
  //     a count (TG-1) and, on a mismatch, never re-bases a marking — the discrepancy is
  //     the flag's subject, not a silent re-labelling of the exposure section.
  //
  // A null baseline (no trial, or a thin food with no stored value) disables off-trial
  // marking entirely: silence, never an all-clear (TG-2).
  const trialProteinResolved: { protein: string | null; source: TrialProteinSource | null } = reportTrialInput
    ? trialTargetProtein(
        { target_protein: reportTrialInput.targetProtein ?? null },
        [{ primaryProtein: reportTrialInput.primaryProtein ?? null }],
      )
    : { protein: null, source: null }

  // The trial food's OWN designated primary (derivation arm only — the sanctioned-set
  // baseline the counts use, and deliberately NOT `proteins[0]`; see the derivation arm's
  // note on why a cleared designation would invert the check).
  const derivedTrialTarget = reportTrialInput
    ? trialTargetProtein(
        { target_protein: null },
        [{ primaryProtein: reportTrialInput.primaryProtein ?? null }],
      ).protein
    : null

  // THE EXPOSURE BASELINE: derived-first, the stored value only as the thin-food fallback.
  const trialProteinTarget = derivedTrialTarget ?? trialProteinResolved.protein

  // The mismatch: the owner stored a protein that DISAGREES with the trial food's own
  // designated primary. Reuses PR 3's `trialFoodProteinMismatches` — THE ONE predicate
  // for this question (the §5.3 rule; my initial `trialProteinLabelMismatch` was deleted
  // at the #597 merge as a contradictory duplicate). It is kinship-aware and source-gated:
  // it fires only when the owner's stored value names a usable source AND differs from the
  // food's primary at a different animal (so 'poultry' vs 'chicken' — kin — is NOT a
  // mismatch, and a source-less process word never fires), which is exactly what the setup
  // sheet's day-0 heads-up uses, so the two surfaces can never disagree. Passing the OWNER's
  // stored value as the target (not the resolved baseline) is what makes it fire only on an
  // owner value — a derived target came from the label and cannot disagree with it.
  const trialProteinMismatchFoods = reportTrialInput
    ? trialFoodProteinMismatches(reportTrialInput.targetProtein ?? null, [
        {
          foodItemId: reportTrialInput.foodItemId ?? 'trial',
          foodLabel: reportTrialInput.foodLabel ?? '',
          primaryProtein: reportTrialInput.primaryProtein ?? null,
        },
      ])
    : []
  // When it fires, the stored value was a usable source, so the stored-first resolution is
  // 'owner' and `trialProteinResolved.protein` is that word — the protein to NAME in the flag.
  const trialProteinMismatch =
    trialProteinMismatchFoods.length > 0 && trialProteinResolved.protein !== null
      ? {
          target: trialProteinResolved.protein,
          foodProtein: trialProteinMismatchFoods[0].foodProtein,
          foodLabel: reportTrialInput!.foodLabel ?? null,
        }
      : null

  // Identity provenance (§7.4): the baseline is "owner-confirmed" ONLY when the owner's
  // stored value IS the baseline — it defines a thin food's baseline, or corroborates the
  // derived one. On a mismatch the baseline is the derived food protein and the owner's
  // (different) value lives in the safety flag, so the identity reads "from the trial diet's
  // label", never a false "owner-confirmed" over the food's protein.
  const provenanceSource: TrialProteinSource | null =
    trialProteinTarget === null
      ? null
      : trialProteinResolved.source === 'owner' && trialProteinResolved.protein === trialProteinTarget
        ? 'owner'
        : 'derived'

  // `confirmedDay` discloses a mid-trial owner set: the 1-based trial day
  // `target_protein_set_at` lands on, shown ONLY when the owner value IS the baseline
  // (provenance 'owner') and it falls after day 1. Same local-day arithmetic the rest of
  // the report uses (`eventDayNumber`/`dayNumber` over `tz`), so it never drifts from the
  // block's own day counter.
  let confirmedDay: number | null = null
  if (provenanceSource === 'owner' && reportTrialInput && reportTrialInput.targetProteinSetAt) {
    const setDay = eventDayNumber(reportTrialInput.targetProteinSetAt, tz)
    const startDay = dayNumber(reportTrialInput.startedAt)
    if (setDay !== null && startDay !== null) {
      const d = setDay - startDay + 1
      if (d >= 2) confirmedDay = d
    }
  }
  const trialProteinProvenance =
    provenanceSource !== null ? { source: provenanceSource, confirmedDay } : null

  /**
   * Build the render-ready protein view for one food.
   *
   * `readProteinSet` — NOT `deriveProteinSet`. This is a read path over stored rows,
   * so it keys Class-A only (`canonicalizeProtein`). Using the write-path derivation
   * here applied D3a's semantic merges retroactively and, worse, keyed the SET
   * differently from the TARGET (which resolves through `canonicalizeProtein`), so an
   * `ocean whitefish` trial food reported itself as contaminated with whitefish. One
   * read path, one keying function. A legacy row carrying only `primary_protein` still
   * yields a one-element set rather than dropping out.
   *
   * `mayClaimCompleteProteinSet` is the same gate the client's Tier-1 disclosure runs —
   * the whole reason it lives in lib/protein.ts.
   */
  function proteinView(
    food: ReportFoodProteinInput & { primaryProtein?: string | null },
    /** B-529/R7 — set ONLY for the food that IS the trial diet. Its own label
     *  naming its own source twice (`hydrolyzed chicken` on the front, `chicken`
     *  on the panel) is not a contamination, and rendering it as one put a false
     *  self-contamination in bold on page 1 — which the B-417 cold read acted on,
     *  reaching the wrong clinical conclusion. Every OTHER food keeps the
     *  unabsorbed comparison, because intact protein from anywhere else is
     *  exactly what a hydrolysed trial excludes. */
    opts?: { isTrialDiet?: boolean },
  ): ProteinSetView {
    const proteins = readProteinSet(food.proteins ?? null, food.primaryProtein ?? null)
    // EVERY food — the trial diet included — is compared to the SAME `trialProteinTarget`
    // (the derived-first exposure baseline). The trial food takes the kin-absorbing
    // `offTrialProteinsInTrialFood` (its own label naming its own source twice is not a
    // contamination); every other food takes the plain comparison. One baseline, so the
    // markings can never disagree with the counts (which are computed against the same
    // derived primary) — the coherence the adversarial pass required on a mismatch.
    return {
      proteins,
      complete: mayClaimCompleteProteinSet(proteins, food.ingredientsNotes ?? null, food.extractionConfidence),
      source: proteinSourceOf(food.extractionConfidence),
      offTrial: opts?.isTrialDiet
        ? offTrialProteinsInTrialFood(proteins, trialProteinTarget)
        : offTrialProteins(proteins, trialProteinTarget),
    }
  }

  // Where a mixed bowl falls against the selected trial: the switch before Day 1, inside
  // the trial, or after it ended. No trial: one phase.
  const trialStartNum = reportTrialInput ? dayNumber(reportTrialInput.startedAt) : null
  const trialEndRaw = reportTrialInput ? reportTrialInput.endedAt ?? reportTrialInput.completedAt ?? null : null
  const trialEndNum = trialEndRaw ? dayNumber(localDayKey(trialEndRaw, tz) ?? trialEndRaw) : null
  const mixPhaseOf = (dayKey: string | null): MixPhase => {
    const dn = dayKey === null ? null : dayNumber(dayKey)
    if (trialStartNum === null || dn === null) return 'none'
    if (dn < trialStartNum) return 'before'
    if (trialEndNum !== null && dn > trialEndNum) return 'after'
    return 'during'
  }

  /** A mixed bowl's protein view: the union of its components' own views, each taking
   *  the trial-diet rule only for the component that IS the trial diet. Complete only
   *  when every component's set is (D10): one unread component leaves the bowl open. */
  /** CUL-3169 (QUIET) — why a bowl's set is incomplete, the reasons appendix C names
   *  (`proteinGaps`): each food's own gap, and `missing_food` when the record lacks a food.
   *  A bowl as last recorded says so in its label and is not "missing" a food. */
  function bowlProteinGaps(bowl: ReportMealBowl): ProteinGap[] {
    const views = bowl.components.map((c) =>
      proteinView(c, {
        isTrialDiet: isReportTrialFood({ foodItemId: c.foodItemId, brand: c.brand, productName: c.productName, format: c.format }),
      }),
    )
    return [
      ...new Set<ProteinGap>([
        ...views.flatMap(viewGaps),
        ...(mixRecordOf(bowl) === 'missing_food' ? (['missing_food'] as const) : []),
      ]),
    ]
  }

  function bowlProteinView(bowl: ReportMealBowl): ProteinSetView {
    const views = bowl.components.map((c) =>
      proteinView(c, {
        isTrialDiet: isReportTrialFood({ foodItemId: c.foodItemId, brand: c.brand, productName: c.productName, format: c.format }),
      }),
    )
    const union = (xs: string[][]): string[] => [...new Set(xs.flat())]
    return {
      proteins: union(views.map((v) => v.proteins)),
      complete: bowl.status === 'mix' && views.every((v) => v.complete),
      source: views[0]?.source,
      offTrial: union(views.map((v) => v.offTrial)),
    }
  }

  // Is this meal the selected trial's own food? By item id, else by its label. ONE predicate
  // for every consumer that has to treat the trial diet differently from other foods: the
  // meal rows' protein view below, and the previous-diet derivation that must never name it.
  const trialFoodId = reportTrialInput?.foodItemId ?? null
  const trialFoodLabel = reportTrialInput?.foodLabel?.trim().toLowerCase() ?? null
  const isReportTrialFood = (
    m: { foodItemId: string | null; brand: string | null; productName: string | null; format?: FoodFormat | null },
  ): boolean => {
    if (trialFoodId && m.foodItemId === trialFoodId) return true
    const label = mealFoodLabel(m)?.trim().toLowerCase()
    return !!trialFoodLabel && !!label && label === trialFoodLabel
  }

  const freeFed = input.feedingArrangements
    .filter((a) => a.method === 'free_choice')
    .filter((a) => {
      const fromNum = a.activeFrom ? dayNumber(a.activeFrom) : -Infinity
      const untilNum = a.activeUntil ? dayNumber(a.activeUntil) : Infinity
      return (fromNum ?? -Infinity) <= endDayNum && startDayNum <= (untilNum ?? Infinity)
    })
    .map((a) => ({
      foodLabel: a.foodLabel,
      primaryProtein: a.primaryProtein,
      activeFrom: a.activeFrom,
      activeUntil: a.activeUntil,
      proteinSet: proteinView(a),
      isShared: a.isShared,
    }))

  const windowMeals = windowEvents.filter((e) => e.type === 'meal' && e.meal)
  // The meals LOGGED and the meals RATED are two populations and every surface names which
  // it speaks (CUL-1274): the grouping below is the first, `mealCompletion` the second.
  const loggedMeals = windowMeals.filter((e) => e.meal!.foodType === 'meal')
  const ratedMeals = loggedMeals.filter((e) => e.meal!.intakeRating != null)
  const finishedMeals = ratedMeals.filter((e) => e.meal!.intakeRating === 'all').length
  // R2-3 — the descriptive intake MODE (strict plurality only): "typically <mode>" texture for the
  // free-fed grazer's discrete meals, never a scored figure. A tie yields null (no honest "typical").
  // NOTE: this is descriptive display data only — it does NOT touch the intake-decline engine or the
  // fully-eaten anchor (detection.ts / lastFullMealIso), which the clinical-guardrails floor protects.
  const mealCompletionBreakdown = intakeBreakdownOf(
    ratedMeals.map((e) => e.meal!.intakeRating as IntakeRating),
  )
  // CUL-2568: the bowls the intake detector sets aside, over the same arrangements it reads.
  const mealRunFreeFedSpans = parseFreeFedIntakeSpans(
    input.feedingArrangements
      .filter((a) => a.method === 'free_choice')
      .map((a) => ({
        foodItemId: a.foodItemId ?? null,
        createdAt: a.createdAt ?? null,
        activeFrom: a.activeFrom,
        activeUntil: a.activeUntil,
        endedAt: a.endedAt ?? null,
      })),
  )
  const mealCompletion =
    ratedMeals.length > 0
      ? {
          ratedMeals: ratedMeals.length,
          finishedMeals,
          rate: finishedMeals / ratedMeals.length,
          recentNotFullyEatenRun: recentNotFullyEatenRun(ratedMeals, mealRunFreeFedSpans),
          intakeBreakdown: mealCompletionBreakdown,
        }
      : null

  // Grouped meal items (#7/#8) — surface the ACTUAL foods fed as meals (e.g. a wet diet),
  // which the pipeline previously reduced to a bare count and discarded. Grouped by food item so
  // the diet history can name them and the meals appendix (E) can itemise them, mirroring the
  // Appendix B treat grouping. Descriptive only — orthogonal to the intake-decline engine.
  // Every LOGGED meal, rated or not (CUL-1274): an unrated meal is a meal fed, and its food
  // belongs in the diet picture and the protein panel whether or not anyone tapped a rating.
  const mealGroups = new Map<
    string,
    {
      foodLabel: string | null
      primaryProtein: string | null
      format: FoodFormat | null
      count: number
      firstDate: string | null
      lastDate: string | null
      lastRatedDate: string | null
      intakes: IntakeRating[]
      proteinSet: ProteinSetView
      mix?: MixRowBuild
      proteinGaps?: ProteinGap[]
    }
  >()
  for (const e of loggedMeals) {
    const m = e.meal!
    // A MIXED BOWL is its own row (spec §7.3), keyed on its composition whatever the
    // ratio, so it adds to NEITHER food's row and to neither food's intake (§5.4). Every
    // share is NAMED, first bowl to last, so a ramp cannot print inverted when the food
    // logged first differs between bowls.
    if (m.bowl) {
      // SPLIT BY THE TRIAL'S PHASE (cold read, CUL-2052): the switch bowls before Day 1 and
      // an off-diet bowl inside the trial are different clinical facts, and one row with
      // one ramp let a vet read the in-trial bowl as where the switch ended.
      const dayKey = localDayKey(e.occurredAt, tz)
      const phase = mixPhaseOf(dayKey)
      // CUL-3169 (QUIET): the record state joins the key. Without it a whole bowl and the same
      // foods with one missing shared a row whose label and shares came from the first bowl, so
      // an incomplete bowl could print under a "whole" label with a share over its visible foods.
      const record = mixRecordOf(m.bowl)
      const key = `mix|${phase}|${record}|${m.bowl.compositionKey}`
      const ms = Date.parse(e.occurredAt)
      const g = mealGroups.get(key)
      if (g) {
        g.count++
        if (dayKey && (g.firstDate === null || dayKey < g.firstDate)) g.firstDate = dayKey
        if (dayKey && (g.lastDate === null || dayKey > g.lastDate)) g.lastDate = dayKey
        if (m.intakeRating != null) {
          g.intakes.push(m.intakeRating)
          if (dayKey && (g.lastRatedDate === null || dayKey > g.lastRatedDate)) g.lastRatedDate = dayKey
        }
        const mix = g.mix!
        mix.bowls++
        if (m.bowl.status === 'incomplete') mix.incomplete = true
        if (ms < mix.firstMs) { mix.firstMs = ms; mix.first = m.bowl }
        if (ms > mix.lastMs) { mix.lastMs = ms; mix.last = m.bowl }
      } else {
        mealGroups.set(key, {
          foodLabel: `${bowlLabel(m.bowl)}${MIX_PHASE_SUFFIX[phase]}`,
          format: null,
          primaryProtein: null,
          count: 1,
          firstDate: dayKey,
          lastDate: dayKey,
          lastRatedDate: m.intakeRating != null ? dayKey : null,
          intakes: m.intakeRating != null ? [m.intakeRating] : [],
          proteinSet: bowlProteinView(m.bowl),
          proteinGaps: bowlProteinGaps(m.bowl),
          mix: { incomplete: m.bowl.status === 'incomplete', bowls: 1, record, first: m.bowl, last: m.bowl, firstMs: ms, lastMs: ms },
        })
      }
      continue
    }
    // Group by food identity: the library item id when present, else the brand/product label.
    // A meal with NEITHER collapses into ONE "unlabeled" bucket (a fixed key, not the unique
    // event id) so N unlabeled meals never fragment into N singleton "—" rows (code-reviewer).
    //
    // THE LABEL FALLBACK CARRIES THE SET (B-532; the same rule appendix B's `pushFood` already
    // uses, and the B-529 residual named it). Two library rows under one label with DIFFERENT
    // captured sets is a live condition (B-009/B-018 duplicates, a re-photographed bag), and
    // a label-only key made the FIRST member's set stand for both — so an implied-complete
    // set could be printed over feedings that came from a row nobody read. An item id is a
    // real identity and never needs this; only the label fallback does.
    const set = proteinView(m)
    const label = mealFoodLabel(m)
    const key = m.foodItemId ?? (label !== null ? `${label}##${set.proteins.join(',')}|${set.complete ? 'c' : 'i'}` : '__unlabeled__')
    const dayKey = localDayKey(e.occurredAt, tz)
    const g = mealGroups.get(key)
    if (g) {
      g.count++
      if (dayKey && (g.firstDate === null || dayKey < g.firstDate)) g.firstDate = dayKey
      if (dayKey && (g.lastDate === null || dayKey > g.lastDate)) g.lastDate = dayKey
      if (m.intakeRating != null) {
        g.intakes.push(m.intakeRating)
        if (dayKey && (g.lastRatedDate === null || dayKey > g.lastRatedDate)) g.lastRatedDate = dayKey
      }
    } else {
      mealGroups.set(key, {
        foodLabel: mealFoodLabel(m),
        // The first member's format, on exactly the footing the protein set below already has
        // — and inheriting its one known edge, stated rather than left to be rediscovered: in
        // the fixed `__unlabeled__` bucket the members are NOT one food, so a group mixing a
        // home-cooked and a packaged meal, both with no item id and no label, takes its marker
        // from whichever was logged first. The cost is bounded to which of two incompleteness
        // phrasings an unnamed row carries (CUL-292 uses this for nothing else), which is why
        // it rides the accepted trade-off rather than re-opening it.
        format: m.format ?? null,
        // A junk sentinel ("null"/"unknown") is not a protein — null it so no consumer prints it.
        primaryProtein: canonicalizeProtein(m.primaryProtein) ? m.primaryProtein : null,
        count: 1,
        firstDate: dayKey,
        lastDate: dayKey,
        lastRatedDate: m.intakeRating != null ? dayKey : null,
        // Ratings only: an unrated meal is counted above and adds nothing here, so the
        // breakdown never reads a missing rating as a rating (CUL-1274, CUL-1118).
        intakes: m.intakeRating != null ? [m.intakeRating] : [],
        // The group key IS food identity (item id, else label), so every member is the
        // same food and the first member's set is the group's set — never a merge
        // across foods, which would invent an exposure no single food carried. The one
        // exception is the fixed `__unlabeled__` bucket, whose members have no food
        // join at all and therefore all derive the same empty, incomplete set.
        //
        // THE TRIAL FOOD'S OWN ROW TAKES THE TRIAL RULE (CUL-1274 adversarial review). The
        // trial row, the diet-trial block and appendix B all read the trial diet through the
        // kin-absorbing comparison (a hydrolysed-chicken label naming chicken is not a
        // contamination, B-529). This row did not, so appendix E starred the trial diet's own
        // chicken as off-trial and put a footnote under appendix B's panel, which has no star.
        // It needed a RATED trial meal to fire; once every logged meal groups here it fires on
        // nearly every trial report, so the rule comes with the wider population.
        proteinSet: proteinView(m, { isTrialDiet: isReportTrialFood(m) }),
      })
    }
  }
  const mealItems = [...mealGroups.values()]
    .map((g) => ({
      foodLabel: g.foodLabel,
      primaryProtein: g.primaryProtein,
      format: g.format,
      count: g.count,
      firstDate: g.firstDate,
      lastDate: g.lastDate,
      lastRatedDate: g.lastRatedDate,
      intakeBreakdown: intakeBreakdownOf(g.intakes),
      proteinSet: g.proteinSet,
      ...(g.proteinGaps ? { proteinGaps: g.proteinGaps } : {}),
      ...(g.mix ? { mix: mixRowOf(g.mix) } : {}),
    }))
    .sort((a, b) => b.count - a.count || (a.foodLabel ?? '').localeCompare(b.foodLabel ?? ''))

  // human_food format is the STRONGER confounder signal (B-102, the #1 diet-trial confounder),
  // so it takes precedence: a table-scrap "treat" (foodType='treat' AND format='human_food')
  // counts ONCE, as human food, and is excluded from the treats tally. Without this the same
  // feeding was summed on BOTH the page-1 human-food line and the treats line (adversarial
  // finding A3 — page 1 disagreed with the de-duplicated Appendix B). Appendix B's category
  // ternary is ordered human_food-first to match.
  // A MIXED BOWL is read per component (spec §8): a human-food or treat component is that
  // feeding, whatever the bowl's other food. The picker only mixes meals today, but a
  // synced or future mix may not obey it, and missing one here loses an exposure.
  const humanFoodFeedings = windowMeals.filter((e) =>
    e.meal!.bowl ? e.meal!.bowl.components.some((c) => c.format === 'human_food') : e.meal!.format === 'human_food',
  )
  const treatFeedings = windowMeals.filter((e) =>
    e.meal!.bowl
      ? !e.meal!.bowl.components.some((c) => c.format === 'human_food') &&
        e.meal!.bowl.components.some((c) => c.foodType === 'treat' || c.format === 'treat')
      : (e.meal!.foodType === 'treat' || e.meal!.format === 'treat') && e.meal!.format !== 'human_food',
  )
  const treatItemIds = new Set(treatFeedings.map((e) => e.meal!.foodItemId ?? e.id))
  const humanFoodDays = new Set<number>()
  const humanFoodItems: Array<{ date: string; label: string | null }> = []
  for (const e of humanFoodFeedings) {
    const key = localDayKey(e.occurredAt, tz)
    const dn = key === null ? null : dayNumber(key)
    if (dn !== null) humanFoodDays.add(dn)
    humanFoodItems.push({ date: key ?? e.occurredAt.slice(0, 10), label: mealFoodLabel(e.meal!) })
  }

  // ── The diet-trial block (B-417 §7) ──────────────────────────────────────────
  // Everything trial-shaped on this report comes from here, and everything here
  // comes from `lib/dietTrial.ts` — the ONE predicate the client and `ask` already
  // import. Built AFTER `medications` because §7's first element is the medication
  // overlap, re-sited inside the block; built BEFORE `confounders` because the
  // off-diet set is re-based onto its classifications.
  const trialBlock: TrialBlock | null = reportTrialInput
    ? buildTrialBlock({
        trial: reportTrialInput,
        species: input.pet.species === 'dog' || input.pet.species === 'cat' ? input.pet.species : 'other',
        // The SAME deduped, window-scoped meal set page 1 counts. Handing the
        // classifier a different set is how "one definition of off-diet across page
        // 1, the tile and the appendix" quietly stops being true.
        meals: windowMeals,
        // §6 (CUL-2052): the switch onto the diet precedes Day 1 and new foods follow the
        // end, so the derivation reads every deduped meal and symptom in the pull.
        recordMeals: dedupedAll.filter((e) => e.type === 'meal' && e.meal),
        recordSymptoms: dedupedAll
          .filter((e) => REPORT_SYMPTOM_SET.has(e.type))
          .map((e) => ({ occurredAt: e.occurredAt, eventType: e.type })),
        eventsById: new Map(dedupedAll.map((e) => [e.id, e])),
        doses: windowLookbackDoses,
        medicationItems: input.medicationItems ?? [],
        // Regimens AND the ad-hoc doses that belong to no regimen. The orphan-dose
        // gap (§3.8) is not a footnote here: a real owner's daily OTC antihistamine
        // had doses and no regimen, and an antipruritic running through a skin
        // trial is precisely the confound that makes the symptom curve unreadable.
        // An ad-hoc group's span is first dose → last dose, which is all the record
        // supports.
        medications: [
          ...medications.map((m, i) => ({ ...m, adHoc: false, itemId: input.medications[i]?.medicationItemId ?? null })),
          ...unlinkedMedications.map((u) => ({
            drugName: u.drugName,
            isSupplement: u.isSupplement,
            startedAt: u.firstDate,
            endedAt: u.lastDate,
            indication: null,
            adHoc: true,
            itemId: u.itemId,
          })),
        ],
        arrangements: input.feedingArrangements,
        // C5's density series: meal-type days. Deliberately NOT "days with any log" —
        // that saturates and certifies the artefact C5 discloses — and deliberately not
        // "non-meal days" either, which on a real record IS the symptom series and so
        // circles back on the count it would be checking. See `TrialLoggingDensity`.
        mealLoggedDayIndices: [
          ...new Set(
            windowEvents
              .filter((e) => e.type === 'meal')
              .map((e) => eventDayNumber(e.occurredAt, tz))
              .filter((dn): dn is number => dn !== null),
          ),
        ],
        symptomDayIndices: windowEvents
          .filter((e) => REPORT_SYMPTOM_SET.has(e.type))
          .map((e) => eventDayNumber(e.occurredAt, tz))
          .filter((dn): dn is number => dn !== null),
        scope,
        nowMs,
        timeZone: tz,
      })
    : null
  // CUL-2509 instance 3 — an ad-hoc row's dose days in the trial days BEFORE this window. The
  // builder's doses are the window's; the lifetime read reaches the trial's head. Same item key and
  // the same administered predicate (given + partial) as the group's own `doseDays`. Unknown (null)
  // without the lifetime read, never a zero.
  if (trialBlock && trialBlock.trialDaysOutsideRange.before > 0) {
    const headEnd = scope.startDayNum - 1
    // Adversarial pass 1 (QUIET): a row with no item id cannot be matched to its doses, so its count is
    // unknown, never 0; and a short dose pull loses the OLDEST doses first, so the count is a floor.
    const dosesShort = (input.incompletePulls ?? []).includes('medication_administrations')
    for (const row of trialBlock.medicationOverlap) {
      if (row.adHoc !== true) continue
      if (!input.lifetimeDoses || !row.itemId) {
        row.adHocEarlierTrialDoseDays = null
        continue
      }
      const days = new Set<number>()
      for (const d of input.lifetimeDoses) {
        if (d.medicationId !== null || droppedEventIds.has(d.eventId)) continue
        if ((d.medicationItemId ?? null) !== (row.itemId ?? null)) continue
        if (d.adherence !== 'given' && d.adherence !== 'partial') continue
        const dn = eventDayNumber(d.occurredAt, tz)
        if (dn !== null && dn >= trialBlock.elapsedStartDayIndex && dn <= headEnd) days.add(dn)
      }
      // Adversarial pass 2 (QUIET): a short pull loses the oldest doses first, so "at least 0" would read
      // as none at the drug's confounding head. Zero from a short pull is unknown.
      row.adHocEarlierTrialDoseDays = dosesShort && days.size === 0 ? null : days.size
      if (dosesShort && days.size > 0) row.adHocEarlierTrialDoseDaysIsFloor = true
    }
  }

  const trial = trialBlock
    ? {
        foodLabel: reportTrialInput!.foodLabel ?? null,
        primaryProtein: reportTrialInput!.primaryProtein ?? null,
        startedAt: reportTrialInput!.startedAt,
        targetDurationDays: reportTrialInput!.targetDurationDays,
        vetName: reportTrialInput!.vetName,
        proteinSet: proteinView(reportTrialInput!, { isTrialDiet: true }),
      }
    : null

  // CUL-851 — the previous diet, read off the meal log rather than left as a negative.
  //
  // Scoped to meals STRICTLY BEFORE the trial's start day, in the owner's local days, over
  // `dedupedAll` rather than `windowEvents`: the report window frequently OPENS at the trial
  // start (the §6 cascade's rung 2), in which case there is no pre-trial meal inside the
  // window at all and the in-window set would answer "none" on every trial report that most
  // needs the row. `dedupedAll` is the generous lookback, which is exactly the span this
  // question wants.
  //
  // Treats are excluded. A pre-trial treat says nothing about what the animal was FED, and
  // the WSAVA row is about the diet; the treats have their own row two lines down.
  const previousDiet = ((): DietSummary['previousDiet'] => {
    const startedAt = reportTrialInput?.startedAt
    if (!trialBlock || !startedAt) return null
    const startDayNum = dayNumber(startedAt)
    if (startDayNum === null) return null
    // THE TRIAL'S OWN FOOD IS NEVER THE PREVIOUS DIET (adversarial review). A five-to-seven
    // day transition onto the new food is the standard veterinary instruction, so an owner who
    // logs the changeover has trial-food meals before the start date — and naming them here
    // tells a vet the animal was NOT naive to the trial protein before the trial, which
    // invalidates the elimination's premise. The row's completeness caveat does not touch it:
    // that caveat is about how far back the log reaches, not about which food is which.
    const counts = new Map<string, number>()
    let feedings = 0
    let firstDay: string | null = null
    let lastDay: string | null = null
    for (const e of dedupedAll) {
      if (e.type !== 'meal' || !e.meal) continue
      // A MIXED BOWL counts its NON-TRIAL components here, each by its own name, and the
      // dominant food decides nothing (spec §6.1; CUL-1997's half this closes): a bowl of
      // the old food with a quarter of the trial diet is a previous-diet feeding, and the
      // trial food inside it is the transition, which page 1 states from §6.
      const oldFoods: string[] = []
      if (e.meal.bowl) {
        for (const c of e.meal.bowl.components) {
          if (c.foodType !== 'meal') continue
          if (isReportTrialFood({ foodItemId: c.foodItemId, brand: c.brand, productName: c.productName, format: c.format })) continue
          oldFoods.push(componentLabel(c))
        }
        if (oldFoods.length === 0) continue
      } else {
        if (e.meal.foodType !== 'meal') continue
        if (isReportTrialFood(e.meal)) continue
      }
      const key = localDayKey(e.occurredAt, tz)
      if (key === null) continue
      // The BOUND is numeric, on day numbers parsed from both sides — never a text compare
      // of two ISO spellings (C-40). The min/max below are ordering over fixed-width day
      // keys, where lexical and chronological agree, which is the safe half of that rule.
      const dn = dayNumber(key)
      if (dn === null || dn >= startDayNum) continue
      feedings++
      if (firstDay === null || key < firstDay) firstDay = key
      if (lastDay === null || key > lastDay) lastDay = key
      for (const label of e.meal.bowl ? oldFoods : [mealFoodLabel(e.meal)]) {
        if (label) counts.set(label, (counts.get(label) ?? 0) + 1)
      }
    }
    if (feedings === 0 || firstDay === null || lastDay === null) return null
    const labels = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([label]) => label)
    return { labels, feedings, firstDay, lastDay }
  })()


  // ── Detection reuse (§7 / §8.5) ──────────────────────────────────────────────
  // CUL-2403 — the intake lane reads the deduped pull up to the window's end (its own day
  // included), not the window alone.
  const intakeEvents = dedupedAll.filter((e) => {
    const dn = eventDayNumber(e.occurredAt, tz)
    return dn !== null && dn <= endDayNum
  })
  const detInput = buildDetectionInput(input, scope, windowEvents, droppedEventIds, intakeEvents)
  // EN-11 (Engines v3 PR-32, CUL-1141): the report's detection takes the Signal's EN-11 config
  // under the same key, so the report and Home cannot disagree about which worsening and which
  // food lines exist. Under it the report loses ④'s rows below the card floor and any
  // Established or timing line the reversed-in-time control withholds; Early never reached it.
  const detConfig = isEngineKeyOn(input.engineFlags, 'engines_v3_en11') ? EN11_CONFIG : DEFAULT_CONFIG
  const detection = runDetection(detInput, detConfig)

  const correlation: CorrelationSummary = {
    established: detection.established,
    hasEstablished: detection.established.length > 0,
    noThreshold: detection.established.length === 0,
    early: detection.early,
    stapleProtein: detection.stapleProtein,
    timing: detection.timing,
  }

  // ── Concurrent interventions (GP-0 note, §3.5/§3.8) ──────────────────────────
  const concurrentChanges = buildConcurrentChanges(
    input,
    scope,
    startDayNum,
    bucketIndexOfDay,
    unlinkedMedications,
  )
  const windowNewFoods = buildWindowNewFoods(input, dedupedAll, concurrentChanges, scope, tz, bucketIndexOfDay)

  // ── Safety flags (§3.1 order; §5.3 empty when none) ──────────────────────────
  const safetyFlags: SafetyFlag[] = []
  // Present blood / foreign LEAD the safety band (§2 present-only decision). Stool blood
  // (melena/haematochezia) leads exactly as vomit blood does — the report's 60-second scan surface
  // must not bury a large-/upper-GI bleed signal in §3.7 (B-247 PR 7 vet-report-cold-read). Derived
  // from the SAME present-only structured aggregate the §3.7 section uses (single source), so the
  // band and the section can never disagree.
  if (vomitPhenotype && vomitPhenotype.bloodPresent.length > 0) {
    safetyFlags.push({ kind: 'present_blood', source: 'vomit', incidents: vomitPhenotype.bloodPresent })
  }
  if (stool?.ai && stool.ai.bloodPresent.length > 0) {
    safetyFlags.push({ kind: 'present_blood', source: 'stool', incidents: stool.ai.bloodPresent })
  }
  if (vomitPhenotype && vomitPhenotype.foreignPresent.length > 0) {
    safetyFlags.push({ kind: 'present_foreign', incidents: vomitPhenotype.foreignPresent })
  }
  if (detection.intakeDecline) {
    const f = detection.intakeDecline
    // B-213 — the "how long off food?" number, measured from the report's `now` (window end,
    // = the detector's own `now`) to the last fully-eaten meal. Whole hours; clamped ≥0 so a
    // boundary meal can never read as a negative gap. null when no full meal exists in-window.
    const detNowMs = parseMs(scope.detectionNowIso)
    const lastFullMs = parseMs(f.lastFullMealIso)
    const hoursSinceLastFullMeal =
      detNowMs !== null && lastFullMs !== null
        ? Math.max(0, Math.round((detNowMs - lastFullMs) / MS_PER_HOUR))
        : null
    safetyFlags.push({
      kind: 'intake_decline',
      trigger: f.trigger,
      species: f.species,
      baselineScore: f.baselineScore,
      recentScore: f.recentScore,
      daysBelowBaseline: f.daysBelowBaseline,
      refusedFoodLabel: f.refusedFoodLabel,
      ratedMealsConsidered: f.ratedMealsConsidered,
      lastFullMealIso: f.lastFullMealIso,
      hoursSinceLastFullMeal,
      sustainedRefusal: f.sustainedRefusal ?? null,
      // A floor whose every counted meal was refused is a refusal too (CUL-2589, CUL-2394).
      allRefused: f.sustainedRefusal ? floorAllRefused(f.sustainedRefusal) : (f.allRefused ?? null),
      refusedUsualFood:
        f.trigger !== 'refused_normal_food' && detection.refusedUsualFood
          ? { label: detection.refusedUsualFood.refusedFoodLabel, baselineMeals: detection.refusedUsualFood.ratedMealsConsidered }
          : null,
    })
  }
  // B-494 — THE REFUSED PRESCRIBED DIET REACHES THE BAND. Ordered immediately after
  // `intake_decline` because it is the same clinical family (is this animal eating?) and
  // deliberately NOT suppressed when that flag also fired: the two are different findings over
  // different populations, and the pre-ship ruling turned on the report never leaving the flag
  // zone silent on a patient the record already knows is in trouble.
  //
  // THE RANGE FACT, NOT THE NOW-FACT. A report is a history: `trialDietRefusal` is bounded to
  // the last 14 days, so a cat that refused 42 bowls in weeks 1–3 and then had its ratings go
  // quiet would empty the recency window and take the flag with it. `rangeRefusal` is the same
  // predicate over the whole range; the now-fact is the fallback for the (rarer) case where the
  // range share is diluted by an eaten stretch but the recent record is not.
  //
  // THE EPISODE GUARD IS REQUIRED ON THE RANGE FACT, and only here — not in the trial
  // block, which is a history and correctly ignores it. `rangeRefusal` drops
  // `REFUSAL_MIN_SPAN_MS` by design, so "two distinct local days" is satisfied by a single
  // bout straddling midnight. That is harmless in a narrated block and wrong in an
  // above-the-fold escalation: `dietTrialCard.ts` already refuses to let a present-tense
  // register speak from an unspanned range fact, and a band that fires where the owner's
  // own card is silent gives one record two answers with the VET's copy taking the louder
  // one. The now-fact carries the span guard internally, so it needs no test here.
  //
  // THIS IS THE SPAN HALF OF `liveRefusal`'S GUARD, NOT THE WHOLE OF IT, and the gap is
  // named rather than papered over: the card ALSO requires `!isEatingNow`, which this
  // cannot mirror because the stand-down pair (`recentFinishedFeedings` /
  // `recentRatedFeedings`) is not on `TrialBlock`. So a pet that refused for a fortnight
  // and has since eaten well still fires the band while the card has stood down —
  // over-fire, the survivable direction, and a history is a defensible thing for a report
  // to escalate on where it is not for a live card. Filed as B-581.
  if (trialBlock) {
    const spannedRange = trialBlock.rangeRefusal && trialBlock.rangeRefusalSpansEpisodes
      ? trialBlock.rangeRefusal
      : null
    const refusal = spannedRange ?? trialBlock.trialDietRefusal
    const stoppedForRefusal = trialBlock.stoppedReason === 'refused'
    if (refusal || stoppedForRefusal) {
      safetyFlags.push({
        kind: 'trial_diet_refusal',
        refusal,
        stoppedForRefusal,
        species: trialBlock.species,
        trialDietLabels: trialBlock.trialDietLabels,
        // EVIDENCE — `refusal.days` is counted over the evidence window, so the
        // dates that render beside it must be too. Off the coverage range the
        // B-494 safety band dated 176 days of refusals inside a 98-day window and
        // reported the most recent refusal 79 days early, on the feline
        // hepatic-lipidosis lane, in the one zone the report teaches vets to scan.
        evidenceStartDate: trialBlock.evidenceStartDate,
        evidenceEndDate: trialBlock.evidenceEndDate,
      })
    }
  }
  // B-704 §6 — the target-vs-label mismatch, promoted to a safety flag so the discrepancy
  // is STATED in the flag zone the report teaches a vet to scan first, never left silent
  // (the B-494 rule; `vet-report-cold-read` 2026-08-05). Ordered here — after the intake /
  // blood / foreign flags, before chronicity / worsening — so a genuine physical-sign flag
  // still outranks it; what matters for B-494 is presence in the band, not the top slot.
  // Trial-level, never per-feeding (TG-3); it names a discrepancy and moves no count.
  // `trialProteinMismatch` is non-null only when an owner value disagrees with the food's
  // designated primary, which requires a live trial.
  if (trialProteinMismatch) {
    safetyFlags.push({
      kind: 'protein_mismatch',
      recordedProtein: trialProteinMismatch.target,
      foodProtein: trialProteinMismatch.foodProtein,
      trialDietLabels:
        trialBlock?.trialDietLabels.length
          ? trialBlock.trialDietLabels
          : trialProteinMismatch.foodLabel
            ? [trialProteinMismatch.foodLabel]
            : [],
    })
  }
  for (const f of detection.burden) {
    const told = burdenTierFromCard(f, input.ownerSignal, scope.detectionNowIso === input.now)
    safetyFlags.push({
      kind: 'symptom_burden',
      symptomType: f.symptomType,
      count: f.count,
      days: f.days,
      runDays: f.runDays,
      windowDays: f.windowDays,
      // CUL-2676: the tier the owner's card showed, when Home held it louder than this run.
      tier: told.tier,
      tierSource: told.source,
      cardReadDay: told.cardReadIso ? localDayKey(told.cardReadIso, tz) : null,
    })
  }
  // CUL-2026 — Home's weight card, placed where Home ranks it (SAFETY_TYPE_ORDER: below burden,
  // above chronicity), carrying the card's two readings, their days and sources, and its ask.
  //
  // AS OF TODAY FIRST (adversarial pass). A weight card is about the pet now, and Home reads it at
  // real-now. A window that ended in the past ran the lane at its end, so a loss weighed after it
  // (Home's card, live) left the band silent. So on a past window the lane also runs at real-now
  // over every reading, and that card, the one Home shows, wins; the window-end card is the
  // fallback, and is never said to be what the owner was told.
  //
  // BOTH WHEN THEY DIFFER (adversarial pass 2). A partial recovery after the window can make
  // today's card SOFTER than the window's (firm 5.00 → 4.30 kg at the window's end, soft 5.00 →
  // 4.50 today), and letting today's win softened the band's ask. So on a past window each run
  // that fires is carried, firmest first, then the larger loss (a held tier can tie them, CUL-3547),
  // then today's; one that names the same two
  // readings as today's is the same card and is carried once.
  const weightFindings: Array<{ f: WeightLossFinding; asOf: 'now' | 'window_end' }> = []
  if (scope.detectionNowIso === input.now) {
    for (const f of detection.weightLoss) weightFindings.push({ f, asOf: 'now' })
  } else {
    const lane = weightLaneFor(input, droppedEventIds)
    const live = lane.weight ? detectWeightLoss({ ...detInput, ...lane, now: input.now }) : []
    for (const f of live) weightFindings.push({ f, asOf: 'now' })
    const same = (a: WeightLossFinding, b: WeightLossFinding): boolean =>
      a.latest.occurredAt === b.latest.occurredAt && a.highBefore.occurredAt === b.highBefore.occurredAt
    for (const f of detection.weightLoss) {
      if (!live.some((l) => same(l, f))) weightFindings.push({ f, asOf: 'window_end' })
    }
    const tier = (x: { f: WeightLossFinding }): number => (x.f.tier === 'firm' ? 0 : 1)
    const lost = (x: { f: WeightLossFinding }): number => 1 - x.f.latest.kg / x.f.highBefore.kg
    // Stable, and today's were pushed first.
    weightFindings.sort((a, b) => tier(a) - tier(b) || lost(b) - lost(a))
  }
  // A weigh-in pull that did not load in full can lose the year's high, and the lane then reads
  // quieter (adversarial pass 2: never louder, often quieter). Home carries its earlier card over
  // such a read; the report has none to carry, so the band says the check ran on part of the record.
  if (
    weightFindings.length === 0 &&
    isEngineKeyOn(input.engineFlags, 'engines_v3_en8') &&
    (input.incompletePulls ?? []).includes('weight_checks')
  ) {
    safetyFlags.push({ kind: 'weight_unchecked' })
  }
  for (const { f, asOf } of weightFindings) {
    safetyFlags.push({
      kind: 'weight_loss',
      asOf,
      latest: { kg: f.latest.kg, source: f.latest.source, single: !f.latest.confirmed, day: f.latestDay },
      highBefore: { kg: f.highBefore.kg, source: f.highBefore.source, single: !f.highBefore.confirmed, day: f.highBeforeDay },
      tier: f.tier,
      planned: f.planned,
      ...(f.since ? { since: { kg: f.since.kg, source: f.since.source, single: !f.since.confirmed, day: f.since.day } } : {}),
      mixedInstruments: f.mixedInstruments,
      windowDays: f.windowDays,
    })
  }
  for (const f of detection.chronicity) {
    // The engine buckets by UTC day — deliberate for the rolling Signal (detection.ts §2:
    // chronicity is timezone-independent), but on THIS artifact the numbers sit one page from
    // appendix A + the At-a-glance tile, which a vet tallies in LOCAL days: the first real report
    // said "on 18 days" beside an appendix showing 19, and the re-read caught the flag saying "4
    // days ago" beside the tile's "5 d since" (same fact, UTC-vs-local off-by-one on the LEAD
    // safety line — vet-report-cold-read, PR 7). The report is the local-day surface, so BOTH
    // symptomDays AND daysSinceLastEpisode are recounted over the SAME episode set (deduped window
    // events of this type from the detector's first onset) in the owner's timezone, so the flag
    // agrees with the tile it sits beside. If the report window doesn't cover the detector's full
    // episode set (episode counts differ — the 56d-detector-vs-90d-report gap, B-246), keep the
    // engine's numbers rather than derive from a partial set. The WORSENING flag's sibling UTC
    // counts are still NOT patched here — that reconciliation stays the deferred B-219 decision.
    const firstOnsetMs = Date.parse(f.firstOnsetIso)
    const episodes = windowEvents.filter(
      (e) => e.type === f.symptomType && Number.isFinite(firstOnsetMs) && Date.parse(e.occurredAt) >= firstOnsetMs,
    )
    const localDayNums = new Set<number>()
    let lastLocalDay: number | null = null
    for (const e of episodes) {
      const dn = eventDayNumber(e.occurredAt, tz)
      if (dn !== null) {
        localDayNums.add(dn)
        if (lastLocalDay === null || dn > lastLocalDay) lastLocalDay = dn
      }
    }
    // Only trust the local recount when the report window covers the detector's full episode set
    // (mirrors the symptomDays guard); else the engine's UTC number is the honest fallback.
    // UNIT MISMATCH, FIXED (HR-7 / CUL-676; adversarial pass 2026-08-28). This compared
    // `episodes.length` — minute-deduped ROWS — against `f.episodeCount`, which is the
    // engine's 3-HOUR-CHAINED episode count. For vomiting the two usually coincide (one row
    // per bout), which is why it survived; for COUGH they differ by construction, because a
    // single coughing fit is logged repeatedly and the chain collapses exactly that. The
    // consequence was silent and precisely inverted from its intent: the guard would read
    // "counts differ ⇒ the window doesn't cover the episode set" for EVERY cough flag, so
    // the local-day reconciliation below would disable itself and fall back to the engine's
    // UTC numbers — reinstating the ±1-day disagreement with the At-a-glance tile that the
    // PR-7 cold read caught on the lead safety line. Compare like for like: chain the
    // report's rows with the SAME shared predicate the engine uses (lib/symptomEpisodes —
    // never a second collapse, per §5.3) and compare episode counts to episode counts.
    const reportEpisodeCount = collapseToEpisodeOnsets(
      episodes.map((e) => Date.parse(e.occurredAt)),
      DEFAULT_CONFIG.symptomEpisodeGapHours,
    ).length
    const episodeSetMatches = reportEpisodeCount === f.episodeCount
    const localSymptomDays = episodeSetMatches ? localDayNums.size : f.symptomDays
    const localDaysSince =
      episodeSetMatches && lastLocalDay !== null ? Math.max(0, endDayNum - lastLocalDay) : f.daysSinceLastEpisode
    // EVIDENCE vs BELIEF (CUL-69 / B-700). Everything the engine returned — the onset, the
    // span, and every count — is bounded at the DETECTOR's own `windowDays` lookback,
    // measured back from the window end (computeChronicityStats filters onsets to
    // `ms >= now - windowDays`). The report's window is WIDER by construction on the default
    // artifact — buildDetectionInput's own contract says so ("90-day fallback ⊃ 56d
    // chronicity window") — so for any course that predates the lookback, the detector's
    // first onset lands ~34 days INSIDE the window while appendix A, one page later, prints
    // the earlier entries. Rendering that onset as "first logged" is therefore a FALSE DATE that
    // this report's own appendix contradicts: a cat vomiting since May 20 was dated Jun 13, three
    // weeks short, on the axis a vet reads a chronicity flag FOR. A reader who takes it at face
    // value gets a five-week problem where the record holds a four-month one — the B-532 finding,
    // arriving through a boundary B-532's own left-censor does not test.
    //
    // So the record's own first entry is carried SEPARATELY rather than replacing the engine's
    // anchor: the same split as `TrialFacts.exposureRange` vs `range`, for the same reason — one
    // bounds what the engine counted, the other bounds what the record holds. The render layer
    // states the date from this and the SPAN from the engine, and the reason that split is not
    // squeamishness is in render.ts: a duration is an inference the engine guards with three
    // floors, and widening it here re-opens §10 #4. Read off `occurredAt`, like-for-like with the
    // detector, which saw these same deduped rows.
    //
    // Computed unconditionally, deliberately unlike `localSymptomDays`/`localDaysSince` above,
    // which fall back to the engine when `episodeSetMatches` is false. That guard asks whether the
    // report's episode SET matches the engine's, because those two are recounts of the engine's
    // own numbers. This is not a recount of anything — it is a fact about the record, answerable
    // whether or not the counts reconcile.
    let firstLoggedMs: number | null = null
    for (const e of windowEvents) {
      if (e.type !== f.symptomType) continue
      const ms = Date.parse(e.occurredAt)
      if (!Number.isFinite(ms)) continue
      if (firstLoggedMs === null || ms < firstLoggedMs) firstLoggedMs = ms
    }
    // The `min` is inert by construction, not merely by expectation: `buildDetectionInput` builds
    // `symptomEvents` from these same `windowEvents`, and `toEpisodeOnsets` returns an ACTUAL
    // member instant of a chain rather than a synthesised one, so the engine's onset is always one
    // of the rows scanned above. Kept anyway because the invariant lives in another module, and
    // the unparseable-row fallback keeps the flag stating a date it can defend rather than none.
    const firstLoggedIso =
      firstLoggedMs === null
        ? f.firstOnsetIso
        : new Date(
            Number.isFinite(firstOnsetMs) ? Math.min(firstLoggedMs, firstOnsetMs) : firstLoggedMs,
          ).toISOString()
    safetyFlags.push({
      kind: 'chronicity',
      symptomType: f.symptomType,
      episodeCount: f.episodeCount,
      spanDays: f.spanDays,
      activeWeeks: f.activeWeeks,
      symptomDays: localSymptomDays,
      daysSinceLastEpisode: localDaysSince,
      firstOnsetIso: f.firstOnsetIso,
      firstLoggedIso,
      tier: f.tier,
      windowDays: f.windowDays,
      ...(f.coughVomitAdjacent ? { coughVomitAdjacent: true as const } : {}),
    })
  }
  {
    // An incident red flag is the engine's view of the same photo reads the present-only flags
    // above are built from; named only when the report raised none of its own.
    const hasPresent = safetyFlags.some((f) => f.kind === 'present_blood' || f.kind === 'present_foreign')
    const other = detection.otherSafety.filter((t) => !(t === 'incident_red_flag' && hasPresent))
    if (other.length > 0) safetyFlags.push({ kind: 'engine_other', findingTypes: other })
  }
  for (const f of detection.worsening) {
    safetyFlags.push({
      kind: 'symptom_worsening',
      symptomType: f.symptomType,
      currentCount: f.currentCount,
      priorCount: f.priorCount,
      currentDays: f.currentDays,
      priorDays: f.priorDays,
      trigger: f.trigger,
      tier: f.tier,
      windowDays: f.windowDays,
    })
  }

  // ── The intake and weight checks' outcomes (CUL-2565) ────────────────────────
  // A sheet with no flag could say "ran and did not trigger" only for the symptom checks. Each
  // outcome here is read off the check itself: its own exported count and its own floor. Under the
  // floor is `too_few`, never "did not trigger": a check that could not read is not a check that
  // came back quiet. Above it, silence is still not an all-clear, and the render says so.
  const checkOutcomes: CheckOutcome[] = []
  const hasFlag = (...kinds: SafetyFlag['kind'][]): boolean => safetyFlags.some((f) => kinds.includes(f.kind))
  {
    const cov = intakeCheckCoverage(detInput, detConfig)
    // Adversarial pass 1 (QUIET): Home's intake lane also runs I5, refused then vomited within
    // minutes, under `engines_v3_en5`; this report's band does not (a gap filed apart, v1 included).
    // So where I5 fires for this account and no intake flag is carried, the line says it was found,
    // never that the intake check came back quiet.
    //
    // Adversarial pass 2 (QUIET): I5 reads its own 14-day lookback of meals AND vomits, so the
    // window's events alone (a 2-day custom range) hid episodes Home's card fires on. It reads the
    // deduped pull to the window's end, as CUL-2403 gave the intake lane. And on a past window it
    // also runs at real-now, as the weight check does: the louder of the two is said (the stopgap
    // while which "now" a past window's intake outcome answers to is the PM's ruling, filed).
    const i5At = (events: typeof dedupedAll, nowIso: string) =>
      detectIntakeDecline({ ...buildDetectionInput(input, scope, events, droppedEventIds, events), now: nowIso }, withEn5Config(detConfig)).find(
        (f) => f.refusedThenVomited,
      )?.refusedThenVomited
    const i5 =
      hasFlag('intake_decline') || !isEngineKeyOn(input.engineFlags, 'engines_v3_en5')
        ? undefined
        : (i5At(intakeEvents, detInput.now) ?? (input.now === detInput.now ? undefined : i5At(dedupedAll, input.now)))
    checkOutcomes.push({
      check: 'intake_decline',
      state: hasFlag('intake_decline') ? 'flagged' : i5 ? 'found_not_flagged' : cov.ratedMeals < cov.needed ? 'too_few' : 'not_flagged',
      ...(i5
        ? { found: { kind: 'refused_then_vomited' as const, episodes: i5.episodeCount, days: i5.dayCount, windowMinutes: i5.windowMinutes, firstLocalDay: i5.firstLocalDay } }
        : {}),
      seen: cov.ratedMeals,
      needed: cov.needed,
      windowDays: cov.windowDays,
      endIso: detInput.now,
    })
  }
  if (trialBlock?.refusalCheck) {
    const rc = trialBlock.refusalCheck
    checkOutcomes.push({
      check: 'trial_diet_refusal',
      // Only the ratings floor makes the check unable to read. Its days floor counts the days a
      // feeding was LEFT unfinished, so under it the check read and found too few refusals.
      // Adversarial pass 1 (QUIET): the range fact can fire inside one bout the band's episode guard
      // holds back (three refusals in three hours across midnight). The check found it; it is said
      // as found, with why the band does not carry it, never as "did not trigger".
      state: hasFlag('trial_diet_refusal')
        ? 'flagged'
        : trialBlock.rangeRefusal
          ? 'found_not_flagged'
          : rc.rated < REFUSAL_MIN_RATED
            ? 'too_few'
            : 'not_flagged',
      ...(!hasFlag('trial_diet_refusal') && trialBlock.rangeRefusal
        ? {
            found: {
              kind: 'one_bout' as const,
              unfinished: trialBlock.rangeRefusal.refusedFeedings,
              rated: trialBlock.rangeRefusal.ratedFeedings,
              spanHours: REFUSAL_MIN_SPAN_MS / MS_PER_HOUR,
            },
          }
        : {}),
      seen: rc.rated,
      needed: REFUSAL_MIN_RATED,
      windowDays: null,
      endIso: null,
      population: rc.population,
    })
  }
  // The weight lane runs only where it is on and the record holds weigh-ins (`weightLaneFor`); off,
  // the check never ran, and nothing is said for it.
  if (detInput.weight) {
    const nowMs = parseMs(detInput.now)
    const read = nowMs === null ? null : weighInsRead({ ...detInput.weight, nowMs })
    const seen = read?.count ?? 0
    // Two: the story compares the latest weigh-in with the highest before it, so one reading is
    // weightStory's `one_reading` state, which never fires. A definition, not a tuning floor.
    const needed = 2
    checkOutcomes.push({
      check: 'weight_loss',
      state: hasFlag('weight_loss', 'weight_unchecked') ? 'flagged' : seen < needed ? 'too_few' : 'not_flagged',
      seen,
      needed,
      windowDays: read?.windowDays ?? null,
      endIso: detInput.now,
    })
  }

  // ── The checks that ran and did not flag (CUL-2003) ──────────────────────────
  // The band used to show only what fired, so a vet scanning it could not tell "the ongoing and
  // getting-worse checks ran and stayed under their floors" from "they never ran". Named per
  // symptom in the window that the check's lane covers, with the floors the engine applied, read
  // from the engine's own resolver and config (never retyped here). Absence ≠ wellness: the
  // render says "not ruled out" beside every one of them.
  const safetyChecks: SafetyCheck[] = []
  const flagged = (kind: SafetyFlag['kind'], type: string): boolean =>
    safetyFlags.some((f) => f.kind === kind && 'symptomType' in f && f.symptomType === type)
  // Every verdict below is the ENGINE's, read through its exported entry points, never a re-derived
  // predicate (adversarial pass 1 broke five inferences from the flag list alone):
  //   • getting worse: `detectWorsening` over the signs NOT flagged as ongoing, the pick the
  //     engine flags (CUL-2022: `repickWorseningPastChronic`). It returns one card, the steepest
  //     rise among them, so any other of them was not assessed apart; with none, every one of
  //     them was assessed and stayed under the floor.
  //   • ongoing: whether the engine could MEASURE a course at all is its own `loggingEligible`
  //     gate, read by running `detectChronicity` with every floor at its minimum: a type that
  //     still does not come back was not measured, so "did not trigger" would over-claim.
  const worseningCards = detectWorsening(
    detInput,
    detConfig,
    new Set(detection.chronicity.map((f) => f.symptomType)),
  )
  const belowCardFloor = risingBelowCardFloor(detInput, detConfig)
  const density = computeReflectionDensity(detInput, detConfig)
  const measurable = new Set(
    detectChronicity(detInput, {
      ...detConfig,
      chronicity: {
        ...detConfig.chronicity,
        minSpanDays: 0,
        minEpisodes: 1,
        minActiveWeeks: 1,
        ongoingRecencyDays: Number.MAX_SAFE_INTEGER,
        perType: undefined,
      },
    }).map((f) => f.symptomType as string),
  )
  // CUL-2348 — the logged days behind each check's numbers, read over the engine's own instants.
  const checkNowMs = parseMs(scope.detectionNowIso)
  const ongoingSeenDays = Math.min(windowDays, detConfig.chronicity.windowDays)
  const ongoingLoggedDays = (() => {
    if (checkNowMs === null) return 0
    // The engine's own lookback bound, never `ongoingSeenDays` × 24h: on a short window the window
    // filter already bounds the start, and a 24h step across a DST fall-back lands an hour inside
    // the window's first day, dropping a day the engine counted an episode on (adversarial pass 1:
    // "1 episode in 0 logged days").
    const fromMs = checkNowMs - detConfig.chronicity.windowDays * MS_PER_DAY
    const days = new Set<number>()
    for (const e of windowEvents) {
      const ms = parseMs(e.occurredAt)
      if (ms === null || ms < fromMs || ms >= checkNowMs) continue
      const dn = eventDayNumber(e.occurredAt, tz)
      if (dn !== null) days.add(dn)
    }
    // A span of N × 24h from a mid-day `now` touches N + 1 calendar days; "57 logged days of the
    // last 8 weeks" is not a sentence. Every one of the N days still held a log.
    return Math.min(days.size, ongoingSeenDays)
  })()
  const localKeyAt = (ms: number | null): string =>
    ms === null ? dayKeyFromNumber(endDayNum) : dayKeyFromNumber(eventDayNumber(new Date(ms).toISOString(), tz) ?? endDayNum)
  const worseningEndDate = localKeyAt(checkNowMs)
  const worseningPriorEndDate = localKeyAt(
    checkNowMs === null ? null : checkNowMs - detConfig.reflection.windowDays * MS_PER_DAY,
  )
  for (const s of symptoms) {
    const type = s.type as SymptomType
    const chronicFlag = flagged('chronicity', type)
    if ((LANE_SYMPTOM_TYPES.chronicity as readonly string[]).includes(type) && !chronicFlag) {
      const fl = chronicityFloorsFor(type, detInput.pet.species, detConfig.chronicity)
      const compare = computeChronicityCompare(detInput, type, detConfig)
      safetyChecks.push({
        kind: 'ongoing',
        symptomType: type,
        // A span is measured between onsets INSIDE the window, so it is at most windowDays − 1:
        // a window equal to the floor cannot fire either (adversarial pass 2, Q2).
        state: windowDays <= fl.minSpanDays ? 'window_short' : measurable.has(type) ? 'not_triggered' : 'too_few_days',
        episodes: compare ? compare.recentCount + compare.priorCount : 0,
        loggedDays: ongoingLoggedDays,
        lookbackDays: detConfig.chronicity.windowDays,
        windowDays,
        minEpisodes: fl.minEpisodes,
        minSpanDays: fl.minSpanDays,
        minActiveWeeks: fl.minActiveWeeks,
        ongoingRecencyDays: fl.ongoingRecencyDays,
      })
    }
    // Where the ongoing flag fired, the engine folds this symptom's getting-worse card into it
    // (`suppressWorseningWhenChronic`), so a "did not flag" here would be false.
    if (!(LANE_SYMPTOM_TYPES.symptomDelta as readonly string[]).includes(type) || chronicFlag) continue
    if (flagged('symptom_worsening', type) || worseningCards.some((c) => c.symptomType === type)) continue
    const minLoggingDays = detConfig.reflection.minLoggingDaysPerWindow
    safetyChecks.push({
      kind: 'worsening',
      symptomType: type,
      windowDays: detConfig.reflection.windowDays,
      state:
        density === null || density.currentLoggingDays < minLoggingDays || density.priorLoggingDays < minLoggingDays
          ? 'too_few_days'
          : worseningCards.length > 0
            ? 'not_separate'
            : belowCardFloor
              ? 'below_card_floor'
              : 'not_flagged',
      minEpisodes: Math.max(detConfig.reflection.worseningMinEpisodes, detConfig.en11?.worseningCardMinEpisodes ?? 0),
      endDate: worseningEndDate,
      priorEndDate: worseningPriorEndDate,
      endIso: checkNowMs === null ? null : new Date(checkNowMs).toISOString(),
      priorEndIso:
        checkNowMs === null ? null : new Date(checkNowMs - detConfig.reflection.windowDays * MS_PER_DAY).toISOString(),
      priorStartIso:
        checkNowMs === null ? null : new Date(checkNowMs - 2 * detConfig.reflection.windowDays * MS_PER_DAY).toISOString(),
      // Display only (the state above reads the raw counts): a 7 × 24h window from a mid-day `now`
      // touches 8 UTC days, and "8 of the 7 days" is not a sentence (adversarial pass 1).
      currentLoggingDays: Math.min(density?.currentLoggingDays ?? 0, detConfig.reflection.windowDays),
      priorLoggingDays: Math.min(density?.priorLoggingDays ?? 0, detConfig.reflection.windowDays),
      minLoggingDays,
    })
  }

  // ── Provenance / appendices (§3.9, appendix A/B/C) ───────────────────────────
  // Hoisted above its consumers (it is a pure index over the input) because CUL-634's
  // removed-photo set is needed by appendix A's rows as well as by the photos appendix.
  const attachmentsByEvent = new Map<string, ReportAttachmentInput[]>()
  for (const at of input.attachments ?? []) {
    const arr = attachmentsByEvent.get(at.eventId)
    if (arr) arr.push(at)
    else attachmentsByEvent.set(at.eventId, [at])
  }

  // CUL-634 — ONE set behind the count, the names and the appendix A marker. An incident
  // whose photo the owner removed after it was read keeps its AI read (the app deletes the
  // attachment row and the storage object, never `event_ai_analysis`), so the read still
  // prints on appendix A and still counts in the phenotype figures while no image exists.
  // Computed once here rather than inside the photo loop below, so the sentence's number,
  // the incidents it names and the rows that carry the marker cannot disagree (C-4).
  const incidentPhotosRemoved: ReportSnapshot['incidentPhotosRemoved'] = []
  for (const e of windowEvents) {
    if (!DEDUP_OBSERVATION_TYPES.has(e.type)) continue
    // Attachments are unioned across every member of a de-duplicated bout, exactly as the
    // photo loop does it: a photo logged on a dropped twin still belongs to the survivor.
    let retained = false
    for (const mid of e.memberEventIds) {
      if ((attachmentsByEvent.get(mid)?.length ?? 0) > 0) {
        retained = true
        break
      }
    }
    if (retained) continue
    if (buildIncidentPhenotype(e.type, e.memberEventIds, analysisByEvent)) {
      incidentPhotosRemoved.push({ eventId: e.id, type: e.type, occurredAt: e.occurredAt })
    }
  }
  const photoRemovedIds = new Set(incidentPhotosRemoved.map((r) => r.eventId))

  const symptomLog: SymptomLogEntry[] = windowEvents
    .filter((e) => REPORT_SYMPTOM_SET.has(e.type))
    .map((e) => {
      // Shared with Appendix E's photo manifest (buildIncidentPhenotype) — present blood/foreign
      // unioned over ALL members (§5.9) so a de-duplicated bout still shows a flag carried by a
      // dropped twin, and never a positive "no" on an unsure/absent read.
      const phenotype = buildIncidentPhenotype(e.type, e.memberEventIds, analysisByEvent)
      return {
        eventId: e.id,
        type: e.type,
        photoRemoved: photoRemovedIds.has(e.id),
        photoAttached: e.memberEventIds.some((mid) => (attachmentsByEvent.get(mid)?.length ?? 0) > 0),
        occurredAt: e.occurredAt,
        occurredAtConfidence: e.occurredAtConfidence,
        occurredAtEarliest: e.occurredAtEarliest,
        occurredAtLatest: e.occurredAtLatest,
        loggedAt: e.loggedAt,
        severity: e.severity,
        notes: e.notes,
        dupCount: e.dupCount,
        phenotype,
      }
    })
  // R-15 brief 7(b). Scoped to `other` rather than "anything not in the allow-list", because
  // the other non-symptom types are all reported in their own right — a meal, a dose, a
  // weigh-in and the daily look each have a home on this document. `other` is the one type
  // the app invites the owner to use and the report then declines to carry.
  const uncategorisedObservations = windowEvents.filter((e) => e.type === 'other').length

  const estimatedOrWindowCount = symptomLog.filter(
    (e) => e.occurredAtConfidence === 'estimated' || e.occurredAtConfidence === 'window',
  ).length

  // ── The off-diet member set (§7's first bullet — the re-base) ────────────────
  //
  // ONE DEFINITION OF OFF-DIET ACROSS PAGE 1, THE TILE AND THE APPENDIX. This array
  // is that definition: the page-1 off-diet line, the At-a-glance tile, the antigen
  // tally, the protein-over-time chart and Appendix C all read it, and before PR 7
  // they all read a set that had never heard of the trial.
  //
  // WHEN A TRIAL OVERLAPS THE WINDOW the members come from `classifyFeeding` — the
  // shared predicate — so the vet-PERMITTED treat stops being listed as a
  // contaminant and a different-brand kibble fed as a MEAL starts being listed at
  // all. Neither is possible under the heuristic: it keys on treat-or-human-food, a
  // permitted treat is a treat, and a rival kibble is a meal.
  //
  // WITH NO TRIAL the heuristic is retained VERBATIM, deliberately. Off the back of
  // a trial it is not a worse definition, it is the only one available: "everything
  // fed outside the main diet" is what a monitoring report means by off-diet, and
  // there is no allowed set to classify against. Changing it would re-litigate every
  // no-trial report that has already been cold-read.
  //
  // THE ONE EMPIRICAL REASON THIS MATTERS AT ALL (§2.1 case 6): applied to the
  // production account the heuristic reports ~530 off-diet exposures across 645
  // feedings, because 82% of logged feedings are treats. No layout rescues 530
  // exposures — it is unreadable to a vet and unfaceable for an owner. The explicit
  // allowed set is what makes an exposure count small enough to mean anything.
  const trialClassified = trialBlock !== null && !trialBlock.allowedSetUnavailable
  const confounderFeedings = trialClassified
    ? // Rung 1 permitted it, or rungs 2–3 did not. Order and membership come from
      // the classifier; the event join below re-attaches what the render needs.
      (() => {
        const offDietIds = new Map(trialBlock!.exposures.items.map((x) => [x.eventId, x]))
        return windowMeals.filter((e) => offDietIds.has(e.id))
      })()
    : windowMeals.filter(
        // MUST mirror the treatFeedings + humanFoodFeedings union exactly, or an off-diet exposure
        // counted on page 1 (treats) vanishes from Appendix B and the antigen tally — a hidden
        // trial-breaking antigen (adversarial finding: a `format==='treat'` item with a non-'treat'
        // foodType was in page-1 treats but absent from the reconciliation). `format==='treat'` is a
        // legitimate FoodFormat, so the treat arm needs BOTH predicates here too.
        (e) =>
          e.meal!.bowl
            ? e.meal!.bowl.components.some(isHeuristicConfounder)
            : e.meal!.foodType === 'treat' || e.meal!.format === 'treat' || e.meal!.format === 'human_food',
      )
  // CUL-3119 (QUIET): a bowl missing a food whose visible foods do not qualify. Its own list, never
  // a confounder: the tally and the off-diet count stay what the record shows.
  const unknownExposureBowls: UnknownExposureBowl[] = (() => {
    const inConfounders = new Set(confounderFeedings.map((e) => e.id))
    const ids = trialClassified
      ? new Set((trialBlock!.exposures.unknownBowls ?? []).map((b) => b.eventId))
      : null
    return windowMeals
      .filter((e) => e.meal!.bowl?.status === 'incomplete' && !inConfounders.has(e.id) && (ids ? ids.has(e.id) : true))
      .map((e) => ({ eventId: e.id, dayKey: localDayKey(e.occurredAt, tz), label: bowlLabel(e.meal!.bowl!) }))
  })()
  const trialExposureByEvent = new Map(
    (trialBlock?.exposures.items ?? []).map((x) => [x.eventId, x]),
  )
  const confounders: ConfounderExposure[] = confounderFeedings.map((e) => {
    const x = trialClassified ? trialExposureByEvent.get(e.id) ?? null : null
    if (e.meal!.bowl) return bowlConfounder(e, e.meal!.bowl, x)
    const view = proteinView(e.meal!)
    return {
      eventId: e.id,
      occurredAt: e.occurredAt,
      dayKey: localDayKey(e.occurredAt, tz),
      foodLabel: mealFoodLabel(e.meal!),
      // Keep the stored casing for the row display, but a junk sentinel (the literal string
      // "null", "unknown", …) is NOT a protein — null it here so no consumer prints it.
      primaryProtein: canonicalizeProtein(e.meal!.primaryProtein) ? e.meal!.primaryProtein : null,
      format: e.meal!.format,
      foodType: e.meal!.foodType,
      note: e.notes,
      proteinSet: view,
      proteinGaps: viewGaps(view),
      labelComplete: view.complete,
      rung: x ? (x.classification.rung === 'derived_protein' ? 'derived_protein' : 'unrecognised') : null,
      antigens: x?.classification.antigens ?? [],
      symptomInChallengeWindow: x?.symptomInChallengeWindow ?? false,
      panelWasRead: x?.panelWasRead ?? false,
      attributionChecked: x?.attributionChecked ?? true,
      permittedLaterFrom: x?.permittedLaterFrom ?? null,
    }
  })
  /**
   * A MIXED BOWL's appendix C row (spec §7.3). The row names the OFFENDING component, never
   * the bowl's dominant food: `mealFoodLabel` on a rabbit-dominant bowl would list Rabbit as
   * the off-diet food. Off a trial, the components the heuristic keeps. A bowl that held
   * the trial diet says so, and an edit to its foods made more than 24h after the meal is
   * disclosed with its date, since a late edit is the record changing after the fact.
   */
  function bowlConfounder(
    e: (typeof windowMeals)[number],
    bowl: ReportMealBowl,
    x: TrialBlock['exposures']['items'][number] | null,
  ): ConfounderExposure {
    const c = x?.classification ?? null
    const parts = c?.components ?? []
    const foods = c?.componentFoods ?? []
    const byRef = new Map(bowl.components.map((b) => [b.foodKey, b]))
    const named: ReportMealComponent[] = []
    const alsoOff: ReportMealComponent[] = []
    if (c) {
      parts.forEach((p, i) => {
        const comp = byRef.get(foods[i]?.ref ?? '')
        if (!comp || !p.offDiet) return
        ;(p.verdict === c.verdict ? named : alsoOff).push(comp)
      })
    } else {
      named.push(...bowl.components.filter(isHeuristicConfounder))
    }
    if (named.length === 0) named.push(...bowl.components)
    const withTrialDiet = c ? carriesTrialDiet(c) : false
    // CUL-3108 (QUIET): an incomplete bowl's row says a food is missing, the way appendix B's
    // `bowlLabel` does. Naming only the foods it knows read as the whole bowl.
    const incomplete = bowl.status === 'incomplete'
    const bowlTail = !incomplete
      ? withTrialDiet
        ? ', in a mixed bowl with the trial diet'
        : ', in a mixed bowl'
      : bowl.lastRecorded
        ? `, in a mixed bowl${withTrialDiet ? ' with the trial diet' : ''} (as last recorded; record incomplete)`
        : `, in a mixed bowl with ${withTrialDiet ? 'the trial diet and ' : ''}another food (record incomplete)`
    const label =
      named.map(componentLabel).join(' + ') +
      (alsoOff.length > 0 ? `; also off the list: ${alsoOff.map(componentLabel).join(' + ')}` : '') +
      bowlTail
    const lead = named[0]
    const views = named.map((n) =>
      proteinView(n, { isTrialDiet: isReportTrialFood({ foodItemId: n.foodItemId, brand: n.brand, productName: n.productName, format: n.format }) }),
    )
    // CUL-2814: the clean-label sentence speaks for EVERY off-diet food in the bowl, the ones named
    // and the ones "also off the list", and for a bowl whose record holds all of its foods. Off a
    // trial (no classification) the named components are the ones the row lists.
    const offDietParts = c ? [...named, ...alsoOff] : named
    const labelComplete =
      bowl.status !== 'incomplete' &&
      offDietParts.length > 0 &&
      offDietParts.every((n) => proteinView(n).complete)
    // CUL-3120 (QUIET): the row's completeness and gaps speak for every off-diet food in the bowl,
    // the same population `labelComplete` folds over. Judged on `named` alone, a bowl of read
    // chicken beside an "also off the list" food with nothing on file printed a bare, complete
    // "Chicken*" and no floor. The protein LIST and the antigen tally stay on `named` (`views`):
    // whether an also-off-list food's proteins join them is an open question, not this fix.
    const gapViews = offDietParts.map((n) =>
      proteinView(n, { isTrialDiet: isReportTrialFood({ foodItemId: n.foodItemId, brand: n.brand, productName: n.productName, format: n.format }) }),
    )
    const editedAfter =
      bowl.writtenAtMs !== null && bowl.writtenAtMs - Date.parse(e.occurredAt) > 24 * 60 * 60 * 1000
        ? localDayKey(new Date(bowl.writtenAtMs).toISOString(), tz)
        : null
    return {
      eventId: e.id,
      occurredAt: e.occurredAt,
      dayKey: localDayKey(e.occurredAt, tz),
      foodLabel: label,
      primaryProtein: canonicalizeProtein(lead.primaryProtein) ? lead.primaryProtein : null,
      format: lead.format,
      foodType: lead.foodType,
      note: e.notes,
      proteinSet: {
        proteins: [...new Set(views.flatMap((v) => v.proteins))],
        // CUL-3108 (QUIET): the named foods' sets are not the bowl's when the record lacks a
        // food. The same conjunct `labelComplete` uses; `proteinGaps` says which reason.
        complete: !incomplete && gapViews.every((v) => v.complete),
        source: views[0]?.source,
        offTrial: [...new Set(views.flatMap((v) => v.offTrial))],
      },
      proteinGaps: [
        ...new Set<ProteinGap>([...gapViews.flatMap(viewGaps), ...(incomplete ? (['missing_food'] as const) : [])]),
      ],
      labelComplete,
      rung: x ? (x.classification.rung === 'derived_protein' ? 'derived_protein' : 'unrecognised') : null,
      antigens: x?.classification.antigens ?? [],
      symptomInChallengeWindow: x?.symptomInChallengeWindow ?? false,
      panelWasRead: x?.panelWasRead ?? false,
      attributionChecked: x?.attributionChecked ?? true,
      permittedLaterFrom: x?.permittedLaterFrom ?? null,
      editedOn: editedAfter,
      // The bowl was OFFERED; what was eaten of it is unknown, and a refused bowl may mean
      // little of the off-list food was eaten (cold read). Counted as an exposure all the
      // same (presence, §5.1): the row says which, so the vet can weigh it.
      bowlIntake: e.meal!.intakeRating ?? null,
    }
  }

  // CUL-852 — the WSAVA "Food used to give medication" row.
  //
  // THE TALLY IS NOT WIDENED HERE. Whether a vehicle feeding's protein reaches the antigen
  // tally is decided by `confounderFeedings` above and nowhere else; this counts how many of
  // them that set ALREADY holds, so the row can say which. Same discipline as the oral-route
  // disclosure one block over, where naming the exclusion is what stops the tally reading as
  // complete — and the reason the diet summary is assembled here rather than upstream: two
  // definitions of "counted" is how a page and its appendix come to disagree (C-4).
  const medicationVehicles = ((): DietSummary['medicationVehicles'] => {
    // THE PAIRED MEAL IS THE SIDE THAT MOVES (adversarial review). The dose's own id can
    // never be dropped — `dedupeEvents` keys medication events `keep|<id>` — so guarding on
    // it, as `buildDetectionInput` does, guards nothing here. What dedup does drop is the
    // MEAL the dose rode inside: an owner who one-taps a treat and then records the pill
    // through the combo sheet can pair the dose to the twin that collapses, and the row then
    // printed "no dose in this window was logged as given in food" over a record holding one.
    // Resolving each member id to its surviving representative is what makes the vehicle
    // survive its own de-duplication.
    const survivorOfMember = new Map<string, string>()
    for (const e of dedupedAll) {
      for (const mid of e.memberEventIds) survivorOfMember.set(mid, e.id)
    }
    const paired = new Set<string>()
    const windowMealIds = new Set(windowMeals.map((e) => e.id))
    // CUL-2509 instance 2 (QUIET): a dose given in food whose food this row cannot name — logged
    // "in food / in a treat / in a pill pocket" with no meal paired (`how_given`, migration 022), or
    // paired to a meal that is not a meal logged in this window. The row counted only pairings that
    // resolve, so these went unmentioned. In-window doses only, as the row's own population.
    let unresolvedVehicleDoses = 0
    for (const d of input.doses) {
      if (droppedEventIds.has(d.eventId)) continue
      if (d.pairedEventId) paired.add(survivorOfMember.get(d.pairedEventId) ?? d.pairedEventId)
      if (!inWindow(d.occurredAt)) continue
      const resolves = d.pairedEventId !== null && windowMealIds.has(survivorOfMember.get(d.pairedEventId) ?? d.pairedEventId)
      const saysVehicle = d.howGiven != null && VEHICLE_HOW_GIVEN.has(d.howGiven.trim().toLowerCase())
      if (!resolves && (saysVehicle || d.pairedEventId !== null)) unresolvedVehicleDoses++
    }
    if (paired.size === 0) return unresolvedVehicleDoses > 0 ? { labels: [], feedings: 0, countedInTally: 0, unresolvedDoses: unresolvedVehicleDoses } : null
    const inTally = new Set(confounderFeedings.map((e) => e.id))
    const counts = new Map<string, number>()
    const spans = new Map<string, { firstAt: string; lastAt: string }>()
    let feedings = 0
    let countedInTally = 0
    for (const e of windowMeals) {
      if (!paired.has(e.id)) continue
      feedings++
      if (inTally.has(e.id)) countedInTally++
      const label = mealFoodLabel(e.meal!)
      if (label) {
        counts.set(label, (counts.get(label) ?? 0) + 1)
        const sp = spans.get(label)
        if (!sp) spans.set(label, { firstAt: e.occurredAt, lastAt: e.occurredAt })
        else {
          // Instants, never ISO strings (C-40): offsets and precision differ across rows.
          const ms = Date.parse(e.occurredAt)
          if (ms < Date.parse(sp.firstAt)) sp.firstAt = e.occurredAt
          if (ms > Date.parse(sp.lastAt)) sp.lastAt = e.occurredAt
        }
      }
    }
    if (feedings === 0) return unresolvedVehicleDoses > 0 ? { labels: [], feedings: 0, countedInTally: 0, unresolvedDoses: unresolvedVehicleDoses } : null
    const labels = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([label]) => label)
    const byFood = labels.map((label) => ({ label, feedings: counts.get(label)!, ...spans.get(label)! }))
    return { labels, feedings, countedInTally, unresolvedDoses: unresolvedVehicleDoses, byFood }
  })()

  // CUL-2581 — the hydrolysed trial and the foods carrying its protein intact (see the field).
  //
  // THE WORD MUST QUALIFY THE TRIAL'S OWN PROTEIN (adversarial pass 1): "hydrolysed yeast" in an
  // intact-chicken diet's panel, or a hydrolysed-SOY diet the owner keyed as chicken, printed
  // "Chicken (hydrolysed)" to a vet. Only a protein key that hydrolyses the target's source, or text
  // naming that source beside the word ("hydrolysed chicken liver", "chicken hydrolysate"), counts.
  // And only the TRIAL'S OWN SPAN is scanned: a treat given before Day 1 was never "beside" the diet.
  const hydrolysedTrial: DietSummary['hydrolysedTrial'] = (() => {
    if (!reportTrialInput || !trial) return null
    const base = proteinSourceBase(trialProteinTarget)
    if (!base) return null
    const src = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
    const qualifies = new RegExp(`\\bhydroly[sz]\\w*\\s+(?:[a-z-]+\\s+)?${src}\\b|\\b${src}(?:\\s+[a-z-]+)?\\s+hydroly[sz]\\w*`, 'i')
    const hydrolysesBase = (key: string): boolean => HYDROLYSED_WORD.test(key) && proteinSourceBase(key) === base
    // A GENERIC "hydrolysed protein" (Royal Canin "Hydrolyzed Protein HP") names no source, so it
    // counts for the target only where the same text names no OTHER hydrolysed source: a soy panel
    // under an owner-keyed chicken primary is not a hydrolysed chicken diet (adversarial case H).
    // Words after "hydrolysed" that name a product, not a source ("Hydrolyzed HP", "Hydrolysed Diet").
    const NOT_A_SOURCE = new Set(['protein', 'proteins', 'hp', 'diet', 'formula', 'food', 'recipe', 'treat', 'treats', 'loaf', 'kibble', 'isolate', 'partially', 'partly', 'extensively', 'and', 'with', 'of'])
    // The source can sit AFTER the word ("hydrolysed soy") or BEFORE a suffix form ("yeast
    // hydrolysate", "soy protein isolate hydrolysate"): both are read (adversarial pass 2).
    const namedSources = (x: string): string[] =>
      [
        ...[...x.matchAll(/\bhydroly[sz]\w*(?:\s+([a-z][a-z-]*))?/gi)].map((m) => [m[1] ?? '']),
        ...[...x.matchAll(/((?:[a-z][a-z-]*\s+){1,3})hydroly[sz]ates?\b/gi)].map((m) => m[1].trim().split(/\s+/)),
      ]
        .flat()
        .map((w) => w.toLowerCase())
        .filter((w) => w !== '' && !NOT_A_SOURCE.has(w))
        .map((w) => proteinSourceBase(w))
        .filter((b): b is string => b !== null)
    const saysHydrolysedTarget = (...xs: Array<string | null | undefined>): boolean => {
      const texts = xs.filter((x): x is string => typeof x === 'string')
      if (texts.some((x) => qualifies.test(x))) return true
      const generic = texts.some((x) => HYDROLYSED_WORD.test(x))
      return generic && !texts.some((x) => namedSources(x).some((b) => b !== base))
    }
    const trialProteins = readProteinSet(reportTrialInput.proteins ?? null, reportTrialInput.primaryProtein ?? null)
    if (!trialProteins.some(hydrolysesBase) && !saysHydrolysedTarget(reportTrialInput.foodLabel, reportTrialInput.ingredientsNotes)) return null
    const startNum = dayNumber(reportTrialInput.startedAt.slice(0, 10))
    // An end INSTANT is read on the owner's local day, never its UTC date (adversarial pass 2).
    const endKey = reportTrialInput.endedAt ?? reportTrialInput.completedAt ?? null
    const endNum = endKey ? dayNumber(endKey.length > 10 ? localDayKey(endKey, tz) ?? endKey.slice(0, 10) : endKey) : null
    const inTrial = (iso: string): boolean => {
      const d = eventDayNumber(iso, tz)
      return d !== null && (startNum === null || d >= startNum) && (endNum === null || d <= endNum)
    }
    // A food carries the source INTACT when one of its keys names it and nothing (key, label or
    // panel) says that source is hydrolysed. Per protein, not per label: a "Hydrolysed Salmon"
    // treat whose panel lists chicken still carries intact chicken.
    // Adversarial pass 2 (QUIET): any intact key lists the food, whatever else it carries; a key list
    // of "chicken" plus "hydrolyzed chicken" is intact chicken until the record says otherwise. Only
    // the PRODUCT'S OWN NAME saying the source is hydrolysed ("Hydrolyzed Chicken Treats") overrides
    // its keys; a panel ingredient ("hydrolyzed chicken liver" as a palatant) never hides one.
    //
    // Cold read at the bundle's head (false claim): Cooper's own second trial food ("Hydrolyzed
    // Protein HP Loaf") and his approved "Hydrolyzed Treats" were listed as intact soy. A trial-diet
    // food is never its own exposure, and a product name saying hydrolysed with no OTHER source
    // named counts for the target (the same rule as the trial's own name). A PERMITTED extra with an
    // intact key and no such name is still listed: that is the breach §5.5 D-A exists for.
    const carriesIntact = (proteins: readonly string[], label: string | null | undefined): boolean =>
      proteins.some((p) => !HYDROLYSED_WORD.test(p) && proteinSourceBase(p) === base) &&
      !saysHydrolysedTarget(label)
    const found = new Map<string, { foodLabel: string; kind: 'free_fed' | 'meal' | 'treat'; feedings: number }>()
    const bowlFoodIds = new Set<string>()
    const trialDietIds = new Set<string>(
      (reportTrialInput.allowedFoods ?? []).filter((f) => f.role === 'primary_diet' && f.foodItemId).map((f) => f.foodItemId as string),
    )
    if (trialFoodId) trialDietIds.add(trialFoodId)
    for (const a of input.feedingArrangements) {
      if (a.method !== 'free_choice') continue
      const fromNum = a.activeFrom ? dayNumber(a.activeFrom) : -Infinity
      const untilNum = a.activeUntil ? dayNumber(a.activeUntil) : Infinity
      // Overlaps the trial's span (not merely the report window).
      const lo = startNum ?? -Infinity
      const hi = endNum ?? Infinity
      if (!((fromNum ?? -Infinity) <= hi && lo <= (untilNum ?? Infinity))) continue
      if (!((fromNum ?? -Infinity) <= endDayNum && startDayNum <= (untilNum ?? Infinity))) continue
      if (a.foodItemId && trialDietIds.has(a.foodItemId)) continue
      const label = a.foodLabel?.trim() || 'A free-fed bowl'
      if (!carriesIntact(readProteinSet(a.proteins ?? null, a.primaryProtein ?? null), label)) continue
      if (a.foodItemId) bowlFoodIds.add(a.foodItemId)
      if (!found.has(`bowl:${label}`)) found.set(`bowl:${label}`, { foodLabel: label, kind: 'free_fed', feedings: 0 })
    }
    for (const e of windowMeals) {
      if (!inTrial(e.occurredAt)) continue
      const m = e.meal!
      const parts: Array<ReportFoodProteinInput & { foodItemId: string | null; brand: string | null; productName: string | null; format?: FoodFormat | null; foodType: 'meal' | 'treat' | 'other' | null; primaryProtein: string | null }> =
        m.bowl ? m.bowl.components : [m]
      for (const c of parts) {
        if (isReportTrialFood(c) || (c.foodItemId && trialDietIds.has(c.foodItemId))) continue
        // The bowl's own food is named once, as the bowl.
        if (c.foodItemId && bowlFoodIds.has(c.foodItemId)) continue
        const label = mealFoodLabel(c)?.trim()
        if (!label) continue
        if (!carriesIntact(readProteinSet(c.proteins ?? null, c.primaryProtein ?? null), label)) continue
        const kind = c.foodType === 'treat' || c.format === 'treat' ? 'treat' : 'meal'
        const prev = found.get(`fed:${label}`)
        if (prev) prev.feedings++
        else found.set(`fed:${label}`, { foodLabel: label, kind, feedings: 1 })
      }
    }
    const intactFoods = [...found.values()].sort(
      (x, y) => (x.kind === 'free_fed' ? -1 : 0) - (y.kind === 'free_fed' ? -1 : 0) || y.feedings - x.feedings || x.foodLabel.localeCompare(y.foodLabel),
    )
    return { protein: base, intactFoods }
  })()

  const diet: DietSummary = {
    hydrolysedTrial,
    trialTargetProtein: trialProteinTarget,
    trialProteinProvenance,
    trialProteinMismatch,
    trial,
    freeFed,
    intakeNotDirectlyObserved: freeFed.length > 0,
    mealCompletion,
    mealItems,
    treats: { count: treatFeedings.length, distinctItems: treatItemIds.size },
    humanFood: { count: humanFoodFeedings.length, days: humanFoodDays.size, items: humanFoodItems },
    previousDiet,
    medicationVehicles,
    proteinSources: (() => {
      const byFood = new Map<string, ProteinSource>()
      for (const e of windowMeals) {
        const key = e.meal!.foodItemId ?? `${e.meal!.brand ?? ''}|${e.meal!.productName ?? ''}`
        byFood.set(key, proteinSourceOf(e.meal!.extractionConfidence))
      }
      // The window's free-fed bowls: they reach the tally without a meal event.
      for (const f of freeFed) byFood.set(`bowl:${f.foodLabel ?? ''}`, f.proteinSet.source ?? 'owner')
      const all = [...byFood.values()]
      return { photo: all.filter((x) => x === 'photo').length, owner: all.filter((x) => x === 'owner').length }
    })(),
  }

  // Tally by the CANONICAL key (B-052): "chicken", "Chicken" and "Chicken By-Product Meal"
  // are one antigen for the vet weighing exposures. Feedings with no usable protein are
  // counted separately and disclosed in the render — never a "null ×N" tally line, never
  // silently dropped.
  //
  // SET-MEMBERSHIP SINCE B-351 SLICE 5 (§9). A feeding counts once for EVERY protein its
  // food contains, so a duck-and-chicken treat lands in BOTH bands. This is the whole
  // clinical point — the hidden secondary is the textbook reason an elimination trial
  // silently fails, and tallying only the primary is what kept it invisible. Two
  // consequences, both handled rather than hidden:
  //   (a) sum-over-proteins is an EXPOSURE count and may EXCEED the feeding count, so the
  //       feeding count is carried separately and §5.6 reconciles feedings-to-feedings
  //       (Appendix C's rows still sum to `totalFeedings`);
  //   (b) a food whose panel was never read contributes only its primary, so every count
  //       here is a FLOOR — `incompleteFeedings` is what lets the render say so (D10).
  // A feeding is "unknown" iff its whole derived set is empty — unchanged semantics.
  const proteinExposureTally: Record<string, number> = {}
  let proteinUnknownCount = 0
  let incompleteFeedings = 0
  let humanFoodFeedingsInTally = 0
  let incompleteHumanFoodFeedings = 0
  let packagedReadable = 0
  let packagedUnread = 0
  let packagedNoProtein = 0
  let missingFoodFeedings = 0
  for (const c of confounders) {
    const isHome = c.format === 'human_food'
    if (isHome) humanFoodFeedingsInTally++
    const gaps = proteinGapsOf(c)
    // CUL-3108 (QUIET): counted ahead of the no-protein `continue`, so a bowl whose named foods
    // carry nothing still has its missing food disclosed. A feeding can sit in this count AND
    // the unread one: they are two different unknowns, each stated by its own sentence.
    if (gaps.includes('missing_food')) missingFoodFeedings++
    if (c.proteinSet.proteins.length === 0) {
      // NOT counted as an unread panel: a feeding with no captured protein at all
      // (often no food row at all — a bare human-food log) is already disclosed as
      // "no recorded protein". Counting it here too made the floor line say N
      // feedings "involved a food whose ingredient panel was never captured" when
      // there was no food. Over-disclosure in the safe direction, but the sentence
      // did not mean what it said.
      proteinUnknownCount++
      continue
    }
    // Past the `continue` above, this feeding HAD a protein set to judge — which is exactly
    // the population the ratio is about, so both of its numbers are accumulated here.
    if (!isHome) packagedReadable++
    if (!c.proteinSet.complete) incompleteFeedings++
    // The unread counts are about a food's LIST: a bowl incomplete only because a food is
    // missing has read lists, and "panel never captured" would be false of it (CUL-3108).
    if (gaps.includes('unread') || gaps.includes('no_protein')) {
      if (isHome) incompleteHumanFoodFeedings++
      else {
        packagedUnread++
        if (gaps.includes('no_protein')) packagedNoProtein++
      }
    }
    for (const key of c.proteinSet.proteins) {
      proteinExposureTally[key] = (proteinExposureTally[key] ?? 0) + 1
    }
  }

  // Off-diet protein exposure over time (#9) — bin the SAME confounder set by the SAME weekly
  // buckets as the symptom chart, by canonical protein. Every confounder bins (a null local-day
  // key falls back to the UTC slice, which is always parseable), so sum-over-bins === the tally
  // above, and sum-over-`feedingsByWeek` === the Appendix C total (§5.6 reconciliation, now
  // stated in feedings because a stack segment counts exposures). Largest protein first →
  // stack baseline.
  const timelineProteins = Object.keys(proteinExposureTally).sort(
    (a, b) => proteinExposureTally[b] - proteinExposureTally[a] || a.localeCompare(b),
  )
  const proteinIdx = new Map(timelineProteins.map((p, i) => [p, i]))
  const timelineBins: number[][] = Array.from({ length: numBuckets }, () => new Array(timelineProteins.length).fill(0))
  const unknownByWeek: number[] = new Array(numBuckets).fill(0)
  const feedingsByWeek: number[] = new Array(numBuckets).fill(0)
  for (const c of confounders) {
    const dn = dayNumber(c.dayKey ?? c.occurredAt.slice(0, 10))
    if (dn === null) continue
    const w = bucketIndexOfDay(dn)
    feedingsByWeek[w]++
    if (c.proteinSet.proteins.length === 0) {
      unknownByWeek[w]++
      continue
    }
    for (const key of c.proteinSet.proteins) {
      const j = proteinIdx.get(key)
      if (j !== undefined) timelineBins[w][j]++
    }
  }
  // THE CHART'S SCOPE IS ITS NUMERATOR'S SCOPE (CUL-1779, adversarial). On a trial-classified report
  // the off-diet set is the trial's exposures, which exist only over the trial's EVIDENCE range — so
  // a week before the trial began, or after it ended, has no off-diet feedings BY CONSTRUCTION, and
  // counting its meals as diet observation printed a measured "0 off-diet" over weeks of logged
  // jerky. Page one and Appendix C already state this range (B-600); this chart was the surface
  // that kept counting the whole window. So every per-week fact below is clipped to the scope.
  const offDietScopeStart = trialClassified
    ? Math.max(startDayNum, dayNumber(trialBlock!.evidenceStartDate) ?? startDayNum)
    : startDayNum
  const offDietScopeEnd = trialClassified
    ? Math.min(endDayNum, dayNumber(trialBlock!.evidenceEndDate) ?? endDayNum)
    : endDayNum
  const inOffDietScope = (dn: number): boolean => dn >= offDietScopeStart && dn <= offDietScopeEnd
  // Distinct meal-days per bucket — the off-diet chart's "was the diet observed?" test (B-497). A
  // logged symptom is NOT diet observation, so this counts meal-type events only, never `loggedDayNums`.
  // And a treat is not the diet either (CUL-1779): the day set is the trial coverage tile's own
  // (`lib/dietTrial.ts` counts `foodType !== 'treat'`), because the chart's per-week floor mirrors
  // that tile's floor — a permitted chew on an otherwise unlogged day must not buy a measured `0`.
  const mealDayNums = new Set<number>()
  for (const e of windowMeals) {
    if (e.meal!.foodType === 'treat') continue
    const dn = eventDayNumber(e.occurredAt, tz)
    if (dn !== null && inOffDietScope(dn)) mealDayNums.add(dn)
  }
  const mealDaysByBucket = new Array(numBuckets).fill(0)
  for (const dn of mealDayNums) mealDaysByBucket[bucketIndexOfDay(dn)]++
  // The days of each bucket inside the scope — the denominator printed under every column (the
  // cold read's "n/7 d"). A trailing part-week holds fewer than 7; a week wholly outside the
  // trial holds 0, and the render draws it as outside the chart's scope rather than as a week.
  const scopeDaysByBucket = new Array(numBuckets).fill(0)
  for (let dn = offDietScopeStart; dn <= offDietScopeEnd; dn++) scopeDaysByBucket[bucketIndexOfDay(dn)]++

  const proteinTimeline: ProteinTimeline = {
    weekStartDates: bucketStartDates,
    proteins: timelineProteins,
    bins: timelineBins,
    unknownByWeek,
    mealDaysByBucket,
    scopeDaysByBucket,
    scopeStartDate: dayKeyFromNumber(offDietScopeStart),
    scopeEndDate: dayKeyFromNumber(offDietScopeEnd),
    trialScoped: trialClassified,
    // §5.2 is two-sided and the trial module says when the record may not be read as clean
    // (a refused diet, an off-list bowl, sub-floor coverage …). The chart drawing a measured
    // `0` is that clean statement made per week, so it obeys the same withhold (CUL-1779).
    zeroWithheld: trialBlock !== null && !trialBlock.mayStateRecordClean,
    feedingsByWeek,
    totalByProtein: proteinExposureTally,
    hasUnknown: proteinUnknownCount > 0,
    totalFeedings: confounders.length,
    incompleteFeedings,
    humanFoodFeedings: humanFoodFeedingsInTally,
    incompleteHumanFoodFeedings,
    packagedReadable,
    packagedUnread,
    packagedNoProtein,
    missingFoodFeedings,
  }

  // ── Intake appendix (B-213) — recent rated meals, ONLY when an intake flag fired ─────
  // The page-1 intake numbers (baseline, decline, last full meal) must trace to real meal
  // rows. Built from the deduped, windowed rated meals — the SAME set the detector saw — so
  // "declined N of last M" and the last-full-meal date line up with appendix rows. Empty on
  // calm reports (no meal dump when there's no intake concern). Most-recent-first + capped.
  const hasIntakeFlag = safetyFlags.some((f) => f.kind === 'intake_decline')
  const ratedMealsInWindow = windowMeals
    .filter((e) => e.meal!.foodType === 'meal' && e.meal!.intakeRating != null)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
  // B-532/B-500 — the second population: every meal the owner did NOT record as FULLY EATEN.
  //
  // The threshold is `!== 'all'`, matching page 1's "N of M rated meals FULLY EATEN"
  // (`finishedMeals` counts `=== 'all'`) and this list's own copy — its lead reads "every
  // rated meal … the owner did not record as fully eaten" and its caption "meals rated below
  // 'ate it all'". B-532 filtered on `feedingWasFinished` (`most`/`all`) instead, so an "ate
  // most" meal was NOT fully eaten on page 1 yet counted as finished here — the one meal page 1
  // singles out as the "1" in "86 of 87" then had no dated row anywhere, and the list's own
  // caption promised it (B-500, `vet-report-cold-read`). `most` is a possible-signal rating for
  // this purpose (page 1 flags it) but not an alarm: `intakeLogRow` still bolds only the
  // below-`most` ratings, so an "ate most" row is present and dated but plain, not a false
  // alert. The grouped table above still carries the full breakdown either way.
  const unfinishedRated = ratedMealsInWindow.filter((e) => e.meal!.intakeRating !== 'all')
  const intakeLogScope: 'intake_flag' | 'unfinished' | null = hasIntakeFlag
    ? 'intake_flag'
    : unfinishedRated.length > 0
      ? 'unfinished'
      : null
  let intakeLog: IntakeLogEntry[] = []
  let intakeLogHiddenOlder = 0
  let intakeLogFreeFedExcluded = 0
  let intakeLogFreeFedAfterAnchor = 0
  let intakeFlagTrialMeals: IntakeFlagTrialMeals | null = null
  // CUL-1086 — the detector's own exclusion, over the SAME arrangements detection received, so
  // the list can never call a row a bowl that the flag counted (adversarial round 2).
  const intakeFreeFedSpans = parseFreeFedIntakeSpans(
    (detInput.feedingArrangements ?? []).map((a) => ({
      foodItemId: a.foodItemId ?? null,
      createdAt: a.createdAt ?? null,
      activeFrom: a.activeFrom,
      activeUntil: a.activeUntil,
      endedAt: a.endedAt ?? null,
    })),
  )
  if (intakeLogScope !== null) {
    // CUL-1086 — a free-fed food's ratings never reach detectIntakeDecline (§11 #6), so in the
    // flag population they are LISTED BUT MARKED, never hidden (cold read: a vet must be able to
    // see a bowl "ate it all" dated after the anchor and weigh it) and never the anchor. The
    // `unfinished` population is the ratings themselves, not a detector's input, and is unchanged.
    const isIntakeFreeFed = (e: ReportEventInput): boolean =>
      isFreeFedIntakeMeal(e.meal!.foodItemId ?? null, Date.parse(e.occurredAt), intakeFreeFedSpans)
    const ratedForLog = intakeLogScope === 'intake_flag' ? ratedMealsInWindow : unfinishedRated
    // The rows the flag counted, and (flag scope only) the bowl's rows beside them. The cap and
    // the anchor pin run over the COUNTED rows alone, so a bowl rated four times a day can never
    // push the meals behind the flag out of the list (adversarial pass: 32 bowl rows shown, 8
    // counted). Bowl rows are shown back to the oldest counted row shown, or the anchor if older,
    // so every bowl rating dated after the last full meal is on the page; their own cap is the
    // same number, and the window's count is disclosed beside the shown one.
    const bowlRows = intakeLogScope === 'intake_flag' ? ratedForLog.filter(isIntakeFreeFed) : []
    const counted = intakeLogScope === 'intake_flag' ? ratedForLog.filter((e) => !isIntakeFreeFed(e)) : ratedForLog
    if (intakeLogScope === 'intake_flag') intakeLogFreeFedExcluded = bowlRows.length
    // The page-1 anchor = the most recent fully-eaten COUNTED meal (most-recent-first, so the
    // first `all` is exactly the meal detection.ts anchored `lastFullMealIso` on — one rule, no
    // divergence). May be null (no full meal in the window → flag says so honestly). Only the
    // flag population carries it: the unfinished population has no `all` row by construction,
    // and pinning one into it would put a fully-eaten meal in a list captioned as the meals that
    // were not.
    const anchorMeal =
      intakeLogScope === 'intake_flag' ? counted.find((e) => e.meal!.intakeRating === 'all') ?? null : null
    const head = counted.slice(0, INTAKE_LOG_CAP)
    // TRACEABILITY (adversarial finding): the "how long off food" number must point at a VISIBLE
    // row. If the anchor predates the most-recent cap (a chronically-inappetent pet with >cap
    // non-full meals since its last full meal), PIN it back in as a trailing row so it is shown
    // and taggable — never left cited-but-invisible. Everything between is disclosed as omitted.
    const anchorInHead = anchorMeal !== null && head.includes(anchorMeal)
    const oldestShown = head.length > 0 ? Date.parse(head[head.length - 1].occurredAt) : Infinity
    // CUL-2568 (adversarial pass 2, QUIET): the not-fully-eaten run counts a bowl's refusals, so with
    // no anchor the bowl rows reach back past the oldest watched row shown; floored there, a cat with
    // three watched refusals after eight bowl ones read "the last 3 refused, Oct 14 to 15" over a
    // six-day refusal. The bowl rows keep their own cap.
    const floorMs = anchorMeal !== null ? Math.min(oldestShown, Date.parse(anchorMeal.occurredAt)) : -Infinity
    const bowlShown = bowlRows.filter((e) => Date.parse(e.occurredAt) >= floorMs).slice(0, INTAKE_LOG_CAP)
    const inList = new Set([...head, ...bowlShown].map((e) => e.id))
    const merged = ratedForLog.filter((e) => inList.has(e.id)) // keeps the list's most-recent-first order
    const shownRows = anchorMeal !== null && !anchorInHead ? [...merged, anchorMeal] : merged
    const shownIds = new Set(shownRows.map((e) => e.id))
    intakeLogHiddenOlder = counted.filter((e) => !shownIds.has(e.id)).length
    if (anchorMeal !== null) {
      const anchorMs = Date.parse(anchorMeal.occurredAt) // parsed, never compared as text (C-40)
      intakeLogFreeFedAfterAnchor = bowlRows.filter((e) => Date.parse(e.occurredAt) > anchorMs).length
    }
    // CUL-2479 (adversarial pass 2, QUIET): the trial block's count of the flag's meals is taken
    // here, over EVERY counted meal after the anchor, never off the capped list: forty post-trial
    // rows filled the list and the trial diet's decline before them vanished from the trial block.
    if (intakeLogScope === 'intake_flag' && trialBlock && Array.isArray(trialBlock.trialDietFeedingEventIds)) {
      const onDiet = new Set(trialBlock.trialDietFeedingEventIds)
      const trialStart = trialBlock.startedAt.slice(0, 10)
      const trialEnd = trialBlock.endedAt ? trialBlock.endedAt.slice(0, 10) : scope.endDate
      const anchorMs = anchorMeal !== null ? Date.parse(anchorMeal.occurredAt) : -Infinity
      const since = counted.filter((e) => e !== anchorMeal && Date.parse(e.occurredAt) > anchorMs)
      const dayOf = (e: ReportEventInput): string => localDayKey(e.occurredAt, tz) ?? e.occurredAt.slice(0, 10)
      const inTrial = since.filter((e) => dayOf(e) >= trialStart && dayOf(e) <= trialEnd)
      const trialDiet = inTrial.filter((e) => onDiet.has(e.id))
      intakeFlagTrialMeals = {
        trialDietUnfinished: trialDiet
          .filter((e) => e.meal!.intakeRating !== 'all')
          .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))
          .map((e) => ({ occurredAt: e.occurredAt, intakeRating: e.meal!.intakeRating as IntakeRating })),
        otherInTrial: inTrial.length - trialDiet.length,
        afterTrialUnfinished: since.filter((e) => dayOf(e) > trialEnd && e.meal!.intakeRating !== 'all').length,
      }
    }
    intakeLog = shownRows.map((e) => ({
      eventId: e.id,
      occurredAt: e.occurredAt,
      foodLabel: mealFoodLabel(e.meal!),
      intakeRating: e.meal!.intakeRating as IntakeRating,
      isLastFullMeal: anchorMeal !== null && e.id === anchorMeal.id,
      notCountedFreeFed: intakeLogScope === 'intake_flag' && isIntakeFreeFed(e),
      freeFed: isIntakeFreeFed(e),
      pinned: !anchorInHead && anchorMeal !== null && e.id === anchorMeal.id,
    }))
  }

  // CUL-2529 instance 7: the flag's population, from the same classification the trial block keyed.
  const trialDietIds = trialBlock && Array.isArray(trialBlock.trialDietFeedingEventIds)
    ? new Set(trialBlock.trialDietFeedingEventIds)
    : null
  const trialDietRatings: TrialDietRating[] | undefined = trialDietIds
    ? windowMeals
        .filter((e) => trialDietIds.has(e.id) && e.meal!.intakeRating != null)
        .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map((e) => ({
          eventId: e.id,
          occurredAt: e.occurredAt,
          foodLabel: mealFoodLabel(e.meal!),
          intakeRating: e.meal!.intakeRating as IntakeRating,
          isTreat: e.meal!.foodType === 'treat' || e.meal!.format === 'treat',
        }))
    : undefined

  const provenance: Provenance = {
    ownerReported: true,
    totalSymptomIncidents,
    estimatedOrWindowCount,
    deletedExcluded: true,
    symptomLog,
    uncategorisedObservations,
    intakeLog,
    intakeLogHiddenOlder,
    intakeLogFreeFedExcluded,
    intakeLogFreeFedAfterAnchor,
    intakeLogScope,
    intakeFlagTrialMeals,
    ...(trialDietRatings ? { trialDietRatings } : {}),
    confounders,
    ...(unknownExposureBowls.length > 0 ? { unknownExposureBowls } : {}),
    proteinExposureTally,
    proteinUnknownCount,
    conditions: input.conditions.map((c) => ({
      name: c.conditionName,
      status: c.status,
      diagnosedAt: c.diagnosedAt,
    })),
  }

  // ── Incident photos (Appendix E, PR 7) ───────────────────────────────────────
  // Every photographed IN-WINDOW health incident. Scoped to observation events only
  // (DEDUP_OBSERVATION_TYPES = symptoms + normal stool) — a meal/med/weight/"other" photo is not
  // a clinical incident and never surfaces as one. One entry per attachment, most-recent-first
  // (§3 Appendix E). The present-only safety class is derived from the SAME per-incident phenotype
  // the symptom log + safety band use (single source), so a blood/foreign photo that leads the
  // safety band is exactly the one flagged here. `dataUri` is populated by the index.ts I/O shell.
  const incidentPhotos: IncidentPhoto[] = []
  // An incident with a persisted AI read but NO retained photo — the owner removed the photo
  // after it was analysed (app/event/[id].tsx deletes the event_attachments row + storage
  // object but keeps the event_ai_analysis). Its read still prints in Appendix A + counts in
  // the vomit phenotype, so the photos appendix MUST disclose it or the "every photographed
  // incident" claim silently contradicts them — the exact "photos silently missing → erodes
  // trust" failure the §4 all-photos rule exists to prevent (vet-report-cold-read, PR 7).
  // The disclosure's data is `incidentPhotosRemoved`, built above; this loop only skips.
  for (const e of windowEvents) {
    if (!DEDUP_OBSERVATION_TYPES.has(e.type)) continue
    // Union attachments across every member of a de-duplicated bout (§5.11) — a photo logged on a
    // dropped twin still belongs to the surviving incident. Deterministic per-incident order.
    const atts: ReportAttachmentInput[] = []
    for (const mid of e.memberEventIds) {
      const a = attachmentsByEvent.get(mid)
      if (a) atts.push(...a)
    }
    // No retained photo: there is no card to build. The DISCLOSURE for these incidents is
    // `incidentPhotosRemoved`, computed once above so it cannot drift from this loop.
    if (atts.length === 0) continue
    atts.sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        (a.storagePath < b.storagePath ? -1 : a.storagePath > b.storagePath ? 1 : 0),
    )
    const phenotype = buildIncidentPhenotype(e.type, e.memberEventIds, analysisByEvent)
    // Present blood (vomit OR stool) sets the 'blood' safety class so the photo LEADS the band +
    // Appendix E (§2 present-only). Stool carries blood on `stoolBlood`, vomit on `bloodPresent`;
    // mucus is monitor-tier (D5) and never a safety-band lead.
    const phBlood = phenotype?.kind === 'stool' ? phenotype.stoolBlood != null : phenotype?.bloodPresent != null
    const safety: IncidentPhotoSafety | null = phBlood
      ? 'blood'
      : phenotype?.foreignPresent
        ? 'foreign'
        : null
    for (const at of atts) {
      incidentPhotos.push({
        attachmentId: at.id,
        eventId: e.id,
        storagePath: at.storagePath,
        type: e.type,
        occurredAt: e.occurredAt,
        occurredAtConfidence: e.occurredAtConfidence,
        occurredAtEarliest: e.occurredAtEarliest,
        occurredAtLatest: e.occurredAtLatest,
        notes: e.notes,
        safety,
        phenotype,
        dataUri: null,
      })
    }
  }
  // Most-recent-first (§3 Appendix E); stable, deterministic tiebreaks so the same data always
  // renders in the same order (and the index.ts embed cap, if ever hit, drops the same tail).
  incidentPhotos.sort((a, b) => {
    if (a.occurredAt !== b.occurredAt) return b.occurredAt.localeCompare(a.occurredAt)
    if (a.eventId !== b.eventId) return a.eventId < b.eventId ? -1 : 1
    return a.storagePath < b.storagePath ? -1 : a.storagePath > b.storagePath ? 1 : 0
  })

  // ── Cherry-pick guard (§6) — custom window only ──────────────────────────────
  let outOfWindowSymptomCount = 0
  let outOfWindowMostRecent: string | null = null
  let outOfWindowMostRecentType: ReportSymptomType | null = null
  let outOfWindowBefore = 0
  let outOfWindowAfter = 0
  if (scope.isCustomOverride) {
    for (const e of dedupedAll) {
      if (!REPORT_SYMPTOM_SET.has(e.type)) continue
      // An undateable event is not evidence of an out-of-window incident — skip it.
      const dn = eventDayNumber(e.occurredAt, tz)
      if (dn === null) continue
      if (inWindow(e.occurredAt)) continue
      outOfWindowSymptomCount++
      // WHICH SIDE, not just how many. See the field's note: on a both-ends crop the
      // scalar cannot distinguish "five events before the window I picked" from "five
      // after it", and the second is the one that matters on a completed trial.
      if (dn < scope.startDayNum) outOfWindowBefore++
      else outOfWindowAfter++
      if (outOfWindowMostRecent === null || e.occurredAt > outOfWindowMostRecent) {
        outOfWindowMostRecent = e.occurredAt
        // B-613 — the type travels WITH the instant, assigned in the same branch, so the
        // pair can never describe two different events. Held apart in two independent
        // `if`s they drift the moment either condition gains a clause, and the failure is
        // silent: a date from one incident under a noun from another, on the line a vet
        // reads to decide whether the crop matters.
        outOfWindowMostRecentType = e.type as ReportSymptomType
      }
    }
  }

  // ── B-613 — the trial-crop half: what the window hides OF THE TRIAL ──────────
  //
  // Deliberately a SECOND loop rather than a branch inside the one above, because the two
  // answer different questions over different spans and must not share a bound. The guard
  // above asks "what did this hand-picked window leave out of the RECORD?" and ranges over
  // all fetched history. This asks "what did this window leave out of the TRIAL this block
  // describes?" and is bounded by the trial's own elapsed span — outside the trial is
  // outside this block's subject, and counting it here would put a symptom from three
  // months before the diet started into a sentence about the diet.
  //
  // Fires on ANY basis, which is the whole point: the case that produced it is a preset
  // `since_visit` window, where nothing was gated on and nothing was disclosed.
  let trialCropSymptoms: ScopeInfo['trialCropSymptoms'] = null
  if (
    trialBlock !== null &&
    trialBlock.trialDaysOutsideRange.before + trialBlock.trialDaysOutsideRange.after > 0
  ) {
    let count = 0
    let mostRecentIso: string | null = null
    let mostRecentType: ReportSymptomType | null = null
    const tally = new Map<ReportSymptomType, number>()
    const headTally = new Map<ReportSymptomType, { n: number; earliest: string }>()
    // The cropped days themselves, so the count above can be read as a rate. Collected in
    // the SAME pass and with the same two predicates, so the numerator and its denominator
    // can never describe different spans.
    const cropDayNums = new Set<number>()
    const mealDayNums = new Set<number>()
    for (
      let dn = trialBlock.elapsedStartDayIndex;
      dn <= trialBlock.elapsedEndDayIndex;
      dn++
    ) {
      if (dn < scope.startDayNum || dn > scope.endDayNum) cropDayNums.add(dn)
    }
    for (const e of dedupedAll) {
      const dn = eventDayNumber(e.occurredAt, tz)
      if (dn === null) continue
      // Inside the trial…
      if (dn < trialBlock.elapsedStartDayIndex || dn > trialBlock.elapsedEndDayIndex) continue
      // …and outside this report. ONE window predicate, shared with the guard above and
      // with every other section — a second definition of "in this report" is how two
      // sentences on one page come to disagree about the same event (the B-532 class).
      if (inWindow(e.occurredAt)) continue
      if (e.type === 'meal') {
        // NON-TREAT ONLY, matching `computeTrialFacts`'s coverage predicate exactly
        // (`lib/dietTrial.ts`: "on live data 82% of feedings are treats, so a 'days with
        // food logged' count is clearable entirely by treat data"). Both reviewers broke
        // the treat-inclusive first cut on the same input: 42 cropped days holding one
        // dental chew each and not one meal of the prescribed diet rendered as fully
        // tracked, in the same words, twelve words from a coverage line built the other
        // way — one row, two scales, on the larger half of the trial. §5.3.
        //
        // ⚠️ `e.meal &&` IS LOAD-BEARING, NOT DEFENSIVE. A `type === 'meal'` row whose
        // joined child did not hydrate arrives with `meal: null` (`index.ts`:
        // `event_type === 'meal' && meal ? mapMealDetail(meal) : null`), and the
        // optional-chained form `e.meal?.foodType !== 'treat'` reads `undefined !==
        // 'treat'` — TRUE — so every such day scored as tracked and silenced the
        // un-logged sentence entirely. The window side already drops those rows
        // (`windowMeals` filters `&& e.meal`, and `buildTrialBlock` is handed
        // `meals.filter(e => e.meal)`), so the two predicates disagreed in OPPOSITE
        // directions: the window under-counts tracked days, which is safe, and this
        // under-counted UN-logged days, which reads as a better-tracked record than the
        // report holds. The one direction this sentence may not fail in.
        if (e.meal && e.meal.foodType !== 'treat') mealDayNums.add(dn)
        continue
      }
      if (!REPORT_SYMPTOM_SET.has(e.type)) continue
      const t = e.type as ReportSymptomType
      count++
      tally.set(t, (tally.get(t) ?? 0) + 1)
      if (dn < scope.startDayNum) {
        const hd = headTally.get(t)
        if (!hd) headTally.set(t, { n: 1, earliest: e.occurredAt })
        else {
          hd.n += 1
          if (e.occurredAt < hd.earliest) hd.earliest = e.occurredAt
        }
      }
      if (mostRecentIso === null || e.occurredAt > mostRecentIso) {
        mostRecentIso = e.occurredAt
        mostRecentType = t
      }
    }
    const byType = [...tally.entries()]
      .map(([type, n]) => ({
        type,
        count: n,
        beforeWindow: headTally.get(type)?.n ?? 0,
        earliestBeforeWindowIso: headTally.get(type)?.earliest ?? null,
      }))
      .sort((a, b) => b.count - a.count || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0))
    // IS THIS COUNT A TOTAL OR A FLOOR? Only the HEAD can be short: the pull carries no
    // upper bound (`.gte` only, index.ts), so everything from the floor to `now` is in
    // hand and a tail crop is always fully counted. The head is bounded by
    // `computeLookbackIso`, which a long trial can outrun.
    //
    // The comparison is day-granular and rounded TOWARD "floor" on the boundary day: the
    // pull floor is an instant while the trial's start is a local day, so a floor landing
    // anywhere inside that first day leaves part of it unfetched. Saying "at least" over a
    // day that happened to be complete costs a word; saying "N" over a day that was not
    // costs the disclosure.
    const pullFloorDayNum =
      typeof input.eventsSinceIso === 'string' ? eventDayNumber(input.eventsSinceIso, tz) : null
    const headCropped = trialBlock.trialDaysOutsideRange.before > 0
    const countIsFloor =
      headCropped && (pullFloorDayNum === null || pullFloorDayNum >= trialBlock.elapsedStartDayIndex)
    trialCropSymptoms = {
      count,
      mostRecentIso,
      mostRecentType,
      byType,
      cropDays: cropDayNums.size,
      // `mealDayNums` ALREADY holds only cropped days, and provably so rather than by
      // habit: `inWindow` is `dn >= startDayNum && dn <= endDayNum` over the very
      // `eventDayNumber` computed above (report.ts `inWindowDay`), so the loop's two
      // filters — inside the trial span, not in the window — are exactly the predicate
      // `cropDayNums` is built from. An intersection here would be dead code that reads
      // as a safety net, which is worse than none: it tells the next reader there is a
      // case it handles. The boundary behaviour it would have covered is pinned by test
      // instead, so a change to `inWindow`'s granularity fails loudly.
      mealLoggedDaysInCrop: mealDayNums.size,
      countIsFloor,
    }
  }

  // ── Signalment ────────────────────────────────────────────────────────────────
  const age = computeAge(input.pet.dateOfBirth, nowMs)
  const signalment: Signalment = {
    name: input.pet.name,
    species: input.pet.species,
    breed: input.pet.breed,
    sex: input.pet.sex,
    neuterStatus: input.pet.neuterStatus ?? 'not_recorded',
    ageYears: age.years,
    ageMonths: age.months,
    dateOfBirth: input.pet.dateOfBirth,
    dateOfBirthPrecision: input.pet.dateOfBirthPrecision ?? 'exact',
    ownerName: input.ownerName,
    // CUL-979 — zero counts dropped (a species with nobody in it is not a fact about the
    // household), the subject's own species first. The mapper already merged by species.
    household: input.household
      ? {
          others: input.household.others
            .filter((o) => o.count > 0)
            .sort(
              (a, b) =>
                householdRank(a.species, input.pet.species) - householdRank(b.species, input.pet.species),
            ),
          complete: input.household.complete,
        }
      : null,
    latestWeight: latestOverall
      ? {
          kg: latestOverall.weightKg,
          lbs: kgToLbsNum(latestOverall.weightKg),
          date: localDayKey(latestOverall.occurredAt, tz) ?? latestOverall.occurredAt.slice(0, 10),
        }
      : null,
  }

  const clinicalQuestion: ClinicalQuestion = {
    question: trial ? 'diet_trial_working' : 'symptom_monitoring',
    primarySymptom: primarySymptom?.type ?? null,
  }

  // ── R2-2 no-trial tile-set inputs (episodes-since-onset, days-since guard, trajectory caveat) ──
  // Derived from the PRIMARY symptom (symptoms[0], highest count) and the window's logged-day set.
  const ps = symptoms[0] ?? null
  // sinceOnset is scoped to the PRIMARY symptom because Tile 1 is labelled with it ("Vomiting since
  // onset").
  const psFirstOnsetDayNum = ps?.firstOnset ? eventDayNumber(ps.firstOnset, tz) : null
  const sinceOnsetDays = psFirstOnsetDayNum !== null ? endDayNum - psFirstOnsetDayNum + 1 : null
  // days-since-last-episode is the most recent episode of ANY symptom type, NOT just the primary —
  // Tile 3's label is the generic "most recent episode", so a more-recent SECONDARY symptom (e.g.
  // diarrhea today while vomiting was 30 d ago) must NOT be erased into a false symptom-free streak
  // that reads as recovery (adversarial finding). The safe error direction for a gap tile is a
  // SMALLER gap, never a larger one, so we take the MAX last-onset day across all symptoms.
  let lastEpisodeDayNum: number | null = null
  for (const s of symptoms) {
    const dn = s.lastOnset ? eventDayNumber(s.lastOnset, tz) : null
    if (dn !== null && (lastEpisodeDayNum === null || dn > lastEpisodeDayNum)) lastEpisodeDayNum = dn
  }
  const daysSinceLastEpisode = lastEpisodeDayNum !== null ? Math.max(0, endDayNum - lastEpisodeDayNum) : null
  let loggedDaysSinceLastEpisode: number | null = null
  if (lastEpisodeDayNum !== null) {
    let c = 0
    for (const dn of loggedDayNums) if (dn > lastEpisodeDayNum && dn <= endDayNum) c++
    loggedDaysSinceLastEpisode = c
  }
  // Window-half logged-day split — THE SAME partition `trendHalves` uses (B-532), so the
  // "unlogged early/later window" caveat can never qualify a different split from the delta
  // it is printed under (R2-6). On an odd window the middle day is in neither count, exactly
  // as it is in neither half of the delta.
  let firstHalfLoggedDays = 0
  let secondHalfLoggedDays = 0
  for (const dn of loggedDayNums) {
    if (inFirstHalf(dn)) firstHalfLoggedDays++
    else if (inLastHalf(dn)) secondHalfLoggedDays++
  }

  const lookRowEventIds = new Set((input.lookRows ?? []).map((l) => l.eventId))
  const atAGlance: AtAGlance = {
    primarySymptom,
    totalSymptomIncidents,
    windowDays,
    loggedDays,
    anySymptomDays: new Set(
      windowEvents
        .filter((e) => REPORT_SYMPTOM_SET.has(e.type))
        .map((e) => eventDayNumber(e.occurredAt, tz))
        .filter((dn): dn is number => dn !== null),
    ).size,
    // ONE coverage definition. `countTrialDaysLogged` counted a meal of ANY food
    // over a trial-scoped floor — honest about what it counted, but its headline
    // noun phrase was not (§5.1), and it disagreed with the client's card. Deleted
    // in favour of the shared metric.
    trialDaysLogged: trialBlock?.coverage?.daysLogged ?? null,
    weightState: weight.isEmpty ? 'empty' : weight.trend && weight.trend.readingCount >= 2 ? 'trend' : 'single',
    sinceOnsetDays,
    daysSinceLastEpisode,
    loggedDaysSinceLastEpisode,
    firstHalfLoggedDays,
    secondHalfLoggedDays,
    unloggedTailDays: lastLoggedDayNum === null ? windowDays : Math.max(0, endDayNum - lastLoggedDayNum),
    lastLoggedDate: lastLoggedDayNum === null ? null : dayKeyFromNumber(lastLoggedDayNum),
    recordEdge: recordEdgeOf(
      dedupedAll,
      // The stored look rows (their outcome is what a page must not flatten). A look EVENT with no look row (the child has not synced, pass 3) is still a look: it joins
      // as a day whose answer could not be read, never dropped.
      [
        ...(input.lookRows ?? []).map((l) => ({ localDay: l.localDay, occurredAt: l.occurredAt, outcome: l.outcome })),
        ...input.events
          .filter((e) => e.type === LOOK_EVENT_TYPE && !lookRowEventIds.has(e.id))
          .map((e) => ({ localDay: null, occurredAt: e.occurredAt, outcome: null })),
      ],
      input.doses,
      endDayNum,
      input.now,
      tz,
    ),
  }

  // ── Noticed — the owner's daily looks (CUL-875 / N-6, spec §8) ───────────────
  //
  // Assembled LAST and read by nobody above: a look enters no count, no denominator and
  // no flag on this report (§10.5). The three record-side sets below are the record
  // speaking for itself beside her claim, never a look feeding the record.
  //
  // ── TWO CLOCKS, AND THE LIMIT IS DISCLOSED RATHER THAN DENIED ───────────────
  //
  // A look's day is FROZEN AT WRITE in the device's zone (`looks.local_day`, T-19, and
  // this module must never re-derive it). These record-side day keys are bucketed HERE,
  // at render, in whatever zone the request carries — the caller's device zone, else the
  // stored profile zone, else UTC. The two coincide whenever the owner makes the report
  // from the zone she logs from, which is the ordinary case and is why the column exists
  // at all; they can differ by one day when she is travelling, or when the stored profile
  // zone is stale and the device zone is unresolvable.
  //
  // This comment used to assert the opposite as a fact — that the two are "the same
  // calendar day for a reader" — which the adversarial pass falsified by rendering the
  // same record from three zones and watching the vomit mark move one cell (C-34: a
  // comment asserting a wiring is a claim, and this one could not be checked because it
  // was not true). Closing it needs the look row to carry the zone it was written in,
  // which is a migration and its own issue; until then the legend says which entries are
  // placed by which clock, and no sentence here claims they agree.
  // Day → the EARLIEST vomit instant on it. The instant is what lets the calibration
  // sentence ask whether there was anything to notice yet: a look recorded at 09:00 on a
  // day whose vomit came at 22:15 is not a miss, and counting it as one invited "her
  // quiet days are worthless" over three of five days (the cold re-read).
  const vomitByDay = new Map<string, string>()
  for (const e of windowEvents) {
    if (e.type !== 'vomit') continue
    const key = localDayKey(e.occurredAt, tz)
    if (key === null) continue
    const prev = vomitByDay.get(key)
    if (prev === undefined || e.occurredAt < prev) vomitByDay.set(key, e.occurredAt)
  }
  // The intake half of §5 honesty rule 12. `foodType === 'meal'` is THE report's own
  // qualifying predicate (it is what `ratedMealsInWindow` and page 1's completion rate
  // already count over), so the sentence beside the absence claim reads the same
  // population as the Intake section it points at — C-3, the predicate the neighbouring
  // sentence uses.
  const ratedWindowMeals = windowMeals.filter((e) => e.meal!.foodType === 'meal' && e.meal!.intakeRating != null)
  // COUNTS, not just days: four of four meals refused across two days is complete
  // anorexia, and "those days carry a meal she recorded as refused" describes it as one
  // skipped supper.
  const mealLeftByDay = new Map<string, { left: number; rated: number }>()
  for (const e of ratedWindowMeals) {
    const key = localDayKey(e.occurredAt, tz)
    if (key === null) continue
    const entry = mealLeftByDay.get(key) ?? { left: 0, rated: 0 }
    entry.rated += 1
    if (leftMostOfIt(e.meal!.intakeRating as IntakeRating)) entry.left += 1
    mealLeftByDay.set(key, entry)
  }
  const noticed = buildNoticed({
    rows: input.lookRows ?? [],
    startDayNum,
    endDayNum,
    windowDays,
    pullComplete: input.lookRowsComplete ?? false,
    vomitByDay,
    mealLeftByDay,
    // "The intake record is empty for the window" (T-20's blind case) is a fact about
    // RATED meals, not about meal rows: a free-fed bowl and an unrated meal both leave
    // the record unable to say whether she ate, and `lib/analytics.ts`'s own words are
    // that a logging gap is not anorexia.
    hasRatedMeals: ratedWindowMeals.length > 0,
    species: input.pet.species,
    sex: input.pet.sex,
    audience: input.audience,
  })

  return {
    generatedAt: input.now,
    timezone: tz,
    scope: {
      ...scope,
      outOfWindowSymptomCount,
      outOfWindowMostRecent,
      outOfWindowMostRecentType,
      outOfWindowBefore,
      outOfWindowAfter,
      trialCropSymptoms,
    },
    signalment,
    clinicalQuestion,
    safetyFlags,
    safetyChecks,
    checkOutcomes,
    weight: {
      ...weight,
      // CUL-2286 — the trial sentence's change, measured over the trial's own evidence range
      // (#10a: a number offered as evidence about the trial is measured over the trial).
      trialChange: trialBlock
        ? weightChangeOf(
          storyReadings,
          scope.detectionNowIso,
          input.pet.dateOfBirth,
          tz,
          weightLaneOn,
          trialBlock.evidenceStartDate,
          trialBlock.evidenceEndDate,
        )
        : null,
      acrossTrialStart: trialBlock
        ? (() => {
          const trialStartDay = new Date(trialBlock.elapsedStartDayIndex * 86_400_000).toISOString().slice(0, 10)
          const c = weightChangeOf(
            storyReadings,
            scope.detectionNowIso,
            input.pet.dateOfBirth,
            tz,
            weightLaneOn,
            undefined,
            trialBlock.evidenceEndDate,
          )
          return c && c.highBefore && c.highBefore.day < trialStartDay && c.latest.day >= trialStartDay ? c : null
        })()
        : null,
    },
    atAGlance,
    symptoms,
    vomitPhenotype,
    stool,
    diet,
    trial: trialBlock,
    medications,
    unlinkedMedications,
    medicationHistory,
    correlation,
    concurrentChanges,
    windowNewFoods,
    proteinTimeline,
    provenance,
    incompletePulls: input.incompletePulls ?? [],
    // CUL-2770 — spread only when the flag is on, so a flag-off snapshot (and every copy saved from
    // it) is key-for-key the snapshot before PR-08.
    ...(input.vetContacts
      ? {
          vetContacts: {
            rows: vetContactRowsOf(
              input.vetContacts,
              input.medications.map((m) => ({ id: m.id, drugName: m.drugName, startedAt: m.startedAt, vetVisitId: m.vetVisitId ?? null })),
              scope,
            ),
            complete: !(input.incompletePulls ?? []).some((t) => t === 'vet_contacts' || t === 'vet_documents' || t === 'medications'),
          } satisfies VetContactsBlock,
        }
      : {}),
    incidentPhotos,
    incidentPhotosRemoved,
    incidentPhotosLeftOut: [],
    noticed,
    v2: {
      chronicity: detection.chronicity.map((f) => ({
        symptomType: f.symptomType,
        worsening: foldedWorsening(detInput, detConfig, f.symptomType),
        spanTier: chronicitySpanTier(f.symptomType, f.spanDays, input.pet.species, detConfig.chronicity),
      })),
      // A meal event whose child row has not synced (`meal: null`) is still a meal fed, with no
      // rating anyone can read: counted here as `recordEdgeOf` counts it (adversarial pass 1 on
      // CUL-2289, finding 5), so the unrated-meals gap line never undercounts.
      loggedMeals: windowEvents.filter((e) => e.type === 'meal' && (e.meal === null || e.meal.foodType === 'meal')).length,
      ratedMeals: ratedMealsInWindow.length,
      mealNotFinishedDays: new Set(
        unfinishedRated.map((e) => localDayKey(e.occurredAt, tz) ?? e.occurredAt.slice(0, 10)),
      ).size,
      firstEntryDate: firstEntryDateOf(dedupedAll, input.now, tz),
      weeksComparable: weekComparisonMeasurable(detInput, detConfig),
      ongoingWindowShort: scope.windowDays <= detConfig.chronicity.minSpanDays,
      loggedDayKeys: [...loggedDayNums].sort((a, b) => a - b).map(dayKeyFromNumber),
      intakeWeeks: intakeWeeksOf(
        ratedMealsInWindow.filter((e) => !isFreeFedIntakeMeal(e.meal!.foodItemId ?? null, Date.parse(e.occurredAt), intakeFreeFedSpans)),
        (iso) => eventDayNumber(iso, tz),
        bucketIndexOfDay,
        numBuckets,
      ),
      intakeWeeksBowlExcluded: ratedMealsInWindow.filter((e) =>
        isFreeFedIntakeMeal(e.meal!.foodItemId ?? null, Date.parse(e.occurredAt), intakeFreeFedSpans),
      ).length,
      mealNotFinishedDayCounts: mealNotFinishedDayCountsOf(
        ratedMealsInWindow.filter((e) => !isFreeFedIntakeMeal(e.meal!.foodItemId ?? null, Date.parse(e.occurredAt), intakeFreeFedSpans)),
        (iso) => eventDayNumber(iso, tz),
      ),
      ...lastMealAboveRefusalOf(
        ratedMealsInWindow.filter((e) => !isFreeFedIntakeMeal(e.meal!.foodItemId ?? null, Date.parse(e.occurredAt), intakeFreeFedSpans)),
        intakeFreeFedSpans,
        nowMs,
      ),
      symptomDayCounts: symptomDayCountsOf(windowEvents, (iso) => eventDayNumber(iso, tz)),
    },
  }
}

/** CUL-2293 — the last watched rated meal out of the refusal class, by instant (parsed, C-40). */
function lastMealAboveRefusalOf(
  watched: ReadonlyArray<ReportEventInput>,
  spans: ReadonlyArray<{ fromMs: number; untilMs: number }>,
  nowMs: number,
): Pick<ReportV2Facts, 'lastMealAboveRefusal' | 'watchedRatedMeals' | 'freeFedDownSinceLastMeal'> {
  let best: ReportEventInput | null = null
  for (const e of watched) {
    const r = e.meal!.intakeRating
    if (!isKnownIntakeRating(r) || isRefusedOrPickedRating(r)) continue
    if (best === null || Date.parse(e.occurredAt) > Date.parse(best.occurredAt)) best = e
  }
  const firstRated = watched.reduce((m, e) => Math.min(m, Date.parse(e.occurredAt)), Infinity)
  const anchorMs = best ? Date.parse(best.occurredAt) : firstRated
  return {
    lastMealAboveRefusal: best ? { occurredAt: best.occurredAt, rating: best.meal!.intakeRating as IntakeRating, foodLabel: mealFoodLabel(best.meal!) } : null,
    watchedRatedMeals: watched.filter((e) => isKnownIntakeRating(e.meal!.intakeRating)).length,
    freeFedDownSinceLastMeal: Number.isFinite(anchorMs) && spans.some((sp) => sp.untilMs > anchorMs && sp.fromMs <= nowMs),
  }
}

/** CUL-2293 — `ReportV2Facts.mealNotFinishedDayCounts`, the same population and predicate as `intakeWeeksOf`. */
function mealNotFinishedDayCountsOf(
  rated: ReadonlyArray<ReportEventInput>,
  dayOf: (iso: string) => number | null,
): ReportV2Facts['mealNotFinishedDayCounts'] {
  // Per day: the rated meals, those not fully eaten, and of those the ones refused outright, so the
  // ledger can draw refusal apart from a partly eaten meal, as the lead chart's two fills do.
  const days = new Map<string, { count: number; refused: number; rated: number }>()
  for (const e of rated) {
    const dn = dayOf(e.occurredAt)
    const r = e.meal?.intakeRating ?? null
    if (dn === null || r === null) continue
    const k = dayKeyFromNumber(dn)
    const d = days.get(k) ?? { count: 0, refused: 0, rated: 0 }
    d.rated++
    if (r !== 'all') d.count++
    if (r === 'refused') d.refused++
    days.set(k, d)
  }
  return [...days.entries()]
    .filter(([, d]) => d.count > 0)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([day, d]) => ({ day, ...d }))
}

/** CUL-2290 — `ReportV2Facts.intakeWeeks`, bucketed by the symptom chart's own closure. */
function intakeWeeksOf(
  rated: ReadonlyArray<ReportEventInput>,
  dayOf: (iso: string) => number | null,
  bucketOf: (dn: number) => number,
  n: number,
): ReportV2Facts['intakeWeeks'] {
  const out = Array.from({ length: n }, () => ({ rated: 0, notFinished: 0, refused: 0 }))
  for (const e of rated) {
    const dn = dayOf(e.occurredAt)
    const r = e.meal?.intakeRating ?? null
    if (dn === null || r === null) continue
    const w = out[bucketOf(dn)]
    w.rated++
    if (r !== 'all') w.notFinished++
    if (r === 'refused') w.refused++
  }
  return out
}

/** CUL-2290 — `ReportV2Facts.symptomDayCounts`, over the window's deduped incidents. */
function symptomDayCountsOf(
  events: ReadonlyArray<ReportEventInput>,
  dayOf: (iso: string) => number | null,
): ReportV2Facts['symptomDayCounts'] {
  const counts = new Map<string, number>()
  for (const e of events) {
    if (!REPORT_SYMPTOM_SET.has(e.type)) continue
    const dn = dayOf(e.occurredAt)
    if (dn === null) continue
    const k = `${e.type}|${dayKeyFromNumber(dn)}`
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([k, count]) => {
      const [type, day] = k.split('|')
      return { type: type as ReportSymptomType, day, count }
    })
    .sort((a, b) => a.day.localeCompare(b.day) || a.type.localeCompare(b.type))
}

// ── Assembly sub-helpers ──────────────────────────────────────────────────────

/**
 * Weigh-ins in time order, minus any whose parent event the event de-dup dropped, with those
 * under a minute apart (a double-tap, a sync retry, a correction) collapsed to the one entered
 * LAST, whichever clock time it carries (CUL-3380). Distinct readings a minute or more apart are
 * always kept (adversarial finding A5).
 */
function dedupeWeighIns(rows: readonly ReportWeightCheckInput[], droppedEventIds: Set<string>): ReportWeightCheckInput[] {
  return collapseWeighIns(rows.filter((r) => !droppedEventIds.has(r.eventId)))
}

/**
 * CUL-2286 (VR2-6) — the one way this file states a weight change: `weightStory()` over the
 * readings at or before `nowIso` (a reading after a past window's end is not the window's;
 * the lane's 10-minute future slack would otherwise let one in), optionally bounded to local
 * days [fromDay, toDay]. The story picks both ends and the noise state; this only converts.
 *
 * A row with no `source` reads `home_scale`: `weight_checks.source` is NOT NULL DEFAULT
 * 'home_scale' since migration 081, so only a pre-081 fixture can lack one, and reading it as
 * the default is what the database itself would have stored. (The lane's own input skips such
 * a row instead, since its finding must match Home's read exactly; the change here describes
 * readings and raises nothing.)
 */
export function weightChangeOf(
  rows: readonly ReportWeightCheckInput[],
  nowIso: string,
  dateOfBirth: string | null,
  tz: string | null,
  /** The weight lane is on for the account. Off, the app raised nothing, so no loss outlives the window. */
  laneOn: boolean,
  fromDay?: string,
  toDay?: string,
): WeightChangeView | null {
  const nowMs = parseMs(nowIso)
  if (nowMs === null) return null
  const readings: WeightReading[] = []
  for (const r of rows) {
    const ms = parseMs(r.occurredAt)
    if (ms === null || ms > nowMs) continue
    if (fromDay !== undefined || toDay !== undefined) {
      const d = localDayKey(r.occurredAt, tz)
      if (d === null || (fromDay !== undefined && d < fromDay) || (toDay !== undefined && d > toDay)) continue
    }
    readings.push({
      kg: r.weightKg,
      occurredAt: r.occurredAt,
      source: r.source ?? 'home_scale',
      ...(r.sourceBasis !== undefined ? { sourceBasis: r.sourceBasis } : {}),
      ...(r.createdAt !== undefined ? { createdAt: r.createdAt } : {}),
    })
  }
  const story = weightStory({ readings, nowMs, dateOfBirth, keepRaised: laneOn })
  if (!story.latest) return null
  const end = (p: WeightPoint): WeightChangeEnd => ({
    kg: p.kg,
    lbs: kgToLbsNum(p.kg),
    day: localDayKey(p.occurredAt, tz) ?? p.occurredAt.slice(0, 10),
    source: p.source,
    single: !p.confirmed,
  })
  const latest = end(story.latest)
  const highBefore = story.highBefore ? end(story.highBefore) : null
  return {
    latest,
    highBefore,
    deltaKg: highBefore ? Math.round((latest.kg - highBefore.kg) * 100) / 100 : null,
    deltaLbs: highBefore ? Math.round((latest.lbs - highBefore.lbs) * 10) / 10 : null,
    pct: highBefore ? Math.round((Math.abs(latest.kg - highBefore.kg) / highBefore.kg) * 100) : null,
    windowDays: story.windowDays,
    withinNoise: story.state === 'within_noise',
  }
}

function buildWeightSection(
  latestOverall: ReportWeightCheckInput | null,
  windowReadings: ReportWeightCheckInput[],
  change: WeightChangeView | null,
  tz: string | null,
): WeightSection {
  const isEmpty = latestOverall === null
  const latest = latestOverall
    ? {
        kg: latestOverall.weightKg,
        lbs: kgToLbsNum(latestOverall.weightKg),
        date: localDayKey(latestOverall.occurredAt, tz) ?? latestOverall.occurredAt.slice(0, 10),
      }
    : null

  let trend: WeightTrendView | null = null
  if (windowReadings.length > 0) {
    const seriesKg = windowReadings.map((r) => r.weightKg)
    const seriesLbs = seriesKg.map(kgToLbsNum)
    const count = seriesLbs.length
    const latestLbs = seriesLbs[count - 1]
    const latestKg = seriesKg[count - 1]
    trend = {
      readingCount: count,
      seriesLbs,
      seriesKg,
      latestLbs,
      latestKg,
      earliestDate: localDayKey(windowReadings[0].occurredAt, tz),
      latestDate: localDayKey(windowReadings[count - 1].occurredAt, tz),
    }
  }
  // `trialChange` needs the trial's evidence range, which is assembled later; the snapshot sets it.
  return { isEmpty, latest, trend, change, trialChange: null, notCounted: [] }
}

/**
 * ── The ONE medication pass for the whole document (CUL-976) ──────────────────────────
 *
 * Every medication surface on this report — the page-1 clinical-summary line, Appendix D's
 * windowed dose table, the §3.8 orphan-dose lines and the §4.4 lifetime table — is built from
 * this single pass, over the pet's WHOLE record.
 *
 * Before this, page 1 ran its own `dose.medicationId === regimen.id` filter, the orphan section
 * ran a second one, and only the lifetime table went through the shared `attributeDoses`. The
 * three disagreed exactly where it mattered: a dose logged before the owner created the regimen
 * row carries `medication_id = NULL` forever (the one-tap path never sets it), so the shared
 * pass's item+window fallback claimed it for the course while page 1 could not see it at all.
 * One drug then carried two adherence figures 8 cm apart with opposite clinical answers.
 *
 * C-4's resolution is precedence, and precedence needs a single decision to be precedent OVER:
 * `attributeDoses` is that decision, and every surface here now switches on it, so inverting it
 * reds all of them together — which is the only proof the rule is shared rather than duplicated.
 * `grouped` and `unattributed` partition every live dose exactly once, so the counts are taken by
 * MOVING rows between sections rather than by re-counting them.
 *
 * Window scoping happens strictly AFTER attribution, in the consumers. Attribution asks "whose
 * dose is this?", which the report's window has no business answering.
 */
interface MedicationPass {
  /** Per-regimen attributed doses, in report shape. Keyed by `medications.id`. */
  byRegimen: Map<string, ReportDoseInput[]>
  /** Doses belonging to no loaded regimen — the §3.8 orphan population. */
  unattributed: ReportDoseInput[]
  /** Course-grain facts (planned doses, end register, spans) keyed by `medications.id`. */
  courseByRegimen: Map<string, MedicationCourse>
  /** Every derived course, regimen- and dose-derived alike — the §4.4 table's input. */
  courses: MedicationCourse[]
}

function buildMedicationPass(
  input: ReportInput,
  droppedEventIds: Set<string>,
  tz: string | null,
): MedicationPass {
  // The untrimmed dose set (window-ignoring). A caller without it falls back to the lookback-
  // trimmed `doses`, which USED to be "narrower, never wrong" when the value only decided whether
  // a table rendered. It is no longer harmless: this set is now the numerator of a sentence
  // reading "N of 28 prescribed doses logged", and the not-tracked copy is the absolute "no doses
  // logged" rather than the window-qualified form — so a truncated set understates a course and
  // says so unconditionally. `index.ts` always supplies `lifetimeDoses` (and CUL-975 paginated
  // that pull), so the fallback is unreachable in production; it is kept for older fixtures and
  // named here as load-bearing rather than incidental.
  //
  // Then drop any dose whose parent event was collapsed as a duplicate. (Medication events never
  // dedup — each gets a unique key in dedupeEvents — so this is a no-op in practice, but every
  // dose path must be defined identically, §5.11, so a future dedup change can't diverge them.)
  const sourceDoses = input.lifetimeDoses ?? input.doses
  const liveDoses = sourceDoses.filter((d) => !droppedEventIds.has(d.eventId))

  const regimens: MedicationHistoryRegimen[] = input.medications.map((m) => ({
    id: m.id,
    medication_item_id: m.medicationItemId,
    drug_name: m.drugName,
    dose_amount: m.doseAmount,
    route: m.route,
    doses_per_day: m.dosesPerDay,
    schedule_notes: m.scheduleNotes,
    started_at: m.startedAt,
    target_duration_days: m.targetDurationDays,
    target_duration_doses: m.targetDurationDoses ?? null,
    status: m.status,
    ended_at: m.endedAt,
  }))

  // Map into the shared derivation's input shape, keeping a back-reference to the report row.
  // `attributeDoses` passes dose OBJECTS through into `grouped`/`unattributed`, so an identity
  // Map recovers the report shape with no cast and no index arithmetic — and nothing here
  // depends on the order the rows arrived in (CUL-975 reorders every pull).
  //
  // `deleted_at: null` is correct rather than lossy: index.ts pulls only non-deleted doses
  // (soft-deleted parents are dropped in mapDoseRows) and the dedup drop is filtered above.
  const srcOf = new Map<AttributableDose, ReportDoseInput>()
  const attributable: AttributableDose[] = liveDoses.map((d) => {
    const a: AttributableDose = {
      medication_id: d.medicationId,
      medication_item_id: d.medicationItemId,
      adherence: d.adherence,
      deleted_at: null,
      occurred_at: d.occurredAt,
    }
    srcOf.set(a, d)
    return a
  })

  // ONE attribution, ONE derivation, over the SAME two arrays — `deriveMedicationCourses`
  // delegates to `attributeDoses` internally, so the partition below and the course facts are
  // the same decision by construction, not two that happen to agree today.
  //
  // Both take ONE zone, and it is the zone `localDayKey` prints every dose day in, UTC fallback
  // included: a dose is attributed to a course on the same calendar day the report says it fell
  // on (CUL-991). Without the zone the attribution read the instant's UTC day, so a 21:00 New
  // York dose on a course's last day left its course and printed as a phantom orphan line.
  // `||`, not `??`: an empty zone prints in UTC too, and `localDayIndex` would read '' as the
  // device zone instead.
  const zone = tz || 'UTC'
  const attribution: DoseAttribution = attributeDoses(regimens, attributable, zone)
  const courses = deriveMedicationCourses({ regimens, doses: attributable, timeZone: zone })

  const toSrc = (list: readonly AttributableDose[]): ReportDoseInput[] => {
    const out: ReportDoseInput[] = []
    for (const a of list) {
      const src = srcOf.get(a)
      if (src) out.push(src)
    }
    return out
  }

  const byRegimen = new Map<string, ReportDoseInput[]>()
  for (const [regimenId, doses] of attribution.grouped) byRegimen.set(regimenId, toSrc(doses))

  const courseByRegimen = new Map<string, MedicationCourse>()
  for (const c of courses) if (c.regimenId !== null) courseByRegimen.set(c.regimenId, c)

  return {
    byRegimen,
    unattributed: toSrc(attribution.unattributed),
    courseByRegimen,
    courses,
  }
}

/**
 * How a course's days inside the report window divide (CUL-1550, PM ruling (a′)).
 *
 * "Given on 12 of 46 days" with the other 34 unstated reads to a vet as "withheld on 34", when
 * on the cold read's sample 31 of them held no row at all. Stating a remainder beside the ratio
 * is only honest if the parts are ONE partition of ONE population, so every course day in the
 * window lands in exactly one bucket, by precedence (C-4: the accusing reading loses to the
 * record):
 *
 *   • given            — any given or partial dose of THIS course that day;
 *   • loggedNotGiven   — rows of this course that day, none given or partial (refused, missed,
 *                        or unconfirmed — so the bucket says "not as given", never "not given":
 *                        an unconfirmed dose is unknown, not withheld);
 *   • nothingLogged    — no row of this course that day.
 *
 * Every bucket is scoped to THIS course's rows, and the render says so ("against this course").
 * A draft also counted same-drug doses filed elsewhere (a sibling course, an orphan of the
 * CUL-991 UTC-day seam); two adversarial passes broke it every way — a refused dose elsewhere
 * read as given, a free-text sibling was invisible, a brand/generic pair could not be matched —
 * because "is this the same drug, and was it given" is a question the record cannot always
 * settle. A course-scoped claim is always true, and the dose on the other line stays visible
 * on that line (2026-10-04).
 *
 * Rows of this course dated OUTSIDE its span (a backdated dose, an edited start date) cannot be
 * course days, so they are disclosed with their dates, each kind with its own — the given AND
 * the not-given ones (C-37: reach for the accusing number too, and say which date it fell on).
 */
export interface CourseDayPartition {
  given: number
  loggedNotGiven: number
  nothingLogged: number
  /** This course's in-window rows dated outside its span, by kind. Doses, not days. */
  outsideCourseGiven: number
  outsideCourseNotGiven: number
  /** Their local day keys, ascending and distinct, PER KIND, so the render can date each kind. */
  outsideCourseGivenDays: string[]
  outsideCourseNotGivenDays: string[]
}

export interface PartitionRow {
  /** The row's LOCAL day number (`eventDayNumber`), the same numbering as the span bounds. */
  day: number | null
  /** The same day as a local 'YYYY-MM-DD' key, for dating an out-of-course row. */
  dayKey: string | null
  administered: boolean
}

export function partitionCourseDays(rows: readonly PartitionRow[], spanStart: number, spanEnd: number): CourseDayPartition {
  const givenDays = new Set<number>()
  const loggedDays = new Set<number>()
  const outsideGivenDays = new Set<string>()
  const outsideNotGivenDays = new Set<string>()
  let outsideCourseGiven = 0
  let outsideCourseNotGiven = 0
  for (const r of rows) {
    if (r.day === null) continue
    if (r.day < spanStart || r.day > spanEnd) {
      if (r.administered) {
        outsideCourseGiven++
        if (r.dayKey !== null) outsideGivenDays.add(r.dayKey)
      } else {
        outsideCourseNotGiven++
        if (r.dayKey !== null) outsideNotGivenDays.add(r.dayKey)
      }
      continue
    }
    loggedDays.add(r.day)
    if (r.administered) givenDays.add(r.day)
  }
  const courseDays = Math.max(0, spanEnd - spanStart + 1)
  return {
    given: givenDays.size,
    loggedNotGiven: loggedDays.size - givenDays.size,
    nothingLogged: courseDays - loggedDays.size,
    outsideCourseGiven,
    outsideCourseNotGiven,
    outsideCourseGivenDays: [...outsideGivenDays].sort(),
    outsideCourseNotGivenDays: [...outsideNotGivenDays].sort(),
  }
}

/**
 * CUL-2529 instance 5 — the partial doses of one course, each joined to the meal or treat it was
 * logged inside (`paired_event_id`) and that meal's intake rating. Null when the course has no
 * partial dose. Same population as `lifetimePartialDoses`; the four buckets partition it, so the
 * render can never state more doses than there were.
 */
export function partialDoseVehiclesOf(
  doses: readonly ReportDoseInput[],
  mealIntakeOf: ReadonlyMap<string, IntakeRating | null>,
): PartialDoseVehicles | null {
  const partials = doses.filter((d) => d.adherence === 'partial')
  if (partials.length === 0) return null
  const WORST_FIRST: readonly IntakeRating[] = ['refused', 'picked', 'some', 'most', 'all']
  const byRating = new Map<IntakeRating, number>()
  let inMeal = 0
  let unrated = 0
  let pairedUnread = 0
  let notPaired = 0
  for (const d of partials) {
    if (!d.pairedEventId) {
      notPaired++
      continue
    }
    if (!mealIntakeOf.has(d.pairedEventId)) {
      pairedUnread++
      continue
    }
    inMeal++
    const r = mealIntakeOf.get(d.pairedEventId) ?? null
    // A rating outside the five is not a reading this sentence can state: counted as unrecorded, so
    // the buckets still partition the partial doses (adversarial pass 1, hardening).
    if (r === null || !WORST_FIRST.includes(r)) unrated++
    else byRating.set(r, (byRating.get(r) ?? 0) + 1)
  }
  const rated = WORST_FIRST.filter((r) => byRating.has(r)).map((r) => ({ rating: r, n: byRating.get(r)! }))
  return { partial: partials.length, inMeal, rated, unrated, pairedUnread, notPaired }
}

/**
 * Page 1 + Appendix D's per-regimen medication facts (§3.8, B-117 §7).
 *
 * `attributedDoses` are the doses the ONE shared attribution pass assigned to THIS regimen —
 * explicit `medication_id` link first, then the item+window fallback — over the pet's whole
 * record. This function no longer decides which doses belong here; it only scopes them
 * (CUL-976). `course` is the same regimen's course-grain facts from the same pass, and is
 * where the canonical prescription denominator comes from.
 */
function buildMedicationAdherence(
  m: ReportMedicationInput,
  attributedDoses: ReportDoseInput[],
  course: MedicationCourse | null,
  scope: ReportScope,
  tz: string | null,
): MedicationAdherence {
  const startNum = dayNumber(m.startedAt)
  const endNum = m.endedAt ? dayNumber(m.endedAt) : null
  // Regimen's active span intersected with the report window (inclusive days).
  const spanStart = Math.max(startNum ?? scope.startDayNum, scope.startDayNum)
  const spanEnd = Math.min(endNum ?? scope.endDayNum, scope.endDayNum)
  const overlapsWindow = spanStart <= spanEnd
  const elapsedDaysInWindow = overlapsWindow ? spanEnd - spanStart + 1 : 0

  const inWindow = (d: ReportDoseInput): boolean => {
    const dn = eventDayNumber(d.occurredAt, tz)
    return dn !== null && dn >= scope.startDayNum && dn <= scope.endDayNum
  }

  let given = 0
  let partial = 0
  let missed = 0
  let refused = 0
  let unconfirmed = 0
  const doseDayNums = new Set<number>()
  // Every in-window row's local day and whether it delivered therapy — the input to the ONE
  // course-day partition both page 1 and Appendix D state (CUL-1550).
  const windowRows: PartitionRow[] = []
  // The same days as `doseDayNums`, as local day KEYS — Appendix D renders dates, and a day
  // number is only meaningful next to the scope that produced it (B-532).
  const doseDayKeys = new Set<string>()
  // Administered-dose days across the WHOLE record, for the dosing span (CUL-994 Part 2). Day
  // keys are fixed-width 'YYYY-MM-DD', so a lexical min/max IS the chronological one with no
  // instant parse (B-441-safe) — and it is order-independent, so it does not care which
  // direction the row pull happened to arrive in (CUL-975 reorders every pull).
  let lifetimeDosesLogged = 0
  let lifetimePartialDoses = 0
  let lifetimeFirstDoseDay: string | null = null
  let lifetimeLastDoseDay: string | null = null
  const lifetimeDoseDayKeys = new Set<string>()

  for (const d of attributedDoses) {
    const administered = d.adherence === 'given' || d.adherence === 'partial'
    // Days with an ADMINISTERED dose — given OR partial ONLY. An UNCONFIRMED dose
    // (adherence null) is deliberately NOT counted here: bundling it as administered
    // would overstate compliance for a critical drug (adversarial finding 4). It stays
    // visible as unconfirmedDoses so the render can be honest about it.
    if (administered) {
      lifetimeDosesLogged++
      if (d.adherence === 'partial') lifetimePartialDoses++
      const dk = localDayKey(d.occurredAt, tz)
      if (dk !== null) {
        if (lifetimeFirstDoseDay === null || dk < lifetimeFirstDoseDay) lifetimeFirstDoseDay = dk
        if (lifetimeLastDoseDay === null || dk > lifetimeLastDoseDay) lifetimeLastDoseDay = dk
        lifetimeDoseDayKeys.add(dk)
      }
    }
    if (!inWindow(d)) continue
    windowRows.push({ day: eventDayNumber(d.occurredAt, tz), dayKey: localDayKey(d.occurredAt, tz), administered })
    switch (d.adherence) {
      case 'given':
        given++
        break
      case 'partial':
        partial++
        break
      case 'missed':
        missed++
        break
      case 'refused':
        refused++
        break
      default:
        unconfirmed++
        break
    }
    if (administered) {
      const dn = eventDayNumber(d.occurredAt, tz)
      if (dn !== null) doseDayNums.add(dn)
      const dk = localDayKey(d.occurredAt, tz)
      if (dk !== null) doseDayKeys.add(dk)
    }
  }

  // A course with NO attributed dose anywhere in the record is "adherence not tracked", NEVER
  // "compliant" (spec §4 trap) — baked into the state, not left to the renderer. Doses that fall
  // outside the window no longer trip this: they are a real record of dosing, and reporting them
  // as untracked is how the old window-scoped basis understated a completed course.
  const adherenceState: 'tracked' | 'not_tracked' =
    attributedDoses.length === 0 ? 'not_tracked' : 'tracked'

  // H1 — an ending reads SOLELY from an owner action. A course that merely went quiet has no
  // recorded end, so it can never render a dosing GAP either: with nothing to be short of, the
  // last dose is just the last dose.
  const courseEnded = course?.end.kind === 'ended'

  return {
    regimenId: m.id,
    drugName: m.drugName,
    strength: m.strength ?? null,
    doseAmount: m.doseAmount,
    route: m.route,
    dosesPerDay: m.dosesPerDay,
    scheduleNotes: m.scheduleNotes,
    indication: m.indication,
    startedAt: m.startedAt,
    endedAt: m.endedAt,
    status: m.status,
    // Non-prescription ⇒ a supplement (concurrent intervention, §2). Unknown ⇒ not a supplement.
    isSupplement: m.isPrescription === false,
    overlapsWindow,
    adherenceState,
    elapsedDaysInWindow,
    daysWithDose: doseDayNums.size,
    courseDays: overlapsWindow
      ? partitionCourseDays(windowRows, spanStart, spanEnd)
      : {
          given: 0,
          loggedNotGiven: 0,
          nothingLogged: 0,
          outsideCourseGiven: 0,
          outsideCourseNotGiven: 0,
          outsideCourseGivenDays: [],
          outsideCourseNotGivenDays: [],
        },
    doseDays: [...doseDayKeys].sort(),
    // The ONE denominator on this document — the prescription, read from the shared course
    // derivation rather than re-derived here, so page 1 and the §4.4 table cannot disagree.
    prescribedDoses: course?.plannedDoses ?? null,
    lifetimeDosesLogged,
    lifetimePartialDoses,
    lifetimeFirstDoseDay,
    lifetimeLastDoseDay,
    lifetimeDoseDayCount: lifetimeDoseDayKeys.size,
    windowDosesLogged: given + partial,
    windowDosesTotal: given + partial + missed + refused + unconfirmed,
    courseEnded: courseEnded === true,
    givenDoses: given,
    partialDoses: partial,
    missedDoses: missed,
    refusedDoses: refused,
    unconfirmedDoses: unconfirmed,
  }
}

/**
 * §3.8 orphan-dose gap — doses the owner logged that belong to NO configured regimen, grouped by
 * drug so each reads as one line. A dose carries only `medicationItemId`; its name is resolved
 * through `items` (medication_items).
 *
 * `unattributedDoses` comes STRAIGHT from the shared attribution pass's `unattributed` bucket
 * (CUL-976). That is what makes this a partition rather than two opinions: `grouped` and
 * `unattributed` are produced by one pass over every dose, so a dose is counted under a regimen
 * or here, never both and never neither, by construction. This function used to re-derive the
 * split with its own `medicationId`-only filter, which meant a dose logged before its regimen
 * row existed was filed HERE — reported to the vet as "no regimen configured" while the lifetime
 * table counted the very same dose toward the prescription (C-4: two counts over one population
 * that neither partition nor agree). Counts mirror the regimen path exactly (administered =
 * given + partial; unconfirmed never bundled as given).
 */
function buildUnlinkedMedications(
  unattributedDoses: ReportDoseInput[],
  items: ReportMedicationItemInput[],
  scope: ReportScope,
  tz: string | null,
): UnlinkedMedicationGroup[] {
  const itemById = new Map(items.map((i) => [i.id, i]))
  const orphan = unattributedDoses.filter((d) => {
    const dn = eventDayNumber(d.occurredAt, tz)
    return dn !== null && dn >= scope.startDayNum && dn <= scope.endDayNum
  })

  // Group by medication_item_id; doses with no item id fold into a single "unspecified" bucket.
  // A null item id is only reachable via medication_items ON DELETE SET NULL (migration 020) and
  // there is no delete-item UI today, so in practice every ad-hoc dose carries an id. If item
  // deletion ever ships, revisit so two genuinely-distinct unknown drugs don't pool here (B-305).
  const groups = new Map<string, ReportDoseInput[]>()
  for (const d of orphan) {
    const key = d.medicationItemId ?? ''
    const arr = groups.get(key)
    if (arr) arr.push(d)
    else groups.set(key, [d])
  }

  const out: UnlinkedMedicationGroup[] = []
  for (const [key, doses] of groups) {
    const item = key === '' ? null : itemById.get(key) ?? null
    let administered = 0
    let partial = 0
    let unconfirmed = 0
    let refused = 0
    let missed = 0
    let firstDn = Infinity
    let lastDn = -Infinity
    let firstKey = ''
    let lastKey = ''
    const doseDayKeys = new Set<string>()
    for (const d of doses) {
      switch (d.adherence) {
        case 'given':
          administered++
          break
        case 'partial':
          administered++
          partial++
          break
        case 'missed':
          missed++
          break
        case 'refused':
          refused++
          break
        default:
          unconfirmed++
          break
      }
      const dk = localDayKey(d.occurredAt, tz) ?? d.occurredAt.slice(0, 10)
      if (d.adherence === 'given' || d.adherence === 'partial') doseDayKeys.add(dk)
      const dn = eventDayNumber(d.occurredAt, tz)
      if (dn !== null) {
        if (dn < firstDn) {
          firstDn = dn
          firstKey = dk
        }
        if (dn > lastDn) {
          lastDn = dn
          lastKey = dk
        }
      }
    }
    out.push({
      itemId: item?.id ?? null,
      drugName: medicationItemName(item),
      isSupplement: item?.isPrescription === false,
      strength: item?.strength ?? null,
      route: item?.route ?? null,
      administeredDoses: administered,
      partialDoses: partial,
      unconfirmedDoses: unconfirmed,
      refusedDoses: refused,
      missedDoses: missed,
      totalDoses: doses.length,
      firstDate: firstKey || lastKey,
      lastDate: lastKey || firstKey,
      doseDays: [...doseDayKeys].sort(),
    })
  }
  // Deterministic: most-recently dosed first, then by name (stable render + snapshot tests).
  out.sort((a, b) =>
    a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : a.drugName.localeCompare(b.drugName),
  )
  return out
}

/** Clinical convention: generic name leads, brand in parens — "Cetirizine HCl (Zyrtec)". */
function medicationItemName(item: ReportMedicationItemInput | null): string {
  if (!item) return 'Unspecified medication'
  const g = item.genericName?.trim() || null
  const b = item.brandName?.trim() || null
  if (g && b && g.toLowerCase() !== b.toLowerCase()) return `${g} (${b})`
  return g || b || 'Unspecified medication'
}

/**
 * §4.4 (D2) — assemble the LIFETIME "Medication history" table (mock §05). It reads the pet's
 * WHOLE record — every regimen + `lifetimeDoses` (the untrimmed dose set) — through the ONE shared
 * course derivation (`lib/medicationHistory.ts`), so it is window-ignoring by construction and its
 * counts / end registers can never contradict the app's profile-card, med-detail or rundown surfaces
 * (H4) nor fabricate an ending from silence (H1). Pure; `render.ts` formats the cells.
 *
 * Returns null when the pet has no medication record at all (no regimen ever configured AND no dose
 * ever logged) — a null section, not an empty table with a fabricated "none" row.
 */
function buildMedicationHistory(
  input: ReportInput,
  courses: readonly MedicationCourse[],
  tz: string | null,
): MedicationHistoryTable | null {
  // The courses come from `buildMedicationPass` — the document's ONE attribution + derivation
  // (CUL-976). This table used to run its own copy of that derivation, which was correct but
  // was the SECOND of three medication populations on the page; it now reads the same one page 1
  // does, so the two can no longer disagree even in principle.
  if (courses.length === 0) return null

  const itemById = new Map((input.medicationItems ?? []).map((i) => [i.id, i]))
  const regimenById = new Map(input.medications.map((m) => [m.id, m]))

  const entries: MedicationHistoryEntry[] = courses.map((c) => {
    // H1 — the ending fields are read SOLELY from the derivation's `ended` register (a completed/
    // stopped owner action). Everything else leaves them false/null; a last-dose date can never
    // become an ending here or downstream, because the renderer has no ending field to read.
    const ended = c.end.kind === 'ended'
    const endStatus = c.end.kind === 'ended' ? c.end.status : null
    const endedDay = c.end.kind === 'ended' ? c.end.endedAt : null
    // A regimen names itself (drug_name is NOT NULL); a dose-derived course resolves generic-first
    // from the catalog. The report keeps its OWN clinical (generic-first) name, never the app's
    // brand-first one (pastMedications.ts §name-resolution); unresolvable ⇒ "Unspecified medication".
    const drugName =
      c.drugName ??
      medicationItemName(c.medicationItemId ? itemById.get(c.medicationItemId) ?? null : null)
    const reg = c.regimenId ? regimenById.get(c.regimenId) ?? null : null
    return {
      key: c.key,
      source: c.source,
      drugName,
      isActive: c.isActive,
      ended,
      endStatus,
      endedDay,
      startedDay: c.startedAt,
      firstDoseDay: c.firstDoseDay,
      lastDoseDay: c.lastDoseDay,
      // One distinct logged dose day → a bare "Feb 11" cell (the single-ad-hoc-dose case).
      singleDay: c.firstDoseDay !== null && c.firstDoseDay === c.lastDoseDay,
      targetDurationDays: c.targetDurationDays,
      // The dose-denominated total (B-618) is on the regimen, not the course; days- XOR dose-
      // denominated by the migration-049 CHECK, so the renderer picks the phrasing off whichever is set.
      targetDurationDoses: reg?.targetDurationDoses ?? null,
      dosesPerDay: c.dosesPerDay,
      scheduleNotes: c.scheduleNotes,
      runDays: c.runDays,
      plannedDoses: c.plannedDoses,
      dosesLogged: c.dosesLogged,
      partialDoses: c.tally.partial,
    }
  })

  // The "since" floor — the earliest dated point anywhere in the table (a regimen start or a first
  // dose). A lexical 'YYYY-MM-DD' min IS the chronological min, with no instant parse (B-441-safe).
  let sinceDay: string | null = null
  for (const e of entries) {
    for (const cand of [e.startedDay, e.firstDoseDay]) {
      if (cand !== null && (sinceDay === null || cand < sinceDay)) sinceDay = cand
    }
  }

  return { entries, sinceDay }
}

/**
 * CUL-2512 — a food needs this much meal record BEFORE its first logged feeding to be called new.
 * Without it every food on a record that starts at the window's edge reads as introduced there.
 */
export const NEW_FOOD_MIN_PRIOR_DAYS = 7

/**
 * CUL-2512 (QUIET) — the foods first logged inside this window. A plain meal food never became a
 * change, so Nyx's chicken foods (first fed Oct 18, as vomiting rose) were missing from the chart's
 * markers and from "N changes overlap this window". A mixed bowl counts by its components.
 *
 * "First logged" is a fact about the record this report READ, never a claim the pet had not eaten
 * it before: an unlogged earlier feeding is always possible, so the render says so beside it.
 */
function buildWindowNewFoods(
  input: ReportInput,
  events: readonly ReportEventInput[],
  changes: readonly ConcurrentChange[],
  scope: ReportScope,
  tz: string | null,
  bucketIndexOfDay: (dn: number) => number,
): ConcurrentChange[] {
  const named = new Set(changes.map((c) => c.label.trim().toLowerCase()))
  // Only the trial DIET of a trial that overlaps this window is already a change (`diet_trial`). A
  // permitted extra, or any food of a past trial's list, is not one unless its permission opened in
  // the window (`diet_allowed`, caught by the label check below), so it can still be new (pass 1).
  const listed = new Set<string>()
  for (const t of input.dietTrials) {
    const start = dayNumber(t.startedAt.slice(0, 10))
    const endValue = trialEndValue(t)
    const end = endValue ? dayNumber(endValue.slice(0, 10)) : null
    if (start === null || start > scope.endDayNum || (end !== null && end < scope.startDayNum)) continue
    if (t.foodItemId) listed.add(t.foodItemId)
    for (const f of t.allowedFoods ?? []) if (f.foodItemId && f.role === 'primary_diet') listed.add(f.foodItemId)
  }
  // A free-fed bowl is already its own change (`free_fed`); a meal-fed arrangement is not, so its
  // food can still be new.
  for (const a of input.feedingArrangements ?? []) if (a.method === 'free_choice') listed.add(a.foodItemId)
  let firstMealDn: number | null = null
  const foods = new Map<string, { label: string; firstDn: number; windowDays: Set<number> }>()
  for (const e of events) {
    if (e.type !== 'meal' || !e.meal) continue
    const dn = eventDayNumber(e.occurredAt, tz)
    if (dn === null) continue
    if (firstMealDn === null || dn < firstMealDn) firstMealDn = dn
    const parts: Array<{ id: string | null; label: string | null }> = e.meal.bowl
      ? e.meal.bowl.components.map((c) => ({
          // Keyed and labelled as a plain meal of the same food is, so a food fed alone and in a
          // bowl is one food (the real-record run listed Applaws twice).
          id: c.foodItemId,
          label: mealFoodLabel({ brand: c.brand, productName: c.productName, format: c.format }) ?? c.snapshotLabel,
        }))
      : [
          {
            id: e.meal.foodItemId,
            label: mealFoodLabel(e.meal),
          },
        ]
    for (const p of parts) {
      if (!p.label) continue
      // One key for a food fed alone or in a bowl: its id, else its label (pass 1: a food with no id
      // was keyed two ways and listed twice).
      const key = p.id ?? `label:${p.label.trim().toLowerCase()}`
      const f = foods.get(key)
      const inWin = dn >= scope.startDayNum && dn <= scope.endDayNum
      if (!f) {
        if (p.id && listed.has(p.id)) continue
        foods.set(key, { label: p.label, firstDn: dn, windowDays: new Set(inWin ? [dn] : []) })
      } else {
        if (dn < f.firstDn) f.firstDn = dn
        if (inWin) f.windowDays.add(dn)
      }
    }
  }
  const out: ConcurrentChange[] = []
  for (const f of foods.values()) {
    if (f.firstDn < scope.startDayNum || f.firstDn > scope.endDayNum) continue
    if (firstMealDn === null || f.firstDn - firstMealDn < NEW_FOOD_MIN_PRIOR_DAYS) continue
    if (named.has(f.label.trim().toLowerCase())) continue
    out.push({
      kind: 'new_food',
      label: f.label,
      fedDays: f.windowDays.size,
      startDate: dayKeyFromNumber(f.firstDn),
      bucketIndex: bucketIndexOfDay(f.firstDn),
      ongoing: false,
      endInWindow: null,
      endBucketIndex: null,
      endIsDeclared: false,
    })
  }
  return out.sort((a, b) => (a.startDate! < b.startDate! ? -1 : a.startDate! > b.startDate! ? 1 : a.label.localeCompare(b.label)))
}

/**
 * Interventions that STARTED within the window (GP-0, spec §3.5/§3.8): a diet trial,
 * a medication regimen, a supplement, or a free-fed arrangement introduced mid-window.
 * The single highest-consequence misread to prevent — a co-started drug letting the
 * diet silently take credit — so the concurrent-change data is computed here for the
 * render's "Reading the trend" note.
 */
function buildConcurrentChanges(
  input: ReportInput,
  scope: ReportScope,
  startDayNum: number,
  bucketIndexOfDay: (dn: number) => number,
  /**
   * §3.8's orphan doses — a drug the owner logged with no configured regimen. Added at
   * B-417 PR 7 round 3, because the `vet-report-cold-read` caught the two sources
   * disagreeing on its own artifact: §7.2 named *"Apoquel, afoxolaner (NexGard)
   * overlapped the trial"* while "Reading the trend", eight lines below and attached to
   * the chart the vet is actually looking at, asserted **"One change overlaps this
   * window"**. NexGard had no regimen row, so it never reached this function at all.
   *
   * The general case inverts into a FALSE CLEAN READ on confounding: a patient whose
   * ONLY overlapping intervention is an ad-hoc course gets a trend block saying no
   * change overlaps — in the block a vet trusts precisely because it counts. And the
   * omitted class is not marginal: it is exactly where a mid-trial isoxazoline lands,
   * which for a pruritus endpoint is arguably a larger confound than the antipruritic
   * (flea-allergy dermatitis and sarcoptic mange are the leading differentials, so
   * starting one can resolve itching entirely independent of diet).
   *
   * Its span is first dose → last dose, which is all the record supports and is the same
   * span the trial block uses — so the two now share one notion of "what overlapped".
   */
  unlinkedMedications: readonly UnlinkedMedicationGroup[] = [],
): ConcurrentChange[] {
  const out: ConcurrentChange[] = []
  // An intervention is a concurrent confounder if its ACTIVE SPAN overlaps the window at
  // all — NOT only if it STARTED inside it. A steroid begun before the range and running
  // throughout suppresses exactly the signs the trial measures, so dropping it (the old
  // in-window-start-only gate) let the diet take its credit — adversarial finding A1, the
  // spec §4/B-117 highest-consequence misread. An open-ended (still-active) intervention
  // runs to the window end; one that ENDED before the window never overlaps and is dropped.
  const consider = (
    kind: InterventionKind,
    label: string,
    startDate: string | null,
    endDate: string | null,
    /**
     * Is `endDate` an end the OWNER declared, or the last day the record happens to carry?
     * Every caller states it, because the answer is a property of the SOURCE COLUMN and
     * cannot be recovered from the value. See `ConcurrentChange.endIsDeclared`.
     */
    endIsDeclared: boolean,
    /**
     * R-14. Drop the entry unless it carries a real in-window TRANSITION (a start or a stop
     * inside the window). Only the allowed-set rows pass this: a treat permitted before the
     * report window is part of the standing protocol, and framing a snack as a confounder the
     * trend "cannot be attributed against" would be both noise and an over-claim. Every other
     * caller keeps the default — a standing drug with no in-window transition is exactly what
     * the A1 finding says must never be dropped.
     */
    onlyInWindowTransition = false,
    /** CUL-2509 — a medication row's provenance, written onto the change. */
    provenance?: { adHoc: boolean; itemId: string | null },
  ) => {
    // A NULL startDate = a standing arrangement whose start was never recorded (a free-fed bowl
    // "always down"). Treat it as active from before the window (spanStart -Infinity) so it is
    // never dropped from the confounder note just because its start date is missing (adversarial
    // finding: a null-activeFrom bowl escaped the GP-0 guard). A malformed non-null date bails.
    const startDn = startDate ? dayNumber(startDate) : null
    if (startDate !== null && startDn === null) return
    const spanStart = startDn ?? -Infinity
    const activeEndDn = endDate ? dayNumber(endDate) : null
    const spanEnd = activeEndDn ?? scope.endDayNum // open-ended → active through the window end
    if (spanStart > scope.endDayNum || spanEnd < scope.startDayNum) return // no overlap with the window
    const startedInWindow = startDn !== null && startDn >= scope.startDayNum && startDn <= scope.endDayNum
    // The end date ONLY when it stopped strictly before the window end — so the render says
    // "until <date>" instead of a false present-tense "ongoing since <start>" (adversarial finding).
    const endInWindow = activeEndDn !== null && activeEndDn < scope.endDayNum ? endDate : null
    if (onlyInWindowTransition && !startedInWindow && endInWindow === null) return
    out.push({
      kind,
      label,
      startDate,
      // A marker only where there is a real start point in-window; a standing confounder gets none.
      bucketIndex: startedInWindow ? bucketIndexOfDay(startDn as number) : null,
      ongoing: !startedInWindow,
      endInWindow,
      // The stop marker's bucket (R-14). `endInWindow` is by construction inside the window —
      // the overlap gate above drops a span ending before `startDayNum`, and `endInWindow` is
      // only set strictly before `endDayNum` — so this is a real index, never a clamp artefact.
      endBucketIndex: endInWindow !== null ? bucketIndexOfDay(activeEndDn as number) : null,
      endIsDeclared,
      ...(provenance ?? {}),
    })
  }
  for (const t of input.dietTrials) {
    // B-455. `completed_at` is NULL on an ABANDONED trial, so a trial the owner
    // stopped at day 19 arrived here with no end date, `consider` read the null as
    // "open-ended → active through the window end", and the vet's copy of the report
    // said "the trial diet (Royal Canin HP) — ongoing since 3 June" about a diet the
    // cat came off three weeks ago. §3.1 writes `ended_at` on BOTH outcomes precisely
    // so this reader has an end; it just never selected the column.
    // `ended_at` / `completed_at` are written by an owner action on BOTH outcomes (§3.1), so a
    // trial's end is declared.
    consider('diet_trial', t.foodLabel ?? 'Diet trial', t.startedAt, trialEndValue(t), true)
    // R-14 (CUL-291). A food added to the allowed set AFTER the trial started is a diet change
    // by the chart legend's own definition, and it was the one class of change no surface drew:
    // the cold read found a chicken-bearing treat permitted on Jun 8 and fed 25 times, with no
    // marker on the chart and "Reading the trend" still counting two changes. Routing it through
    // `consider` is what makes the two agree — the chart and the count read one list.
    //
    // The `> trialStartDn` gate is load-bearing, not a nicety: `startDietTrial` writes
    // `allowed_from = started_at` on the primary diet, so without it EVERY trial would draw a
    // second, duplicate diet marker on its own start week. A row's `allowedUntil` rides along as
    // the end, so a permit granted mid-trial and withdrawn again draws both transitions through
    // the same path.
    //
    // Deliberately NOT here: withdrawal of an ORIGINAL-set food (allowed from day one, permit
    // closed mid-trial). Whether that is a change distinct from the trial itself ending is its
    // own ruling, and §7's allowed list already carries it as `endedBeforeWindowEnd`. CUL-1018.
    // `openedAfter` is `trial.ts`'s own predicate — the one §7's allowed list already renders as
    // `addedAfterStart`. Re-deriving it here with a bare `dayNumber` comparison would be a second
    // answer to a question the report has already answered, equal until one of them is edited
    // (C-4). That is the whole reason. An earlier draft of this comment also called the shared
    // call "the timezone-aware one" — it is not, in practice: `localDayIndexOf` has a
    // `YYYY-MM-DD` fast path that never consults the zone, and both columns behind this call are
    // `DATE NOT NULL`, so the argument cannot change the answer. Passing the real zone stays
    // right (the signature takes one, and a future caller's key may not be a bare DATE), but an
    // unearned justification is how the next edit preserves the wrong constraint.
    for (const f of t.allowedFoods ?? []) {
      if (!openedAfter(f.allowedFrom, t.startedAt, input.timezone ?? undefined)) continue
      consider('diet_allowed', f.foodLabel, f.allowedFrom, f.allowedUntil, true, true)
    }
  }
  for (const m of input.medications) {
    // A regimen's `ended_at` is an owner action (the End tap), so its end is declared.
    consider(m.isPrescription === false ? 'supplement' : 'medication', m.drugName, m.startedAt, m.endedAt, true, false, {
      adHoc: false,
      itemId: m.medicationItemId,
    })
  }
  for (const u of unlinkedMedications) {
    // `lastDate` is the last dose IN WINDOW, so an ongoing ad-hoc course reads as
    // ending at its last logged dose rather than running open-ended. That is the
    // honest direction for a dose-derived span: the record ends where the logging does.
    // NOT DECLARED. `lastDate` is the latest dose IN THE RECORD, so an owner who keeps giving a
    // drug and stops logging it produces the same value as one who stopped it. It stays a dated
    // fact in the prose ("last dose logged"), and draws no stop glyph.
    //
    // THE START END OF THIS SPAN HAS THE SAME PROBLEM AND IS NOT FIXED HERE (CUL-1032). `firstDate`
    // is the earliest dose IN WINDOW, so an ad-hoc course that began before the window draws
    // `med start` on the window's first day and the prose says "started" — a window-boundary
    // artefact wearing an exposure verb, and the mirror of the endpoint above. It is pre-existing
    // and fixing it changes the START lane on every existing report, so it is its own change.
    consider(u.isSupplement ? 'supplement' : 'medication', u.drugName, u.firstDate, u.lastDate, false, false, {
      adHoc: true,
      itemId: u.itemId,
    })
  }
  for (const a of input.feedingArrangements) {
    // A free-fed arrangement's `activeFrom` is WHEN THE OWNER FIRST LOGGED THE FOOD in the app,
    // NOT when the diet actually started (PM-confirmed, B-233) — the food is typically given well
    // before its first log. Rendering it as a diet that "started <activeFrom>" drew a false
    // mid-window diet-change marker + a "started May 16" note for a standing maintenance diet.
    // So pass a NULL start: the diet is a STANDING confounder present across the window with an
    // unrecorded start (no chart marker, framed as context — not a change). `activeUntil` (a
    // deliberate "stopped feeding this" action) is kept, since a stop IS a real signal.
    // DECLARED: `lib/feedingArrangements.ts`'s toggle-off stamps `active_until = today` on an
    // owner tap. Verified at the writer, not taken from the comment above — R-14's adversarial
    // pass named this lane's provenance as the one it had not checked.
    if (a.method === 'free_choice') consider('free_fed', a.foodLabel ?? 'Free-fed food', null, a.activeUntil, true)
  }
  // Explicit total order (matches the determinism discipline of every other sort here) —
  // by start date, then kind, then label, so same-day interventions never depend on push order.
  // A null start sorts first (a standing arrangement of unrecorded, hence earliest, origin).
  out.sort(
    (x, y) => (x.startDate ?? '').localeCompare(y.startDate ?? '') || x.kind.localeCompare(y.kind) || x.label.localeCompare(y.label),
  )
  return out
}

/**
 * The one intake finding the report carries, chosen by TRIGGER order (`INTAKE_TRIGGER_RANK`), never
 * the ranker's. CUL-2593 lifted a cat's all-refused card (the call today) above refused_normal_food
 * on the Signal, but the report's intake detail has no all-refused branch: taking the ranker's first
 * card turned "refused a food it normally eats (the food)" into "below this pet's baseline for 1
 * consecutive day" (adversarial pass 2, QUIET). Ties keep the earlier card, so the report's flag is
 * exactly the one it carried before the lift.
 */
export function reportIntakeOf(
  current: IntakeDeclineFinding | null,
  next: IntakeDeclineFinding,
): IntakeDeclineFinding {
  if (!current) return next
  return INTAKE_TRIGGER_RANK[next.trigger] < INTAKE_TRIGGER_RANK[current.trigger] ? next : current
}
