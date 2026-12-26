// The chart family's MODELS (Design v2 — the whole day, D2-1 · CUL-1064).
//
// Design authority: `docs/culprit-design-v4-mockups.html` §03 (the Signal's screen), §04
// (the month, the weight) and §05 — the standard as a table, which is this module's
// acceptance criteria. Every chart the redesign draws answers the five columns at once:
// a mark per fact · a count on every mark · the denominator in view · the uncounted
// disclosed · the window named. The shipped "Vomiting, timed from meals" lane
// (`lib/patternsTiming.ts` + `components/dashboard/TimingDistribution.tsx`) is the bar,
// and the PM ruled that bar the standard ("ensure that all data vis brings this level of
// information").
//
// ── WHY ONE MODULE ───────────────────────────────────────────────────────────
// The Home card, the Signal's own screen and the month all draw weekly bars over the same
// record. Three renderers deriving three week grids is the diet-trial §5.3 drift written
// in advance (CLAUDE.md C-4: two counts over one population partition it), so the grid,
// the coverage states and the count are computed HERE and the components only draw.
// Nothing here reads the database, the clock, or a store: every input is a value the
// caller already holds, so a fixture in a test is the same shape production hands over
// (C-35).
//
// ── DAY KEYS, NOT INSTANTS (C-29) ────────────────────────────────────────────
// Every day-scoped input is a LOCAL day key (`YYYY-MM-DD`, the app's one day key —
// `toLocalDayKey`, `looks.local_day`). A key is already a calendar day, so it is indexed
// zone-independently (`localDayIndexOf`'s key branch) and the weekday is arithmetic on
// that index. The caller's key is the ONLY zone decision in the pipeline; this module
// cannot shift a day across midnight because it never sees an instant. The one exception
// is `weightBand`, whose x axis is by DATE and takes ISO instants — parsed to ms on both
// sides (C-40), never compared as text.
//
// ── WHAT THE CALLER OWES (the adversarial pass on CUL-1064, B5 / B6) ──────────
// Two facts cannot be recovered below a day key, so the input SHAPE carries them:
//   • `episodeDays` is one entry per EPISODE, after the engine's own re-log collapse
//     (`episodeGapHours`, `lib/mealTiming.ts`). Four rows of one bout are one episode.
//     `episodeDaysOf` below is the one call that does this — a caller with instants
//     goes through it, never through its own day-key map.
//   • A lane takes one entry per episode with `null` where the episode could not be
//     timed, so "N timed of M" is the array's own shape, never a separate `total` a
//     caller could under-count into "every episode could be timed".
//
// ── COVERAGE IS NEVER GATED ON THE THING COUNTED (C-3) ───────────────────────
// `loggedDays` and `episodeDays` are separate inputs. A week's seven ticks come from the
// first; its count comes from the second; the model never infers "logged" from "had an
// episode", and never infers "unlogged" from "no episode". A week with two episodes on
// three logged days must READ thin — that is the ticks' whole job.

import { dayKeyFromIndex, localDayIndexOf } from './utils';
import {
  assignJitterRows,
  patternsTimingAxis,
  patternsTimingPos,
  type TimingAxisTick,
} from './patternsTiming';
import {
  classifyGapMinutes,
  collapseEpisodes,
  DEFAULT_MEAL_TIMING_CONFIG,
  type MealTimingConfig,
  type TimingBand,
} from './mealTiming';
import { compareWeighIns } from './weightStory';

// ── Day-key arithmetic ────────────────────────────────────────────────────────

/** Epoch-day index 0 (1970-01-01) was a Thursday; Sunday is weekday 0. */
const EPOCH_DAY_WEEKDAY = 4;

/** Sunday-start weekday (0 = Sunday … 6 = Saturday) of an epoch-day index. */
export function weekdayOfIndex(index: number): number {
  return (((index + EPOCH_DAY_WEEKDAY) % 7) + 7) % 7;
}

/** The epoch-day index of the Sunday on or before `index`. */
export function weekStartIndex(index: number): number {
  return index - weekdayOfIndex(index);
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** A day key's epoch-day index. The SHAPE is checked here, before `localDayIndexOf`,
 *  because that helper also accepts an instant and indexes it by the device clock — the
 *  one path by which a zone could reach this module. An instant is a caller bug and is
 *  refused, never bucketed. */
function indexOfKey(key: string, what: string): number {
  const i = DAY_KEY.test(key) ? localDayIndexOf(key) : null;
  if (i == null) throw new Error(`chartModels: ${what} is not a YYYY-MM-DD day key: ${key}`);
  return i;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}

function finiteInt(value: number, what: string): number {
  if (!Number.isFinite(value)) throw new Error(`chartModels: ${what} must be a finite number, got ${value}`);
  return Math.floor(value);
}

/**
 * Episode day keys from instants, through the engine's own re-log collapse: same-type
 * rows within `episodeGapHours` are ONE episode (`collapseEpisodes`, `lib/mealTiming.ts`),
 * so a bout logged four times twenty minutes apart is one bar unit, not four. `keyOf`
 * is the caller's local-day key for an instant (`toLocalDayKey(new Date(ms))` on the
 * device) — the one zone decision, made by the caller.
 */
export function episodeDaysOf(
  rows: readonly { ms: number }[],
  keyOf: (ms: number) => string,
  config: MealTimingConfig = DEFAULT_MEAL_TIMING_CONFIG,
): string[] {
  return collapseEpisodes(rows.filter((r) => Number.isFinite(r.ms)), config.episodeGapHours).map((r) => keyOf(r.ms));
}

/** One bout's first and last day, as local day keys. */
export interface BoutSpan {
  startDay: string;
  endDay: string;
}

/**
 * Each bout's first and last day, through the same collapse `episodeDaysOf` uses, so a span
 * starts on exactly the day its episode is counted (Q12, CUL-1539 / CUL-1791). A row belongs
 * to the latest episode start at or before it: bouts are disjoint in time, and the collapse
 * chains its gap through every row, so the rows between two starts are the earlier bout's.
 * Ordered by start.
 */
export function boutSpansOf(
  rows: readonly { ms: number }[],
  keyOf: (ms: number) => string,
  config: MealTimingConfig = DEFAULT_MEAL_TIMING_CONFIG,
): BoutSpan[] {
  const valid = rows.filter((r) => Number.isFinite(r.ms));
  const starts = collapseEpisodes(valid, config.episodeGapHours).map((r) => r.ms);
  if (starts.length === 0) return [];
  const ends = [...starts];
  const sorted = [...valid].sort((a, b) => a.ms - b.ms);
  let s = 0;
  for (const r of sorted) {
    while (s + 1 < starts.length && starts[s + 1] <= r.ms) s += 1;
    if (r.ms > ends[s]) ends[s] = r.ms;
  }
  return starts.map((ms, i) => ({ startDay: keyOf(ms), endDay: keyOf(ends[i]) }));
}

// ── Weekly bars ───────────────────────────────────────────────────────────────

/** One of a week's seven days: logged (a filled tick), unlogged (a hollow tick), not yet
 *  arrived (no tick — the partial week's remainder), or before the record began (no tick
 *  either: a day nobody COULD have logged is not a day nobody logged). */
export type DayCoverage = 'logged' | 'unlogged' | 'ahead' | 'before_record';

export interface WeekBucket {
  /** The week's first day (its Sunday, or an end-aligned block's first day), as a day key. */
  startKey: string;
  /** The week's last day (its Saturday, or an end-aligned block's last day), as a day key. */
  endKey: string;
  /** Episodes whose day fell in this week. Always a number — a zero is a fact. */
  count: number;
  /** Sunday → Saturday. */
  days: [DayCoverage, DayCoverage, DayCoverage, DayCoverage, DayCoverage, DayCoverage, DayCoverage];
  /** The week holds today: some days have arrived and some have not. A week wholly
   *  ahead is not partial (nothing of it has happened), and at most one week is. */
  partial: boolean;
  /** Days that could have been logged: arrived, and on or after the record's start
   *  (0–7). The denominator under this week's ticks. */
  daysSoFar: number;
  /** Logged days among those that have arrived. */
  loggedCount: number;
  /** A bout that began before this week's first day still had a row on or after it, on a
   *  day that has arrived (Q12, CUL-1539 / CUL-1791). The count stays onsets, so a week can
   *  read 0 over a bout still going; this is what the words disclose. */
  carriedIn: boolean;
}

export interface WeeklyMark {
  /** The mark's position in week slots — `weekIndex + weekday / 7`, so a Saturday mark
   *  sits at the right edge of its week's slot and a Sunday at its left. Null when the
   *  mark's day is outside the drawn weeks: there is no line to draw, and the WORDS
   *  still say so (C-37 — a date may reach outside the window if the sentence says which). */
  slot: number | null;
  /** Where the mark fell relative to the drawn weeks. */
  outside: null | 'before' | 'after';
  /** The mark's own words ("trial · Jul 25"). */
  label: string;
  /** The day key it stands on. */
  day: string;
}

export interface WeeklyBucketsInput {
  /** One entry PER EPISODE (a day with two episodes appears twice). */
  episodeDays: readonly string[];
  /** Each bout's first and last day (`boutSpansOf`), so a week a bout carries into from an
   *  earlier one is marked `carriedIn` (Q12). Omitted → no week is: only for a count whose
   *  unit is not a bout (the month's entry lenses). */
  boutSpans?: readonly BoutSpan[];
  /** The days with any logging at all — the coverage denominator. Duplicates are fine. */
  loggedDays: readonly string[];
  /** The last week drawn is the one containing this day. */
  weeksEnding: string;
  /** Days after this one are `ahead`. Usually `weeksEnding`; separate so a chart can be
   *  drawn for a past month (every day arrived) without pretending today moved. */
  today: string;
  /** How many weeks to draw, ending with `weeksEnding`'s week. */
  weeks: number;
  /** An optional dated mark (a trial's start). Outside the drawn weeks it is kept and
   *  said, never dropped — an absent mark must not read as "no trial". */
  mark?: { day: string; label: string };
  /** The day the record began (the pet's earliest entry). Days before it are
   *  `before_record`: no tick, not in any denominator. Omitted → every arrived day counts,
   *  which inflates the denominator for a window older than the pet (C-19's anchor). */
  recordStart?: string;
  /**
   * Seven-day blocks that END on `weeksEnding`, instead of Sunday-start calendar weeks
   * (CUL-1217, GC-4): the Signal counts the engine's rolling windows, so its last bar is
   * "the last 7 days" and the one before it "the 7 before", whatever the weekday. Omitted →
   * calendar weeks (the Patterns month). A block's `days` then run from its first day to its
   * last, not Sunday to Saturday.
   */
  endAligned?: boolean;
}

export interface WeeklyBucketsModel {
  weeks: WeekBucket[];
  /** The sum of every bar. */
  total: number;
  /** Episodes BEFORE the first drawn week — disclosed, never silently dropped. */
  before: number;
  /** Episodes dated after the last drawn week OR after `today` (a future-dated row).
   *  Never in a bar: a bar over a day that has not arrived would be a count over a
   *  coverage of nothing. Disclosed likewise. */
  after: number;
  /** The tallest bar, for the renderer's scale (≥ 1 so a chart of zeros still has a scale). */
  max: number;
  mark: WeeklyMark | null;
  /** The first drawn week's first day and the last one's last day — the window, named
   *  (a Sunday and a Saturday for calendar weeks; today for end-aligned blocks). */
  firstKey: string;
  lastKey: string;
  /** Present (true) only for end-aligned blocks (`WeeklyBucketsInput.endAligned`), so the
   *  words can say what a bar is; absent on calendar weeks. */
  endAligned?: true;
}

/**
 * Weekly buckets ending with the week that holds `weeksEnding`: Sunday-start calendar weeks,
 * or seven-day blocks ending on `weeksEnding` itself when `endAligned` (the Signal, CUL-1217).
 *
 * The seven ticks under a bar are the week's days in coverage terms; the bar is the
 * week's episode count; the two come from different inputs and never from each other.
 * A day after `today` is `ahead` (no tick, not "unlogged": a day that has not happened
 * is not a day nobody logged), and a week holding any such day is `partial`, with the
 * days that HAVE arrived counted for its "N days so far".
 */
export function weeklyBuckets(input: WeeklyBucketsInput): WeeklyBucketsModel {
  const weeks = Math.max(1, finiteInt(input.weeks, 'weeks'));
  const endIdx = indexOfKey(input.weeksEnding, 'weeksEnding');
  const todayIdx = indexOfKey(input.today, 'today');
  const recordIdx = input.recordStart != null ? indexOfKey(input.recordStart, 'recordStart') : null;
  const lastStart = input.endAligned === true ? endIdx - 6 : weekStartIndex(endIdx);
  const firstStart = lastStart - 7 * (weeks - 1);

  const loggedSet = new Set<number>();
  for (const key of input.loggedDays) loggedSet.add(indexOfKey(key, 'loggedDays[]'));

  const spans = (input.boutSpans ?? []).map((b) => ({
    start: indexOfKey(b.startDay, 'boutSpans[].startDay'),
    end: indexOfKey(b.endDay, 'boutSpans[].endDay'),
  }));

  const counts = new Array<number>(weeks).fill(0);
  let before = 0;
  let after = 0;
  for (const key of input.episodeDays) {
    const idx = indexOfKey(key, 'episodeDays[]');
    const w = Math.floor((idx - firstStart) / 7);
    if (w < 0) before += 1;
    else if (w >= weeks || idx > todayIdx) after += 1;
    else counts[w] += 1;
  }

  const out: WeekBucket[] = [];
  for (let w = 0; w < weeks; w++) {
    const start = firstStart + 7 * w;
    const days: DayCoverage[] = [];
    let daysSoFar = 0;
    let loggedCount = 0;
    let arrived = 0;
    for (let d = 0; d < 7; d++) {
      const idx = start + d;
      if (idx > todayIdx) {
        days.push('ahead');
        continue;
      }
      arrived += 1;
      if (recordIdx != null && idx < recordIdx) {
        days.push('before_record');
        continue;
      }
      daysSoFar += 1;
      if (loggedSet.has(idx)) {
        days.push('logged');
        loggedCount += 1;
      } else {
        days.push('unlogged');
      }
    }
    out.push({
      startKey: dayKeyFromIndex(start),
      endKey: dayKeyFromIndex(start + 6),
      count: counts[w],
      days: days as WeekBucket['days'],
      // Partial means "today is in this week": some of it has happened, some has not.
      partial: arrived > 0 && arrived < 7,
      daysSoFar,
      loggedCount,
      // Only an arrived day can hold the row (a future-dated row is never a bout going on).
      carriedIn: start <= todayIdx && spans.some((b) => b.start < start && b.end >= start),
    });
  }

  let mark: WeeklyMark | null = null;
  if (input.mark) {
    const idx = indexOfKey(input.mark.day, 'mark.day');
    const slot = (idx - firstStart) / 7;
    const outside: WeeklyMark['outside'] = slot < 0 ? 'before' : slot >= weeks ? 'after' : null;
    mark = { slot: outside ? null : slot, outside, label: input.mark.label, day: input.mark.day };
  }

  const total = counts.reduce((a, b) => a + b, 0);
  return {
    weeks: out,
    total,
    before,
    after,
    max: Math.max(1, ...counts),
    mark,
    firstKey: dayKeyFromIndex(firstStart),
    lastKey: dayKeyFromIndex(lastStart + 6),
    ...(input.endAligned === true ? { endAligned: true as const } : {}),
  };
}

/** "5 days so far" — the partial week's own words (§05: the uncounted disclosed). The
 *  count is the days that have ARRIVED in the week, whatever the record's start: the
 *  sentence is about the calendar, and the ticks beneath say which of them could be logged. */
export function daysSoFarLabel(week: WeekBucket): string | null {
  if (!week.partial) return null;
  const arrived = week.days.filter((d) => d !== 'ahead').length;
  return `${arrived} ${plural(arrived, 'day')} so far`;
}

// ── The compare ───────────────────────────────────────────────────────────────

export type StripDay = 'logged' | 'unlogged' | 'before_record';

export interface CompareWindowInput {
  /** The window's name, as the reader meets it ("The 55 days before", "The trial's 55 days"). */
  label: string;
  /** The window's first day. The window is `[startDay, startDay + days)`. */
  startDay: string;
  /** The window's length in days — the M in "logged N of M days". */
  days: number;
  /** One entry PER EPISODE. */
  episodeDays: readonly string[];
  loggedDays: readonly string[];
  /** The day the record began. Window days before it are `before_record` on the strip,
   *  out of the logged-days count, and said in the coverage line. */
  recordStart?: string;
}

export interface CompareWindow {
  label: string;
  days: number;
  /** Episodes inside the window. A zero is rendered as a zero. */
  count: number;
  loggedCount: number;
  /** The window's days in order, filled or hollow. */
  strip: StripDay[];
  /** Window days before the record began (zero without `recordStart`). */
  beforeRecord: number;
  /** "logged 44 of 55 days" — coverage stated, never judged; with a record younger than
   *  the window, "logged 4 of 10 days · 3 before the record began". */
  coverageLine: string;
  /** Episodes that fell outside the window's `days` — for the caller's disclosure. */
  outside: number;
}

export interface CompareWindowsModel {
  windows: [CompareWindow, CompareWindow];
  /** The taller count, for the renderer's scale (≥ 1). */
  max: number;
}

function compareWindow(input: CompareWindowInput): CompareWindow & { start: number } {
  const days = Math.max(0, finiteInt(input.days, 'days'));
  const start = indexOfKey(input.startDay, 'startDay');
  const recordIdx = input.recordStart != null ? indexOfKey(input.recordStart, 'recordStart') : null;
  const loggedSet = new Set<number>();
  for (const key of input.loggedDays) loggedSet.add(indexOfKey(key, 'loggedDays[]'));
  let count = 0;
  let outside = 0;
  for (const key of input.episodeDays) {
    const idx = indexOfKey(key, 'episodeDays[]');
    if (idx >= start && idx < start + days) count += 1;
    else outside += 1;
  }
  const strip: StripDay[] = [];
  let loggedCount = 0;
  let beforeRecord = 0;
  for (let d = 0; d < days; d++) {
    const idx = start + d;
    if (recordIdx != null && idx < recordIdx) {
      strip.push('before_record');
      beforeRecord += 1;
      continue;
    }
    const logged = loggedSet.has(idx);
    strip.push(logged ? 'logged' : 'unlogged');
    if (logged) loggedCount += 1;
  }
  const base = `logged ${loggedCount} of ${days} ${plural(days, 'day')}`;
  return {
    start,
    label: input.label,
    days,
    count,
    loggedCount,
    strip,
    beforeRecord,
    coverageLine: beforeRecord > 0 ? `${base} · ${beforeRecord} before the record began` : base,
    outside,
  };
}

/**
 * Two windows, each with its count and its own coverage strip. The model carries no
 * word about whether the two are comparable — that is the reader's call from the strips,
 * and the §05 table lists "fairly" as exactly the word round 3 got wrong.
 *
 * The windows must not overlap: an episode in both would be counted twice and presented
 * as a comparison of two things. That is a caller bug, refused here rather than drawn.
 */
export function compareWindows(before: CompareWindowInput, during: CompareWindowInput): CompareWindowsModel {
  const { start: aStart, ...a } = compareWindow(before);
  const { start: bStart, ...b } = compareWindow(during);
  const overlap = Math.min(aStart + a.days, bStart + b.days) - Math.max(aStart, bStart);
  if (overlap > 0) {
    throw new Error(`chartModels: compare windows overlap by ${overlap} ${plural(overlap, 'day')} — an episode would be counted in both`);
  }
  return { windows: [a, b], max: Math.max(1, a.count, b.count) };
}

// ── The timing lanes ──────────────────────────────────────────────────────────

export interface LaneDot {
  /** Lane fraction 0..1 — `patternsTimingPos`, the shipped panel's, never re-derived. */
  pos: number;
  /** Signed jitter row (0 centred) — `assignJitterRows`, the shipped panel's. */
  jitterRow: number;
  band: TimingBand;
  /** The true minutes, kept so a label can print the number the dot stands for. */
  minutes: number;
}

export interface LaneInput {
  /** The lane's window, named ("Before the trial", "In the trial"). */
  label: string;
  /** ONE ENTRY PER EPISODE in the window: its minutes since eating, or `null` where it
   *  could not be timed against a meal. The array's length is the denominator and its
   *  nulls are the disclosure, so a caller cannot hand over only the timed ones and
   *  have the chart say every episode was timed. A negative or non-finite minute is an
   *  impossible value and is treated as untimed, never drawn at 0 as if it were rapid. */
  episodeMinutes: readonly (number | null)[];
}

export interface LaneModel {
  label: string;
  /** Ascending by position. */
  dots: LaneDot[];
  /** rapid · mid · long — the three counts under the lane, in that order. */
  bucketCounts: [number, number, number];
  timedCount: number;
  total: number;
  /** `total − timed` — the entries that were null or impossible. Rendered by the
   *  component unconditionally. */
  untimedCount: number;
  /** "13 timed of 19". */
  timedLine: string;
  /** A masking span touches this lane's dates (CUL-1440): it is drawn in the grey hatch, and a
   *  zero in it loses its numeral. Absent: not masked. Set by the caller, never by `laneDots`,
   *  which knows minutes, not dates. */
  masked?: boolean;
  /** The lane's dates (inclusive day keys), set alongside `masked` so a caption can name only the
   *  spans that touch a hatched lane. */
  window?: { startDay: string; endDay: string };
  /** On the first in-trial lane of a trial longer than the lanes draw (CUL-2154): the episodes
   *  earlier in the trial, on no lane. Set by the caller, which knows dates; absent otherwise. */
  earlierCount?: number;
}

export interface LaneAxis {
  axis: TimingAxisTick[];
  /** The shaded head's right edge and the shaded tail's left edge, as lane fractions. */
  rapidBandEnd: number;
  longBandStart: number;
  config: MealTimingConfig;
}

/** The axis the lanes share. One call per chart, never per lane. */
export function timingLanesAxis(config: MealTimingConfig = DEFAULT_MEAL_TIMING_CONFIG): LaneAxis {
  return {
    axis: patternsTimingAxis(config),
    rapidBandEnd: patternsTimingPos(config.rapidWindowMinutes, config),
    longBandStart: patternsTimingPos(config.longGapHours * 60, config),
    config,
  };
}

/** One lane's dots and counts, from one entry per episode. */
export function laneDots(input: LaneInput, config: MealTimingConfig = DEFAULT_MEAL_TIMING_CONFIG): LaneModel {
  const minutes = input.episodeMinutes
    .filter((m): m is number => typeof m === 'number' && Number.isFinite(m) && m >= 0)
    .sort((a, b) => a - b);
  const positions = minutes.map((m) => patternsTimingPos(m, config));
  const rows = assignJitterRows(positions);
  const bucketCounts: [number, number, number] = [0, 0, 0];
  const dots: LaneDot[] = minutes.map((m, i) => {
    const band = classifyGapMinutes(m, config);
    bucketCounts[band === 'rapid' ? 0 : band === 'mid' ? 1 : 2] += 1;
    return { pos: positions[i], jitterRow: rows[i], band, minutes: m };
  });
  const timedCount = dots.length;
  const total = input.episodeMinutes.length;
  return {
    label: input.label,
    dots,
    bucketCounts,
    timedCount,
    total,
    untimedCount: total - timedCount,
    timedLine: `${timedCount} timed of ${total}`,
  };
}

/**
 * The untimed line for a SET of lanes — "6 + 14 episodes couldn't be timed against a
 * meal — they aren't on the lanes." One line for the chart, the per-lane counts joined
 * with `+`, so a reader sees which lane is missing what. Always a string: at zero it
 * says so, because "nothing to disclose" is itself a disclosure.
 */
export function lanesUntimedLine(lanes: readonly LaneModel[]): string {
  const counts = lanes.map((l) => l.untimedCount);
  const sum = counts.reduce((a, b) => a + b, 0);
  if (sum === 0) {
    return lanes.length === 2
      ? 'Every episode on both lanes could be timed against a meal.'
      : lanes.length > 2
        ? 'Every episode on the lanes could be timed against a meal.'
        : 'Every episode could be timed against a meal.';
  }
  const joined = lanes.length > 1 ? counts.join(' + ') : String(sum);
  const noun = plural(sum, 'episode');
  const laneWord = lanes.length > 1 ? 'the lanes' : 'the lane';
  const verb = sum === 1 ? `it isn't on ${laneWord}` : `they aren't on ${laneWord}`;
  return `${joined} ${noun} couldn't be timed against a meal — ${verb}.`;
}

/**
 * The line for a trial longer than the lanes draw (CUL-2154): the episodes earlier in the
 * trial, on no lane, counted in words. Null when no lane carries the count (the lanes hold the
 * whole trial, or there is none) AND at zero: unlike the untimed line, a zero here is a claim
 * about days no chart on the screen draws, where a masking course (CUL-1440 D2) or a logging
 * gap can sit unshown, so it reads as "the trial worked" with nothing to check it against
 * (adversarial pass on CUL-2154). The lane's label already names the cap, so silence claims
 * nothing; a count above zero errs toward a look and always speaks.
 */
export function lanesEarlierLine(lanes: readonly LaneModel[]): string | null {
  const lane = lanes.find((l) => l.earlierCount !== undefined);
  if (lane?.earlierCount === undefined) return null;
  const n = lane.earlierCount;
  if (n === 0) return null;
  return n === 1
    ? '1 episode earlier in the trial is not on these lanes.'
    : `${n} episodes earlier in the trial are not on these lanes.`;
}

// ── Weight, dots by date ──────────────────────────────────────────────────────

/** The band's floor: ±this fraction of the FIRST reading. It never narrows below it, so a
 *  2 % change draws as 2 % at two readings and at six (R4-4's protection). */
export const WEIGHT_BAND_FRAC = 0.1;

/** The widths the band may take, smallest first (CUL-1716, PM ruling 2026-10-09: the
 *  stepped band, amending R4-4). The band is the first step that holds every reading, so
 *  a 15 % loss draws as 15 % instead of a hollow dot pinned to the ±10 % edge. It stops at
 *  ±30 %: past that a reading is more likely a typo or kilograms entered as pounds, and
 *  widening to fit it would flatten every real change beside it, so it clips as before. */
export const WEIGHT_BAND_STEPS = [0.1, 0.2, 0.3] as const;

/** Float slack for the step choice AND the clip test, so the two can never disagree: a
 *  4.4 → 3.96 loss is 0.10000000000000007 of the first reading and must draw ON the ±10 %
 *  edge, unclipped, not widen the band. */
const WEIGHT_BAND_EPS = 1e-9;

export interface WeightBandReading {
  value: number;
  /** ISO instant (the parent event's `occurred_at`). The value is in whatever unit the
   *  caller displays (the app shows lbs over a kg column); the band is a ratio. */
  occurredAt: string;
  /** When it was entered: at one instant, the entry made last is the later (CUL-3378). */
  createdAt?: string;
}

export interface WeightPoint {
  /** 0..1 by DATE across the readings' span — not by index. */
  x: number;
  /** 0..1 within the band (0 = its lower edge, 1 = its upper edge), clamped. */
  y: number;
  value: number;
  occurredAt: string;
  ms: number;
  /** The reading lies outside the band and was drawn at its edge; the number still prints. */
  clipped: boolean;
  /** The reading is more than ±10 % (`WEIGHT_BAND_FRAC`) from the first, whatever width the
   *  band stepped to. The words disclose an interior reading past this line: a widened band
   *  draws a 30 % dip in place, and the delta beside it must still not say "No change"
   *  alone (CUL-1716). */
  pastFloor: boolean;
}

/** `empty` nothing to draw · `number` one reading is a number and its date · `pair` two
 *  readings on the band · `chart` three or more. */
export type WeightBandState = 'empty' | 'number' | 'pair' | 'chart';

export interface WeightBandModel {
  state: WeightBandState;
  /** Ascending by date. */
  points: WeightPoint[];
  /** The band around the first reading; null when empty. `frac` is its half-width as a
   *  fraction of `ref`, one of `WEIGHT_BAND_STEPS`. */
  band: { ref: number; lo: number; hi: number; frac: number } | null;
  first: WeightPoint | null;
  last: WeightPoint | null;
  /** last − first in the caller's unit (the readings' own — lbs on the app's surfaces),
   *  or null below two readings. Unit-free by NAME so no caller reads a kilogram into it.
   *  The caller SPEAKS the delta. */
  delta: number | null;
  /** last − first as a fraction of the first reading, or null below two readings. */
  deltaFrac: number | null;
  /** Whole days between the first and last reading, ROUNDED (20 h → 1; 11 h → 0 — a
   *  caller saying "in N days" says "the same day" at 0), or null below two. */
  spanDays: number | null;
}

/**
 * Dots by date on a stepped band around the first reading: the smallest of ±10 / 20 / 30 %
 * that holds every reading (`WEIGHT_BAND_STEPS`). Readings are sorted by
 * instant (parsed, C-40). With a zero-width span (every reading at one instant) every
 * point sits at x = 0.5 rather than dividing by zero.
 */
export function weightBand(readings: readonly WeightBandReading[]): WeightBandModel {
  // Sorted by instant, with a TOTAL order: two readings at one instant order by when each was
  // entered (`compareWeighIns`: a tie on the value drew the heavier last, over its own
  // correction), then on the value, then on the spelling of the instant. The band's reference, every y, the clip
  // set and the delta's sign all follow the first reading, so an order left to the
  // caller's array would let the same record read "down" or "up" (C-42's lesson — no
  // time column is unique — applied to a JS sort). Past the entry time the tie-break is
  // arbitrary and written down; what it must not be is the caller's.
  // A reading of zero or less is not a weight: with `ref = 0` the band collapses to a
  // point and every reading draws at the centre line, `clipped: false`; a negative ref
  // inverts the band so a loss draws upward (the adversarial pass on CUL-1067). Such a
  // row is dropped here, and the caller's count still speaks the record.
  const parsed = readings
    .map((r) => ({ ...r, ms: Date.parse(r.occurredAt) }))
    .filter((r) => Number.isFinite(r.ms) && Number.isFinite(r.value) && r.value > 0)
    .sort((a, b) => compareWeighIns(a, b) || a.value - b.value || (a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : 0));
  if (parsed.length === 0) {
    return { state: 'empty', points: [], band: null, first: null, last: null, delta: null, deltaFrac: null, spanDays: null };
  }
  const ref = parsed[0].value;
  const maxDev = Math.max(...parsed.map((r) => Math.abs(r.value - ref) / ref));
  const frac = WEIGHT_BAND_STEPS.find((f) => maxDev <= f + WEIGHT_BAND_EPS) ?? WEIGHT_BAND_STEPS[WEIGHT_BAND_STEPS.length - 1];
  const lo = ref * (1 - frac);
  const hi = ref * (1 + frac);
  const t0 = parsed[0].ms;
  const span = parsed[parsed.length - 1].ms - t0;
  const points: WeightPoint[] = parsed.map((r) => {
    const rawY = hi === lo ? 0.5 : (r.value - lo) / (hi - lo);
    const y = Math.max(0, Math.min(1, rawY));
    // Clipped by the same slack the step used: a reading the step held is never "outside".
    const dev = (r.value - ref) / ref;
    return {
      x: span > 0 ? (r.ms - t0) / span : 0.5,
      y,
      value: r.value,
      occurredAt: r.occurredAt,
      ms: r.ms,
      clipped: Math.abs(dev) > frac + WEIGHT_BAND_EPS,
      pastFloor: Math.abs(dev) > WEIGHT_BAND_FRAC + WEIGHT_BAND_EPS,
    };
  });
  const first = points[0];
  const last = points[points.length - 1];
  const n = points.length;
  const state: WeightBandState = n === 1 ? 'number' : n === 2 ? 'pair' : 'chart';
  return {
    state,
    points,
    band: { ref, lo, hi, frac },
    first,
    last,
    delta: n >= 2 ? last.value - first.value : null,
    deltaFrac: n >= 2 && ref !== 0 ? (last.value - first.value) / ref : null,
    spanDays: n >= 2 ? Math.round(span / 86_400_000) : null,
  };
}
