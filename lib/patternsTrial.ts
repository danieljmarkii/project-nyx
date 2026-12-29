// The Patterns "The trial so far" panel (Signals v2 / B-755 PR 9, CUL-11). Spec:
// docs/nyx-signals-v2-requirements.md §4.5 (the Patterns panels), §2 L2 (the
// trial-response lane this mirrors client-side), §3 + G9 (the one timing predicate),
// §6 (the guardrail spine).
//
// §4.5 asks for "phenotype rows + diet-structure rows + the 'shows what, not why'
// line", computed client-side THROUGH `lib/mealTiming.ts` (G9). This is the client
// mirror of the engine's L2 lane's context rows — but it is NOT the Signal trial card
// (that is event-driven and carries the baseline contrast, PR 6). This panel is the
// standing, always-there "here is what the record shows during the trial" view: the
// per-phenotype vomit-timing counts and the diet-structure of the trial era, with the
// honesty line that says the record shows WHAT, never WHY.
//
// ── TWO BORROWED PREDICATES, ZERO NEW DEFINITIONS ─────────────────────────────
//
//   • Meal-relative timing runs through `lib/mealTiming.ts` (G9) — the SAME
//     `buildTimingDistribution` inputs as the Timing panel, shared via
//     `lib/patternsTiming.ts`'s exported reads. There is no second timing math here.
//   • The trial's LENGTH ("Day N of M") comes from `getDietTrialProgress`
//     (`lib/analytics.ts`) — the single client-side day-math path (B-421). This file
//     does no day arithmetic of its own.
//
// ── THE EVIDENCE WINDOW IS `exposureRange`, NEVER THE COVERAGE `range` ─────────
//
// The phenotype + structure counts are EVIDENCE bounds: losing an in-trial row
// changes what the panel SAYS. The diet-trial spec's hardest-won rule (CLAUDE.md,
// the B-494 lineage) is that such a consumer reads `TrialFacts.exposureRange` — the
// window every count was computed over — and NEVER the coverage `range`, which is
// clipped at both ends for the denominator's sake and would silently delete logged
// rows to make a ratio behave. So this panel windows on `exposureRange`, and the
// `range*` fields never appear here.
//
// ── STRUCTURE: pure core + thin DB wrapper (the lib/analytics.ts convention) ──

import { getDietTrialProgress } from './analytics';
import { getDb } from './db';
import { REFUSAL_VET_TAIL } from './signalCopy';
import { loadTrialPredicateFacts } from './dietTrialFacts';
import {
  classifyEpisodeSet,
  collapseEpisodes,
  DEFAULT_MEAL_TIMING_CONFIG,
  type FreeFedSpan,
  type MealTimingConfig,
  type OnsetConfidence,
  type TimingBand,
} from './mealTiming';
import {
  readCorrelationSymptomMs,
  readFeedingRows,
  readFreeFedSpans,
  readVomitOnsets,
  timingBandLabel,
  type FeedingRow,
  type TimingBandRow,
} from './patternsTiming';
import { usePetStore } from '../store/petStore';
import { localDayIndex } from './utils';

// ── The render model ──────────────────────────────────────────────────────────

export interface TrialPhenotypeFacts {
  /** Rapid / mid / long counts of TIMEABLE vomit episodes IN the trial window. */
  bandRows: [TimingBandRow, TimingBandRow, TimingBandRow];
  /** Timeable episodes in-window (the "N timed of M" numerator). */
  timeableCount: number;
  /** In-window episodes that couldn't be timed — disclosed, never imputed. */
  untimedCount: number;
  /** Every in-window vomit episode (timeable + untimed). */
  totalCount: number;
  /** Of the in-window LONG-band episodes, those whose last bowl before the onset was refused
   *  (CUL-1195, `lib/mealTiming`'s `afterRefusal`) — a subset of the long row, never added to it. */
  longAfterRefusalCount: number;
}

export interface TrialStructureFacts {
  /** treats ÷ classifiable (meal+treat) feedings in-window; null when none classifiable.
   *  The observable half of the RTM confound (§2 L2), never a verdict on the owner. */
  treatShare: number | null;
  /** meal-type feedings ÷ distinct logged days in-window; null when no logged days. */
  mealsPerDay: number | null;
  /** Distinct local days in-window carrying ≥1 logged feeding. */
  loggedDays: number;
  /** meal + treat feedings behind `treatShare`. */
  classifiableFeedings: number;
}

export interface TrialSoFarModel {
  /** `diet_trials.food_label` / the joined food — for the context line. */
  foodLabel: string | null;
  dayCounter: number;
  targetDays: number;
  /** dayCounter > targetDays — the B-422 overrun (the window you set is done). */
  overrun: boolean;
  phenotype: TrialPhenotypeFacts;
  structure: TrialStructureFacts;
  config: MealTimingConfig;
}

export interface TrialSoFarInput {
  progress: { dayCounter: number; targetDays: number } | null;
  /** The EVIDENCE window (§ header). Null ⇒ no panel — the window can't be placed. */
  exposureRange: { startDayIndex: number; endDayIndex: number } | null;
  foodLabel: string | null;
  vomitOnsets: { ms: number; confidence: OnsetConfidence | null }[];
  feedings: FeedingRow[];
  freeFedSpans: FreeFedSpan[];
  /** Instants of ALL correlation-symptom events (vomit + diarrhea + itch + scratch +
   *  skin_reaction), any confidence — the symptom half of the `loggedDays` denominator,
   *  so it matches the engine's `loggedDaysIn` (feeding OR symptom day) rather than a
   *  feeding-only count. */
  symptomEventMs: number[];
  /** Injected so tests pin the day mapping and the prod path passes the device-zone
   *  `localDayIndex` — the SAME basis `exposureRange`'s indices are on. */
  dayIndexOf: (ms: number) => number | null;
  config?: MealTimingConfig;
}

/**
 * PURE: the trial-era phenotype + diet-structure facts, ALL timing through
 * `lib/mealTiming` (G9), windowed to the sanctioned `exposureRange`. Returns null when
 * there is no placeable window (no running/graced trial, or an unparseable start) — the
 * caller renders nothing.
 */
export function buildTrialSoFar(input: TrialSoFarInput): TrialSoFarModel | null {
  const { progress, exposureRange } = input;
  if (!progress || !exposureRange) return null;
  const config = input.config ?? DEFAULT_MEAL_TIMING_CONFIG;

  const inWindow = (ms: number): boolean => {
    const di = input.dayIndexOf(ms);
    return di !== null && di >= exposureRange.startDayIndex && di <= exposureRange.endDayIndex;
  };

  // Phenotype: collapse the FULL vomit list (the mealTiming contract), classify every
  // episode through the ONE predicate, THEN window — collapse-then-window, never the
  // reverse (a straddling bout must collapse before it is placed in or out of the era).
  const episodes = collapseEpisodes(
    input.vomitOnsets.filter((e) => Number.isFinite(e.ms)),
    config.episodeGapHours,
  );
  const dist = classifyEpisodeSet(
    episodes.map((e) => ({ onsetMs: e.ms, confidence: e.confidence })),
    input.feedings,
    input.freeFedSpans,
    config,
  );
  const eligibleInWindow = dist.eligible.filter((e) => inWindow(e.onsetMs));
  const untimedInWindow = dist.ineligible.filter((e) => inWindow(e.onsetMs)).length;
  const bandRow = (band: TimingBand): TimingBandRow => {
    const mins = eligibleInWindow.filter((e) => e.band === band).map((e) => e.minutesSinceFeeding);
    return {
      band,
      count: mins.length,
      medianMinutes: mins.length ? median(mins) : null,
    };
  };

  // Diet-structure (§2 L2 context rows). Mirrors the engine's `dietStructureInWindow` +
  // `loggedDaysIn`: treatShare over classifiable (meal+treat) feedings; mealsPerDay over
  // distinct LOGGED days — a day with a feeding OR a correlation-symptom event (a refused
  // bowl is a logged day), NOT feeding-only, so the panel and the engine compute the same
  // rate for the same window (code-reviewer #3). A context row, never a verdict.
  let meals = 0;
  let treats = 0;
  const loggedDaySet = new Set<number>();
  for (const f of input.feedings) {
    if (!inWindow(f.ms)) continue;
    const di = input.dayIndexOf(f.ms);
    if (di !== null) loggedDaySet.add(di);
    if (f.foodType === 'meal') meals++;
    else if (f.foodType === 'treat') treats++;
  }
  for (const ms of input.symptomEventMs) {
    if (!inWindow(ms)) continue;
    const di = input.dayIndexOf(ms);
    if (di !== null) loggedDaySet.add(di);
  }
  const classifiable = meals + treats;
  const loggedDays = loggedDaySet.size;

  return {
    foodLabel: input.foodLabel,
    dayCounter: progress.dayCounter,
    targetDays: progress.targetDays,
    overrun: progress.targetDays > 0 && progress.dayCounter > progress.targetDays,
    phenotype: {
      bandRows: [bandRow('rapid'), bandRow('mid'), bandRow('long')],
      timeableCount: eligibleInWindow.length,
      untimedCount: untimedInWindow,
      totalCount: eligibleInWindow.length + untimedInWindow,
      longAfterRefusalCount: eligibleInWindow.filter((e) => e.band === 'long' && e.afterRefusal).length,
    },
    structure: {
      treatShare: classifiable > 0 ? treats / classifiable : null,
      mealsPerDay: loggedDays > 0 ? meals / loggedDays : null,
      loggedDays,
      classifiableFeedings: classifiable,
    },
    config,
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

// ── Copy (pure — nyx-voice + the §6 guardrail spine) ──────────────────────────
//
// Count-anchored, never verdicted (§2 L2): no "working", "helping", "improving",
// "ruled out", "clean". The phenotype rows reuse the Timing panel's timing-only band
// labels (G9 — one set of words too). The honesty line IS the "shows what, not why"
// line: a calmer or busier stretch during a trial can happen on its own (RTM), so the
// panel shows the change and hands the WHY to the vet (G1).

export function trialPanelTitle(): string {
  return 'The trial so far';
}

/** "Royal Canin HP · Day 23 of 56" — the context line under the title. Overrun reads
 *  "Day 61 — the 56-day window is done", never "Day 61 of 56". */
export function trialContextLine(model: TrialSoFarModel): string {
  const dayPart = model.overrun
    ? `Day ${model.dayCounter} — the ${model.targetDays}-day window is done`
    : `Day ${model.dayCounter} of ${model.targetDays}`;
  return model.foodLabel ? `${model.foodLabel} · ${dayPart}` : dayPart;
}

export { timingBandLabel };

/**
 * Which phenotype form the surface renders — the branch that stops a just-started or
 * a dermatologic (indication-blind, §2 L2) trial from showing a wall of "— 0" rows
 * that reads as an all-clear (absence ≠ wellness; the pm-feature-review's blocking
 * catch). Three states, each the safe rendering of its record:
 *   • `rows`         — ≥1 timeable episode: the band counts (the real distribution).
 *   • `none_timeable` — episodes logged but none placeable against a meal: an honest
 *                       line that DISCLOSES the episodes (never hides burden), no zero rows.
 *   • `empty`        — no vomiting logged in the trial window at all: the caller drops
 *                       the whole phenotype section. NO absence sentence is rendered —
 *                       "no vomiting during the trial" is exactly the reassurance-on-
 *                       absence the diet-trial G2 lesson forbids; omission is not a claim.
 */
export type TrialPhenotypeState = 'rows' | 'none_timeable' | 'empty';

export function trialPhenotypeState(p: TrialPhenotypeFacts): TrialPhenotypeState {
  if (p.totalCount === 0) return 'empty';
  if (p.timeableCount === 0) return 'none_timeable';
  return 'rows';
}

/** The `none_timeable` line — DISCLOSES the logged episodes (surfaces burden), then
 *  states none could be timed. Never "no vomiting" (there was), never reassuring. */
export function trialNoneTimeableLine(p: TrialPhenotypeFacts): string {
  const eps = p.totalCount === 1 ? 'episode' : 'episodes';
  return `${p.totalCount} vomiting ${eps} logged during the trial — none could be timed against a meal.`;
}

/** The phenotype denominator: "N timed of M vomiting episodes". Both numbers, always
 *  (§9). Only rendered in the `rows` state — the `empty`/`none_timeable` states have
 *  their own copy, so this never prints "0 timed of 0". */
export function trialPhenotypeSampleLine(p: TrialPhenotypeFacts): string {
  const eps = p.totalCount === 1 ? 'episode' : 'episodes';
  return `${p.timeableCount} timed of ${p.totalCount} vomiting ${eps} during the trial`;
}

/** The untimed disclosure for the trial window — a count, never imputed. Null when
 *  every in-window episode could be timed. */
export function trialPhenotypeUntimedLine(p: TrialPhenotypeFacts): string | null {
  if (p.untimedCount <= 0) return null;
  return p.untimedCount === 1
    ? `1 more episode couldn't be timed against a meal.`
    : `${p.untimedCount} more episodes couldn't be timed against a meal.`;
}

/** CUL-1195 — PROVISIONAL wording (Dr. Chen at CUL-583, nyx-voice), the Signal card's line on
 *  this panel: how many of the trial's long-band episodes followed a refused bowl. The long band
 *  is timed from the last meal eaten, so a cat refusing the trial diet and vomiting minutes later
 *  reads "6h or more after eating" without it. Present-only (null at zero — never "none followed a
 *  refused meal", which would reassure over bowls rated only by exception). */
export function trialPhenotypeRefusalLine(p: Pick<TrialPhenotypeFacts, 'bandRows' | 'longAfterRefusalCount'>, config: MealTimingConfig): string | null {
  const long = p.bandRows.find((r) => r.band === 'long')?.count ?? 0;
  const k = Math.min(p.longAfterRefusalCount, long);
  if (k < 1) return null;
  const eps = long === 1 ? 'episode' : 'episodes';
  return `${k} of the ${long} ${eps} ${timingBandLabel('long', config)} followed a refused meal. ${REFUSAL_VET_TAIL}`;
}

/** The treat-share row value, e.g. "7% of meals & treats" — or the honest no-data form.
 *  Names the ACTUAL denominator (classifiable = meal + treat feedings), never the
 *  misleading "of feedings": `other`/unclassified feedings are excluded from the share,
 *  so quoting it over "feedings" would misstate it (the adversarial-reviewer's
 *  denominator-transparency catch; §9). */
export function trialTreatShareValue(s: TrialStructureFacts): string {
  if (s.treatShare === null) return 'no meals or treats logged';
  return `${Math.round(s.treatShare * 100)}% of meals & treats`;
}

/** The meals-per-day row value, e.g. "2.1 per day" — or the honest no-data form. */
export function trialMealsPerDayValue(s: TrialStructureFacts): string {
  if (s.mealsPerDay === null) return 'no days logged';
  return `${s.mealsPerDay.toFixed(1)} per day`;
}

/** The "shows what, not why" line (§4.5). Carries the RTM honesty verbatim in
 *  register: the record shows the change; it never claims the trial caused it. */
export function trialHonestyLine(): string {
  return 'This shows what the record holds during the trial, not why it changed — a calmer or busier stretch can happen on its own. Your vet reads the why.';
}

// ── DB wrapper (thin — reads local state, delegates to the pure core) ─────────

/**
 * The "trial so far" panel data for a pet, or null when there is no card-eligible
 * trial (or its record could not be read/placed). Loads the trial via the ONE
 * predicate-facts loader (for `exposureRange` + `foodLabel`), the day-count via the ONE
 * day-math path, and the timing inputs via the shared Patterns reads.
 */
export async function getTrialPanel(petId: string): Promise<TrialSoFarModel | null> {
  // The pet may have been removed between the caller's focus and this read; a missing
  // row simply yields no panel. (`pets`/`activePet` are kept consistent in one atomic
  // store `set`, so reading from `pets` needs no `activePet` fallback.)
  const pet = usePetStore.getState().pets.find((p) => p.id === petId);
  if (!pet) return null;

  const nowMs = Date.now();
  const core = await loadTrialPredicateFacts(
    { id: pet.id, name: pet.name, species: pet.species, sex: pet.sex },
    nowMs,
  );
  // No trial, or a trial whose record could not be read/computed → no panel. The
  // Home trial card owns the live/unreadable trial states; the Patterns panel is
  // additive context and simply stays absent.
  if (!core || !core.facts || !core.facts.exposureRange) return null;

  const progress = getDietTrialProgress(
    { startedAt: core.trial.startedAt, targetDurationDays: core.trial.targetDurationDays },
    nowMs,
  );
  if (!progress) return null;

  const [vomitOnsets, feedings, freeFedSpans, symptomEventMs] = await Promise.all([
    readVomitOnsets(petId),
    readFeedingRows(petId),
    readFreeFedSpans(petId),
    readCorrelationSymptomMs(petId),
  ]);

  return buildTrialSoFar({
    progress: { dayCounter: progress.dayCounter, targetDays: progress.targetDays },
    exposureRange: core.facts.exposureRange,
    foodLabel: core.trial.foodLabel ?? null,
    vomitOnsets,
    feedings,
    freeFedSpans,
    symptomEventMs,
    dayIndexOf: (ms) => localDayIndex(ms),
  });
}
