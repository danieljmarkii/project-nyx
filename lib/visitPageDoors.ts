import { appointmentDayReached } from './vetVisits';

// Which screen a booking's door opens (Correct the visit row 11, CUL-2929; spec §4.5).
//
// THE PAGE HAS THREE FACES AND A BOOKING SHOWS TWO OF THEM. On or past its local day with no
// visit it opens the one page at its Today face (CV-11.0, CV-11.1); before its day, at its
// Booked face (row 12, CUL-2930; CV-12.1). So every door this module hands out for a booking
// is the page, and the page picks the face. Home's *Get ready*, the reminder tap and the Pet
// tab card still open the shipped Get ready screen until row 13 moves them (PM, 2026-12-01).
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

/** *Take notes* on a booking: the page, which draws notes as a field on both faces. */
export function takeNotesHref(appointmentId: string): string {
  return visitPageHref(appointmentId);
}

/**
 * The 30-day rundown of a NAMED pet (CV-12.1's rundown link). The plain `/rundown` reads the
 * active pet; the Booked face is about the booking's pet, which need not be it (C-9).
 */
export function petRundownHref(petId: string): { pathname: '/rundown'; params: { subject: string } } {
  return { pathname: '/rundown', params: { subject: petId } };
}

/**
 * *How did it go?* on a booking. Every caller offers it only once the day is reached, so it
 * is the page; a booking that turns out to be ahead of its day is drawn at its Booked face.
 */
export function howDidItGoHref(appointmentId: string): string {
  return visitPageHref(appointmentId);
}
