// CUL-2822 — the recheck can be changed or cleared, driven against a REAL database
// (spec §4.5, CV-06.1 to CV-06.3).
//
// DONE WHEN: a cleared recheck leaves no Home ask, card line, plan tag or reminder.
//
// `node:sqlite` over the app's schema constants (the `lib/visitLinkWrites.test.ts`
// harness): every assertion is about what a row HOLDS after a write, or what a real reader
// says over those rows. Each reader of the recheck is driven three ways: with the date set
// (non-vacuity: the reader does speak), on a CLEARED date, and on a PAST date.
//
// The fixture is the spec's: Nyx, a visit on Sep 16 2026 that named a recheck around Oct 28.

const { DatabaseSync } = require('node:sqlite');

interface RawDb {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number };
    all(...params: unknown[]): Record<string, unknown>[];
  };
  close(): void;
}

let mockDb: RawDb;

const mockRunAsync = jest.fn(async (sql: string, params: unknown[] = []) =>
  mockDb.prepare(sql).run(...(params as never[])),
);
const mockGetAllAsync = jest.fn(async (sql: string, params: unknown[] = []) =>
  mockDb.prepare(sql).all(...(params as never[])),
);

jest.mock('./db', () => ({
  getDb: () => ({ runAsync: mockRunAsync, getAllAsync: mockGetAllAsync }),
}));
jest.mock('./supabase', () => ({ supabase: {} }));

const mockSyncVisits = jest.fn(async () => undefined);
jest.mock('./sync', () => ({
  syncPendingVetVisits: () => mockSyncVisits(),
  syncPendingMedications: jest.fn(async () => undefined),
  syncPendingDietTrials: jest.fn(async () => undefined),
  syncPendingVetDocuments: jest.fn(async () => undefined),
}));

import { BASE_SCHEMA_SQL } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { bindSnackbarBerth, useSnackbarStore } from '../store/snackbarStore';
import {
  buildVetVisitsCardModel,
  clearVisitRecheck,
  composeScheduledAt,
  readHomeAppointment,
  readRecheckBooking,
  readRecheckBookingsToName,
  readReminderInputs,
  readVetVisitDetail,
  readVetVisitsHome,
  readVisitLinks,
  readVisitPrefill,
  readVisitsForHistory,
  restoreVisitRecheck,
  updateVisitDetails,
} from './vetVisits';
import { planVetReminders } from './vetReminders';
import { visitToPlainText } from './visitShareText';
import { clearRecheckWithUndo, dismissRecheckUndo, setVisitRecheck } from './visitRecheckActions';
import { pinSuiteClock } from '../testUtils/pinnedClock';

// Fixtures here are 2026 dates, shown without a year only inside 2026: pin the year (CUL-3259).
pinSuiteClock();

const PET = 'pet-nyx';
const SEP = 'v-sep-16';
const SEEDED_AT = '2026-09-16T18:00:00.000Z';
const NOW = new Date(2026, 8, 20, 9, 0);

function seedVisit(id: string, day: string, nextVisitAt: string | null, over: { pet?: string; deleted?: boolean } = {}): void {
  mockDb
    .prepare(
      `INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, next_visit_at, deleted_at, channel, created_at, updated_at, synced)
       VALUES (?, ?, ?, 'Riverside Animal Hospital', ?, ?, 'in_clinic', ?, ?, 1)`,
    )
    .run(id, over.pet ?? PET, day, nextVisitAt, over.deleted ? SEEDED_AT : null, SEEDED_AT, SEEDED_AT);
}

function seedBooking(
  id: string,
  when: Date,
  over: { reason?: string | null; pet?: string; cancelled?: boolean; deleted?: boolean; visit?: string | null } = {},
): void {
  mockDb
    .prepare(
      `INSERT INTO vet_appointments (id, pet_id, scheduled_at, clinic_name, reason, vet_visit_id, cancelled_at, deleted_at,
                                     created_at, updated_at, synced)
       VALUES (?, ?, ?, 'Riverside Animal Hospital', ?, ?, ?, ?, ?, ?, 1)`,
    )
    .run(
      id, over.pet ?? PET, composeScheduledAt(when, null), over.reason === undefined ? 'recheck' : over.reason,
      over.visit ?? null, over.cancelled ? SEEDED_AT : null, over.deleted ? SEEDED_AT : null, SEEDED_AT, SEEDED_AT,
    );
}

const visitRow = (id = SEP) => mockDb.prepare('SELECT * FROM vet_visits WHERE id = ?').all(id)[0];
const count = (table: string) => Number(mockDb.prepare(`SELECT COUNT(*) AS n FROM ${table}`).all()[0].n);
const without = (r: Record<string, unknown>, cols: string[]) =>
  Object.fromEntries(Object.entries(r).filter(([c]) => !cols.includes(c)));
/** The columns a recheck write may move. Everything else on the row must be byte-identical. */
const RECHECK_WRITE = ['next_visit_at', 'updated_at', 'synced', 'sync_attempts', 'sync_error'];

function setNext(value: string | null): void {
  mockDb.prepare('UPDATE vet_visits SET next_visit_at = ? WHERE id = ?').run(value, SEP);
}

/** Everything any surface says about the visit's recheck, read through the real readers. */
async function everyReader(now: Date = NOW) {
  const home = await readVetVisitsHome(PET, now);
  const detail = await readVetVisitDetail(SEP);
  const links = await readVisitLinks([{ id: SEP, next_visit_at: detail!.visit.next_visit_at, pet_id: PET, visited_at: '2026-09-16' }]);
  const reminders = await readReminderInputs();
  return {
    // The vet page's list row and the Pet tab card's line: the plan tags.
    listTags: home.visits[0].tags.map((t) => t.label),
    cardText: JSON.stringify(buildVetVisitsCardModel(home, now)),
    // The visit page's plan: the detail's own links.
    detailHasNextVisit: detail!.links.hasNextVisit,
    detailNextVisitAt: detail!.links.nextVisitAt,
    linksHasNextVisit: links.get(SEP)!.hasNextVisit,
    // Copy as text and Share.
    shareText: visitToPlainText(detail!, 'Nyx', now),
    // The booking sheet's seeded date.
    seededDate: (await readVisitPrefill(PET)).suggestedDate,
    // History's row for the visit.
    historyText: JSON.stringify(await readVisitsForHistory(PET)),
    // Home's strip and its passed-day ask.
    homeStrip: await readHomeAppointment(PET, now),
    // The reminder plan, over every live booking on the device.
    reminders: planVetReminders({ now, appointments: reminders.appointments, petNames: new Map([[PET, 'Nyx']]) }),
    recheckBooking: await readRecheckBooking({ id: SEP, pet_id: PET, visited_at: '2026-09-16' }, now),
  };
}

beforeEach(() => {
  mockRunAsync.mockClear();
  mockSyncVisits.mockClear();
  useSnackbarStore.getState().hide();
  mockDb = new DatabaseSync(':memory:') as RawDb;
  mockDb.exec(BASE_SCHEMA_SQL);
  mockDb.exec(MEDICATION_SCHEMA_SQL);
  mockDb.exec(DIET_TRIAL_SCHEMA_SQL);
  seedVisit(SEP, '2026-09-16', '2026-10-28');
});

afterEach(() => {
  useSnackbarStore.getState().hide();
  mockDb.close();
});

describe('Set writes the date and nothing else (CV-06.1)', () => {
  it('moves the date, re-queues the row, and creates no booking', async () => {
    const before = visitRow();
    await setVisitRecheck(SEP, '2026-11-11');
    const after = visitRow();
    expect(after.next_visit_at).toBe('2026-11-11');
    expect(after.synced).toBe(0);
    expect(after.updated_at).not.toBe(before.updated_at);
    expect(without(after, RECHECK_WRITE)).toEqual(without(before, RECHECK_WRITE));
    expect(count('vet_appointments')).toBe(0);
    expect(mockSyncVisits).toHaveBeenCalledTimes(1);
  });

  it('refuses anything that is not a day, before writing', async () => {
    await expect(setVisitRecheck(SEP, '2026-11-11T00:00:00.000Z')).rejects.toThrow();
    expect(visitRow().next_visit_at).toBe('2026-10-28');
    expect(mockSyncVisits).not.toHaveBeenCalled();
  });

  it('throws on a visit that is gone, never a quiet success', async () => {
    await expect(setVisitRecheck('v-missing', '2026-11-11')).rejects.toThrow();
  });
});

describe('Clear the recheck writes null and nothing else (CV-06.1)', () => {
  it('nulls the date, re-queues the row, moves no other column and no other row', async () => {
    seedVisit('v-jul', '2026-07-16', '2026-08-01');
    seedBooking('a-real', new Date(2026, 9, 29), { reason: 'Dental cleaning' });
    const before = visitRow();
    const otherBefore = visitRow('v-jul');
    const bookingBefore = mockDb.prepare('SELECT * FROM vet_appointments').all();

    expect(await clearVisitRecheck(SEP)).toBe('2026-10-28');

    const after = visitRow();
    expect(after.next_visit_at).toBeNull();
    expect(after.synced).toBe(0);
    expect(after.sync_attempts).toBe(0);
    expect(after.updated_at).not.toBe(before.updated_at);
    expect(without(after, RECHECK_WRITE)).toEqual(without(before, RECHECK_WRITE));
    expect(visitRow('v-jul')).toEqual(otherBefore);
    // A booking is never cancelled, deleted or re-queued by a clear (PM, 2026-12-01).
    expect(mockDb.prepare('SELECT * FROM vet_appointments').all()).toEqual(bookingBefore);
  });

  it('a visit that names no recheck is not written: its version does not move', async () => {
    setNext(null);
    const before = visitRow();
    expect(await clearVisitRecheck(SEP)).toBeNull();
    expect(visitRow()).toEqual(before);
  });

  it('compare-and-set: a date that arrives between the read and the write is kept, and nothing is cleared', async () => {
    // A pull landing another phone's newer date inside the gap. Hydration writes synced rows.
    mockGetAllAsync.mockImplementationOnce(async (sql: string, params: unknown[] = []) => {
      const rows = mockDb.prepare(sql).all(...(params as never[]));
      setNext('2026-12-02');
      return rows;
    });
    expect(await clearVisitRecheck(SEP)).toBeNull();
    expect(visitRow().next_visit_at).toBe('2026-12-02');
    expect(visitRow().synced).toBe(1);
  });

  it('throws on a visit that is gone or deleted', async () => {
    seedVisit('v-del', '2026-08-01', '2026-09-01', { deleted: true });
    await expect(clearVisitRecheck('v-missing')).rejects.toThrow();
    await expect(clearVisitRecheck('v-del')).rejects.toThrow();
    expect(visitRow('v-del').next_visit_at).toBe('2026-09-01');
  });
});

describe('Undo puts the date back only while none is set', () => {
  it('restores the cleared date', async () => {
    await clearVisitRecheck(SEP);
    expect(await restoreVisitRecheck(SEP, '2026-10-28')).toBe(true);
    expect(visitRow().next_visit_at).toBe('2026-10-28');
    expect(visitRow().synced).toBe(0);
  });

  it('never overwrites a recheck set since the clear', async () => {
    await clearVisitRecheck(SEP);
    await updateVisitDetails(SEP, { nextVisitAt: '2026-12-02' });
    expect(await restoreVisitRecheck(SEP, '2026-10-28')).toBe(false);
    expect(visitRow().next_visit_at).toBe('2026-12-02');
  });

  it('does not bring a date back onto a deleted visit', async () => {
    await clearVisitRecheck(SEP);
    mockDb.prepare('UPDATE vet_visits SET deleted_at = ? WHERE id = ?').run(SEEDED_AT, SEP);
    expect(await restoreVisitRecheck(SEP, '2026-10-28')).toBe(false);
    expect(visitRow().next_visit_at).toBeNull();
  });

  it('refuses a value that is not a day', async () => {
    await clearVisitRecheck(SEP);
    await expect(restoreVisitRecheck(SEP, 'Oct 28')).rejects.toThrow();
  });
});

describe('the clear, as the hosts call it: one net, the Undo (C-21)', () => {
  it('clears, pushes, tells the host, and arms an Undo that restores', async () => {
    const onChanged = jest.fn();
    expect(await clearRecheckWithUndo(SEP, onChanged)).toBe('2026-10-28');
    expect(visitRow().next_visit_at).toBeNull();
    expect(mockSyncVisits).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledTimes(1);

    // The snackbar waits out the sheet's dismiss before it shows.
    await new Promise((r) => setTimeout(r, 400));
    const payload = useSnackbarStore.getState().payload;
    expect(payload?.message).toBe('Recheck cleared · Oct 28');
    expect(payload?.actionLabel).toBe('Undo');

    await payload!.onAction!();
    expect(visitRow().next_visit_at).toBe('2026-10-28');
    expect(mockSyncVisits).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenCalledTimes(2);
    // The host is told what the record now holds: null after the clear, the date after the Undo.
    expect(onChanged.mock.calls).toEqual([[null], ['2026-10-28']]);
  });

  it('a host that leaves takes its own Undo down, and never another surface’s snackbar', async () => {
    await clearRecheckWithUndo(SEP, jest.fn());
    await new Promise((r) => setTimeout(r, 400));
    expect(useSnackbarStore.getState().visible).toBe(true);
    dismissRecheckUndo();
    expect(useSnackbarStore.getState().visible).toBe(false);

    await restoreVisitRecheck(SEP, '2026-10-28');
    await clearRecheckWithUndo(SEP, jest.fn());
    await new Promise((r) => setTimeout(r, 400));
    useSnackbarStore.getState().show({ message: 'Off this visit · Zyrtec' });
    dismissRecheckUndo();
    expect(useSnackbarStore.getState().visible).toBe(true);
    expect(useSnackbarStore.getState().payload?.message).toBe('Off this visit · Zyrtec');
  });

  it('a host that leaves while its Undo is held for a completion card: it never returns (CUL-3261)', async () => {
    const cards = { visible: true, incoming: null as unknown, payload: { eventId: 'card' } as unknown };
    const listeners = new Set<() => void>();
    bindSnackbarBerth({ getState: () => cards, subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); } });
    try {
      await clearRecheckWithUndo(SEP, jest.fn());
      await new Promise((r) => setTimeout(r, 400));
      expect(useSnackbarStore.getState().visible).toBe(false);
      dismissRecheckUndo();
      cards.visible = false;
      listeners.forEach((l) => l());
      await new Promise((r) => setTimeout(r, 400));
      expect(useSnackbarStore.getState().visible).toBe(false);
    } finally {
      bindSnackbarBerth({ getState: () => ({ visible: false, incoming: null, payload: null }), subscribe: () => () => undefined });
    }
  });

  it('a host that leaves INSIDE the wait before the Undo shows: it never appears (adversarial pass 2)', async () => {
    await clearRecheckWithUndo(SEP, jest.fn());
    await new Promise((r) => setTimeout(r, 50));
    dismissRecheckUndo();
    await new Promise((r) => setTimeout(r, 450));
    expect(useSnackbarStore.getState().visible).toBe(false);
    expect(useSnackbarStore.getState().payload?.message).not.toBe('Recheck cleared · Oct 28');
  });

  it('leaving while the Undo shows never cancels a snackbar another surface has queued behind it', async () => {
    await clearRecheckWithUndo(SEP, jest.fn());
    await new Promise((r) => setTimeout(r, 400));
    // A take off's Undo, queued with the sheet's dismiss delay, as `lib/visitLinkActions` does.
    useSnackbarStore.getState().show({ message: 'Off this visit · Zyrtec', actionLabel: 'Undo', onAction: jest.fn() }, { delayMs: 350 });
    dismissRecheckUndo();
    expect(useSnackbarStore.getState().visible).toBe(false);
    await new Promise((r) => setTimeout(r, 400));
    expect(useSnackbarStore.getState().visible).toBe(true);
    expect(useSnackbarStore.getState().payload?.message).toBe('Off this visit · Zyrtec');
  });

  it('an Undo that lapsed is not remembered: a later leave hides nothing of anyone’s', async () => {
    await clearRecheckWithUndo(SEP, jest.fn());
    await new Promise((r) => setTimeout(r, 400));
    useSnackbarStore.getState().show({ message: 'Off this visit · Zyrtec' });
    dismissRecheckUndo();
    expect(useSnackbarStore.getState().visible).toBe(true);
  });

  it('a clear that found a newer date says nothing was cleared, and claims neither cause', async () => {
    mockGetAllAsync.mockImplementationOnce(async (sql: string, params: unknown[] = []) => {
      const rows = mockDb.prepare(sql).all(...(params as never[]));
      setNext('2026-12-02');
      return rows;
    });
    const onChanged = jest.fn();
    expect(await clearRecheckWithUndo(SEP, onChanged)).toBeNull();
    expect(onChanged).toHaveBeenCalledWith(undefined);
    await new Promise((r) => setTimeout(r, 400));
    expect(useSnackbarStore.getState().payload?.message).toBe('The recheck had already changed. Nothing was cleared.');
  });

  it('an Undo after a newer Set leaves the newer date and says so', async () => {
    await clearRecheckWithUndo(SEP, jest.fn());
    await new Promise((r) => setTimeout(r, 400));
    const payload = useSnackbarStore.getState().payload;
    await updateVisitDetails(SEP, { nextVisitAt: '2026-12-02' });
    await payload!.onAction!();
    expect(visitRow().next_visit_at).toBe('2026-12-02');
    expect(useSnackbarStore.getState().payload?.message).toBe('That recheck could not go back. Set it again from the visit.');
  });

  it('a recheck already cleared arms no Undo and pushes nothing', async () => {
    setNext(null);
    expect(await clearRecheckWithUndo(SEP, jest.fn())).toBeNull();
    await new Promise((r) => setTimeout(r, 400));
    expect(useSnackbarStore.getState().payload?.actionLabel).toBeUndefined();
    expect(mockSyncVisits).not.toHaveBeenCalled();
  });
});

describe('every recheck reader, on a set, a cleared and a past date (CV-06.2)', () => {
  it('SET (non-vacuity): each reader that names a recheck names this one', async () => {
    const r = await everyReader();
    expect(r.listTags).toEqual(['Recheck around Oct 28']);
    expect(r.cardText).toContain('echeck around Oct 28');
    expect(r.detailHasNextVisit).toBe(true);
    expect(r.detailNextVisitAt).toBe('2026-10-28');
    expect(r.linksHasNextVisit).toBe(true);
    expect(r.shareText).toContain('Recheck around Oct 28');
    expect(r.seededDate).toBe('2026-10-28');
    // A recheck that is only a date was never an appointment: Home and the reminder are silent.
    expect(r.homeStrip).toBeNull();
    expect(r.reminders).toEqual([]);
  });

  it('CLEARED: no plan tag, card line, page line, share line, seeded date, Home ask or reminder', async () => {
    await clearVisitRecheck(SEP);
    const r = await everyReader();
    expect(r.listTags).toEqual([]);
    expect(r.cardText).not.toMatch(/recheck|Oct 28|Next visit/i);
    expect(r.detailHasNextVisit).toBe(false);
    expect(r.detailNextVisitAt).toBeNull();
    expect(r.linksHasNextVisit).toBe(false);
    expect(r.shareText).not.toMatch(/recheck|Oct 28/i);
    expect(r.seededDate).toBeNull();
    expect(r.historyText).not.toMatch(/recheck|Oct 28/i);
    expect(r.homeStrip).toBeNull();
    expect(r.reminders).toEqual([]);
    expect(r.recheckBooking).toBeNull();
  });

  it('CLEARED, then looked at on the old date and weeks after it: still nothing', async () => {
    await clearVisitRecheck(SEP);
    for (const now of [new Date(2026, 9, 28, 9), new Date(2026, 9, 29, 9), new Date(2026, 11, 1, 9)]) {
      const r = await everyReader(now);
      expect(r.listTags).toEqual([]);
      expect(r.homeStrip).toBeNull();
      expect(r.reminders).toEqual([]);
      expect(r.cardText).not.toMatch(/recheck|Oct 28/i);
    }
  });

  it('PAST-DATED: a recheck whose day has gone raises no Home ask and no reminder', async () => {
    // On the day, the day after, and five weeks on: the date is a fact on the visit, never an ask.
    for (const now of [new Date(2026, 9, 28, 9), new Date(2026, 9, 29, 9), new Date(2026, 11, 1, 9)]) {
      const r = await everyReader(now);
      expect(r.homeStrip).toBeNull();
      expect(r.reminders).toEqual([]);
      expect(r.listTags).toEqual(['Recheck around Oct 28']);
    }
  });

  it('CLEARED then UNDONE: every reader names it again', async () => {
    await clearVisitRecheck(SEP);
    await restoreVisitRecheck(SEP, '2026-10-28');
    const r = await everyReader();
    expect(r.listTags).toEqual(['Recheck around Oct 28']);
    expect(r.shareText).toContain('Recheck around Oct 28');
  });
});

describe('a booking outlives a cleared recheck, and the sheet names it (PM, 2026-12-01)', () => {
  const VISIT = { id: SEP, pet_id: PET, visited_at: '2026-09-16' };

  it('Home still shows a booking made through Book it after the date is cleared (the loud side, stated)', async () => {
    seedBooking('a-book-it', new Date(2026, 8, 22));
    await clearVisitRecheck(SEP);
    const strip = await readHomeAppointment(PET, NOW);
    expect(strip).not.toBeNull();
    // The booking is its own row with its own Remove: the clear did not touch it.
    expect(mockDb.prepare('SELECT cancelled_at, deleted_at FROM vet_appointments').all()).toEqual([
      { cancelled_at: null, deleted_at: null },
    ]);
  });

  it('names a live recheck booking after the visit, by its day', async () => {
    seedBooking('a-book-it', new Date(2026, 9, 28));
    expect(await readRecheckBookingsToName(VISIT, NOW)).toEqual([
      { id: 'a-book-it', day: 'Oct 28', where: 'Riverside Animal Hospital' },
    ]);
  });

  it('names the booking that answers the recheck, whatever its reason', async () => {
    seedBooking('a-dental', new Date(2026, 9, 29), { reason: 'Dental cleaning' });
    expect((await readRecheckBookingsToName(VISIT, NOW)).map((b) => b.id)).toEqual(['a-dental']);
  });

  it('names every one of them, earliest first', async () => {
    seedBooking('a-late', new Date(2026, 10, 12));
    seedBooking('a-early', new Date(2026, 9, 28));
    seedBooking('a-dental', new Date(2026, 9, 30), { reason: 'Dental cleaning' });
    expect((await readRecheckBookingsToName(VISIT, NOW)).map((b) => b.id)).toEqual(['a-early', 'a-dental', 'a-late']);
  });

  it('never names a cancelled, deleted or logged booking, or another pet’s', async () => {
    seedBooking('a-cancelled', new Date(2026, 9, 28), { cancelled: true });
    seedBooking('a-deleted', new Date(2026, 9, 28), { deleted: true });
    seedBooking('a-logged', new Date(2026, 9, 28), { visit: 'v-oct' });
    seedBooking('a-other-pet', new Date(2026, 9, 28), { pet: 'pet-moss' });
    expect(await readRecheckBookingsToName(VISIT, NOW)).toEqual([]);
  });

  it('names a recheck booking Home still asks about even on or before the visit day (a visit date corrected later)', async () => {
    // Booked for Sep 15 from a visit first logged as Sep 1, then corrected to Sep 16.
    seedBooking('a-before', new Date(2026, 8, 15));
    seedBooking('a-same-day', new Date(2026, 8, 16));
    expect(await readHomeAppointment(PET, NOW)).not.toBeNull();
    expect((await readRecheckBookingsToName(VISIT, NOW)).map((b) => b.id)).toEqual(['a-before', 'a-same-day']);
  });

  it('every live recheck booking Home or the reminder can ask about is one the sheet names', async () => {
    seedBooking('a-1', new Date(2026, 8, 10));
    seedBooking('a-2', new Date(2026, 8, 22));
    seedBooking('a-3', new Date(2026, 10, 2));
    const named = new Set((await readRecheckBookingsToName(VISIT, NOW)).map((b) => b.id));
    const live = (await readReminderInputs()).appointments.filter((a) => a.pet_id === PET && a.reason === 'recheck');
    expect(live.length).toBe(3);
    for (const a of live) expect(named.has(a.id)).toBe(true);
  });

  it('a booking with another reason on or before the visit day is not named', async () => {
    seedBooking('a-vaccines', new Date(2026, 8, 10), { reason: 'Vaccines' });
    expect(await readRecheckBookingsToName(VISIT, NOW)).toEqual([]);
  });

  it('a later booking with another reason that is NOT the answering one is not named', async () => {
    seedBooking('a-first', new Date(2026, 9, 20), { reason: 'Vaccines' });
    seedBooking('a-second', new Date(2026, 10, 20), { reason: 'Dental cleaning' });
    expect((await readRecheckBookingsToName(VISIT, NOW)).map((b) => b.id)).toEqual(['a-first']);
  });
});
