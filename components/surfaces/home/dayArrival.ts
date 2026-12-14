// The day receives the log (Delight PR-04, CUL-3161; design authority: the delight plan's
// demo 3). Which event Home's Today card plays the arrival for, and when: the rule, kept
// pure so a test can drive it without a screen.
//
// THE HOLD. While a completion presentation (`momentStore`) is up, its event is HELD: Today
// draws the day without it, so the count and the spine are the day before the log. When
// the presentation LEAVES (hidden, dismissed by the FAB, or superseded by the next log),
// the held event arrives once: the count rolls and its row opens at its own time. Only a
// presentation can hold, and only this device's commits present one, so a row that comes
// by sync from another phone or another household member is never held and never plays.
//
// ONCE PER SESSION. A played id is remembered in memory for the session, not per mount, so
// a re-render, a tab switch, a refresh or a remounted card never plays it again.
//
// UNDO. The presentation's Undo exists only while it is up, so it always lands before the
// arrival: the held event leaves as `removed`, is marked played, and never arrives. The
// count never moved and no row opened, so nothing on Home has to be taken back (team call
// on CUL-3161).
//
// TONE. A celebrate-tone log may carry the brief wash; anything calm lands plainly. The
// tone is the completion card's own predicate (`completionTone`), never re-derived, so a
// declined meal, a vet-call line or a doubted dose lands as plainly as a symptom.

import { completionTone, type MomentPayload, type MomentTone } from '../../../store/momentStore';

/** The slice of the moment store the rule reads. */
export interface PresentationState {
  visible: boolean;
  payload: MomentPayload | null;
  removed: boolean;
  /** The record an Undo has been tapped on, from the tap until the card changes. */
  undoing: string | null;
  /** A card asked for and not yet revealed (the picker path's ~450ms). */
  incoming: MomentPayload | null;
}

export interface DayArrival {
  eventId: string;
  tone: MomentTone;
}

const played = new Set<string>();

/** The presentations holding an event, by id: the card on screen and the one asked for
 *  behind it. A played id is never held again: holding it would hide a row the owner has
 *  already seen arrive. */
function holding(s: PresentationState): Map<string, MomentPayload> {
  const held = new Map<string, MomentPayload>();
  if (s.visible && s.payload && !played.has(s.payload.eventId)) held.set(s.payload.eventId, s.payload);
  if (s.incoming && !played.has(s.incoming.eventId)) held.set(s.incoming.eventId, s.incoming);
  return held;
}

/** The events the presentations are holding out of the day. */
export function heldEventIds(s: PresentationState): ReadonlySet<string> {
  return new Set(holding(s).keys());
}

/** Whether an id has had its one arrival (or its one chance at one) this session. */
export function hasPlayed(eventId: string): boolean {
  return played.has(eventId);
}

/**
 * The store moved from `prev` to `next`. Every event `prev` held that `next` no longer
 * holds has left its presentation: its id is spent (played or cancelled) and, unless Undo
 * removed it, it arrives. Spending the id HERE, at the leave, is what makes a second call
 * with the same pair answer nothing.
 */
export function arrivalsOnLeave(prev: PresentationState, next: PresentationState): DayArrival[] {
  const before = holding(prev);
  const after = holding(next);
  const out: DayArrival[] = [];
  for (const [id, payload] of before) {
    if (after.has(id)) continue;
    played.add(id);
    // Undo removed it while its card was up, or was reversing it when the next log took the
    // card's place: it never arrives (an arrival there would show the log the owner undid).
    if ((prev.removed && prev.payload?.eventId === id) || prev.undoing === id) continue;
    out.push({ eventId: id, tone: arrivalTone(payload) });
  }
  return out;
}

/** Celebrate only where the completion card itself celebrated; every other kind is calm. */
export function arrivalTone(payload: MomentPayload): MomentTone {
  switch (payload.kind) {
    case 'meal':
    case 'named':
    case 'medication':
      return completionTone(payload);
    case 'sheetBeat':
      return payload.tone === 'celebrate' && !payload.floorLine ? 'celebrate' : 'calm';
    default:
      return 'calm';
  }
}

/** Test seam: the ledger is session-scoped, so each test starts from an empty session. */
export function resetDayArrivalsForTest(): void {
  played.clear();
}
