// CUL-2823 (Correct the visit PR-07; spec §4.5 D4, CV-07.1 to CV-07.3) — a cancelled
// booking comes back.
//
// The production writers (`cancelVetAppointment`, `restoreVetAppointment`), the production
// readers (`readCancelledAppointments`, `readVetVisitsHome`) and the production drain, over
// the runtime schema in node:sqlite against an emulated server: the harness
// `lib/syncVetAppointmentsRegen.test.ts` uses, for the same reason (C-39: a mock narrower
// than the API cannot see a zero-row write). What is under test:
//
//   • the questions and the notes draft are the same bytes after cancel and restore;
//   • a booking that is both logged and cancelled is never produced, and never restored;
//   • the list holds exactly the cancelled, unlogged, undeleted bookings of ONE pet;
//   • a restored booking is under Next or Waiting on you by its date;
//   • the restore reaches the server as `cancelled_at: null` and rebuilds the pet's Signal,
//     which is what makes the care state read it as booked again.

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

type Row = Record<string, unknown>;
type ServerError = { code?: string; message: string };
type ServerAnswer = { data: { id: string }[] | null; error: ServerError | null };

// `mock`-prefixed so the factories below may read them; they are read at call time.
const mockLocal = { db: null as InstanceType<typeof DatabaseSync> | null };

const mockServer = {
  rows: new Map<string, Map<string, Row>>(),
  /** A table named here answers every write with this (a dropped connection). */
  answers: new Map<string, ServerAnswer>(),
  /** A row named here (by id) is refused with this. */
  refuse: new Map<string, ServerError>(),
  /** A write to a table named here waits until the test opens it: a slow request. */
  slow: new Map<string, Promise<void>>(),
  /** Every server-stamped write, so a pushed row reads as newer on the next pull (migration 107). */
  clock: Date.parse('2026-11-15T12:00:00.000Z'),
};

const mockRegen = jest.fn<void, [string]>();

function mockServerTable(table: string): Map<string, Row> {
  if (!mockServer.rows.has(table)) mockServer.rows.set(table, new Map());
  return mockServer.rows.get(table)!;
}

/** One upsert statement: every row lands, or none does. */
function mockServerWrite(table: string, payload: Row[]): ServerAnswer {
  const forced = mockServer.answers.get(table);
  if (forced) return forced;
  for (const row of payload) {
    const refused = mockServer.refuse.get(String(row.id));
    if (refused) return { data: null, error: refused };
  }
  for (const row of payload) {
    mockServer.clock += 1000;
    mockServerTable(table).set(String(row.id), { ...row, updated_at: new Date(mockServer.clock).toISOString() });
  }
  return { data: payload.map((r) => ({ id: String(r.id) })), error: null };
}

/** A read: every chained filter is accepted and ignored; the table's rows come back once. */
function mockServerRead(table: string) {
  const rows = [...mockServerTable(table).values()];
  const answer = { data: rows, error: null };
  const query: Record<string, unknown> = {};
  for (const m of ['order', 'range', 'gte', 'eq', 'is', 'in', 'lte', 'lt', 'gt', 'not', 'limit', 'neq']) {
    query[m] = () => query;
  }
  query.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(answer).then(resolve, reject);
  return query;
}

function mockServerFrom(table: string) {
  return {
    upsert: (payload: Row | Row[]) => ({
      select: async () => {
        await mockServer.slow.get(table);
        return mockServerWrite(table, Array.isArray(payload) ? payload : [payload]);
      },
    }),
    select: () => mockServerRead(table),
  };
}

/** The expo-sqlite surface over node:sqlite, returning `{ changes }` as expo-sqlite does (C-39). */
function mockAdapter() {
  const db = () => {
    if (!mockLocal.db) throw new Error('no local database');
    return mockLocal.db;
  };
  return {
    runAsync: async (sql: string, params: unknown[] = []) => {
      const r = db().prepare(sql).run(...(params as never[]));
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
    },
    getAllAsync: async (sql: string, params: unknown[] = []) => db().prepare(sql).all(...(params as never[])),
    getFirstAsync: async (sql: string, params: unknown[] = []) =>
      db().prepare(sql).get(...(params as never[])) ?? null,
    execAsync: async (sql: string) => {
      db().exec(sql);
    },
    withTransactionAsync: async (cb: () => Promise<void>) => {
      db().exec('BEGIN');
      try {
        await cb();
        db().exec('COMMIT');
      } catch (e) {
        db().exec('ROLLBACK');
        throw e;
      }
    },
  };
}

jest.mock('expo-sqlite', () => ({ openDatabaseSync: () => mockAdapter() }));
jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }) },
    from: (table: string) => mockServerFrom(table),
  },
}));
jest.mock('./signal', () => ({ triggerSignalRegenDebounced: (petId: string) => mockRegen(petId) }));
jest.mock('./storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn() }));
jest.mock('./dailyRecapOffer', () => ({
  surfaceOfferForValueMoment: jest.fn().mockResolvedValue(undefined),
}));

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { NOTIFICATION_SCHEMA_SQL } from './notificationPreferences';
import { hydrateFromCloud, notifySignedOut, syncPendingVetAppointments } from './sync';
import {
  bookVetAppointment,
  cancelVetAppointment,
  logVisitFromAppointment,
  readAppointmentById,
  readCancelledAppointments,
  readVetVisitsHome,
  restoreVetAppointment,
  saveAppointmentQuestions,
  saveNotesDraft,
  type AppointmentQuestion,
} from './vetVisits';

const PET = 'pet-1';
const OTHER_PET = 'pet-2';
const DAY = 24 * 60 * 60 * 1000;

// Anchored to the real clock (C-29): the readers split on today.
const daysFromNow = (n: number) => {
  const d = new Date(Date.now() + n * DAY);
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
};

const QUESTIONS: AppointmentQuestion[] = [
  { id: 'q1', text: 'Is the ear still inflamed?', source: 'owner', source_ref: null, asked_at: '2026-09-16T15:10:00.000Z' },
  { id: 'q2', text: 'Can we stop the drops?', source: 'owner', source_ref: null, asked_at: null },
];
const NOTES = 'Left ear, 10 days of drops.\nRecheck in two weeks. ' + 'x'.repeat(1700);

const localRow = (id: string) =>
  mockLocal.db!.prepare('SELECT * FROM vet_appointments WHERE id = ?').get(id) as Row;
const setColumn = (id: string, column: 'vet_visit_id' | 'deleted_at' | 'cancelled_at', value: string | null) =>
  mockLocal.db!.prepare(`UPDATE vet_appointments SET ${column} = ? WHERE id = ?`).run(value, id);

/** A booking with two questions and a notes draft. */
async function preparedBooking(scheduledAt: string, petId: string = PET, reason: string | null = 'Recheck'): Promise<string> {
  const id = await bookVetAppointment({ petId, scheduledAt, clinicName: 'Oak Vets', reason });
  await saveAppointmentQuestions(id, QUESTIONS);
  await saveNotesDraft(id, NOTES);
  return id;
}

beforeEach(async () => {
  mockLocal.db = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL]) {
    mockLocal.db.exec(sql);
  }
  await applyColumnUpgrades(async (sql) => mockLocal.db!.exec(sql));
  mockServer.rows.clear();
  mockServer.answers.clear();
  mockServer.refuse.clear();
  mockServer.slow.clear();
  mockRegen.mockClear();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  mockLocal.db?.close();
  mockLocal.db = null;
});

describe('CV-07.3: questions and notes are unchanged through cancel and restore', () => {
  it('the same bytes before, while cancelled, and after', async () => {
    const id = await preparedBooking(daysFromNow(-6));
    const before = localRow(id);
    expect(before.questions).toBe(JSON.stringify(QUESTIONS));
    expect(before.notes_draft).toBe(NOTES);

    await cancelVetAppointment(id);
    const during = localRow(id);
    expect(during.cancelled_at).toEqual(expect.any(String));
    expect(during.questions).toBe(before.questions);
    expect(during.notes_draft).toBe(before.notes_draft);

    await restoreVetAppointment(id);
    const after = localRow(id);
    expect(after.cancelled_at).toBeNull();
    expect(after.questions).toBe(before.questions);
    expect(after.notes_draft).toBe(before.notes_draft);
    // Nothing else of the booking moved either.
    for (const col of ['pet_id', 'scheduled_at', 'clinic_name', 'vet_name', 'reason', 'vet_visit_id', 'deleted_at', 'created_at']) {
      expect({ col, v: after[col] }).toEqual({ col, v: before[col] });
    }
  });

  it('the restore queues the row and moves its version, so the push carries it (C-23)', async () => {
    const id = await preparedBooking(daysFromNow(3));
    await cancelVetAppointment(id, new Date('2026-11-20T10:00:00.000Z'));
    await syncPendingVetAppointments();
    expect(localRow(id)).toMatchObject({ synced: 1 });

    await restoreVetAppointment(id, new Date('2026-11-20T10:00:05.000Z'));
    expect(localRow(id)).toMatchObject({ synced: 0, sync_attempts: 0, sync_error: null, updated_at: '2026-11-20T10:00:05.000Z' });
  });
});

describe('CV-07.1: a booking logged as a visit is never cancelled, and never restored', () => {
  it('cancel refuses a logged booking: zero rows, throws, and the row is untouched', async () => {
    const id = await preparedBooking(daysFromNow(-2));
    setColumn(id, 'vet_visit_id', 'visit-1');
    const before = localRow(id);
    await expect(cancelVetAppointment(id)).rejects.toThrow(/cancel matched no row/);
    expect(localRow(id)).toEqual(before);
    expect(localRow(id).cancelled_at).toBeNull();
  });

  it('no sequence of these writers leaves a row both logged and cancelled', async () => {
    const id = await preparedBooking(daysFromNow(-2));
    await cancelVetAppointment(id);
    await restoreVetAppointment(id);
    setColumn(id, 'vet_visit_id', 'visit-1');
    await expect(cancelVetAppointment(id)).rejects.toThrow();
    await expect(restoreVetAppointment(id)).rejects.toThrow();
    const both = mockLocal.db!
      .prepare('SELECT COUNT(*) AS n FROM vet_appointments WHERE vet_visit_id IS NOT NULL AND cancelled_at IS NOT NULL')
      .get() as { n: number };
    expect(both.n).toBe(0);
  });

  it('logging a visit from a booking cancelled under the screen clears the cancel (the real writer)', async () => {
    // The after-visit screen holds the row it opened with. A cancel lands underneath it
    // (another phone, a pull), then the owner saves: the visit happened, so the booking
    // is logged and NOT cancelled, never both.
    const id = await preparedBooking(daysFromNow(-2));
    const held = (await readAppointmentById(id))!;
    await cancelVetAppointment(id);

    const visitId = await logVisitFromAppointment({ appointment: held, visitedAt: '2026-11-27' });
    expect(localRow(id)).toMatchObject({ vet_visit_id: visitId, cancelled_at: null, synced: 0 });
    const both = mockLocal.db!
      .prepare('SELECT COUNT(*) AS n FROM vet_appointments WHERE vet_visit_id IS NOT NULL AND cancelled_at IS NOT NULL')
      .get() as { n: number };
    expect(both.n).toBe(0);
    // And it is in neither booking list: it is a visit now.
    expect(await readCancelledAppointments(PET)).toEqual([]);
    const home = await readVetVisitsHome(PET);
    expect([home.next, ...home.later, ...home.awaiting].filter(Boolean)).toEqual([]);
    expect(home.visits.map((v) => v.id)).toEqual([visitId]);
  });

  it('restore refuses a row another device left both logged and cancelled', async () => {
    // Not producible from this phone; a pull could still bring one. It stays out of the
    // list and cannot be put back into Next beside the visit it became.
    const id = await preparedBooking(daysFromNow(-2));
    setColumn(id, 'cancelled_at', '2026-11-20T10:00:00.000Z');
    setColumn(id, 'vet_visit_id', 'visit-1');
    await expect(restoreVetAppointment(id)).rejects.toThrow(/restore matched no cancelled row/);
    expect(localRow(id).cancelled_at).toBe('2026-11-20T10:00:00.000Z');
    expect(await readCancelledAppointments(PET)).toEqual([]);
  });

  it('restore throws on a live row, a deleted row and a missing one (C-39)', async () => {
    const live = await preparedBooking(daysFromNow(2));
    await expect(restoreVetAppointment(live)).rejects.toThrow(/restore matched no cancelled row/);

    const deleted = await preparedBooking(daysFromNow(2));
    await cancelVetAppointment(deleted);
    setColumn(deleted, 'deleted_at', '2026-11-21T10:00:00.000Z');
    await expect(restoreVetAppointment(deleted)).rejects.toThrow(/restore matched no cancelled row/);
    expect(localRow(deleted).cancelled_at).toEqual(expect.any(String));

    await expect(restoreVetAppointment('gone')).rejects.toThrow(/restore matched no cancelled row/);
  });

  it('a second cancel keeps the first answer; a second restore is refused', async () => {
    const id = await preparedBooking(daysFromNow(-2));
    await cancelVetAppointment(id, new Date('2026-11-20T10:00:00.000Z'));
    await cancelVetAppointment(id, new Date('2026-11-21T10:00:00.000Z'));
    expect(localRow(id).cancelled_at).toBe('2026-11-20T10:00:00.000Z');
    await restoreVetAppointment(id);
    await expect(restoreVetAppointment(id)).rejects.toThrow();
  });
});

describe('CV-07.2: the Didn\u2019t happen list', () => {
  it('holds exactly this pet\u2019s cancelled, unlogged, undeleted bookings', async () => {
    const cancelled = await preparedBooking(daysFromNow(-6));
    const live = await preparedBooking(daysFromNow(4));
    const logged = await preparedBooking(daysFromNow(-9));
    const deleted = await preparedBooking(daysFromNow(-12));
    const otherPets = await preparedBooking(daysFromNow(-6), OTHER_PET);
    await cancelVetAppointment(cancelled);
    await cancelVetAppointment(deleted);
    await cancelVetAppointment(otherPets);
    setColumn(deleted, 'deleted_at', '2026-11-21T10:00:00.000Z');
    setColumn(logged, 'cancelled_at', '2026-11-20T10:00:00.000Z');
    setColumn(logged, 'vet_visit_id', 'visit-1');

    const rows = await readCancelledAppointments(PET);
    expect(rows.map((r) => r.id)).toEqual([cancelled]);
    expect(rows[0]).toMatchObject({ petId: PET, title: 'Recheck', kept: '2 questions and your notes kept' });
    expect(rows[0].date).toMatch(/^[A-Z][a-z]{2} \d{1,2}/);
    expect(rows.map((r) => r.id)).not.toContain(live);
    expect((await readCancelledAppointments(OTHER_PET)).map((r) => r.id)).toEqual([otherPets]);
  });

  it('is empty when nothing is cancelled, so the section does not render', async () => {
    await preparedBooking(daysFromNow(4));
    expect(await readCancelledAppointments(PET)).toEqual([]);
  });

  it('mentions notes only when there are some, and names a booking with no reason', async () => {
    const bare = await bookVetAppointment({ petId: PET, scheduledAt: daysFromNow(-3) });
    const questionsOnly = await bookVetAppointment({ petId: PET, scheduledAt: daysFromNow(-4), reason: 'Annual' });
    await saveAppointmentQuestions(questionsOnly, QUESTIONS.slice(0, 1));
    await saveNotesDraft(questionsOnly, '   ');
    await cancelVetAppointment(bare);
    await cancelVetAppointment(questionsOnly);
    const rows = await readCancelledAppointments(PET);
    // Most recent date first.
    expect(rows.map((r) => r.id)).toEqual([bare, questionsOnly]);
    expect(rows[0]).toMatchObject({ title: 'Appointment', kept: null });
    expect(rows[1]).toMatchObject({ title: 'Annual', kept: '1 question kept' });
  });

  it('sorts by instant across the two ISO spellings of a pulled and a local row (C-40)', async () => {
    const d = new Date(Date.now() - 5 * DAY);
    d.setHours(12, 0, 0, 0);
    const local = d.toISOString();
    const pulled = new Date(d.getTime() + 1000).toISOString().replace('.000Z', '+00:00');
    expect(new Date(pulled).getTime()).toBe(d.getTime() + 1000);
    const a = await bookVetAppointment({ petId: PET, scheduledAt: local });
    const b = await bookVetAppointment({ petId: PET, scheduledAt: pulled });
    await cancelVetAppointment(a);
    await cancelVetAppointment(b);
    expect((await readCancelledAppointments(PET)).map((r) => r.id)).toEqual([b, a]);
  });
});

describe('CV-07.2: Put it back returns the booking by its date', () => {
  it('a passed booking returns to Waiting on you, with its notes door', async () => {
    const id = await preparedBooking(daysFromNow(-6));
    await cancelVetAppointment(id);
    expect((await readVetVisitsHome(PET)).awaiting).toEqual([]);

    await restoreVetAppointment(id);
    const home = await readVetVisitsHome(PET);
    expect(home.awaiting.map((a) => a.id)).toEqual([id]);
    expect(home.awaiting[0].hasNotes).toBe(true);
    expect(home.next).toBeNull();
    expect(await readCancelledAppointments(PET)).toEqual([]);
  });

  it('a booking still ahead returns to Next', async () => {
    const id = await preparedBooking(daysFromNow(5));
    await cancelVetAppointment(id);
    expect((await readVetVisitsHome(PET)).next).toBeNull();

    await restoreVetAppointment(id);
    const home = await readVetVisitsHome(PET);
    expect(home.next?.id).toBe(id);
    expect(home.awaiting).toEqual([]);
  });

  it('a booking is in exactly one of the two populations at every step', async () => {
    const id = await preparedBooking(daysFromNow(5));
    const where = async () => {
      const home = await readVetVisitsHome(PET);
      const live = [home.next, ...home.later, ...home.awaiting].some((a) => a?.id === id);
      const gone = (await readCancelledAppointments(PET)).some((r) => r.id === id);
      return { live, gone };
    };
    expect(await where()).toEqual({ live: true, gone: false });
    await cancelVetAppointment(id);
    expect(await where()).toEqual({ live: false, gone: true });
    await restoreVetAppointment(id);
    expect(await where()).toEqual({ live: true, gone: false });
  });
});

describe('the restore reaches the server, and the Signal is rebuilt for its pet', () => {
  it('lands as cancelled_at null with the prep intact, and arms the regen once landed', async () => {
    const id = await preparedBooking(daysFromNow(-6));
    await cancelVetAppointment(id);
    await syncPendingVetAppointments();
    expect(mockServerTable('vet_appointments').get(id)?.cancelled_at).toEqual(expect.any(String));
    mockRegen.mockClear();

    await restoreVetAppointment(id);
    // Not yet pushed: the server still reads it cancelled, so nothing is armed.
    expect(mockRegen).not.toHaveBeenCalled();
    await syncPendingVetAppointments();
    const server = mockServerTable('vet_appointments').get(id)!;
    expect(server.cancelled_at).toBeNull();
    expect(server.questions).toEqual(QUESTIONS);
    expect(server.notes_draft).toBe(NOTES);
    expect(localRow(id)).toMatchObject({ synced: 1 });
    expect(mockRegen.mock.calls).toEqual([[PET]]);
  });

  it('another device\u2019s older cancel does not beat an unpushed restore (last write wins)', async () => {
    const id = await preparedBooking(daysFromNow(-6));
    await syncPendingVetAppointments();
    await cancelVetAppointment(id, new Date('2026-11-20T10:00:00.000Z'));
    await restoreVetAppointment(id, new Date('2026-11-22T10:00:00.000Z'));
    mockServerTable('vet_appointments').set(id, {
      ...mockServerTable('vet_appointments').get(id)!,
      cancelled_at: '2026-11-21T08:00:00.000Z', updated_at: '2026-11-21T08:00:00.000Z',
    });
    await hydrateFromCloud();
    expect(localRow(id)).toMatchObject({ cancelled_at: null, synced: 0 });
  });
});
