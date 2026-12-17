// The visit page's *To show the vet* block and the add toast's visit form: ONE membership
// rule (Links PR-09, CUL-3190; spec docs/nyx-links-requirements.md §2.3 (A), criteria 11
// and 12; D-L6, D-L3, P1, G9).
//
// ── ONE FUNCTION DECIDES BOTH ──────────────────────────────────────────────────────
// `admitsVisitClip` is the whole of "is this item on the visit page". The block lists what
// it admits, and the toast may only say *It'll be on Thursday's visit* about an item it
// admits. Two copies of the rule could disagree, and a toast that promised a clip the block
// then left out is the failure this file exists to make impossible.
//
// ── THE WINDOW ─────────────────────────────────────────────────────────────────────
// The pet's last IN-CLINIC visit day (`readLatestVisitBefore`: the one visit bound, exams
// only, strictly before today, the visit's own day included); with none, the last 90 days.
// A log is in when it OCCURRED on or after the window's first day, or the item was ADDED on
// or after it: a clip added this week to a log from before the last visit is new to the vet.
// Both are compared as local day indices, never as text (C-40).
//
// A FAILED READ SHOWS NOTHING. It never falls back to 90 days: a window the phone could not
// read is not "no earlier visit", and a 90-day list under a visit from last week would put
// clips the vet already saw at the top of the room's list.
//
// ── G9: THE TOAST NEVER NAMES A VISIT OVER A WARNING ──────────────────────────────
// On a meal recorded Refused or Picked at, or a record whose read says worth a call, the
// toast takes the History form: a sentence about Thursday under a call-tier read reads as
// "it can wait for Thursday". Team call (Dr. Chen, 2026-12-16, on CUL-3190): a read that is
// expected and has not finished on this phone takes the History form too, since a read
// that lands after the toast may be a call and the toast cannot take Thursday back.
//
// ── WHAT IT NEVER DOES ─────────────────────────────────────────────────────────────
// It reads no flag (the block's host gates it), counts nothing a surface speaks except the
// block's *All N* (spec §6's sanctioned count), and prints nothing into the vet report (R-1).
// Every read of `event_links` goes through `lib/liveClips.ts`'s join and predicate, scoped
// by the LOG's pet (BKL-3).

import { EVENT_TYPES, hasPerIncidentRead, type EventTypeKey } from '../constants/eventTypes';
import { eventTintCategory } from './dayEvents';
import { clipElsewhereLine } from './clipPlace';
import { getDb } from './db';
import { mealRowLabel } from './food';
import { owesFloorCheck } from './incidentFloorQueue';
import { LIVE_EVENT_LINK_FROM_SQL, LIVE_EVENT_LINK_SQL } from './liveClips';
import { readCopies } from './readCopy';
import { readStateOf, type ReadState } from './readState';
import { dayKeyFromIndex, localDayIndexOf, toLocalDayKey } from './utils';
import { appointmentTimeKnown, readVetVisitsHome } from './vetVisits';
import { readLatestVisitBefore } from './visitWindow';

/** With no in-clinic visit before today, the block reaches back this many days (§2.3). */
export const VISIT_CLIPS_FALLBACK_DAYS = 90;

/** P1 B: six rows, then *All N*. */
export const VISIT_CLIPS_SHOWN = 6;

/** The toast names a visit only when one is booked within this many days (§2.3). */
export const VISIT_TOAST_HORIZON_DAYS = 14;

/** Within this many days the toast names the weekday; past it, the date (§2.3). */
export const VISIT_TOAST_WEEKDAY_DAYS = 6;

export type VisitClipWindow =
  | { kind: 'since_visit'; firstDay: string }
  | { kind: 'fallback'; firstDay: string };

/** The window's first day, from the last in-clinic visit day or the 90-day fallback. */
export function visitClipWindowOf(lastVisitDay: string | null, today: string): VisitClipWindow {
  if (lastVisitDay !== null) return { kind: 'since_visit', firstDay: lastVisitDay };
  const todayIndex = localDayIndexOf(today);
  if (todayIndex === null) throw new RangeError(`visitClips: today is not a day key: "${today}"`);
  return { kind: 'fallback', firstDay: dayKeyFromIndex(todayIndex - VISIT_CLIPS_FALLBACK_DAYS) };
}

/**
 * THE membership rule. A log's instant and an item's instant are each placed on the
 * owner's local day; either on or after the window's first day admits the item. An
 * instant this phone cannot read never admits on its own (the other half still may).
 */
export function admitsVisitClip(
  window: VisitClipWindow,
  log: { occurred_at: string },
  item: { created_at: string },
): boolean {
  const first = localDayIndexOf(window.firstDay);
  if (first === null) return false;
  const occurred = localDayIndexOf(log.occurred_at);
  const added = localDayIndexOf(item.created_at);
  return (occurred !== null && occurred >= first) || (added !== null && added >= first);
}

/** The window as it is read: the pet's last in-clinic visit day, or the fallback. Throws on a failed read. */
export async function readVisitClipWindow(petId: string, now: Date = new Date()): Promise<VisitClipWindow> {
  const today = toLocalDayKey(now);
  const last = await readLatestVisitBefore(getDb(), petId, today);
  return visitClipWindowOf(last, today);
}

// ── The block's rows ─────────────────────────────────────────────────────────────────

/** One admitted item, with what its row needs from its log. */
export interface VisitClipItem {
  id: string;
  event_id: string;
  source: 'link' | 'device';
  url: string | null;
  title: string | null;
  label: string | null;
  kind: 'video' | 'page' | 'unknown' | null;
  device_kind: 'iPhone' | 'iPad' | 'Android' | null;
  local_uri: string | null;
  /** The install that holds a phone clip (C1, C7); null for a link. PR-14 reads it for the row's where. */
  holder_id: string | null;
  created_at: string;
  /** The log. */
  event_type: string;
  occurred_at: string;
  notes: string | null;
  /** A meal's recorded intake rating, as the record holds it; null for any other log. */
  intake_rating: string | null;
  food_type: string | null;
  /** 1-based place among this log's admitted items, in the order they were added. */
  position: number;
  /** How many of this log's items are admitted. */
  of: number;
}

export type VisitClipsRead =
  | { state: 'ready'; window: VisitClipWindow; items: VisitClipItem[] }
  | { state: 'failed' };

type ItemRow = Omit<VisitClipItem, 'position' | 'of'>;

/**
 * Every live item on this pet's logs the window admits: newest log first, a log's own
 * items in the order they were added, each numbered when its log has several. Never throws:
 * a failed read of the window or the items is `failed`, which the block draws as nothing.
 */
export async function readVisitClips(petId: string, now: Date = new Date()): Promise<VisitClipsRead> {
  try {
    const window = await readVisitClipWindow(petId, now);
    // Unbounded in SQL, admitted in code: a bound in SQL would compare instants as text
    // (C-40), and a pet holds a handful of items per log (ten at most).
    const rows = await getDb().getAllAsync<ItemRow>(
      `SELECT el.id, el.event_id, el.source, el.url, el.title, el.label, el.kind, el.device_kind,
              el.local_uri, el.holder_id, el.created_at,
              e.event_type, e.occurred_at, e.notes,
              m.intake_rating, f.food_type
         FROM ${LIVE_EVENT_LINK_FROM_SQL}
         LEFT JOIN meals m ON m.event_id = e.id
         LEFT JOIN food_items_cache f ON f.id = m.food_item_id
        WHERE e.pet_id = ? AND ${LIVE_EVENT_LINK_SQL}`,
      [petId],
    );
    return { state: 'ready', window, items: orderVisitClips(rows.filter((r) => admitsVisitClip(window, r, r))) };
  } catch (e) {
    console.warn('[visit-clips] read failed:', e);
    return { state: 'failed' };
  }
}

/** Newest log first; within a log, oldest item first; numbered per log. Exported for tests. */
export function orderVisitClips(rows: readonly ItemRow[]): VisitClipItem[] {
  const ms = (iso: string): number => {
    const t = Date.parse(iso);
    return Number.isFinite(t) ? t : 0;
  };
  const sorted = [...rows].sort(
    (a, b) =>
      ms(b.occurred_at) - ms(a.occurred_at) ||
      (a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0) ||
      ms(a.created_at) - ms(b.created_at) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const perLog = new Map<string, number>();
  for (const r of sorted) perLog.set(r.event_id, (perLog.get(r.event_id) ?? 0) + 1);
  const seen = new Map<string, number>();
  return sorted.map((r) => {
    const position = (seen.get(r.event_id) ?? 0) + 1;
    seen.set(r.event_id, position);
    return { ...r, position, of: perLog.get(r.event_id) ?? 1 };
  });
}

// ── The row's words ──────────────────────────────────────────────────────────────────

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LONG_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A meal's intake as History's row chip says it: the log sheet's words, *Picked at* for
 * picked. MIRRORS `INTAKE_OPTIONS` (components/log/IntakeChipRow.tsx) and `PICKED_AT_CHIP`
 * (components/dayRow/SpineNodeRow.tsx), the same question (what the row calls a rating);
 * `lib/visitClips.test.ts` holds the two equal. A rating this build does not know shows as
 * recorded, as the chip does. Never a preference word (§2.3).
 */
export const VISIT_CLIP_INTAKE_WORDS: Readonly<Record<string, string>> = {
  refused: 'Refused',
  picked: 'Picked at',
  some: 'Some',
  most: 'Most',
  all: 'All',
};

/** History's name for the log: a meal's *Meal* or *Treat*, else the type's label. */
export function visitClipLogName(item: Pick<VisitClipItem, 'event_type' | 'food_type'>): string {
  if (eventTintCategory(item.event_type) === 'meal') return mealRowLabel(item.food_type);
  return EVENT_TYPES[item.event_type as EventTypeKey]?.label ?? 'Event';
}

/** 'Mon 14 Dec', with the year when it is not this year (BKL-2). Empty when unreadable. */
export function visitClipDay(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const stem = `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? stem : `${stem} ${d.getFullYear()}`;
}

function clock(d: Date): string {
  const h24 = d.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(d.getMinutes()).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`;
}

/** Line 1: 'Vomit · Mon 14 Dec, 6:20 AM · 1 of 2', a meal's 'Meal · Fri 11 Dec, 6:40 PM · Refused'. */
export function visitClipLine1(item: VisitClipItem, now: Date = new Date()): string {
  const parts = [visitClipLogName(item)];
  const d = new Date(item.occurred_at);
  if (!Number.isNaN(d.getTime())) parts.push(`${visitClipDay(item.occurred_at, now)}, ${clock(d)}`);
  if (item.of > 1) parts.push(`${item.position} of ${item.of}`);
  if (eventTintCategory(item.event_type) === 'meal' && item.intake_rating) {
    parts.push(VISIT_CLIP_INTAKE_WORDS[item.intake_rating] ?? item.intake_rating);
  }
  return parts.join(' · ');
}

/** *Added {day}* when the item was added on another day than its log's; else null. */
export function visitClipAddedLine(item: VisitClipItem, now: Date = new Date()): string | null {
  const logDay = localDayIndexOf(item.occurred_at);
  const addedDay = localDayIndexOf(item.created_at);
  if (logDay === null || addedDay === null || logDay === addedDay) return null;
  return `Added ${visitClipDay(item.created_at, now)}`;
}

/** The line under the block's heading. */
export function visitClipWindowLine(window: VisitClipWindow, now: Date = new Date()): string {
  if (window.kind === 'fallback') return `The last ${VISIT_CLIPS_FALLBACK_DAYS} days`;
  const [y, m, d] = window.firstDay.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  const stem = `${WEEKDAYS[day.getDay()]} ${d} ${MONTHS[m - 1]}`;
  return `Since the last visit, ${y === now.getFullYear() ? stem : `${stem} ${y}`}`;
}

/** A phone clip this phone does not hold: where it is, never pretending to play (§5.1, T-11). */
export function heldElsewhereLine(
  deviceKind: VisitClipItem['device_kind'],
  holderOther: boolean = false,
): string {
  // One set of words with the record's card (PR-14): `lib/linkCards.ts` decides when the
  // holder id may say *your other iPhone* (C1).
  return clipElsewhereLine(deviceKind, holderOther);
}

// ── The toast ────────────────────────────────────────────────────────────────────────

export const VISIT_TOAST_HISTORY = 'Added. At the vet, find it in History under With a video or link.';

/**
 * The meal ratings under which the toast may name a visit (G9). An ALLOWLIST of the quiet
 * ones, as `QUIET_VERDICTS` is (lib/incidentVerdict.ts, CUL-1277): Refused, Picked at, and a
 * rating this build has never seen all take the History form, never the visit form.
 */
const VISIT_FORM_INTAKE: readonly string[] = ['all', 'most', 'some'];

/**
 * Whether this log's type takes a read of its own (a photo read) or a floor re-check that
 * can turn it into a call (lib/incidentFloorQueue.ts). On such a log the toast NEVER names
 * a visit, whatever the copy on this phone says today (Team call, Dr. Chen, 2026-12-16, at
 * the two-pass cap on CUL-3190, the louder of the options): a read can still land after the
 * add, and not only its own. A calm vomit is re-floored on the server when a lethargy, a
 * refused cat meal or a second vomit is logged near it, under the neighbour's marker, so no
 * fact on this phone can say the verdict is final. The History form names no day, so the
 * cost is a less specific sentence, never a quieter one. A meal's re-check is about OTHER
 * logs; its own rating is G9's allowlist above.
 */
export function readOwedOn(eventType: string): boolean {
  if (eventTintCategory(eventType) === 'meal') return false;
  return hasPerIncidentRead(eventType) || owesFloorCheck(eventType);
}

/** The toast may name a visit only on a log no read is owed on, and only when no verdict on it says otherwise. */
function readAllowsVisitForm(eventType: string, readState: ReadState): boolean {
  if (readOwedOn(eventType)) return false;
  return readState === 'none' || readState === 'calm';
}

export interface VisitToastFacts {
  window: VisitClipWindow;
  log: { occurred_at: string; event_type: string; intake_rating: string | null };
  item: { created_at: string };
  readState: ReadState;
  /** This log has a floor re-check this phone has not yet sent: its verdict is still to come. */
  floorPending: boolean;
  /** The pet's soonest live booking on or after today (`readVetVisitsHome`'s *next*), or null. */
  bookingAt: string | null;
}

function localDayDelta(when: Date, now: Date): number {
  const a = new Date(when.getTime());
  a.setHours(0, 0, 0, 0);
  const b = new Date(now.getTime());
  b.setHours(0, 0, 0, 0);
  return Math.round((a.getTime() - b.getTime()) / 86_400_000);
}

/** The sentence the add toast shows (§2.3, D-L3, G9). Pure. */
export function visitToastSentence(facts: VisitToastFacts, now: Date = new Date()): string {
  if (facts.bookingAt === null) return VISIT_TOAST_HISTORY;
  const rating = facts.log.intake_rating;
  if (eventTintCategory(facts.log.event_type) === 'meal' && rating !== null && !VISIT_FORM_INTAKE.includes(rating)) {
    return VISIT_TOAST_HISTORY;
  }
  if (facts.floorPending || !readAllowsVisitForm(facts.log.event_type, facts.readState)) return VISIT_TOAST_HISTORY;
  if (!admitsVisitClip(facts.window, facts.log, facts.item)) return VISIT_TOAST_HISTORY;
  const at = new Date(facts.bookingAt);
  if (Number.isNaN(at.getTime())) return VISIT_TOAST_HISTORY;
  const days = localDayDelta(at, now);
  if (days < 0 || days > VISIT_TOAST_HORIZON_DAYS) return VISIT_TOAST_HISTORY;
  // Today's booking whose time has passed: the visit is over, so *today's visit* would name
  // one the owner has already left. A booking with no time stays today's all day.
  if (days === 0 && appointmentTimeKnown(facts.bookingAt) && at.getTime() < now.getTime()) return VISIT_TOAST_HISTORY;
  const visit =
    days === 0
      ? 'today’s visit'
      : days <= VISIT_TOAST_WEEKDAY_DAYS
        ? `${LONG_WEEKDAYS[at.getDay()]}’s visit`
        : `the visit on ${WEEKDAYS[at.getDay()]} ${at.getDate()} ${MONTHS[at.getMonth()]}`;
  return `Added. It’ll be on ${visit}, for you to show the vet.`;
}

/**
 * The add toast's sentence for one item, read off this phone. Every fact is read fresh:
 * the item, its log, the log's read, the window and the pet's bookings. Any read that
 * fails, or an item that is no longer live, takes the History form (the form that names
 * no visit), never a guess at a day.
 */
export async function readVisitToastSentence(itemId: string, now: Date = new Date()): Promise<string> {
  return (await readLiveVisitToastSentence(itemId, now)) ?? VISIT_TOAST_HISTORY;
}

/**
 * `readVisitToastSentence`, but `null` unless a read answered that the item and its log are
 * live, so a caller that can race an Undo says its own not-added line rather than an *Added*
 * about a row that may be gone (CUL-3257). A read that fails is null too: it cannot show the
 * row is still there. The sheet's toast maps null to the History form, as it always has.
 */
export async function readLiveVisitToastSentence(itemId: string, now: Date = new Date()): Promise<string | null> {
  try {
    const db = getDb();
    const row = await db.getFirstAsync<{
      event_id: string;
      pet_id: string;
      event_type: string;
      occurred_at: string;
      created_at: string;
      intake_rating: string | null;
    }>(
      `SELECT el.event_id, e.pet_id, e.event_type, e.occurred_at, el.created_at, m.intake_rating
         FROM ${LIVE_EVENT_LINK_FROM_SQL}
         LEFT JOIN meals m ON m.event_id = e.id
        WHERE el.id = ? AND ${LIVE_EVENT_LINK_SQL}`,
      [itemId],
    );
    if (!row) return null;
    const [window, copies, photos, floor, visits] = await Promise.all([
      readVisitClipWindow(row.pet_id, now),
      readCopies([row.event_id]),
      db.getAllAsync<{ id: string }>('SELECT id FROM event_attachments WHERE event_id = ? LIMIT 1', [row.event_id]),
      db.getAllAsync<{ id: string }>(
        'SELECT id FROM incident_floor_queue WHERE event_id = ? AND synced = 0 LIMIT 1',
        [row.event_id],
      ),
      // The soonest live booking on or after today, through the one reader of bookings, so
      // "live" and "upcoming" mean here what they mean on the vet page (C-40 inside it).
      readVetVisitsHome(row.pet_id, now),
    ]);
    // `readingOff: false`: an owner's no to photo reading reads as a read still owed, which
    // takes the History form. The louder of the two (G9's team call).
    const readState = readStateOf({
      eventType: row.event_type,
      hasPhoto: photos.length > 0,
      copy: copies.get(row.event_id) ?? null,
      inFlight: false,
      readingOff: false,
    });
    return visitToastSentence(
      { window, log: row, item: row, readState, floorPending: floor.length > 0, bookingAt: visits.next?.scheduledAt ?? null },
      now,
    );
  } catch (e) {
    console.warn('[visit-clips] toast read failed:', e);
    return null;
  }
}
