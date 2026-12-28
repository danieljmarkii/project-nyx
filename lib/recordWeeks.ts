// Record's weeks: what the chart draws and what its caption says (CUL-3325;
// docs/nyx-record-requirements.md §2.2, §9 criteria 1 and 3). Pure.
//
// A week runs Sunday to Saturday, History's week, clipped to the record at one end and to
// today at the other, so the weeks partition the record's days exactly.
//
// THE HATCH. A week is hatched when nothing in the population was logged in it, whatever view
// is on screen. An answered look does not lift the hatch: looks are outside the population
// (R-1), the count line calls those days unlogged, and a blank unhatched week in a symptom's
// view would pass for a quiet one. `looked` rides along so the caption never says "nothing
// logged" over a look (CUL-1244).

import type { DayFacts, DayRange } from './historyDays';
import { shiftDay } from './historyDays';
import { weekStartOf } from './historyWindows';
import { chapterOn, type RecordChapter } from './recordChapters';
import { recordSpanOf, spanDatesText, tallyText, unloggedIn, viewTallyOf, type RecordCountFacts, type ViewTally } from './recordCounts';
import { countedViewOf, type RecordView } from './recordViews';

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
  /** '6 vomits', 'no vomits logged', 'nothing logged'; null where no number is said. */
  count: string | null;
  /** 'Oct 18 to 24'. */
  dates: string;
}

/** The two lines above the chart for the day under the marker, or null for a day outside the
 *  record. Under All the week is counted in the first symptom, as the chart stacks it. */
export function captionOf(input: {
  days: ReadonlyMap<string, DayFacts>;
  weeks: readonly RecordWeek[];
  chapters: readonly RecordChapter[];
  view: RecordView;
  views: readonly RecordView[];
  day: string;
  today: string;
}): RecordCaption | null {
  const { days, weeks, chapters, view, views, day, today } = input;
  const week = weeks.find((w) => day >= w.range.fromDay && day <= w.range.toDay);
  const chapter = chapterOn(chapters, day);
  if (!week || !chapter) return null;
  const counted = countedViewOf(view, views);
  return {
    title: chapter.name,
    count: tallyText(counted, viewTallyOf(days, week.range, counted), today),
    dates: spanDatesText(week.range, today),
  };
}
