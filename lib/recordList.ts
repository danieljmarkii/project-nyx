// Record's list as data (CUL-3327; docs/nyx-record-requirements.md §1, §2.3, §3). Pure.
//
// EVERY DAY IS KNOWN BEFORE ANY ROW IS READ. The page reads the record's facts once, so which
// days a view shows, its gaps and its chapter breaks are all decided here, over the whole
// record. Only the rows are read in parts. That is what lets a drag land in last spring by
// reading last spring and nothing between (§2.3).
//
// WHAT A VIEW SHOWS OF A DAY is History's own predicate (`filterShowsDay`) over the view's
// filters, so the list, the chart and the count line are one population. Two things follow the
// drawing (docs/culprit-record-mockups.html), not History: a visit, a course or a bowl is on
// its day under All only, and a gap says its dates first.
//
// WHAT A GAP MAY CLAIM is History's rule: never today, never before the view's first entry, and
// a day with nothing logged at all is said apart from a day that only lacks this kind.

import {
  absenceText,
  dayCountFor,
  dayFactsOn,
  dayHeaderOf,
  filterShowsDay,
  firstDayFor,
  inRange,
  shiftDay,
  type DayFacts,
  type DayHeaderPart,
  type DayRange,
  type HistoryFilter,
} from './historyDays';
import type { HistoryRow } from './historyQueries';
import type { ChapterBreak, RecordChapter } from './recordChapters';
import { spanDatesText, type RecordCountFacts } from './recordCounts';
import { actsAs, hereWords, viewFiltersOf, type FoundEntries, type RecordView } from './recordViews';

export type RecordSection =
  | { kind: 'day'; day: string }
  /** Today with nothing in it yet, under All. */
  | { kind: 'today-open'; day: string }
  /** A run of days with nothing logged at all, or with none of this view's kind. */
  | { kind: 'unlogged' | 'no-match'; fromDay: string; toDay: string }
  | { kind: 'chapter'; chapter: RecordChapter };

/** The days a section stands for. A chapter's break stands on its newest day. */
export function sectionRangeOf(s: RecordSection): DayRange {
  if (s.kind === 'chapter') return { fromDay: s.chapter.range.toDay, toDay: s.chapter.range.toDay };
  return 'day' in s ? { fromDay: s.day, toDay: s.day } : { fromDay: s.fromDay, toDay: s.toDay };
}

/** Stable while the section says the same thing: a gap is keyed on its newest day, so one that
 *  reaches further back after a removal is the same line. */
export function sectionKeyOf(s: RecordSection): string {
  return `${s.kind === 'today-open' ? 'day' : s.kind}:${sectionRangeOf(s).toDay}`;
}

/** The view's first day, or null when it holds nothing. */
export function viewStartOf(facts: RecordCountFacts, view: RecordView): string | null {
  let first: string | null = null;
  for (const filter of viewFiltersOf(view)) {
    const day = firstDayFor(facts.firsts, filter, null);
    if (day !== null && (first === null || day < first)) first = day;
  }
  // Under All a look before the first entry is still a row.
  if (view.kind === 'all' && first !== null && facts.firsts.look !== null && facts.firsts.look < first) return facts.firsts.look;
  return first;
}

/** The whole record's sections for one view, newest first. */
export function recordSectionsOf(input: {
  facts: RecordCountFacts;
  view: RecordView;
  breaks: readonly ChapterBreak[];
  /** Days holding a visit, a course's start or a bowl's change. */
  itemDays: ReadonlySet<string>;
  today: string;
}): RecordSection[] {
  const { facts, view, breaks, itemDays, today } = input;
  if (view.found !== undefined) return foundSectionsOf(facts, view, view.found, itemDays, today);
  const filters = viewFiltersOf(view);
  const start = viewStartOf(facts, view);
  if (start === null || start > today) return [];
  // A look claims nothing about the days around it, and never opens the record (§5.6 of
  // History's spec): a gap is only ever between entries.
  const claimFrom = view.kind === 'noticed' ? null : view.kind === 'all' ? facts.firsts.record : start;
  const breakBelow = new Map(breaks.map((b) => [b.belowDay, b.chapter]));

  const out: RecordSection[] = [];
  let gap: { kind: 'unlogged' | 'no-match'; fromDay: string; toDay: string } | null = null;
  const flush = (): void => {
    if (gap !== null) out.push(gap);
    gap = null;
  };
  for (let day = today; day >= start; day = shiftDay(day, -1)) {
    const f = dayFactsOn(facts.days, day);
    if (filters.some((filter) => filterShowsDay(f, filter)) || (view.kind === 'all' && itemDays.has(day))) {
      flush();
      out.push({ kind: 'day', day });
    } else if (day === today) {
      if (view.kind === 'all') out.push({ kind: 'today-open', day });
    } else if (claimFrom !== null && day >= claimFrom) {
      const kind: 'unlogged' | 'no-match' = f.total === 0 ? 'unlogged' : 'no-match';
      const open = gap as { kind: string; fromDay: string } | null;
      if (open !== null && open.kind === kind) open.fromDay = day;
      else {
        flush();
        gap = { kind, fromDay: day, toDay: day };
      }
    } else flush();
    const older = breakBelow.get(day);
    if (older !== undefined && day > start) {
      flush();
      out.push({ kind: 'chapter', chapter: older });
    }
  }
  flush();
  return out;
}

/**
 * A search, a filter or a date range, newest first. The days are the ones the read found; no
 * chapter breaks. A gap is said only where History says one: on the claim's days, before today,
 * and never under a search or *Noticed*. With no day to show it lays out nothing, and the quiet
 * state speaks; a date range alone still says which days hold nothing.
 */
function foundSectionsOf(facts: RecordCountFacts, view: RecordView, found: FoundEntries, itemDays: ReadonlySet<string>, today: string): RecordSection[] {
  const everything = actsAs(view) === 'all';
  const { range, claim } = found;
  const out: RecordSection[] = [];
  let gap: { kind: 'unlogged' | 'no-match'; fromDay: string; toDay: string } | null = null;
  for (let day = range.toDay; day >= range.fromDay; day = shiftDay(day, -1)) {
    const f = dayFactsOn(facts.days, day);
    if (found.days.has(day) || (everything && (f.looked || itemDays.has(day)))) {
      gap = null;
      out.push({ kind: 'day', day });
    } else if (day === today) {
      if (everything) out.push({ kind: 'today-open', day });
    } else if (claim !== null && inRange(day, claim)) {
      const kind: 'unlogged' | 'no-match' = f.total === 0 ? 'unlogged' : 'no-match';
      if (gap !== null && gap.kind === kind) gap.fromDay = day;
      else {
        gap = { kind, fromDay: day, toDay: day };
        out.push(gap);
      }
    } else gap = null;
  }
  return everything || out.some((s) => s.kind === 'day') ? out : [];
}

// ── Words ────────────────────────────────────────────────────────────────────────

/** 'Nov 17 to 24, no vomit logged', 'Aug 9 to 22, nothing logged'. */
export function gapTextOf(s: Extract<RecordSection, { fromDay: string }>, view: RecordView, today: string): string {
  const dates = spanDatesText({ fromDay: s.fromDay, toDay: s.toDay }, today);
  return `${dates}, ${hereWords(view, s.kind === 'unlogged' ? 'nothing logged' : noneOf(view))}`;
}

function noneOf(view: RecordView): string {
  if (actsAs(view) === 'weight') return 'not weighed';
  if (view.found !== undefined) return absenceText(view.found.filter, view.found.courseName) ?? 'nothing logged';
  const [first, ...rest] = viewFiltersOf(view).map((filter) => absenceText(filter) ?? 'nothing logged');
  // 'no cough or sneeze logged'
  return [first, ...rest.map((text) => text.replace(/^no /, ''))].map((t) => t.replace(/ logged$/, '')).join(' or ') + ' logged';
}

/** A day header's counts: History's, each of the view's kinds in turn, then the day's total and
 *  what it carries once. */
export function headerPartsOf(f: DayFacts, view: RecordView, opts: { isToday: boolean; hasItems: boolean }): DayHeaderPart[] {
  return countedPartsOf(f, view, opts).map((part) => ({ ...part, text: hereWords(view, part.text) }));
}

function countedPartsOf(f: DayFacts, view: RecordView, opts: { isToday: boolean; hasItems: boolean }): DayHeaderPart[] {
  const filters = viewFiltersOf(view);
  if (filters.length === 1) return dayHeaderOf(f, filters[0], { ...opts, search: view.found !== undefined && view.found.search !== null });
  const logged = filters.filter((filter) => (dayCountFor(f, filter) ?? 0) > 0);
  const parts = logged.map((filter) => dayHeaderOf(f, filter, opts));
  return [...parts.map((p) => p[0]), ...(parts[0]?.slice(1) ?? [])];
}

// ── The rows ─────────────────────────────────────────────────────────────────────

/** The rows a view shows of a day: the same `event_type` rule as its filters' SQL. Under
 *  Noticed the rows are the looks, which are read apart. A search or a filter shows exactly the
 *  entries it found. */
export function shownRowsOf(rows: readonly HistoryRow[], view: RecordView): readonly HistoryRow[] {
  if (actsAs(view) === 'all') return rows;
  const { found } = view;
  if (found !== undefined) return rows.filter((r) => found.ids.has(r.id));
  const types: readonly string[] = view.types;
  return rows.filter((r) => types.includes(r.event_type));
}

/** How much is read at a time: enough to fill a tall phone and a little more. */
export const CHUNK_ROWS = 40;
export const CHUNK_DAYS = 24;

/** What a day draws, for deciding how much to read: never a count anyone sees. */
function weightOf(facts: RecordCountFacts, view: RecordView, s: RecordSection): number {
  if (s.kind !== 'day') return 1;
  if (view.found !== undefined) return 1 + (view.found.days.get(s.day)?.length ?? 0);
  const f = dayFactsOn(facts.days, s.day);
  const filters: HistoryFilter[] = viewFiltersOf(view);
  return 1 + filters.reduce((n, filter) => n + (dayCountFor(f, filter) ?? 1), 0);
}

/** From `from`, how far a read should go in one direction (`step` 1 older, -1 newer): the index
 *  past its last section. */
export function chunkEndOf(facts: RecordCountFacts, view: RecordView, sections: readonly RecordSection[], from: number, step: 1 | -1): number {
  let rows = 0;
  let days = 0;
  let i = from;
  while (i >= 0 && i < sections.length && rows < CHUNK_ROWS && days < CHUNK_DAYS) {
    rows += weightOf(facts, view, sections[i]);
    if (sections[i].kind === 'day') days += 1;
    i += step;
  }
  return i;
}

/** The section to land on for a day: the one holding it, else the next older one that is not a
 *  break, else the oldest. -1 for an empty list. */
export function sectionIndexOn(sections: readonly RecordSection[], day: string): number {
  const i = sections.findIndex((s) => s.kind !== 'chapter' && sectionRangeOf(s).fromDay <= day);
  if (i !== -1) return i;
  for (let k = sections.length - 1; k >= 0; k--) if (sections[k].kind !== 'chapter') return k;
  return -1;
}

/** The stretch of the record on screen, by its days, so it survives a re-read that adds or
 *  removes a section. `toDay` null is the record's newest end, wherever that moves. */
export interface ListStretch {
  toDay: string | null;
  fromDay: string;
  /** It starts at the chapter's break over `toDay`, not at the line under it: the two stand on
   *  one day, and a break taken in on a re-read would push the entries down. */
  fromBreak: boolean;
}

/** A stretch's place in the sections: `[start, end)`. */
export function stretchIn(sections: readonly RecordSection[], stretch: ListStretch): { start: number; end: number } {
  const { toDay, fromDay, fromBreak } = stretch;
  let start = 0;
  if (toDay !== null) {
    const at = sections.findIndex((s) => sectionRangeOf(s).fromDay <= toDay);
    start = at === -1 ? sections.length : at;
    if (!fromBreak && sections[start]?.kind === 'chapter') start += 1;
  }
  let end = sections.length;
  while (end > start && sectionRangeOf(sections[end - 1]).toDay < fromDay) end -= 1;
  return { start, end };
}

/** The stretch from one section to the one before `end`. A stretch that starts at the first
 *  section is open at the top, so what is logged next joins it. */
export function stretchOf(sections: readonly RecordSection[], start: number, end: number): ListStretch {
  const last = sections[end - 1];
  return {
    toDay: start === 0 ? null : sectionRangeOf(sections[start]).toDay,
    fromDay: last === undefined ? '' : sectionRangeOf(last).fromDay,
    fromBreak: start > 0 && sections[start].kind === 'chapter',
  };
}

/** The days of a stretch whose rows a view draws. */
export function dayKeysOf(sections: readonly RecordSection[]): string[] {
  return sections.flatMap((s) => (s.kind === 'day' ? [s.day] : []));
}
