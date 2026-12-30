// Record's weeks: what the chart draws and what its caption says (CUL-3325;
// docs/nyx-record-requirements.md §2.2, §9 criteria 1 and 3). Pure.
//
// A week runs Sunday to Saturday, History's week, clipped to the record at one end and to
// today at the other, so the weeks partition the record's days exactly.
//
// THE HATCH. A week is hatched when nothing in the population was logged in it, whatever view
// is on screen. An answered look does not lift the hatch: looks are outside the population
// (R-1), the count line calls those days unlogged, and a blank unhatched week in a symptom's
// view would pass for a quiet one.

import type { DayFacts, DayRange } from './historyDays';
import { shiftDay } from './historyDays';
import { weekStartOf } from './historyWindows';
import { chapterOn, type RecordChapter } from './recordChapters';
import { recordSpanOf, spanCountText, spanDatesText, unloggedIn, viewTallyOf, type RecordCountFacts, type ViewTally } from './recordCounts';
import { hereWords, type FoundEntries, type RecordView } from './recordViews';

/** How many weeks the chart shows at once, ending today (§2.2). A longer record slides. */
export const CHART_WEEKS = 40;

export interface RecordWeek {
  /** The week's Sunday, its place on the chart, even when the record starts later in it. */
  startDay: string;
  /** Its days inside the record: `toDay` is where a tap on the week lands (§2.3). */
  range: DayRange;
  hatched: boolean;
  /** Days with nothing logged, today never among them. */
  unloggedDays: number;
}

/** Every week of the record, oldest first; empty for a pet with nothing logged. */
export function recordWeeksOf(facts: RecordCountFacts, today: string): RecordWeek[] {
  const span = recordSpanOf(facts, today);
  if (span === null) return [];
  const out: RecordWeek[] = [];
  for (let start = weekStartOf(span.fromDay)!; start <= today; start = shiftDay(start, 7)) {
    const end = shiftDay(start, 6);
    const range = { fromDay: start < span.fromDay ? span.fromDay : start, toDay: end > today ? today : end };
    out.push({
      startDay: start,
      range,
      hatched: !hasEntry(facts.days, range),
      unloggedDays: unloggedIn(facts, range, today),
    });
  }
  return out;
}

function hasEntry(days: ReadonlyMap<string, DayFacts>, range: DayRange): boolean {
  for (let day = range.fromDay; day <= range.toDay; day = shiftDay(day, 1)) {
    if ((days.get(day)?.total ?? 0) > 0) return true;
  }
  return false;
}

/** A view's tally for each week, in the weeks' order. */
export function weekTalliesOf(days: ReadonlyMap<string, DayFacts>, weeks: readonly RecordWeek[], view: RecordView): ViewTally[] {
  return weeks.map((week) => viewTallyOf(days, week.range, view));
}

export interface RecordCaption {
  /** The chapter under the marker. */
  title: string;
  /** '6 vomits', 'no vomits logged, 5 days with nothing logged', 'nothing logged'; null under
   *  Noticed. */
  count: string | null;
  /** 'Oct 18 to 24'. */
  dates: string;
  /** What a name written by AI must carry: `RecordChapter.aside`. */
  aside?: string;
}

/** The part of a week inside a date range, or null when none of it is. */
export function weekInRange(week: RecordWeek, range: DayRange): DayRange | null {
  const fromDay = week.range.fromDay > range.fromDay ? week.range.fromDay : range.fromDay;
  const toDay = week.range.toDay < range.toDay ? week.range.toDay : range.toDay;
  return fromDay <= toDay ? { fromDay, toDay } : null;
}

/** How many matching entries a stretch holds: the chart's bar, and nothing printed. */
export function foundIn(found: FoundEntries, range: DayRange): number {
  let n = 0;
  for (let day = range.fromDay; day <= range.toDay; day = shiftDay(day, 1)) n += found.days.get(day)?.length ?? 0;
  return n;
}

/** No entry and no answered look: a look is not "nothing" (CUL-1244). */
function saysNothing(facts: RecordCountFacts, range: DayRange): boolean {
  for (let day = range.fromDay; day <= range.toDay; day = shiftDay(day, 1)) {
    const f = facts.days.get(day);
    if (f !== undefined && (f.total > 0 || f.looked)) return false;
  }
  return true;
}

/** The same two lines over a search, a filter or a date range. A search says whether the week
 *  holds a match and never how many (R-2 of History's spec): it reads names and notes, so its
 *  number is not a count of anything. */
function foundCaptionOf(
  { facts, view, views, today }: { facts: RecordCountFacts; view: RecordView; views: readonly RecordView[]; today: string },
  found: FoundEntries,
  week: RecordWeek,
): RecordCaption | null {
  const range = weekInRange(week, found.range);
  if (range === null || found.pending) return null;
  const dates = spanDatesText(range, today);
  if (found.filter.kind === 'entries') {
    const n = foundIn(found, range);
    return { title: 'The entries behind that number', count: n > 0 ? `${n} here` : saysNothing(facts, range) ? hereWords(view, 'nothing logged') : 'none here', dates };
  }
  if (found.search === null) return { title: view.label, count: spanCountText(facts, range, view, views, today), dates };
  return { title: 'In your search', count: foundIn(found, range) > 0 ? 'found here' : saysNothing(facts, range) ? hereWords(view, 'nothing logged') : 'nothing found', dates };
}

/** The two lines above the chart for the day under the marker, or null for a day outside the
 *  record. */
export function captionOf(input: {
  facts: RecordCountFacts;
  weeks: readonly RecordWeek[];
  chapters: readonly RecordChapter[];
  view: RecordView;
  views: readonly RecordView[];
  day: string;
  today: string;
}): RecordCaption | null {
  const { facts, weeks, chapters, view, views, day, today } = input;
  const week = weeks.find((w) => day >= w.range.fromDay && day <= w.range.toDay);
  if (view.found !== undefined) return week ? foundCaptionOf(input, view.found, week) : null;
  const chapter = chapterOn(chapters, day);
  if (!week || !chapter) return null;
  return {
    title: chapter.name,
    count: spanCountText(facts, week.range, view, views, today),
    dates: spanDatesText(week.range, today),
    ...(chapter.aside !== undefined ? { aside: chapter.aside } : {}),
  };
}
