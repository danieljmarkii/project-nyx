// CUL-2826 (Correct the visit PR-10; spec §4.5 D6, CV-10.4, CV-10.7) — a deleted visit through
// the sync: the production writer (`deleteVetVisit`), the production drains and the production
// pull, over the runtime schema in node:sqlite, against an emulated server that runs migration
// 124 (a deleted visit is not restored) and 125 (a logged booking keeps its live visit). The
// harness is `lib/vetAppointmentRestore.test.ts`'s, with an upsert that writes only the columns
// it carries, as PostgREST's does. What is under test:
//
//   • the booking's release never reaches the server ahead of the visit's tombstone, so 125
//     never refuses it, even when the visit's push fails (the CUL-2939 comment on CUL-2826);
//   • two phones (CV-10.7): a tombstone from the other phone beats this phone's unsent edit, on
//     the push and on the pull; the edit is dropped and surfaced, never sent and never
//     quarantined, and the server's visit stays deleted.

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
  /** Every write request, in order, with the ids it carried. */
  writes: [] as { table: string; ids: string[] }[],
  /** A read of a table named here fails (a dropped connection). */
  readFails: new Set<string>(),
  /** Called as a read of a table is answered: a test's way in between the read and what follows. */
  onRead: null as ((table: string) => void) | null,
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

/** Migration 124: a deleted visit is not restored (`deleted_at` from a time back to NULL). */
function mockMigration124(row: Row): ServerError | null {
  const old = mockServerTable('vet_visits').get(String(row.id));
  if (old && old.deleted_at != null && 'deleted_at' in row && row.deleted_at == null) {
    return { code: '23514', message: 'vet_visits: a deleted visit is not restored' };
  }
  return null;
}

/** One upsert statement: every row lands, or none does. */
function mockServerWrite(table: string, payload: Row[]): ServerAnswer {
  mockServer.writes.push({ table, ids: payload.map((r) => String(r.id)) });
  const forced = mockServer.answers.get(table);
  if (forced) return forced;
  for (const row of payload) {
    const refused = mockServer.refuse.get(String(row.id))
      ?? (table === 'vet_appointments' ? mockMigration125(row) : null)
      ?? (table === 'vet_visits' ? mockMigration124(row) : null);
    if (refused) return { data: null, error: refused };
  }
  for (const row of payload) {
    mockServer.clock += 1000;
    // An upsert UPDATE writes only the columns the payload carries (a left-out `deleted_at` stays).
    const was = mockServerTable(table).get(String(row.id)) ?? {};
    mockServerTable(table).set(String(row.id), { ...was, ...row, updated_at: new Date(mockServer.clock).toISOString() });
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
  query.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
    mockServer.onRead?.(table);
    return Promise.resolve(
      only && answer.data
        ? { ...answer, data: answer.data.filter((r) => only!.values.includes(r[only!.column])) }
        : answer,
    ).then(resolve, reject);
  };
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
import { hydrateFromCloud, syncPendingVetAppointments, syncPendingVetVisits } from './sync';
import { useSyncStore } from '../store/syncStore';
import {
  bookVetAppointment,
  logVisitFromAppointment,
  readAppointmentById,
  readVetVisitsHome,
  saveAppointmentQuestions,
  saveNotesDraft,
  updateVisitDetails,
  type AppointmentQuestion,
} from './vetVisits';
import { deleteVetVisit } from './visitDelete';

const PET = 'pet-1';
const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (n: number) => {
  const d = new Date(Date.now() + n * DAY);
  d.setHours(12, 0, 0, 0);
  return d;
};
const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const QUESTIONS: AppointmentQuestion[] = [
  { id: 'q1', text: 'Is the ear still inflamed?', source: 'owner', source_ref: null, asked_at: '2026-09-16T15:10:00.000Z' },
  { id: 'q2', text: 'Can we stop the drops?', source: 'owner', source_ref: null, asked_at: null },
];
const NOTES = 'Left ear, 10 days of drops. ' + 'x'.repeat(1789);

const DROPPED: ServerAnswer = { data: null, error: { message: 'TypeError: Network request failed' } };

const local = (table: string, id: string) => mockLocal.db!.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row;
const server = (table: string, id: string) => mockServerTable(table).get(id);
const writesTo = (table: string) => mockServer.writes.filter((w) => w.table === table).map((w) => w.ids);

function freshPhone(): InstanceType<typeof DatabaseSync> {
  const db = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL]) db.exec(sql);
  return db;
}

/** A booking six days ago, with its questions and notes, logged as a visit; both landed. */
async function loggedVisit(): Promise<{ bookingId: string; visitId: string }> {
  const bookingId = await bookVetAppointment({ petId: PET, scheduledAt: daysFromNow(-6).toISOString(), clinicName: 'Oak Vets', reason: 'Recheck' });
  await saveAppointmentQuestions(bookingId, QUESTIONS);
  await saveNotesDraft(bookingId, NOTES);
  const appointment = (await readAppointmentById(bookingId))!;
  const visitId = await logVisitFromAppointment({ appointment, visitedAt: dayKey(daysFromNow(-6)) });
  await syncPendingVetVisits();
  await syncPendingVetAppointments();
  expect(server('vet_appointments', bookingId)).toMatchObject({ vet_visit_id: visitId });
  expect(server('vet_visits', visitId)).toMatchObject({ notes: NOTES });
  mockServer.writes.length = 0;
  return { bookingId, visitId };
}

beforeEach(async () => {
  mockLocal.db = freshPhone();
  await applyColumnUpgrades(async (sql) => mockLocal.db!.exec(sql));
  mockServer.rows.clear();
  mockServer.answers.clear();
  mockServer.refuse.clear();
  mockServer.slow.clear();
  mockServer.readFails.clear();
  mockServer.writes.length = 0;
  mockServer.onRead = null;
  mockRegen.mockClear();
  useSyncStore.getState().clearBookingChangesNotKept();
  useSyncStore.getState().clearVisitChangesNotKept();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  mockLocal.db?.close();
  mockLocal.db = null;
  mockLocal.afterRun = null;
});

describe('CV-10.4: the booking’s release waits for the visit’s tombstone (migration 125)', () => {
  it('in order: the tombstone lands, then the released booking, with its questions and the notes', async () => {
    const { bookingId, visitId } = await loggedVisit();
    await deleteVetVisit(visitId);
    await syncPendingVetVisits();
    await syncPendingVetAppointments();
    expect(server('vet_visits', visitId)!.deleted_at).toEqual(expect.any(String));
    expect(server('vet_appointments', bookingId)).toMatchObject({
      vet_visit_id: null, notes_draft: NOTES, questions: QUESTIONS,
    });
    expect(local('vet_appointments', bookingId)).toMatchObject({ synced: 1, sync_error: null, vet_visit_id: null });
    // Never refused, so nothing to settle and nothing said.
    expect(useSyncStore.getState().bookingChangesNotKept).toEqual([]);
    const home = await readVetVisitsHome(PET);
    expect(home.awaiting.map((a) => a.id)).toEqual([bookingId]);
    expect(home.visits).toEqual([]);
  });

  it('a visit push that fails holds the booking: the bookings table sees no request', async () => {
    const { bookingId, visitId } = await loggedVisit();
    await deleteVetVisit(visitId);
    mockServer.answers.set('vet_visits', DROPPED);
    await syncPendingVetVisits();
    await syncPendingVetAppointments();
    expect(writesTo('vet_appointments')).toEqual([]);
    expect(server('vet_appointments', bookingId)).toMatchObject({ vet_visit_id: visitId });
    // Waiting, not refused: still queued and clean, and still in Waiting on you here.
    expect(local('vet_appointments', bookingId)).toMatchObject({ synced: 0, sync_error: null, sync_attempts: 0, vet_visit_id: null });
    expect((await readVetVisitsHome(PET)).awaiting.map((a) => a.id)).toEqual([bookingId]);

    // The connection comes back: the tombstone lands, and what waited on it goes after it.
    mockServer.answers.delete('vet_visits');
    await syncPendingVetVisits();
    await syncPendingVetAppointments();
    expect(server('vet_visits', visitId)!.deleted_at).toEqual(expect.any(String));
    expect(server('vet_appointments', bookingId)).toMatchObject({ vet_visit_id: null, notes_draft: NOTES });
    expect(local('vet_appointments', bookingId)).toMatchObject({ synced: 1, sync_error: null });
    expect(useSyncStore.getState().bookingChangesNotKept).toEqual([]);
  });

  it('a quarantined tombstone still holds the booking: it stays in Waiting on you, unsent and clean', async () => {
    const { bookingId, visitId } = await loggedVisit();
    await deleteVetVisit(visitId);
    mockLocal.db!.prepare(`UPDATE vet_visits SET sync_error = 'refused', sync_attempts = 5 WHERE id = ?`).run(visitId);
    await syncPendingVetAppointments();
    expect(writesTo('vet_appointments')).toEqual([]);
    expect(local('vet_appointments', bookingId)).toMatchObject({ synced: 0, sync_error: null, vet_visit_id: null, notes_draft: NOTES });
    expect((await readVetVisitsHome(PET)).awaiting.map((a) => a.id)).toEqual([bookingId]);
    expect(useSyncStore.getState().bookingChangesNotKept).toEqual([]);
  });

  it('a photo of a deleted visit is never uploaded (O2)', async () => {
    const { visitId } = await loggedVisit();
    mockLocal.db!.prepare(
      `INSERT INTO vet_visit_attachments (id, vet_visit_id, pet_id, local_uri, storage_path, synced)
       VALUES ('p1', ?, ?, 'file:///p1.jpg', ?, 0)`,
    ).run(visitId, PET, `${PET}/${visitId}/p1.jpg`);
    await deleteVetVisit(visitId);
    await syncPendingVetVisits();
    expect(writesTo('vet_visit_attachments')).toEqual([]);
    expect(local('vet_visit_attachments', 'p1')).toMatchObject({ synced: 1 });
  });

  it('the server refuses the release ahead of the tombstone: the hold is what stands between them', async () => {
    // The refusal the gate exists for, shown directly: with the visit still live on the server,
    // 125 refuses a booking that drops its link.
    const { bookingId, visitId } = await loggedVisit();
    expect(mockMigration125({ ...server('vet_appointments', bookingId)!, vet_visit_id: null })).toMatchObject({
      code: '23514', message: 'vet_appointments: a logged booking keeps its visit',
    });
    await deleteVetVisit(visitId);
    await syncPendingVetVisits();
    expect(mockMigration125({ ...server('vet_appointments', bookingId)!, vet_visit_id: null })).toBeNull();
  });
});

describe('CV-10.7: two phones, one visit; the tombstone wins over an unsent edit', () => {
  let phoneB: InstanceType<typeof DatabaseSync>;
  let phoneA: InstanceType<typeof DatabaseSync>;
  const on = (db: InstanceType<typeof DatabaseSync>) => {
    mockLocal.db = db;
  };

  beforeEach(async () => {
    phoneA = mockLocal.db!;
    phoneB = freshPhone();
    await applyColumnUpgrades(async (sql) => phoneB.exec(sql));
  });
  afterEach(() => {
    on(phoneA);
    phoneB.close();
  });

  /** Phone A logs the visit and both phones hold it; B edits it and does not push; A deletes it and pushes. */
  async function staleEditOnB(): Promise<{ bookingId: string; visitId: string }> {
    const ids = await loggedVisit();
    on(phoneB);
    await hydrateFromCloud();
    expect(local('vet_visits', ids.visitId)).toMatchObject({ synced: 1, deleted_at: null });
    await updateVisitDetails(ids.visitId, { reason: 'Edited on B' });
    expect(local('vet_visits', ids.visitId)).toMatchObject({ synced: 0, reason: 'Edited on B' });
    on(phoneA);
    await deleteVetVisit(ids.visitId);
    await syncPendingVetVisits();
    await syncPendingVetAppointments();
    mockServer.writes.length = 0;
    on(phoneB);
    return ids;
  }

  it('on B’s push: the edit is dropped, never sent, and B shows the visit deleted', async () => {
    const { visitId } = await staleEditOnB();
    await syncPendingVetVisits();
    expect(writesTo('vet_visits')).toEqual([]);
    expect(server('vet_visits', visitId)).toMatchObject({ reason: 'Recheck' });
    expect(server('vet_visits', visitId)!.deleted_at).toEqual(expect.any(String));
    expect(local('vet_visits', visitId)).toMatchObject({ synced: 1, sync_error: null, deleted_dirty: 0 });
    expect(local('vet_visits', visitId).deleted_at).toEqual(expect.any(String));
    expect(useSyncStore.getState().visitChangesNotKept).toEqual([PET]);
    expect((await readVetVisitsHome(PET)).visits).toEqual([]);
  });

  it('on B’s pull: the tombstone is written over the unsent row, and the owner is told', async () => {
    const { bookingId, visitId } = await staleEditOnB();
    await hydrateFromCloud();
    expect(local('vet_visits', visitId)).toMatchObject({ synced: 1, sync_error: null });
    expect(local('vet_visits', visitId).deleted_at).toEqual(expect.any(String));
    expect(useSyncStore.getState().visitChangesNotKept).toEqual([PET]);
    // And the next push sends nothing for it.
    await syncPendingVetVisits();
    expect(writesTo('vet_visits')).toEqual([]);
    // B pulled the released booking too: it is in Waiting on you on both phones.
    expect((await readVetVisitsHome(PET)).awaiting.map((a) => a.id)).toEqual([bookingId]);
  });

  it('a row quarantined on B takes the tombstone too: never left quarantined', async () => {
    const { visitId } = await staleEditOnB();
    mockLocal.db!.prepare(`UPDATE vet_visits SET sync_error = 'refused', sync_attempts = 5 WHERE id = ?`).run(visitId);
    await hydrateFromCloud();
    expect(local('vet_visits', visitId)).toMatchObject({ synced: 1, sync_error: null, sync_attempts: 0 });
    expect(useSyncStore.getState().visitChangesNotKept).toEqual([PET]);
  });

  it('adversarial B1: B\u2019s stale booking push never re-links the released booking to the deleted visit', async () => {
    const { bookingId, visitId } = await loggedVisit();
    on(phoneB);
    await hydrateFromCloud();
    on(phoneA);
    await deleteVetVisit(visitId);
    await syncPendingVetVisits();
    await syncPendingVetAppointments();
    expect(server('vet_appointments', bookingId)).toMatchObject({ vet_visit_id: null, notes_draft: NOTES });
    mockServer.writes.length = 0;
    on(phoneB);
    // B, still holding the booking linked to a visit it shows live, changes the booking (an unsent
    // change) and pushes before it pulls, as syncNow does.
    mockLocal.db!.prepare(
      `UPDATE vet_appointments SET notes_draft = NULL, updated_at = ?, synced = 0 WHERE id = ?`,
    ).run(new Date().toISOString(), bookingId);
    await syncPendingVetAppointments();
    expect(writesTo('vet_appointments')).toEqual([]);
    expect(server('vet_appointments', bookingId)).toMatchObject({ vet_visit_id: null, notes_draft: NOTES });
    // B takes the released booking as the server holds it, and is told its change was not kept.
    expect(local('vet_appointments', bookingId)).toMatchObject({ vet_visit_id: null, notes_draft: NOTES, synced: 1 });
    expect(useSyncStore.getState().bookingChangesNotKept).toEqual([PET]);
    expect((await readVetVisitsHome(PET)).awaiting.map((a) => a.id)).toEqual([bookingId]);
  });

  /** A logged visit both phones hold; A deletes it and its release lands; B is current. */
  async function releasedWhileBHoldsTheLink(): Promise<{ bookingId: string; visitId: string }> {
    const ids = await loggedVisit();
    on(phoneB);
    await hydrateFromCloud();
    on(phoneA);
    await deleteVetVisit(ids.visitId);
    await syncPendingVetVisits();
    await syncPendingVetAppointments();
    mockServer.writes.length = 0;
    on(phoneB);
    return ids;
  }
  const touchBooking = (id: string) =>
    mockLocal.db!.prepare(`UPDATE vet_appointments SET reason = 'edited on B', updated_at = ?, synced = 0 WHERE id = ?`)
      .run(new Date(Date.now() + Math.random() * 1000).toISOString(), id);

  it('adversarial pass 2, X1: an edit made during the server reads is held, never pushed with the stale link', async () => {
    const { bookingId } = await releasedWhileBHoldsTheLink();
    touchBooking(bookingId);
    let edited = false;
    mockServer.onRead = (table) => {
      if (table === 'vet_appointments' && !edited) {
        edited = true;
        touchBooking(bookingId);
      }
    };
    await syncPendingVetAppointments();
    expect(server('vet_appointments', bookingId)).toMatchObject({ vet_visit_id: null, notes_draft: NOTES });
    // Judged again on the next pass, with no edit in the way: taken from the server.
    mockServer.onRead = null;
    await syncPendingVetAppointments();
    expect(server('vet_appointments', bookingId)).toMatchObject({ vet_visit_id: null, notes_draft: NOTES });
    expect(local('vet_appointments', bookingId)).toMatchObject({ vet_visit_id: null, synced: 1 });
  });

  it('adversarial pass 2, X2: a failed server read holds a linked booking for a cycle', async () => {
    const { bookingId } = await releasedWhileBHoldsTheLink();
    touchBooking(bookingId);
    mockServer.readFails.add('vet_visits');
    await syncPendingVetAppointments();
    expect(writesTo('vet_appointments')).toEqual([]);
    expect(local('vet_appointments', bookingId)).toMatchObject({ synced: 0, sync_error: null });
    mockServer.readFails.delete('vet_visits');
    await syncPendingVetAppointments();
    expect(server('vet_appointments', bookingId)).toMatchObject({ vet_visit_id: null, notes_draft: NOTES });
  });

  it('adversarial pass 2, X3: a booking the server never held goes up released, never linked to the deleted visit', async () => {
    const ids = await loggedVisit();
    on(phoneB);
    await hydrateFromCloud();
    on(phoneA);
    await deleteVetVisit(ids.visitId);
    await syncPendingVetVisits();
    on(phoneB);
    // The server never held this booking (B's own, its push lost); B still holds it linked.
    mockServerTable('vet_appointments').delete(ids.bookingId);
    touchBooking(ids.bookingId);
    await syncPendingVetAppointments(); // released here; held behind nothing (B's visit row is synced)
    await syncPendingVetAppointments();
    expect(server('vet_appointments', ids.bookingId)).toMatchObject({ vet_visit_id: null, notes_draft: NOTES });
    expect((await readVetVisitsHome(PET)).awaiting.map((a) => a.id)).toEqual([ids.bookingId]);
  });

  it('adversarial pass 2: a photo taken on B before it learned of the delete is not uploaded, and B is told', async () => {
    const ids = await loggedVisit();
    on(phoneB);
    await hydrateFromCloud();
    mockLocal.db!.prepare(
      `INSERT INTO vet_visit_attachments (id, vet_visit_id, pet_id, local_uri, storage_path, synced)
       VALUES ('pb', ?, ?, 'file:///pb.jpg', ?, 0)`,
    ).run(ids.visitId, PET, `${PET}/${ids.visitId}/pb.jpg`);
    on(phoneA);
    await deleteVetVisit(ids.visitId);
    await syncPendingVetVisits();
    on(phoneB);
    mockLocal.db!.prepare(`UPDATE vet_visits SET deleted_at = ? WHERE id = ?`).run(new Date().toISOString(), ids.visitId);
    await syncPendingVetVisits();
    expect(writesTo('vet_visit_attachments')).toEqual([]);
    expect(useSyncStore.getState().visitChangesNotKept).toEqual([PET]);
  });

  it('an edit on B to a visit that is NOT deleted still pushes as before (no false notice)', async () => {
    const ids = await loggedVisit();
    on(phoneB);
    await hydrateFromCloud();
    await updateVisitDetails(ids.visitId, { reason: 'Edited on B' });
    await syncPendingVetVisits();
    expect(server('vet_visits', ids.visitId)).toMatchObject({ reason: 'Edited on B' });
    expect(server('vet_visits', ids.visitId)!.deleted_at ?? null).toBeNull();
    expect(useSyncStore.getState().visitChangesNotKept).toEqual([]);
  });
});
