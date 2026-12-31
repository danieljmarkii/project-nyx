// Ask — the deterministic tool layer (B-228, PR A3; requirements §5.2, §6).
//
// This is the "tools" half of the Ask architecture (§5.1): the LLM PLANS over a
// CLOSED set of these functions, the tools COMPUTE the answer, the LLM only PHRASES
// an already-true result, and `validateAnswer` (A4) gates the sentence. Like
// generate-signal/detection.ts, this is a PURE module: every function takes
// already-fetched, plain-shaped rows + parameters and returns a typed result. It
// performs no I/O, no DB access, and NO LLM call. The `ask` Edge Function (A4) is the
// I/O shell that fetches rows (RLS-scoped, ownership-gated) and hands them here.
//
// ── Why a closed, typed tool layer (not text-to-SQL) ────────────────────────────
// The model never authors a query — it selects and parameterizes these functions.
// That closes the injection / hallucinated-column / RLS-bypass surface (§5.1). The
// return TYPES do the load-bearing safety work here, not the prompt:
//
//   • SCOPED RETRIEVAL (§6.1, the D2 boundary). Aggregate tools return ONLY numbers
//     (counts, rates, denominators, ranked labels) — their return types carry no
//     `note` and no cached-read field, so a free-text note can NEVER leak out through
//     an aggregate. Notes and cached photo-reads ride ONLY the event-scoped recall
//     tools (recallEvent / recentEvents / lastSymptom), which return the events the
//     QUESTION picked and nothing else. There is deliberately NO bulk tool: no
//     "all notes", no full-record serializer — whole-record jobs belong to the export
//     track (B-041/B-089), and recentEvents is hard-capped at MAX_RECALL (§6.1).
//
//   • deleted_at IS NULL ON EVERY EVENT READ (§5.2, the B-071 lesson). Every input
//     event row carries `deletedAt`; every tool filters through `liveEvents()` FIRST.
//     The pure layer never trusts the caller to have pre-filtered — the more-deleted-
//     than-live fixture (tools.test.ts) pins this.
//
//   • FLOORS & DENOMINATORS (§5.2). Every aggregate returns its denominator (logged
//     days, rated-meals N); below a minimum-sample floor it returns the typed
//     `NotEnoughData` sentinel — a first-class honest answer ("not enough logged to
//     read that"), never a fabricated rate off 1–2 samples. Raw COUNTS are always
//     honest and are NOT floored (a count of 1 vomit is a true fact).
//
//   • G5 — ONE SOURCE OF TRUTH (§5.2, the Data-Scientist red line). Ask's numbers
//     MUST equal the Timeline/Patterns/Signal/report numbers, or we have built self-
//     contradiction about a health fact. The counting/rate/ranking cores here are a
//     faithful PORT of the client aggregate layer (lib/analytics.ts) + lib/weight.ts
//     — same UTC-day calendar windows (the B-084 lesson), same intake qualifying-meal
//     rules (§11 #1 treats-out, §11 #6 free-fed-out), same ranking floors, same
//     protein canonicalizer (imported, not re-implemented). analytics.ts cannot be
//     imported directly (it pulls in expo-sqlite via ./db); so we PORT and pin the
//     agreement with parity tests (§13 AC-1). KEEP THE TWO IN LOCKSTEP: a change to a
//     counting rule in analytics.ts must be mirrored here, exactly as the DECLINE
//     constants are kept in lockstep between analytics.ts and detection.ts.
//
//   • NEVER REASSURE / INTAKE ≠ PREFERENCE (§7.1). This layer emits FACTS, never
//     verdicts. A 0-count is `count: 0` with its denominator — the phrasing layer
//     turns that into "nothing logged", never "she's well" (absence ≠ wellness). No
//     field here is named or shaped as "picky"/"preference"; a declining intake is a
//     rate + denominator, routed to the safety register by A4. Weight carries only
//     numbers + a neutral direction, never a wellness word (the migration-024 note).
//
//   • NO WRITE TOOLS. Every function is read-only. The one product-wide exception —
//     a live photo read persisting through the analyze-vomit machinery — is A8, and
//     lives in the Edge Function, never here.
//
// Two dependencies are shared rather than ported. The protein canonicalizer is imported from
// the Signal's re-export so Ask, the dashboard, and the correlation engine key proteins
// identically; dose→regimen attribution is imported from lib/medications.ts, the one pass the
// profile card, History, the rundown and the vet report read (CUL-991 retired the port that
// had drifted from it). esbuild inlines both into the deploy bundle, keeping the artifact
// self-contained.

import { canonicalizeProtein, readProteinSet } from '../generate-signal/protein.ts'
import { attributeDoses, type AttributableDose } from '../../../lib/medications.ts'
import { collapseWeighIns } from '../../../lib/weightStory.ts'
import { tierLabelOf, type TierRow } from '../../../lib/incidentTierWords.ts'
import { DEFERENTIAL_ASK, FLOOR_ASK, type AskReasonRow } from '../../../lib/incidentAskWords.ts'

// ── Shared constants ────────────────────────────────────────────────────────────

const MS_PER_DAY = 86_400_000

/**
 * Adverse/health symptom event types Ask counts. MIRRORS lib/analytics.ts
 * SYMPTOM_EVENT_TYPES (the client aggregate layer named for G5 parity) — vomit,
 * diarrhea, itch, scratch, skin_reaction, lethargy — so an Ask count and the Patterns
 * grid / History filter can never disagree about which types are "symptoms".
 * (`stool_normal` is NOT adverse and is excluded.)
 */
export const ASK_SYMPTOM_TYPES = [
  'vomit',
  'diarrhea',
  'itch',
  'scratch',
  'skin_reaction',
  'lethargy',
  // W1 (CUL-676 PR-3b) — the mirror half of PR-3a's SYMPTOM_EVENT_TYPES edit, kept in the
  // same order. G5 Timeline-parity is the whole reason this list is a mirror: History and
  // the Patterns grid started showing cough/sneeze rows in 3a, so without these two an Ask
  // count would quietly disagree with the record the owner is looking at while answering —
  // the failure this list's docstring exists to prevent. Deploy rides the held CUL-557
  // ask-redeploy chain, never its own.
  'cough',
  'sneeze',
] as const
export type AskSymptomType = (typeof ASK_SYMPTOM_TYPES)[number]

export type Species = 'dog' | 'cat' | 'other'

/** B-010 timestamp confidence (G6). `witnessed` = a real instant; `estimated`/`window`
 *  = a discovered event whose stored `occurred_at` is the LATEST edge of a range, never
 *  an observation; null/absent = legacy/unknown. A recall answer must render anything
 *  that is not `witnessed` as a window/estimate, never a false-precise point. */
export type OccurredAtConfidence = 'witnessed' | 'estimated' | 'window'

/** WSAVA 5-point intake scale → ordinal score (0 refused .. 4 all). Ported byte-for-byte
 *  from lib/analytics.ts / detection.ts — the shared ordinal every intake surface uses. */
const INTAKE_SCORE: Record<string, number> = {
  refused: 0,
  picked: 1,
  some: 2,
  most: 3,
  all: 4,
}
/** "Finished" a meal = rated `most` or `all` (score ≥ FINISHED_SCORE). Shared definition. */
const FINISHED_SCORE = 3

/**
 * Minimum-sample floors — a faithful mirror of lib/analytics.ts ANALYTICS_FLOORS, which
 * in turn reuses the Signal's intake-baseline bar (detection.ts). ONE floor across the
 * product: "top protein off 3 meals is noise". Below a floor a tool returns
 * `NotEnoughData`, never a rank/rate. Keep in lockstep with analytics.ts.
 */
export const ASK_FLOORS = {
  /** Min rated, non-treat, non-free-fed meals before a finished-rate is honest. */
  minRatedMealsForIntakeRate: 4,
  /** Min identifiable samples (foods / proteins) before a ranking is non-noise. */
  minMealsForRanking: 4,
} as const

/**
 * Hard cap on how many events a scoped recall list may return (§6.1). This is the
 * structural guarantee that "no bulk tool exists": recentEvents can surface a bounded,
 * question-scoped slice, never the whole record. A request for more than this is
 * clamped — the record-wholesale job is the export track (B-041/B-089), and §7.4's
 * bulk-ask deflection points there.
 */
export const MAX_RECALL = 25

// ── The NotEnoughData sentinel (§5.2 floors; mirrors lib/analytics.ts) ────────────

/**
 * A typed "below the minimum-sample floor" result, returned in place of a rate/rank so
 * a thin dataset can never masquerade as a real finding. `samples` = qualifying samples
 * found; `needed` = the floor that wasn't met. The phrasing layer renders it as a
 * first-class honest answer ("only N logged — not enough to read that yet"), never a
 * guess and never an all-clear (absence ≠ wellness).
 */
export interface NotEnoughData {
  status: 'not_enough_data'
  samples: number
  needed: number
}

export function notEnoughData(samples: number, needed: number): NotEnoughData {
  return { status: 'not_enough_data', samples, needed }
}

export function isNotEnoughData(x: unknown): x is NotEnoughData {
  return (
    typeof x === 'object' &&
    x !== null &&
    !Array.isArray(x) &&
    (x as { status?: unknown }).status === 'not_enough_data'
  )
}

// ── The bounded window enum (§3.4; the rev-1 G-window rule, kept) ─────────────────
//
// Windows are parsed onto this CLOSED enum — never an arbitrary range that could mask
// acute worsening. Default unstated = 7d, and every answer STATES the window it used
// (the ResolvedWindow.label rides into the result of every windowed tool).

export type AskWindow = '7d' | '14d' | '30d' | 'all' | 'since_trial_start'
export const DEFAULT_WINDOW: AskWindow = '7d'
export const ASK_WINDOWS: readonly AskWindow[] = ['7d', '14d', '30d', 'all', 'since_trial_start']

const FIXED_WINDOW_DAYS: Record<'7d' | '14d' | '30d', number> = { '7d': 7, '14d': 14, '30d': 30 }

/**
 * A resolved window: a half-open [startMs, endMs) span, plus the equal-length PRIOR span
 * (for trend deltas) when one is meaningful, plus the owner-facing label the answer
 * states. Day-aligned on both edges (the B-084 lesson — a raw ms span straddles one
 * extra calendar day at a non-midnight `now`), matching lib/analytics.ts calendarWindow
 * so an Ask count over '7d' equals the Patterns "week" count for the same `now`.
 */
export interface ResolvedWindow {
  window: AskWindow
  /** Number of calendar days the current span covers; null for 'all' (unbounded past). */
  windowDays: number | null
  /** Inclusive UTC-day-aligned start; null for 'all' (no lower bound). */
  startMs: number | null
  /** Exclusive end = start of tomorrow (UTC-day-aligned), so today is fully included. */
  endMs: number
  /** Inclusive start of the immediately-preceding equal-length span; null when N/A. */
  priorStartMs: number | null
  /** Exclusive end of the prior span (== startMs); null when N/A. */
  priorEndMs: number | null
  /** Owner-facing phrase the answer states, e.g. "the last 7 days" / "all time". */
  label: string
}

/**
 * Resolve an `AskWindow` against `nowMs`, day-aligned (B-084). `since_trial_start` needs
 * the trial's start ms (from a diet_trials row); when it is absent/unparseable we fall
 * back to the default 7d window rather than inventing an unbounded span — the caller can
 * detect the fallback via the returned `window` field. 'all' has no lower bound and no
 * prior span.
 */
export function resolveWindow(
  window: AskWindow,
  nowMs: number,
  trialStartMs?: number | null,
  timezone?: string | null,
): ResolvedWindow {
  // Defense-in-depth (adversarial review, A3): coerce FIRST so an off-enum string a model
  // could emit ('90d', '6m') can never reach the FIXED_WINDOW_DAYS lookup and yield a NaN
  // span — which `inSpan` would read as an UNBOUNDED all-time window (masking acute
  // worsening — the exact §3.4 hazard). The bounded-enum guarantee is owned HERE, inside the
  // pure layer, exactly as `deleted_at` is owned by `liveEvents`, not delegated to the A4
  // caller. `window` is typed AskWindow, but the type is not a runtime guard.
  window = coerceWindow(window as string)
  const todayIndex = Math.floor(nowMs / MS_PER_DAY)
  const endMs = (todayIndex + 1) * MS_PER_DAY

  if (window === 'all') {
    return {
      window,
      windowDays: null,
      startMs: null,
      endMs,
      priorStartMs: null,
      priorEndMs: null,
      label: 'all time',
    }
  }

  // since_trial_start buckets by the OWNER'S midnight, not raw UTC like the fixed trailing
  // windows below — its day count IS the trial's "Day N". See resolveTrialWindow (B-539).
  if (window === 'since_trial_start') {
    return resolveTrialWindow(nowMs, trialStartMs, timezone ?? null)
  }

  const days = FIXED_WINDOW_DAYS[window]
  const startMs = (todayIndex - (days - 1)) * MS_PER_DAY
  return {
    window,
    windowDays: days,
    startMs,
    endMs,
    priorStartMs: (todayIndex - (2 * days - 1)) * MS_PER_DAY,
    priorEndMs: startMs,
    label: `the last ${days} days`,
  }
}

/**
 * The `since_trial_start` window, bucketed by the OWNER'S midnight (B-539) — the fifth
 * diet-trial day-math path, and the one B-421's guard originally missed. Kept SEPARATE from
 * the fixed trailing windows on purpose: those are UTC-day-aligned so an Ask '7d' count
 * equals the Patterns "week" (calendarWindow, the B-084 parity), but this window's day count
 * IS the trial's "Day N", which the card renders on the owner's LOCAL clock
 * (dietTrialStatus / getDietTrialProgress, §5.1 / B-421). A raw-UTC `Math.floor` here made
 * two independent errors on a device off UTC: `windowDays` disagreed with the card by ±1,
 * and the retrieval lower bound (UTC midnight of the start DATE) dropped the first hours of
 * the owner's trial day 1 east of UTC and reached into the pre-trial day west of it. So the
 * day indices come from the same zoned helpers dietTrialStatus uses, and the [startMs, endMs)
 * bounds are the owner's LOCAL midnights (zonedDayStartMs) — the retrieved events are exactly
 * those on local days [trial start … today].
 *
 * `trialStartMs` is midnight-UTC of a DATE column (index.ts parses `diet_trials.started_at`,
 * a DATE). Its calendar day is recovered as a day KEY and indexed verbatim through
 * zonedDayIndexOf — never `zonedDayIndex(trialStartMs, tz)`, which would read a behind-UTC
 * zone's PREVIOUS day off that UTC-midnight instant (the localDayIndexOf trap the card
 * already avoids). An absent/unparseable start falls back to the default window; a null zone
 * degrades to UTC (the shipped fallback — B-443 is what keeps a real zone in hand).
 */
function resolveTrialWindow(
  nowMs: number,
  trialStartMs: number | null | undefined,
  timezone: string | null,
): ResolvedWindow {
  if (trialStartMs == null || !Number.isFinite(trialStartMs)) {
    // No trial in hand → honestly fall back to the default window (the caller sees
    // window==='7d' and can phrase "the last 7 days" instead of a false trial span).
    return resolveWindow(DEFAULT_WINDOW, nowMs)
  }
  // The trial's start DATE, read in UTC (trialStartMs is that DATE at UTC midnight), then
  // indexed as a calendar day — zone-independent, the same value the card's start index has.
  const startKey = new Date(trialStartMs).toISOString().slice(0, 10)
  const startIndex = zonedDayIndexOf(startKey, timezone)
  if (startIndex === null) return resolveWindow(DEFAULT_WINDOW, nowMs)
  const todayIndex = zonedDayIndex(nowMs, timezone)
  return {
    window: 'since_trial_start',
    // Identical formula to dietTrialStatus.dayCounter over the same zoned indices, so Ask's
    // stated "since the diet trial started (N days)" and the card's "Day N" cannot diverge.
    windowDays: Math.max(1, todayIndex - startIndex + 1),
    startMs: zonedDayStartMs(startIndex, timezone),
    endMs: zonedDayStartMs(todayIndex + 1, timezone),
    // A "since the trial started" span has no natural equal-length prior period.
    priorStartMs: null,
    priorEndMs: null,
    label: 'since the diet trial started',
  }
}

/** Parse a caller-supplied window string onto the enum; anything unrecognised (incl.
 *  undefined) resolves to the default 7d — never an arbitrary range (§3.4). */
export function coerceWindow(raw: string | null | undefined): AskWindow {
  return (ASK_WINDOWS as readonly string[]).includes(raw ?? '') ? (raw as AskWindow) : DEFAULT_WINDOW
}

// ── Input row shapes (what the Edge Function fetches; what the tools consume) ─────
//
// Plain, DB-projection shapes — the pure cores never see a Supabase client. Every
// event-bearing row carries `deletedAt` so the tools enforce the soft-delete contract
// themselves (§5.2 / B-071) rather than trusting the caller.

/** A symptom / generic event reduced to what the count / recall cores need. */
export interface AskEventRow {
  id: string
  /** event_type string. */
  type: string
  /** ISO-8601 UTC. For a windowed/estimated event this is the LATEST edge (B-010). */
  occurredAt: string
  /** B-010 confidence (G6). Absent/null = legacy/unknown (rendered as a plain point). */
  occurredAtConfidence?: OccurredAtConfidence | null
  /** B-010 window edges, when confidence is 'window' — rendered as a range, never a point. */
  occurredAtEarliest?: string | null
  occurredAtLatest?: string | null
  /** events.notes free text (D2). Scoped-retrieval only — read by recall tools, NEVER
   *  by an aggregate (whose return type has no note field). */
  note?: string | null
  /** True iff this event has ≥1 photo attachment (the caller supplies the join result).
   *  Presence only — the bytes never enter this layer (§6.2 mode 1). */
  hasPhoto?: boolean
  /** Soft-delete tombstone; null = live. The tools filter on this FIRST (§5.2). */
  deletedAt: string | null
}

/** A meal/treat event reduced to what the food/protein/intake cores need. Mirrors
 *  lib/analytics.ts AnalyticsMeal + the scoped-retrieval note (D2) + the soft-delete
 *  tombstone. */
export interface AskMealRow {
  id: string
  occurredAt: string
  occurredAtConfidence?: OccurredAtConfidence | null
  foodItemId: string | null
  /** Display label "Brand Product", or null when the food isn't in the local cache. */
  foodLabel: string | null
  /** food_items.food_type: 'meal' | 'treat' | 'other' | null (unclassified/legacy). */
  foodType: string | null
  /** Raw primary_protein — canonicalized INSIDE the protein core, never before. */
  primaryProtein: string | null
  /** The food's full captured protein set (`food_items.proteins`, B-351). Read through
   *  `readProteinSet` inside the protein core, never before — that helper hoists the
   *  primary and applies the Class-A read key. Absent/empty degrades to the primary
   *  (mirrors lib/analytics.ts AnalyticsMeal / detection.ts MealEvent). */
  proteins?: string[] | null
  /** WSAVA rating string, or null when unrated. */
  intakeRating: string | null
  /** meals.notes free text (D2) — scoped-retrieval only. */
  note?: string | null
  hasPhoto?: boolean
  deletedAt: string | null
  /** A MIXED BOWL (CUL-2052): its foods. Then `foodItemId` and `primaryProtein` are null
   *  (T2) and `proteins` is the union. Its one rating is the bowl's: it counts toward the
   *  pet's intake, and toward NO food's or protein's finished rate (§5.4). */
  bowl?: { status: 'mix' | 'incomplete'; components: { foodItemId: string | null; foodLabel: string; foodType: string | null }[] } | null
}

/** A weight_check reading reduced for the trend core (mirrors lib/weight.ts WeightReading
 *  + the soft-delete tombstone, since deletedness lives on the parent event). */
export interface AskWeightRow {
  weightKg: number
  occurredAt: string
  /** When the entry was made: of two readings under a minute apart the later entry counts. */
  createdAt?: string
  deletedAt: string | null
}

/** A medication regimen (a `medications` row) reduced for the current-meds tool. */
export interface AskRegimenRow {
  id: string
  drugLabel: string
  /** The linked library drug (medication_items.id), or null for a free-text regimen. Used to
   *  attribute regimen-UNLINKED one-tap doses to their regimen by drug (the client's
   *  attributeDosesToRegimens item+window match, B-135) — NOT the regimen's own id. Optional so
   *  legacy fixtures compile; absent ⇒ only an explicit medication_id dose links to it. */
  medicationItemId?: string | null
  /**
   * The AUTHORITATIVE lifecycle field (`medications.status`: 'active' | 'ended') — the
   * same source of truth lib/medications.ts and the `idx_medications_active` index key
   * on. "Currently on this drug" is `status === 'active'`, NEVER a computed now ∈
   * [startedAt, endedAt] membership test: started_at/ended_at are DATE-only, so an
   * interval check drifts by the owner's UTC offset for hours around a state change.
   */
  status: string | null
  /** ISO/DATE start (a historical boundary marker; not used for the active test). */
  startedAt: string | null
  /** ISO/DATE end; null = still active. Fallback active signal when `status` is absent. */
  endedAt: string | null
  doseAmount: string | null
  deletedAt: string | null
}

/** A logged medication dose (a `medication` event + its administration child) reduced for
 *  the adherence / last-dose tool. */
export interface AskDoseRow {
  id: string
  medicationId: string | null
  /** The linked library drug (medication_administrations.medication_item_id), or null. This is
   *  how a regimen-UNLINKED one-tap dose (medicationId null — the dominant B-135 shape) is both
   *  NAMED (index.ts resolves drugLabel from the item) and attributed to a same-drug regimen.
   *  Optional so legacy fixtures compile; absent ⇒ ad-hoc with no drug identity to match. */
  medicationItemId?: string | null
  drugLabel: string | null
  occurredAt: string
  /** dose_adherence: 'given'|'partial'|'missed'|'refused'|null (null defaults to given). */
  adherence: string | null
  deletedAt: string | null
}

/** An active free-fed standing fact (a `free_choice` feeding_arrangement), reduced. */
export interface AskFeedingArrangementRow {
  id: string
  foodItemId: string | null
  foodLabel: string | null
  primaryProtein: string | null
  activeFrom: string | null
  activeUntil: string | null
  deletedAt: string | null
}

/**
 * A cached per-incident AI read (an `event_ai_analysis` row), reduced for the recall
 * tools (§6.2 mode 2). The OWNER-EDITABLE STRUCTURED FIELDS are authoritative; the
 * derived red flags come from THOSE fields, never the stale `visual_flags` cache the
 * client edit path deliberately does not refresh (the B-339/B-340 discipline). v1
 * relays cached reads only — a live read is A8.
 */
export interface AskCachedReadRow {
  eventId: string
  incidentType: string
  /** 'pending'|'completed'|'failed'|'uncertain'. */
  status: string
  /** Reversible soft-hide of the n=1 read; non-null = the owner dismissed it → not relayed. */
  dismissedAt: string | null
  /** Non-null = the owner edited a structured field (drives the calm "Edited" marker). */
  editedAt: string | null
  // ── owner-editable structured fields (authoritative) ──
  /** The two free-text columns: absent when the owner has not said yes to reading the record
   *  (CUL-3340), which means unread, never empty. */
  description?: string | null
  colour: string | null
  contents: string[] | null
  consistency: string | null
  bloodPresent: string | null // vomit_blood
  bilePresent: string | null // vomit_tristate
  foreignMaterialPresent: string | null // vomit_tristate
  foreignMaterialNote?: string | null
  // ── stool structured fields (migration 034) ──
  stoolConsistency: string | null
  stoolBloodPresent: string | null
  stoolMucusPresent: string | null
  // ── n=1 interpretive read (dismissible, not editable) ──
  recommendation: string | null
  /** The words the record shows for this read, resolved from the raw row (status, verdict,
   *  `tier` 079, `engine_flags` 075) by `tierWordsOf` when the row is mapped, as the dated
   *  correction is worded there too. Neither raw column is carried past that point, so no
   *  tier, verdict or stamp value can reach the model (spec §4, CUL-1512). */
  tierWords: string | null
  readText: string | null
  /** CUL-1406: the dated correction beside `readText`, already worded by lib/readCorrection.ts
   *  (label + body, the incident screen's words), or null. Relayed AFTER the stored words,
   *  never in place of them; it never changes the verdict. */
  readCorrection: string | null
}

// ── deleted_at contract (§5.2 / B-071) ────────────────────────────────────────────

/** Keep only live (non-soft-deleted) rows. Called FIRST by every tool that reads events,
 *  so the pure layer never counts / recalls a row the owner has removed — even if the
 *  caller forgot to pre-filter (the more-deleted-than-live fixture pins this). */
export function liveEvents<T extends { deletedAt: string | null }>(rows: T[]): T[] {
  return rows.filter((r) => r.deletedAt == null)
}

// ── G6 — honest "when" rendering (B-010) ──────────────────────────────────────────

/** A structured, phrasing-ready "when" for a recalled event. `isApproximate` is true for
 *  anything that is not a witnessed instant — the phrasing layer must render a window /
 *  "around" for those and NEVER a false-precise point (G6). */
export interface AskWhen {
  confidence: OccurredAtConfidence | 'unknown'
  /** The stored point (latest edge for a window) — safe to show ONLY when !isApproximate. */
  occurredAt: string
  earliest: string | null
  latest: string | null
  isApproximate: boolean
}

function toWhen(row: AskEventRow | AskMealRow): AskWhen {
  const confidence = ('occurredAtConfidence' in row ? row.occurredAtConfidence : null) ?? null
  const earliest = ('occurredAtEarliest' in row ? row.occurredAtEarliest : null) ?? null
  const latest = ('occurredAtLatest' in row ? row.occurredAtLatest : null) ?? null
  return {
    confidence: confidence ?? 'unknown',
    occurredAt: row.occurredAt,
    earliest,
    latest,
    // Witnessed (a real instant) OR legacy-null (backfilled point) render as a point;
    // estimated/window must render as a range/estimate.
    isApproximate: confidence === 'estimated' || confidence === 'window',
  }
}

// ══════════════════════════════════════════════════════════════════════════════════
// FAMILY 1 — Counts & frequency
// ══════════════════════════════════════════════════════════════════════════════════

export interface CountSymptomResult {
  kind: 'count_symptom'
  symptomType: string
  window: AskWindow
  windowLabel: string
  /** RAW event count in the window — NOT episode-collapsed, so it matches the History
   *  timeline the owner can scroll (G5; the computeSymptomCounts stance). Always honest,
   *  never floored: a count of 0 is a true fact (rendered "nothing logged", never "well"). */
  count: number
  /** Coverage denominator: distinct days in the window with ≥1 live event of ANY type. */
  loggedDays: number
  /** Total days the window spans (null for 'all' with no events → see spanDays). */
  windowDays: number | null
  /** For 'all': observed span in days (first live event → now); else == windowDays. */
  spanDays: number
}

/** Count live events of `symptomType` in the window, with the coverage denominator the
 *  provenance row states ("7 events · logging on N of M days"). `allEvents` is the pet's
 *  full live event stream (any type) — used only to compute logged-day coverage. */
export function countSymptom(
  allEvents: AskEventRow[],
  params: { symptomType: string; window: AskWindow; nowMs: number; trialStartMs?: number | null; timezone?: string | null },
): CountSymptomResult {
  const w = resolveWindow(params.window, params.nowMs, params.trialStartMs, params.timezone)
  const live = liveEvents(allEvents)
  const inWindow = live.filter((e) => inSpan(e.occurredAt, w))
  const count = inWindow.filter((e) => e.type === params.symptomType).length
  const loggedDays = new Set(inWindow.map((e) => utcDayIndex(e.occurredAt)).filter((d) => d != null)).size
  const spanDays = w.windowDays ?? observedSpanDays(live, params.nowMs)
  return {
    kind: 'count_symptom',
    symptomType: params.symptomType,
    window: w.window,
    windowLabel: w.label,
    count,
    loggedDays,
    windowDays: w.windowDays,
    spanDays,
  }
}

export interface SymptomTrendResult {
  kind: 'symptom_trend'
  symptomType: string
  window: AskWindow
  windowLabel: string
  /** Raw count in the current span (G5 parity with computeSymptomCounts.current). */
  current: number
  /** Raw count in the equal-length prior span; null when the window has no prior ('all',
   *  'since_trial_start'). */
  prior: number | null
  /** current − prior; null when prior is null. */
  delta: number | null
  /** Descriptive direction only. 'up' = MORE symptoms than the prior span. This tool NEVER
   *  mints a safety verdict — whether a rise carries the safety register is A4's G4 job,
   *  which reuses detector ④'s shared `isWorsening` so Ask and the Signal cannot disagree
   *  about "worsening". Here it is a bare, honest count comparison. */
  direction: 'up' | 'down' | 'flat' | null
}

/** Current-vs-prior symptom counts over the window (G5 parity with computeSymptomCounts). */
export function symptomTrend(
  events: AskEventRow[],
  params: { symptomType: string; window: AskWindow; nowMs: number; trialStartMs?: number | null; timezone?: string | null },
): SymptomTrendResult {
  const w = resolveWindow(params.window, params.nowMs, params.trialStartMs, params.timezone)
  const live = liveEvents(events).filter((e) => e.type === params.symptomType)
  const current = live.filter((e) => inSpan(e.occurredAt, w)).length
  let prior: number | null = null
  let delta: number | null = null
  let direction: SymptomTrendResult['direction'] = null
  if (w.priorStartMs != null && w.priorEndMs != null) {
    prior = live.filter((e) => inRange(e.occurredAt, w.priorStartMs as number, w.priorEndMs as number)).length
    delta = current - prior
    direction = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'
  }
  return {
    kind: 'symptom_trend',
    symptomType: params.symptomType,
    window: w.window,
    windowLabel: w.label,
    current,
    prior,
    delta,
    direction,
  }
}

/** Named local-day bands (the owner-facing buckets for a time-of-day distribution). */
export const TIME_OF_DAY_BANDS = [
  { key: 'overnight', label: 'overnight (12–6am)', startHour: 0, endHour: 6 },
  { key: 'morning', label: 'morning (6am–12pm)', startHour: 6, endHour: 12 },
  { key: 'afternoon', label: 'afternoon (12–6pm)', startHour: 12, endHour: 18 },
  { key: 'evening', label: 'evening (6pm–12am)', startHour: 18, endHour: 24 },
] as const
export type TimeOfDayBandKey = (typeof TIME_OF_DAY_BANDS)[number]['key']

export interface TimeOfDayResult {
  kind: 'time_of_day'
  symptomType: string
  window: AskWindow
  windowLabel: string
  /** False when the timezone is absent/invalid — a clock-time answer would be a guess, so
   *  the tool is SILENT (mirrors detection ⑥ §4.2: never guess UTC). */
  available: boolean
  /** Per-band counts of WITNESSED events (the denominator below); [] when unavailable. */
  byBand: { key: TimeOfDayBandKey; label: string; count: number }[]
  /** Witnessed, clock-placeable events (the denominator). A discovered/windowed onset has
   *  no honest clock time and is excluded from BOTH numerator and denominator. */
  eligibleCount: number
  /** In-window events excluded because their time is estimated/windowed/unknown (honesty
   *  context: "M of these couldn't be placed on the clock"). */
  excludedCount: number
}

/**
 * Descriptive distribution of a symptom across the pet's LOCAL-day bands. This RELAYS a
 * count distribution — it never mints the statistical "cluster" the Signal's detector ⑥
 * fires (that's the engine's job; Ask relays, never escalates). Witnessed-only (a
 * discovered onset can't be placed on the clock), timezone-required (absent/invalid ⇒
 * unavailable, never a guessed UTC hour).
 */
export function timeOfDay(
  events: AskEventRow[],
  params: {
    symptomType: string
    window: AskWindow
    nowMs: number
    timezone?: string | null
    trialStartMs?: number | null
  },
): TimeOfDayResult {
  const w = resolveWindow(params.window, params.nowMs, params.trialStartMs, params.timezone)
  const base: TimeOfDayResult = {
    kind: 'time_of_day',
    symptomType: params.symptomType,
    window: w.window,
    windowLabel: w.label,
    available: false,
    byBand: [],
    eligibleCount: 0,
    excludedCount: 0,
  }
  const tz = params.timezone
  // §4.2 — no timezone, or an invalid IANA zone, ⇒ silent. Probe the zone once on `now`.
  if (!tz || localHourOfDay(params.nowMs, tz) === null) return base

  const inWindow = liveEvents(events).filter(
    (e) => e.type === params.symptomType && inSpan(e.occurredAt, w),
  )
  const counts: Record<TimeOfDayBandKey, number> = {
    overnight: 0,
    morning: 0,
    afternoon: 0,
    evening: 0,
  }
  let eligible = 0
  let excluded = 0
  for (const e of inWindow) {
    // Only a witnessed instant can be placed on the clock (G6): estimated/window/unknown
    // are excluded from BOTH numerator and denominator.
    if ((e.occurredAtConfidence ?? null) !== 'witnessed') {
      excluded += 1
      continue
    }
    const ms = Date.parse(e.occurredAt)
    if (!Number.isFinite(ms)) {
      excluded += 1
      continue
    }
    const h = localHourOfDay(ms, tz)
    if (h === null) {
      excluded += 1
      continue
    }
    const band = TIME_OF_DAY_BANDS.find((b) => h >= b.startHour && h < b.endHour)
    if (!band) {
      excluded += 1
      continue
    }
    counts[band.key] += 1
    eligible += 1
  }
  return {
    ...base,
    available: true,
    byBand: TIME_OF_DAY_BANDS.map((b) => ({ key: b.key, label: b.label, count: counts[b.key] })),
    eligibleCount: eligible,
    excludedCount: excluded,
  }
}

// ══════════════════════════════════════════════════════════════════════════════════
// FAMILY 2 — Recall (SCOPED RETRIEVAL, the D2 boundary §6.1)
// ══════════════════════════════════════════════════════════════════════════════════
//
// These are the ONLY tools whose return types carry a `note` and a cached-read
// projection. They return the events the QUESTION picked — one event (recallEvent /
// lastSymptom) or a bounded, hard-capped slice (recentEvents) — never the record
// wholesale. AC-11 pins the scoping: recalling one event surfaces only THAT event's
// note/read; no other event's note appears in the output.

/** A single recalled event's scoped detail (§6.1). Carries the note + the override-aware
 *  cached read for THIS event only. */
export interface RecalledEvent {
  id: string
  type: string
  when: AskWhen
  /** The event's own free-text note (D2), or null for none. Scoped to this event only.
   *  ABSENT when the owner has not said yes to reading the record (CUL-3340): unread, not empty. */
  note?: string | null
  hasPhoto: boolean
  /** The override-aware cached AI read for this event, or null when no read row exists. A
   *  DISMISSED read still projects (its structured facts / present-only flags remain a
   *  recountable fact — dismissal must never hide a present red flag); only its n=1
   *  interpretive text is nulled (see projectCachedRead). */
  cachedRead: ProjectedRead | null
}

export interface RecallEventResult {
  kind: 'recall_event'
  /** The matched event, or null when no LIVE event matches the id (never a reassurance). */
  event: RecalledEvent | null
}

/**
 * Recall ONE event by id, with its scoped note + cached read (§6.1). The join of reads is
 * passed in; we match the read to THIS event only. A soft-deleted or unknown id ⇒
 * `event: null` — "that isn't in the record", never a wellness verdict.
 */
export function recallEvent(
  events: AskEventRow[],
  reads: AskCachedReadRow[],
  params: { eventId: string },
): RecallEventResult {
  const row = liveEvents(events).find((e) => e.id === params.eventId)
  if (!row) return { kind: 'recall_event', event: null }
  return { kind: 'recall_event', event: toRecalledEvent(row, reads) }
}

export interface RecentEventsResult {
  kind: 'recent_events'
  window: AskWindow
  windowLabel: string
  /** The scoped slice, newest first, capped at min(limit, MAX_RECALL) — the structural
   *  "no bulk tool" guarantee (§6.1). Each entry carries its own note/read; none carries
   *  any other event's. */
  events: RecalledEvent[]
  /** How many live events matched before the cap (so the answer can say "showing N of M"). */
  matched: number
  /** True when `matched` exceeded the cap — the answer points at the vet report / export for
   *  the whole record (§7.4), never dumps it. */
  truncated: boolean
}

/**
 * Recall a bounded, newest-first slice of events (optionally of one type) in a window,
 * each with its scoped note + cached read (§6.1). Hard-capped at MAX_RECALL — there is
 * no path here to serialize the record. This is the closest tool to a "list", and its cap
 * is what keeps it a scoped recall rather than a bulk export.
 */
export function recentEvents(
  events: AskEventRow[],
  reads: AskCachedReadRow[],
  params: {
    window: AskWindow
    nowMs: number
    type?: string | null
    limit?: number
    trialStartMs?: number | null
    timezone?: string | null
  },
): RecentEventsResult {
  const w = resolveWindow(params.window, params.nowMs, params.trialStartMs, params.timezone)
  // Number.isInteger guards NaN/Infinity/floats (which `??` lets through) → default cap.
  const requested = Number.isInteger(params.limit) ? (params.limit as number) : MAX_RECALL
  const cap = Math.max(1, Math.min(requested, MAX_RECALL))
  const matches = liveEvents(events)
    .filter((e) => inSpan(e.occurredAt, w))
    .filter((e) => (params.type ? e.type === params.type : true))
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
  const slice = matches.slice(0, cap).map((e) => toRecalledEvent(e, reads))
  return {
    kind: 'recent_events',
    window: w.window,
    windowLabel: w.label,
    events: slice,
    matched: matches.length,
    truncated: matches.length > cap,
  }
}

export interface LastSymptomResult {
  kind: 'last_symptom'
  symptomType: string
  /** The most recent live event of this type (any time — recall is not window-bound), or
   *  null when none is logged. Null is "nothing logged", NEVER "she's well" (G2). */
  event: RecalledEvent | null
}

/** Recall the single most recent live event of a type, with its scoped detail. */
export function lastSymptom(
  events: AskEventRow[],
  reads: AskCachedReadRow[],
  params: { symptomType: string },
): LastSymptomResult {
  const row = liveEvents(events)
    .filter((e) => e.type === params.symptomType)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0]
  return {
    kind: 'last_symptom',
    symptomType: params.symptomType,
    event: row ? toRecalledEvent(row, reads) : null,
  }
}

/** Build a scoped RecalledEvent from a row + the reads join, matching the read to THIS
 *  event only (the scoped-retrieval guarantee — no other event's note/read leaks in). */
function toRecalledEvent(row: AskEventRow, reads: AskCachedReadRow[]): RecalledEvent {
  const read = reads.find((r) => r.eventId === row.id) ?? null
  return {
    id: row.id,
    type: row.type,
    when: toWhen(row),
    note: row.note,
    hasPhoto: row.hasPhoto ?? false,
    cachedRead: read ? projectCachedRead(read) : null,
  }
}

// ── Cached-read projection (§6.2 mode 2, override-aware) ──────────────────────────

/** Present-only derived visual red flags (§7 / clinical-guardrails). Derived from the
 *  OWNER-EDITABLE structured fields, never the stale visual_flags cache — so an owner
 *  override that clears a field clears the flag by construction (B-339/B-340). */
export type DerivedFlag = 'blood' | 'foreign_material' | 'stool_blood'

/**
 * The override-aware projection of a cached read that a recall answer may relay. Carries
 * the owner-editable structured fields (authoritative) + the dismissible n=1 read text,
 * and the PRESENT-ONLY derived red flags. NEVER carries the raw visual_flags array. A
 * relayed read may escalate on the PRESENCE of a red flag; it must never let the phrasing
 * layer reassure on ABSENCE (that asymmetry is enforced in A4's validator — this layer
 * simply omits any "all clear" affordance: an empty `flags` is "nothing was flagged in
 * this one", never "she's fine").
 */
export interface ProjectedRead {
  incidentType: string
  status: string
  edited: boolean
  /** Owner-facing plain-language description (editable), or null. Absent = unread (CUL-3340). */
  description?: string | null
  /** Present-only red flags derived from the structured fields (never visual_flags). */
  flags: DerivedFlag[]
  /** The dismissible n=1 read text, or null when dismissed / absent. Relayed verbatim; the
   *  validator gates the surrounding sentence. */
  readText: string | null
  /** The words the owner's record shows for this read, quoted from the one tier-word map
   *  (`lib/incidentTierWords.ts`, resolved by `tierDisplayOf` exactly as the record does), or
   *  null when no words stand (dismissed, no verdict, or a quiet verdict on a read that did
   *  not finish). The raw `tier` / `recommendation` values never reach the model (spec §4):
   *  the system prompt defines each of these phrases in one line instead. */
  tierWords: string | null
  /** The structured clinical fields, passed through for a factual recount (all owner-
   *  editable / authoritative). Only non-null fields are meaningful. */
  fields: {
    colour: string | null
    contents: string[] | null
    consistency: string | null
    bloodPresent: string | null
    bilePresent: string | null
    foreignMaterialPresent: string | null
    /** Absent = unread (CUL-3340); the flag beside it always travels. */
    foreignMaterialNote?: string | null
    stoolConsistency: string | null
    stoolBloodPresent: string | null
    stoolMucusPresent: string | null
  }
}

/** Present-only flag derivation (mirrors detection.ts deriveIncidentFlags + the report's
 *  unionPresentFlags): only an affirmative value is a flag; every other value — including
 *  'unsure' and null — is NOT (absence is never manufactured, §9). */
export function derivePresentFlags(read: AskCachedReadRow): DerivedFlag[] {
  const flags: DerivedFlag[] = []
  if (read.bloodPresent === 'fresh_red' || read.bloodPresent === 'coffee_ground') flags.push('blood')
  if (read.foreignMaterialPresent === 'yes') flags.push('foreign_material')
  if (read.stoolBloodPresent === 'yes') flags.push('stool_blood')
  return flags
}

/** The record's words for a read: the same resolver the record asks (`tierLabelOf`, which
 *  `incidentReadLabel` delegates to), handed the raw row's own columns (status, tier, verdict,
 *  stamp, and since CUL-2668 the reasons: the structured sign columns, `contextual_flags` and
 *  `visual_flags`), so Ask can never name a read differently from the screen it links to. Takes
 *  the DB row as it is, so nothing here rebuilds a stamp-shaped object (the one-writer guard,
 *  engineStamps.guard.test.ts).
 *
 *  THE CAT FLOOR (adversarial pass 1, B1): the record re-checks a cat's live meals and adds the
 *  floor when none in 24 h was rated Most or All (`catNoGoodMeal24h`). Ask holds no live meal
 *  read here, and an EN-7 stool read's cat intake reason is stored only as `concurrent_vomiting`,
 *  so for every species but a dog (an unknown one included) a deferential call today is raised
 *  to the floor here: the check can only add the floor, never remove it. Louder than the record
 *  for a cat that has since eaten; never quieter.
 *
 *  STATED GAP, LOUD ONLY: Ask reads no raw model payload, so it cannot see which sign columns
 *  the OWNER changed (the record's `ownerEdited` diff). A photo flag the owner cleared therefore
 *  still reads as the floor here while the record says the deferential words: louder, never
 *  quieter. A reason column missing from the row is the floor too (lib/incidentAskWords.ts). */
export function tierWordsOf(row: TierRow & AskReasonRow, species?: string | null): string | null {
  const label = tierLabelOf(row)
  // Only a deferential call today can be raised by the cat check: an earlier-rule "Worth a call"
  // keeps the words the record gives it without a live meal read.
  return label === DEFERENTIAL_ASK.label && species !== 'dog' ? FLOOR_ASK.label : label
}

/** Project a cached read into the relayable, override-aware shape. A dismissed read hides
 *  its n=1 interpretive text (soft-delete rule) but its structured facts remain recountable;
 *  a non-completed read carries no structured facts yet. */
export function projectCachedRead(read: AskCachedReadRow): ProjectedRead {
  const dismissed = read.dismissedAt != null
  return {
    incidentType: read.incidentType,
    status: read.status,
    edited: read.editedAt != null,
    description: read.description,
    flags: derivePresentFlags(read),
    // The n=1 read (recommendation/read_text) is dismissible; hide it when dismissed.
    // CUL-1406: a dated correction travels INSIDE the read's words, after them, as one string,
    // so no relay (the photo-read line, recall_event, recent_events, last_symptom) can carry
    // the stored words without their correction or the correction without the words.
    readText: dismissed || !read.readText
      ? null
      : read.readCorrection ? `${read.readText} ${read.readCorrection}` : read.readText,
    tierWords: dismissed ? null : read.tierWords,
    fields: {
      colour: read.colour,
      contents: read.contents,
      consistency: read.consistency,
      bloodPresent: read.bloodPresent,
      bilePresent: read.bilePresent,
      foreignMaterialPresent: read.foreignMaterialPresent,
      foreignMaterialNote: read.foreignMaterialNote,
      stoolConsistency: read.stoolConsistency,
      stoolBloodPresent: read.stoolBloodPresent,
      stoolMucusPresent: read.stoolMucusPresent,
    },
  }
}

// ── Photo presence (§6.2 mode 1) ──────────────────────────────────────────────────

export interface PhotoPresenceResult {
  kind: 'photo_presence'
  window: AskWindow
  windowLabel: string
  /** Count of live events WITH a photo, and the dates — presence only; the bytes never
   *  enter this layer. The tap-through opens the event where the photo lives. */
  count: number
  eventIds: string[]
}

/** Which events in a window carry a photo (presence + references only, §6.2 mode 1). */
export function photoPresence(
  events: AskEventRow[],
  params: { window: AskWindow; nowMs: number; type?: string | null; trialStartMs?: number | null; timezone?: string | null },
): PhotoPresenceResult {
  const w = resolveWindow(params.window, params.nowMs, params.trialStartMs, params.timezone)
  const withPhoto = liveEvents(events)
    .filter((e) => inSpan(e.occurredAt, w))
    .filter((e) => (params.type ? e.type === params.type : true))
    .filter((e) => e.hasPhoto === true)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
  return {
    kind: 'photo_presence',
    window: w.window,
    windowLabel: w.label,
    count: withPhoto.length,
    eventIds: withPhoto.map((e) => e.id),
  }
}

// ══════════════════════════════════════════════════════════════════════════════════
// FAMILY 3 — Rates & trends (ported from lib/analytics.ts for G5 parity)
// ══════════════════════════════════════════════════════════════════════════════════

export interface IntakeSummaryResult {
  kind: 'intake_summary'
  window: AskWindow
  windowLabel: string
  /** finishedMeals / ratedMeals in [0,1]. */
  rate: number
  finishedMeals: number
  /** Denominator: rated, non-treat, non-free-fed meals (§11 #1 / #6). */
  ratedMeals: number
  /** How many rated non-treat meals were excluded because the food is free-fed. */
  freeFedExcluded: number
  /** §11 #6 caveat — set when ≥1 free-fed meal was excluded: intake wasn't directly observed. */
  intakeNotDirectlyObserved: boolean
}

/**
 * Share of MEALS the pet finished (most/all) in the window — a faithful port of
 * lib/analytics.ts computeIntakeRate. Denominator is rated, non-treat (§11 #1 — a treat's
 * ceiling rate masks a meal refusal), non-free-fed (§11 #6 — a free-fed bowl's intake
 * isn't directly observed) meals. Below the floor ⇒ NotEnoughData (never a rate off 1–2
 * meals; a food a pet is starting to refuse must not read as a low "preference").
 */
export function intakeSummary(
  meals: AskMealRow[],
  params: { window: AskWindow; nowMs: number; freeFedFoodIds: ReadonlySet<string>; trialStartMs?: number | null; timezone?: string | null },
): IntakeSummaryResult | NotEnoughData {
  const w = resolveWindow(params.window, params.nowMs, params.trialStartMs, params.timezone)
  const inWindow = liveEvents(meals).filter((m) => inSpan(m.occurredAt, w))
  const ratedNonTreat = inWindow.filter((m) => m.foodType !== 'treat' && m.intakeRating != null)
  const freeFedExcluded = ratedNonTreat.filter((m) => isFreeFedMeal(m, params.freeFedFoodIds)).length
  const denominator = ratedNonTreat.filter((m) => !isFreeFedMeal(m, params.freeFedFoodIds))

  if (denominator.length < ASK_FLOORS.minRatedMealsForIntakeRate) {
    return notEnoughData(denominator.length, ASK_FLOORS.minRatedMealsForIntakeRate)
  }
  const finished = denominator.filter(isFinishedMeal).length
  return {
    kind: 'intake_summary',
    window: w.window,
    windowLabel: w.label,
    rate: finished / denominator.length,
    finishedMeals: finished,
    ratedMeals: denominator.length,
    freeFedExcluded,
    intakeNotDirectlyObserved: freeFedExcluded > 0,
  }
}

/** One window's finished-rate, with its honest numerator/denominator. */
export interface IntakeWindowRate {
  /** finishedMeals / ratedMeals in [0,1]. */
  rate: number
  finishedMeals: number
  /** Rated, non-treat, non-free-fed meals (§11 #1 / #6) — the same denominator as
   *  intakeSummary, so the two tools can never disagree about one window's rate (G5). */
  ratedMeals: number
}

export interface IntakeTrendResult {
  kind: 'intake_trend'
  window: AskWindow
  windowLabel: string
  /** The current window's rate. Floors guaranteed met (below-floor returns NotEnoughData). */
  current: IntakeWindowRate
  /** The equal-length prior window's rate, or null when the window has no prior span
   *  ('all' / 'since_trial_start') OR the prior window is below the rated-meal floor —
   *  a comparison is never fabricated off 1–3 prior meals (§5.2). */
  prior: IntakeWindowRate | null
  /** Qualifying rated meals found in the prior span even when below the floor (the honest
   *  "only N rated meals logged before this window — not enough to compare" denominator).
   *  Null when the window has no prior span at all. */
  priorRatedMeals: number | null
  /** current.rate − prior.rate; null when prior is null. */
  delta: number | null
  /** Descriptive direction of the FINISHED-RATE. 'down' = the pet is finishing a smaller
   *  share of meals than the prior window — the CONCERN direction (inverted from
   *  symptomTrend, where 'up' is the concern). This tool NEVER mints a safety verdict:
   *  the deterministic engine (detectIntakeDecline) remains the only escalation minter and
   *  its finding still leads every answer via safetyLead (§7.2). What this tool adds is
   *  VISIBILITY (B-382): the planner can now SEE a falling finished-rate and phrase it in
   *  the calm health register (route toward the vet, never "picky" — G7), instead of the
   *  decline being structurally invisible to every Ask answer.
   *
   *  TWO REGISTER RULES the adversarial pass (2026-08-02) made explicit, enforced at the
   *  tool description + validator (this field stays a bare fact):
   *  • 'flat'/'up' is NEVER good news. A rate that stayed at or near zero is a standing
   *    concern the trend cannot see — detectIntakeDecline is a RELATIVE detector, so a
   *    diet refused from day 1 fires nothing and safetyLead is null (the B-494 shape).
   *    "No drop" over a 0-of-19 record is reassurance-on-absence-of-a-delta.
   *  • The direction compares RATED meals only. A rating-density collapse (meals fed but
   *    left unrated) can read as 'up'; the unrated counts below are the C5-style
   *    DISCLOSURE that keeps that honest, and they render structurally in the provenance. */
  direction: 'down' | 'up' | 'flat' | null
  /** Non-treat, non-free-fed meals in the CURRENT span logged WITHOUT a rating — meals the
   *  direction cannot see. Disclosed beside the verdict (the C5 lesson: logging density is
   *  disclosed, never silently absorbed), so "4 of 4 finished" over 12 fed meals cannot
   *  read as a clean improvement. */
  currentUnratedMeals: number
  /** Same for the prior span; null when the window has no prior span. */
  priorUnratedMeals: number | null
  /** Rated non-treat meals excluded across BOTH spans because the food is free-fed. */
  freeFedExcluded: number
  /** §11 #6 caveat — set when ≥1 free-fed meal was excluded from either span. */
  intakeNotDirectlyObserved: boolean
}

/**
 * Finished-rate this window vs the equal-length prior window (B-382, closed 2026-08-02).
 * The structural gap this closes: intakeSummary returns a single-window rate and
 * symptomTrend only accepts ASK_SYMPTOM_TYPES, so a FALLING finished-rate could not be
 * surfaced by any tool — the copy layer banned "picky" but the planner literally could not
 * see the decline (adversarial pass A7, counterexample (c): the declining-intake cat asked
 * "what does she prefer?"). Same qualifying-meal rules as intakeSummary in BOTH windows
 * (rated, non-treat §11 #1, non-free-fed §11 #6), same floor on each window's denominator
 * — the current window below floor returns NotEnoughData; a below-floor PRIOR window
 * yields a current-only result (prior: null, priorRatedMeals honest), never a rate off
 * 1–3 meals.
 *
 * Register contract (G4-adjacent): the direction is a bare, honest rate comparison —
 * deliberately the same descriptive-only shape as symptomTrend, because Ask relays and
 * never mints (§7.2). The engine's intake_decline detector (a different, richer metric:
 * per-day score means vs an established baseline + refused-normal-food) stays the ONLY
 * safety minter and structurally leads via safetyLead when live; A4's tool description +
 * system prompt route a 'down' here to the calm health register. The two cannot contradict:
 * the engine states the verdict, this states the counts.
 */
export function intakeTrend(
  meals: AskMealRow[],
  params: { window: AskWindow; nowMs: number; freeFedFoodIds: ReadonlySet<string>; trialStartMs?: number | null; timezone?: string | null },
): IntakeTrendResult | NotEnoughData {
  const w = resolveWindow(params.window, params.nowMs, params.trialStartMs, params.timezone)
  const live = liveEvents(meals)
  const ratedNonTreat = (rows: AskMealRow[]) => rows.filter((m) => m.foodType !== 'treat' && m.intakeRating != null)
  // Meals the direction cannot see: non-treat, non-free-fed, logged WITHOUT a rating —
  // i.e. the meals that WOULD have qualified had they been rated. Disclosed, never
  // absorbed (the C5 lesson): a rating-density collapse must not masquerade as 'up'.
  const unratedNonTreat = (rows: AskMealRow[]) =>
    rows.filter(
      (m) => m.foodType !== 'treat' && m.intakeRating == null && !isFreeFedMeal(m, params.freeFedFoodIds),
    ).length

  const currentSpan = live.filter((m) => inSpan(m.occurredAt, w))
  const currentAll = ratedNonTreat(currentSpan)
  const currentUnratedMeals = unratedNonTreat(currentSpan)
  const currentFreeFed = currentAll.filter((m) => isFreeFedMeal(m, params.freeFedFoodIds)).length
  const current = currentAll.filter((m) => !isFreeFedMeal(m, params.freeFedFoodIds))
  if (current.length < ASK_FLOORS.minRatedMealsForIntakeRate) {
    return notEnoughData(current.length, ASK_FLOORS.minRatedMealsForIntakeRate)
  }

  let prior: IntakeWindowRate | null = null
  let priorRatedMeals: number | null = null
  let priorUnratedMeals: number | null = null
  let priorFreeFed = 0
  if (w.priorStartMs != null && w.priorEndMs != null) {
    const priorSpan = live.filter((m) => inRange(m.occurredAt, w.priorStartMs as number, w.priorEndMs as number))
    const priorAll = ratedNonTreat(priorSpan)
    priorUnratedMeals = unratedNonTreat(priorSpan)
    priorFreeFed = priorAll.filter((m) => isFreeFedMeal(m, params.freeFedFoodIds)).length
    const priorQualifying = priorAll.filter((m) => !isFreeFedMeal(m, params.freeFedFoodIds))
    priorRatedMeals = priorQualifying.length
    if (priorQualifying.length >= ASK_FLOORS.minRatedMealsForIntakeRate) {
      const finished = priorQualifying.filter(isFinishedMeal).length
      prior = { rate: finished / priorQualifying.length, finishedMeals: finished, ratedMeals: priorQualifying.length }
    }
  }

  const currentFinished = current.filter(isFinishedMeal).length
  const currentRate: IntakeWindowRate = {
    rate: currentFinished / current.length,
    finishedMeals: currentFinished,
    ratedMeals: current.length,
  }
  const delta = prior ? currentRate.rate - prior.rate : null
  const direction: IntakeTrendResult['direction'] =
    delta == null ? null : delta < 0 ? 'down' : delta > 0 ? 'up' : 'flat'
  const freeFedExcluded = currentFreeFed + priorFreeFed
  return {
    kind: 'intake_trend',
    window: w.window,
    windowLabel: w.label,
    current: currentRate,
    prior,
    priorRatedMeals,
    delta,
    direction,
    currentUnratedMeals,
    priorUnratedMeals,
    freeFedExcluded,
    intakeNotDirectlyObserved: freeFedExcluded > 0,
  }
}

export interface RankedFoodEntry {
  foodItemId: string
  label: string
  foodType: string | null
  count: number
  shareOfDiet: number
  /** null below the floor, fully free-fed, OR a treat (ceiling rate nulled at the source
   *  so no consumer can render "treats 100% finished → loved", §11 #1). */
  finishedRate: number | null
  ratedMeals: number
  isTreat: boolean
  /** Of `count`, the feedings that were mixed bowls (CUL-2052): counted as feedings of
   *  this food, never in its finished rate. Absent when none. */
  inMixedBowls?: number
}

export interface TopFoodsResult {
  kind: 'top_foods'
  window: AskWindow
  windowLabel: string
  foods: RankedFoodEntry[]
}

/**
 * Most-LOGGED foods in the window, ranked by meal count — a faithful port of
 * lib/analytics.ts computeTopFoods (incl. the B-115 exact-timestamp same-treat re-log
 * collapse and the treat-if-ANY ceiling-safe rule). Floored on identifiable foods
 * (§11 #5). Positive framing only — this is "what's fed most", never a preference verdict.
 */
export function topFoods(
  meals: AskMealRow[],
  params: {
    window: AskWindow
    nowMs: number
    freeFedFoodIds?: ReadonlySet<string>
    limit?: number
    trialStartMs?: number | null
    timezone?: string | null
  },
): TopFoodsResult | NotEnoughData {
  const w = resolveWindow(params.window, params.nowMs, params.trialStartMs, params.timezone)
  const limit = params.limit ?? 5
  const freeFed = params.freeFedFoodIds ?? new Set<string>()
  const inWindow = liveEvents(meals).filter((m) => inSpan(m.occurredAt, w))
  // A MIXED BOWL (CUL-2052) is a feeding of each of its foods: it counts toward each
  // component's tally (so a food mostly fed mixed is not missing from "what's fed most")
  // and toward NONE of their finished rates, because one bowl rating says nothing about
  // either food (§5.4). The candidate set counts each bowl once.
  const live = collapseTreatRelogs(inWindow)
  // Every bowl is a feeding, even one whose foods were all purged since: it stays in the
  // total, so a deleted food never shrinks what the window says was fed.
  const candidates = live.filter((m) => m.bowl || (m.foodItemId !== null && !!m.foodLabel))
  if (candidates.length < ASK_FLOORS.minMealsForRanking) {
    return notEnoughData(candidates.length, ASK_FLOORS.minMealsForRanking)
  }
  const byFood = new Map<string, { label: string; foodType: string | null; feedings: AskMealRow[]; plain: AskMealRow[]; mixed: number }>()
  const entry = (id: string, label: string, foodType: string | null) => {
    const held = byFood.get(id)
    if (held) return held
    const fresh = { label, foodType, feedings: [] as AskMealRow[], plain: [] as AskMealRow[], mixed: 0 }
    byFood.set(id, fresh)
    return fresh
  }
  for (const m of candidates) {
    if (m.bowl) {
      for (const c of m.bowl.components) {
        if (!c.foodItemId) continue
        const e = entry(c.foodItemId, c.foodLabel, c.foodType)
        e.feedings.push({ ...m, foodType: c.foodType })
        e.mixed += 1
      }
      continue
    }
    const e = entry(m.foodItemId as string, m.foodLabel as string, m.foodType)
    e.feedings.push(m)
    e.plain.push(m)
  }
  const total = candidates.length
  const ranked: RankedFoodEntry[] = []
  for (const [id, group] of byFood) {
    const isTreat = group.feedings.some((m) => m.foodType === 'treat')
    const fr = itemFinishedRate(group.plain, freeFed)
    ranked.push({
      foodItemId: id,
      label: group.label,
      foodType: group.foodType,
      count: group.feedings.length,
      shareOfDiet: group.feedings.length / total,
      finishedRate: isTreat ? null : fr.rate,
      ratedMeals: fr.ratedMeals,
      isTreat,
      ...(group.mixed > 0 ? { inMixedBowls: group.mixed } : {}),
    })
  }
  ranked.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  return { kind: 'top_foods', window: w.window, windowLabel: w.label, foods: ranked.slice(0, limit) }
}

export interface RankedProteinEntry {
  protein: string
  /** Total protein-EXPOSURE feedings (meals + treats) CONTAINING this protein in the
   *  window — set membership, so a feeding with several proteins counts toward each. */
  count: number
  /** count / total protein-identified feedings, [0,1]. Post-B-351 a feeding can contain
   *  several proteins, so these shares NO LONGER SUM TO 1 across the ranking — each is an
   *  independent "how much of what was logged had this in it" (the honest reading of a
   *  set; mirrors lib/analytics.ts RankedProtein). */
  shareOfDiet: number
  finishedRate: number | null
  ratedMeals: number
  isTreat: boolean
}

export interface TopProteinsResult {
  kind: 'top_proteins'
  window: AskWindow
  windowLabel: string
  proteins: RankedProteinEntry[]
}

/**
 * Most-consumed protein by EXPOSURE in the window — a faithful port of lib/analytics.ts
 * computeTopProteins again (B-467, closed 2026-08-02): a feeding contributes its WHOLE
 * captured protein set (`readProteinSet(proteins, primaryProtein)`), so a protein reaching
 * the pet as a hidden SECONDARY (the chicken in a "duck" formula) is counted as the real
 * exposure it is — the same B-351 slice-6 widening the correlation engine and the Patterns
 * dashboard already carry, applied here so a duck-trial owner asking Ask "has she had any
 * chicken?" gets the same record the Signal card beside it reads. Consequence, inherited
 * deliberately: a feeding with several proteins counts toward EACH, so `shareOfDiet`
 * values no longer sum to 1 across the ranking (see RankedProteinEntry). An absent/empty
 * set degrades to the primary — byte-identical to the pre-B-467 behavior.
 *
 * Treats INCLUDED for exposure and flagged isTreat (B-111); finished-rate over non-treat
 * meals only (§11 #1); B-115 treat-relog collapse; floored on identifiable feedings
 * (§11 #5). KEEP IN LOCKSTEP with computeTopProteins (G5).
 */
export function topProteins(
  meals: AskMealRow[],
  params: {
    window: AskWindow
    nowMs: number
    freeFedFoodIds?: ReadonlySet<string>
    limit?: number
    trialStartMs?: number | null
    timezone?: string | null
  },
): TopProteinsResult | NotEnoughData {
  const w = resolveWindow(params.window, params.nowMs, params.trialStartMs, params.timezone)
  const limit = params.limit ?? 5
  const freeFed = params.freeFedFoodIds ?? new Set<string>()
  const inWindow = liveEvents(meals).filter((m) => inSpan(m.occurredAt, w))
  const byProtein = new Map<string, AskMealRow[]>()
  let identified = 0
  for (const m of collapseTreatRelogs(inWindow)) {
    // B-351 slice 6 / B-467: the whole captured set, hoisted + Class-A-keyed inside the
    // protein core. Empty set (junk/unknown primary, no captured proteins) → unidentified.
    const keys = readProteinSet(m.proteins ?? null, m.primaryProtein)
    if (keys.length === 0) continue
    identified += 1
    for (const key of keys) {
      const arr = byProtein.get(key)
      if (arr) arr.push(m)
      else byProtein.set(key, [m])
    }
  }
  if (identified < ASK_FLOORS.minMealsForRanking) {
    return notEnoughData(identified, ASK_FLOORS.minMealsForRanking)
  }
  const ranked: RankedProteinEntry[] = []
  for (const [protein, feedings] of byProtein) {
    const mealRows = feedings.filter((m) => m.foodType !== 'treat')
    const isTreat = mealRows.length === 0
    // A mixed bowl is an EXPOSURE to every protein in it, and a rating of none (§5.4).
    const fr = itemFinishedRate(mealRows.filter((m) => !m.bowl), freeFed)
    ranked.push({
      protein,
      count: feedings.length,
      shareOfDiet: feedings.length / identified,
      finishedRate: isTreat ? null : fr.rate,
      ratedMeals: fr.ratedMeals,
      isTreat,
    })
  }
  ranked.sort((a, b) => b.count - a.count || a.protein.localeCompare(b.protein))
  return { kind: 'top_proteins', window: w.window, windowLabel: w.label, proteins: ranked.slice(0, limit) }
}

export interface WeightSummaryResult {
  kind: 'weight_summary'
  window: AskWindow
  windowLabel: string
  readingCount: number
  seriesLbs: number[]
  latestLbs: number | null
  latestOccurredAt: string | null
  earliestOccurredAt: string | null
  /** latest − earliest of the drawn series; null with <2 readings (no trend). */
  deltaLbs: number | null
  /** Descriptive direction ONLY — never a wellness verdict. A falling line can be wasting,
   *  a rising one fluid/edema; the phrasing layer must not say "improving"/"stable" (the
   *  migration-024 clinical note). */
  direction: 'up' | 'down' | 'flat' | null
}

/**
 * Weight trend over the window — a faithful port of lib/weight.ts computeWeightTrend
 * (pounds math, 0.1-lb rounding, single-reading = point-not-trend). Descriptive numbers +
 * a neutral direction; NEVER a verdict. 'all' shows the full history.
 */
export function weightSummary(
  readings: AskWeightRow[],
  params: { window: AskWindow; nowMs: number; trialStartMs?: number | null; timezone?: string | null },
): WeightSummaryResult {
  const w = resolveWindow(params.window, params.nowMs, params.trialStartMs, params.timezone)
  // Collapsed before the window: a correction just outside it still replaces the weight inside.
  const sorted = collapseWeighIns(liveEvents(readings)).filter((r) => inSpan(r.occurredAt, w))
  const seriesLbs = sorted.map((r) => kgToLbsNum(r.weightKg))
  const count = seriesLbs.length

  const base = {
    kind: 'weight_summary' as const,
    window: w.window,
    windowLabel: w.label,
  }
  if (count === 0) {
    return { ...base, readingCount: 0, seriesLbs: [], latestLbs: null, latestOccurredAt: null, earliestOccurredAt: null, deltaLbs: null, direction: null }
  }
  const latestLbs = seriesLbs[count - 1]
  const latestOccurredAt = sorted[count - 1].occurredAt
  const earliestOccurredAt = sorted[0].occurredAt
  if (count === 1) {
    return { ...base, readingCount: 1, seriesLbs, latestLbs, latestOccurredAt, earliestOccurredAt, deltaLbs: null, direction: null }
  }
  const deltaLbs = Math.round((latestLbs - seriesLbs[0]) * 10) / 10
  const direction = deltaLbs > 0 ? 'up' : deltaLbs < 0 ? 'down' : 'flat'
  return { ...base, readingCount: count, seriesLbs, latestLbs, latestOccurredAt, earliestOccurredAt, deltaLbs, direction }
}

// ══════════════════════════════════════════════════════════════════════════════════
// FAMILY 4 — Regimen & trial state
// ══════════════════════════════════════════════════════════════════════════════════

export interface DietTrialStatusResult {
  kind: 'diet_trial_status'
  active: boolean
  /** Day 1 = the start day; inclusive elapsed days, clamped ≥ 1. Null when no trial. */
  dayCounter: number | null
  targetDays: number | null
  daysRemaining: number | null
  /** dayCounter has reached the target (the milestone). */
  complete: boolean
}

/** Diet-trial progress — a faithful port of lib/analytics.ts getDietTrialProgress (G5: Ask
 *  must never quote a different Day N than the trial card the owner is looking at). A null or
 *  non-active trial ⇒ inactive (no trial to report), never an invented span.
 *
 *  The active-ness gate is `status` (B-539). `diet_trials` has NO soft-delete column
 *  (migration 001) — the prior `deletedAt` guard tested a field that does not exist and
 *  index.ts hard-coded to null, so it never fired, and the function silently rested on the
 *  upstream query's `.eq('status','active')` alone. This core now enforces the same predicate
 *  itself (§5.2 / B-071 — don't trust the caller), so a future caller that forgets the filter
 *  can't make an ended or abandoned trial read as an active Day N. A null status (a legacy row
 *  or a fixture that omits it) is not asserted either way and proceeds, matching the report's
 *  own `normaliseStatus` tolerance.
 *
 *  The day boundary is the OWNER'S midnight (§5.1, B-421), not UTC. The client can read the
 *  device clock; the server cannot, so it buckets by the owner's zone — the caller resolves
 *  that as the request's device zone, then `user_profiles.timezone`, then null (B-443), and
 *  hands it in here. Unlike time_of_day, an absent zone does NOT go silent — it falls back to
 *  UTC, which is the behaviour this shipped with, because a day counter is a plain fact the
 *  owner is owed and a "Day —" is a worse answer than a possibly-off-by-one one. */
export function dietTrialStatus(
  trial: { startedAt: string; targetDurationDays: number; status?: string | null } | null,
  nowMs: number,
  timezone?: string | null,
): DietTrialStatusResult {
  const inactive: DietTrialStatusResult = { kind: 'diet_trial_status', active: false, dayCounter: null, targetDays: null, daysRemaining: null, complete: false }
  if (!trial || (trial.status != null && trial.status !== 'active')) {
    return inactive
  }
  const startIndex = zonedDayIndexOf(trial.startedAt, timezone ?? null)
  if (startIndex === null || !Number.isFinite(nowMs)) {
    return inactive
  }
  const todayIndex = zonedDayIndex(nowMs, timezone ?? null)
  const dayCounter = Math.max(1, todayIndex - startIndex + 1)
  const targetDays = Math.max(0, Math.floor(trial.targetDurationDays))
  const daysRemaining = Math.max(0, targetDays - dayCounter)
  const complete = targetDays > 0 && dayCounter >= targetDays
  return { kind: 'diet_trial_status', active: true, dayCounter, targetDays, daysRemaining, complete }
}

export interface FreeFedResult {
  kind: 'free_fed'
  /** Active free-fed standing facts as of `now`. Empty ⇒ nothing free-fed (the pet is
   *  meal-fed, so intake IS directly observed). */
  arrangements: { foodLabel: string | null; protein: string | null }[]
  /** True whenever ≥1 food is free-fed — the "intake not directly observed" caveat the
   *  intake tools also carry (§11 #6). */
  intakeNotDirectlyObserved: boolean
}

/** Which foods are currently free-fed. "Currently active" is `active_until IS NULL` — the
 *  DB's authoritative lifecycle (migration 018 / lib/feedingArrangements.ts isFreeChoiceActive),
 *  NOT a now ∈ [activeFrom, activeUntil] interval check: active_from/until are DATE-only, so an
 *  interval test drifts by the owner's UTC offset for hours around a toggle (code review, A3).
 *  active_from is a historical boundary marker, never a future-dated schedule. The protein is
 *  canonicalized so it pools with logged meals (matching detection.ts). */
export function freeFedStatus(arrangements: AskFeedingArrangementRow[]): FreeFedResult {
  const active = liveEvents(arrangements).filter((a) => a.activeUntil == null)
  return {
    kind: 'free_fed',
    arrangements: active.map((a) => ({ foodLabel: a.foodLabel, protein: canonicalizeProtein(a.primaryProtein) })),
    intakeNotDirectlyObserved: active.length > 0,
  }
}

export interface MedicationEntry {
  medicationId: string | null
  drugLabel: string
  active: boolean
  doseAmount: string | null
  /** Last dose time with adherence === 'given' for this drug, or null. A refused/missed/
   *  partial/unconfirmed dose is NOT "last given" (a partial/unconfirmed dose never reads as
   *  a clean administration — the never-reassure spine). */
  lastDoseAt: string | null
  /** Given-only count (adherence === 'given') — mirrors the client's administeredDoses.
   *  Partial + null(unrated) are NOT counted here (nor in dosesMissed) — they ride their
   *  own buckets below (B-395), so no dose is silently under-reported. */
  dosesGiven: number
  /** Not-given attention count: missed + refused. */
  dosesMissed: number
  /** 'partial' — the dose was started but not fully taken. A possible DISEASE signal (a pet
   *  too nauseated/painful to finish a dose), which the client already surfaces via
   *  regimenFlagLine ("N not fully taken"); B-395 gives Ask the same visibility. Phrase as
   *  "not fully taken", route toward the vet — NEVER soften to picky/fussy (intake ≠
   *  preference applies to medication vehicles too). */
  dosesPartial: number
  /** Null/unrated adherence — logged but never confirmed either way, incl. the B-156 G1
   *  fail-safe's unconfirmed combo dose (evidence AGAINST compliance, parked at null rather
   *  than auto-'given'). Phrase as "unconfirmed", never fold into given OR missed — the
   *  record genuinely does not say, and Ask must not say for it (never-reassure, both
   *  directions). Mirrors the client tally's `unrated` bucket (lib/medications.ts). */
  dosesUnconfirmed: number
}

export interface MedicationsResult {
  kind: 'medications'
  window: AskWindow
  windowLabel: string
  medications: MedicationEntry[]
}

/**
 * Current medications + a one-line adherence summary per drug (§3.4 family 4). Regimens
 * define the drugs (active = `status === 'active'`); doses in the window fill the four
 * adherence buckets (given / partial / missed+refused / unconfirmed — B-395, mirroring the
 * client tally) + the last-GIVEN time. "Last given" is adherence === 'given' only — a
 * refused/missed/partial/unconfirmed dose was NOT cleanly given. Adherence is never
 * auto-reassuring — it reports counts, and a missed critical dose is A4's escalation call,
 * not a soft "all caught up" here.
 */
export function medications(
  regimens: AskRegimenRow[],
  doses: AskDoseRow[],
  params: { window: AskWindow; nowMs: number; trialStartMs?: number | null; timezone?: string | null },
): MedicationsResult {
  const w = resolveWindow(params.window, params.nowMs, params.trialStartMs, params.timezone)
  const liveRegimens = liveEvents(regimens)
  const windowDoses = liveEvents(doses).filter((d) => inSpan(d.occurredAt, w))

  // Attribute each in-window dose to a regimen through THE attribution pass
  // (lib/medications.ts `attributeDoses`) — so Ask files a dose under the same regimen the
  // pet-profile "Current medications" card, History and the vet report do, and its given-only
  // count mirrors the card's administeredDoses (G5). An older version matched ONLY on
  // medicationId, which the one-tap path leaves null (B-135): a real ad-hoc dose both
  // undercounted its regimen AND collapsed into a single unnamed "a medication" bucket (the
  // motozol bug). The port that replaced it then drifted twice: it kept the CUL-976 final-day
  // drop and the CUL-991 UTC-day frame after both were fixed in the shared pass.
  const regimenIdByDoseId = attributeAskDoses(windowDoses, liveRegimens, params.timezone)

  const entries: MedicationEntry[] = []
  for (const reg of liveRegimens) {
    // Authoritative lifecycle: `status === 'active'` (the DB's own field + index), with a
    // `endedAt == null` fallback when status is absent. NOT a now ∈ [started_at, ended_at]
    // interval test — those are DATE-only and drift by the owner's UTC offset (code review, A3).
    const active = reg.status != null ? reg.status === 'active' : reg.endedAt == null
    const drugDoses = windowDoses.filter((d) => regimenIdByDoseId.get(d.id) === reg.id)
    entries.push(buildMedicationEntry(reg.id, reg.drugLabel, active, reg.doseAmount, drugDoses))
  }

  // Truly ad-hoc doses — matched to NO regimen — grouped by their resolved drug label so a
  // logged dose with no regimen still reports NAMED (B-135; the motozol case). drugLabel is
  // resolved from the library item by index.ts; a genuinely nameless dose (no regimen, no
  // library item) still falls back to "a medication".
  const unlinked = windowDoses.filter((d) => !regimenIdByDoseId.has(d.id))
  const byLabel = new Map<string, AskDoseRow[]>()
  for (const d of unlinked) {
    const label = d.drugLabel ?? 'a medication'
    const arr = byLabel.get(label)
    if (arr) arr.push(d)
    else byLabel.set(label, [d])
  }
  for (const [label, group] of byLabel) {
    entries.push(buildMedicationEntry(null, label, false, null, group))
  }

  return { kind: 'medications', window: w.window, windowLabel: w.label, medications: entries }
}

/**
 * Each dose's regimen id, by dose id; a dose that belongs to no regimen is absent. A thin
 * adapter onto `attributeDoses` (two precedences: an explicit `medicationId` link wins outright,
 * else the same drug inside the regimen's window, the most recently started winning), so Ask
 * cannot hold a rule of its own. The window is compared on the owner's calendar day, which is
 * why the zone rides in; without one it is UTC, the same fallback the vet report prints in.
 *
 * Deletion stays Ask's: both lists arrive through `liveEvents()`, so the adapter passes
 * `deleted_at: null`. A regimen with no start date can still be linked to explicitly but holds
 * no window (`attributeDoses` reads an unusable bound as no match).
 */
function attributeAskDoses(
  doses: AskDoseRow[],
  regimens: AskRegimenRow[],
  timezone: string | null | undefined,
): Map<string, string> {
  const idOf = new Map<AttributableDose, string>()
  const attributable = doses.map((d) => {
    const a: AttributableDose = {
      medication_id: d.medicationId,
      medication_item_id: d.medicationItemId ?? null,
      adherence: d.adherence,
      deleted_at: null,
      occurred_at: d.occurredAt,
    }
    idOf.set(a, d.id)
    return a
  })
  const windows = regimens.map((r) => ({
    id: r.id,
    medication_item_id: r.medicationItemId ?? null,
    started_at: r.startedAt ?? '',
    ended_at: r.endedAt,
  }))
  const { grouped } = attributeDoses(windows, attributable, timezone ?? 'UTC')
  const out = new Map<string, string>()
  for (const [regimenId, list] of grouped) {
    for (const a of list) {
      const id = idOf.get(a)
      if (id !== undefined) out.set(id, regimenId)
    }
  }
  return out
}

function buildMedicationEntry(
  medicationId: string | null,
  drugLabel: string,
  active: boolean,
  doseAmount: string | null,
  doses: AskDoseRow[],
): MedicationEntry {
  // "Given" is adherence === 'given' ONLY — mirroring the client's administeredDoses
  // (lib/medications.ts computeRegimenCompliance) and the wire-mapper invariant that a
  // null/unrated dose "must never default to 'given', or an unrated dose would read as a
  // confirmed-given one" (the n=1-never-reassures spine, spec §6). 'partial' is NOT a clean
  // given (the client flags it "not fully taken"); null is unrated (incl. the B-156 G1
  // fail-safe's unconfirmed dose — evidence AGAINST compliance). Neither is ever "last
  // given". (Adversarial-reviewer 2026-07-19: the prior null/partial→given rule folded an
  // unconfirmed dose into a NAMED drug's given-count once attribution attached it — a
  // never-reassure violation.)
  //
  // B-395 (closed 2026-08-02): partial + unconfirmed now ride their OWN buckets instead of
  // falling into neither — the old shape was the safe under-read (never over-reassured) but
  // silently dropped a possible disease signal from every Ask answer. The four buckets
  // mirror the client's tally exactly (given / partial / missed+refused / unrated), so
  // every logged dose lands in exactly one and Ask's per-drug counts reconcile with the
  // pet-profile card's. An off-enum adherence string buckets as unconfirmed, matching the
  // client tally's `default: unrated` — an unrecognised value is a dose the record can't
  // vouch for, never a given.
  const given = doses.filter((d) => d.adherence === 'given')
  const missed = doses.filter((d) => d.adherence === 'missed' || d.adherence === 'refused')
  const partial = doses.filter((d) => d.adherence === 'partial')
  const unconfirmed = doses.filter(
    (d) => d.adherence == null || !['given', 'partial', 'missed', 'refused'].includes(d.adherence),
  )
  const lastGiven = given.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0]
  return {
    medicationId,
    drugLabel,
    active,
    doseAmount,
    lastDoseAt: lastGiven ? lastGiven.occurredAt : null,
    dosesGiven: given.length,
    dosesMissed: missed.length,
    dosesPartial: partial.length,
    dosesUnconfirmed: unconfirmed.length,
  }
}

// ══════════════════════════════════════════════════════════════════════════════════
// FAMILY 5 — Engine findings relay (§7.2 — RELAY ONLY, never mint)
// ══════════════════════════════════════════════════════════════════════════════════
//
// Ask can only RELAY safety findings the deterministic engine already fired (free on
// Signal/alerts/report by construction). It never mints an escalation and never
// reassures. This tool is a thin, shape-validating pass-through of the cached
// ai_signals.findings the caller fetched — the register stays the engine's; Ask adds
// nothing. One exception (CUL-3519): the caller first reads each safety card against the clock
// (`findingsAt`, answer.ts), so the model is handed the words the owner reads now. If the engine is silent, this returns an empty list — which A4 must phrase as
// "nothing is flagged right now", NEVER "she's well" (silence ≠ wellness).

export interface RelayedFinding {
  type: string
  priorityClass: 'safety' | 'insight'
  /** The engine's own cached payload for this finding, not re-computed. A safety card's `text` and
   *  `noGoodMeal24h` are as the clock reads them at the answer (`findingsAt`, answer.ts). */
  payload: unknown
}

export interface EngineFindingsResult {
  kind: 'engine_findings'
  /** Safety findings first (the §5 ordering), then insights — never dropped to honor a cap. */
  findings: RelayedFinding[]
  /** True when the engine produced findings; false = engine silent (NOT an all-clear). */
  hasFindings: boolean
  relayOnly: true
}

/** Relay the findings it is handed, safety-first, keeping their order inside each class. Pure shape
 *  pass-through — it does not and must not re-derive any finding (G5 / §7.2: one engine, one truth).
 *  The clock is read before this, in `findingsAt` (answer.ts), never here: that is the rule the
 *  safety line uses. Which entries are warnings, their order and their words are all settled there. */
export function engineFindings(
  findings: { type?: unknown; priorityClass?: unknown; payload?: unknown }[] | null | undefined,
): EngineFindingsResult {
  const relayed: RelayedFinding[] = (findings ?? [])
    .filter((f) => typeof f?.type === 'string')
    // CUL-786: the labeled stand-down marker rides `ai_signals.findings` beside the real
    // findings, but it is not one — it is the engine's statement that a chronicity card has
    // STOPPED asserting a concern. Relaying it would flip `hasFindings` true for a pet whose
    // engine is otherwise silent and hand the model a sentence about absence to paraphrase;
    // the cardinal rule of this tool is that an empty relay is "engine silent", never an
    // all-clear, and the marker must not be able to erode that from either side.
    .filter((f) => f.type !== 'stood_down')
    .map((f) => ({
      type: f.type as string,
      priorityClass: f.priorityClass === 'safety' ? 'safety' : 'insight',
      payload: relayPayload(f.payload ?? f),
    }))
  // The sort is stable, so the warnings keep the order they were judged into (`safetyCardsAt`,
  // answer.ts): a watched concern ("with your vet") after every raised one (EN-9, AC 7).
  relayed.sort((a, b) => rankPriority(a.priorityClass) - rankPriority(b.priorityClass))
  return { kind: 'engine_findings', findings: relayed, hasFindings: relayed.length > 0, relayOnly: true }
}

// EN-9 (Engines v3 PR-23, CUL-1417): the model sees a concern's care state as its STATE WORD
// only, beside the engine's own sentence (which already says "You said … vet knows" with its
// date and count). The reference counts, the answer id and the re-raise reason are the engine's
// working, not facts about the pet, and a model handed "with_vet" plus a reference is a
// paraphrase away from "under control" (BRK-13; validateAnswer's screens are the backstop).
// The bare re-raise latch a skipped run stamps on a concern (CUL-1600) is the same working, a
// dated instant with no state word beside it, so it never reaches the model at all.
function relayPayload(payload: unknown): unknown {
  const sent = withoutUnsent(payload)
  if (!sent || typeof sent !== 'object' || Array.isArray(sent)) return sent
  // CUL-2662: a skipped run's `careCarry` is answer ids and a reason code, never for the model.
  const { raisedAgainLatch: _latch, careCarry: _carry, ...p } = sent as Record<string, unknown>
  if (!('careState' in p)) return p
  const state = (p.careState as { state?: unknown } | null)?.state
  return { ...p, careState: typeof state === 'string' ? { state } : null }
}

/** What no answer needs, so it never leaves our server (CUL-3481): the owner's time zone, whose hours are
 *  already local on the card, and a booked visit's database id. The privacy policy (§3, Ask) does not name
 *  either, so sending one again means naming it there first. */
const NEVER_SENT: ReadonlySet<string> = new Set(['timezone', 'appointmentId'])

/** The same value less `NEVER_SENT`, at any depth. Last before the model: `findingsAt` (answer.ts) still
 *  reads the id to tell a real booking. */
function withoutUnsent(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutUnsent)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([k]) => !NEVER_SENT.has(k)).map(([k, v]) => [k, withoutUnsent(v)]))
}

function rankPriority(p: 'safety' | 'insight'): number {
  return p === 'safety' ? 0 : 1
}

// ══════════════════════════════════════════════════════════════════════════════════
// Shared internal helpers (ported from lib/analytics.ts / lib/weight.ts — keep in lockstep)
// ══════════════════════════════════════════════════════════════════════════════════

/** True when a ms instant falls in a ResolvedWindow's current [startMs, endMs) span. A null
 *  startMs ('all') means no lower bound. */
function inSpan(iso: string, w: ResolvedWindow): boolean {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return false
  if (ms >= w.endMs) return false
  if (w.startMs != null && ms < w.startMs) return false
  return true
}

/** True when a ms instant falls in a half-open [startMs, endMs) range. */
function inRange(iso: string, startMs: number, endMs: number): boolean {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) && ms >= startMs && ms < endMs
}

/** UTC day index (floor(ms/day)) for an ISO instant, or null when unparseable. */
function utcDayIndex(iso: string): number | null {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? Math.floor(ms / MS_PER_DAY) : null
}

/** Observed span in days from the earliest live event to `now` (for 'all' coverage). ≥1. */
function observedSpanDays(events: { occurredAt: string }[], nowMs: number): number {
  let earliest = Infinity
  for (const e of events) {
    const ms = Date.parse(e.occurredAt)
    if (Number.isFinite(ms) && ms < earliest) earliest = ms
  }
  if (!Number.isFinite(earliest)) return 1
  const days = Math.floor(nowMs / MS_PER_DAY) - Math.floor(earliest / MS_PER_DAY) + 1
  return Math.max(1, days)
}

/** True when a meal's food is currently free-fed for this pet (§11 #6). */
function isFreeFedMeal(m: AskMealRow, freeFed: ReadonlySet<string>): boolean {
  return m.foodItemId !== null && freeFed.has(m.foodItemId)
}

/** A meal counts as "finished" at most/all (score ≥ FINISHED_SCORE). One shared definition. */
function isFinishedMeal(m: AskMealRow): boolean {
  return (INTAKE_SCORE[m.intakeRating as string] ?? 0) >= FINISHED_SCORE
}

interface ItemFinishedRate {
  rate: number | null
  ratedMeals: number
}

/** Per-item finished-rate over rated, non-free-fed meals — ported from lib/analytics.ts
 *  itemFinishedRate. Below the floor ⇒ null (never a rate off 1–2 meals). */
function itemFinishedRate(meals: AskMealRow[], freeFed: ReadonlySet<string>): ItemFinishedRate {
  const rated = meals.filter((m) => m.intakeRating != null && !isFreeFedMeal(m, freeFed))
  if (rated.length < ASK_FLOORS.minRatedMealsForIntakeRate) {
    return { rate: null, ratedMeals: rated.length }
  }
  return { rate: rated.filter(isFinishedMeal).length / rated.length, ratedMeals: rated.length }
}

/**
 * Collapse exact-timestamp re-logs of the SAME treat into ONE exposure BEFORE ranking —
 * ported from lib/analytics.ts collapseTreatRelogs. TREATS ONLY (meals untouched, so the
 * finished-rate/decline lane is unaffected), EXACT timestamp only (never a fuzzy window),
 * non-null foodItemId only. Pure + order-independent (first-seen kept). See the analytics.ts
 * original for the full scope rationale + the rapid-per-tap residual.
 */
function collapseTreatRelogs(rows: AskMealRow[]): AskMealRow[] {
  const seen = new Set<string>()
  const out: AskMealRow[] = []
  for (const m of rows) {
    const ms = Date.parse(m.occurredAt)
    if (m.foodType === 'treat' && m.foodItemId !== null && Number.isFinite(ms)) {
      const key = `${m.foodItemId}\u0000${ms}`
      if (seen.has(key)) continue
      seen.add(key)
    }
    out.push(m)
  }
  return out
}

/** kg → lbs as a NUMBER rounded to 0.1 — ported byte-for-byte from lib/weight.ts kgToLbsNum
 *  so the Ask weight series equals the Profile/Patterns series (G5). */
function kgToLbsNum(kg: number): number {
  return Math.round(kg * 2.20462 * 10) / 10
}

/**
 * Convert a UTC instant to the pet's local hour-of-day (0–23) via the IANA `timezone`,
 * or null when the zone is invalid — ported from detection.ts localHourOfDay so Ask's
 * time-of-day bucketing and the Signal's clustering agree on the local clock. Built on
 * Intl (portable across Deno Edge + the Node test runner; DST handled per-instant).
 */
/**
 * Epoch-day index (whole days since 1970-01-01) of the calendar day `ms` falls on in
 * `timezone` — the server's stand-in for the device's local midnight (B-421). Ported
 * from lib/utils.ts localDayIndex, with Intl supplying the calendar components the
 * client reads off the Date directly. An absent or invalid zone falls back to the UTC
 * index (see dietTrialStatus for why the fallback is UTC and not silence).
 */
function zonedDayIndex(ms: number, timezone: string | null): number {
  if (!timezone) return Math.floor(ms / MS_PER_DAY)
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(new Date(ms))
    const y = Number(parts.find((p) => p.type === 'year')?.value)
    const m = Number(parts.find((p) => p.type === 'month')?.value)
    const d = Number(parts.find((p) => p.type === 'day')?.value)
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) {
      return Math.floor(ms / MS_PER_DAY)
    }
    return Math.floor(Date.UTC(y, m - 1, d) / MS_PER_DAY)
  } catch {
    return Math.floor(ms / MS_PER_DAY) // invalid IANA zone → Intl throws
  }
}

/**
 * Epoch-day index of a stored date value — ported from lib/utils.ts localDayIndexOf.
 * 'YYYY-MM-DD' (a Postgres DATE, which is what `diet_trials.started_at` is) is ALREADY
 * a calendar day and is indexed verbatim: running it through Date.parse would read it
 * as UTC midnight, which for a zone behind UTC is the previous local day and inflates
 * the counter by one. Anything else is an instant, indexed by its day in `timezone`.
 * Null when the value is neither, so the caller reports inactive rather than a guess.
 */
function zonedDayIndexOf(value: string, timezone: string | null): number | null {
  const key = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (key) return Math.floor(Date.UTC(Number(key[1]), Number(key[2]) - 1, Number(key[3])) / MS_PER_DAY)
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return zonedDayIndex(ms, timezone)
}

/**
 * The UTC instant at which LOCAL day `dayIndex` BEGINS, in `timezone` — the inverse
 * `resolveTrialWindow` needs to turn a local day back into a retrieval bound (B-539). The
 * invariant it guarantees for the half-open `[startMs, endMs)` filter: `event >= startMs` iff
 * the event's local day is `>= dayIndex`, so `zonedDayIndex(zonedDayStartMs(i, tz), tz) === i`
 * holds for EVERY zone and day.
 *
 * `dayIndex * MS_PER_DAY` is UTC midnight of that date; the owner's local midnight is that
 * shifted by the zone's offset AT that local time. Two candidates bracket any single DST
 * transition (`c1` uses the offset at UTC midnight, `c2` re-probes at c1 — the date-fns-tz
 * method). On an ORDINARY day both land on local midnight (day i). On a spring-forward-AT-
 * midnight day (America/Havana, America/Santiago, America/Asuncion — local 00:00 is SKIPPED)
 * local midnight does not exist, so the day begins at the transition (01:00): `c1` lands there,
 * on day i; `c2` lands an hour before it, on day i-1. Taking the EARLIEST candidate that is
 * actually on day i returns local midnight on ordinary days and the transition on the skip day
 * — never an hour early on day i-1, which had dropped a today-in-trial event from the window
 * for ≤1h/year in those three zones (adversarial-reviewer, 2026-08-02). A null/invalid zone
 * returns UTC midnight — the shipped fallback, byte-identical to the raw `index * MS_PER_DAY`.
 */
function zonedDayStartMs(dayIndex: number, timezone: string | null): number {
  const utcMidnight = dayIndex * MS_PER_DAY
  if (!timezone) return utcMidnight
  const c1 = utcMidnight - zoneOffsetMs(utcMidnight, timezone)
  const c2 = utcMidnight - zoneOffsetMs(c1, timezone)
  // Both candidates are within the DST amount (~1h) of local midnight, so each falls on day i
  // or an adjacent one. The day BEGINS at the earliest instant whose local day is i.
  const onDay = [c1, c2].filter((c) => zonedDayIndex(c, timezone) === dayIndex)
  return onDay.length > 0 ? Math.min(...onDay) : Math.min(c1, c2)
}

/** The zone's UTC offset (ms) at instant `ms`: the wall-clock components in `timezone`,
 *  reassembled as if they were UTC, minus `ms`. 0 for an invalid zone (→ UTC). Built on Intl
 *  so it is portable across Deno Edge + the Node test runner and DST-correct per instant —
 *  the same Intl.formatToParts machinery zonedDayIndex uses, extended to hh:mm:ss. */
function zoneOffsetMs(ms: number, timezone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false,
    }).formatToParts(new Date(ms))
    const g = (t: string): number => Number(parts.find((p) => p.type === t)?.value)
    let h = g('hour')
    if (h === 24) h = 0 // some engines render midnight as 24:00
    const y = g('year')
    const mo = g('month')
    const d = g('day')
    const mi = g('minute')
    const s = g('second')
    if (![y, mo, d, h, mi, s].every(Number.isInteger)) return 0
    return Date.UTC(y, mo - 1, d, h, mi, s) - ms
  } catch {
    return 0 // invalid IANA zone → treat as UTC
  }
}

function localHourOfDay(ms: number, timezone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      hour12: false,
    }).formatToParts(new Date(ms))
    const hourStr = parts.find((p) => p.type === 'hour')?.value
    if (hourStr == null) return null
    let h = Number.parseInt(hourStr, 10)
    if (!Number.isInteger(h)) return null
    if (h === 24) h = 0
    return h >= 0 && h <= 23 ? h : null
  } catch {
    return null
  }
}
