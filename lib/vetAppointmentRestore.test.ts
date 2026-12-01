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
const mockLocal = {
  db: null as InstanceType<typeof DatabaseSync> | null,
  /** Called after each local write, with its SQL: a test's way in between two awaits. */
  afterRun: null as ((sql: string) => void) | null,
};

const mockServer = {
  rows: new Map<string, Map<string, Row>>(),
  /** A table named here answers every write with this (a dropped connection). */
  answers: new Map<string, ServerAnswer>(),
  /** A row named here (by id) is refused with this. */
  refuse: new Map<string, ServerError>(),
  /** A write to a table named here waits until the test opens it: a slow request. */
  slow: new Map<string, Promise<void>>(),
  /** A read of a table named here fails (a dropped connection). */
  readFails: new Set<string>(),
  /** Every server-stamped write, so a pushed row reads as newer on the next pull (migration 107). */
  clock: Date.parse('2026-11-15T12:00:00.000Z'),
};

const mockRegen = jest.fn<void, [string]>();

function mockServerTable(table: string): Map<string, Row> {
  if (!mockServer.rows.has(table)) mockServer.rows.set(table, new Map());
  return mockServer.rows.get(table)!;
}

/**
 * Migration 125's two triggers on `vet_appointments`, as the server runs them (CUL-2939):
 * a deleted booking is not restored, and a booking logged to a live visit keeps that visit
 * and is not deleted. Both 23514 with the constant sentence.
 */
function mockMigration125(row: Row): ServerError | null {
  const old = mockServerTable('vet_appointments').get(String(row.id));
  if (!old) return null;
  if (old.deleted_at != null && row.deleted_at == null) {
    return { code: '23514', message: 'vet_appointments: a deleted booking is not restored' };
  }
  const visit = old.vet_visit_id != null ? mockServerTable('vet_visits').get(String(old.vet_visit_id)) : undefined;
  const visitLive = visit !== undefined && visit.deleted_at == null;
  const linkMoved = (row.vet_visit_id ?? null) !== old.vet_visit_id;
  const deleting = old.deleted_at == null && row.deleted_at != null;
  if (visitLive && (linkMoved || deleting)) {
    return { code: '23514', message: 'vet_appointments: a logged booking keeps its visit' };
  }
  return null;
}

/** One upsert statement: every row lands, or none does. */
function mockServerWrite(table: string, payload: Row[]): ServerAnswer {
  const forced = mockServer.answers.get(table);
  if (forced) return forced;
  for (const row of payload) {
    const refused = mockServer.refuse.get(String(row.id)) ?? (table === 'vet_appointments' ? mockMigration125(row) : null);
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
  const answer = mockServer.readFails.has(table)
    ? { data: null, error: { message: 'network request failed' } }
    : { data: rows, error: null };
  const query: Record<string, unknown> = {};
  for (const m of ['order', 'range', 'gte', 'eq', 'is', 'lte', 'lt', 'gt', 'not', 'limit', 'neq']) {
    query[m] = () => query;
  }
  // `.in` is honoured (the one filter a read here depends on for WHICH rows it takes).
  let only: { column: string; values: unknown[] } | null = null;
  query.in = (column: string, values: unknown[]) => {
    only = { column, values };
    return query;
  };
  query.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(
      only && answer.data
        ? { ...answer, data: answer.data.filter((r) => only!.values.includes(r[only!.column])) }
        : answer,
    ).then(resolve, reject);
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
      mockLocal.afterRun?.(sql);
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
import { hydrateFromCloud, notifySignedOut, syncPendingVetAppointments, syncPendingVetVisits } from './sync';
import { useSyncStore } from '../store/syncStore';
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
  mockServer.readFails.clear();
  mockRegen.mockClear();
  useSyncStore.getState().clearBookingChangesNotKept();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  mockLocal.db?.close();
  mockLocal.db = null;
  mockLocal.afterRun = null;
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

// ── CUL-2940 (Correct the visit PR-08b): two phones, one booking ─────────────────
//
// Done when: after both phones sync, the booking is live under exactly one pet on both.
//
// Two local databases against the one emulated server, which runs migration 125's two
// refusals (`mockMigration125`). `on(phone)` points the production code at a phone, as a
// second device would be. The move is #1628's transaction, written out here because its
// writer is not on main: a new row under the second pet naming the old one in the
// local-only `moved_from_id`, and a tombstone on the old one.
describe('CUL-2940: a booking moved, removed or logged on one phone wins over an unsent change on another', () => {
  const phones: Record<'a' | 'b', InstanceType<typeof DatabaseSync> | null> = { a: null, b: null };
  const on = (phone: 'a' | 'b') => {
    mockLocal.db = phones[phone];
  };
  const SERVER_CLOCK = mockServer.clock;

  beforeEach(async () => {
    phones.a = mockLocal.db;
    phones.b = new DatabaseSync(':memory:');
    for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL]) {
      phones.b.exec(sql);
    }
    await applyColumnUpgrades(async (sql) => phones.b!.exec(sql));
    // The server stamps a landed write with ITS clock (migration 107), which is ahead of
    // anything a phone wrote before pushing.
    mockServer.clock = Date.now() + 60 * 60 * 1000;
  });

  afterEach(() => {
    on('a'); // the file's afterEach closes whichever phone is current
    phones.b?.close();
    phones.b = null;
    mockServer.clock = SERVER_CLOCK;
  });

  const bothSync = async (first: 'a' | 'b' = 'a') => {
    for (const phone of first === 'a' ? (['a', 'b'] as const) : (['b', 'a'] as const)) {
      on(phone);
      await syncPendingVetAppointments();
      await hydrateFromCloud();
    }
  };
  /** Every booking this phone shows as a booking, as (id, pet). */
  const liveOn = (phone: 'a' | 'b') =>
    (phones[phone]!
      .prepare('SELECT id, pet_id FROM vet_appointments WHERE deleted_at IS NULL ORDER BY id')
      .all() as { id: string; pet_id: string }[]);
  const liveOnServer = () =>
    [...mockServerTable('vet_appointments').values()]
      .filter((r) => r.deleted_at == null)
      .map((r) => ({ id: String(r.id), pet_id: String(r.pet_id) }));
  const quarantinedOn = (phone: 'a' | 'b') =>
    (phones[phone]!.prepare('SELECT COUNT(*) AS n FROM vet_appointments WHERE sync_error IS NOT NULL').get() as { n: number }).n;
  const notKept = () => useSyncStore.getState().bookingChangesNotKept;

  /** #1628's move on the current phone: re-book under the other pet, tombstone the old row. */
  const move = (oldId: string, newId: string, toPet: string) => {
    const now = new Date().toISOString();
    const db = mockLocal.db!;
    db.exec('BEGIN');
    db.prepare(
      `INSERT INTO vet_appointments
         (id, pet_id, scheduled_at, clinic_name, vet_name, reason, questions, notes_draft, created_at, updated_at, synced, moved_from_id)
       SELECT ?, ?, scheduled_at, clinic_name, vet_name, reason, questions, notes_draft, ?, ?, 0, id
         FROM vet_appointments WHERE id = ?`,
    ).run(newId, toPet, now, now, oldId);
    db.prepare(
      `UPDATE vet_appointments SET deleted_at = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
        WHERE id = ?`,
    ).run(now, now, oldId);
    db.exec('COMMIT');
  };

  /** Phone A books and pushes; phone B pulls it. Both hold the booking, synced. */
  const sharedBooking = async (scheduledAt = daysFromNow(4)): Promise<string> => {
    on('a');
    const id = await preparedBooking(scheduledAt);
    await syncPendingVetAppointments();
    on('b');
    await hydrateFromCloud();
    expect(localRow(id)).toMatchObject({ pet_id: PET, synced: 1, deleted_at: null });
    return id;
  };
  const tickOnB = async (id: string) => {
    on('b');
    await saveAppointmentQuestions(id, [{ ...QUESTIONS[0] }, { ...QUESTIONS[1], asked_at: new Date().toISOString() }]);
    expect(localRow(id)).toMatchObject({ synced: 0 });
  };

  for (const first of ['a', 'b'] as const) {
    it(`phone B holds an unsent tick, phone A moves the booking, both sync (${first} first): live under exactly one pet on both`, async () => {
      const id = await sharedBooking();
      await tickOnB(id);
      on('a');
      move(id, 'moved-1', OTHER_PET);
      if (first === 'b') {
        // B syncs before A's move has left A: its tick lands, as any edit does.
        on('b');
        await syncPendingVetAppointments();
        expect(localRow(id)).toMatchObject({ synced: 1 });
        await tickOnB(id); // and it edits again before the move reaches it
        on('a');
        await syncPendingVetAppointments();
      }
      await bothSync(first === 'b' ? 'b' : 'a');
      await bothSync();

      const one = [{ id: 'moved-1', pet_id: OTHER_PET }];
      expect(liveOn('a')).toEqual(one);
      expect(liveOn('b')).toEqual(one);
      expect(liveOnServer()).toEqual(one);
      // The stale phone holds the server's tombstone, settled: nothing queued, nothing parked.
      on('b');
      expect(localRow(id)).toMatchObject({ synced: 1, sync_error: null, sync_attempts: 0 });
      expect(localRow(id).deleted_at).toEqual(expect.any(String));
      expect(quarantinedOn('a')).toBe(0);
      expect(quarantinedOn('b')).toBe(0);
      // And the owner is told, once, about the pet the change was made under.
      expect(notKept()).toEqual([PET]);
    });
  }

  it('the push alone settles it: a refused restore becomes the tombstone with no pull at all', async () => {
    // The phone whose watermark is already past the tombstone (the pull skipped it over the
    // unsent edit on an earlier build) never pulls it again. `syncNow` pushes first anyway.
    const id = await sharedBooking();
    await tickOnB(id);
    on('a');
    move(id, 'moved-1', OTHER_PET);
    await syncPendingVetAppointments();

    on('b');
    await syncPendingVetAppointments();
    expect(liveOn('b')).toEqual([]);
    expect(localRow(id)).toMatchObject({ synced: 1, sync_error: null });
    expect(mockServerTable('vet_appointments').get(id)?.deleted_at).toEqual(expect.any(String));
    expect(notKept()).toEqual([PET]);
    // The rebuild that makes the care state stop reading it as booked.
    expect(mockRegen.mock.calls.map((c) => c[0])).toContain(PET);
  });

  it('a booking refused in an earlier cycle is settled on the next drain, though it is out of the queue', async () => {
    const id = await sharedBooking();
    await tickOnB(id);
    on('a');
    move(id, 'moved-1', OTHER_PET);
    await syncPendingVetAppointments();

    on('b');
    mockServer.readFails.add('vet_appointments');
    await syncPendingVetAppointments();
    // The server's row could not be read: it stays refused and counted, as before this row.
    expect(localRow(id)).toMatchObject({ synced: 0, deleted_at: null });
    expect(String(localRow(id).sync_error)).toContain('a deleted booking is not restored');
    expect(notKept()).toEqual([]);

    mockServer.readFails.clear();
    await syncPendingVetAppointments();
    expect(localRow(id)).toMatchObject({ synced: 1, sync_error: null });
    expect(liveOn('b')).toEqual([]);
    expect(notKept()).toEqual([PET]);
  });

  it('a stale move of a booking logged on the other phone: the booking keeps its visit and the new row is taken back', async () => {
    const id = await sharedBooking(daysFromNow(-1));
    on('a');
    const held = (await readAppointmentById(id))!;
    const visitId = await logVisitFromAppointment({ appointment: held, visitedAt: '2026-11-30' });
    await syncPendingVetVisits();
    await syncPendingVetAppointments();
    expect(mockServerTable('vet_appointments').get(id)?.vet_visit_id).toBe(visitId);

    // Phone B has not caught up, and moves the booking it still sees as open.
    on('b');
    move(id, 'moved-1', OTHER_PET);
    await syncPendingVetAppointments();

    // The old booking is the server's again: live, logged, synced.
    expect(localRow(id)).toMatchObject({ pet_id: PET, vet_visit_id: visitId, deleted_at: null, synced: 1, sync_error: null });
    // The move's own new row is gone on this phone and on the server.
    expect(localRow('moved-1').deleted_at).toEqual(expect.any(String));
    expect(localRow('moved-1')).toMatchObject({ synced: 1 });
    expect(mockServerTable('vet_appointments').get('moved-1')?.deleted_at).toEqual(expect.any(String));
    // Both pets lost something the owner saw: the move under the first, the booking under the second.
    expect(notKept()).toEqual([PET, OTHER_PET]);

    await bothSync();
    const one = [{ id, pet_id: PET }];
    expect(liveOn('a')).toEqual(one);
    expect(liveOn('b')).toEqual(one);
    expect(liveOnServer()).toEqual(one);
    expect(quarantinedOn('b')).toBe(0);
  });

  it('a refused tombstone that was not a move takes nothing else with it', async () => {
    const id = await sharedBooking(daysFromNow(-1));
    on('a');
    const other = await preparedBooking(daysFromNow(6), OTHER_PET);
    const visitId = await logVisitFromAppointment({ appointment: (await readAppointmentById(id))!, visitedAt: '2026-11-30' });
    await syncPendingVetVisits();
    await syncPendingVetAppointments();
    on('b');
    await hydrateFromCloud();
    // B holds the logged row; a stale whole-row tombstone is written by hand (no writer makes one).
    phones.b!.prepare('UPDATE vet_appointments SET vet_visit_id = NULL, deleted_at = ?, updated_at = ?, synced = 0 WHERE id = ?')
      .run(new Date().toISOString(), new Date().toISOString(), id);
    await syncPendingVetAppointments();
    expect(localRow(id)).toMatchObject({ vet_visit_id: visitId, deleted_at: null, synced: 1 });
    expect(localRow(other)).toMatchObject({ deleted_at: null, synced: 1 });
  });

  it('a different 23514 on the table still quarantines: the match is the sentence, not the code', async () => {
    const id = await sharedBooking();
    await tickOnB(id);
    mockServer.refuse.set(id, { code: '23514', message: 'new row for relation "vet_appointments" violates check constraint "vet_appointments_questions_shape"' });
    await syncPendingVetAppointments();
    expect(localRow(id)).toMatchObject({ synced: 0, deleted_at: null });
    expect(String(localRow(id).sync_error)).toMatch(/^23514:/);
    expect(quarantinedOn('b')).toBe(1);
    expect(notKept()).toEqual([]);
  });

  it('both phones removed it: the server tombstone is taken and there is nothing to tell', async () => {
    const id = await sharedBooking();
    on('a');
    phones.a!.prepare('UPDATE vet_appointments SET deleted_at = ?, updated_at = ?, synced = 0 WHERE id = ?')
      .run(new Date().toISOString(), new Date().toISOString(), id);
    await syncPendingVetAppointments();
    on('b');
    phones.b!.prepare('UPDATE vet_appointments SET deleted_at = ?, updated_at = ?, synced = 0 WHERE id = ?')
      .run(new Date().toISOString(), new Date().toISOString(), id);
    await hydrateFromCloud();
    expect(localRow(id)).toMatchObject({ synced: 1 });
    expect(notKept()).toEqual([]);
  });

  it('a pulled tombstone clears a row this phone had already had refused', async () => {
    const id = await sharedBooking();
    await tickOnB(id);
    on('a');
    move(id, 'moved-1', OTHER_PET);
    await syncPendingVetAppointments();
    on('b');
    mockServer.readFails.add('vet_appointments');
    await syncPendingVetAppointments(); // refused, and the settle's read fails
    expect(quarantinedOn('b')).toBe(1);
    mockServer.readFails.clear();
    await hydrateFromCloud();
    expect(quarantinedOn('b')).toBe(0);
    expect(liveOn('b')).toEqual([{ id: 'moved-1', pet_id: OTHER_PET }]);
    expect(notKept()).toEqual([PET]);
  });

  it('an ordinary pulled edit still loses to an unsent one: only a tombstone skips last-write-wins', async () => {
    const id = await sharedBooking();
    await tickOnB(id);
    const mine = localRow(id).questions;
    on('a');
    await saveNotesDraft(id, 'typed on the other phone');
    await syncPendingVetAppointments();
    on('b');
    await hydrateFromCloud();
    expect(localRow(id)).toMatchObject({ synced: 0, questions: mine, notes_draft: NOTES });
    expect(notKept()).toEqual([]);
  });

  it('a sign-out between two pulled tombstones stops the loop: nothing is written into the wiped table', async () => {
    on('a');
    const ids = [await preparedBooking(daysFromNow(3)), await preparedBooking(daysFromNow(5))];
    await syncPendingVetAppointments();
    on('b');
    await hydrateFromCloud();
    on('a');
    for (const id of ids) setColumn(id, 'deleted_at', new Date().toISOString());
    phones.a!.prepare("UPDATE vet_appointments SET synced = 0, updated_at = ?").run(new Date().toISOString());
    await syncPendingVetAppointments();

    on('b');
    let wiped = false;
    mockLocal.afterRun = (sql) => {
      if (wiped || !/INSERT INTO vet_appointments/.test(sql)) return;
      wiped = true; // the wipe lands after the first tombstone is written
      notifySignedOut();
      phones.b!.exec('DELETE FROM vet_appointments');
    };
    await hydrateFromCloud();
    expect(wiped).toBe(true);
    expect((phones.b!.prepare('SELECT COUNT(*) AS n FROM vet_appointments').get() as { n: number }).n).toBe(0);
  });

  it('a drain that outlives a sign-out settles nothing and tells nothing', async () => {
    const id = await sharedBooking();
    await tickOnB(id);
    on('a');
    move(id, 'moved-1', OTHER_PET);
    await syncPendingVetAppointments();
    on('b');
    const gate = (() => {
      let open!: () => void;
      const p = new Promise<void>((r) => { open = r; });
      return { p, open };
    })();
    mockServer.slow.set('vet_appointments', gate.p);
    const push = syncPendingVetAppointments();
    notifySignedOut();
    gate.open();
    await push;
    expect(notKept()).toEqual([]);
    expect(localRow(id)).toMatchObject({ synced: 0, deleted_at: null });
  });

  it('moved twice before the refusal is settled: the whole chain is taken back, not one link', async () => {
    const id = await sharedBooking(daysFromNow(-1));
    on('a');
    const visitId = await logVisitFromAppointment({ appointment: (await readAppointmentById(id))!, visitedAt: '2026-11-30' });
    await syncPendingVetVisits();
    await syncPendingVetAppointments();

    on('b'); // stale, offline: to the second pet, then on to a third
    move(id, 'moved-1', OTHER_PET);
    move('moved-1', 'moved-2', 'pet-3');
    await bothSync('b');
    await bothSync();

    const one = [{ id, pet_id: PET }];
    expect(liveOn('a')).toEqual(one);
    expect(liveOn('b')).toEqual(one);
    expect(liveOnServer()).toEqual(one);
    on('b');
    expect(localRow(id)).toMatchObject({ vet_visit_id: visitId, synced: 1 });
    expect(notKept()).toEqual([PET, 'pet-3']);
  });

  it('the move writer, once it exists, writes moved_from_id (the take-back is inert without it)', () => {
    // `move()` above stands in for #1628's `moveAppointmentToPet`, which is not on main, and a
    // fixture production cannot produce is green over nothing (C-35). So this reds the build
    // the day that writer lands without the column the take-back reads (C-32: registered
    // before the first caller). Replace it then with a test that drives the real writer.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const source: string = require('fs').readFileSync(require('path').join(__dirname, 'vetVisits.ts'), 'utf8');
    if (/\bmoveAppointmentToPet\b/.test(source)) {
      const writer = source.slice(source.indexOf('export async function moveAppointmentToPet'));
      const insert = writer.slice(writer.indexOf('INSERT INTO vet_appointments'), writer.indexOf('VALUES'));
      expect(insert).toContain('moved_from_id');
    } else {
      expect(source).not.toContain('moved_from_id');
    }
  });

  it('a moved booking the owner has since logged a visit from is not taken back', async () => {
    const id = await sharedBooking(daysFromNow(-1));
    on('a');
    await logVisitFromAppointment({ appointment: (await readAppointmentById(id))!, visitedAt: '2026-11-30' });
    await syncPendingVetVisits();
    await syncPendingVetAppointments();
    on('b');
    move(id, 'moved-1', OTHER_PET);
    setColumn('moved-1', 'vet_visit_id', 'visit-on-b');
    await syncPendingVetAppointments();
    expect(localRow('moved-1')).toMatchObject({ deleted_at: null, vet_visit_id: 'visit-on-b' });
  });
});
