// CUL-2824 (Correct the visit PR-08; spec §4.5 D5, CV-08.1 to CV-08.4) — a booking moves
// to another of the account's pets.
//
// The production writer (`moveAppointmentToPet`), the production readers and the production
// drain, over the runtime schema in node:sqlite against an emulated server
// (`lib/vetAppointmentRestore.test.ts`' harness; C-39). The server here also emulates the
// two things that make the move safe or unsafe in production:
//
//   • `vet_appointments_owner_insert` / `_update`'s WITH CHECK (migration 066): a row under
//     a pet the caller does not own is refused, 42501;
//   • `trg_vet_appointments_pet_immutable` (migration 113): a write that changes a stored
//     booking's pet is refused, 23514. THE SAME-PET TRIGGER TEST: the move must never trip
//     it, because it never rewrites a pet; it re-books and tombstones.
//
// What is under test: only owner-typed content reaches the new pet; a logged, cancelled or
// removed booking does not move; a pet outside the account's set is refused and nothing is
// written; the booking is under exactly one pet at every step; the reminder is planned
// under the new pet's name.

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
  /** The pets the signed-in caller owns, for the emulated RLS WITH CHECK. */
  ownedPets: new Set<string>(),
  /** How many writes tried to change a stored booking's pet (113's trigger). */
  petRewrites: 0,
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
    if (table === 'vet_appointments') {
      // vet_appointments_owner_insert / _update WITH CHECK (migration 066): the row's pet
      // must be the caller's.
      if (!mockServer.ownedPets.has(String(row.pet_id))) {
        return { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } };
      }
      // trg_vet_appointments_pet_immutable (migration 113): an existing row's pet never changes.
      const stored = mockServerTable(table).get(String(row.id));
      if (stored && stored.pet_id !== row.pet_id) {
        mockServer.petRewrites += 1;
        return { data: null, error: { code: '23514', message: 'vet_appointments.pet_id is immutable' } };
      }
    }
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
import { syncPendingVetAppointments } from './sync';
import { planVetReminders } from './vetReminders';
import {
  bookVetAppointment,
  cancelVetAppointment,
  logVisitFromAppointment,
  moveAppointmentToPet,
  movePetSheetCopy,
  onAppointmentsChanged,
  readAppointmentById,
  readCancelledAppointments,
  readEditableAppointment,
  readReminderInputs,
  readVetVisitsHome,
  saveNotesDraft,
  splitQuestionsForMove,
} from './vetVisits';

const NYX = 'pet-nyx';
const MISO = 'pet-miso';
const STRANGER = 'pet-of-another-account';
const ACCOUNT = [NYX, MISO];
const NAMES = new Map([[NYX, 'Nyx'], [MISO, 'Miso']]);
const DAY = 24 * 60 * 60 * 1000;

// Anchored to the real clock (C-29): the readers split on today.
const daysFromNow = (n: number) => {
  const d = new Date(Date.now() + n * DAY);
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
};

// Two the owner typed (one ticked and answered), one the app drew from Nyx's record, and one
// under a source name this build does not know.
const STORED_QUESTIONS = [
  { id: 'q1', text: 'Is the ear still inflamed?', source: 'owner', source_ref: null, asked_at: '2026-09-16T15:10:00.000Z', answer: 'Yes, mildly.' },
  { id: 'q2', text: 'Can we stop the drops?', source: 'owner', source_ref: 'medication:nyx-drops', asked_at: null, later_build_ref: 'event:nyx-123' },
  { id: 'r1', text: 'Vomited 3 times since Nov 1', source: 'record', source_ref: 'finding:nyx-vomit', asked_at: null },
  { id: 'f1', text: 'Weight is down 0.4 kg', source: 'finding', source_ref: 'weight:nyx-9', asked_at: null },
];
const NOTES = 'Left ear, 10 days of drops.\nAsk about the recheck.';

type LocalAppt = Row & { id: string; pet_id: string };
const localRow = (id: string) =>
  mockLocal.db!.prepare('SELECT * FROM vet_appointments WHERE id = ?').get(id) as LocalAppt;
const allRows = () => mockLocal.db!.prepare('SELECT * FROM vet_appointments ORDER BY created_at, id').all() as LocalAppt[];
const setColumn = (id: string, column: 'vet_visit_id' | 'deleted_at' | 'questions', value: string | null) =>
  mockLocal.db!.prepare(`UPDATE vet_appointments SET ${column} = ? WHERE id = ?`).run(value, id);

/** Nyx's booking with the four stored rows and a notes draft. */
async function preparedBooking(scheduledAt: string = daysFromNow(5)): Promise<string> {
  const id = await bookVetAppointment({ petId: NYX, scheduledAt, clinicName: 'Oak Vets', vetName: 'Dr. Chen', reason: 'Recheck' });
  setColumn(id, 'questions', JSON.stringify(STORED_QUESTIONS));
  await saveNotesDraft(id, NOTES);
  return id;
}

const move = (appointmentId: string, targetPetId: string = MISO, accountPetIds: readonly string[] = ACCOUNT) =>
  moveAppointmentToPet({ appointmentId, targetPetId, accountPetIds });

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
  mockServer.ownedPets = new Set(ACCOUNT);
  mockServer.petRewrites = 0;
  mockRegen.mockClear();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  mockLocal.db?.close();
  mockLocal.db = null;
});

describe('CV-08.3: only what the owner typed travels', () => {
  it('splitQuestionsForMove passes exactly the rows stored as owner, and counts the rest', () => {
    const { travel, stayed } = splitQuestionsForMove(JSON.stringify(STORED_QUESTIONS));
    expect(travel.map((q) => q.id)).toEqual(['q1', 'q2']);
    expect(stayed).toBe(2);
  });

  it('a row under a source this build does not know stays behind (the parser alone would call it owner)', () => {
    const { travel, stayed } = splitQuestionsForMove(JSON.stringify([STORED_QUESTIONS[3]]));
    expect(travel).toEqual([]);
    expect(stayed).toBe(1);
  });

  it('a travelling row is rebuilt: wording, tick and answer, no source_ref and no unknown key', () => {
    const { travel } = splitQuestionsForMove(JSON.stringify(STORED_QUESTIONS));
    expect(travel).toEqual([
      { id: 'q1', text: 'Is the ear still inflamed?', source: 'owner', source_ref: null, asked_at: '2026-09-16T15:10:00.000Z', answer: 'Yes, mildly.' },
      { id: 'q2', text: 'Can we stop the drops?', source: 'owner', source_ref: null, asked_at: null },
    ]);
  });

  it('a record row sharing an id with an owner row does not ride on it', () => {
    const { travel, stayed } = splitQuestionsForMove(JSON.stringify([
      { id: 'dup', text: 'Can we stop the drops?', source: 'owner' },
      { id: 'dup', text: 'Vomited 3 times since Nov 1', source: 'record', source_ref: 'finding:nyx-vomit' },
    ]));
    expect(travel.map((q) => q.text)).toEqual(['Can we stop the drops?']);
    expect(stayed).toBe(1);
  });

  it('a row that is no question on any surface (blank, no id) neither travels nor counts', () => {
    expect(splitQuestionsForMove(JSON.stringify([
      { id: 'b', text: '   ', source: 'record' }, { text: 'no id', source: 'owner' }, null, 'x',
    ]))).toEqual({ travel: [], stayed: 0 });
  });

  it('nothing, unparseable text and a non-array are no questions at all', () => {
    for (const raw of [null, undefined, '', 'not json', '{"id":"q"}']) {
      expect(splitQuestionsForMove(raw)).toEqual({ travel: [], stayed: 0 });
    }
  });

  it('the new booking holds the owner questions and the notes; nothing of Nyx’s record is in it', async () => {
    const from = await preparedBooking();
    const moved = await move(from);
    expect(moved).toMatchObject({ movedQuestions: 2, stayedQuestions: 2 });

    const next = localRow(moved.id);
    expect(next).toMatchObject({
      pet_id: MISO,
      scheduled_at: localRow(from).scheduled_at,
      clinic_name: 'Oak Vets',
      vet_name: 'Dr. Chen',
      reason: 'Recheck',
      notes_draft: NOTES,
      vet_visit_id: null,
      cancelled_at: null,
      deleted_at: null,
      synced: 0,
    });
    expect(JSON.parse(String(next.questions)).map((q: { id: string }) => q.id)).toEqual(['q1', 'q2']);
    // No byte of a record row, a source_ref or an unknown key crossed over.
    const text = JSON.stringify(next);
    for (const leak of ['Vomited', 'Weight is down', 'finding:', 'weight:', 'medication:', 'event:', 'later_build_ref', '"record"']) {
      expect({ leak, found: text.includes(leak) }).toEqual({ leak, found: false });
    }
  });

  it('a booking nobody prepared for moves with null questions and null notes', async () => {
    const from = await bookVetAppointment({ petId: NYX, scheduledAt: daysFromNow(3) });
    await saveNotesDraft(from, '   ');
    const moved = await move(from);
    expect(localRow(moved.id)).toMatchObject({ pet_id: MISO, questions: null, notes_draft: null });
    expect(moved).toMatchObject({ movedQuestions: 0, stayedQuestions: 0 });
  });

  it('the sheet counts what the writer moves (C-4)', async () => {
    const from = await preparedBooking();
    const row = (await readEditableAppointment(from))!;
    const copy = movePetSheetCopy('Nyx', 'Miso', { questions: row.questions, notesDraft: row.notes_draft });
    expect(copy).toEqual({
      title: 'Move this appointment to Miso?',
      travels: 'Your 2 questions and your notes move with it.',
      stays: '2 rows that came from Nyx’s record stay behind, because they are about Nyx.',
      action: 'Move to Miso',
    });
    const moved = await move(from);
    expect(copy.travels).toContain(String(moved.movedQuestions));
    expect(copy.stays).toContain(String(moved.stayedQuestions));
  });
});

describe('movePetSheetCopy', () => {
  const q = (n: number, record = 0) =>
    JSON.stringify([
      ...Array.from({ length: n }, (_, i) => ({ id: `q${i}`, text: `Question ${i}`, source: 'owner' })),
      ...Array.from({ length: record }, (_, i) => ({ id: `r${i}`, text: `Row ${i}`, source: 'record' })),
    ]);
  it.each([
    [q(1), null, 'Your question moves with it.', null],
    [q(3), null, 'Your 3 questions move with it.', null],
    [q(1), 'notes', 'Your question and your notes move with it.', null],
    [null, 'notes', 'Your notes move with it.', null],
    [null, null, 'Its date, clinic and reason move with it.', null],
    [q(0, 1), '  ', 'Its date, clinic and reason move with it.', '1 row that came from Nyx’s record stays behind, because it is about Nyx.'],
  ])('%s / %s', (questions, notesDraft, travels, stays) => {
    const copy = movePetSheetCopy('Nyx', 'Miso', { questions, notesDraft });
    expect(copy.travels).toBe(travels);
    expect(copy.stays).toBe(stays);
  });

  it('carries no exclamation mark and names both pets', () => {
    const copy = movePetSheetCopy('Nyx', 'Miso', { questions: q(2, 1), notesDraft: 'n' });
    const all = [copy.title, copy.travels, copy.stays, copy.action].join(' ');
    expect(all).not.toContain('!');
    expect(all).toContain('Miso');
    expect(all).toContain('Nyx');
  });
});

describe('CV-08.2: only between the account’s pets, and only a booking', () => {
  it('a pet outside the account’s set is refused and nothing is written', async () => {
    const from = await preparedBooking();
    const before = allRows();
    await expect(move(from, STRANGER)).rejects.toThrow(/not one of this account's pets/);
    await expect(move(from, '')).rejects.toThrow(/not one of this account's pets/);
    await expect(move(from, MISO, [])).rejects.toThrow(/not one of this account's pets/);
    expect(allRows()).toEqual(before);
  });

  it('an archived pet is not in the set, so it is refused', async () => {
    const from = await preparedBooking();
    await expect(move(from, MISO, [NYX])).rejects.toThrow(/not one of this account's pets/);
    expect(allRows()).toHaveLength(1);
  });

  it('the same pet is refused and nothing is written', async () => {
    const from = await preparedBooking();
    const before = allRows();
    await expect(move(from, NYX)).rejects.toThrow(/already under that pet/);
    expect(allRows()).toEqual(before);
  });

  it('D5: a logged booking, a cancelled one, a removed one and a missing one do not move', async () => {
    const logged = await preparedBooking();
    setColumn(logged, 'vet_visit_id', 'visit-1');
    const cancelled = await preparedBooking();
    await cancelVetAppointment(cancelled);
    const removed = await preparedBooking();
    setColumn(removed, 'deleted_at', '2026-11-21T10:00:00.000Z');
    const before = allRows();
    for (const id of [logged, cancelled, removed, 'gone']) {
      await expect(move(id)).rejects.toThrow(/no live appointment row matched/);
    }
    expect(allRows()).toEqual(before);
    expect(allRows().filter((r) => r.pet_id === MISO)).toEqual([]);
  });

  it('a booking that stops being one mid-move leaves no row under the new pet (the insert rolls back)', async () => {
    const from = await preparedBooking();
    // The tombstone is the second statement; a trigger that logs the booking between the
    // two stands in for another writer landing inside the transaction.
    mockLocal.db!.exec(`
      CREATE TRIGGER logged_mid_move AFTER INSERT ON vet_appointments
      BEGIN UPDATE vet_appointments SET vet_visit_id = 'visit-9' WHERE id = '${from}'; END;
    `);
    await expect(move(from)).rejects.toThrow(/stopped being a booking mid-move/);
    mockLocal.db!.exec('DROP TRIGGER logged_mid_move');
    expect(allRows().map((r) => r.id)).toEqual([from]);
    expect(localRow(from).deleted_at).toBeNull();
  });

  it('a second move of the same booking is refused: it is a tombstone now', async () => {
    const from = await preparedBooking();
    await move(from);
    await expect(move(from)).rejects.toThrow(/no live appointment row matched/);
    expect(allRows().filter((r) => r.deleted_at === null)).toHaveLength(1);
  });
});

describe('the booking is under exactly one pet at every step', () => {
  it('the old row is a tombstone that kept everything it had; its pet never changed', async () => {
    const from = await preparedBooking();
    const before = localRow(from);
    await moveAppointmentToPet({ appointmentId: from, targetPetId: MISO, accountPetIds: ACCOUNT, now: new Date('2026-11-30T14:00:00.000Z') });
    const after = localRow(from);
    expect(after).toMatchObject({
      pet_id: NYX,
      deleted_at: '2026-11-30T14:00:00.000Z',
      updated_at: '2026-11-30T14:00:00.000Z',
      synced: 0,
      sync_attempts: 0,
      sync_error: null,
    });
    for (const col of ['scheduled_at', 'clinic_name', 'vet_name', 'reason', 'questions', 'notes_draft', 'vet_visit_id', 'cancelled_at', 'created_at']) {
      expect({ col, v: after[col] }).toEqual({ col, v: before[col] });
    }
  });

  it('every reader shows it under Miso and nowhere under Nyx', async () => {
    const from = await preparedBooking(daysFromNow(5));
    const moved = await move(from);

    const nyx = await readVetVisitsHome(NYX);
    expect([nyx.next, ...nyx.later, ...nyx.awaiting].filter(Boolean)).toEqual([]);
    expect(await readCancelledAppointments(NYX)).toEqual([]);
    expect(await readAppointmentById(from)).toBeNull();
    expect(await readEditableAppointment(from)).toBeNull();

    const miso = await readVetVisitsHome(MISO);
    expect(miso.next?.id).toBe(moved.id);
    expect((await readEditableAppointment(moved.id))?.pet_id).toBe(MISO);
    expect(await readCancelledAppointments(MISO)).toEqual([]);
  });

  it('a passed booking lands in Miso’s Waiting on you with its notes door', async () => {
    const from = await preparedBooking(daysFromNow(-4));
    const moved = await move(from);
    const miso = await readVetVisitsHome(MISO);
    expect(miso.awaiting.map((a) => a.id)).toEqual([moved.id]);
    expect(miso.awaiting[0].hasNotes).toBe(true);
    expect((await readVetVisitsHome(NYX)).awaiting).toEqual([]);
  });

  it('it can move back, and the questions the owner typed are still there', async () => {
    const from = await preparedBooking();
    const there = await move(from);
    const back = await move(there.id, NYX);
    expect(localRow(back.id)).toMatchObject({ pet_id: NYX, notes_draft: NOTES });
    expect(JSON.parse(String(localRow(back.id).questions)).map((q: { id: string }) => q.id)).toEqual(['q1', 'q2']);
    expect(allRows().filter((r) => r.deleted_at === null).map((r) => r.id)).toEqual([back.id]);
  });
});

describe('the same-pet trigger test: the move reaches the server without rewriting a pet', () => {
  it('both rows land, each under the pet it has always had; 113’s trigger never fires', async () => {
    const from = await preparedBooking();
    await syncPendingVetAppointments();
    expect(mockServerTable('vet_appointments').get(from)).toMatchObject({ pet_id: NYX, deleted_at: null });

    const moved = await move(from);
    await syncPendingVetAppointments();

    expect(mockServer.petRewrites).toBe(0);
    const server = mockServerTable('vet_appointments');
    expect(server.get(from)).toMatchObject({ pet_id: NYX, deleted_at: expect.any(String) });
    expect(server.get(moved.id)).toMatchObject({ pet_id: MISO, deleted_at: null, notes_draft: NOTES });
    expect((server.get(moved.id)!.questions as { id: string }[]).map((q) => q.id)).toEqual(['q1', 'q2']);
    expect(localRow(from).synced).toBe(1);
    expect(localRow(moved.id).synced).toBe(1);
    // Both pets' Signals are rebuilt: Nyx lost a booking, Miso gained one.
    expect(new Set(mockRegen.mock.calls.map(([p]) => p))).toEqual(new Set([NYX, MISO]));
  });

  it('the emulated trigger does refuse an in-place pet change (the guard measures something)', async () => {
    const from = await preparedBooking();
    await syncPendingVetAppointments();
    // What the move must never do, done by hand.
    mockLocal.db!.prepare(`UPDATE vet_appointments SET pet_id = ?, updated_at = ?, synced = 0 WHERE id = ?`)
      .run(MISO, '2026-11-30T14:00:00.000Z', from);
    await syncPendingVetAppointments();
    // The drain retries a refused batch row by row, so the count is at least one.
    expect(mockServer.petRewrites).toBeGreaterThan(0);
    expect(mockServerTable('vet_appointments').get(from)).toMatchObject({ pet_id: NYX });
  });

  it('a cross-tenant target that got past the phone is refused by the server; the other account gains no row', async () => {
    // The phone's set is wrong (a stale store): the stranger's pet is in it.
    const from = await preparedBooking();
    await syncPendingVetAppointments();
    const moved = await moveAppointmentToPet({ appointmentId: from, targetPetId: STRANGER, accountPetIds: [NYX, STRANGER] });
    await syncPendingVetAppointments();
    expect(mockServerTable('vet_appointments').has(moved.id)).toBe(false);
    expect([...mockServerTable('vet_appointments').values()].filter((r) => r.pet_id === STRANGER)).toEqual([]);
  });
});

describe('a screen still holding the old booking cannot write through its tombstone', () => {
  it('Save on a stale after-visit screen logs no visit under the first pet', async () => {
    const from = await preparedBooking(daysFromNow(-1));
    const held = (await readAppointmentById(from))!;
    await move(from);
    await expect(logVisitFromAppointment({ appointment: held, visitedAt: '2026-11-29' })).rejects.toThrow(/no unlogged appointment row/);
    expect(mockLocal.db!.prepare('SELECT COUNT(*) AS n FROM vet_visits').get()).toEqual({ n: 0 });
    expect(localRow(from).vet_visit_id).toBeNull();
  });

  it('a notes keystroke on a stale screen throws instead of saving into the tombstone', async () => {
    const from = await preparedBooking();
    await move(from);
    await expect(saveNotesDraft(from, 'typed after the move')).rejects.toThrow(/no appointment row matched/);
    expect(localRow(from).notes_draft).toBe(NOTES);
  });
});

describe('what is unsaved on Change moves in the same transaction', () => {
  const details = { scheduledAt: daysFromNow(9), clinicName: '  Elm Vets ', vetName: '', reason: 'Ear recheck' };

  it('the new booking takes the patch; the old row keeps what was saved', async () => {
    const from = await preparedBooking();
    const before = localRow(from);
    const moved = await moveAppointmentToPet({ appointmentId: from, targetPetId: MISO, accountPetIds: ACCOUNT, details });
    expect(localRow(moved.id)).toMatchObject({
      pet_id: MISO, scheduled_at: details.scheduledAt, clinic_name: 'Elm Vets', vet_name: null, reason: 'Ear recheck',
    });
    for (const col of ['scheduled_at', 'clinic_name', 'vet_name', 'reason']) {
      expect({ col, v: localRow(from)[col] }).toEqual({ col, v: before[col] });
    }
  });

  it('a refused move writes none of it: the booking is as it was last saved', async () => {
    const from = await preparedBooking();
    const before = allRows();
    await expect(
      moveAppointmentToPet({ appointmentId: from, targetPetId: STRANGER, accountPetIds: ACCOUNT, details }),
    ).rejects.toThrow();
    setColumn(from, 'vet_visit_id', 'visit-1');
    const logged = allRows();
    await expect(
      moveAppointmentToPet({ appointmentId: from, targetPetId: MISO, accountPetIds: ACCOUNT, details }),
    ).rejects.toThrow();
    expect(allRows()).toEqual(logged);
    expect(before).toHaveLength(1);
    expect(logged[0]).toMatchObject({ reason: 'Recheck', clinic_name: 'Oak Vets' });
  });
});

describe('CV-08.4: the reminder is planned under the new pet’s name', () => {
  it('the planner reads one booking, Miso’s; no reminder names Nyx or the old id', async () => {
    const d = new Date(Date.now() + 10 * DAY);
    d.setHours(10, 30, 0, 0);
    const from = await bookVetAppointment({ petId: NYX, scheduledAt: d.toISOString(), reason: 'Recheck' });

    const before = planVetReminders({ now: new Date(), appointments: (await readReminderInputs()).appointments, petNames: NAMES });
    expect(before.length).toBeGreaterThan(0);
    expect(before.every((p) => p.petId === NYX && p.appointmentIds.includes(from))).toBe(true);

    const moved = await move(from);
    const inputs = await readReminderInputs();
    expect(inputs.appointments.map((a) => [a.id, a.pet_id])).toEqual([[moved.id, MISO]]);
    const after = planVetReminders({ now: new Date(), appointments: inputs.appointments, petNames: NAMES });
    expect(after.length).toBe(before.length);
    for (const p of after) {
      expect(p.petId).toBe(MISO);
      expect(p.appointmentIds).toEqual([moved.id]);
      expect(`${p.title} ${p.body}`).toContain('Miso');
      expect(`${p.title} ${p.body}`).not.toContain('Nyx');
    }
    expect(after.map((p) => p.fireAt)).toEqual(before.map((p) => p.fireAt));
  });

  it('tells the planner once, after the write, and not at all on a refused move', async () => {
    const from = await preparedBooking();
    const heard = jest.fn(() => expect(localRow(from).deleted_at).not.toBeNull());
    const off = onAppointmentsChanged(heard);
    await move(from);
    expect(heard).toHaveBeenCalledTimes(1);
    await expect(move(from)).rejects.toThrow();
    expect(heard).toHaveBeenCalledTimes(1);
    off();
  });
});
