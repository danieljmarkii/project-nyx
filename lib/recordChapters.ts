// Record's chapters and its Go to a date list (CUL-3325; docs/nyx-record-requirements.md §2.3,
// §8, T-6, T-10). Pure.
//
// THE BREAKS. A chapter starts on each exam's day, on a trial's first day and on the day after
// its last. An exam counts from the day after it (`lib/visitWindow.ts`: a visit saved today
// anchors nothing until tomorrow), so the last chapter and the count line's "since the last
// visit" always start on the same day. Food changes are not breaks: they are not recorded as
// events (T-7).
//
// THE MERGE. Two breaks within 14 days become the later one. It runs from the newest back, so
// the breaks that stay are the ones closest to now, and a run of weekly visits thins out
// instead of collapsing into its last.
//
// A TRIAL NOBODY CLOSED ends when the app stops believing it runs (`trialEffectiveEndDayIndex`,
// B-422), the one rule every surface uses. Without it a relapse a year later would sit in a
// chapter named for the trial.
//
// THE NAMES say only what the dates say. Where the merge folds a trial's edge into a
// neighbour, the name covers both, so days off the trial diet are never filed under the trial
// alone.

import { trialEffectiveEndDayIndex } from './dietTrial';
import { shiftDay, type DayRange } from './historyDays';
import { historyDateFormatFor } from './historyDateFormat';
import { daysInRange, daysText, recordSpanOf, spanCountText, spanDatesText, type RecordCountFacts } from './recordCounts';
import { recordMonth } from './recordDates';
import type { RecordView } from './recordViews';
import { dayKeyFromIndex, localDayIndexOf } from './utils';
import type { HistoryVisitRow } from './vetVisits';
import { latestVisitBefore } from './visitWindow';

export const MERGE_WITHIN_DAYS = 14;
export const MAX_CHAPTERS = 6;

/** A trial as the chapters take it: its dates, and its name as every surface says it
 *  (`proteinTrialLabel`: 'Rabbit trial', else 'Diet trial'). */
export interface ChapterTrial {
  startedAt: string;
  endedAt: string | null;
  targetDurationDays: number | null;
  label: string;
}

export interface RecordChapter {
  range: DayRange;
  name: string;
  /** Said wherever the name is, when AI wrote it: who named it, and that a food, a medicine or a
   *  trial in it isn't shown to be a cause (CUL-3339). Absent on the page's own names. */
  aside?: string;
}

export interface ChapterInput {
  /** Exam days ('YYYY-MM-DD') in any order: `examDaysOf`. */
  examDays: readonly string[];
  trials: readonly ChapterTrial[];
}

/** The visits that are exams. A call, a text, or a channel this phone never learned is not
 *  one, the rule `lib/visitWindow.ts` reads by. */
export function examDaysOf(visits: readonly HistoryVisitRow[]): string[] {
  return visits.filter((v) => v.channel === 'in_clinic').map((v) => v.visitedAt);
}

// ── Trials in days ───────────────────────────────────────────────────────────────

interface TrialDays {
  first: string;
  /** Its last day, or null when nothing bounds it. */
  last: string | null;
  /** The owner recorded that last day; false when it is only where belief stops. */
  closed: boolean;
  /** 'the rabbit trial'. */
  name: string;
}

/** Each trial's days, oldest first. One whose start cannot be read, or whose end is before its
 *  start, has no honest place and is left out. */
function trialDaysOf(trials: readonly ChapterTrial[]): TrialDays[] {
  const out: TrialDays[] = [];
  for (const t of trials) {
    const first = localDayIndexOf(t.startedAt);
    if (first === null) continue;
    const last = t.endedAt ? localDayIndexOf(t.endedAt) : trialEffectiveEndDayIndex(t);
    if (last !== null && last < first) continue;
    out.push({
      first: dayKeyFromIndex(first),
      last: last === null ? null : dayKeyFromIndex(last),
      closed: Boolean(t.endedAt),
      name: `the ${t.label.charAt(0).toLowerCase()}${t.label.slice(1)}`,
    });
  }
  return out.sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0));
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The exam days Record places: real days, strictly before today, once each, oldest first. */
function pastExams(examDays: readonly string[], today: string): string[] {
  const out: string[] = [];
  // Minted through the one bound, day by day, so what counts as a past exam is never restated.
  for (let day = latestVisitBefore(examDays, today); day !== null; day = latestVisitBefore(examDays, day)) out.push(day);
  return out.reverse();
}

// ── Chapters ─────────────────────────────────────────────────────────────────────

/** The record's chapters, oldest first. They partition the record's days. */
export function recordChaptersOf(facts: RecordCountFacts, input: ChapterInput, today: string): RecordChapter[] {
  const span = recordSpanOf(facts, today);
  if (span === null) return [];
  const exams = pastExams(input.examDays, today);
  const trials = trialDaysOf(input.trials);

  // Only breaks inside the record: one after today must never absorb a real one, and one on
  // or before the first day would open an empty chapter.
  const candidates = [
    ...exams,
    ...trials.map((t) => t.first),
    ...trials.flatMap((t) => (t.last === null ? [] : [shiftDay(t.last, 1)])),
  ].filter((day) => day > span.fromDay && day <= today);
  const breaks: string[] = [];
  for (const day of candidates.sort().reverse()) {
    const later = breaks[0];
    if (later === undefined || shiftDay(day, MERGE_WITHIN_DAYS) < later) breaks.unshift(day);
  }

  const starts = [span.fromDay, ...breaks];
  const chapters = starts.map((fromDay, i): RecordChapter => {
    const range = { fromDay, toDay: i + 1 < starts.length ? shiftDay(starts[i + 1], -1) : today };
    return { range, name: chapterName(range, i === 0, i === starts.length - 1, exams, trials) };
  });
  if (chapters.length <= MAX_CHAPTERS) return chapters;
  const kept = chapters.slice(-(MAX_CHAPTERS - 1));
  return [{ range: { fromDay: span.fromDay, toDay: shiftDay(kept[0].range.fromDay, -1) }, name: 'Earlier' }, ...kept];
}

function chapterName(range: DayRange, isFirst: boolean, isLast: boolean, exams: readonly string[], trials: readonly TrialDays[]): string {
  const { fromDay, toDay } = range;
  const next = shiftDay(toDay, 1);
  const isExam = exams.includes(fromDay);
  const sinceLastVisit = isLast && fromDay === exams[exams.length - 1];

  // The newest trial holding the first day: a new trial started before the last one was
  // closed is the one the pet is on.
  const inside = [...trials].reverse().find((t) => t.first <= fromDay && (t.last === null || t.last >= fromDay));
  if (inside) {
    const name = capital(inside.name);
    if (inside.last !== null && inside.last < toDay) return `${name} and after`;
    if (inside.first === fromDay || !isExam) return name;
    return sinceLastVisit ? `${name}, since the last visit` : `${name}, after a visit`;
  }
  if (sinceLastVisit) return 'Since the last visit';

  const startsInside = trials.find((t) => t.first > fromDay && t.first <= toDay);
  if (startsInside) {
    // Its first day was merged into the next break.
    return startsInside.last !== null && startsInside.last <= toDay
      ? `Before and during ${startsInside.name}`
      : `Before ${startsInside.name} and its first days`;
  }
  const afterTrial = trials.some((t) => t.last !== null && shiftDay(t.last, 1) === fromDay);
  const beforeTrial = !isLast && trials.some((t) => t.first === next);
  if (afterTrial && beforeTrial) return 'Between trials';
  if (afterTrial) return 'After the trial';
  if (beforeTrial) return 'Before the trial';
  if (isExam) return exams.includes(next) ? 'Between visits' : 'After a visit';

  const days = daysInRange(range);
  if (isFirst && isLast) return days === 1 ? 'Today' : days < 14 ? 'The first days' : 'The whole record';
  return days < 14 ? 'The first days' : days < 60 ? 'The first weeks' : 'The first months';
}

/** The chapter a day falls in, or null for a day outside the record. */
export function chapterOn(chapters: readonly RecordChapter[], day: string): RecordChapter | null {
  return chapters.find((c) => day >= c.range.fromDay && day <= c.range.toDay) ?? null;
}

export interface ChapterBreak {
  /** The break sits under this day, the first of the newer chapter. */
  belowDay: string;
  /** The older chapter it opens, reading down. */
  chapter: RecordChapter;
}

/** The breaks the list draws, newest first. None in the Weight view (T-10). */
export function chapterBreaksOf(chapters: readonly RecordChapter[], view: RecordView): ChapterBreak[] {
  if (view.kind === 'weight') return [];
  return chapters.slice(1).map((newer, i) => ({ belowDay: newer.range.fromDay, chapter: chapters[i] })).reverse();
}

/** A chapter's counts: *16 vomits, 3 itches in 38 days, 2 days with nothing logged*. A chapter
 *  with fewer entries may only be one with fewer days logged. Null under Noticed. */
export function chapterCountsText(facts: RecordCountFacts, chapter: RecordChapter, view: RecordView, views: readonly RecordView[], today: string): string | null {
  return spanCountText(facts, chapter.range, view, views, today, ` in ${daysText(daysInRange(chapter.range))}`);
}

// ── Go to a date (§2.3) ──────────────────────────────────────────────────────────

export interface JumpRow {
  kind: 'today' | 'visit' | 'trial' | 'month';
  label: string;
  /** The date or dates under the label. */
  detail: string | null;
  /** Where the tap lands. */
  day: string;
  /** This view's own count over the row's span, with its length where the row does not show
   *  one; null under Noticed and on Today. */
  count: string | null;
}

/**
 * The sheet's rows: today, the last two exams, the newest trial, then every month, newest
 * first. Months partition the record, so their counts add up to the count line's. A visit or
 * a trial wholly before the first entry is not offered: the chart has nowhere to land.
 */
export function jumpListOf(
  facts: RecordCountFacts,
  input: ChapterInput,
  view: RecordView,
  views: readonly RecordView[],
  today: string,
): JumpRow[] {
  const span = recordSpanOf(facts, today);
  if (span === null) return [];
  const dates = historyDateFormatFor(today);
  const countOver = (range: DayRange, length = ''): string | null => spanCountText(facts, range, view, views, today, length);
  const rows: JumpRow[] = [{ kind: 'today', label: 'Today', detail: null, day: today, count: null }];

  const exams = pastExams(input.examDays, today).filter((day) => day >= span.fromDay).reverse().slice(0, 2);
  exams.forEach((day, i) => {
    // Two visits are rarely the same distance apart, so a bare count would compare two
    // different lengths of time (T-9).
    const range = { fromDay: day, toDay: i === 0 ? today : shiftDay(exams[0], -1) };
    const length = ` in the ${daysText(daysInRange(range))} ${i === 0 ? 'since' : 'until the next'}`;
    rows.push({
      kind: 'visit',
      label: i === 0 ? 'The last visit' : 'The visit before',
      detail: dates.day(day),
      day,
      count: countOver(range, length),
    });
  });

  const trial = trialDaysOf(input.trials).filter((t) => t.first <= today && (t.last === null || t.last >= span.fromDay)).pop();
  if (trial) {
    const day = trial.first < span.fromDay ? span.fromDay : trial.first;
    // A trial nobody closed is counted through today: stopping where the app stops believing
    // in it would say "no vomits logged" over days the row never named.
    const lapsed = trial.last !== null && trial.last < today && !trial.closed;
    const ended = trial.closed && trial.last !== null && trial.last < today ? trial.last : null;
    const range = { fromDay: day, toDay: ended ?? today };
    const detail = lapsed
      ? `from ${dates.day(trial.first)}, no end recorded`
      : ended === null
        ? `since ${dates.day(trial.first)}`
        : spanDatesText({ fromDay: trial.first, toDay: ended }, today);
    const length = ` in ${daysText(daysInRange(range))}${trial.first < span.fromDay ? ' on record' : ''}`;
    rows.push({
      kind: 'trial',
      label: capital(trial.name),
      detail,
      day,
      count: countOver(range, length),
    });
  }

  for (let toDay = today; toDay >= span.fromDay; ) {
    const month = toDay.slice(0, 7);
    const first = `${month}-01`;
    const range = { fromDay: first < span.fromDay ? span.fromDay : first, toDay };
    rows.push({ kind: 'month', label: recordMonth(month, today) ?? month, detail: monthDetail(range, today), day: toDay, count: countOver(range) });
    toDay = shiftDay(first, -1);
  }
  return rows;
}

/** The days a month's count covers, when they are not the whole month: the record starts inside
 *  it, or it is not over. A bare "April · 1 vomit" over a full March reads as a fall. */
function monthDetail(range: DayRange, today: string): string | null {
  const dates = historyDateFormatFor(today);
  const startsLate = !range.fromDay.endsWith('-01');
  const notOver = range.toDay.slice(0, 7) === shiftDay(range.toDay, 1).slice(0, 7);
  if (startsLate && notOver) return spanDatesText(range, today);
  if (startsLate) return `from ${dates.day(range.fromDay)}`;
  return notOver ? `to ${dates.day(range.toDay)}` : null;
}
