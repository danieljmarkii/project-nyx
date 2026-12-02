// CUL-2937 — a booking's push never erases the server's questions.
//
// `syncPendingVetAppointments` used to send `questions: null` whenever this phone's list could
// not be pushed: past the push bound, not JSON, or not an array. A NULL on the wire overwrites
// the server's list, so a second phone holding an oversized or corrupted copy erased every
// question the first phone had written. The push now LEAVES THE COLUMN OUT in those cases, as a
// saved visit's push already did (CUL-2931), and still sends `[]` for a list the owner emptied.
//
// Driven through the production writers and the production drain, over the runtime schema in
// node:sqlite, against a server that answers an upsert as PostgREST does: a column no row names
// keeps its value, and a column one row of a batch names is NULL for the rows that omit it.
// That second half is why the drain batches by shape, and the last test here proves it.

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
  /** Every upsert payload as sent, in order. */
  payloads: [] as Row[][],
};

const mockRegen = jest.fn<void, [string]>();

function mockServerTable(table: string): Map<string, Row> {
  if (!mockServer.rows.has(table)) mockServer.rows.set(table, new Map());
  return mockServer.rows.get(table)!;
}

/**
 * One upsert statement, as PostgREST runs it: the column list is the UNION of every row's keys,
 * a row missing one of them sends NULL for it, and the upsert updates only the listed columns,
 * so a column no row names keeps what the server holds. Every row lands, or none does.
 */
function mockServerWrite(table: string, payload: Row[]): ServerAnswer {
  const forced = mockServer.answers.get(table);
  if (forced) return forced;
  for (const row of payload) {
    const refused = mockServer.refuse.get(String(row.id));
    if (refused) return { data: null, error: refused };
  }
  mockServer.payloads.push(payload.map((r) => ({ ...r })));
  const columns = [...new Set(payload.flatMap((r) => Object.keys(r)))];
  for (const row of payload) {
    const sent: Row = {};
    for (const c of columns) sent[c] = c in row ? row[c] : null;
    mockServer.clock += 1000;
    const prior = mockServerTable(table).get(String(row.id)) ?? {};
    mockServerTable(table).set(String(row.id), {
      ...prior, ...sent, updated_at: new Date(mockServer.clock).toISOString(),
    });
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
import { bookingQuestionsForPush, syncPendingVetAppointments } from './sync';
import { bookVetAppointment, saveAppointmentQuestions, type AppointmentQuestion } from './vetVisits';

const PET = 'pet-1';
const WHEN = '2026-11-20T15:30:00.000Z';
const LATER = '2026-11-27T15:30:00.000Z';

/** The bound the push measures against (`APPOINTMENT_QUESTIONS_PUSH_BOUND`, lib/sync.ts). */
const PUSH_BOUND = 60000;

const SERVER_LIST = [
  { id: 'q-1', text: 'Is the itch from the food?', source: 'owner', source_ref: null, asked_at: null },
  { id: 'q-2', text: 'How long until we know?', source: 'owner', source_ref: null, asked_at: null },
];

const localRow = (id: string) =>
  mockLocal.db!.prepare('SELECT * FROM vet_appointments WHERE id = ?').get(id) as Row;

const serverRow = (id: string) => mockServerTable('vet_appointments').get(id);

/** One question carrying `size` characters of text. */
function questionOf(size: number, id = 'q-big'): AppointmentQuestion {
  return { id, text: 'x'.repeat(size), source: 'owner', source_ref: null, asked_at: null } as AppointmentQuestion;
}

/** A booking that has landed, whose server row holds `SERVER_LIST` (written by another phone). */
async function landedWithServerList(): Promise<string> {
  const id = await bookVetAppointment({ petId: PET, scheduledAt: WHEN, clinicName: 'Oak Vets' });
  await syncPendingVetAppointments();
  expect(localRow(id)).toMatchObject({ synced: 1 });
  serverRow(id)!.questions = SERVER_LIST;
  mockServer.payloads.length = 0;
  return id;
}

/**
 * This phone's unsent edit to the booking: a new time and an in-room draft, with `questions`
 * holding `text` exactly as stored on disk. Written as SQL, not through the question writers:
 * those refuse a list past the bound at entry (CUL-2818), and the cases under test are the ones
 * that get past them (a build older than that row, a corrupted file).
 */
function unsentEdit(id: string, text: string | null): void {
  mockLocal.db!.prepare(
    `UPDATE vet_appointments SET questions = ?, scheduled_at = ?, notes_draft = ?, updated_at = ?, synced = 0
      WHERE id = ?`,
  ).run(text, LATER, 'ask about the rash', '2026-11-16T09:00:00.000Z', id);
}

/** A one-question list whose JSON is just past the push bound. */
function oversizedListJson(): string {
  const json = JSON.stringify([questionOf(PUSH_BOUND)]);
  expect(json.length).toBeGreaterThan(PUSH_BOUND);
  return json;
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
  mockServer.payloads.length = 0;
  mockRegen.mockClear();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  mockLocal.db?.close();
  mockLocal.db = null;
});

describe('a list this phone cannot push leaves the server\'s list standing', () => {
  it('past the bound: the server keeps its list, and the time and the draft still land', async () => {
    const id = await landedWithServerList();
    unsentEdit(id, oversizedListJson());
    await syncPendingVetAppointments();
    expect(serverRow(id)).toMatchObject({
      questions: SERVER_LIST, scheduled_at: LATER, notes_draft: 'ask about the rash',
    });
    expect(mockServer.payloads.flat().every((r) => !('questions' in r))).toBe(true);
    expect(localRow(id)).toMatchObject({ synced: 1, sync_error: null });
  });

  it('text that is not JSON', async () => {
    const id = await landedWithServerList();
    unsentEdit(id, '[{"id":"q-1","text":"cut off mid-wri');
    await syncPendingVetAppointments();
    expect(serverRow(id)).toMatchObject({ questions: SERVER_LIST, scheduled_at: LATER });
    expect(localRow(id)).toMatchObject({ synced: 1 });
  });

  it('JSON that is not a list', async () => {
    const id = await landedWithServerList();
    unsentEdit(id, '{"q-1":"Is the itch from the food?"}');
    await syncPendingVetAppointments();
    expect(serverRow(id)).toMatchObject({ questions: SERVER_LIST, scheduled_at: LATER });
  });

  it('a local NULL: a booking this phone never gave questions', async () => {
    const id = await landedWithServerList();
    unsentEdit(id, null);
    await syncPendingVetAppointments();
    expect(serverRow(id)).toMatchObject({ questions: SERVER_LIST, scheduled_at: LATER });
  });

  it('batched beside a row that sends a list: still left out, never filled in as NULL', async () => {
    const kept = await landedWithServerList();
    const sent = await bookVetAppointment({ petId: PET, scheduledAt: WHEN });
    await saveAppointmentQuestions(sent, [questionOf(20, 'q-mine')]);
    unsentEdit(kept, oversizedListJson());
    await syncPendingVetAppointments();
    expect(serverRow(kept)).toMatchObject({ questions: SERVER_LIST, scheduled_at: LATER });
    expect(serverRow(sent)?.questions).toEqual([questionOf(20, 'q-mine')]);
    // Two shapes, two statements: one carrying the column, one without it.
    const shapes = mockServer.payloads.map((p) => p.map((r) => 'questions' in r));
    expect(shapes).toEqual(expect.arrayContaining([[true], [false]]));
    expect(localRow(kept)).toMatchObject({ synced: 1 });
    expect(localRow(sent)).toMatchObject({ synced: 1 });
  });
});

describe('a list this phone holds still reaches the server', () => {
  it('a list the owner emptied goes as [], and empties the server\'s', async () => {
    const id = await landedWithServerList();
    await saveAppointmentQuestions(id, []);
    expect(localRow(id).questions).toBe('[]');
    await syncPendingVetAppointments();
    expect(serverRow(id)?.questions).toEqual([]);
  });

  it('a list inside the bound replaces the server\'s (last write wins on the row)', async () => {
    const id = await landedWithServerList();
    const mine = [questionOf(PUSH_BOUND - 200)];
    expect(JSON.stringify(mine).length).toBeLessThanOrEqual(PUSH_BOUND);
    await saveAppointmentQuestions(id, mine);
    await syncPendingVetAppointments();
    expect(serverRow(id)?.questions).toEqual(mine);
  });

  it('a new booking with no questions lands with none', async () => {
    const id = await bookVetAppointment({ petId: PET, scheduledAt: WHEN });
    await syncPendingVetAppointments();
    expect(serverRow(id)).toMatchObject({ scheduled_at: WHEN });
    expect(serverRow(id)?.questions ?? null).toBeNull();
  });
});

describe('bookingQuestionsForPush', () => {
  it('null leaves the column out; a parseable list inside the bound is sent', () => {
    expect(bookingQuestionsForPush(null)).toBeNull();
    expect(bookingQuestionsForPush(undefined)).toBeNull();
    expect(bookingQuestionsForPush('')).toBeNull();
    expect(bookingQuestionsForPush('{ not json')).toBeNull();
    expect(bookingQuestionsForPush('{"a":1}')).toBeNull();
    expect(bookingQuestionsForPush('[]')).toEqual([]);
  });
});
