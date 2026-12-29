// What sits beside one entry on its own screen (CUL-3332; docs/nyx-record-requirements.md §3):
// the entry before it and after it along a view, and what else was logged around it.
//
// THE WALK follows the view the entry was opened from, a `RecordView` key carried on the route.
// Opened from anywhere else, or when that view no longer holds the entry (its type was edited),
// it walks the entry's own type. The entries, their days and their order are History's own
// (`readWalk`), so "4 of 70" and the count line's 70 are one population. Two things follow:
//   • Under All a look is not a step. The count line does not count one (R-1), so opening a
//     look walks the looks.
//   • A walk along the looks has no number: nothing counts looks aloud (AC 6).
//
// AROUND IT states times and nothing else. It never says one entry led to another, and it never
// makes a meal sound eaten or a time sound exact:
//   • The words are the shared day row's (`buildDayNodes`), a refusal and an unconfirmed dose
//     included.
//   • "40 min before" is printed only between two times the record holds as seen happening. A
//     found or estimated time is printed as itself (B-010), and a row with no stored
//     confidence prints its clock time and claims nothing more (C-10).
//   • A found entry reaches from the start of its window to the end, and once a found or
//     estimated time is on the list the screen says the order may differ (`orderMayDiffer`).
//   • The list stops at midnight (spec §3). When the four hours, or a found window, reach past
//     one, the list says which side is not shown (`leftOut`), so a dinner refused at 11 PM is
//     not read as absent from a 7 AM find. With nothing else that day there is no list, and
//     nothing is said.

import { EVENT_TYPES, SYMPTOM_TYPES, type EventTypeKey } from '../constants/eventTypes';
import { buildDayNodes, type DayEventNode } from './dayNodes';
import { describeDayEvent, eventTintCategory, type EventTintCategory } from './dayEvents';
import { dayOfInstant, shiftDay, type HistoryTypeKey } from './historyDays';
import { readLookRows, readWalk, readWholeDays, type HistoryRow, type WalkEntry, type WalkFilter } from './historyQueries';
import { describeLook, isLookRow, lookSummary, type LookPetContext } from './lookDisplay';
import { DOSE_IN_DOUBT_TAG } from './medications';
import { clockMinuteGap } from './spineNode';
import { describeOccurredAt } from './utils';

// ── The walk ─────────────────────────────────────────────────────────────────────

/** The filters behind a view's key, or null for a key no view has. `recordNeighbours.test.ts`
 *  holds this equal to `viewFiltersOf` for every view a record can show. */
export function walkFiltersOf(viewKey: string | null): WalkFilter[] | null {
  switch (viewKey) {
    case null:
      return null;
    case 'all':
      return [{ kind: 'all' }];
    case 'noticed':
      return [{ kind: 'noticed' }];
    case 'weight':
      return [{ kind: 'type', type: 'weight_check' }];
    case 'eating':
      return [{ kind: 'type', type: 'meal' }];
    case 'medicine':
      return [{ kind: 'type', type: 'medication' }];
    case 'cough_sneeze':
      return [{ kind: 'type', type: 'cough' }, { kind: 'type', type: 'sneeze' }];
    default:
      return SYMPTOM_TYPES.has(viewKey as EventTypeKey) ? [{ kind: 'type', type: viewKey as HistoryTypeKey }] : null;
  }
}

function ownTypeFilters(eventType: string): WalkFilter[] {
  return isLookRow({ event_type: eventType }) ? [{ kind: 'noticed' }] : [{ kind: 'type', type: eventType as HistoryTypeKey }];
}

export interface EntryWalk {
  earlier: WalkEntry | null;
  later: WalkEntry | null;
  /** Where the entry sits, from the oldest; null along the looks, which are never counted. */
  position: { at: number; of: number } | null;
  /** The view the next step carries on, or null when this walk is the entry's own type. */
  view: string | null;
}

/** One entry's place in a walk, or null when the walk does not hold it. */
export function placeInWalk(entries: readonly WalkEntry[], entryId: string): Omit<EntryWalk, 'view'> | null {
  const i = entries.findIndex((e) => e.id === entryId);
  if (i === -1) return null;
  return { earlier: entries[i - 1] ?? null, later: entries[i + 1] ?? null, position: { at: i + 1, of: entries.length } };
}

/** The entry's neighbours. Null when no walk holds it (an entry dated after today). Rejects on
 *  a failed read. */
export async function readEntryWalk(
  entry: { id: string; petId: string; eventType: string },
  viewKey: string | null,
  today: string,
): Promise<EntryWalk | null> {
  const viewFilters = walkFiltersOf(viewKey);
  const walks: { filters: WalkFilter[]; view: string | null }[] = [];
  if (viewFilters !== null) walks.push({ filters: viewFilters, view: viewKey });
  walks.push({ filters: ownTypeFilters(entry.eventType), view: null });
  for (const { filters, view } of walks) {
    const place = placeInWalk(await readWalk(entry.petId, filters, today), entry.id);
    if (place === null) continue;
    const looks = filters.some((f) => f.kind === 'noticed');
    return { ...place, position: looks ? null : place.position, view };
  }
  return null;
}

// ── Around it ────────────────────────────────────────────────────────────────────

/** How far either side of the entry the list reaches. */
export const AROUND_HOURS = 4;
const AROUND_MINUTES = AROUND_HOURS * 60;
const MS_PER_MINUTE = 60_000;

export interface AroundRow {
  id: string;
  category: EventTintCategory;
  title: string;
  /** What was logged, in the day row's words: the food, how much was eaten, a dose's state. */
  detail: string | null;
  /** "40 min before", or the row's own time when either end is not exact. */
  when: string;
}

export interface AroundIt {
  before: AroundRow[];
  self: { category: EventTintCategory; title: string; when: string | null };
  after: AroundRow[];
  /** A found or estimated time is on the list, so what came first is not certain. */
  orderMayDiffer: boolean;
  /** The sides where the reach goes past midnight, where the list stops. */
  leftOut: { eveningBefore: boolean; afterMidnight: boolean };
}

function timeOf(row: HistoryRow) {
  return describeOccurredAt({
    confidence: row.occurred_at_confidence as Parameters<typeof describeOccurredAt>[0]['confidence'],
    occurredAt: row.occurred_at,
    earliest: row.occurred_at_earliest,
    latest: row.occurred_at_latest,
  });
}

/** Seen happening, the only time a gap in minutes may be measured from. */
const seen = (row: HistoryRow): boolean => row.occurred_at_confidence === 'witnessed';

/** The instants an entry could have happened at: its point, widened by a found window. */
function reachOf(row: HistoryRow): { from: number; to: number } {
  const at = Date.parse(row.occurred_at);
  if (row.occurred_at_confidence !== 'window') return { from: at, to: at };
  const edges = [at, Date.parse(row.occurred_at_earliest ?? ''), Date.parse(row.occurred_at_latest ?? '')].filter(Number.isFinite);
  return { from: Math.min(...edges), to: Math.max(...edges) };
}

/** Against the day the list was read for: a look's own, which can differ from its instant's. */
function leftOutOf(self: HistoryRow): AroundIt['leftOut'] {
  const day = self.look_local_day ?? dayOfInstant(self.occurred_at);
  const reach = reachOf(self);
  const from = dayOfInstant(new Date(reach.from - AROUND_MINUTES * MS_PER_MINUTE).toISOString());
  const to = dayOfInstant(new Date(reach.to + AROUND_MINUTES * MS_PER_MINUTE).toISOString());
  if (day === null || from === null || to === null) return { eveningBefore: false, afterMidnight: false };
  return { eveningBefore: from < day, afterMidnight: to > day };
}

/** The minutes between two entries as their clocks print them; 0 when their windows meet. */
function minutesApart(a: HistoryRow, b: HistoryRow): number {
  const [x, y] = [reachOf(a), reachOf(b)];
  return Math.max(0, clockMinuteGap(x.to, y.from), clockMinuteGap(y.to, x.from));
}

function gapWords(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h > 0 ? `${h} h` : null, m > 0 ? `${m} min` : null].filter(Boolean).join(' ');
}

function wordsOf(row: HistoryRow, node: DayEventNode | undefined, pet: LookPetContext): { title: string; detail: string | null } {
  if (isLookRow(row)) return { title: describeDayEvent(row).title, detail: lookSummary(describeLook(row, pet)) };
  if (!node) return { title: describeDayEvent(row).title, detail: null };
  const parts = [
    node.detail,
    node.formatTag?.toLowerCase() ?? null,
    node.dose?.vehicleIntake?.phrase ?? null,
    // How much was eaten, or whether the dose went in. A value this build has no words for is
    // shown as recorded, never dropped.
    describeDayEvent(row).detail ?? node.intake ?? (node.category === 'medication' ? row.adherence : null),
    node.dose?.inDoubt ? DOSE_IN_DOUBT_TAG.toLowerCase() : null,
  ];
  return { title: node.title, detail: parts.filter(Boolean).join(' · ') || null };
}

function selfTitleOf(row: HistoryRow, title: string): string {
  const category = eventTintCategory(row.event_type);
  if (category === 'look') return 'What you noticed';
  if (category === 'medication') return 'This dose';
  if (category === 'meal') return `This ${title.toLowerCase()}`;
  const label = EVENT_TYPES[row.event_type as EventTypeKey]?.label;
  return !label || row.event_type === 'other' ? 'This entry' : `This ${label.toLowerCase()}`;
}

/**
 * What the day holds within four hours of one entry, morning to night. `rows` is the whole
 * local day, looks included. Null when nothing else is that close, or the entry is not here.
 */
export function aroundItOf(rows: readonly HistoryRow[], entryId: string, pet: LookPetContext = {}): AroundIt | null {
  const day = rows
    .filter((r) => Number.isFinite(Date.parse(r.occurred_at)))
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at) || (a.id < b.id ? -1 : 1));
  const at = day.findIndex((r) => r.id === entryId);
  if (at === -1) return null;
  const self = day[at];
  const near = day.filter((r) => r.id !== entryId && minutesApart(r, self) <= AROUND_MINUTES);
  if (near.length === 0) return null;

  // Built over the whole day, so a dose names the meal it rode in; a run of meals is opened.
  const nodes = new Map(
    buildDayNodes(day, {
      reads: { photographed: new Set(), analysis: new Map(), working: new Set() },
      timings: { feedings: [], freeFedSpans: [] },
    })
      .flatMap((n) => (n.kind === 'compact' ? n.rows : [n]))
      .map((n) => [n.id, n] as const),
  );
  const selfTime = timeOf(self);
  const rowOf = (row: HistoryRow, side: 'before' | 'after'): AroundRow => {
    const time = timeOf(row);
    const minutes = minutesApart(row, self);
    return {
      id: row.id,
      category: eventTintCategory(row.event_type),
      ...wordsOf(row, nodes.get(row.id), pet),
      when: !(seen(row) && seen(self)) ? time.primary : minutes === 0 ? 'same time' : `${gapWords(minutes)} ${side}`,
    };
  };
  const earlier = new Set(day.slice(0, at).map((r) => r.id));
  return {
    before: near.filter((r) => earlier.has(r.id)).map((r) => rowOf(r, 'before')),
    self: {
      category: eventTintCategory(self.event_type),
      title: selfTitleOf(self, wordsOf(self, nodes.get(self.id), pet).title),
      when: seen(self) ? null : selfTime.primary,
    },
    after: near.filter((r) => !earlier.has(r.id)).map((r) => rowOf(r, 'after')),
    orderMayDiffer: [self, ...near].some((r) => r.occurred_at_confidence === 'window' || timeOf(r).tag !== null),
    leftOut: leftOutOf(self),
  };
}

/** The entry's surroundings, from the phone's own record. Rejects on a failed read. */
export async function readAroundIt(
  entry: { id: string; petId: string; eventType: string; occurredAt: string },
  pet: LookPetContext = {},
): Promise<AroundIt | null> {
  let day = dayOfInstant(entry.occurredAt);
  if (day === null) return null;
  if (isLookRow({ event_type: entry.eventType })) {
    // A look sits on its own day, which can be a day either side of its instant's.
    const near = await readLookRows(entry.petId, { fromDay: shiftDay(day, -1), toDay: shiftDay(day, 1) });
    day = [...near].find(([, rows]) => rows.some((r) => r.id === entry.id))?.[0] ?? day;
  }
  const [whole, looks] = await Promise.all([
    readWholeDays(entry.petId, [day]),
    readLookRows(entry.petId, { fromDay: day, toDay: day }),
  ]);
  return aroundItOf([...(whole.get(day) ?? []), ...(looks.get(day) ?? [])], entry.id, pet);
}
