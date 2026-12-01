import { appointmentDayReached } from './vetVisits';

// Which screen a booking's door opens (Correct the visit row 11, CUL-2929; spec §4.5).
//
// THE PAGE HAS THREE FACES AND THIS ROW DRAWS ONE. A booking on or past its local day with
// no visit opens the one page at its Today face (CV-11.0, CV-11.1). Before its day the
// Booked face is row 12's, so those doors keep the shipped screens until it lands. One
// function decides, so row 12 and row 13 change the answer here and nowhere else.
//
// NAVIGATION ONLY. Nothing here writes, which is what lets the Home strip use it
// (`guards/homeWrites.test.ts`).

/** The one page, for a visit id or a booking id: the route resolves which it was handed. */
export function visitPageHref(id: string): string {
  return `/vet-visits/${encodeURIComponent(id)}`;
}

/** Which face a booking with no visit shows now. */
export function bookingFace(scheduledAt: string, now: Date = new Date()): 'booked' | 'today' {
  return appointmentDayReached(scheduledAt, now) ? 'today' : 'booked';
}

/** The shipped notes screen, the door a booking keeps until its day (row 12 retires it). */
export function bookedNotesHref(appointmentId: string): string {
  return `/vet-visits/at-the-vet?appointment=${encodeURIComponent(appointmentId)}`;
}

/** *Take notes* on a booking: the page on its day, the shipped notes screen before it. */
export function takeNotesHref(appointmentId: string, scheduledAt: string, now: Date = new Date()): string {
  return bookingFace(scheduledAt, now) === 'today' ? visitPageHref(appointmentId) : bookedNotesHref(appointmentId);
}

/**
 * *How did it go?* on a booking. Every caller offers it only once the day is reached, so it
 * is the page; a booking that turns out to be ahead of its day is sent on by the page itself.
 */
export function howDidItGoHref(appointmentId: string): string {
  return visitPageHref(appointmentId);
}
