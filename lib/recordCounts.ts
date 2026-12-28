// Record's counts and the line under the chart (CUL-3325; docs/nyx-record-requirements.md §2.4,
// §9 criteria 1 and 5). Every number here is a sum of History's `dayCountFor` over local days,
// so a week, a month, a chapter, a day header and the count line cannot disagree.
//
// ── A FALLING COUNT IS A NUMBER AND ITS WINDOW (T-9) ─────────────────────────────
// The line compares two equal windows either side of the last visit. Two vomits after twelve
// reads as recovery, and it reads that way hardest when the owner simply logged less. So the
// line always says how many days hold nothing, and when any of them fall since the visit it
// says how many do: one sentence holding a 38 day window and a whole record count must name
// which span each number covers (C-37). Nothing here says better, worse or improving.
//
// ── ONE VISIT BOUND ──────────────────────────────────────────────────────────────
// The comparison takes a `SinceVisitDay`, which only `lib/visitWindow.ts` mints: the latest
// exam strictly before today. A call, a text or a visit saved today never moves it.

import {
  absenceText,
  countsDoses,
  dayCountFor,
  dayFactsOn,
  duplicatesFor,
  filterNoun,
  formatCount,
  mealSplitParts,
  notGivenInFullText,
  notInFullOf,
  possibleRepeatsText,
  shiftDay,
  unconfirmedOf,
  unconfirmedText,
  unloggedDaysOf,
  unloggedDaysText,
  type DayFacts,
  type DayRange,
  type HistoryFacts,
} from './historyDays';
import { historyDateFormatFor } from './historyDateFormat';
import { RECORD_RANGE_DASH } from './recordDates';
import { viewFiltersOf, type RecordView } from './recordViews';
import { dayKeyFromIndex, localDayIndexOf } from './utils';
import type { SinceVisitDay } from './visitWindow';

/** The facts Record counts from: History's, over the whole record. */
export type RecordCountFacts = Pick<HistoryFacts, 'range' | 'days' | 'firsts'>;

// ── Spans ────────────────────────────────────────────────────────────────────────

/** How many local days a range holds, both ends included. */
export function daysInRange(range: DayRange): number {
  const from = localDayIndexOf(range.fromDay);
  const to = localDayIndexOf(range.toDay);
  if (from === null || to === null) throw new RangeError(`recordCounts: not a day range: ${range.fromDay}..${range.toDay}`);
  return to - from + 1;
}

/**
 * The record's days, its first entry through today, or null for a pet with nothing logged.
 * Throws when the facts were read over less: a day never read would count as empty.
 */
export function recordSpanOf(facts: RecordCountFacts, today: string): DayRange | null {
  const start = facts.firsts.record;
  if (start === null || start > today) return null;
  if (facts.range.fromDay > start || facts.range.toDay < today) {
    throw new RangeError(`recordCounts: Record needs the whole record, got ${facts.range.fromDay}..${facts.range.toDay}`);
  }
  return { fromDay: start, toDay: today };
}

/** 'Oct 18 to 24', 'Dec 27, 2026 to Jan 2': the one formatter's range, said with "to" (§2.2). */
export function spanDatesText(range: DayRange, today: string): string {
  return historyDateFormatFor(today).range(range.fromDay, range.toDay).split(RECORD_RANGE_DASH).join(' to ');
}

// ── A view over a span ───────────────────────────────────────────────────────────

export interface ViewTally {
  range: DayRange;
  /** The view's entries, or null under Noticed, which prints no number (§2.2). */
  count: number | null;
  /** Days holding at least one of them. */
  days: number;
  /** One per filter of the view, in its order: coughs and sneezes named apart. */
  parts: readonly number[];
  treats: number;
  /** Everything logged over the span, whatever the view. */
  logged: number;
  /** A look was answered on some day of the span. Never counted. */
  looked: boolean;
}

export function viewTallyOf(days: ReadonlyMap<string, DayFacts>, range: DayRange, view: RecordView): ViewTally {
  const filters = viewFiltersOf(view);
  const parts = filters.map(() => 0);
  const out = { days: 0, treats: 0, logged: 0, looked: false };
  const from = localDayIndexOf(range.fromDay) ?? 0;
  for (let i = 0; i < daysInRange(range); i++) {
    const f = dayFactsOn(days, dayKeyFromIndex(from + i));
    let onDay = 0;
    filters.forEach((filter, k) => {
      const n = dayCountFor(f, filter) ?? 0;
      parts[k] += n;
      onDay += n;
    });
    if (onDay > 0) out.days += 1;
    out.treats += f.treats;
    out.logged += f.total;
    if (f.looked) out.looked = true;
  }
  return { range, count: view.kind === 'noticed' ? null : parts.reduce((a, b) => a + b, 0), parts, ...out };
}

/** The view's kinds, none of them logged: 'no vomits logged', 'no coughs or sneezes logged'.
 *  About the record, never the pet: never "no vomits" (§2.2). */
function noneLoggedText(view: RecordView): string {
  if (view.kind === 'all') return absenceText({ kind: 'all' }) ?? '';
  return `no ${viewFiltersOf(view).map((filter) => filterNoun(filter, 2)).join(' or ')} logged`;
}

/**
 * A tally in words: '6 vomits', '4 coughs and 2 sneezes', '30 meals and 12 treats', '16 logged'
 * for doses (a count of doses reads as doses given, CUL-1193). A span with nothing logged at
 * all says so, in every view, so it never passes for a quiet one; an answered look keeps it
 * from saying "nothing" (CUL-1244). Null under Noticed, and for All over a span of looks alone.
 */
export function tallyText(view: RecordView, tally: ViewTally, today: string): string | null {
  if (tally.count === null) return null;
  if (tally.logged === 0 && !tally.looked) {
    return tally.range.fromDay === today ? 'nothing logged yet' : 'nothing logged';
  }
  if (tally.count === 0) return view.kind === 'all' ? null : noneLoggedText(view);
  if (view.kind === 'eating') return mealSplitParts(tally.count, tally.treats).join(' and ');
  const filters = viewFiltersOf(view);
  if (view.kind === 'all' || filters.some(countsDoses)) return `${formatCount(tally.count)} logged`;
  return filters
    .map((filter, k) => (tally.parts[k] > 0 ? `${formatCount(tally.parts[k])} ${filterNoun(filter, tally.parts[k])}` : null))
    .filter((part) => part !== null)
    .join(' and ');
}

/** Days of a span with nothing logged, by History's coverage rule: never today, never before
 *  the record. */
export function unloggedIn(facts: RecordCountFacts, range: DayRange, today: string): number {
  return unloggedDaysOf({ days: facts.days, range, recordStartDay: facts.firsts.record, today }).length;
}

// ── Since the last visit, and before it ──────────────────────────────────────────

export interface VisitWindow {
  range: DayRange;
  /** Its length in local days. */
  days: number;
  count: number;
  unlogged: number;
}

export interface VisitComparison {
  /** The visit's day through today. */
  since: VisitWindow;
  /** The same number of days ending the day before the visit, or null when the record does not
   *  reach back that far: a shorter window beside a full one is not a comparison. */
  before: VisitWindow | null;
  /** The visit is dated before the first entry, so `since` starts at the record: the days
   *  nobody could have logged are named, never counted as quiet. */
  startsAtRecord: boolean;
}

/** The two windows for a symptom view, or null for any other view, with no visit, or with
 *  nothing logged. */
export function visitComparisonOf(
  facts: RecordCountFacts,
  view: RecordView,
  lastVisit: SinceVisitDay | null,
  today: string,
): VisitComparison | null {
  const span = recordSpanOf(facts, today);
  // Strictly before today, re-checked: a bound read for a later day is not this day's.
  if (view.kind !== 'symptom' || lastVisit === null || lastVisit >= today || span === null) return null;
  const windowOf = (range: DayRange): VisitWindow => ({
    range,
    days: daysInRange(range),
    count: viewTallyOf(facts.days, range, view).count ?? 0,
    unlogged: unloggedIn(facts, range, today),
  });
  const startsAtRecord = lastVisit < span.fromDay;
  const since = windowOf({ fromDay: startsAtRecord ? span.fromDay : lastVisit, toDay: today });
  if (startsAtRecord) return { since, before: null, startsAtRecord };
  const beforeFrom = shiftDay(lastVisit, -since.days);
  const before = beforeFrom < span.fromDay ? null : windowOf({ fromDay: beforeFrom, toDay: shiftDay(lastVisit, -1) });
  return { since, before, startsAtRecord };
}

// ── The count line ───────────────────────────────────────────────────────────────

/** Said once, under the first weigh-in (§2.4). */
export const ONE_WEIGH_IN = 'One weigh-in is a number. The next one draws a line.';

export interface RecordCountLine {
  /** '70 vomits on 60 days', the emphasis. */
  strong: string;
  /** ' since May 14'. */
  tail: string;
  /** The second line, or null when it has nothing to say. */
  second: string | null;
  /** The Weight view's own sentence at one weigh-in. */
  note: string | null;
  comparison: VisitComparison | null;
}

function comparisonParts(c: VisitComparison): string[] {
  const say = (n: number) => (n === 0 ? 'none' : formatCount(n));
  const { since, before } = c;
  const length = `${formatCount(since.days)} ${since.days === 1 ? 'day' : 'days'}`;
  const parts = [`${say(since.count)} logged in the ${length}${c.startsAtRecord ? ' on record' : ''} since the last visit`];
  if (before !== null) parts.push(`${say(before.count)} in the ${formatCount(before.days)} before`);
  return parts;
}

/** '19 days with nothing logged', and beside a comparison how many of them are since the
 *  visit, when any are (the header). */
function coverageText(unlogged: number, comparison: VisitComparison | null): string {
  const text = unloggedDaysText(unlogged);
  const since = comparison?.since.unlogged ?? 0;
  if (since === 0) return text;
  if (since < unlogged) return `${text}, ${formatCount(since)} of them since the visit`;
  return unlogged === 1 ? `${text}, since the visit` : `${text}, all since the visit`;
}

/**
 * The line under the chart, over the whole record: History's count line (§3.2 there) with the
 * visit comparison added for a symptom. Null under Noticed, which counts nothing, and for a
 * pet with nothing logged. The bowl and the trial's door are not counts; the screen adds them.
 */
export function recordCountLineOf(input: {
  facts: HistoryFacts;
  view: RecordView;
  lastVisit: SinceVisitDay | null;
  today: string;
}): RecordCountLine | null {
  const { facts, view, lastVisit, today } = input;
  const span = recordSpanOf(facts, today);
  if (span === null || view.kind === 'noticed') return null;
  const tally = viewTallyOf(facts.days, span, view);
  const count = tally.count ?? 0;
  const phrase = tallyText(view, tally, today) ?? noneLoggedText(view);
  const onDays = view.kind === 'all' || count === 0 ? '' : ` on ${formatCount(tally.days)} ${tally.days === 1 ? 'day' : 'days'}`;
  const comparison = visitComparisonOf(facts, view, lastVisit, today);

  const filters = viewFiltersOf(view);
  const sum = (of: (filter: (typeof filters)[number]) => number | null) => filters.reduce((n, filter) => n + (of(filter) ?? 0), 0);
  const second: string[] = comparison ? comparisonParts(comparison) : [];
  const notInFull = notGivenInFullText(sum((filter) => notInFullOf(facts.days, filter)));
  if (notInFull !== null) second.push(notInFull);
  const unconfirmed = unconfirmedText(sum((filter) => unconfirmedOf(facts.days, filter)));
  if (unconfirmed !== null) second.push(unconfirmed);
  const unlogged = unloggedIn(facts, span, today);
  if (unlogged > 0) second.push(coverageText(unlogged, comparison));
  const repeats = sum((filter) => duplicatesFor(facts.duplicates, filter));
  if (repeats > 0) second.push(possibleRepeatsText(repeats));

  return {
    strong: `${phrase}${onDays}`,
    tail: ` since ${historyDateFormatFor(today).day(span.fromDay)}`,
    second: second.length > 0 ? second.join(', ') : null,
    note: view.kind === 'weight' && count === 1 ? ONE_WEIGH_IN : null,
    comparison,
  };
}
