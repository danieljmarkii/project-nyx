// Record's views: which icons a pet gets and in what order (CUL-3325; docs/nyx-record-requirements.md
// §2.1, R-8, T-5). Pure, over the facts History already reads (`readRecordFacts`), so an icon,
// the chart, the count line and the list are all answers about one population (R-1).
//
// A view never defines a count of its own: it is a set of History filters
// (`viewFiltersOf`), and `lib/recordCounts.ts` sums History's `dayCountFor` over them.
//
// THE ORDER. All, then each earned symptom in the order it was first logged, then Noticed,
// Weight, Eating, Medicine. "First logged" is the earliest `occurred_at`, so new entries never
// move an icon. Two things can, and both change what came first: an entry dated before every
// other, and removing the entry that was first.
//
// THE LIST OF SYMPTOMS is `SYMPTOM_TYPES`, never a list here (C-11): a new symptom leaf gets
// its own view the day it joins that set.

import { SYMPTOM_TYPES } from '../constants/eventTypes';
import { dayOfInstant, filterNoun, inRange, shiftDay, type DayRange, type HistoryFilter, type HistoryTypeKey } from './historyDays';
import type { RecordFacts } from './historyQueries';
import type { HistoryWindowKey, ResolvedWindow, WindowFacts } from './historyWindows';
import { symptomOccurrenceLabel } from './metricDetail';

export type RecordViewKind = 'all' | 'symptom' | 'noticed' | 'weight' | 'eating' | 'medicine' | 'found';

/** What the owner asked for: the store's filter, date range and words. */
export interface FindAsk {
  filter: HistoryFilter;
  window: HistoryWindowKey;
  search: string | null;
}

/**
 * What a search, a filter or a date range left (CUL-3331): the entries themselves, read once
 * (`lib/recordFound.ts`), so the chart's bars and the list's rows are one answer.
 */
export interface FoundEntries {
  /** The ask this answers, the very object: a re-read of it is the same view. */
  ask: FindAsk;
  /** The date range that applies, and the facts it was resolved against (the count line's). */
  resolved: ResolvedWindow;
  windowFacts: WindowFacts;
  filter: HistoryFilter;
  /** The words searched for, or null. */
  search: string | null;
  /** The date range's days: nothing outside them is shown, and the marker stays inside. */
  range: DayRange;
  /** The matching entries by local day. Under a date range alone, every entry but the looks. */
  days: ReadonlyMap<string, readonly string[]>;
  ids: ReadonlySet<string>;
  /** The days an absence may be claimed on (History's rule, §3.5 there), or null for none. */
  claim: DayRange | null;
  /** A course's own name. */
  courseName: string | null;
  /** A newer ask is being read: nothing of this one is drawn or said, and it holds no entry. */
  pending?: true;
}

export interface RecordView {
  /** Stable across counts: a symptom's own type, `cough_sneeze`, or the kind. */
  key: string;
  kind: RecordViewKind;
  /** The event types it shows. Empty for All (every type) and Noticed (looks). */
  types: readonly HistoryTypeKey[];
  /** The icon's word. */
  label: string;
  /** False only for Weight before the first weigh-in: the dashed ring (R-8). */
  hasEntry: boolean;
  /** A live warning counts entries this phone does not hold, so nothing here may say one was not
   *  logged (`lib/recordBehind.ts`). */
  behind?: true;
  /** Set on a `found` view and on no other. */
  found?: FoundEntries;
}

/** A symptom earns its icon at this many entries over the whole record (T-5)... */
export const EARN_AFTER_ENTRIES = 3;
/** ...or with one entry in this many local days, today included. */
export const EARN_WITHIN_DAYS = 14;

/** The two symptoms that share one view (§2.1). */
const TOGETHER: readonly HistoryTypeKey[] = ['cough', 'sneeze'];
const TOGETHER_KEY = 'cough_sneeze';

const ALL_VIEW: RecordView = { key: 'all', kind: 'all', types: [], label: 'All', hasEntry: true };

/** Every symptom view that could exist, each with the types it holds. */
function symptomGroups(): { key: string; types: HistoryTypeKey[] }[] {
  const out: { key: string; types: HistoryTypeKey[] }[] = [];
  for (const type of SYMPTOM_TYPES) {
    if (type === 'check_in') continue; // a look is not a symptom; this narrows the type
    const key = TOGETHER.includes(type) ? TOGETHER_KEY : type;
    const group = out.find((g) => g.key === key);
    if (group) group.types.push(type);
    else out.push({ key, types: [type] });
  }
  return out;
}

/** 'Vomiting'; the shared view names both kinds only once both were logged, so a cat that
 *  only sneezes never wears an icon that says it coughs. */
function symptomViewLabel(types: readonly HistoryTypeKey[]): string {
  if (types.length === 1) return symptomOccurrenceLabel(types[0]);
  const words = types.map((type) => filterNoun({ kind: 'type', type }, 2)).join(' and ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The icon row, in order. `facts` must be read over the whole record (All time); `today` is
 * the owner's local day. An entry dated after today is in no window (`lib/historyWindows.ts`)
 * and earns nothing.
 */
export function recordViewsOf(facts: Pick<RecordFacts, 'population' | 'range' | 'firsts'>, today: string): RecordView[] {
  const recentFrom = shiftDay(today, -(EARN_WITHIN_DAYS - 1));
  const byType = new Map<string, { count: number; firstMs: number; recent: boolean }>();
  for (const row of facts.population) {
    const day = dayOfInstant(row.occurredAt);
    // The population carries slack rows either side of the range: not the record's.
    if (day === null || !inRange(day, facts.range) || day > today) continue;
    const ms = Date.parse(row.occurredAt);
    const t = byType.get(row.eventType);
    if (!t) byType.set(row.eventType, { count: 1, firstMs: ms, recent: day >= recentFrom });
    else {
      t.count += 1;
      if (ms < t.firstMs) t.firstMs = ms;
      if (day >= recentFrom) t.recent = true;
    }
  }

  const symptoms: { view: RecordView; firstMs: number }[] = [];
  for (const { key, types } of symptomGroups()) {
    const logged = types.filter((type) => byType.has(type));
    if (logged.length === 0) continue;
    const stats = logged.map((type) => byType.get(type)!);
    const count = stats.reduce((n, s) => n + s.count, 0);
    if (count < EARN_AFTER_ENTRIES && !stats.some((s) => s.recent)) continue;
    symptoms.push({
      view: { key, kind: 'symptom', types: logged, label: symptomViewLabel(logged), hasEntry: true },
      firstMs: Math.min(...stats.map((s) => s.firstMs)),
    });
  }
  // A stable sort: two symptoms first logged at one instant keep the enum's order.
  symptoms.sort((a, b) => a.firstMs - b.firstMs);

  const out: RecordView[] = [ALL_VIEW, ...symptoms.map((s) => s.view)];
  // The first look's own day, so the icon does not depend on how far back the days were read: a
  // look never starts the record, and one can come before all of it (CUL-3428).
  const { look } = facts.firsts;
  if (look !== null && look <= today) {
    out.push({ key: 'noticed', kind: 'noticed', types: [], label: 'Noticed', hasEntry: true });
  }
  out.push({ key: 'weight', kind: 'weight', types: ['weight_check'], label: 'Weight', hasEntry: byType.has('weight_check') });
  if (byType.has('meal')) out.push({ key: 'eating', kind: 'eating', types: ['meal'], label: 'Eating', hasEntry: true });
  if (byType.has('medication')) {
    out.push({ key: 'medicine', kind: 'medicine', types: ['medication'], label: 'Medicine', hasEntry: true });
  }
  return out;
}

/**
 * An absence as this page may say it. While it is behind a warning, "no cough logged" would deny
 * the warning over it, so what is missing is missing from this phone (CUL-3609). Every line of
 * Record's that can say an absence goes through here; History's own words are left as they are.
 */
export function hereWords(view: Pick<RecordView, 'behind' | 'found'>, text: string): string {
  if (view.behind === undefined) return text;
  // A medicine's name can hold a comma or a full stop, which end an absence below.
  const course = view.found?.courseName;
  const said = course ? text.split(`o ${course} dose logged`).join(`o ${course} dose on this phone`) : text;
  return said
    .replace(/\b(no(?:thing(?: else)?|ne(?! of\b))?\b(?:[^,.·]|\.(?=\d))*?) logged\b/gi, '$1 on this phone')
    .replace(/\bnot weighed\b/g, 'no weigh-in on this phone');
}

/** The day the newest match is on: where what was found opens. The date range's last day when
 *  nothing matched. */
export function newestFoundDay(found: FoundEntries): string {
  return [...found.days.keys()].sort().pop() ?? found.range.toDay;
}

/** What was found, emptied while the next ask is read: old bars and "nothing found" under new
 *  words would be an answer nobody read (C-12). */
export function pendingView(view: RecordView): RecordView {
  return view.found === undefined ? view : { ...view, found: { ...view.found, days: new Map(), ids: new Set(), pending: true } };
}

/**
 * Which view's rules a view follows. A filter or a date range with no search reads as the view it
 * most resembles, so a date range alone keeps the visits, the looks and today's open line, and
 * meals keep their refusals beside their count. A search is only ever what it found.
 */
export function actsAs(view: RecordView): RecordViewKind {
  if (view.found === undefined) return view.kind;
  const { filter, search } = view.found;
  if (filter.kind === 'noticed') return 'noticed';
  if (search !== null) return 'found';
  if (filter.kind === 'all') return 'all';
  if (filter.kind === 'course') return 'medicine';
  if (filter.kind !== 'type') return 'found';
  if (filter.type === 'meal') return 'eating';
  if (filter.type === 'medication') return 'medicine';
  return filter.type === 'weight_check' ? 'weight' : 'symptom';
}

/** The History filters a view shows: the list pages them and every count sums them. */
export function viewFiltersOf(view: RecordView): HistoryFilter[] {
  if (view.found !== undefined) return [view.found.filter];
  if (view.kind === 'all') return [{ kind: 'all' }];
  if (view.kind === 'noticed') return [{ kind: 'noticed' }];
  return view.types.map((type) => ({ kind: 'type', type }));
}

/**
 * What All counts a span in: every symptom, the earned ones first in the row's order, then any
 * logged too rarely to have an icon. Under All a span names each one it holds, so "no vomits
 * logged" never stands over a week of loose stools.
 */
export function symptomViewsIn(views: readonly RecordView[]): RecordView[] {
  const earned = views.filter((v) => v.kind === 'symptom');
  const rest = symptomGroups()
    .flatMap((g) => g.types)
    .filter((type) => !earned.some((v) => v.types.includes(type)))
    .map((type): RecordView => ({ key: type, kind: 'symptom', types: [type], label: symptomViewLabel([type]), hasEntry: true }));
  return [...earned, ...rest];
}
