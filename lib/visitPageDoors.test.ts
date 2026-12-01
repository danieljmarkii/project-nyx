import { bookedNotesHref, bookingFace, howDidItGoHref, takeNotesHref, visitPageHref } from './visitPageDoors';

// Correct the visit row 11 (CUL-2929, CV-11.0 and CV-11.1): which screen a booking's door
// opens. Instants are built from LOCAL components, so the day boundary under test is the
// device's own in every CI timezone (C-29).

const NOW = new Date(2026, 8, 16, 9, 30);
const at = (y: number, m: number, d: number, h = 15, min = 0) => new Date(y, m, d, h, min).toISOString();

describe('bookingFace', () => {
  it('is Today from the first minute of the booking’s local day', () => {
    expect(bookingFace(at(2026, 8, 16, 23, 59), NOW)).toBe('today');
    expect(bookingFace(at(2026, 8, 16, 0, 0), NOW)).toBe('today');
  });

  it('stays Today once the day has passed with no visit (CV-11.0)', () => {
    expect(bookingFace(at(2026, 8, 13), NOW)).toBe('today');
  });

  it('is Booked until the day, to the minute before midnight', () => {
    expect(bookingFace(at(2026, 8, 17, 0, 0), NOW)).toBe('booked');
    expect(bookingFace(at(2026, 9, 28), new Date(2026, 8, 16, 23, 59))).toBe('booked');
  });

  it('an unreadable time is Booked: it never opens the face that can save a visit', () => {
    expect(bookingFace('not a date', NOW)).toBe('booked');
  });
});

describe('the doors', () => {
  it('the page takes a visit id or a booking id, escaped', () => {
    expect(visitPageHref('appt-1')).toBe('/vet-visits/appt-1');
    expect(visitPageHref('a b/c')).toBe('/vet-visits/a%20b%2Fc');
  });

  it('*Take notes* opens the page on the day and the shipped notes screen before it', () => {
    expect(takeNotesHref('appt-1', at(2026, 8, 16), NOW)).toBe('/vet-visits/appt-1');
    expect(takeNotesHref('appt-1', at(2026, 8, 12), NOW)).toBe('/vet-visits/appt-1');
    expect(takeNotesHref('appt-1', at(2026, 9, 28), NOW)).toBe(bookedNotesHref('appt-1'));
    expect(bookedNotesHref('appt-1')).toBe('/vet-visits/at-the-vet?appointment=appt-1');
  });

  it('*How did it go?* is the page: no door reaches the retired capture screen for a booking', () => {
    expect(howDidItGoHref('appt-1')).toBe('/vet-visits/appt-1');
    expect(howDidItGoHref('appt-1')).not.toContain('after');
  });
});
