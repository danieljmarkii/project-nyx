import {
  appointmentDayReached,
  appointmentTimeKnown,
  buildAppointmentView,
  buildVetVisitsCardModel,
  buildVisitListRow,
  composeScheduledAt,
  dayStampFromDate,
  decomposeScheduledAt,
  derivePlanTags,
  formatAppointmentWhen,
  formatVisitDate,
  formatVisitWeekday,
  formatWhereLine,
  localDateKey,
  recheckBookingFor,
  isPhantomRecheckBooking,
  appointmentEditScopeNote,
  appointmentPrepNote,
  cancelledKeptLine,
  cancelledSnackCopy,
  removeAppointmentCopy,
  newRecordNotLinkedCopy,
  type AppointmentDetail,
  type LocalVetVisit,
  type VisitLinks,
} from './vetVisits';
import { pinSuiteClock } from '../testUtils/pinnedClock';

// Fixtures here are 2026 dates, shown without a year only inside 2026: pin the year (CUL-3259).
pinSuiteClock();

// CUL-900 VV-2 — the companion's model layer.
//
// Every fixture here is built from LOCAL components rather than a UTC literal.
// That is not fussiness: the CI matrix runs this suite at UTC+14, UTC+12:45 and
// UTC−10, and the whole point of the hand-parsed date helpers is that they do not
// drift there (C-29).

function visit(over: Partial<LocalVetVisit> = {}): LocalVetVisit {
  return {
    id: 'v1',
    pet_id: 'pet-a',
    visited_at: '2026-07-30',
    clinic_name: 'Riverside Animal Hospital',
    vet_name: 'Dr. Chen',
    reason: 'GI follow-up',
    notes: null,
    next_visit_at: null,
    deleted_at: null,
    channel: 'in_clinic',
    contacted_at: null,
    ...over,
  };
}

function appointment(over: Partial<AppointmentDetail> = {}): AppointmentDetail {
  return {
    id: 'a1',
    pet_id: 'pet-a',
    scheduled_at: composeScheduledAt(new Date(2026, 8, 16), new Date(2026, 8, 16, 15, 0)),
    clinic_name: 'Riverside Animal Hospital',
    vet_name: 'Dr. Chen',
    reason: 'recheck',
    notes_draft: null,
    questions: null,
    vet_visit_id: null,
    cancelled_at: null,
    deleted_at: null,
    ...over,
  };
}

const NO_LINKS: VisitLinks = {
  medicationNames: [],
  trialCount: 0,
  documentCount: 0,
  hasNextVisit: false,
};

describe('the time-optional sentinel', () => {
  it('a booking with a time reads that time back', () => {
    const iso = composeScheduledAt(new Date(2026, 8, 16), new Date(2026, 8, 16, 15, 30));
    expect(appointmentTimeKnown(iso)).toBe(true);
    expect(new Date(iso).getHours()).toBe(15);
    expect(new Date(iso).getMinutes()).toBe(30);
  });

  it('a booking with no time reads back as no time, on the day that was picked', () => {
    const iso = composeScheduledAt(new Date(2026, 8, 16), null);
    expect(appointmentTimeKnown(iso)).toBe(false);
    // The day survives the round trip through the instant, in the device's zone —
    // this is the assertion that fails if the composition ever goes through
    // `toISOString().slice(0,10)` or any other UTC-flavoured shortcut.
    expect(localDateKey(new Date(iso))).toBe('2026-09-16');
  });

  it('keeps the sentinel total: a real midnight booking is not read as "no time"', () => {
    // The one value the representation cannot hold. Nudged by a minute so that
    // "no time" stays a claim about the sentinel rather than about any booking
    // that happens to land on it.
    const iso = composeScheduledAt(new Date(2026, 8, 16), new Date(2026, 8, 16, 0, 0));
    expect(appointmentTimeKnown(iso)).toBe(true);
    expect(localDateKey(new Date(iso))).toBe('2026-09-16');
  });

  it('an unparseable instant is not claimed to carry a time', () => {
    expect(appointmentTimeKnown('not-a-date')).toBe(false);
  });

  it('survives a DST transition that lands ON local midnight', () => {
    // Where the transition is at 00:00 the wall-clock midnight DOES NOT EXIST, so
    // `new Date(y, m, d, 0, 0, 0, 0)` normalises forward to 01:00 — and an
    // hours-based sentinel then reports "1:00 am" on a booking with no time
    // given. Four zones, one day each per year; the CI matrix cannot see any of
    // them, so the instant is built here by hand.
    //
    // Driven through the SHIPPED predicate rather than re-derived: the fix is that
    // it asks `startOfLocalDay`, which normalises the same way the compose did.
    const skipDay = new Date(2026, 8, 6); // Santiago's spring-forward, at midnight
    const iso = composeScheduledAt(skipDay, null);
    const back = new Date(iso);
    // Whatever the zone did to it, it is still the first instant of its own local
    // day — which is the whole claim "no time was given" rests on.
    const firstInstant = new Date(back.getTime());
    firstInstant.setHours(0, 0, 0, 0);
    expect(back.getTime()).toBe(firstInstant.getTime());
    expect(appointmentTimeKnown(iso)).toBe(false);
  });

  it('MEASURES the known limit: the sentinel is read in the reading zone', () => {
    // Not a wish — a demonstration, so the limit documented in the module header
    // is a number someone can check rather than a paragraph someone can believe.
    //
    // The CI timezone matrix cannot see this: it runs the whole suite at one fixed
    // TZ per job, so compose-time and read-time always agree inside a run. Here
    // the two are deliberately different, built by hand rather than by moving the
    // process clock.
    //
    // Composed at local midnight in a UTC−7 zone, an appointment is 07:00Z. Read
    // back in UTC−10 that is 21:00 the PREVIOUS day: a time appears where none was
    // given, and the day slips by one. If a later PR adds `scheduled_time_known`,
    // this test is what should change — and it should change to assert the
    // opposite.
    const composedAtMidnightUtcMinus7 = '2026-09-16T07:00:00.000Z';
    const readInUtcMinus10 = new Date(composedAtMidnightUtcMinus7);
    const hoursThere = (readInUtcMinus10.getUTCHours() - 10 + 24) % 24;
    expect(hoursThere).toBe(21);
    // …which is not midnight, so the read would report a time that was never given.
    expect(hoursThere === 0).toBe(false);
  });
});

describe('the day split is over INSTANTS, not ISO text', () => {
  // The adversarial pass's first finding, driven at the boundary it broke on.
  //
  // A local write spells the instant `…T04:00:00.000Z`; the server round-trip
  // spells the same instant `…T04:00:00+00:00`. `'+'` (0x2B) sorts before `'.'`
  // (0x2E), so a lexical `>=` against an ISO bound drops the hydrated row at the
  // exact-equality second — and that second is local midnight, which is the
  // no-time sentinel. The dropped row is therefore "a booking for today with no
  // time", the default the sheet's own "Optional" placeholder steers everyone
  // toward, on the day the card matters most.
  it('the two ISO spellings of one instant really do compare differently as text', () => {
    const local = '2026-09-16T04:00:00.000Z';
    const hydrated = '2026-09-16T04:00:00+00:00';
    expect(new Date(local).getTime()).toBe(new Date(hydrated).getTime());
    // The premise, asserted rather than believed — if a future Node ever changed
    // this, the guard below would be measuring nothing.
    expect(hydrated >= local).toBe(false);
  });

  // The behavioural half — driving the real `readVetVisitsHome` with each
  // spelling — is `lib/vetVisitsHome.test.ts`, which needs `getDb` stubbed. The
  // first version of it lived here and asserted the PARSING in isolation, which
  // is true of the fix and of the bug alike; it survived the mutation that put
  // the lexical compare back, and measured nothing.
});

describe('dates as the owner reads them', () => {
  it('reads a calendar date as LOCAL, not as UTC midnight', () => {
    // `new Date('2026-07-30')` is UTC midnight by spec, so west of Greenwich a
    // naive implementation renders the 29th. Driven rather than asserted about:
    // the stamp must be the 30th in every zone the CI matrix runs.
    expect(dayStampFromDate('2026-07-30')).toEqual({ day: '30', month: 'Jul' });
    expect(formatVisitDate('2026-07-30', new Date(2026, 8, 1))).toBe('Jul 30');
    expect(formatVisitWeekday('2026-07-30')).toBe('Thursday, Jul 30');
  });

  it('keeps the year when it is not this one', () => {
    expect(formatVisitDate('2025-12-19', new Date(2026, 8, 1))).toBe('Dec 19, 2025');
  });

  it('returns nothing rather than a wrong date for a malformed value', () => {
    expect(dayStampFromDate('')).toBeNull();
    expect(dayStampFromDate('2026-13-01')).toBeNull();
    expect(formatVisitDate('nonsense')).toBe('');
  });

  it('all THREE parsers refuse the same garbage — none of them fabricates', () => {
    // `formatVisitWeekday` was the only one of the three without a month guard,
    // and it did not fail closed: it rolled over. '2026-13-01' became "Friday,
    // Jan 1" — of 2027, with the year hidden — and '2026-02-30' put this screen's
    // eyebrow on Mar 2 while the list row's stamp said 30 Feb, for one record.
    // Two siblings refusing and the third inventing is the worst arrangement of
    // the three.
    for (const bad of ['2026-13-01', '2026-00-10', '']) {
      expect(dayStampFromDate(bad)).toBeNull();
      expect(formatVisitDate(bad)).toBe('');
      expect(formatVisitWeekday(bad)).toBe('');
    }
    // A real calendar overflow ('Feb 30'). The two block-formatters read the three
    // numbers literally and cannot see it; the weekday parser CONSTRUCTS a Date,
    // so it is the one that could roll over to Mar 2 — and now refuses instead.
    expect(formatVisitWeekday('2026-02-30')).toBe('');
    // …and it still answers for a real date.
    expect(formatVisitWeekday('2026-07-30')).toBe('Thursday, Jul 30');
  });

  it('stamps the year on a far appointment, so an annual recheck is unambiguous', () => {
    // The most common veterinary interval is the annual recheck, and
    // `next_visit_at` seeds it directly — "Wed, Sep 15" renders identically
    // twelve months apart. C-19: a year-less date is safe only inside a bounded
    // range, and past seven days there is no bound.
    const now = new Date(2026, 8, 14, 9, 0);
    const nextYear = composeScheduledAt(new Date(2027, 8, 15), new Date(2027, 8, 15, 15, 0));
    expect(formatAppointmentWhen(nextYear, now)).toBe('Wed, Sep 15, 2027 · 3:00 pm');
    // This year stays bare — the year is added where it disambiguates, not always.
    const thisYear = composeScheduledAt(new Date(2026, 9, 28), new Date(2026, 9, 28, 15, 0));
    expect(formatAppointmentWhen(thisYear, now)).toBe('Wed, Oct 28 · 3:00 pm');
  });

  it('names the near days and falls back to a date once a weekday is ambiguous', () => {
    const now = new Date(2026, 8, 14, 9, 0);
    const at = (d: number, h: number) =>
      composeScheduledAt(new Date(2026, 8, d), new Date(2026, 8, d, h, 0));

    expect(formatAppointmentWhen(at(14, 15), now)).toBe('Today · 3:00 pm');
    expect(formatAppointmentWhen(at(15, 9), now)).toBe('Tomorrow · 9:00 am');
    expect(formatAppointmentWhen(at(16, 15), now)).toBe('Wednesday · 3:00 pm');
    // Seven days out, "Monday" could be either one — so the date takes over.
    expect(formatAppointmentWhen(at(21, 15), now)).toBe('Mon, Sep 21 · 3:00 pm');
  });

  it('says only the day when no time was given', () => {
    const now = new Date(2026, 8, 14, 9, 0);
    const iso = composeScheduledAt(new Date(2026, 8, 16), null);
    expect(formatAppointmentWhen(iso, now)).toBe('Wednesday');
  });

  it('is still today at 5pm for a 9am appointment', () => {
    // The window is the local DAY, not the instant: an appointment does not stop
    // being today's because its hour has passed.
    const now = new Date(2026, 8, 14, 17, 0);
    const iso = composeScheduledAt(new Date(2026, 8, 14), new Date(2026, 8, 14, 9, 0));
    expect(formatAppointmentWhen(iso, now)).toBe('Today · 9:00 am');
  });

  it('joins only the parts that exist', () => {
    expect(formatWhereLine({ clinicName: 'Riverside', vetName: null, reason: 'recheck' }))
      .toBe('Riverside · recheck');
    expect(formatWhereLine({ clinicName: '  ', vetName: null, reason: null })).toBe('');
  });
});

describe('the plan a visit left behind', () => {
  it('derives tags from the linked records, in a fixed order', () => {
    expect(
      derivePlanTags({
        medicationNames: ['Cerenia'],
        trialCount: 1,
        documentCount: 2,
        hasNextVisit: true,
      }),
    ).toEqual([
      { label: 'Trial started', kind: 'diet' },
      { label: 'Cerenia', kind: 'med' },
      { label: 'Recheck set', kind: 'recheck' },
      { label: '2 documents', kind: 'document' },
    ]);
  });

  it('renders no tags for a visit nothing was linked to', () => {
    expect(derivePlanTags(NO_LINKS)).toEqual([]);
  });

  // §4.4 R2: a recheck is a date until a booking exists, and no tag claims more.
  it('names the recheck date while nothing is booked', () => {
    const tags = derivePlanTags({ ...NO_LINKS, hasNextVisit: true, nextVisitAt: '2026-10-28', nextVisitBooked: false });
    expect(tags).toEqual([{ label: 'Recheck around Oct 28', kind: 'recheck' }]);
    expect(tags[0].label).not.toMatch(/booked/i);
  });

  it('says a next visit is booked once one is, with no date and no "recheck" on its behalf', () => {
    const tags = derivePlanTags({ ...NO_LINKS, hasNextVisit: true, nextVisitAt: '2026-10-28', nextVisitBooked: true });
    expect(tags).toEqual([{ label: 'Next visit booked', kind: 'recheck' }]);
  });

  it('never says booked for a visit with no recheck, whatever the booked flag says', () => {
    expect(derivePlanTags({ ...NO_LINKS, hasNextVisit: false, nextVisitAt: null, nextVisitBooked: true })).toEqual([]);
  });

  it('counts in the plural only when there is more than one', () => {
    const tags = derivePlanTags({ ...NO_LINKS, documentCount: 1, trialCount: 2 });
    expect(tags.map((t) => t.label)).toEqual(['2 trials started', '1 document']);
  });
});

describe('the list row', () => {
  it('carries the reason as its title', () => {
    const row = buildVisitListRow(visit(), NO_LINKS);
    expect(row.title).toBe('GI follow-up');
    expect(row.where).toBe('Riverside Animal Hospital · Dr. Chen');
  });

  it('names an untyped visit by its date rather than calling it untitled', () => {
    const row = buildVisitListRow(visit({ reason: null }), NO_LINKS, new Date(2026, 8, 1));
    expect(row.title).toBe('Visit on Jul 30');
  });

  it('names the RECORD\'s pet id, so a caller cannot resolve the wrong one', () => {
    expect(buildVisitListRow(visit({ pet_id: 'pet-b' }), NO_LINKS).petId).toBe('pet-b');
  });

  it('still carries the document tag as a pill — only the card\'s sentence drops it', () => {
    const row = buildVisitListRow(visit(), { ...NO_LINKS, documentCount: 2 }, new Date(2026, 8, 14));
    expect(row.tags).toEqual([{ label: '2 documents', kind: 'document' }]);
  });
});

describe('the Pet-tab card model', () => {
  const now = new Date(2026, 8, 14);

  it('is empty only when there is neither a visit nor a booking', () => {
    expect(buildVetVisitsCardModel({ next: null, later: [], awaiting: [], visits: [] }, now).isEmpty).toBe(true);
  });

  it('is NOT empty for a first-ever booking with no history', () => {
    // Day one of the feature, and the card is doing its job rather than showing a
    // designed absence over a real appointment.
    const model = buildVetVisitsCardModel(
      { next: buildAppointmentView(appointment(), now), later: [], awaiting: [], visits: [] },
      now,
    );
    expect(model.isEmpty).toBe(false);
    expect(model.countLabel).toBeNull();
    expect(model.lastVisitLine).toBeNull();
  });

  it('stamps the year on an older last visit rather than reading as this one', () => {
    // `lastVisitLine` built its date from `stamp` — the two-part date BLOCK, whose
    // context comes from the row it sits in — and so dropped the year inside a
    // sentence that has no such context.
    const rows = [buildVisitListRow(visit({ visited_at: '2024-07-30' }), NO_LINKS, now)];
    const line = buildVetVisitsCardModel({ next: null, later: [], awaiting: [], visits: rows }, now).lastVisitLine;
    expect(line).toBe('Last visit Jul 30, 2024 — GI follow-up.');
  });

  it('counts the visits and summarises the last one with its plan', () => {
    const rows = [
      buildVisitListRow(visit(), { ...NO_LINKS, medicationNames: ['Cerenia'], trialCount: 1 }, now),
      buildVisitListRow(visit({ id: 'v2', visited_at: '2026-05-02' }), NO_LINKS, now),
    ];
    const model = buildVetVisitsCardModel({ next: null, later: [], awaiting: [], visits: rows }, now);
    expect(model.countLabel).toBe('2 visits');
    expect(model.lastVisitLine).toBe('Last visit Jul 30 — GI follow-up. Plan: trial started, Cerenia.');
  });

  it('says "1 visit", not "1 visits"', () => {
    const rows = [buildVisitListRow(visit(), NO_LINKS, now)];
    expect(buildVetVisitsCardModel({ next: null, later: [], awaiting: [], visits: rows }, now).countLabel).toBe('1 visit');
  });

  it('keeps a drug name cased, and never calls paperwork a plan', () => {
    // Two separate defects the product review caught in one line. A drug name is a
    // proper noun — the design authority reads "Cerenia" — and a document is
    // something the visit produced, not something the vet prescribed.
    const rows = [
      buildVisitListRow(
        visit(),
        { medicationNames: ['Cerenia'], trialCount: 1, documentCount: 2, hasNextVisit: true },
        now,
      ),
    ];
    const line = buildVetVisitsCardModel({ next: null, later: [], awaiting: [], visits: rows }, now).lastVisitLine;
    expect(line).toBe('Last visit Jul 30 — GI follow-up. Plan: trial started, Cerenia, recheck set.');
    expect(line).not.toMatch(/cerenia/);
    expect(line).not.toMatch(/document/);
  });

  it('keeps the recheck date cased in the plan line ("recheck around Oct 28")', () => {
    const rows = [
      buildVisitListRow(
        visit(),
        { ...NO_LINKS, hasNextVisit: true, nextVisitAt: '2026-10-28', nextVisitBooked: false },
        now,
      ),
    ];
    const line = buildVetVisitsCardModel({ next: null, later: [], awaiting: [], visits: rows }, now).lastVisitLine;
    expect(line).toMatch(/Plan: recheck around Oct 28\.$/);
  });

  it('omits the plan half rather than announcing that a visit left nothing behind', () => {
    const rows = [buildVisitListRow(visit(), NO_LINKS, now)];
    const line = buildVetVisitsCardModel({ next: null, later: [], awaiting: [], visits: rows }, now).lastVisitLine;
    expect(line).toBe('Last visit Jul 30 — GI follow-up.');
    expect(line).not.toMatch(/no plan|nothing/i);
  });
});

describe('the appointment view', () => {
  it('names the record\'s pet and joins clinic, vet and reason', () => {
    const view = buildAppointmentView(appointment({ pet_id: 'pet-b', reason: 'ear recheck' }), new Date(2026, 8, 14));
    expect(view.petId).toBe('pet-b');
    expect(view.where).toBe('Riverside Animal Hospital · Dr. Chen · ear recheck');
    expect(view.stamp).toEqual({ day: '16', month: 'Sep' });
  });

  // `isToday` gates the two doors that only mean something on the day (CUL-902): an
  // appointment booked six weeks out offered "How did it go?", which CONSUMES the
  // booking on a mis-tap — the save marks it attended, so it leaves Home and *Next*
  // and there is no way back before VV-6's delete.
  it('is today ON the appointment\'s own day, whatever the hour', () => {
    // The fixture's appointment is 3pm on Sep 16. Both an early-morning and a
    // late-evening "now" on that day are the same day.
    expect(buildAppointmentView(appointment(), new Date(2026, 8, 16, 6, 0)).isToday).toBe(true);
    expect(buildAppointmentView(appointment(), new Date(2026, 8, 16, 23, 30)).isToday).toBe(true);
  });

  // The notes door reads *Your notes* once a draft exists, so an owner coming back
  // can see their notes are kept (PM on device, 2026-11-07). Whitespace is no notes.
  it('says notes exist only for a non-blank draft', () => {
    const now = new Date(2026, 8, 14);
    expect(buildAppointmentView(appointment(), now).hasNotes).toBe(false);
    expect(buildAppointmentView({ ...appointment(), notes_draft: null }, now).hasNotes).toBe(false);
    expect(buildAppointmentView({ ...appointment(), notes_draft: '  \n ' }, now).hasNotes).toBe(false);
    expect(buildAppointmentView({ ...appointment(), notes_draft: 'Ask about ears' }, now).hasNotes).toBe(true);
  });

  it('is NOT today the day before, or the day after', () => {
    expect(buildAppointmentView(appointment(), new Date(2026, 8, 15, 23, 59)).isToday).toBe(false);
    expect(buildAppointmentView(appointment(), new Date(2026, 8, 17, 0, 1)).isToday).toBe(false);
  });

  it('is NOT today for a booking weeks out — the case the doors were consuming', () => {
    const sixWeeksOut = composeScheduledAt(new Date(2026, 9, 28), null);
    expect(buildAppointmentView(appointment({ scheduled_at: sixWeeksOut }), new Date(2026, 8, 16))
      .isToday).toBe(false);
  });
});

describe('localDateKey', () => {
  it('is the LOCAL day, zero-padded', () => {
    expect(localDateKey(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});

describe('decomposeScheduledAt — the inverse of composeScheduledAt (CUL-952)', () => {
  // A PROPERTY over the cross product, not an example list. The B-414 lesson: an
  // example list is what let a canonicalizer ship a broken key under a docstring
  // claiming idempotence, so the round trip is asserted over every combination
  // rather than over the three someone thought of.
  const DAYS = [
    new Date(2026, 0, 1),    // new year
    new Date(2026, 2, 8),    // US spring-forward Sunday
    new Date(2026, 8, 16),   // an ordinary Wednesday
    new Date(2026, 9, 25),   // EU fall-back Sunday
    new Date(2026, 11, 31),  // new year's eve
    new Date(2027, 1, 28),   // a February end
  ];
  const TIMES: Array<Date | null> = [
    null,                              // the no-time sentinel
    new Date(2026, 0, 1, 0, 1),        // the nudged edge compose itself produces
    new Date(2026, 0, 1, 9, 0),        // a clinic morning
    new Date(2026, 0, 1, 12, 0),       // noon, the sentinel that was rejected
    new Date(2026, 0, 1, 15, 30),      // an ordinary afternoon slot
    new Date(2026, 0, 1, 23, 59),      // the last minute of the day
  ];

  it('round-trips every day × time back to the same instant', () => {
    for (const day of DAYS) {
      for (const time of TIMES) {
        const iso = composeScheduledAt(day, time);
        const parts = decomposeScheduledAt(iso);
        expect(parts).not.toBeNull();
        // Drive the REAL composer on what decompose handed back, rather than
        // re-deriving the rule in the test — a test that restates production logic
        // to check it is a tautology with fixtures (C-34).
        expect(composeScheduledAt(parts!.day, parts!.time)).toBe(iso);
      }
    }
  });

  it('gives back NO TIME for a booking that was given none', () => {
    for (const day of DAYS) {
      const parts = decomposeScheduledAt(composeScheduledAt(day, null));
      // THE WHOLE POINT. The obvious seed — `time: new Date(scheduled_at)` — is a
      // real Date at local midnight here, indistinguishable at the picker from a
      // chosen one.
      expect(parts!.time).toBeNull();
    }
  });

  it('shows what the naive seed would have cost: an invented clock time', () => {
    // Not a test of production code but of the TRAP, so the reason the null exists
    // is written down in a form that fails if compose ever stops nudging. Feed the
    // raw instant back as a non-null time and the sentinel is destroyed.
    const iso = composeScheduledAt(new Date(2026, 8, 16), null);
    const naive = composeScheduledAt(new Date(iso), new Date(iso));
    expect(naive).not.toBe(iso);
    // 00:01 — an owner who changed only the clinic name would start seeing
    // "12:01 am" on Home, the Pet-tab card and Get ready.
    expect(new Date(naive).getMinutes()).toBe(1);
  });

  // MEASURED BLIND SPOT, stated rather than left to be rediscovered: replacing
  // `startOfLocalDay(d)` with `new Date(y, m, d)` inside `decomposeScheduledAt`
  // survives every test here. That is an EQUIVALENT mutant, not a gap —
  // `composeScheduledAt` re-derives from the day's y/m/d and throws away its clock
  // component, so nothing downstream can observe the difference. An undocumented
  // survivor reads as missing coverage (C-38/C-41).
  it('refuses an unparseable instant rather than inventing a day', () => {
    expect(decomposeScheduledAt('not-an-instant')).toBeNull();
    expect(decomposeScheduledAt('')).toBeNull();
  });
});

describe('appointmentPrepNote (CUL-952)', () => {
  const q = (n: number) =>
    JSON.stringify(
      Array.from({ length: n }, (_, i) => ({ id: `q${i}`, text: `question ${i}`, source: 'owner' })),
    );

  it('says NOTHING for a row with no prep — the first-time rescheduler', () => {
    // The unconditional version named two artifacts an owner who has never opened
    // Get ready has never seen, sending her looking for notes that do not exist.
    expect(appointmentPrepNote(null, null)).toBeNull();
    expect(appointmentPrepNote('[]', '')).toBeNull();
    // Whitespace is not a draft.
    expect(appointmentPrepNote(null, '   ')).toBeNull();
  });

  it('counts the questions, and agrees with itself about number', () => {
    expect(appointmentPrepNote(q(1), null)).toBe('Your question for this visit stays with it.');
    expect(appointmentPrepNote(q(4), null)).toBe('Your 4 questions for this visit stay with it.');
  });

  it('names notes alone, and both together', () => {
    expect(appointmentPrepNote(null, 'ask about the weight')).toBe(
      'Your notes for this visit stay with it.',
    );
    expect(appointmentPrepNote(q(2), 'ask about the weight')).toBe(
      'Your questions and notes for this visit stay with it.',
    );
  });

  it('survives a questions column that is not valid JSON', () => {
    // The column is owner-controlled free text as far as this reader is concerned,
    // and a crash here would take down the whole edit screen.
    expect(appointmentPrepNote('{not json', null)).toBeNull();
    expect(appointmentPrepNote('{not json', 'a draft')).toBe(
      'Your notes for this visit stay with it.',
    );
  });
});

describe('removeAppointmentCopy: Home\u2019s kept confirm (CUL-2823 CV-07.4)', () => {
  const questions = (n: number) =>
    JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `q${i}`, text: `Question ${i}`, source: 'owner' })));

  it('says where the booking goes and what goes there with it', () => {
    const copy = removeAppointmentCopy('Nyx', { questions: questions(2), notesDraft: null });
    expect(copy.title).toBe('Remove this appointment?');
    expect(copy.body).toBe('It moves to Didn\u2019t happen on Nyx\u2019s vet page with your 2 questions.');
  });

  it('names only what exists: one question, notes alone, both, neither', () => {
    expect(removeAppointmentCopy('Nyx', { questions: questions(1), notesDraft: null }).body)
      .toBe('It moves to Didn\u2019t happen on Nyx\u2019s vet page with your question.');
    expect(removeAppointmentCopy('Nyx', { questions: null, notesDraft: 'ask about the weight' }).body)
      .toBe('It moves to Didn\u2019t happen on Nyx\u2019s vet page with your notes.');
    expect(removeAppointmentCopy('Nyx', { questions: questions(4), notesDraft: 'x' }).body)
      .toBe('It moves to Didn\u2019t happen on Nyx\u2019s vet page with your 4 questions and your notes.');
    expect(removeAppointmentCopy('Nyx', { questions: '[]', notesDraft: '  ' }).body)
      .toBe('It moves to Didn\u2019t happen on Nyx\u2019s vet page.');
  });

  it('never says "Cancel" \u2014 the word iOS also uses for backing out of the dialog', () => {
    const copy = removeAppointmentCopy('Nyx', { questions: null, notesDraft: null });
    expect(`${copy.title} ${copy.body}`.toLowerCase()).not.toContain('cancel');
  });

  it('names the pet it was given, never a generic stand-in', () => {
    expect(removeAppointmentCopy('Juniper', { questions: null, notesDraft: null }).body).toContain('Juniper\u2019s');
  });
});

describe('no surface says the prep goes with a cancelled booking (CUL-2823 CV-07.4)', () => {
  const q = (n: number) =>
    JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `q${i}`, text: `Q${i}`, source: 'owner' })));
  const PREPS: [string | null, string | null][] = [[q(1), null], [q(4), null], [null, 'draft'], [q(2), 'draft'], [null, null]];

  it('the confirm and the edit note never say it leaves', () => {
    for (const [questions, notesDraft] of PREPS) {
      const said = [
        removeAppointmentCopy('Nyx', { questions, notesDraft }).body,
        appointmentPrepNote(questions, notesDraft) ?? '',
        cancelledKeptLine(questions, notesDraft) ?? '',
      ].join(' ');
      expect(said).not.toMatch(/go(es)? with it/i);
      expect(said).not.toMatch(/Nothing else in the record changes/);
    }
  });

  it('no caller in the app says it either: the string is gone from the source', () => {
    // The `goes` fate is deleted rather than unused. Scans the three doors and the model,
    // comments blanked, so a restored sentence reds here and not on a phone.
    const fs = jest.requireActual<typeof import('fs')>('fs');
    const path = jest.requireActual<typeof import('path')>('path');
    const root = path.join(__dirname, '..');
    for (const rel of [
      'lib/vetVisits.ts',
      'app/vet-visits/index.tsx',
      'app/vet-visits/edit-appointment.tsx',
      'components/vetvisits/AppointmentStrip.tsx',
      'components/vetvisits/AppointmentEditBody.tsx',
      'components/vetvisits/CancelledRow.tsx',
    ]) {
      const code = fs.readFileSync(path.join(root, rel), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      expect({ rel, hit: /go(es)? with it|'goes'/.test(code) }).toEqual({ rel, hit: false });
    }
  });
});

describe('cancelledKeptLine (CUL-2823 CV-07.2)', () => {
  const q = (n: number) =>
    JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `q${i}`, text: `Q${i}`, source: 'owner' })));

  it.each([
    [q(2), 'ask about ears', '2 questions and your notes kept'],
    [q(1), null, '1 question kept'],
    [q(3), '   ', '3 questions kept'],
    [null, 'draft', 'Your notes kept'],
    [null, null, null],
    ['{not json', '', null],
  ])('%s / %s', (questions, notes, expected) => {
    expect(cancelledKeptLine(questions, notes)).toBe(expected);
  });

  it('mentions notes only when hasNotesDraft says so', () => {
    expect(cancelledKeptLine(q(2), ' \n ')).not.toMatch(/notes/);
  });
});

describe('cancelledSnackCopy (CUL-2823, mock D1)', () => {
  const NOW = new Date(2026, 10, 14, 10, 0);
  const iso = composeScheduledAt(new Date(2026, 10, 6), new Date(2026, 10, 6, 15, 0));

  it('names the day and the reason beside the word for what happened', () => {
    expect(cancelledSnackCopy('didnt', iso, 'Recheck', NOW)).toBe('Didn\u2019t happen \u00b7 Nov 6 recheck');
    expect(cancelledSnackCopy('removed', iso, 'Recheck', NOW)).toBe('Removed \u00b7 Nov 6 recheck');
  });

  it('a booking with no reason is named by its day alone', () => {
    expect(cancelledSnackCopy('didnt', iso, null, NOW)).toBe('Didn\u2019t happen \u00b7 Nov 6');
    expect(cancelledSnackCopy('didnt', iso, '  ', NOW)).toBe('Didn\u2019t happen \u00b7 Nov 6');
  });

  it('carries no exclamation mark and never the word Cancel', () => {
    const said = cancelledSnackCopy('removed', iso, 'Annual', NOW);
    expect(said).not.toMatch(/!|cancel/i);
  });
});

describe('appointmentPrepNote has one fate (CUL-2823)', () => {
  it('takes no fate argument: the prep always stays', () => {
    expect(appointmentPrepNote.length).toBe(2);
  });
});

// CUL-987 D3 — the edit says it moves one pet's appointment, in a multi-pet account.
describe('appointmentEditScopeNote (CUL-987 D3)', () => {
  it('names the record’s pet in a multi-pet account', () => {
    expect(appointmentEditScopeNote('Pip', 2)).toBe('This changes Pip’s appointment only.');
    expect(appointmentEditScopeNote('Pip', 3)).toBe('This changes Pip’s appointment only.');
  });

  it('says nothing in a one-pet account, where there is nothing else it could change', () => {
    expect(appointmentEditScopeNote('Pip', 1)).toBeNull();
    expect(appointmentEditScopeNote('Pip', 0)).toBeNull();
  });
});

describe('appointmentDayReached (CUL-966)', () => {
  // The predicate behind the one control the notes screen may NOT offer early:
  // *Done* routes to "How did it go?", whose save marks the booking attended and
  // moves the vet report's window with no way back before VV-6's delete. Now that
  // the notes open at booking, this is what keeps that tap out of reach.
  //
  // Every instant here is built from LOCAL components — the CI matrix runs this at
  // UTC+14, UTC+12:45 and UTC−10, and a UTC literal answers a different question in
  // each (C-29).
  const NOW = new Date(2026, 8, 15, 12, 0);

  it('is false while the visit is still ahead', () => {
    expect(appointmentDayReached(new Date(2026, 9, 27, 15, 0).toISOString(), NOW)).toBe(false);
  });

  it('is TRUE all day on the day, from the first minute', () => {
    // An 8am appointment is "reached" at 00:01, and a 5pm one is still reached at
    // 9am — the owner walks in before the hour, and the screen is the reason they
    // are holding the phone. The question is the DAY, never the clock.
    expect(appointmentDayReached(new Date(2026, 8, 15, 17, 0).toISOString(), NOW)).toBe(true);
    expect(appointmentDayReached(new Date(2026, 8, 15, 8, 0).toISOString(), NOW)).toBe(true);
  });

  it('stays true once the day has passed — a booking with no visit logged still finishes', () => {
    // This is where `isToday` would have been wrong: the list's *Waiting on you*
    // bucket is exactly the owner who has a visit left to log.
    expect(appointmentDayReached(new Date(2026, 8, 11, 15, 0).toISOString(), NOW)).toBe(true);
  });

  it('is false on an unreadable timestamp — the gated control fails CLOSED', () => {
    expect(appointmentDayReached('not a date', NOW)).toBe(false);
  });

  it('compares DAY KEYS, not two spellings of an instant (C-40)', () => {
    // A local write produces `…T04:00:00.000Z` and PostgREST hands the same instant
    // back as `…T04:00:00+00:00`; '+' sorts before '.', so a lexical compare of the
    // raw strings drops a row at the exact-equality second. Both spellings of one
    // instant must answer identically here.
    const instant = new Date(2026, 8, 15, 9, 30);
    const withMillis = instant.toISOString();
    const withOffset = withMillis.replace('.000Z', '+00:00');
    expect(withOffset).not.toBe(withMillis);
    expect(appointmentDayReached(withOffset, NOW)).toBe(appointmentDayReached(withMillis, NOW));
  });
});

// §4.4 R2's one predicate: does a booking answer this visit's recheck?
describe('recheckBookingFor', () => {
  const visit0 = { id: 'v1', pet_id: 'pet-a', visited_at: '2026-09-16' };
  const at = (y: number, m: number, d: number, h = 9) => new Date(y, m - 1, d, h, 30).toISOString();
  const appt = (over: Partial<{ id: string; pet_id: string; scheduled_at: string; vet_visit_id: string | null; cancelled_at: string | null; deleted_at: string | null; reason: string | null }> = {}) => ({
    id: 'a1', pet_id: 'pet-a', scheduled_at: at(2026, 10, 28), vet_visit_id: null, cancelled_at: null, deleted_at: null,
    reason: null, ...over,
  });

  it('finds nothing when nothing is booked', () => {
    expect(recheckBookingFor(visit0, [])).toBeNull();
  });

  it('a later live booking for the pet answers it', () => {
    expect(recheckBookingFor(visit0, [appt()])?.id).toBe('a1');
  });

  it('the earliest of several later bookings answers it', () => {
    const hit = recheckBookingFor(visit0, [appt({ id: 'late', scheduled_at: at(2026, 12, 1) }), appt({ id: 'soon', scheduled_at: at(2026, 10, 2) })]);
    expect(hit?.id).toBe('soon');
  });

  it('a cancelled or deleted booking never answers it', () => {
    expect(recheckBookingFor(visit0, [appt({ cancelled_at: at(2026, 9, 20) })])).toBeNull();
    expect(recheckBookingFor(visit0, [appt({ deleted_at: at(2026, 9, 20) })])).toBeNull();
  });

  it('another pet’s booking never answers it', () => {
    expect(recheckBookingFor(visit0, [appt({ pet_id: 'pet-b' })])).toBeNull();
  });

  it('the booking this visit was logged from never answers its own recheck', () => {
    expect(recheckBookingFor(visit0, [appt({ vet_visit_id: 'v1', scheduled_at: at(2026, 10, 1) })])).toBeNull();
  });

  it('a booking on or before the visit day never answers it (a local-day compare)', () => {
    expect(recheckBookingFor(visit0, [appt({ scheduled_at: at(2026, 9, 16, 23) })])).toBeNull();
    expect(recheckBookingFor(visit0, [appt({ scheduled_at: at(2026, 9, 16, 0) })])).toBeNull();
    expect(recheckBookingFor(visit0, [appt({ scheduled_at: at(2026, 9, 17, 0) })])?.id).toBe('a1');
  });

  it('a booking that went on to be logged as a later visit still counts: it was booked', () => {
    expect(recheckBookingFor(visit0, [appt({ vet_visit_id: 'v2' })])?.id).toBe('a1');
  });

  it('the same instant in PostgREST’s spelling compares the same (C-40)', () => {
    const local = new Date(2026, 9, 28, 0, 0).toISOString();
    const hydrated = local.replace('.000Z', '+00:00');
    expect(hydrated).not.toBe(local);
    expect(recheckBookingFor(visit0, [appt({ scheduled_at: hydrated })])?.id).toBe('a1');
  });

  // CUL-2788 stopgap: the old "Set a date" wheel booked rechecks the owner never made, and
  // installed builds keep writing them, so every reason-'recheck' booking reads not booked.
  describe('a booking the old wheel may have written never answers it', () => {
    const midnight = (y: number, m: number, d: number) => new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();

    it('the wheel’s own row (recheck, local midnight) is not a booking', () => {
      expect(recheckBookingFor(visit0, [appt({ reason: 'recheck', scheduled_at: midnight(2026, 10, 28) })])).toBeNull();
    });

    it('nor is one that reads as having a time (written in another zone, or booked with one)', () => {
      // Midnight in UTC+14 is 10:00 UTC the day before; read anywhere else it shows a time.
      expect(recheckBookingFor(visit0, [appt({ reason: 'recheck', scheduled_at: '2026-10-27T10:00:00+00:00' })])).toBeNull();
      expect(recheckBookingFor(visit0, [appt({ reason: 'recheck' })])).toBeNull();
    });

    it('casing and padding do not let one through', () => {
      for (const reason of ['Recheck', ' RECHECK ', 'recheck\n']) {
        expect(isPhantomRecheckBooking({ reason })).toBe(true);
        expect(recheckBookingFor(visit0, [appt({ reason })])).toBeNull();
      }
    });

    it('it does not hide a real booking beside it', () => {
      const hit = recheckBookingFor(visit0, [appt({ id: 'ph', reason: 'recheck', scheduled_at: at(2026, 10, 2) }), appt({ id: 'real', reason: 'Dental cleaning' })]);
      expect(hit?.id).toBe('real');
    });

    it('a booking with any other reason, or none, still answers it (non-vacuity)', () => {
      expect(isPhantomRecheckBooking({ reason: null })).toBe(false);
      expect(isPhantomRecheckBooking({ reason: 'recheck with bloods' })).toBe(false);
      expect(recheckBookingFor(visit0, [appt({ reason: 'Dental cleaning' })])?.id).toBe('a1');
    });
  });
});

// CUL-3053 — what a visit screen says when a course or trial it started saved without
// the link. The reason is the shipped `claimLine`; this pins the sentence around it.
describe('newRecordNotLinkedCopy', () => {
  const now = new Date(2026, 11, 8);

  it('says nothing when the link landed or none was asked for', () => {
    expect(newRecordNotLinkedCopy(null, now)).toBeNull();
    expect(newRecordNotLinkedCopy({
      kind: 'course', linked: true, visitDay: '2026-09-16',
      verdict: { allowed: true, how: 'started_on_or_after', startedOn: '2026-09-20' },
    }, now)).toBeNull();
  });

  it('names the later visit for a medication started after it', () => {
    expect(newRecordNotLinkedCopy({
      kind: 'course', linked: false, visitDay: '2026-09-16',
      verdict: { allowed: false, reason: 'started_after_visit', startedOn: '2026-12-01', afterDay: '2026-11-14' },
    }, now)).toEqual({
      title: 'Saved, not linked to this visit',
      body: 'Started Dec 1, after the Nov 14 visit, so the medication is saved on its own. The vet report won’t list it under this visit.',
    });
  });

  it('never says a visit the owner is looking at is gone: its day is what is missing', () => {
    expect(newRecordNotLinkedCopy({
      kind: 'course', linked: false, visitDay: '',
      verdict: { allowed: false, reason: 'visit_gone' },
    }, now)?.body).toBe(
      'This visit has no date on record, so the medication is saved on its own. The vet report won’t list it under this visit.',
    );
  });

  it('names a diet trial as a diet trial', () => {
    expect(newRecordNotLinkedCopy({
      kind: 'trial', linked: false, visitDay: '2026-09-16',
      verdict: { allowed: false, reason: 'start_unreadable' },
    }, now)?.body).toBe(
      'No start date on record, so the diet trial is saved on its own. The vet report won’t list it under this visit.',
    );
  });
});
