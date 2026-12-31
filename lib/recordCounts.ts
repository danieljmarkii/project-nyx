// Record's counts and the line under the chart (CUL-3325; docs/nyx-record-requirements.md §2.4,
// §9 criteria 1 and 5). Every number here is a sum of History's `dayCountFor` over local days,
// so a week, a month, a chapter, a day header and the count line cannot disagree.
//
// ── A FALLING COUNT IS A NUMBER AND ITS WINDOW (T-9) ─────────────────────────────
// The line compares two equal windows either side of the last visit. Two vomits after twelve
// reads as recovery, and it reads that way hardest when the owner simply logged less. So when
// either window holds a day with nothing logged, both say how many days have entries and the
// record's total says "In all"; when every such day is older than both windows, it says "Before
// that". One sentence mixing a 38 day window and a whole record must name which span each number
// covers (C-37), or an old gap reads as belonging to the window before the visit. A today with
// nothing in it yet is a day of the window nobody has answered, so it is said too.
//
// Everywhere else a span is counted (a week, a chapter, a jump row), its days with nothing
// logged are said beside the count, and so are its refused meals and the doses not given in
// full. Nothing here says better, worse or improving.
//
// ── ONE VISIT BOUND ──────────────────────────────────────────────────────────────
// The comparison takes a `SinceVisitDay`, which only `lib/visitWindow.ts` mints: the latest
// exam strictly before today. A call, a text or a visit saved today never moves it.

import { EVENT_TYPES, SYMPTOM_TYPES, type EventTypeKey } from '../constants/eventTypes';
import {
  absenceText,
  countsDoses,
  dayCountFor,
  dayFactsOn,
  doseSubsetOf,
  duplicatesFor,
  filterNoun,
  formatCount,
  mealSplitParts,
  notGivenInFullText,
  possibleRepeatsText,
  shiftDay,
  refusedMealsText,
  unconfirmedText,
  unfinishedMealSplit,
  unloggedDaysOf,
  unloggedDaysText,
  type DayFacts,
  type DayRange,
  type HistoryFacts,
  type HistoryFilter,
} from './historyDays';
import { historyDateFormatFor } from './historyDateFormat';
import { RECORD_RANGE_DASH } from './recordDates';
import { actsAs, hereWords, symptomViewsIn, viewFiltersOf, type RecordView } from './recordViews';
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
  /** Meals refused, and the rest left unfinished: the day header's own two counts (H-2). */
  refused: number;
  notFinished: number;
  /** The treats and the bowls left out all day that those two leave out (`DayFacts.leftApart`). */
  leftApart: DayFacts['leftApart'];
  /** Under Medicine and All: doses not given in full, and those recorded with no chip
   *  (CUL-1193, CUL-1209). */
  notInFull: number;
  unconfirmed: number;
  /** Everything logged over the span, whatever the view. */
  logged: number;
  /** A look was answered on some day of the span. Never counted. */
  looked: boolean;
}

const DOSES: HistoryFilter = { kind: 'type', type: 'medication' };

export function viewTallyOf(days: ReadonlyMap<string, DayFacts>, range: DayRange, view: RecordView): ViewTally {
  const filters = viewFiltersOf(view);
  const parts = filters.map(() => 0);
  // A course counts its own doses, never another's.
  const doses = actsAs(view) === 'all' ? DOSES : filters.find(countsDoses);
  const leftApart = { treatsRefused: 0, treatsNotFinished: 0, bowlsRefused: 0, bowlsNotFinished: 0 };
  const out = { leftApart, days: 0, treats: 0, refused: 0, notFinished: 0, notInFull: 0, unconfirmed: 0, logged: 0, looked: false };
  const from = localDayIndexOf(range.fromDay) ?? 0;
  for (let i = 0; i < daysInRange(range); i++) {
    const f = dayFactsOn(days, dayKeyFromIndex(from + i));
    let onDay = 0;
    filters.forEach((filter, k) => {
      const n = dayCountFor(f, filter) ?? 0;
      parts[k] += n;
      onDay += n;
    });
    if (doses !== undefined) {
      out.notInFull += doseSubsetOf([f], doses, 'notInFull') ?? 0;
      out.unconfirmed += doseSubsetOf([f], doses, 'unconfirmed') ?? 0;
    }
    const unfinished = unfinishedMealSplit(f);
    out.refused += unfinished.refused;
    out.notFinished += unfinished.notFinished;
    for (const key of Object.keys(leftApart) as (keyof typeof leftApart)[]) leftApart[key] += f.leftApart[key];
    if (onDay > 0) out.days += 1;
    out.treats += f.treats;
    out.logged += f.total;
    if (f.looked) out.looked = true;
  }
  return { range, count: actsAs(view) === 'noticed' ? null : parts.reduce((a, b) => a + b, 0), parts, ...out };
}

/** The view's kinds, none of them logged: 'no vomits logged', 'no coughs or sneezes logged'.
 *  About the record, never the pet: never "no vomits" (§2.2). */
function noneLoggedText(view: RecordView): string {
  if (actsAs(view) === 'all') return absenceText({ kind: 'all' }) ?? '';
  if (view.found !== undefined) return absenceText(view.found.filter, view.found.courseName) ?? '';
  return `no ${viewFiltersOf(view).map((filter) => filterNoun(filter, 2)).join(' or ')} logged`;
}

/**
 * A view's count in words: '6 vomits', '4 coughs and 2 sneezes', '30 meals and 12 treats', '16
 * logged' for doses (a count of doses reads as doses given, CUL-1193), 'no vomits logged'.
 */
function countWords(view: RecordView, tally: ViewTally): string {
  const count = tally.count ?? 0;
  if (count === 0) return noneLoggedText(view);
  if (actsAs(view) === 'eating') return mealSplitParts(count, tally.treats).join(' and ');
  const filters = viewFiltersOf(view);
  if (actsAs(view) === 'all' || filters.some(countsDoses)) return `${formatCount(count)} logged`;
  return filters
    .map((filter, k) => (tally.parts[k] > 0 ? `${formatCount(tally.parts[k])} ${filterNoun(filter, tally.parts[k])}` : null))
    .filter((part) => part !== null)
    .join(' and ');
}

/** Food refused or left that the intake rate leaves out, in words that keep it apart from the
 *  meals counted there: '1 treat refused', '7 meals refused from a bowl left out'. */
function leftApartTexts(n: DayFacts['leftApart']): string[] {
  const treats = (k: number) => `${formatCount(k)} ${k === 1 ? 'treat' : 'treats'}`;
  return [
    n.bowlsRefused > 0 ? `${refusedMealsText(n.bowlsRefused)} from a bowl left out` : null,
    n.treatsRefused > 0 ? `${treats(n.treatsRefused)} refused` : null,
    n.bowlsNotFinished > 0 ? `${formatCount(n.bowlsNotFinished)} ${n.bowlsNotFinished === 1 ? 'meal' : 'meals'} not finished from a bowl left out` : null,
    n.treatsNotFinished > 0 ? `${treats(n.treatsNotFinished)} not finished` : null,
  ].filter((part) => part !== null);
}

/** What a count of meals or doses must carry: a pet refusing every bowl never reads as steady
 *  meals, nor a refused pill as one given. The day header's words. `dosesLogged` is All's count
 *  of doses, said before the ones that went wrong, as Medicine says it. */
function subsetsOf(view: RecordView, tally: ViewTally, dosesLogged: string | null = null): string[] {
  const all = actsAs(view) === 'all';
  const meals = all || actsAs(view) === 'eating';
  const { refused, notFinished, notInFull, unconfirmed } = tally;
  // Under Medicine the count beside them is of doses; under All the noun has to say so.
  const doses = (n: number, text: string | null) => (text !== null && all ? text.replace(' ', n === 1 ? ' dose ' : ' doses ') : text);
  return [
    meals && refused > 0 ? refusedMealsText(refused) : null,
    meals && notFinished > 0 ? `${formatCount(notFinished)} ${notFinished === 1 ? 'meal' : 'meals'} not finished` : null,
    ...(meals ? leftApartTexts(tally.leftApart) : []),
    dosesLogged,
    doses(notInFull, notGivenInFullText(notInFull)),
    doses(unconfirmed, unconfirmedText(unconfirmed)),
  ].filter((part) => part !== null);
}

/** Said under All for an answered look, which prints no number (§2.2). */
const LOOKED = 'Noticed answered';

/**
 * What a span holds that no symptom and no meal names: '7 doses logged', '1 weigh-in', '1 other
 * entry', and a kind this build does not know. Without them a week whose only entry was an
 * *Other* read "no vomits logged" and nothing else (CUL-3428). Doses all named as not given in
 * full or unconfirmed are not said twice. Meals are not named here: the chart draws them,
 * and the ones refused or left are said beside these.
 */
function othersIn(facts: RecordCountFacts, tally: ViewTally): { doses: string | null; rest: string[] } {
  const rest: string[] = [];
  let doses: string | null = null;
  const counts: DayFacts['byType'] = {};
  for (let day = tally.range.fromDay; day <= tally.range.toDay; day = shiftDay(day, 1)) {
    for (const [type, n] of Object.entries(facts.days.get(day)?.byType ?? {}) as [EventTypeKey, number][]) counts[type] = (counts[type] ?? 0) + n;
  }
  let known = 0;
  for (const type of Object.keys(EVENT_TYPES) as EventTypeKey[]) {
    if (type === 'check_in') continue; // a look is never counted; this narrows the type
    const filter: HistoryFilter = { kind: 'type', type };
    const n = counts[type] ?? 0;
    known += n;
    if (n === 0 || type === 'meal' || SYMPTOM_TYPES.has(type)) continue;
    if (type !== 'medication') rest.push(`${formatCount(n)} ${filterNoun(filter, n)}`);
    // "logged": a bare count of doses reads as doses given (CUL-1193).
    else if (n > tally.notInFull + tally.unconfirmed) doses = `${formatCount(n)} ${filterNoun(filter, n)} logged`;
  }
  const unknown = tally.logged - known;
  if (unknown > 0) rest.push(`${formatCount(unknown)} ${unknown === 1 ? 'entry' : 'entries'} this version of the app can’t show yet`);
  return { doses, rest };
}

/**
 * What a span of the record holds, in one phrase for the caption, a chapter and a jump row:
 * the count, `length` (' in 38 days') where the reader cannot see it, the subsets above, and
 * the days with nothing logged. A span with nothing logged at all says only that, so it never
 * passes for a quiet one; an answered look keeps it from saying so (CUL-1244).
 *
 * Under All it names every symptom the span holds, the first symptom's absence when it holds
 * none, or everything logged for a pet with no symptom; then the meals refused or left, as the
 * day header does, the doses not given, whatever else was logged and that a look was answered:
 * of what the owner logged, only ordinary meals go unsaid. Null under Noticed.
 */
export function spanCountText(
  facts: RecordCountFacts,
  range: DayRange,
  view: RecordView,
  views: readonly RecordView[],
  today: string,
  length = '',
): string | null {
  if (actsAs(view) === 'noticed') return null;
  const tally = viewTallyOf(facts.days, range, view);
  if (tally.logged === 0 && !tally.looked) {
    return hereWords(view, range.fromDay === today ? 'nothing logged yet' : `nothing logged${length}`);
  }
  const parts: string[] = [];
  const all = actsAs(view) === 'all';
  // "28 logged" has counted them all.
  let counted = !all;
  if (all) {
    const named = symptomViewsIn(views)
      .map((v) => ({ v, t: viewTallyOf(facts.days, range, v) }))
      .filter(({ t }) => (t.count ?? 0) > 0)
      .map(({ v, t }) => countWords(v, t));
    const first = views.find((v) => v.kind === 'symptom');
    if (named.length > 0) parts.push(named.join(', ') + length);
    else if (first) parts.push(noneLoggedText(first) + length);
    else if (tally.logged > 0) {
      parts.push(countWords(view, tally) + length);
      counted = true;
    }
  } else parts.push(countWords(view, tally) + length);
  const others = counted ? null : othersIn(facts, tally);
  parts.push(...subsetsOf(view, tally, others?.doses), ...(others?.rest ?? []));
  if (all && tally.looked) parts.push(LOOKED);
  const unlogged = unloggedIn(facts, range, today);
  if (unlogged > 0) parts.push(unloggedDaysText(unlogged));
  const emptyToday = emptyTodayText(facts, range, today);
  if (emptyToday !== null) parts.push(emptyToday);
  return parts.length > 0 ? hereWords(view, parts.join(', ')) : null;
}

/** What a span ending today says while today holds no entry: the day is counted in its length
 *  and never as unlogged. After an answered look the day is not "nothing" (CUL-1244), so it
 *  says "nothing else". Null once anything is logged. */
function emptyTodayText(facts: RecordCountFacts, range: DayRange, today: string): string | null {
  const f = dayFactsOn(facts.days, today);
  if (range.toDay !== today || f.total > 0) return null;
  return f.looked ? 'nothing else logged yet today' : 'nothing logged yet today';
}

/** '38 days'. */
export function daysText(n: number): string {
  return `${formatCount(n)} ${n === 1 ? 'day' : 'days'}`;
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
  /** Days with anything logged, whatever the view. */
  logged: number;
  /** Days with nothing logged. Today is in neither until something is logged. */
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

const ALL: RecordView = { key: 'all', kind: 'all', types: [], label: '', hasEntry: true };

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
    logged: viewTallyOf(facts.days, range, ALL).days,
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

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** Does either window hold a day with nothing logged? Then both name their logged days. */
function comparisonHasGaps(c: VisitComparison): boolean {
  return c.since.unlogged > 0 || (c.before?.unlogged ?? 0) > 0;
}

function comparisonParts(c: VisitComparison): string[] {
  const say = (n: number) => (n === 0 ? 'none' : formatCount(n));
  const { since, before } = c;
  const entries = (w: VisitWindow) => (comparisonHasGaps(c) ? ` (entries on ${daysText(w.logged)})` : '');
  const parts = [`${say(since.count)} logged in the ${daysText(since.days)}${c.startsAtRecord ? ' on record' : ''} since the last visit${entries(since)}`];
  if (before !== null) parts.push(`${say(before.count)} in the ${formatCount(before.days)} before${entries(before)}`);
  return parts;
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
  const onDays = view.kind === 'all' || count === 0 ? '' : ` on ${daysText(tally.days)}`;
  // Two windows are never compared while entries are missing: a fall made of them reads as recovery.
  const comparison = view.behind ? null : visitComparisonOf(facts, view, lastVisit, today);

  const windows = comparison ? comparisonParts(comparison).join(', ') : null;
  const second: string[] = [];
  // All's line is History's ruled one: everything logged, with no subset (§3.2 there).
  if (view.kind !== 'all') second.push(...subsetsOf(view, tally));
  const unlogged = unloggedIn(facts, span, today);
  if (unlogged > 0 && comparison === null) second.push(unloggedDaysText(unlogged));
  const emptyToday = comparison === null ? null : emptyTodayText(facts, span, today);
  if (emptyToday !== null) second.push(emptyToday);
  const repeats = viewFiltersOf(view).reduce((n, filter) => n + (duplicatesFor(facts.duplicates, filter) ?? 0), 0);
  if (repeats > 0) second.push(possibleRepeatsText(repeats));
  // Its own sentence, right after the two windows it is read against, with the span first: "1 day
  // with nothing logged before that" reads as nothing having been logged before that.
  const whole = unlogged > 0 && comparison !== null ? `${comparisonHasGaps(comparison) ? 'In all' : 'Before that'}, ${unloggedDaysText(unlogged)}` : null;

  const rest = second.join(', ');
  const under = (whole === null ? [windows, rest].filter(Boolean).join(', ') : [windows, whole, capital(rest)].filter(Boolean).join('. ')) || null;
  return {
    strong: hereWords(view, `${countWords(view, tally)}${onDays}`),
    tail: ` since ${historyDateFormatFor(today).day(span.fromDay)}`,
    second: under === null ? null : hereWords(view, under),
    note: view.kind === 'weight' && count === 1 ? ONE_WEIGH_IN : null,
    comparison,
  };
}
