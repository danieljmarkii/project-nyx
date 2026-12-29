// Record's search, filters and date ranges (CUL-3331; docs/nyx-record-requirements.md §3).
//
// ONE ANSWER. `readMatches` names every entry the ask shows and the local day it sits on, over
// the whole date range at once. The chart draws those days' counts and the list draws those
// ids, so the two cannot disagree, and the condition is the one History's own page query uses.
// A date range with no words and no filter keeps All's drawing over the same days instead
// (`lib/recordChart.ts`), from the record's own facts.
//
// WHAT THE SHEETS NEED is read once per record on screen (`findFactsOf`), only when a search is
// opened: the trial and visit the date ranges are cut from, and the photos not read yet. The
// numbers on the sheets come from the record already on screen, never from a second read of it.
//
// Every read here rejects when it fails: a search that could not be read never says that
// nothing matches (C-12).

import { filterLabelOf } from './historyControls';
import { firstDayFor, type DayRange, type HistoryFilter } from './historyDays';
import { readMatches } from './historyQueries';
import { readNotReadDays, readWindowFacts, type PinnedRecordData } from './historyWindowFacts';
import { ALL_TIME, resolveWindow } from './historyWindows';
import type { DietTrialFactsPet } from './dietTrialFacts';
import type { RecordPageData } from './recordPageReads';
import type { FindAsk, RecordView } from './recordViews';
import { dayKeyToLocalDate, toLocalDayKey } from './utils';

/** The key a found view has: no icon has it, and an entry opened from one walks its own type. */
export const FOUND_KEY = 'found';

const NOON_MS = 12 * 3_600_000;

/** An instant on the record's own day, so a record read before midnight keeps its day's facts. */
function instantOn(today: string): number {
  const now = Date.now();
  if (toLocalDayKey(new Date(now)) === today) return now;
  return (dayKeyToLocalDate(today)?.getTime() ?? now) + NOON_MS;
}

const read = new WeakMap<RecordPageData, Promise<PinnedRecordData>>();

/** What the two sheets list and count, over the record on screen. One read per record: the
 *  sheets and the search share it. A read that failed is asked again. */
export function findFactsOf(pet: DietTrialFactsPet, data: RecordPageData): Promise<PinnedRecordData> {
  const have = read.get(data);
  if (have !== undefined) return have;
  const asked = readFindFacts(pet, data);
  read.set(data, asked);
  asked.catch(() => read.delete(data));
  return asked;
}

async function readFindFacts(pet: DietTrialFactsPet, data: RecordPageData): Promise<PinnedRecordData> {
  const windowFacts = await readWindowFacts(pet, instantOn(data.today));
  const range = resolveWindow(ALL_TIME, windowFacts).bounds;
  // Whether reading is off is the sheet's own line, so this always asks as if it were on.
  const notReadDays = await readNotReadDays(pet.id, range, false).catch((e: unknown) => {
    console.error('[record] the photos’ read state failed:', e);
    return null;
  });
  return { petId: pet.id, windowFacts, range, recordDays: data.facts.days, courses: data.courses, notReadDays };
}

/** Where a day with none of this may be said to hold none: from the kind's first entry, or
 *  inside a course's own days. Never under a search, which claims nothing about the days it
 *  leaves out, nor under *Noticed*. */
function claimOf(ask: FindAsk, data: RecordPageData, range: DayRange): DayRange | null {
  const { filter } = ask;
  if (ask.search !== null || filter.kind === 'noticed') return null;
  if (filter.kind === 'course') {
    const days = data.courses.find((c) => c.key === filter.courseKey)?.days;
    return days?.fromDay ? { fromDay: days.fromDay, toDay: days.toDay ?? range.toDay } : null;
  }
  const first = firstDayFor(data.facts.firsts, filter, null);
  return first === null ? null : { fromDay: first, toDay: range.toDay };
}

function labelOf(filter: HistoryFilter, search: string | null, data: RecordPageData, windowName: string): string {
  if (search !== null) return 'Your search';
  return filter.kind === 'all' ? windowName : filterLabelOf(filter, data.courses);
}

/** The view a search, a filter or a date range leaves. Rejects on a failed read. */
export async function readFoundView(pet: DietTrialFactsPet, data: RecordPageData, ask: FindAsk): Promise<RecordView> {
  const { windowFacts } = await findFactsOf(pet, data);
  const asked = resolveWindow(ask.window, windowFacts);
  // An older entry can sync in between the record's read and this one. The days shown are the
  // record's on screen; the re-read that sync brings has the rest.
  const { fromDay, toDay } = asked.bounds;
  const from = data.facts.range.fromDay;
  const range = fromDay >= from ? asked.bounds : { fromDay: from, toDay: toDay < from ? from : toDay };
  const resolved = { ...asked, bounds: range };
  const { filter, search } = ask;
  const days = await readMatches(pet.id, { range, filter, search });
  return {
    key: FOUND_KEY,
    kind: 'found',
    types: [],
    label: labelOf(filter, search, data, resolved.label.long),
    hasEntry: days.size > 0,
    found: {
      ask,
      resolved,
      windowFacts,
      filter,
      search,
      range,
      days,
      ids: new Set([...days.values()].flat()),
      claim: claimOf(ask, data, range),
      courseName: filter.kind === 'course' ? (data.courses.find((c) => c.key === filter.courseKey)?.name ?? null) : null,
    },
  };
}
