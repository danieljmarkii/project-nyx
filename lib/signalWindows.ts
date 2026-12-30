// The Signal's ONE window predicate (Design v2 — the whole day, D2-3 · CUL-1065;
// design authority `docs/culprit-design-v4-mockups.html` §01 / §03 / §06).
//
// Round 3 drew the card's bars over one set of weeks and its line over another, and the
// data read caught it: "the card's bars and its line read two different windows". So the
// weeks the card's bars draw, the numbers its line states, the two windows the screen
// compares and the lanes the screen lays are all derived HERE, from one `today` and one
// finding, and the components only draw what they are handed. Adding the bars yields the
// line's numbers by construction (C-4: two counts over one population partition it), and
// the property test in `signalWindows.test.ts` says so over random records.
//
// DAY KEYS, NEVER INSTANTS (C-29, D2-1's contract). Every input here is a local day key
// (`YYYY-MM-DD`); a caller with instants goes through `episodeDaysOf` first, which is also
// where a re-logged bout collapses to one episode. This module never reads a clock, a
// store or the database.
//
// THE WEEKS. Seven-day blocks ENDING TODAY, not Sunday-start weeks (CUL-1217, GC-4 ruled
// (a) on CUL-1225: named episodes over the engine's windows, on local days). The engine
// counts a rolling week — `[now − 7d, now)` — and a 56-day lookback is eight of them, so
// the bars draw exactly those: the last bar is "the last 7 days", the one before it "the 7
// before", and "the last 8 weeks" is eight bars, never nine (WBC-1). Calendar weeks put a
// Tuesday-to-Saturday run in "last week" on a Monday while the sentence said "this week"
// (BRK-3). Enough blocks to cover the finding's lookback (`windowDays`), and the running
// trial when it is longer, capped so a long overrun still draws a readable chart (the mark
// then says "before these weeks", C-37, never drops). The line reads the last two blocks
// and nothing else, and `lib/signalCounts.ts` states every other number off the same model.
//
// THE COMPARE. Two windows of EQUAL length that never overlap. On a running trial they are
// the trial's own days (day 1 through today — the day counter) and the same number of
// days immediately before it; without a trial, the two halves of the finding's lookback,
// ending today — never shorter than a week each (CUL-1217, GC-3): a 7-day finding's halves
// were two 3-day windows that left its seventh day in neither, so a finding whose lookback
// is under two weeks compares its own week pair (the last 7 days · the 7 before), the pair
// the engine's sentence counts. A REFLECTION draws no compare at all (CUL-1359): its claim
// IS that week pair, already in the sentence, and a local redraw over it counts one
// population twice (BRK-39's class) — the windows still exist, for the lines that name
// them. No word about whether the two are comparable lives here or anywhere downstream —
// the strips under the bars carry the logged days, and the reader decides.
//
// THE LANES. The same two windows as the compare on a trial (before it · in it); one lane
// over the lookback otherwise. A lane takes one entry per episode with `null` where the
// episode could not be timed, so the untimed line is the array's own shape (D2-1's rule).

import {
  compareWindows,
  laneDots,
  timingLanesAxis,
  weeklyBuckets,
  type BoutSpan,
  type CompareWindowsModel,
  type LaneAxis,
  type LaneInput,
  type LaneModel,
  type WeeklyBucketsModel,
} from './chartModels';
import type { SignalFinding, SignalSymptomType } from './signal';
import { MIN_INTERPRETABLE_DAYS } from './dietTrial';
import { MAX_DAYS } from './trialNumbers';
import { dayKeyFromIndex, formatCalendarDate, localDayIndexOf } from './utils';

/** The chart's default lookback, for a finding type whose payload carries none. It is the
 *  chart's choice, NOT a window any such finding counted: a correlation reads the engine's
 *  whole 180-day fetch (`CORRELATION_LOOKBACK_DAYS`), which is why a correlation draws no
 *  chart at all (CUL-1218, C-34). */
export const DEFAULT_WINDOW_DAYS = 56;
/**
 * The window a `food_symptom_correlation` counted over: the engine reads every event of the
 * last 180 days (`LOOKBACK_DAYS`, `supabase/functions/generate-signal/index.ts`) and the
 * payload carries no window of its own. MIRRORED — same value, same question ("which days
 * could the matched pairs have come from") — so the screen's *Why* names it (CUL-1218, C-34;
 * the title stays count-free, as every title's number must be the sentence's). If the
 * engine's fetch changes, this changes with it.
 */
export const CORRELATION_LOOKBACK_DAYS = 180;
/** The shortest compare window without a trial: a week (CUL-1217, GC-3). */
export const MIN_COMPARE_HALF_DAYS = 7;
/** The most weeks the chart draws; a longer trial's mark is placed in words (C-37). */
export const MAX_WEEKS = 12;
/** The fewest: a one-week finding still gets "the last 7 days · the 7 before". */
export const MIN_WEEKS = 2;
/**
 * The compare's floor on a trial: below this many days on the diet there is no
 * before-and-during compare and no two-lane split — a day-one trial drawing "1 day
 * before: 1 · the trial's 1 day: 0" is the n=1 picture the never-reassure invariant
 * forbids (adversarial pass, B1). MIRRORED from the diet-trial spec's own floor
 * (`MIN_INTERPRETABLE_DAYS`, `lib/dietTrial.ts`): same value, same question — "is the
 * trial old enough for a reading" (C-34).
 */
export const MIN_COMPARE_DAYS = MIN_INTERPRETABLE_DAYS;
/**
 * The longest compare window, each side: the chart's own cap in days. A 400-day trial
 * compared whole is two 400-day strips and dose dates a year apart with no year on them
 * (C-19); capped, the two windows together are under a year, so a year-less date inside
 * them is always the last twelve months' (adversarial pass, B7).
 */
export const MAX_COMPARE_DAYS = MAX_WEEKS * 7;

/** The running (or graced) trial, as the Signal's surfaces need it — a value the screen's
 *  loader builds from `loadTrialPredicateFacts` + `getDietTrialProgress`, never a store read. */
export interface SignalTrialWindow {
  /** The trial's first local day. */
  startDay: string;
  /** "Rabbit trial" / "Diet trial" — `trialIdentityLabel`. */
  identity: string;
  /** Day 1 is the start day (B-421); today is day `dayCounter`. */
  dayCounter: number;
  /** `target_duration_days` — the only authority on the trial's length. */
  targetDays: number;
  /** The trial diet's label, for the diet line; null when unnamed. */
  foodLabel: string | null;
}

/** One episode of the finding's symptom, keyed by its local day, with the minutes since
 *  the preceding logged meal where the engine could time it (`classifyEpisodeSet`) and
 *  `null` where it could not. */
export interface SignalEpisodeDay {
  dayKey: string;
  minutesSinceMeal: number | null;
}

/** The symptom a finding counts, or null for the types that count no symptom episodes. */
export function signalSymptomOf(finding: SignalFinding): SignalSymptomType | null {
  switch (finding.type) {
    case 'symptom_chronicity':
    case 'symptom_worsening':
    case 'symptom_burden':
    case 'reflection':
    case 'postprandial_timing':
    case 'empty_stomach_timing':
    case 'timing_story':
    case 'timeofday_clustering':
    case 'food_symptom_correlation':
      return finding.symptomType;
    case 'stood_down':
      return finding.symptomType;
    case 'trial_response':
      // The trial card counts vomiting (the lane's symptom) — `pooledTrialCount` is vomit.
      return 'vomit';
    default:
      return null;
  }
}

/**
 * The symptom the card's and the screen's CHARTS may count for this finding, or null when
 * they may count nothing (CUL-1218). Every chart here counts every episode of a symptom; a
 * correlation's claim is about its MATCHED episodes over a 180-day read, so bars of every
 * vomit under "Vomiting after chicken" count what the finding never did — 20 bars under 4
 * matched pairs. Until the Home face for a correlation is ruled (GC-5 on CUL-1225) it draws
 * its title, its sentence and its why, and no count. `signalSymptomOf` still answers the
 * finding's own symptom for everything that is not a chart.
 */
export function signalChartSymptomOf(finding: SignalFinding): SignalSymptomType | null {
  return finding.type === 'food_symptom_correlation' ? null : signalSymptomOf(finding);
}

/**
 * Whether a lead finding takes the chart card on Home (the title, the weekly bars and the
 * week line) or the Signal row's face (CUL-1218, GC-5 ruled (a) on CUL-1225: a timing or
 * correlation lead takes CUL-1270's face, a small chart of the finding's OWN evidence).
 *
 * The bars count every episode of the symptom by the week. That IS a frequency finding's
 * evidence (a reflection, a trial's response), so those keep the card. It is NOT a timing
 * finding's: its claim is a time from a meal or an hour of the day, and the row draws that
 * claim's own receipt from the finding (the lane, `SignalRow`'s thumbnail), where the bars
 * would put "2 in the last 7 days · 3 in the 7 before" under "Vomiting soon after meals", a
 * count the claim never made. A correlation's population is its matched episodes, which
 * nothing on the phone can count (`signalChartSymptomOf`), so it takes the row too: its
 * headline, its line and its door, no chart. Safety findings never reach this question (S1:
 * the zone routes them to the row first). Exhaustive over the union, so a new type is a
 * typecheck failure until someone decides which face it takes.
 */
export function leadTakesChartCard(finding: SignalFinding): boolean {
  switch (finding.type) {
    case 'reflection':
    case 'trial_response':
      return true;
    // Safety types never reach the card (S1), and the client does not check a cache row's
    // class against its type: false fails SAFE on a mis-classed row (the row keeps its ask).
    case 'symptom_chronicity':
    case 'symptom_worsening':
    case 'symptom_burden':
    case 'postprandial_timing':
    case 'timeofday_clustering':
    case 'empty_stomach_timing':
    case 'timing_story':
    case 'food_symptom_correlation':
    case 'intake_decline':
    case 'incident_red_flag':
    case 'weight_loss':
    case 'weight_recheck':
    case 'stood_down':
      return false;
    default: {
      const unknownType: never = finding;
      void unknownType;
      return false;
    }
  }
}

/** The finding's own lookback in days — the window its sentence counted over. */
export function signalWindowDays(finding: SignalFinding): number {
  switch (finding.type) {
    case 'symptom_chronicity':
    case 'symptom_worsening':
    case 'symptom_burden':
    case 'reflection':
    case 'postprandial_timing':
    case 'empty_stomach_timing':
    case 'timing_story':
    case 'timeofday_clustering':
    case 'incident_red_flag':
      return positiveOr(finding.windowDays, DEFAULT_WINDOW_DAYS);
    case 'trial_response':
      return positiveOr(finding.trialWindowDays, DEFAULT_WINDOW_DAYS);
    default:
      return DEFAULT_WINDOW_DAYS;
  }
}

function positiveOr(n: number | undefined, fallback: number): number {
  // Past ten years it was damaged, and placing it threw and shut the finding's screen (CUL-3599).
  return typeof n === 'number' && n > 0 && n <= MAX_DAYS ? Math.floor(n) : fallback;
}

function indexOf(key: string, what: string): number {
  const i = /^\d{4}-\d{2}-\d{2}$/.test(key) ? localDayIndexOf(key) : null;
  if (i == null) throw new Error(`signalWindows: ${what} is not a YYYY-MM-DD day key: ${key}`);
  return i;
}

/**
 * The number of seven-day blocks the card and the screen draw for this finding on this day:
 * enough to cover the lookback, ending today — and the running trial's first day when it
 * began earlier. A 56-day lookback is eight blocks, whatever the weekday; a longer run is
 * capped, and the mark then says so in words (C-37).
 */
export function signalWeekCount(finding: SignalFinding, today: string, trial: SignalTrialWindow | null): number {
  const todayIdx = indexOf(today, 'today');
  let earliest = todayIdx - signalWindowDays(finding) + 1;
  if (trial) earliest = Math.min(earliest, indexOf(trial.startDay, 'trial.startDay'));
  const weeks = Math.ceil((todayIdx - earliest + 1) / 7);
  return Math.min(MAX_WEEKS, Math.max(MIN_WEEKS, weeks));
}

export interface SignalWeeksInput {
  finding: SignalFinding;
  /** The device's local day key for now — the caller's one zone decision. */
  today: string;
  trial: SignalTrialWindow | null;
  /** One key per EPISODE (after `episodeDaysOf`). */
  episodeDays: readonly string[];
  /** Each bout's first and last day, so a block a bout carries into says so (Q12, CUL-1791).
   *  Required: an omitted span is the silent zero this exists to end. */
  boutSpans: readonly BoutSpan[];
  /** Every local day with any log at all — never derived from the episodes (C-3). */
  loggedDays: readonly string[];
  /** The pet's first logged day, so days before it are not "unlogged". */
  recordStart?: string | null;
}

/** Each episode's bout span, for `SignalWeeksInput.boutSpans` (Q12, CUL-1791): from its
 *  onset day to its last row's day (`SignalScreenEpisode.endDayKey`). */
export function boutSpansOfEpisodes(episodes: readonly { dayKey: string; endDayKey: string }[]): BoutSpan[] {
  return episodes.map((e) => ({ startDay: e.dayKey, endDay: e.endDayKey }));
}

/** The weekly bars: the card's and the screen's are the same call. */
export function signalWeeks(input: SignalWeeksInput): WeeklyBucketsModel {
  const weeks = signalWeekCount(input.finding, input.today, input.trial);
  return weeklyBuckets({
    episodeDays: input.episodeDays,
    boutSpans: input.boutSpans,
    loggedDays: input.loggedDays,
    weeksEnding: input.today,
    today: input.today,
    weeks,
    mark: input.trial ? { day: input.trial.startDay, label: `${lowerFirst(input.trial.identity)} started` } : undefined,
    recordStart: input.recordStart ?? undefined,
    endAligned: true,
  });
}

/** The two numbers the card's line states, read off the buckets the bars draw. */
export function weekLineNumbers(model: WeeklyBucketsModel): { thisWeek: number; lastWeek: number | null; soFar: boolean; carried: boolean } {
  const n = model.weeks.length;
  const last = model.weeks[n - 1];
  const prev = n >= 2 ? model.weeks[n - 2] : null;
  return { thisWeek: last.count, lastWeek: prev ? prev.count : null, soFar: last.partial, carried: last.carriedIn };
}

/** "2 in the last 7 days · 3 in the 7 before" — the card's one line (led by "A bout from earlier
 *  ran into the last 7 days ·" when the last block holds a bout that began earlier, Q12), read off the last two
 *  blocks the bars draw (CUL-1217: the engine's rolling week, never a calendar week, so the
 *  line and the sentence on the screen it opens name one window). A count, never a direction
 *  word. `withholdPrior` drops the earlier count when the pair may not be printed
 *  (`lib/signalWithhold.ts`, CUL-1216) — the recent count alone, the shipped face's density
 *  swap. */
export function weekLine(model: WeeklyBucketsModel, withholdPrior: boolean = false): string {
  const { thisWeek, lastWeek, carried } = weekLineNumbers(model);
  // Q12 (CUL-1791): the count is bouts that BEGAN in the window, so a bout that began earlier
  // and ran into it reads 0 there. That bout leads, and "new" names the unit.
  // "Ran into", never "continues": the bout may have ended days ago (the adversarial pass, R2).
  const head = carried ? `A bout from earlier ran into the last 7 days · ${thisWeek} new` : `${thisWeek} in the last 7 days`;
  return lastWeek == null || withholdPrior ? head : `${head} · ${lastWeek} in the 7 before`;
}

/** One compare window, before its episodes are counted. */
export interface SignalWindowSpec {
  label: string;
  startDay: string;
  days: number;
}

/** True when the trial is too young for a compare (`MIN_COMPARE_DAYS`); the screen then
 *  draws no compare, one lane, and says why in *Why this is a Signal*. */
export function trialTooYoungToCompare(trial: SignalTrialWindow | null): boolean {
  return trial != null && trial.dayCounter < MIN_COMPARE_DAYS;
}

/**
 * The two windows the screen compares. Equal length, never overlapping: on a running
 * trial the trial's own days — the DAY COUNTER the title states, ending today, so the
 * two can never disagree — and the same count immediately before the trial; past the cap,
 * the trial's LAST N days and the N before the trial (a gap between them, named);
 * otherwise the two halves of the finding's lookback, ending today. A trial under the
 * floor takes the no-trial shape: the halves, ending today, with the trial inside them
 * undivided (the caller says so).
 */
export function signalCompareSpec(
  finding: SignalFinding,
  today: string,
  trial: SignalTrialWindow | null,
): [SignalWindowSpec, SignalWindowSpec] {
  const todayIdx = indexOf(today, 'today');
  if (trial && !trialTooYoungToCompare(trial)) {
    const run = Math.max(1, Math.floor(trial.dayCounter));
    const days = Math.min(run, MAX_COMPARE_DAYS);
    const capped = days < run;
    // The trial's window ends today and is `days` long — anchored on today and the day
    // counter, never re-derived from `startDay` (one authority for "day N").
    const duringStart = todayIdx - days + 1;
    // The days before the TRIAL, not before the window: when capped the two are apart.
    const trialStart = todayIdx - run + 1;
    return [
      {
        label: capped ? `The ${days} days before the trial` : `The ${days} ${plural(days, 'day')} before`,
        startDay: dayKeyFromIndex(trialStart - days),
        days,
      },
      {
        label: capped ? `The trial's last ${days} days` : `The trial's ${days} ${plural(days, 'day')}`,
        startDay: dayKeyFromIndex(duringStart),
        days,
      },
    ];
  }
  const half = Math.max(MIN_COMPARE_HALF_DAYS, Math.floor(signalWindowDays(finding) / 2));
  const duringStart = todayIdx - half + 1;
  return [
    { label: `The ${half} ${plural(half, 'day')} before`, startDay: dayKeyFromIndex(duringStart - half), days: half },
    { label: `The recent ${half} ${plural(half, 'day')}`, startDay: dayKeyFromIndex(duringStart), days: half },
  ];
}

export interface SignalCompareInput extends Omit<SignalWeeksInput, 'boutSpans'> {}

/**
 * Whether the screen may draw its own compare for this finding at all (CUL-1359, CUL-1218).
 * A reflection's claim is the engine's week pair, already stated; a correlation's population
 * is its matched episodes, which nothing on the phone can count. The caller's other refusals
 * (a safety finding, a trial) are its own.
 */
export function signalCompareDrawable(finding: SignalFinding): boolean {
  return finding.type !== 'reflection' && finding.type !== 'food_symptom_correlation';
}

/** The compare bars' model — logged days shown, no adjudication (the chart's own rule); null
 *  where the finding draws no compare (`signalCompareDrawable`). */
export function signalCompare(input: SignalCompareInput): CompareWindowsModel | null {
  if (!signalCompareDrawable(input.finding)) return null;
  const [before, during] = signalCompareSpec(input.finding, input.today, input.trial);
  const shared = { episodeDays: input.episodeDays, loggedDays: input.loggedDays, recordStart: input.recordStart ?? undefined };
  return compareWindows({ ...before, ...shared }, { ...during, ...shared });
}

/** Whether the trial outruns the compare's cap, so its windows hold only its last
 *  `MAX_COMPARE_DAYS` (the same test `signalCompareSpec` applies). */
function signalTrialCapped(trial: SignalTrialWindow): boolean {
  return !trialTooYoungToCompare(trial) && Math.max(1, Math.floor(trial.dayCounter)) > MAX_COMPARE_DAYS;
}

/** The trial's own first day, anchored on today and the day counter like the compare. */
function trialFirstDayIndex(today: string, trial: SignalTrialWindow): number {
  return indexOf(today, 'today') - Math.max(1, Math.floor(trial.dayCounter)) + 1;
}

/** One lane's window, before its episodes are laid. */
export interface SignalLaneSpec {
  label: string;
  /** Inclusive. */
  startDay: string;
  /** Inclusive. */
  endDay: string;
}

/** Before the trial · in the trial, or one lane over the lookback (a trial under the
 *  compare floor takes the one lane too — no two-lane split over a day or two). */
export function signalLaneSpec(
  finding: SignalFinding,
  today: string,
  trial: SignalTrialWindow | null,
  /** One lane over the lookback even on a trial (CUL-1216: the caller withholds the split). */
  undivided: boolean = false,
  /**
   * A masking course that started INSIDE the trial's lane (CUL-1440, D4): the trial's lane splits
   * at its start, "In the trial, Aug 29 to Sep 20 · In the trial, on Prednisone from Sep 21", so
   * the drug is in the picture before the diet takes the credit. Ignored outside the trial's lane.
   */
  split: { day: string; drug: string } | null = null,
): SignalLaneSpec[] {
  const [before, during] = signalCompareSpec(finding, today, trial);
  const endOf = (w: SignalWindowSpec) => dayKeyFromIndex(indexOf(w.startDay, 'startDay') + w.days - 1);
  if (trial && !trialTooYoungToCompare(trial) && !undivided) {
    const lanes: SignalLaneSpec[] = [{ label: 'Before the trial', startDay: before.startDay, endDay: endOf(before) }];
    const from = indexOf(during.startDay, 'startDay');
    const to = indexOf(endOf(during), 'endDay');
    const at = split ? indexOf(split.day, 'split.day') : null;
    // Past MAX_COMPARE_DAYS the lane draws only the trial's last days (CUL-2154): it says so in
    // the compare's own words, never "In the trial", which would claim the whole run.
    const capped = signalTrialCapped(trial);
    if (split && at !== null && at > from && at <= to) {
      const word = (k: string) => formatCalendarDate(k) ?? k;
      const head = capped ? `In ${lowerFirst(during.label)}` : 'In the trial';
      lanes.push(
        { label: `${head}, ${word(during.startDay)} to ${word(dayKeyFromIndex(at - 1))}`, startDay: during.startDay, endDay: dayKeyFromIndex(at - 1) },
        { label: `In the trial, on ${split.drug} from ${word(split.day)}`, startDay: split.day, endDay: endOf(during) },
      );
    } else {
      lanes.push({ label: capped ? during.label : 'In the trial', startDay: during.startDay, endDay: endOf(during) });
    }
    return lanes;
  }
  const days = signalWindowDays(finding);
  const todayIdx = indexOf(today, 'today');
  return [{ label: `The last ${days} ${plural(days, 'day')}`, startDay: dayKeyFromIndex(todayIdx - days + 1), endDay: today }];
}

export interface SignalLanesInput {
  finding: SignalFinding;
  today: string;
  trial: SignalTrialWindow | null;
  /** One entry per episode, timed or not. */
  episodes: readonly SignalEpisodeDay[];
  /** One lane even on a trial — the caller withholds the before/in-trial split. */
  undivided?: boolean;
  /** Where the trial's lane splits at a masking course's start (CUL-1440, D4). */
  split?: { day: string; drug: string } | null;
  /** Whether a lane's dates touch a masking span (CUL-1440): it is drawn hatched. */
  laneMasked?: (startDay: string, endDay: string) => boolean;
}

export interface SignalLanesModel {
  lanes: LaneModel[];
  axis: LaneAxis;
}

/** The timing lanes, laid with the shipped panel's own geometry (`laneDots`). */
export function signalLanes(input: SignalLanesInput): SignalLanesModel {
  const undivided = input.undivided ?? false;
  const specs = signalLaneSpec(input.finding, input.today, input.trial, undivided, input.split ?? null);
  // A capped trial's lanes start inside it (CUL-2154): the episodes from its first day up to
  // the lanes' window are on no lane, so the first in-trial lane carries their count and the
  // chart says it. Every episode, timed or not, as the lanes' own totals count.
  const trial = input.trial;
  const earlier =
    trial && !undivided && signalTrialCapped(trial) && specs.length >= 2
      ? (() => {
          const from = trialFirstDayIndex(input.today, trial);
          const to = indexOf(specs[1].startDay, 'lane.startDay');
          return input.episodes.filter((e) => {
            const idx = indexOf(e.dayKey, 'episodes[].dayKey');
            return idx >= from && idx < to;
          }).length;
        })()
      : null;
  const lanes = specs.map((spec, i) => {
    const start = indexOf(spec.startDay, 'lane.startDay');
    const end = indexOf(spec.endDay, 'lane.endDay');
    const laneInput: LaneInput = {
      label: spec.label,
      episodeMinutes: input.episodes
        .filter((e) => {
          const idx = indexOf(e.dayKey, 'episodes[].dayKey');
          return idx >= start && idx <= end;
        })
        .map((e) => e.minutesSinceMeal),
    };
    const laid = laneDots(laneInput);
    const lane = i === 1 && earlier !== null ? { ...laid, earlierCount: earlier } : laid;
    return input.laneMasked?.(spec.startDay, spec.endDay)
      ? { ...lane, masked: true, window: { startDay: spec.startDay, endDay: spec.endDay } }
      : lane;
  });
  return { lanes, axis: timingLanesAxis() };
}

function plural(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}

function lowerFirst(s: string): string {
  return s.length === 0 ? s : s[0].toLowerCase() + s.slice(1);
}
