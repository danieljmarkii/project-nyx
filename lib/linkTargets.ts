// The logs a copied or shared link may go to: the *Add to which log?* sheet's list (Links
// PR-15, CUL-3224; spec docs/nyx-links-requirements.md §3.3, criterion 15; mock round 5 §05).
//
// One pet's logs of the types that carry the Videos and links section (`showsLinksSection`,
// the one gate, T-8), from the last 7 days, newest first. The sheet picks the first.
//
// THE WINDOW is seven LOCAL days: today and the six before it, by local day index, so a log
// from 11 PM six days ago is in and the owner's "this week" means what the phone's calendar
// says. The SQL bound is a coarse pre-filter one day wider than the window, because a bound
// compared as text can drop a row whose instant is spelled `+00:00` (C-40); the exact cut is
// made in code, on parsed instants.
//
// It reads `events`, `meals` and the food cache. It never reads `event_links` (the sheet
// checks the picked log's own items through `lib/liveClips.ts` at confirm).

import { getDb } from './db';
import { eventTintCategory } from './dayEvents';
import { mealRowLabel } from './food';
import { showsLinksSection } from './linkCards';
import { localDayIndexOf } from './utils';
import { VISIT_CLIP_INTAKE_WORDS, visitClipDay } from './visitClips';
import { EVENT_TYPES, type EventTypeKey } from '../constants/eventTypes';

/** Spec §3.3: the sheet lists the last 7 days; older logs are History's. */
export const LINK_TARGET_DAYS = 7;

/** A ceiling on the list, far above a real week, so a runaway import never draws thousands of rows. */
export const LINK_TARGET_ROWS_MAX = 60;

export interface LinkTargetRow {
  id: string;
  pet_id: string;
  event_type: string;
  occurred_at: string;
  intake_rating: string | null;
  food_type: string | null;
}

export interface LinkTarget {
  id: string;
  eventType: string;
  /** History's name for the log: *Cough*, *Meal*, *Treat*. The confirm button says *Add to {name}*. */
  name: string;
  /** Line 1: the name, and a meal's recorded intake word (never a preference word). */
  title: string;
  /** Line 2: *Today, 3:12 PM* or *Fri 11 Dec, 6:40 PM*. */
  when: string;
  /** On today's local day: the sheet's *Log it now* pre-pick asks it (CUL-3247). */
  today: boolean;
}

function clock(d: Date): string {
  const h24 = d.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(d.getMinutes()).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`;
}

function logName(row: Pick<LinkTargetRow, 'event_type' | 'food_type'>): string {
  if (eventTintCategory(row.event_type) === 'meal') return mealRowLabel(row.food_type);
  return EVENT_TYPES[row.event_type as EventTypeKey]?.label ?? 'Event';
}

/** The row's words. Pure. */
export function linkTargetOf(row: LinkTargetRow, now: Date = new Date()): LinkTarget {
  const name = logName(row);
  const meal = eventTintCategory(row.event_type) === 'meal';
  const intake = meal && row.intake_rating ? VISIT_CLIP_INTAKE_WORDS[row.intake_rating] ?? row.intake_rating : null;
  const d = new Date(row.occurred_at);
  const today = localDayIndexOf(now.toISOString());
  const day = localDayIndexOf(row.occurred_at);
  const isToday = day !== null && day === today;
  const dayWord = isToday ? 'Today' : visitClipDay(row.occurred_at, now);
  return {
    id: row.id,
    eventType: row.event_type,
    name,
    title: intake ? `${name} · ${intake}` : name,
    when: Number.isNaN(d.getTime()) ? dayWord : `${dayWord}, ${clock(d)}`,
    today: isToday,
  };
}

/**
 * The exact cut, on rows in hand: the section's types, inside the seven local days, newest
 * first. Pure, so the window's edges are tested over data (C-41).
 */
export function linkTargetsOf(rows: readonly LinkTargetRow[], now: Date = new Date()): LinkTarget[] {
  const today = localDayIndexOf(now.toISOString());
  if (today === null) return [];
  const first = today - (LINK_TARGET_DAYS - 1);
  return rows
    .filter((r) => showsLinksSection(r.event_type))
    .filter((r) => {
      const day = localDayIndexOf(r.occurred_at);
      return day !== null && day >= first && day <= today;
    })
    .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))
    .slice(0, LINK_TARGET_ROWS_MAX)
    .map((r) => linkTargetOf(r, now));
}

/** One pet's link targets, read off this phone. Throws on a failed read: the sheet says so. */
export async function readLinkTargets(petId: string, now: Date = new Date()): Promise<LinkTarget[]> {
  // One day of slack beyond the window: the text bound may only ever let extra rows in.
  const coarse = new Date(now.getTime() - (LINK_TARGET_DAYS + 1) * 86_400_000).toISOString().slice(0, 10);
  const rows = await getDb().getAllAsync<LinkTargetRow>(
    `SELECT e.id, e.pet_id, e.event_type, e.occurred_at, m.intake_rating, f.food_type
       FROM events e
       LEFT JOIN meals m ON m.event_id = e.id
       LEFT JOIN food_items_cache f ON f.id = m.food_item_id
      WHERE e.pet_id = ? AND e.deleted_at IS NULL AND e.occurred_at >= ?
      ORDER BY e.occurred_at DESC`,
    [petId, coarse],
  );
  return linkTargetsOf(rows, now);
}

/** A pet's latest link target in the window, for the pet step's second line; null when none. */
export async function readLatestLinkTarget(petId: string, now: Date = new Date()): Promise<LinkTarget | null> {
  const targets = await readLinkTargets(petId, now);
  return targets[0] ?? null;
}

/**
 * *Older logs*: History on the sheet's pet, as the owner left its filters. The pet rides as
 * `pet`, which History honours once per tap (`useWidgetPetLink`), so a second pet picked in
 * the sheet lands on that pet's logs, never the active pet's.
 */
export function olderLogsHistoryHref(petId: string, nowMs: number = Date.now()): {
  pathname: '/(tabs)/history';
  params: { pet: string; ts: string };
} {
  return { pathname: '/(tabs)/history', params: { pet: petId, ts: String(nowMs) } };
}
