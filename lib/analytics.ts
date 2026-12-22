// Analytics aggregate layer — the "Patterns" dashboard fact substrate (B-023 PR 1).
//
// This module computes every dashboard metric DETERMINISTICALLY from local SQLite,
// per active pet, over a trailing calendar window. It is the fact substrate that
// PRs 2–4 render and phrase — the dashboard's equivalent of detection.ts for the
// Signal: code computes the truth here; the LLM (PR 4) only ever phrases it. No UI,
// no colors, no copy live in this file (those are PR 2/3 concerns); a number here is
// either honest or it is the typed `notEnoughData` sentinel — never invented.
//
// ── Structure: pure cores + thin DB wrappers ────────────────────────────────────
// Each metric is split into:
//   • a PURE `compute*` / `detect*` / `get*` function (no I/O) that takes plain
//     rows + a window/now and returns the result — this is where ALL the load-bearing
//     logic lives, and it is what the jest fixtures and the adversarial review hit
//     (mirrors detection.ts and the deriveBoundaryMarkers/getBoundaryMarkers split); and
//   • an async `get*` wrapper that reads from getDb() and delegates to the pure core.
// The wrappers carry the names PR 2/3 call; the pure cores carry the logic the DoD
// requires tests for.
//
// ── Non-negotiable invariants (analytics requirements §11) ──────────────────────
//   #1 Intake is NOT preference. detectIntakeDecline routes a declining-intake trend
//      to a HEALTH WATCH — nothing in this module may emit "picky"/"preference".
//      Finished-rate is MEALS ONLY: treats are excluded from the denominator (their
//      ceiling finish-rate masks a real meal refusal). Treats are counted SEPARATELY
//      by getMealTreatComposition, never folded into intake quality.
//   #5 Minimum-sample floors on every ranking/rate — below floor returns the
//      notEnoughData sentinel, never a fabricated rank/rate. (Raw COUNTS are always
//      honest and are NOT floored — a count of 1 vomit is a true fact, not noise.)
//   #6 Free-feeding honesty. A free-fed food's intake is not directly observed, so
//      free-fed foods are excluded from intake-rate denominators (and from the
//      decline detector's rated set) and the rate carries an "intake not directly
//      observed" marker — a free-fed absence is never read as "didn't eat".
//
// ── The B-084 window lesson (load-bearing) ──────────────────────────────────────
// Windows are TRAILING CALENDAR windows (day-aligned), NOT raw millisecond spans. A
// raw `[now − N·day, now]` span straddles N+1 calendar days at a non-midnight `now`,
// which silently skews every per-day bucket and prior-period delta. calendarWindow()
// aligns to UTC day boundaries so a "week" is exactly 7 calendar days and the prior
// period is the 7 before it — see its doc. UTC day bucketing matches both the Signal
// engine (detection.ts) and the existing Trend zone (hooks/useTrend.ts), so the three
// intelligence-ladder tiers agree on "this week's count" (owner-local-day bucketing
// is a future refinement — B-084 family — deliberately not introduced here as a third
// day convention).

import { getDb } from './db';
import { bowlFoodType, bowlProteins, componentDisplayName, loadMealBowls, type AppBowl } from './mealBowls';
import { isFreeFedIntakeMeal, mayBeFreeFedIntakeMeal, parseFreeFedIntakeSpans, type FreeFedIntakeSpan } from './freeFedIntake';
import {
  FINISHED_SCORE,
  INTAKE_SCORE,
  isQualifyingIntakeMeal,
  isRefusedOrPickedRating,
  PICKED_SCORE,
} from './intakeEvidence';
import { canonicalizeProtein, proteinsFromCacheText, readProteinSet } from './protein';
import { localDayIndex, localDayIndexOf, trialDayCounter } from './utils';

// ── Shared constants ─────────────────────────────────────────────────────────

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;

/** Adverse/health symptom event types surfaced by the dashboard. Mirrors the app's
 *  existing Trend-zone set (hooks/useTrend.ts) for cross-surface consistency:
 *  vomit, diarrhea (the abnormal-stool symptom — `stool_normal` is NOT adverse and
 *  is excluded), itch, scratch, skin_reaction, lethargy. */
export const SYMPTOM_EVENT_TYPES = [
  'vomit',
  'diarrhea',
  'itch',
  'scratch',
  'skin_reaction',
  'lethargy',
  // W1 (CUL-676 PR-3a) — Patterns grid, frequency calendar, trial outcome deltas and the
  // widget symptom tile all count the respiratory pair from this one list. Per-type
  // surfaces only: the pooled logged-day denominators (patternsTiming / dietTrialFacts /
  // the engine) are a SEPARATE membership decision, open on CUL-676.
  'cough',
  'sneeze',
] as const;
export type SymptomEventType = (typeof SYMPTOM_EVENT_TYPES)[number];
const SYMPTOM_SET: ReadonlySet<string> = new Set(SYMPTOM_EVENT_TYPES);

export type Species = 'dog' | 'cat' | 'other';

/** WSAVA 5-point intake scale → ordinal score (0 refused .. 4 all). "Finished" a
 *  meal = rated `most` or `all` (score ≥ FINISHED_SCORE). */
// The scale lives in `lib/intakeEvidence.ts` since Engines v3 PR-30 (GAP-28), so the vomit
// read on the server reads the same scores and the same refusal class as this module.

/**
 * Minimum-sample floors (§11 #5). Reuses the Signal's intake-baseline bar
 * (detection.ts DEFAULT_CONFIG.intakeDecline.minRatedMealsForBaseline = 4) so every
 * meal-derived ranking/rate shares ONE floor with the engine — "top protein off 3
 * meals is noise". Below a floor the function returns `notEnoughData`, never a rank
 * or rate. Tune on real data, not a re-decision (the §7 detection philosophy).
 */
export const ANALYTICS_FLOORS = {
  /** Min rated, non-treat, non-free-fed meals before a finished-rate is honest. */
  minRatedMealsForIntakeRate: 4,
  /** Min identifiable samples (foods / proteins) before a ranking is non-noise. */
  minMealsForRanking: 4,
} as const;

/** Decline-detector config — MIRRORS detection.ts DEFAULT_CONFIG.intakeDecline so the
 *  client health-watch and the server Signal apply the same clinical floors and can
 *  never drift. Clinically set (incl. the feline single-day hepatic-lipidosis path),
 *  NOT a UI-selectable range — see detectIntakeDecline. */
const DECLINE = {
  minRatedMealsForBaseline: 4,
  consecutiveDaysBelowBaseline: 2,
  baselineWindowDays: 14,
  minDeclineDelta: 1,
  normallyEatenScoreFloor: 3,
  normallyEatenMinSamples: 3,
  refusalRecencyDays: 2,
  cat: { consecutiveDaysBelowBaseline: 1, singleDayConcernCeiling: 2 },
  // The sustained-refusal floor, value for value detection.ts DEFAULT_CONFIG.intakeDecline's. Every
  // species but a dog takes the cat's (CUL-2394); 'other' is not yet seen by a vet.
  sustainedRefusal: {
    dog: { windowHours: 72, minMeals: 3, minDays: 2 },
    cat: { windowHours: 72, minHoursSinceGoodMeal: 24, minPoorMeals: 2, minRefusedMeals: 1 },
  },
} as const;

// ── The notEnoughData sentinel (§11 #5) ─────────────────────────────────────────

/**
 * A typed "below the minimum-sample floor" result. Returned in place of a rank/rate
 * so a thin dataset can NEVER masquerade as a real finding — the card renders the
 * "still learning the baseline — N more samples" calibration state (§10) from it.
 * `samples` = qualifying samples found; `needed` = the floor that wasn't met.
 */
export interface NotEnoughData {
  status: 'not_enough_data';
  samples: number;
  needed: number;
}

export function notEnoughData(samples: number, needed: number): NotEnoughData {
  return { status: 'not_enough_data', samples, needed };
}

/** Narrowing guard so callers (and tests) can branch on the sentinel. False for the
 *  array-typed results (rankings) and the plain-object results that carry no status. */
export function isNotEnoughData(x: unknown): x is NotEnoughData {
  return (
    typeof x === 'object' &&
    x !== null &&
    !Array.isArray(x) &&
    (x as { status?: unknown }).status === 'not_enough_data'
  );
}

// ── Trailing calendar windows (the B-084 lesson) ────────────────────────────────

export type AnalyticsWindow = 'week' | 'month' | '3month';

/** Window length in trailing calendar days. Month/3-month are trailing 30/90 days
 *  (day-aligned), the honest reading of "trailing calendar window" — not fixed
 *  Jun-1..Jun-30 boundaries. */
export const WINDOW_DAYS: Record<AnalyticsWindow, number> = {
  week: 7,
  month: 30,
  '3month': 90,
};

export interface WindowRange {
  windowDays: number;
  /** Inclusive start of the current window (UTC-day-aligned ms). */
  currentStartMs: number;
  /** Exclusive end of the current window = end of today (UTC-day-aligned ms). */
  currentEndMs: number;
  /** Inclusive start of the immediately-preceding equal-length window. */
  priorStartMs: number;
  /** Exclusive end of the prior window (== currentStartMs). */
  priorEndMs: number;
  /** UTC day index (floor(ms/day)) of `now`'s day — the last bucket of the window. */
  todayIndex: number;
}

/**
 * Trailing calendar window for `window`, ending on `now`'s UTC day. The current
 * window is the last `windowDays` calendar days INCLUDING today; the prior window is
 * the `windowDays` days immediately before it. Day-aligned on both edges so the
 * window is exactly `windowDays` days wide regardless of the time-of-day of `now`
 * (the B-084 fix — a raw ms span would straddle one extra calendar day).
 *
 *   week, now=2026-06-14T15:00Z →
 *     current = [06-08 .. 06-14]  (7 days),  prior = [06-01 .. 06-07]  (7 days)
 */
export function calendarWindow(window: AnalyticsWindow, nowMs: number): WindowRange {
  const windowDays = WINDOW_DAYS[window];
  const todayIndex = Math.floor(nowMs / MS_PER_DAY);
  const currentStartMs = (todayIndex - (windowDays - 1)) * MS_PER_DAY;
  const currentEndMs = (todayIndex + 1) * MS_PER_DAY;
  const priorStartMs = (todayIndex - (2 * windowDays - 1)) * MS_PER_DAY;
  const priorEndMs = currentStartMs;
  return { windowDays, currentStartMs, currentEndMs, priorStartMs, priorEndMs, todayIndex };
}

/** UTC 'YYYY-MM-DD' for a ms instant — the day-bucket key. Matches detection.ts's
 *  utcDateKey so per-day grouping is identical across surfaces. */
function utcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

// ── Plain row shapes (what the DB wrappers read, what the cores consume) ─────────

/** A symptom event reduced to what the count/frequency cores need. */
export interface AnalyticsSymptom {
  type: string;
  ms: number;
}

/** A meal reduced to what the food/protein/intake cores need. One shape feeds them
 *  all so the wrapper does the SQLite read + parse once. */
export interface AnalyticsMeal {
  ms: number;
  foodItemId: string | null;
  /** Display label "Brand Product", or null when the food isn't in the local cache. */
  foodLabel: string | null;
  /** food_items.food_type: 'meal' | 'treat' | 'other' | null (unclassified/legacy). */
  foodType: string | null;
  /** Raw primary_protein — canonicalized inside the protein core, never before. */
  primaryProtein: string | null;
  /** The food's full captured protein set (`food_items.proteins`, B-351). Read through
   *  `readProteinSet` inside the protein core, never before — that helper hoists the
   *  primary and applies the Class-A read key. Absent/empty degrades to the primary. */
  proteins?: string[] | null;
  /** WSAVA rating string, or null when unrated. */
  intakeRating: string | null;
  /** A MIXED BOWL (Mixed meals, CUL-2053; spec §5.4), the twin of the server's
   *  `MealEventBowl`. Then `foodItemId` and `primaryProtein` are null (T2), `proteins`
   *  is the union of the components' (exposure is presence, §5.1), `foodType` is the
   *  bowl's, and `foodLabel` names the bowl. Absent for a single food. */
  bowl?: AnalyticsBowl | null;
}

export interface AnalyticsBowl {
  /** `incomplete`: the live set is smaller than the bowl says; its contents are not all
   *  known, so it feeds no food history (§3). */
  status: 'mix' | 'incomplete';
  /** The sorted set of food keys: one mix's identity, whatever its ratio. */
  compositionKey: string;
  components: {
    foodItemId: string | null;
    foodLabel: string;
    foodType: string | null;
    primaryProtein: string | null;
    proteins: string[];
  }[];
}

/** A bowl's label as the decline card names it: "A mixed with B" (the server's
 *  `mapMealRows` wording, so a refused mix reads the same on both surfaces). */
export function bowlDeclineLabel(labels: readonly string[]): string | null {
  if (labels.length === 0) return null;
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(', ')} mixed with ${labels[labels.length - 1]}`;
}

/** An `AnalyticsMeal` for a mixed bowl, from the app's one bowl read. EXPORTED so the
 *  decline parity suite builds the phone's input the way the phone does. */
export function analyticsMealOfBowl(ms: number, intakeRating: string | null, bowl: AppBowl): AnalyticsMeal {
  return {
    ms,
    foodItemId: null,
    foodLabel: bowlDeclineLabel(bowl.components.map(componentDisplayName)),
    foodType: bowlFoodType(bowl.components.map((c) => c.food?.foodType ?? null)),
    primaryProtein: null,
    proteins: bowlProteins(bowl),
    intakeRating,
    bowl: {
      status: bowl.status,
      compositionKey: bowl.compositionKey,
      components: bowl.components.map((c) => ({
        foodItemId: c.foodItemId,
        foodLabel: componentDisplayName(c),
        foodType: c.food?.foodType ?? null,
        primaryProtein: c.food?.primaryProtein ?? null,
        proteins: c.food?.proteins ?? [],
      })),
    },
  };
}

/**
 * The rows a FOOD-level count reads (Mixed meals, spec §5.4 and §7.4): a plain meal is
 * itself; a bowl is one row per distinct component food, each with its rating REMOVED,
 * because a bowl's rating is a fact about the bowl and never about either food (no
 * per-food or per-protein finished rate may read it). The bowl still counts as a
 * feeding of each food it held.
 */
function foodExposureRows(m: AnalyticsMeal): AnalyticsMeal[] {
  if (!m.bowl) return [m];
  const seen = new Set<string>();
  const out: AnalyticsMeal[] = [];
  for (const c of m.bowl.components) {
    const key = c.foodItemId ?? `label:${c.foodLabel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ms: m.ms,
      foodItemId: c.foodItemId,
      foodLabel: c.foodLabel,
      foodType: c.foodType,
      primaryProtein: c.primaryProtein,
      proteins: c.proteins,
      intakeRating: null,
    });
  }
  return out;
}

// ── A. Symptom counts + prior-period delta (the count card) ─────────────────────

export interface SymptomCount {
  symptomType: string;
  /** Raw event count in the current window. NOT episode-collapsed: a count card
   *  answers "how many times did I log this" and must match the History timeline
   *  the owner can scroll. (Episode-collapsing is a statistical refinement for the
   *  correlation engine, not a descriptive count.) */
  current: number;
  /** Raw event count in the prior equal-length window. */
  prior: number;
  /** current − prior. Positive = MORE symptoms (the card inverts color for adverse;
   *  no color is applied here). */
  delta: number;
}

/** Pure: per-symptom current/prior counts + delta over the window. Only symptom
 *  types with activity in either window are returned, ranked by current desc. No
 *  floor — counts are always honest. */
export function computeSymptomCounts(rows: AnalyticsSymptom[], range: WindowRange): SymptomCount[] {
  const current: Record<string, number> = {};
  const prior: Record<string, number> = {};
  for (const r of rows) {
    if (!SYMPTOM_SET.has(r.type) || !Number.isFinite(r.ms)) continue;
    if (r.ms >= range.currentStartMs && r.ms < range.currentEndMs) {
      current[r.type] = (current[r.type] ?? 0) + 1;
    } else if (r.ms >= range.priorStartMs && r.ms < range.priorEndMs) {
      prior[r.type] = (prior[r.type] ?? 0) + 1;
    }
  }
  const types = new Set([...Object.keys(current), ...Object.keys(prior)]);
  const out: SymptomCount[] = [];
  for (const t of types) {
    const c = current[t] ?? 0;
    const p = prior[t] ?? 0;
    out.push({ symptomType: t, current: c, prior: p, delta: c - p });
  }
  out.sort((a, b) => b.current - a.current || b.prior - a.prior || a.symptomType.localeCompare(b.symptomType));
  return out;
}

// ── A. Symptom frequency by day (the month heat-grid) ────────────────────────────

export interface DayFrequencyBucket {
  /** UTC 'YYYY-MM-DD'. */
  date: string;
  /** Total adverse-symptom events that day. */
  total: number;
  /** Per-type breakdown so a per-symptom grid can pick one type. */
  byType: Record<string, number>;
}

/** Pure: one DayFrequencyBucket per UTC calendar day from firstDayIndex..lastDayIndex
 *  (inclusive), each seeded to zero, then filled from the symptom rows that fall inside
 *  [startMs, endMs). Every day gets an honest cell (zero-event days included). The shared
 *  core behind BOTH the trailing-window grid (computeSymptomFrequencyByDay) and the named
 *  calendar-month grid (computeSymptomFrequencyForMonth) so the two can never bucket the
 *  same event onto different days. */
/** Pure: one empty `{ date, total: 0, byType: {} }` bucket per UTC day index in
 *  [firstDayIndex, lastDayIndex], plus a day-index → bucket map for O(1) fill. Shared by the
 *  symptom grid (fillDayBuckets) and the intake-decline grid so the two can never drift on the
 *  bucket shape. */
function createDayBuckets(
  firstDayIndex: number,
  lastDayIndex: number,
): { buckets: DayFrequencyBucket[]; byIndex: Map<number, DayFrequencyBucket> } {
  const buckets: DayFrequencyBucket[] = [];
  const byIndex = new Map<number, DayFrequencyBucket>();
  for (let idx = firstDayIndex; idx <= lastDayIndex; idx++) {
    const bucket: DayFrequencyBucket = { date: utcDateKey(idx * MS_PER_DAY), total: 0, byType: {} };
    buckets.push(bucket);
    byIndex.set(idx, bucket);
  }
  return { buckets, byIndex };
}

function fillDayBuckets(
  rows: AnalyticsSymptom[],
  startMs: number,
  endMs: number,
  firstDayIndex: number,
  lastDayIndex: number,
): DayFrequencyBucket[] {
  const { buckets, byIndex } = createDayBuckets(firstDayIndex, lastDayIndex);
  for (const r of rows) {
    if (!SYMPTOM_SET.has(r.type) || !Number.isFinite(r.ms)) continue;
    if (r.ms < startMs || r.ms >= endMs) continue;
    const bucket = byIndex.get(Math.floor(r.ms / MS_PER_DAY));
    if (!bucket) continue;
    bucket.total += 1;
    bucket.byType[r.type] = (bucket.byType[r.type] ?? 0) + 1;
  }
  return buckets;
}

/** Pure: one bucket per calendar day in the CURRENT window (oldest first, exactly
 *  windowDays buckets), so the heat-grid has an honest cell for every day including
 *  zero-event days. No floor — frequency is always honest. */
export function computeSymptomFrequencyByDay(
  rows: AnalyticsSymptom[],
  range: WindowRange,
): DayFrequencyBucket[] {
  const startIndex = Math.floor(range.currentStartMs / MS_PER_DAY);
  return fillDayBuckets(rows, range.currentStartMs, range.currentEndMs, startIndex, range.todayIndex);
}

// ── A. Symptom frequency by CALENDAR MONTH (the paginated month calendar — B-309) ────
//
// The trailing-window grid above answers "the last 30 days"; the Patterns calendar
// (Calendar v3, B-284 N5b) pages through NAMED calendar months instead ("June", "May").
// Months are UTC calendar months — the same UTC day bucketing the rest of this module
// uses (detection.ts, hooks/useTrend.ts) — so a day tapped in the calendar, its drill-in,
// and the History single-day filter all agree on which events belong to which day.
// (Owner-local-day bucketing stays the deliberately-deferred B-084-family refinement;
// introducing it here alone would desync the three surfaces.)

/** A UTC calendar month. `month` is 0-indexed (0 = January), matching JS Date + Date.UTC,
 *  so the helpers below lean on Date's own year-rollover normalization instead of
 *  hand-rolled modulo math. */
export interface CalendarMonth {
  year: number;
  month: number; // 0–11
}

/** The UTC calendar month containing a ms instant. */
export function utcMonthOf(ms: number): CalendarMonth {
  const d = new Date(ms);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
}

/** Shift a calendar month by `delta` months (may be negative), normalizing the year
 *  rollover via Date.UTC (December + 1 → next January; January − 1 → prior December). */
export function addCalendarMonths(m: CalendarMonth, delta: number): CalendarMonth {
  return utcMonthOf(Date.UTC(m.year, m.month + delta, 1));
}

/** Chronological comparator: <0 if a is earlier, 0 if same month, >0 if later. */
export function compareCalendarMonth(a: CalendarMonth, b: CalendarMonth): number {
  return a.year - b.year || a.month - b.month;
}

export interface MonthRange {
  /** Inclusive UTC-day-aligned start ms — the 1st of the month at 00:00Z. */
  startMs: number;
  /** Exclusive end ms — min(1st of next month, start of tomorrow), so the CURRENT
   *  month renders only through today. Future days are simply absent (no bare cell that
   *  could read as "nothing logged" for a day that hasn't happened — coverage ≠ wellness). */
  endMs: number;
  /** UTC day index of the 1st (the grid's first real day). */
  firstDayIndex: number;
  /** UTC day index of the last day rendered (inclusive). < firstDayIndex when the whole
   *  month is in the future (empty grid). */
  lastDayIndex: number;
}

/** Pure: the [start, end) ms range + inclusive day-index bounds for a calendar month,
 *  clamped so the current month stops at end-of-today. */
export function calendarMonthRange(m: CalendarMonth, nowMs: number): MonthRange {
  const startMs = Date.UTC(m.year, m.month, 1);
  const nextMonthMs = Date.UTC(m.year, m.month + 1, 1);
  const endOfTodayMs = (Math.floor(nowMs / MS_PER_DAY) + 1) * MS_PER_DAY;
  const endMs = Math.min(nextMonthMs, endOfTodayMs);
  return {
    startMs,
    endMs,
    firstDayIndex: Math.floor(startMs / MS_PER_DAY),
    lastDayIndex: Math.floor(endMs / MS_PER_DAY) - 1,
  };
}

/** Pure: one bucket per UTC calendar day in the month, from the 1st through
 *  min(last-day, today). Mirrors computeSymptomFrequencyByDay's honesty (a cell for every
 *  day, zero-event days included) but over a named calendar month. Empty for a future
 *  month. */
export function computeSymptomFrequencyForMonth(
  rows: AnalyticsSymptom[],
  m: CalendarMonth,
  nowMs: number,
): DayFrequencyBucket[] {
  const range = calendarMonthRange(m, nowMs);
  if (range.lastDayIndex < range.firstDayIndex) return [];
  return fillDayBuckets(rows, range.startMs, range.endMs, range.firstDayIndex, range.lastDayIndex);
}

// ── A. Intake-DECLINE frequency by CALENDAR MONTH (the "Meals" calendar — B-310) ─────
//
// Sam's intake-is-not-preference signal made day-by-day. The Patterns calendar (Calendar
// v3) charts adverse-symptom OCCURRENCE per day; this is its intake sibling — one bucket
// per day counting the meals the pet did NOT finish. It reuses the exact v3 grid + drill-in
// (FrequencyCalendarCard) so a diet-trial/picky-eater owner gets the same countable read for
// intake that they get for vomiting, instead of only the single "Meals finished 82%" stat.
//
// SAFETY — this is a clinically load-bearing surface, so two invariants govern it:
//   • §11 #1 (intake is NOT preference): a not-finished meal is a DECLINE, never softened
//     to "picky". The qualifying set is the SAME as computeIntakeRate's denominator —
//     rated, non-treat (a treat's ceiling finish-rate would mask a meal refusal), non-free-
//     fed (§11 #6, a free-fed bowl's intake isn't directly observed). "Unfinished" is the
//     exact inverse of the finished-rate's "finished" (score < FINISHED_SCORE), so this
//     calendar and the "Meals finished" number can never tell different stories.
//   • §11 #2 (absence ≠ wellness): DESCRIPTIVE occurrence, NOT floored — a single refused
//     meal is an honest fact worth a cell, exactly like one logged vomit. A clean day means
//     no unfinished meal was LOGGED (could be finished, unrated, free-fed, or simply not
//     logged) — never "ate well". The card's copy carries that; this core only counts what
//     was observed and never manufactures an all-clear.

/** Backend discriminator for the intake-decline "type" inside a day bucket's byType map.
 *  Not owner-facing — the card reads the bucket TOTAL for this grid (no symptomType). */
export const INTAKE_DECLINE_TYPE = 'intake_decline';

/** Pure: one bucket per UTC calendar day in the month, each counting the pet's UNFINISHED
 *  qualifying meals that day (§11 #1/#6 qualifying set; unfinished = score < FINISHED_SCORE).
 *  Same day-grid honesty as the symptom month grid (a cell for every day through today);
 *  empty for a future month. NOT floored (descriptive occurrence, §11 #2). */
export function computeIntakeDeclineFrequencyForMonth(
  meals: AnalyticsMeal[],
  freeFed: FreeFedExclusion,
  m: CalendarMonth,
  nowMs: number,
): DayFrequencyBucket[] {
  const range = calendarMonthRange(m, nowMs);
  if (range.lastDayIndex < range.firstDayIndex) return [];
  const { buckets, byIndex } = createDayBuckets(range.firstDayIndex, range.lastDayIndex);
  // Qualifying = the computeIntakeRate denominator: rated, non-treat, non-free-fed.
  // CUL-873 (E-5) — through the SHARED helper, not the hand-inlined inverse this loop
  // used to carry. The two agreed when they were written and nothing made them stay
  // agreed; `qualifyingIntakeMeals.parity.test.ts` now fails the build if they diverge.
  for (const meal of qualifyingIntakeMeals(meals, freeFed)) {
    if (!Number.isFinite(meal.ms) || meal.ms < range.startMs || meal.ms >= range.endMs) continue;
    // Unfinished = the inverse of "finished" (most/all) — one shared definition, so the
    // calendar's decline days are exactly the meals the finished-rate excludes.
    if (isFinishedMeal(meal)) continue;
    const bucket = byIndex.get(Math.floor(meal.ms / MS_PER_DAY));
    if (!bucket) continue;
    bucket.total += 1;
    bucket.byType[INTAKE_DECLINE_TYPE] = (bucket.byType[INTAKE_DECLINE_TYPE] ?? 0) + 1;
  }
  return buckets;
}

// ── B. Per-item finished-rate (the ranking-card bar's intake signal — §11 #1/#5/#6) ──
//
// For a SINGLE food or protein: the share of ITS rated, non-free-fed meals that were
// finished (most/all). Treats are NOT excluded here (unlike the overall meals-only rate)
// — this rates the item itself; a treat's rate is a ceiling, so the CARD shows the treat
// tag instead of the number (never "treats 100% finished" → "loved", §11 #1). Floored at
// minRatedMealsForIntakeRate: below it the rate is null (the card shows a "needs a few
// more" hint, never a confident rate off 1–2 meals — a food a pet is starting to refuse
// must not read as a low "preference"). A food whose every logged meal is free-fed has no
// observed intake → null (§11 #6). A LOW rate is descriptive + neutral; a real "started
// refusing" is the floored decline detector's job, not this card.

export interface ItemFinishedRate {
  /** finished/rated in [0,1], or null below the floor / when intake isn't observed. */
  rate: number | null;
  /** Rated, non-free-fed meals behind the rate (the floor denominator). */
  ratedMeals: number;
}

function itemFinishedRate(meals: AnalyticsMeal[], freeFed: FreeFedExclusion): ItemFinishedRate {
  const rated = meals.filter((m) => m.intakeRating != null && !isFreeFedMeal(m, freeFed));
  if (rated.length < ANALYTICS_FLOORS.minRatedMealsForIntakeRate) {
    return { rate: null, ratedMeals: rated.length };
  }
  return { rate: rated.filter(isFinishedMeal).length / rated.length, ratedMeals: rated.length };
}

// ── B-115: exact-timestamp same-food TREAT re-log collapse ───────────────────────
//
/**
 * Collapse exact-timestamp re-logs of the SAME treat food into ONE exposure, BEFORE the
 * ranking cores count. A "multi-piece handful logged per-piece" — one treat-giving entered
 * as N rows that share an identical (foodItemId, occurred_at) — over-counts that treat's
 * protein/food EXPOSURE (count → share → rank → ranking floor). Bounded on the descriptive
 * dashboard, but Top-Protein / Top-Food bridge to the vet report's diet-confounder line,
 * where overstating a confounder's prevalence is the wrong headline for a diet-trial owner
 * (vet-report spec §8.6 / §11) — so the artifact is removed here, once, for both cards.
 *
 * SCOPE — the narrowest SAFE collapse (the Data-Scientist settlement for B-115):
 *   • TREATS ONLY (`food_type='treat'`). Meals are never touched, so the meals-only
 *     finished-rate and the decline detector (§11 #1) cannot regress — this stays entirely
 *     off the clinical intake lane. (A meal can't be eaten twice in one instant either, but
 *     the B-115 concern is treat exposure over-count; treat-scoping bounds the blast radius
 *     to the two ranking cards and keeps the change un-entangled from intake quality.)
 *   • EXACT timestamp, NOT a fuzzy window. Two treat rows at the literal same ms for one
 *     food cannot be two real givings, so collapsing them never erases a genuine exposure.
 *     A time-WINDOW merge could fold two genuinely-separate givings into one and UNDER-count
 *     a confounder the vet needs to SEE — the worse error here (under-count can hide a
 *     diet-trial saboteur; over-count merely inflates a rank). Never-over-collapse dominates,
 *     so we take only the provable duplicate.
 *   • NON-NULL `foodItemId` — a null id can't identify "the same food re-logged," so those
 *     rows pass through (preserve exposure).
 *
 * This is an exact-duplicate ARTIFACT removal (one giving recorded N times), NOT the general
 * symptom episode-collapse the count cards decline (see computeSymptomCounts) — it does not
 * merge distinct feedings into clinical episodes. KNOWN RESIDUAL (flagged for B-115 / real
 * data): every meal entry point today stamps a full-precision `new Date()` (FAB quick-log,
 * the `now`-sourced picker), so a rapid per-tap handful lands on DISTINCT ms and is NOT
 * caught by the exact-ms key — i.e. for the vet-report confounder line this guards the
 * EXIF-collision + future-batch cases, not yet the per-tap handful (the canonical B-115 case).
 * The one stamp-identical trigger reachable today is two EXIF-stamped photos sharing a
 * same-second capture time (second precision, `.000` ms): collapsing ONE giving photographed
 * twice is the desired behavior, while two genuinely-distinct same-second givings merging is a
 * rare over-collapse that errs SAFELY — it under-states, never over-states, treat prevalence.
 * Widening to a small same-food near-window is a Data-Scientist/PM call gated on real-data
 * prevalence (it reintroduces that under-count risk more broadly); exact-ms is the safe floor
 * that ships the precondition now and self-applies to any future batch/quantity log path that
 * writes one timestamp.
 *
 * Pure + order-independent: non-collapsible rows pass through unchanged; the first-seen row of
 * a collapsed group is kept (its protein/label/food_type are identical across the group by
 * construction — one `foodItemId` joins one `food_items` row — so the choice is immaterial).
 */
function collapseTreatRelogs(rows: AnalyticsMeal[]): AnalyticsMeal[] {
  const seen = new Set<string>();
  const out: AnalyticsMeal[] = [];
  for (const m of rows) {
    if (m.foodType === 'treat' && m.foodItemId !== null && Number.isFinite(m.ms)) {
      const key = `${m.foodItemId}\u0000${m.ms}`; // \u0000 separator: cannot occur in a UUID or a number
      if (seen.has(key)) continue; // an exact-timestamp re-log of this treat → already counted
      seen.add(key);
    }
    out.push(m);
  }
  return out;
}

// ── B. Top foods (ranking card) ─────────────────────────────────────────────────

export interface RankedFood {
  foodItemId: string;
  label: string;
  /** food_type so the card can tag a treat topping the list (reads honestly). */
  foodType: string | null;
  count: number;
  /** count / total logged identifiable foods, [0,1] — "share of diet" (drives the bar). */
  shareOfDiet: number;
  /** This food's finished-rate (itemFinishedRate): null below the floor, fully free-fed,
   *  OR a classified treat — a treat's ceiling rate is nulled AT THE SOURCE so no consumer
   *  can render "treats 100% finished → loved" (§11 #1). */
  finishedRate: number | null;
  /** Rated, non-free-fed meals behind finishedRate. */
  ratedMeals: number;
  /** Any logged row classified `food_type='treat'` — finishedRate is null (ceiling, §11 #1). */
  isTreat: boolean;
}

export interface RankOptions {
  /** Max entries returned (default 5). The floor is independent of the cap. */
  limit?: number;
  /** The pet's free-fed bowl spans — a rating logged while its food's bowl was down is
   *  excluded from that item's finished-rate denominator (§11 #6, by date: CUL-1237).
   *  Absent ⇒ no bowl was ever down (pure-core tests pass it explicitly). */
  freeFed?: FreeFedExclusion;
}

/** Pure: most-LOGGED foods, ranked by meal count desc. Descriptive "what's logged most"
 *  — treats are included (and flagged via isTreat) so a frequently-given treat reads
 *  honestly; the meal/treat split lives in getMealTreatComposition. Floored on the number
 *  of identifiable foods (§11 #5). Each entry carries its share of the diet (the bar) and
 *  its own finished-rate (§11 #1 — intake, never "preference"; floored; treat = ceiling).
 *  Exact-timestamp same-treat re-logs are collapsed first (B-115; see collapseTreatRelogs)
 *  so a multi-piece handful entered per-piece is ONE exposure, not N — count/share/floor. */
export function computeTopFoods(rows: AnalyticsMeal[], opts: RankOptions = {}): RankedFood[] | NotEnoughData {
  const limit = opts.limit ?? 5;
  const freeFed = opts.freeFed ?? [];
  // B-115: collapse exact-timestamp same-treat re-logs BEFORE counting so a per-piece
  // handful can't inflate a treat's count/share/floor (meals untouched → finished-rate
  // and the decline lane are unaffected). See collapseTreatRelogs for the exact-ms scope.
  // A mixed bowl is one FEEDING of each food it held, with no rating (spec §5.4, §7.4):
  // it counts toward each food's count and the feeding total once, and toward no food's
  // finished rate.
  const feedings = collapseTreatRelogs(rows).filter((m) =>
    foodExposureRows(m).some((r) => r.foodItemId !== null && !!r.foodLabel),
  );
  if (feedings.length < ANALYTICS_FLOORS.minMealsForRanking) {
    return notEnoughData(feedings.length, ANALYTICS_FLOORS.minMealsForRanking);
  }
  const byFood = new Map<string, AnalyticsMeal[]>();
  for (const m of feedings.flatMap(foodExposureRows)) {
    if (m.foodItemId === null || !m.foodLabel) continue;
    const id = m.foodItemId;
    const arr = byFood.get(id);
    if (arr) arr.push(m);
    else byFood.set(id, [m]);
  }
  const total = feedings.length;
  const ranked: RankedFood[] = [];
  for (const [id, meals] of byFood) {
    // treat-if-ANY row (order-independent) so a mixed/legacy classification errs toward
    // the ceiling-safe direction, not whichever row the DB returned first (adversarial
    // review LOW #2). NOTE: an entirely UNclassified treat (food_type null on every row)
    // still can't be known as a treat — that's a food-classification limit, not B-098.
    const isTreat = meals.some((m) => m.foodType === 'treat');
    const fr = itemFinishedRate(meals, freeFed);
    ranked.push({
      foodItemId: id,
      label: meals[0].foodLabel as string,
      foodType: meals[0].foodType,
      count: meals.length,
      shareOfDiet: meals.length / total,
      // A classified treat carries NO finish-rate AT THE SOURCE (not merely hidden by the
      // card): a treat's ceiling rate must never be able to render as "100% finished →
      // loved", even via a consumer that ignores isTreat (adversarial review LOW #1, §11 #1).
      finishedRate: isTreat ? null : fr.rate,
      ratedMeals: fr.ratedMeals,
      isTreat,
    });
  }
  return ranked
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit);
}

// ── B. Top proteins (ranking card) ──────────────────────────────────────────────

export interface RankedProtein {
  protein: string;
  /** Total protein-EXPOSURE feedings (meals + treats) carrying this protein in the window.
   *  Treats ARE counted (B-111): a chicken treat is real chicken exposure, not noise. */
  count: number;
  /** count / total protein-identified feedings, [0,1] — the share of servings that
   *  CONTAINED this protein (drives the bar). Post-B-351 a serving can contain several
   *  proteins, so these shares no longer sum to 1 across the card — each bar is an
   *  independent "how much of what was logged had this in it", which is the honest
   *  reading of a set and the one the card copy states. */
  shareOfDiet: number;
  /** Meal INTAKE quality: finished-rate over this protein's NON-TREAT meals only (§11 #1 —
   *  a treat's ceiling finish-rate must never inflate it / mask a meal refusal). null below
   *  the per-item floor, fully free-fed, OR a treat-sourced protein (no meal to rate). */
  finishedRate: number | null;
  /** Rated, non-free-fed, NON-TREAT meals behind finishedRate. */
  ratedMeals: number;
  /** This protein reaches the pet ONLY via treats (treat-sourced) — finishedRate is null and
   *  the card shows a "treat" tag instead of a rate (mirrors RankedFood.isTreat). The #1
   *  diet-trial confounder made visible (B-111): a novel-protein elimination trial sabotaged
   *  by an old-protein treat now surfaces here, flagged, instead of vanishing. */
  isTreat: boolean;
}

/** Pure: most-consumed primary protein by EXPOSURE, CANONICALIZED before ranking (so chicken /
 *  Chicken / "Chicken By-Product Meal" pool into one key, not three). Feedings whose protein
 *  canonicalizes to null (junk/unknown/unidentified) are dropped. Floored on the number of
 *  protein-identified feedings (§11 #5).
 *
 *  TREATS ARE INCLUDED, FLAGGED isTreat (B-111, 2026-06-18 — reverses the prior treats-out
 *  rule for THIS card). The §11 #1 "treats out" rule exists for the finished-RATE (treats
 *  finish at a ceiling, masking a meal refusal) — but this card ranks by COUNT = protein
 *  EXPOSURE, where a treat's protein is a genuine, clinically load-bearing exposure: a chicken
 *  treat is the #1 diet-trial confounder (a novel-protein elimination trial sabotaged by an
 *  old-protein treat is exactly what the vet needs to see), and dropping it made that exposure
 *  invisible. So EXPOSURE (count / share / floor) includes treats; INTAKE (finishedRate) stays
 *  meals-only, preserving §11 #1. Mirrors computeTopFoods' include-and-flag stance.
 *
 *  isTreat predicate DELIBERATELY DIFFERS from computeTopFoods' treat-if-ANY: a food_item has
 *  ONE food_type (a mixed row-set is a misclassification, so treat-if-any errs ceiling-safe),
 *  but a PROTEIN legitimately aggregates several foods — "chicken" from kibble + treats is a
 *  MEAL protein, not a treat. So a protein is treat-sourced only when EVERY exposure is a treat
 *  (no meal to rate). A real meal protein therefore keeps its honest finish-rate; only
 *  purely-treat exposure flags. Each entry carries its share of servings (the bar) + its meal
 *  finished-rate (§11 #1).
 *
 *  EXPOSURE IS A RAW FEEDING COUNT — genuinely-separate feedings are never episode-collapsed
 *  (the SAME descriptive stance as computeSymptomCounts: the card answers "how many were logged"
 *  and tracks the History timeline the owner can scroll; episode-collapse is a correlation-engine
 *  refinement, not a descriptive count). The ONE exception is B-115: an exact-timestamp same-food
 *  TREAT re-log (a multi-piece handful entered per-piece) is collapsed to a single exposure by
 *  collapseTreatRelogs BEFORE counting — that is an exact-duplicate ARTIFACT (one giving recorded
 *  N times), not a merge of distinct feedings, and it keeps a treat from inflating its
 *  count/share/rank on the vet-report-bound diet-confounder line (resolves the B-111 adversarial
 *  review CE-H caveat; see collapseTreatRelogs for the exact-ms-only scope + the rapid-per-tap
 *  residual). Meals are never collapsed, so the meals-only finished-rate (§11 #1) is untouched. */
export function computeTopProteins(rows: AnalyticsMeal[], opts: RankOptions = {}): RankedProtein[] | NotEnoughData {
  const limit = opts.limit ?? 5;
  const freeFed = opts.freeFed ?? [];
  const byProtein = new Map<string, AnalyticsMeal[]>();
  let identified = 0;
  // B-115: collapse exact-timestamp same-treat re-logs BEFORE ranking exposure, so a
  // per-piece handful can't inflate a treat protein's count/share/rank/floor (the
  // diet-confounder line bridges to the vet report). Meals untouched → §11 #1 holds.
  for (const m of collapseTreatRelogs(rows)) {
    // B-351 slice 6: a feeding contributes its WHOLE protein set, so a protein that
    // reaches the pet as a hidden SECONDARY (the chicken in a "duck" formula) is counted
    // as the real exposure it is — the same widening the correlation engine got, applied
    // here so the dashboard and the engine cannot disagree about what the pet ate.
    // A MIXED BOWL (spec §5.1, §5.4) is ONE feeding exposing the union of its foods'
    // proteins, each carried by its own component row: type per component, and no
    // rating, so a bowl never reaches a per-protein finished rate.
    const byKey = new Map<string, AnalyticsMeal>();
    for (const r of foodExposureRows(m)) {
      for (const key of readProteinSet(r.proteins, r.primaryProtein)) {
        const held = byKey.get(key);
        // A key carried by a meal component and a treat component reads as a meal.
        if (!held || (held.foodType === 'treat' && r.foodType !== 'treat')) byKey.set(key, r);
      }
    }
    if (byKey.size === 0) continue;
    identified += 1; // treats count as protein EXPOSURE (B-111) — no longer dropped
    for (const [key, r] of byKey) {
      const arr = byProtein.get(key);
      if (arr) arr.push(r);
      else byProtein.set(key, [r]);
    }
  }
  if (identified < ANALYTICS_FLOORS.minMealsForRanking) {
    return notEnoughData(identified, ANALYTICS_FLOORS.minMealsForRanking);
  }
  const ranked: RankedProtein[] = [];
  for (const [protein, feedings] of byProtein) {
    // Treat-sourced ⟺ NO non-treat meal carries this protein (see doc — differs from
    // computeTopFoods' treat-if-any: a protein is a legitimate multi-food aggregation).
    const mealRows = feedings.filter((m) => m.foodType !== 'treat');
    const isTreat = mealRows.length === 0;
    // Finished-rate over NON-TREAT meals only (§11 #1): a treat's ceiling rate never inflates
    // it; a treat-only protein has no meal to rate → null AT THE SOURCE (mirrors computeTopFoods,
    // so no consumer can render "treats 100% finished → loved").
    const fr = itemFinishedRate(mealRows, freeFed);
    ranked.push({
      protein,
      count: feedings.length,
      shareOfDiet: feedings.length / identified,
      finishedRate: isTreat ? null : fr.rate,
      ratedMeals: fr.ratedMeals,
      isTreat,
    });
  }
  return ranked
    .sort((a, b) => b.count - a.count || a.protein.localeCompare(b.protein))
    .slice(0, limit);
}

// ── B. Intake / finished-rate (MEALS ONLY — §11 #1) ─────────────────────────────

export interface IntakeRate {
  /** finishedMeals / ratedMeals, in [0, 1]. */
  rate: number;
  /** Meals rated `most`/`all` (the numerator). */
  finishedMeals: number;
  /** Rated, non-treat, non-free-fed meals (the denominator). */
  ratedMeals: number;
  /** How many rated non-treat meals were excluded because their bowl was down when logged. */
  freeFedExcluded: number;
  /** §11 #6 — set when ≥1 free-fed meal was excluded: intake wasn't directly observed. */
  intakeNotDirectlyObserved: boolean;
}

export interface IntakeRateOptions {
  /** The pet's free-fed bowl spans — a rating logged inside one is excluded from the
   *  denominator (§11 #6, by date: CUL-1237). */
  freeFed: FreeFedExclusion;
}

/**
 * The free-fed exclusion a caller hands the intake predicates (§11 #6): the pet's bowl
 * spans, active AND ended, so a meal is set aside only when ITS food's bowl was down at
 * the moment it was logged (CUL-1086, by date).
 *
 * SPANS ONLY (CUL-1237). This type was once `ReadonlySet<string> | spans`, and the set arm
 * meant "foods free-fed TODAY", applied to every past meal: a kibble refused Sep 10–12
 * and left down from Sep 20 lost all three refusals from History's day headers, the week
 * strip, the Patterns month and the rate card — exactly the cat an owner switches to
 * free-feeding. A bowl set down after a refusal must never excuse it, so the arm that
 * could express that is gone: there is no way left to hand this predicate a food id.
 */
export type FreeFedExclusion = readonly FreeFedIntakeSpan[];

/** True when a meal was a free-fed bowl — its intake isn't directly observed, so it is
 *  excluded from every intake denominator (§11 #6). */
function isFreeFedMeal(m: AnalyticsMeal, freeFed: FreeFedExclusion): boolean {
  return isFreeFedIntakeMeal(m.foodItemId, m.ms, freeFed);
}

/** A meal counts as "finished" at most/all (score ≥ FINISHED_SCORE). ONE definition,
 *  shared by the rate, its sparkline series, and the decline detector's good-meal idea. */
export function isFinishedMeal(m: AnalyticsMeal): boolean {
  return (INTAKE_SCORE[m.intakeRating as string] ?? 0) >= FINISHED_SCORE;
}

/** A meal rated Refused: the ONE refused predicate, shared by the Patterns month
 *  (`lib/monthReads.ts`'s `refusedMealDays`) and History's day facts (`DayFacts.refusedMeals`),
 *  so the two surfaces name and count the same refusals (CUL-1553, CUL-1559). Picked is not
 *  in it: the month counts it as left some, and so does the strip. */
export function isRefusedMeal(m: Pick<AnalyticsMeal, 'intakeRating'>): boolean {
  return m.intakeRating === 'refused';
}

/**
 * Rated, non-treat, non-free-fed meals — the ONE definition of an intake-rate
 * "qualifying meal" (§11 #1 treats-out, §11 #6 free-fed-out), shared by the
 * finished-rate big number (computeIntakeRate), its sparkline shape
 * (computeIntakeRateSeries), the decline calendar (computeIntakeDeclineFrequencyForMonth)
 * and — since CUL-873 — the daily look's withheld predicate (`lib/lookWithheld.ts`).
 *
 * EXPORTED BY CUL-873 (the daily-look spec's E-5), and the export is the point rather
 * than a convenience. T-20 requires the look's record-local arm to read "the intake
 * detector's OWN qualifying set", because the alternative was measured: N-4a's first cut
 * of the emergency door re-derived a meal predicate from the same COLUMN and a refused
 * pill-pocket treat printed *Call your vet today.* Reading the same column is not the
 * same predicate, so the fourth consumer calls this rather than restating it — and the
 * third, the decline calendar, stopped restating it in the same change.
 */
export function qualifyingIntakeMeals(rows: AnalyticsMeal[], freeFed: FreeFedExclusion): AnalyticsMeal[] {
  return rows.filter((m) => isQualifyingIntakeMeal(m, freeFed));
}

/**
 * Was this meal REFUSED OR PICKED AT — the "positive intake fact" half of T-20's
 * record-local arm (`lib/lookWithheld.ts`), on the WSAVA scale this module already owns.
 *
 * `refused` (0) or `picked` (1), never a `some` (2). It is deliberately NOT
 * `!isFinishedMeal` — that inverse would fold `some` in, and a cat who ate half her
 * dinner is not a cat whose eating needs attention.
 *
 * An UNRATED meal is never a refusal. `isFinishedMeal` can default an unknown rating to
 * 0 safely (unrated is genuinely not finished); the same default here would make every
 * unrated bowl a refusal, which is the "a logging gap is not anorexia" defect T-20 struck
 * the second arm for. So this asks the table for a KNOWN score rather than defaulting.
 * Callers reach it through `qualifyingIntakeMeals`, which has already dropped the unrated
 * — the belt is here anyway, because the predicate is the one making the claim.
 */
export function isRefusedOrPickedMeal(m: AnalyticsMeal): boolean {
  return isRefusedOrPickedRating(m.intakeRating);
}

/**
 * Pure: share of MEALS the pet finished (`most`/`all`). The denominator is rated
 * meals with `food_type != 'treat'` (§11 #1 — treats finish at a ceiling rate and
 * would mask a meal refusal) and is NOT free-fed (§11 #6 — a free-fed food's intake
 * isn't directly observed). Below the rated-meal floor → notEnoughData. Treats are
 * never folded in here; they are counted separately by getMealTreatComposition.
 */
export function computeIntakeRate(rows: AnalyticsMeal[], opts: IntakeRateOptions): IntakeRate | NotEnoughData {
  const ratedNonTreat = rows.filter((m) => m.foodType !== 'treat' && m.intakeRating != null);
  const freeFedExcluded = ratedNonTreat.filter((m) => isFreeFedMeal(m, opts.freeFed)).length;
  const denominator = qualifyingIntakeMeals(rows, opts.freeFed);

  if (denominator.length < ANALYTICS_FLOORS.minRatedMealsForIntakeRate) {
    return notEnoughData(denominator.length, ANALYTICS_FLOORS.minRatedMealsForIntakeRate);
  }
  const finished = denominator.filter(isFinishedMeal).length;
  return {
    rate: finished / denominator.length,
    finishedMeals: finished,
    ratedMeals: denominator.length,
    freeFedExcluded,
    intakeNotDirectlyObserved: freeFedExcluded > 0,
  };
}

// ── B. Meal vs treat composition (composition card — §11 #1) ─────────────────────

export interface MealTreatComposition {
  meal: number;
  treat: number;
  other: number;
  /** food_type null/unrecognised (legacy, not yet classified). */
  unclassified: number;
  total: number;
}

/** Pure: counts logged feedings by food_type. Treats are counted SEPARATELY here —
 *  never folded into intake quality (§11 #1). Descriptive (what was logged), never a
 *  judgment on the owner's feeding choices. No floor: an empty split is just the
 *  empty state the card owns. */
export function computeMealTreatComposition(rows: AnalyticsMeal[]): MealTreatComposition {
  const out: MealTreatComposition = { meal: 0, treat: 0, other: 0, unclassified: 0, total: rows.length };
  for (const m of rows) {
    if (m.foodType === 'meal') out.meal += 1;
    else if (m.foodType === 'treat') out.treat += 1;
    else if (m.foodType === 'other') out.other += 1;
    else out.unclassified += 1;
  }
  return out;
}

// ── A. Diet-trial progress ──────────────────────────────────────────────────────
//
// PURE by necessity: `diet_trials` lives in Supabase, NOT local SQLite (it is read in
// hooks/useTrend.ts via supabase.from('diet_trials')). PR 1 adds no schema/sync, so
// there is no local mirror to read. The PR 3 screen fetches the active trial (as
// useTrend already does) and passes it here; this function does the day math. The
// counter is anchored on the trial's `started_at` (a DATE), day-aligned (B-084).

export interface DietTrial {
  /** 'YYYY-MM-DD' (DATE) or ISO — the trial's start. */
  startedAt: string;
  targetDurationDays: number;
  status?: string;
}

export interface DietTrialProgress {
  /** Day 1 = the start day; inclusive elapsed days, clamped ≥ 1. */
  dayCounter: number;
  targetDays: number;
  daysRemaining: number;
  /** dayCounter / targetDays, clamped to [0, 1]. */
  fraction: number;
  /** dayCounter has reached the target (the milestone). */
  complete: boolean;
}

/** Pure: progress toward a diet trial's target, from its start date and `now`.
 *  Returns null only when `startedAt` is unparseable.
 *
 *  THE SINGLE CLIENT-SIDE DAY-MATH PATH (B-421). The trial card, the Home trend
 *  strip and the widget header all call this and nothing else — before B-421 each
 *  had its own arithmetic and the three disagreed by up to two days on one screen
 *  unlock. If a new surface needs "what day of the trial is it", it calls this.
 *
 *  The boundary is LOCAL midnight, defined once in the requirements (§5.1) and
 *  implemented once in `localDayIndexOf`. Deliberately NOT the UTC epoch-day index
 *  this used to compute, and deliberately not the trailing-UTC-window convention
 *  the rest of this module uses for CHARTS: a chart bucket is an analyst's window,
 *  but the day counter is a claim to the owner about the calendar day they are
 *  living in — "Day 14" has to flip when their own midnight passes, not Greenwich's.
 *
 *  This value is a DENOMINATOR. Any surface dividing by it must put its numerator on
 *  the same clock — a local-day count over a UTC-day-keyed numerator is not a ratio,
 *  and renders absurdities like "6 of 5 days logged". `useTrend.ts` and `profile.tsx`
 *  both key their coverage numerator by LOCAL day for exactly this reason; B-417 PR 5
 *  inherits the constraint when it redefines the metric. The vet report keeps its own
 *  counter (`generate-report/report.ts`), which is NOT this one — see B-442.
 *
 *  `timeZone` is optional and every production client caller OMITS it — the device
 *  zone is the owner's midnight. It is here so the boundary can be stated explicitly
 *  (see lib/utils.localDayIndex), which is how this is pinned against the Edge
 *  Function port that has to bucket by `user_profiles.timezone` instead. */
export function getDietTrialProgress(
  trial: DietTrial,
  nowMs: number,
  timeZone?: string,
): DietTrialProgress | null {
  const startIndex = localDayIndexOf(trial.startedAt, timeZone);
  if (startIndex === null || !Number.isFinite(nowMs)) return null;
  const todayIndex = localDayIndex(nowMs, timeZone);
  const dayCounter = trialDayCounter(startIndex, todayIndex);
  const targetDays = Math.max(0, Math.floor(trial.targetDurationDays));
  const daysRemaining = Math.max(0, targetDays - dayCounter);
  const fraction = targetDays > 0 ? Math.min(1, dayCounter / targetDays) : 0;
  const complete = targetDays > 0 && dayCounter >= targetDays;
  return { dayCounter, targetDays, daysRemaining, fraction, complete };
}

// ── A. Intake-decline → HEALTH WATCH (§11 #1; mirrors detection.ts detector ②) ──
//
// The clinically load-bearing one. A declining-intake trend is a non-specific
// DISEASE signal (anorexia; the feline 48h hepatic-lipidosis window) — it routes to
// a HEALTH WATCH and is NEVER softened to "picky"/"preference". The result type
// carries no such field BY CONSTRUCTION, and every flag is `class: 'health_watch'`.
//
// This mirrors detection.ts detector ② exactly (same classification, same floors via
// DECLINE) so the dashboard's client-side watch and the server Signal can never
// disagree. It deliberately does NOT take the dashboard's week/month/3-month window:
// a clinical safety net must use its clinically-validated baseline (14d) and recency
// windows, never a UI-selected range that could dilute "recent" (a 3-month view) or
// be too short to see a baseline (a 1-week view). Sensitivity over specificity, like
// detector ②. Free-fed meals are excluded — a free-fed bowl's rating is unreliable
// and its absence is not a refusal (§11 #6).

/** A single decline trigger, structured for the card to phrase downstream. Carries
 *  NO "picky"/"preference" framing — `class` is always the health-watch route. */
export interface IntakeDeclineFlag {
  trigger: 'consecutive_low' | 'refused_normal_food' | 'sustained_refusal';
  /** Routing marker: a decline is a health concern, never a preference. */
  class: 'health_watch';
  species: Species;
  baselineScore: number;
  recentScore: number;
  daysBelowBaseline: number;
  refusedFoodLabel: string | null;
  ratedMealsConsidered: number;
  /** CUL-2424: every recent rated meal was refused (`consecutive_low` only; detection.ts's mirror). */
  allRefused?: boolean;
  /** CUL-2680: D3 at `nowMs`: an owner who rates meals rated none Most or All, certainly watched,
   *  in the 24 hours to now (detection.ts `withGoodMealFacts`'s mirror). Set on every flag. */
  noGoodMeal24h?: boolean;
  /** The sustained-refusal floor's counts; present on that trigger only (detection.ts's mirror). */
  sustainedRefusal?: {
    meals: number;
    refused: number;
    picked: number;
    some: number;
    days: number;
    windowHours: number;
    /** Refused meals in a row, ending at the last one rated (detection.ts's mirror, CUL-2394). */
    refusedRun?: number;
    /** The window ends at an earlier day's last rating, not now. */
    anchoredToLastRating: boolean;
  };
}

export type IntakeDeclineResult =
  | { status: 'watch'; flags: IntakeDeclineFlag[] }
  | { status: 'none' }
  | NotEnoughData;

export interface IntakeDeclineInput {
  species: Species;
  nowMs: number;
  /** All meals in the clinical baseline lookback (any food_type/rating). */
  meals: AnalyticsMeal[];
  /** This pet's free-fed bowl spans, active and ended — a rating logged while its food's bowl
   *  was down is excluded (§11 #6, by date: CUL-1086, `lib/freeFedIntake.ts`). */
  freeFedSpans: readonly FreeFedIntakeSpan[];
  /** The owner's IANA zone; the day boundary every per-day rule uses (CUL-94). Omitted, the
   *  device's zone, which on the phone IS the owner's. Tests and the parity suite pin it. */
  timeZone?: string;
}

/** Detector ②'s calendar, the client half (CUL-94): `localDayIndex` resolves a valid zone and
 *  falls back to the device zone otherwise. detection.ts's `intakeDayOf` reads the profile zone
 *  and falls back to UTC. The phone stamps its zone into the profile on launch (lib/profile.ts),
 *  so the two calendars match except while an owner has travelled and not yet reopened the app,
 *  when each surface reads the day the owner was in at its last read. */
function intakeDayOf(ms: number, timeZone: string | undefined): number {
  return localDayIndex(ms, timeZone);
}

interface RatedMeal {
  ms: number;
  score: number;
  foodItemId: string | null;
  foodLabel: string | null;
  /** A mixed bowl's composition (CUL-2053), read by Trigger B's two histories only. */
  bowl?: AnalyticsBowl | null;
}

/** Rated 'meal'-type foods only, free-fed excluded, sorted ascending — the exact
 *  classification detection.ts uses (foodType === 'meal' && rating != null), so a
 *  logging gap or a treat can never masquerade as a decline, plus the §11 #6
 *  free-fed exclusion BY DATE through the one shared predicate (CUL-1086). */
function classifyRatedMeals(meals: AnalyticsMeal[], freeFedSpans: readonly FreeFedIntakeSpan[]): RatedMeal[] {
  return meals
    .filter((m) => m.foodType === 'meal' && m.intakeRating != null)
    .filter((m) => !isFreeFedIntakeMeal(m.foodItemId, m.ms, freeFedSpans))
    .map((m) => ({
      ms: m.ms,
      score: INTAKE_SCORE[m.intakeRating as string] ?? 0,
      foodItemId: m.foodItemId,
      foodLabel: m.foodLabel,
      bowl: m.bowl ?? null,
    }))
    .filter((m) => Number.isFinite(m.ms))
    .sort((a, b) => a.ms - b.ms);
}

/**
 * ②'s two relative triggers plus the sustained-refusal floor, the mirror of detection.ts
 * `detectIntakeDeclineCore`: a record with no good meals has no normal to fall from, so the
 * relative triggers stay silent on exactly the cat that is not eating. The floor needs no
 * baseline, runs below the coverage floor, REPLACES `consecutive_low` when both hold (the louder,
 * truer card; adversarial pass 1, B1) and sits beside a refusal.
 */
export function detectIntakeDecline(input: IntakeDeclineInput): IntakeDeclineResult {
  const result = detectIntakeDeclineUnstamped(input);
  if (result.status !== 'watch') return result;
  const noGoodMeal24h = noGoodMeal24hAt(input);
  return { status: 'watch', flags: result.flags.map((f) => ({ ...f, noGoodMeal24h })) };
}

/** D3's window and "an owner who rates meals" (detection.ts `NO_GOOD_MEAL_HOURS`,
 *  `RATES_MEALS_HOURS`; same question, mirrored, C-34). */
const NO_GOOD_MEAL_HOURS = 24;
const RATES_MEALS_HOURS = 7 * 24;

/** CUL-2680: D3 at `nowMs`, the mirror of detection.ts `withGoodMealFacts`. A clock that does not
 *  parse counts as met: the fact can only add the floor. */
function noGoodMeal24hAt(input: IntakeDeclineInput): boolean {
  const nowMs = input.nowMs;
  if (!Number.isFinite(nowMs)) return true;
  const rated = classifyRatedMeals(input.meals, input.freeFedSpans).filter((m) => m.ms <= nowMs);
  const ratesMeals = rated.some((m) => m.ms >= nowMs - RATES_MEALS_HOURS * MS_PER_HOUR);
  const ateWell = rated.some(
    (m) => m.score >= INTAKE_SCORE.most && certainlyWatchedMeal(m, input.freeFedSpans) && m.ms >= nowMs - NO_GOOD_MEAL_HOURS * MS_PER_HOUR,
  );
  return ratesMeals && !ateWell;
}

/** A rating that may clear a floor: certainly watched (detection.ts `certainlyWatchedMeal`). */
function certainlyWatchedMeal(m: RatedMeal, spans: readonly FreeFedIntakeSpan[]): boolean {
  if (mayBeFreeFedIntakeMeal(m.foodItemId, m.ms, spans)) return false;
  if (!m.bowl) return true;
  return (
    m.bowl.status === 'mix' &&
    m.bowl.components.every((c) => c.foodItemId !== null && !mayBeFreeFedIntakeMeal(c.foodItemId, m.ms, spans))
  );
}

function detectIntakeDeclineUnstamped(input: IntakeDeclineInput): IntakeDeclineResult {
  const relative = detectIntakeDeclineRelative(input);
  const flags = relative.status === 'watch' ? relative.flags : [];
  const floor = sustainedRefusalFlag(input);
  if (!floor) return relative;
  return { status: 'watch', flags: [floor, ...flags.filter((f) => f.trigger !== 'consecutive_low')] };
}

/** The floor, a mirror of detection.ts `sustainedRefusalFinding` (CUL-2394, PM ruling (a),
 *  2026-11-29; the reasons are there). A dog: no meal eaten well in 72 hours, three poor meals on
 *  two days. Every other species: only what came after her last meal eaten well counts, 24 hours
 *  from that meal (or her first rating) to NOW, and one refused meal or two poor ones inside 72
 *  hours. Half-eaten meals alone never raise it; only a certainly watched most/all is eaten well. */
function sustainedRefusalFlag(input: IntakeDeclineInput): IntakeDeclineFlag | null {
  const rules = DECLINE.sustainedRefusal;
  const isDog = input.species === 'dog';
  const nowMs = input.nowMs;
  if (!Number.isFinite(nowMs)) return null;
  const rated = classifyRatedMeals(input.meals, input.freeFedSpans).filter((m) => m.ms <= nowMs);
  if (rated.length === 0) return null;
  const windowMs = (isDog ? rules.dog : rules.cat).windowHours * MS_PER_HOUR;
  const latestMs = rated[rated.length - 1].ms;
  const ateWell = INTAKE_SCORE.most;
  // Only a CERTAINLY watched rating clears the floor: never a possible bowl, never a mix with an
  // unknown or possibly free-fed part (detection.ts, CUL-2406 instance 2).
  const goodMeals = rated.filter((m) => m.score >= ateWell && certainlyWatchedMeal(m, input.freeFedSpans));
  const lastGoodMs = goodMeals.length > 0 ? goodMeals[goodMeals.length - 1].ms : null;
  // No meal eaten well: the first rating of any meal, a free-fed bowl's included (detection.ts, pass 2).
  const everyRated = classifyRatedMeals(input.meals, []).filter((m) => m.ms <= nowMs);
  const clockStartMs = lastGoodMs ?? everyRated[0].ms;
  if (!isDog && nowMs - clockStartMs < rules.cat.minHoursSinceGoodMeal * MS_PER_HOUR) return null;
  const pickedOrRefused = (meals: RatedMeal[]): boolean => meals.some((m) => m.score <= PICKED_SCORE);
  const qualifying = (endMs: number): RatedMeal[] | null => {
    const poor = rated.filter((m) => m.ms >= endMs - windowMs && m.ms <= endMs && m.score < ateWell);
    if (isDog) {
      if (lastGoodMs !== null && lastGoodMs >= endMs - windowMs) return null;
      if (poor.length < rules.dog.minMeals || !pickedOrRefused(poor)) return null;
      if (new Set(poor.map((m) => intakeDayOf(m.ms, input.timeZone))).size < rules.dog.minDays) return null;
      return poor;
    }
    const since = poor.filter((m) => lastGoodMs === null || m.ms > lastGoodMs);
    const refusedCount = since.filter((m) => m.score === INTAKE_SCORE.refused).length;
    if (refusedCount >= rules.cat.minRefusedMeals) return since;
    return since.length >= rules.cat.minPoorMeals && pickedOrRefused(since) ? since : null;
  };
  // The 72 hours to now first; the anchored window is a fallback only (detection.ts, pass 3).
  const canAnchor = nowMs - latestMs <= windowMs && intakeDayOf(latestMs, input.timeZone) < intakeDayOf(nowMs, input.timeZone);
  const atNow = qualifying(nowMs);
  // A cat's fuller run at the last rating is the one stated (detection.ts, CUL-2394 pass 1).
  const atLast = canAnchor && (atNow === null || !isDog) ? qualifying(latestMs) : null;
  const anchored = atLast !== null && (atNow === null || atLast.length > atNow.length);
  const recent = anchored ? atLast : atNow;
  if (recent === null) return null;
  const endMs = anchored ? latestMs : nowMs;
  // Down from a good meal so the span never takes it in, up from a first rating so it holds it
  // (detection.ts `hoursSinceClockStart`).
  const elapsedHours = (endMs - clockStartMs) / MS_PER_HOUR;
  const windowHours = isDog
    ? rules.dog.windowHours
    : Math.min(rules.cat.windowHours, Math.max(1, lastGoodMs !== null ? Math.floor(elapsedHours) : Math.ceil(elapsedHours)));
  const days = new Set(recent.map((m) => intakeDayOf(m.ms, input.timeZone)));
  const refused = recent.filter((m) => m.score === INTAKE_SCORE.refused).length;
  const picked = recent.filter((m) => m.score === PICKED_SCORE).length;
  const upToLast = rated.filter((m) => m.ms >= latestMs - windowMs && (lastGoodMs === null || m.ms > lastGoodMs));
  const lastNotRefused = upToLast.map((m) => m.score === INTAKE_SCORE.refused).lastIndexOf(false);
  const mean = recent.reduce((s, m) => s + m.score, 0) / recent.length;
  return {
    trigger: 'sustained_refusal',
    class: 'health_watch',
    species: input.species,
    baselineScore: mean,
    recentScore: mean,
    daysBelowBaseline: days.size,
    refusedFoodLabel: null,
    ratedMealsConsidered: recent.length,
    sustainedRefusal: {
      meals: recent.length,
      refused,
      picked,
      some: recent.length - refused - picked,
      days: days.size,
      windowHours,
      refusedRun: upToLast.length - 1 - lastNotRefused,
      anchoredToLastRating: anchored,
    },
  };
}

/**
 * CUL-1797 — the normals the day-count arm reads: the buffer day's prefixes first (CUL-94), then
 * each split back through the decline to the day it may have begun, each with every buffer prefix.
 * A byte mirror of detection.ts `intakeBaselineReadings` (see the comment there); the parity suite
 * pins it.
 */
function intakeBaselineReadings<T extends { score: number }>(
  meals: readonly T[],
  dayOf: (m: T) => number,
  bufferDay: number,
  minMeals: number,
  minDelta: number,
): T[][] {
  const firstAtOrAfter = (day: number): number => {
    const i = meals.findIndex((m) => dayOf(m) >= day);
    return i < 0 ? meals.length : i;
  };
  const bufferStart = firstAtOrAfter(bufferDay);
  const bufferEnd = firstAtOrAfter(bufferDay + 1);
  const meanOf = (from: number, to: number): number => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += meals[i].score;
    return sum / (to - from);
  };
  // Each day before the buffer, oldest first, against the normal of the days before it that were
  // not low themselves, so a refusal day never lowers the bar a later low day is judged by
  // (adversarial pass 1: a seventh refusal stopped a backward walk one day short).
  const days: { start: number; low: boolean }[] = [];
  let normalSum = 0;
  let normalCount = 0;
  for (let start = 0; start < bufferStart; ) {
    let end = start + 1;
    while (end < bufferStart && dayOf(meals[end]) === dayOf(meals[start])) end++;
    const low = normalCount >= minMeals && meanOf(start, end) <= normalSum / normalCount - minDelta;
    if (!low) {
      for (let i = start; i < end; i++) normalSum += meals[i].score;
      normalCount += end - start;
    }
    days.push({ start, low });
    start = end;
  }
  // The decline is the unbroken run of low days just before the buffer; the day before it is
  // where it may have begun (with no run, the day before the buffer).
  let k = days.length - 1;
  while (k >= 0 && days[k].low) k--;
  const onset = k >= 0 ? days[k].start : days.length > 0 ? days[0].start : bufferStart;
  const readings: T[][] = [];
  for (let split = bufferStart; split >= onset; split--) {
    for (let cut = bufferStart; cut <= bufferEnd; cut++) {
      readings.push([...meals.slice(0, split), ...meals.slice(bufferStart, cut)]);
    }
  }
  return readings;
}

/**
 * CUL-1797 — the refusal arm's second reading of a food's normal: the mean of its daily means,
 * trailing low days (the decline) left out. A byte mirror of detection.ts `normallyEatenDayMean`.
 */
function normallyEatenDayMean<T extends { score: number }>(
  prior: readonly T[],
  dayOf: (m: T) => number,
  floor: number,
  minSamples: number,
  collapseRefusals: boolean,
): number | null {
  const days: { day: number; sum: number; n: number; refused: boolean }[] = [];
  // A day's refusals of the food count once: a refused re-offer is the same refusal again, so
  // refusing harder on a day never lowers its mean (adversarial pass 1). Ratings above refused
  // count each, as offered.
  for (const m of prior) {
    const refused = m.score === 0;
    const last = days[days.length - 1];
    if (last && last.day === dayOf(m)) {
      if (collapseRefusals && refused && last.refused) continue;
      last.sum += m.score;
      last.n++;
      last.refused = last.refused || refused;
    } else {
      days.push({ day: dayOf(m), sum: m.score, n: 1, refused });
    }
  }
  while (days.length > 0 && days[days.length - 1].sum / days[days.length - 1].n < floor) days.pop();
  if (days.reduce((n, d) => n + d.n, 0) < minSamples) return null;
  const mean = days.reduce((sum, d) => sum + d.sum / d.n, 0) / days.length;
  return mean >= floor ? mean : null;
}

/** Exported for `intakeDeclineLocalDay.test.ts` alone: the relative triggers without the floor that
 *  replaces them. Every surface reads `detectIntakeDecline`. */
export function detectIntakeDeclineRelative(input: IntakeDeclineInput): IntakeDeclineResult {
  const nowMs = input.nowMs;
  if (!Number.isFinite(nowMs)) return notEnoughData(0, DECLINE.minRatedMealsForBaseline);

  const ratedMeals = classifyRatedMeals(input.meals, input.freeFedSpans);

  // Coverage floor: too few rated meals → not enough data (NOT an all-clear — §11 #2).
  if (ratedMeals.length < DECLINE.minRatedMealsForBaseline) {
    return notEnoughData(ratedMeals.length, DECLINE.minRatedMealsForBaseline);
  }
  // The raw 14×24h edge, as detection.ts (CUL-94 measured local-day edges and kept this).
  const baselineWindowStart = nowMs - DECLINE.baselineWindowDays * MS_PER_DAY;
  const windowMeals = ratedMeals.filter((m) => m.ms >= baselineWindowStart);
  const todayDay = intakeDayOf(nowMs, input.timeZone);
  if (windowMeals.length < DECLINE.minRatedMealsForBaseline) {
    return notEnoughData(windowMeals.length, DECLINE.minRatedMealsForBaseline);
  }

  const flags: IntakeDeclineFlag[] = [];

  // ── Trigger A: consecutive recent days below baseline ──────────────────────
  // Baseline EXCLUDES the recent days under scrutiny, else a sharp drop dilutes its
  // own baseline and hides itself. Cats fire on a SINGLE below-baseline day (the
  // 48h hepatic-lipidosis window); dogs wait for 2. A day with no rated meal is
  // SKIPPED, never read as a decline — a logging gap is not anorexia.
  const isCat = input.species === 'cat';
  const consecutiveDays = isCat ? DECLINE.cat.consecutiveDaysBelowBaseline : DECLINE.consecutiveDaysBelowBaseline;
  // CUL-94 — the owner's local days, with baseline, buffer and recent tiling the meals: a byte
  // mirror of detection.ts detector ② (see the comment there for the defect this closes). The
  // recent window is N whole local days ending at the ANCHOR — today once today has a rated
  // meal, else yesterday — and the baseline is every window meal before them, with the day just
  // before them read at every cut (so an evening refusal after a good morning can never quiet
  // the card the morning alone would raise). Change one
  // surface, change both; `lib/intakeDeclineParity.test.ts` drives the two real detectors.
  const dayOfMeal = new Map(windowMeals.map((m) => [m, intakeDayOf(m.ms, input.timeZone)] as const));
  const anchorDay = windowMeals.some((m) => dayOfMeal.get(m) === todayDay) ? todayDay : todayDay - 1;
  const firstRecentDay = anchorDay - (consecutiveDays - 1);
  const bufferDay = firstRecentDay - 1;
  const recentDays: { mean: number }[] = [];
  for (let day = anchorDay; day >= firstRecentDay; day--) {
    const dayMeals = windowMeals.filter((m) => dayOfMeal.get(m) === day);
    if (dayMeals.length === 0) continue;
    recentDays.push({ mean: dayMeals.reduce((s, m) => s + m.score, 0) / dayMeals.length });
  }
  // The buffer day read at every cut, then every split back to where the decline may have begun
  // (CUL-1797: the decline never counts as the normal), the accusing reading standing (see
  // detection.ts and `intakeBaselineReadings`).
  if (recentDays.length >= consecutiveDays) {
    const recentMean = recentDays.reduce((s, d) => s + d.mean, 0) / recentDays.length;
    const readings = intakeBaselineReadings(
      windowMeals,
      (m) => dayOfMeal.get(m) as number,
      bufferDay,
      DECLINE.minRatedMealsForBaseline,
      DECLINE.minDeclineDelta,
    );
    for (const baselineMeals of readings) {
      if (baselineMeals.length < DECLINE.minRatedMealsForBaseline) continue;
      const baselineScore = baselineMeals.reduce((s, m) => s + m.score, 0) / baselineMeals.length;
      const allBelow = recentDays.every((d) => d.mean < baselineScore);
      const material = baselineScore - recentMean >= DECLINE.minDeclineDelta;
      // Single-day (cat) path also requires the day to be genuinely low, not one notch.
      const meetsConcernFloor = consecutiveDays > 1 || recentMean <= DECLINE.cat.singleDayConcernCeiling;
      if (allBelow && material && meetsConcernFloor) {
        flags.push({
          trigger: 'consecutive_low',
          class: 'health_watch',
          species: input.species,
          baselineScore,
          recentScore: recentMean,
          daysBelowBaseline: recentDays.length,
          refusedFoodLabel: null,
          ratedMealsConsidered: baselineMeals.length,
          // CUL-2424: a recent mean at the refused score means every recent rated meal was refused.
          allRefused: recentMean === INTAKE_SCORE.refused,
        });
        break;
      }
    }
  }

  // ── Trigger B: refusal of a normally-eaten food ────────────────────────────
  // A food with a solid history of being eaten well, just refused, is meaningful
  // even when overall daily means look ok.
  //
  // MIXED BOWLS (CUL-2053, spec §5.4): a byte port of detection.ts detector ②'s two
  // histories (CUL-2052), parity-pinned in `intakeDeclineLocalDay.test.ts`. Each
  // component's SINGLE-food meals, and the mix's own composition key (whatever its
  // ratio); a refused mix is tested against both, and the finding names the BOWL. An
  // incomplete bowl feeds neither history, but its visible components are tested.
  const byFood = new Map<string, RatedMeal[]>();
  const push = (key: string, m: RatedMeal) => {
    const arr = byFood.get(key) ?? [];
    arr.push(m);
    byFood.set(key, arr);
  };
  for (const m of windowMeals) {
    if (m.bowl) {
      if (m.bowl.status === 'mix') push(`mix|${m.bowl.compositionKey}`, m);
      continue;
    }
    if (!m.foodItemId) continue;
    push(`food|${m.foodItemId}`, m);
  }
  const refusalRecencyStart = nowMs - DECLINE.refusalRecencyDays * MS_PER_DAY;
  // Each history whose LATEST exposure is a recent outright refusal, with that refusal.
  const tested: { meals: RatedMeal[]; latest: RatedMeal }[] = [];
  for (const [, meals] of byFood) {
    const sorted = [...meals].sort((x, y) => x.ms - y.ms);
    tested.push({ meals: sorted, latest: sorted[sorted.length - 1] });
  }
  // A component's history, FOR FIRING ONLY: its single-food meals, alone and with the
  // earlier mixes that held it, and the accusing reading stands. Only a later PLAIN meal
  // stands a component down: a bowl rating never claims a food was eaten (§5.4).
  for (const m of windowMeals) {
    if (!m.bowl) continue;
    for (const c of m.bowl.components) {
      if (!c.foodItemId) continue;
      const singles = byFood.get(`food|${c.foodItemId}`) ?? [];
      if (singles.some((x) => x.ms > m.ms)) continue;
      const earlierMixes = windowMeals.filter(
        (x) => x.ms < m.ms && x.bowl?.status === 'mix' && x.bowl.components.some((y) => y.foodItemId === c.foodItemId),
      );
      const plainBefore = singles.filter((x) => x.ms < m.ms);
      for (const history of [plainBefore, [...plainBefore, ...earlierMixes]]) {
        if (history.length === 0) continue;
        tested.push({ meals: [...history, m].sort((x, y) => x.ms - y.ms), latest: m });
      }
    }
  }
  // A PLAIN refusal after a mixed switch (CUL-2083): the food's latest plain meal is also
  // tested over its plain meals with the earlier mixes that held it. The plain-only
  // reading still stands, so this only adds a finding. Lockstep with detection.ts.
  for (const [key, meals] of byFood) {
    if (!key.startsWith('food|')) continue;
    const foodId = key.slice('food|'.length);
    const sorted = [...meals].sort((x, y) => x.ms - y.ms);
    const latest = sorted[sorted.length - 1];
    const earlierMixes = windowMeals.filter(
      (x) => x.ms < latest.ms && x.bowl?.status === 'mix' && x.bowl.components.some((y) => y.foodItemId === foodId),
    );
    if (earlierMixes.length === 0) continue;
    tested.push({ meals: [...sorted, ...earlierMixes].sort((x, y) => x.ms - y.ms), latest });
  }
  let refusalFlag: IntakeDeclineFlag | null = null;
  // The meal-weighted reading outranks the CUL-1797 by-day one (see detection.ts).
  let refusalFromMealReading = false;
  for (const { meals, latest } of tested) {
    const sorted = meals;
    if (latest.ms < refusalRecencyStart) continue;
    if (latest.score > INTAKE_SCORE.refused) continue; // only an outright refusal trips this
    // `prior` = this food's history on days BEFORE the latest meal's day. We exclude
    // the WHOLE latest calendar day (not a naive slice(0,-1)), so re-logged refusals
    // of one food on one day read as ONE refusal, not a history of refusals. Without
    // this, the earlier same-day refusals fall into `prior`, drag priorMean below
    // normallyEatenScoreFloor, and SILENTLY SUPPRESS the watch the HARDER the pet
    // refuses — an inverse-pseudoreplication false-negative caught by the adversarial
    // review (a dog refusing its food 3× in a day went silent; 1× correctly fired).
    // This client surface led with the fix; detection.ts detector ② now MIRRORS it
    // (B-090, ported + redeployed) — the two decline surfaces have re-converged and
    // can no longer disagree on a same-day re-logged refusal. The DECLINE constants
    // stay a byte-exact mirror of detection.ts DEFAULT_CONFIG.intakeDecline; keep the
    // refusal-arm logic in lock-step too: change one surface, change both.
    // The owner's local day (CUL-94). A bout across LOCAL midnight (CUL-1790) and refusals of the
    // food on an older day (CUL-2696) are read by the second reading (CUL-1797, see detection.ts).
    const latestDay = dayOfMeal.get(latest);
    const prior = sorted.filter((m) => dayOfMeal.get(m) !== latestDay);
    if (prior.length < DECLINE.normallyEatenMinSamples) continue;
    const priorMean = prior.reduce((s, m) => s + m.score, 0) / prior.length;
    const normal =
      priorMean >= DECLINE.normallyEatenScoreFloor
        ? priorMean
        : (normallyEatenDayMean(prior, (m) => dayOfMeal.get(m) as number, DECLINE.normallyEatenScoreFloor, DECLINE.normallyEatenMinSamples, true) ??
          normallyEatenDayMean(prior, (m) => dayOfMeal.get(m) as number, DECLINE.normallyEatenScoreFloor, DECLINE.normallyEatenMinSamples, false));
    if (normal === null) continue;
    const candidate: IntakeDeclineFlag = {
      trigger: 'refused_normal_food',
      class: 'health_watch',
      species: input.species,
      baselineScore: normal,
      recentScore: latest.score,
      daysBelowBaseline: 0,
      refusedFoodLabel: latest.foodLabel,
      ratedMealsConsidered: meals.length,
    };
    // Surface the most-eaten-then-refused food (largest baseline) if several qualify.
    const fromMealReading = priorMean >= DECLINE.normallyEatenScoreFloor;
    if (
      !refusalFlag ||
      (fromMealReading && !refusalFromMealReading) ||
      (fromMealReading === refusalFromMealReading && candidate.baselineScore > refusalFlag.baselineScore)
    ) {
      refusalFlag = candidate;
      refusalFromMealReading = fromMealReading;
    }
  }
  if (refusalFlag) flags.push(refusalFlag);

  return flags.length > 0 ? { status: 'watch', flags } : { status: 'none' };
}

// ── DB read layer (thin wrappers — read SQLite, delegate to the pure cores) ──────

/** Symptom-event rows in [startMs, endMs), soft-deletes excluded. */
async function readSymptomRows(petId: string, startMs: number, endMs: number): Promise<AnalyticsSymptom[]> {
  const db = getDb();
  const rows = await db.getAllAsync<{ event_type: string; occurred_at: string }>(
    `SELECT event_type, occurred_at FROM events
     WHERE pet_id = ? AND deleted_at IS NULL
       AND occurred_at >= ? AND occurred_at < ?`,
    [petId, new Date(startMs).toISOString(), new Date(endMs).toISOString()],
  );
  return rows
    .map((r) => ({ type: r.event_type, ms: Date.parse(r.occurred_at) }))
    .filter((r) => Number.isFinite(r.ms));
}

/** Meal rows in [startMs, endMs) joined to the food cache, soft-deletes excluded. */
async function readMealRows(petId: string, startMs: number, endMs: number): Promise<AnalyticsMeal[]> {
  const db = getDb();
  const rows = await db.getAllAsync<{
    event_id: string;
    food_item_id: string | null;
    intake_rating: string | null;
    occurred_at: string;
    food_type: string | null;
    primary_protein: string | null;
    // Mirrored into food_items_cache as the JSON text `proteinsToCacheText` writes.
    proteins: string | null;
    brand: string | null;
    product_name: string | null;
  }>(
    `SELECT m.event_id, m.food_item_id, m.intake_rating, e.occurred_at,
            f.food_type, f.primary_protein, f.proteins, f.brand, f.product_name
     FROM meals m
     JOIN events e ON e.id = m.event_id
     LEFT JOIN food_items_cache f ON f.id = m.food_item_id
     -- Scope + soft-delete + time all on the events table so this uses the
     -- idx_events_pet_time partial index (matches getTimeline; meals.pet_id has no
     -- local index). The meals→events FK guarantees the meal belongs to this pet.
     WHERE e.pet_id = ? AND e.deleted_at IS NULL
       AND e.occurred_at >= ? AND e.occurred_at < ?`,
    [petId, new Date(startMs).toISOString(), new Date(endMs).toISOString()],
  );
  // MIXED BOWLS (CUL-2053): every meal through the one bowl read; a failed read throws,
  // as the meal read itself does, rather than reading a mix as a meal naming no food.
  const bowls = await loadMealBowls(rows.map((r) => r.event_id));
  return rows
    .map((r): AnalyticsMeal => {
      const ms = Date.parse(r.occurred_at);
      const bowl = bowls.get(r.event_id);
      if (bowl) return analyticsMealOfBowl(ms, r.intake_rating, bowl);
      return {
        ms,
        foodItemId: r.food_item_id,
        foodLabel: foodLabelOf(r.brand, r.product_name),
        foodType: r.food_type,
        primaryProtein: r.primary_protein,
        proteins: proteinsFromCacheText(r.proteins),
        intakeRating: r.intake_rating,
      };
    })
    .filter((r) => Number.isFinite(r.ms));
}

function foodLabelOf(brand: string | null, product: string | null): string | null {
  const label = [brand, product].filter((s) => !!s && s.trim().length > 0).join(' ').trim();
  return label.length > 0 ? label : null;
}

/**
 * This pet's free-fed bowl spans, active AND ended (CUL-1086, by date) — the ONE read every
 * intake surface hands `qualifyingIntakeMeals` (History's day facts and the Patterns month
 * too, CUL-1237), so no two of them can disagree over which bowl was down. Deliberately no join to
 * the food cache: `getActiveArrangementsForPet` inner-joins it, so a food missing from the cache
 * vanished from the phone's exclusion while the server still excluded it — the one route the
 * adversarial pass found to the server staying quiet where the phone would raise.
 */
export async function readFreeFedIntakeSpans(petId: string): Promise<FreeFedIntakeSpan[]> {
  const db = getDb();
  const rows = await db.getAllAsync<{
    food_item_id: string | null;
    created_at: string | null;
    active_from: string | null;
    active_until: string | null;
    ended_at: string | null;
  }>(
    `SELECT food_item_id, created_at, active_from, active_until, ended_at FROM feeding_arrangements
     WHERE pet_id = ? AND method = 'free_choice' AND deleted_at IS NULL`,
    [petId],
  );
  return parseFreeFedIntakeSpans(
    rows.map((r) => ({
      foodItemId: r.food_item_id,
      createdAt: r.created_at,
      activeFrom: r.active_from,
      activeUntil: r.active_until,
      endedAt: r.ended_at,
    })),
  );
}

// ── Public DB-backed metrics (the names PR 2/3 call) ─────────────────────────────
//
// Error contract: these read-only wrappers PROPAGATE a local-DB error to the caller
// (they do not swallow it — matching lib/db.ts's read functions). The PR 2/3 screen
// owns the try/catch → empty/error state. This is deliberate fail-CLOSED for §11 #6:
// if the bowl spans can't be resolved, getIntakeRate throws rather than show a rate
// computed without the free-fed exclusion.

export async function getSymptomCounts(
  petId: string,
  window: AnalyticsWindow,
  nowMs: number = Date.now(),
): Promise<SymptomCount[]> {
  const range = calendarWindow(window, nowMs);
  const rows = await readSymptomRows(petId, range.priorStartMs, range.currentEndMs);
  return computeSymptomCounts(rows, range);
}

export async function getSymptomFrequencyByDay(
  petId: string,
  window: AnalyticsWindow,
  nowMs: number = Date.now(),
): Promise<DayFrequencyBucket[]> {
  const range = calendarWindow(window, nowMs);
  const rows = await readSymptomRows(petId, range.currentStartMs, range.currentEndMs);
  return computeSymptomFrequencyByDay(rows, range);
}

/** Symptom-frequency buckets for a named UTC calendar month — the paginated calendar's
 *  per-month data (B-309, Calendar v3 N5b). Empty array for a future month (no query). */
export async function getSymptomFrequencyByMonth(
  petId: string,
  m: CalendarMonth,
  nowMs: number = Date.now(),
): Promise<DayFrequencyBucket[]> {
  const range = calendarMonthRange(m, nowMs);
  if (range.lastDayIndex < range.firstDayIndex) return [];
  const rows = await readSymptomRows(petId, range.startMs, range.endMs);
  return computeSymptomFrequencyForMonth(rows, m, nowMs);
}

/** Unfinished-meal frequency buckets for a named UTC calendar month — the "Meals" intake
 *  calendar's per-month data (B-310). Reads meals + the bowl spans (§11 #6) and delegates
 *  to the pure core. Empty array for a future month (no query). */
export async function getIntakeDeclineByMonth(
  petId: string,
  m: CalendarMonth,
  nowMs: number = Date.now(),
): Promise<DayFrequencyBucket[]> {
  const range = calendarMonthRange(m, nowMs);
  if (range.lastDayIndex < range.firstDayIndex) return [];
  const [meals, freeFed] = await Promise.all([
    readMealRows(petId, range.startMs, range.endMs),
    readFreeFedIntakeSpans(petId),
  ]);
  return computeIntakeDeclineFrequencyForMonth(meals, freeFed, m, nowMs);
}

/** The UTC calendar month of this pet's earliest non-deleted event — the calendar's
 *  "page back to here" floor (bounded oldest-data → current month). null when the pet has
 *  no events at all. Reads ALL event types (not just symptoms): the drill-in makes a
 *  meal-only month meaningful, so paging should reach the whole logging history, not just
 *  months that happen to carry the charted symptom. */
export async function getEarliestEventMonth(petId: string): Promise<CalendarMonth | null> {
  const db = getDb();
  const row = await db.getFirstAsync<{ occurred_at: string }>(
    `SELECT occurred_at FROM events
     WHERE pet_id = ? AND deleted_at IS NULL
     ORDER BY occurred_at ASC LIMIT 1`,
    [petId],
  );
  if (!row) return null;
  const ms = Date.parse(row.occurred_at);
  return Number.isFinite(ms) ? utcMonthOf(ms) : null;
}

export async function getTopFoods(
  petId: string,
  window: AnalyticsWindow,
  nowMs: number = Date.now(),
  opts: RankOptions = {},
): Promise<RankedFood[] | NotEnoughData> {
  const range = calendarWindow(window, nowMs);
  const [rows, freeFed] = await Promise.all([
    readMealRows(petId, range.currentStartMs, range.currentEndMs),
    readFreeFedIntakeSpans(petId),
  ]);
  return computeTopFoods(rows, { ...opts, freeFed: opts.freeFed ?? freeFed });
}

export async function getTopProteins(
  petId: string,
  window: AnalyticsWindow,
  nowMs: number = Date.now(),
  opts: RankOptions = {},
): Promise<RankedProtein[] | NotEnoughData> {
  const range = calendarWindow(window, nowMs);
  const [rows, freeFed] = await Promise.all([
    readMealRows(petId, range.currentStartMs, range.currentEndMs),
    readFreeFedIntakeSpans(petId),
  ]);
  return computeTopProteins(rows, { ...opts, freeFed: opts.freeFed ?? freeFed });
}

export async function getIntakeRate(
  petId: string,
  window: AnalyticsWindow,
  nowMs: number = Date.now(),
): Promise<IntakeRate | NotEnoughData> {
  const range = calendarWindow(window, nowMs);
  const [rows, freeFed] = await Promise.all([
    readMealRows(petId, range.currentStartMs, range.currentEndMs),
    readFreeFedIntakeSpans(petId),
  ]);
  return computeIntakeRate(rows, { freeFed });
}

/** Current + prior finished-rate, for the intake card's "vs last {window}" read (B-098). */
export interface IntakeRateComparison {
  current: IntakeRate | NotEnoughData;
  prior: IntakeRate | NotEnoughData;
}

/**
 * The finished-rate for the current window AND the prior comparable window, so the card
 * can show "down from 41% last month" (B-098; closes the B-093 prior-rate gap). ONE
 * span read is applied to BOTH windows, and each meal is judged by the bowl that was down
 * when IT was logged (CUL-1237). The old note here ("we don't store historical free-fed
 * state … a food free-fed now was almost certainly free-fed last month") is what made a
 * food going free-choice erase its prior refusals; the arrangement rows were always
 * dated, and since migration 076 they carry the take-up instant too. Each side
 * floors independently, so a thin prior simply yields no comparison (the card omits the
 * delta line), never a made-up baseline.
 */
export async function getIntakeRateWithPrior(
  petId: string,
  window: AnalyticsWindow,
  nowMs: number = Date.now(),
): Promise<IntakeRateComparison> {
  const range = calendarWindow(window, nowMs);
  const [currentRows, priorRows, freeFed] = await Promise.all([
    readMealRows(petId, range.currentStartMs, range.currentEndMs),
    readMealRows(petId, range.priorStartMs, range.priorEndMs),
    readFreeFedIntakeSpans(petId),
  ]);
  return {
    current: computeIntakeRate(currentRows, { freeFed }),
    prior: computeIntakeRate(priorRows, { freeFed }),
  };
}

export async function getMealTreatComposition(
  petId: string,
  window: AnalyticsWindow,
  nowMs: number = Date.now(),
): Promise<MealTreatComposition> {
  const range = calendarWindow(window, nowMs);
  const rows = await readMealRows(petId, range.currentStartMs, range.currentEndMs);
  return computeMealTreatComposition(rows);
}

/**
 * DB wrapper for the clinical decline detector. Reads the last INTAKE_READ_DAYS of meals + the bowl spans, then runs the pure
 * detector. Window-INDEPENDENT by design — see detectIntakeDecline. `species` is
 * passed by the caller (lib/ stays free of the pet store).
 */
/**
 * This pet's QUALIFYING meals in [startMs, endMs), newest first — the read behind the
 * daily look's record-local withheld arm (CUL-873, T-20).
 *
 * A wrapper, not a new query: `readMealRows` + `readFreeFedIntakeSpans` (by date, CUL-1086) + the shared
 * `qualifyingIntakeMeals` filter, in that order, so the look can never see a meal the
 * intake detectors would have excluded. The free-fed read is the reason this lives here
 * rather than in `lib/lookWithheld.ts` — the exclusion set is per-pet arrangement state
 * this module already resolves, and a second resolution is a second chance to disagree.
 *
 * PROPAGATES a local-DB error, like every read wrapper in this section: the look's loader
 * catches it and fails CLOSED. Newest first because the arm asks about "the last three".
 */
export async function getQualifyingIntakeMeals(
  petId: string,
  startMs: number,
  endMs: number,
): Promise<AnalyticsMeal[]> {
  // By date, the detector's own exclusion (CUL-1086): T-20 reads what the detector reads.
  const [meals, freeFedSpans] = await Promise.all([
    readMealRows(petId, startMs, endMs),
    readFreeFedIntakeSpans(petId),
  ]);
  return qualifyingIntakeMeals(meals, freeFedSpans).sort((a, b) => b.ms - a.ms);
}

/** The mirror of generate-signal/index.ts `LOOKBACK_DAYS` (same question: how far back the intake
 *  check can see a last meal eaten well). */
export const INTAKE_READ_DAYS = 180;

export async function getIntakeDecline(
  petId: string,
  species: Species,
  nowMs: number = Date.now(),
): Promise<IntakeDeclineResult> {
  // 180 days, the server's own meal pull (generate-signal LOOKBACK_DAYS): the cat's floor counts
  // from her last meal eaten well, and with 14 days a good meal 20 days back was a clock the
  // server started and the phone could not see (CUL-2394).
  // Day-align the read window (the B-084 lesson) so it is a SUPERSET of what the
  // detector's internal baseline filter uses. detectIntakeDecline keeps the raw
  // `nowMs - baselineWindowDays*MS_PER_DAY` filter (a faithful detection.ts mirror);
  // reading from the start of the earliest calendar day guarantees we never
  // under-fetch the meals that filter then selects.
  const todayIndex = Math.floor(nowMs / MS_PER_DAY);
  const startMs = (todayIndex - INTAKE_READ_DAYS) * MS_PER_DAY;
  const endMs = (todayIndex + 1) * MS_PER_DAY;
  const [meals, freeFedSpans] = await Promise.all([
    readMealRows(petId, startMs, endMs),
    readFreeFedIntakeSpans(petId),
  ]);
  return detectIntakeDecline({ species, nowMs, meals, freeFedSpans });
}
