// Engines v3 PR-35 (CUL-1418): the owner's care answers, written against a REAL database
// (node:sqlite over the app's own schema constants, C-35), and the queue that pushes them.
//
// What is pinned here is what the server will accept (082): a visit source always names its
// visit, an Undo is a NEW row carrying the original's source and links, and the push names
// only the nine granted columns, never `created_at` or the local bookkeeping.

const { DatabaseSync } = require('node:sqlite');

interface RawDb {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number };
    all(...params: unknown[]): Record<string, unknown>[];
    get(...params: unknown[]): Record<string, unknown> | undefined;
  };
  close(): void;
}

let mockDb: RawDb;
jest.mock('./db', () => ({
  getDb: () => ({
    runAsync: jest.fn(async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).run(...(params as never[]))),
    getAllAsync: jest.fn(async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...(params as never[]))),
    getFirstAsync: jest.fn(async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).get(...(params as never[])) ?? null),
  }),
  getWatermark: jest.fn(),
  setWatermark: jest.fn(),
}));

// The server, stood in for at the one call the drain makes. Each insert answers from
// `mockServer`, and the payload is recorded so the columns can be asserted.
const mockInserts: Record<string, unknown>[] = [];
let mockServer: (row: Record<string, unknown>) => { data: { id: string }[] | null; error: { code: string; message: string } | null } =
  (row) => ({ data: [{ id: row.id as string }], error: null });
jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: jest.fn(async () => ({ data: { session: { user: { id: 'u1' } } } })) },
    from: jest.fn(() => ({
      insert: (row: Record<string, unknown>) => {
        mockInserts.push(row);
        return { select: async () => mockServer(row) };
      },
    })),
  },
}));
const mockRegen = jest.fn();
jest.mock('./signal', () => ({ triggerSignalRegenDebounced: (petId: string) => mockRegen(petId) }));
jest.mock('./dietTrialSetup', () => ({ getActiveTrialForPet: jest.fn(async () => null) }));

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import {
  CareAnswerRefused, careAnswerLanded, retractVisitCareAnswers, pushCareAnswers, readVisitCareAnswers, recordCareAnswer,
  retractCareAnswer, readVisitCareAnswerRows, restoreCareAnswer, retractVisitSignAnswers,
  answerVisitConcern, readExamForAnswer, VisitAnswerNotWritten,
} from './careAnswers';
import { notifySignedOut } from './sync';

const PET = 'pet-a';
let ids = 0;
const nextId = () => `ack-${++ids}`;

beforeEach(async () => {
  mockDb = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockDb.exec(sql);
  await applyColumnUpgrades(async (sql: string) => mockDb.exec(sql));
  mockInserts.length = 0;
  mockServer = (row) => ({ data: [{ id: row.id as string }], error: null });
  mockRegen.mockClear();
  ids = 0;
});
afterEach(() => mockDb.close());

const row = (id: string) => mockDb.prepare('SELECT * FROM care_acknowledgements WHERE id = ?').get(id) as Record<string, unknown>;

describe('recordCareAnswer', () => {
  // CUL-2829 instance 1 (Vet contacts R5): a visit-sourced answer never names a call, text or
  // email. An exam (and a row whose channel this phone has not learned) still takes one.
  it.each(['phone', 'text', 'email'])('refuses a visit answer naming a %s contact, writing nothing', async (channel) => {
    mockDb.prepare(`INSERT INTO vet_visits (id, pet_id, visited_at, channel) VALUES ('c1', ?, '2026-11-09', ?)`).run(PET, channel);
    for (const source of ['visit_answer', 'at_vet_tick'] as const) {
      await expect(
        recordCareAnswer({ petId: PET, sign: 'vomit', source, anchorOn: '2026-11-09', vetVisitId: 'c1' }, nextId),
      ).rejects.toBeInstanceOf(CareAnswerRefused);
    }
    expect(mockDb.prepare('SELECT COUNT(*) AS n FROM care_acknowledgements').get()).toEqual({ n: 0 });
  });

  it('a visit turned into a call takes back every answer still standing on it, and only those', async () => {
    mockDb.prepare(`INSERT INTO vet_visits (id, pet_id, visited_at, channel) VALUES ('e2', ?, '2026-11-09', 'in_clinic')`).run(PET);
    const a = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'visit_answer', anchorOn: '2026-11-09', vetVisitId: 'e2' }, nextId);
    const b = await recordCareAnswer({ petId: PET, sign: 'cough', source: 'at_vet_tick', anchorOn: '2026-11-09', vetVisitId: 'e2' }, nextId);
    await retractCareAnswer(b, nextId);
    const mine = await recordCareAnswer({ petId: PET, sign: 'itch', source: 'my_vet_knows', anchorOn: '2026-11-09' }, nextId);
    expect(await retractVisitCareAnswers('e2', nextId)).toEqual(['vomit']);
    expect(await readVisitCareAnswers('e2')).toEqual(new Set());
    expect(mockDb.prepare('SELECT COUNT(*) AS n FROM care_acknowledgements WHERE retracts = ?').get(a)).toEqual({ n: 1 });
    expect(mockDb.prepare('SELECT COUNT(*) AS n FROM care_acknowledgements WHERE retracts = ?').get(mine)).toEqual({ n: 0 });
    // Run twice, it takes back nothing more.
    expect(await retractVisitCareAnswers('e2', nextId)).toEqual([]);
  });

  it('still writes a visit answer naming an exam', async () => {
    mockDb.prepare(`INSERT INTO vet_visits (id, pet_id, visited_at, channel) VALUES ('e1', ?, '2026-11-09', 'in_clinic')`).run(PET);
    const id = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'visit_answer', anchorOn: '2026-11-09', vetVisitId: 'e1' }, nextId);
    expect(row(id).vet_visit_id).toBe('e1');
  });

  it('writes one sign, its source and its anchor, queued for the push', async () => {
    const id = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'my_vet_knows', anchorOn: '2026-09-30' }, nextId);
    expect(row(id)).toEqual(expect.objectContaining({
      pet_id: PET, symptom_type: 'vomit', source: 'my_vet_knows', anchor_on: '2026-09-30',
      vet_visit_id: null, diet_trial_id: null, medication_id: null, retracts: null, synced: 0,
    }));
  });

  it('links exactly the parent its source names (082’s CHECKs tie each source to its link)', async () => {
    const trial = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'vet_started_trial', anchorOn: '2026-09-01', dietTrialId: 't1' }, nextId);
    const course = await recordCareAnswer({ petId: PET, sign: 'cough', source: 'vet_started_course', anchorOn: '2026-09-21', medicationId: 'm1' }, nextId);
    const visit = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: 'v1' }, nextId);
    expect([row(trial).diet_trial_id, row(trial).medication_id, row(trial).vet_visit_id]).toEqual(['t1', null, null]);
    expect([row(course).diet_trial_id, row(course).medication_id, row(course).vet_visit_id]).toEqual([null, 'm1', null]);
    expect([row(visit).diet_trial_id, row(visit).medication_id, row(visit).vet_visit_id]).toEqual([null, null, 'v1']);
  });

  it('refuses a visit source with no visit, and a date that is not a local day, before anything is written', async () => {
    await expect(recordCareAnswer({ petId: PET, sign: 'vomit', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: '' }, nextId)).rejects.toThrow();
    await expect(recordCareAnswer({ petId: PET, sign: 'vomit', source: 'my_vet_knows', anchorOn: '2026-09-30T04:00:00Z' }, nextId)).rejects.toThrow();
    expect(mockDb.prepare('SELECT COUNT(*) AS n FROM care_acknowledgements').get()).toEqual({ n: 0 });
  });
});

describe('retractCareAnswer — an Undo is a new row, never an edit', () => {
  it('copies the original’s source and links and names it, leaving the original untouched', async () => {
    const original = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: 'v1' }, nextId);
    const undo = await retractCareAnswer(original, nextId);
    expect(row(undo)).toEqual(expect.objectContaining({
      pet_id: PET, symptom_type: 'vomit', source: 'visit_answer', anchor_on: '2026-09-16', vet_visit_id: 'v1', retracts: original,
    }));
    expect(row(original).retracts).toBeNull();
  });

  it('refuses to retract a retraction, or an answer this phone does not hold', async () => {
    const original = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'my_vet_knows', anchorOn: '2026-09-30' }, nextId);
    const undo = await retractCareAnswer(original, nextId);
    await expect(retractCareAnswer(undo, nextId)).rejects.toThrow();
    await expect(retractCareAnswer('nowhere', nextId)).rejects.toThrow();
  });
});

describe('the push (drainCareAcknowledgementsQueue)', () => {
  it('sends only 082’s nine granted columns, marks the row landed, and regenerates that pet’s Signal', async () => {
    const id = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'my_vet_knows', anchorOn: '2026-09-30' }, nextId);
    await pushCareAnswers();
    expect(mockInserts).toHaveLength(1);
    expect(Object.keys(mockInserts[0]).sort()).toEqual(
      ['anchor_on', 'diet_trial_id', 'id', 'medication_id', 'pet_id', 'retracts', 'source', 'symptom_type', 'vet_visit_id'].sort(),
    );
    expect(await careAnswerLanded(id)).toBe(true);
    expect(mockRegen).toHaveBeenCalledWith(PET);
  });

  it('a 23505 on its own id means it already landed (a lost response): marked, never quarantined', async () => {
    const id = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'my_vet_knows', anchorOn: '2026-09-30' }, nextId);
    mockServer = () => ({ data: null, error: { code: '23505', message: 'duplicate key' } });
    await pushCareAnswers();
    expect(row(id)).toEqual(expect.objectContaining({ synced: 1, sync_error: null }));
  });

  it('offline: stays queued, costs no attempt, and nothing regenerates', async () => {
    const id = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'my_vet_knows', anchorOn: '2026-09-30' }, nextId);
    mockServer = () => ({ data: null, error: { code: '', message: 'Network request failed' } });
    await pushCareAnswers();
    expect(row(id)).toEqual(expect.objectContaining({ synced: 0, sync_attempts: 0 }));
    expect(await careAnswerLanded(id)).toBe(false);
    expect(mockRegen).not.toHaveBeenCalled();
  });

  it('holds an answer whose visit has not landed, and an Undo whose answer has not', async () => {
    mockDb.prepare("INSERT INTO vet_visits (id, pet_id, visited_at, synced) VALUES ('v1', ?, '2026-09-16', 0)").run(PET);
    const visitAnswer = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: 'v1' }, nextId);
    const mine = await recordCareAnswer({ petId: PET, sign: 'cough', source: 'my_vet_knows', anchorOn: '2026-09-30' }, nextId);
    // `mine` is REFUSED (a 42501, which spends an attempt and lets the drain carry on), so
    // the drain does reach the Undo behind it, and only the gate keeps it back.
    mockServer = (r) => (r.id === mine ? { data: null, error: { code: '42501', message: 'refused' } } : { data: [{ id: r.id as string }], error: null });
    const undo = await retractCareAnswer(mine, nextId);
    await pushCareAnswers();
    // Only `mine` went out (and was refused); the visit answer and the Undo were held.
    expect(mockInserts.map((r) => r.id)).toEqual([mine]);
    expect(row(visitAnswer).synced).toBe(0);
    expect(row(undo).synced).toBe(0);
  });

  it('an offline answer and its Undo land in ONE drain, and the Signal regenerates once, after both (adversarial F2)', async () => {
    const id = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'my_vet_knows', anchorOn: '2026-09-30' }, nextId);
    const undo = await retractCareAnswer(id, nextId);
    await pushCareAnswers();
    expect(mockInserts.map((r) => r.id)).toEqual([id, undo]);
    expect(row(undo).synced).toBe(1);
    expect(mockRegen).toHaveBeenCalledTimes(1);
  });

  it('a row that landed still regenerates when a later row stops the drain offline (code review)', async () => {
    const first = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'my_vet_knows', anchorOn: '2026-09-30' }, nextId);
    const second = await recordCareAnswer({ petId: 'pet-b', sign: 'cough', source: 'my_vet_knows', anchorOn: '2026-09-30' }, nextId);
    mockServer = (r) => (r.id === second ? { data: null, error: { code: '', message: 'offline' } } : { data: [{ id: r.id as string }], error: null });
    await pushCareAnswers();
    expect(row(first).synced).toBe(1);
    expect(mockRegen).toHaveBeenCalledWith(PET);
    expect(mockRegen).not.toHaveBeenCalledWith('pet-b');
  });

  it('a sign-out while an insert is in the air marks nothing and arms no regen for the old account (CUL-642 class)', async () => {
    const id = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'my_vet_knows', anchorOn: '2026-09-30' }, nextId);
    mockServer = (r) => {
      notifySignedOut();
      return { data: [{ id: r.id as string }], error: null };
    };
    await pushCareAnswers();
    expect(row(id).synced).toBe(0);
    expect(mockRegen).not.toHaveBeenCalled();
  });

  it('holds the regen while an Undo of a landed answer is still waiting (pass 2, N3)', async () => {
    const id = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'my_vet_knows', anchorOn: '2026-09-30' }, nextId);
    const undo = await retractCareAnswer(id, nextId);
    mockServer = (r) => (r.id === undo ? { data: null, error: { code: '', message: 'offline' } } : { data: [{ id: r.id as string }], error: null });
    await pushCareAnswers();
    expect(row(id).synced).toBe(1);
    expect(row(undo).synced).toBe(0);
    expect(mockRegen).not.toHaveBeenCalled();
    // The next drain lands the Undo, and only then does the Signal regenerate.
    mockServer = (r) => ({ data: [{ id: r.id as string }], error: null });
    await pushCareAnswers();
    expect(mockRegen).toHaveBeenCalledWith(PET);
  });
});


describe('readVisitCareAnswers — what a reopened visit already answered (CUL-2754)', () => {
  it('returns the signs this visit answered, minus any taken back, and none from another visit', async () => {
    await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: 'v1' }, nextId);
    const cough = await recordCareAnswer({ petId: PET, sign: 'cough', source: 'at_vet_tick', anchorOn: '2026-09-16', vetVisitId: 'v1' }, nextId);
    await retractCareAnswer(cough, nextId);
    await recordCareAnswer({ petId: PET, sign: 'itch', source: 'visit_answer', anchorOn: '2026-10-02', vetVisitId: 'v2' }, nextId);
    expect([...(await readVisitCareAnswers('v1'))]).toEqual(['vomit']);
    expect([...(await readVisitCareAnswers('v3'))]).toEqual([]);
  });
});

// ── Correct the visit row 02 (CUL-2817, CV-02.4): the visit page's list and its Undo ──

describe('readVisitCareAnswerRows — the answers a visit still stands by, with their ids', () => {
  it('lists standing answers only, and agrees with readVisitCareAnswers', async () => {
    const vomit = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: 'v1' }, nextId);
    const cough = await recordCareAnswer({ petId: PET, sign: 'cough', source: 'at_vet_tick', anchorOn: '2026-09-16', vetVisitId: 'v1' }, nextId);
    await recordCareAnswer({ petId: PET, sign: 'itch', source: 'visit_answer', anchorOn: '2026-07-16', vetVisitId: 'v-other' }, nextId);
    await retractCareAnswer(cough, nextId);

    const rows = await readVisitCareAnswerRows('v1');
    expect(rows).toEqual([
      { id: vomit, petId: PET, sign: 'vomit', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: 'v1' },
    ]);
    expect(new Set(rows.map((r) => r.sign))).toEqual(await readVisitCareAnswers('v1'));
  });
});

describe('retractVisitSignAnswers — Show on Home again takes back every answer for the sign', () => {
  it('takes back a twin as well as the listed row, and leaves other signs and visits alone', async () => {
    await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: 'v1' }, nextId);
    await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'at_vet_tick', anchorOn: '2026-09-16', vetVisitId: 'v1' }, nextId);
    await recordCareAnswer({ petId: PET, sign: 'cough', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: 'v1' }, nextId);
    await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'visit_answer', anchorOn: '2026-07-16', vetVisitId: 'v-other' }, nextId);

    expect(await retractVisitSignAnswers('v1', 'vomit', nextId)).toBe(2);
    expect((await readVisitCareAnswerRows('v1')).map((r) => r.sign)).toEqual(['cough']);
    expect([...(await readVisitCareAnswers('v-other'))]).toEqual(['vomit']);
  });

  it('throws when nothing stands, writing nothing', async () => {
    await expect(retractVisitSignAnswers('v1', 'vomit', nextId)).rejects.toThrow(/nothing to take back/);
    expect(mockDb.prepare('SELECT COUNT(*) AS n FROM care_acknowledgements').get()).toEqual({ n: 0 });
  });
});

describe('restoreCareAnswer — Undo of Show on Home again writes the same answer, and nothing else', () => {
  const seedExam = (over: { channel?: string | null; visited_at?: string; deleted_at?: string | null } = {}) =>
    mockDb
      .prepare(`INSERT INTO vet_visits (id, pet_id, visited_at, channel, deleted_at) VALUES ('v1', ?, ?, ?, ?)`)
      .run(PET, over.visited_at ?? '2026-09-16', over.channel === undefined ? 'in_clinic' : over.channel, over.deleted_at ?? null);
  const given = async () => {
    const id = await recordCareAnswer({ petId: PET, sign: 'vomit', source: 'at_vet_tick', anchorOn: '2026-09-16', vetVisitId: 'v1' }, nextId);
    return (await readVisitCareAnswerRows('v1')).find((r) => r.id === id)!;
  };
  const count = () => (mockDb.prepare('SELECT COUNT(*) AS n FROM care_acknowledgements').get() as { n: number }).n;

  it('after a retraction, a new answer stands with the original’s sign, source, day and visit', async () => {
    seedExam();
    const original = await given();
    await retractCareAnswer(original.id, nextId);
    expect(await readVisitCareAnswerRows('v1')).toEqual([]);

    const restored = await restoreCareAnswer(original, nextId);
    expect(row(restored)).toMatchObject({
      pet_id: PET, symptom_type: 'vomit', source: 'at_vet_tick', anchor_on: '2026-09-16', vet_visit_id: 'v1', retracts: null, synced: 0,
    });
    expect((await readVisitCareAnswerRows('v1')).map((r) => r.id)).toEqual([restored]);
  });

  // The quieter direction is only ever the reversal of a retraction: it cannot mint an
  // answer over one that still stands, or over one this phone never held.
  it('refuses while the original still stands, writing nothing', async () => {
    seedExam();
    const original = await given();
    await expect(restoreCareAnswer(original, nextId)).rejects.toThrow(/still stands/);
    expect(count()).toBe(1);
  });

  // Adversarial pass (CUL-2817, B1): the original is retracted forever, so "is it
  // retracted" passes on every call. A second Undo would leave a twin that one Show on Home
  // again could not clear.
  it('a second restore is refused: one answer stands, never two', async () => {
    seedExam();
    const original = await given();
    await retractCareAnswer(original.id, nextId);
    await restoreCareAnswer(original, nextId);
    await expect(restoreCareAnswer(original, nextId)).rejects.toThrow(/already stands/);
    expect(await readVisitCareAnswerRows('v1')).toHaveLength(1);
  });

  it('refuses an answer that is not on this phone, or names another visit', async () => {
    seedExam();
    const original = await given();
    await retractCareAnswer(original.id, nextId);
    await expect(restoreCareAnswer({ ...original, id: 'nowhere' }, nextId)).rejects.toThrow(/nothing to restore/);
    await expect(restoreCareAnswer({ ...original, vetVisitId: 'v-other' }, nextId)).rejects.toThrow(/nothing to restore/);
    expect(await readVisitCareAnswerRows('v1')).toEqual([]);
  });

  it('reads the stored row, never the caller’s copy: a tampered sign or day is not written', async () => {
    seedExam();
    const original = await given();
    await retractCareAnswer(original.id, nextId);
    const restored = await restoreCareAnswer({ ...original, sign: 'cough', anchorOn: '2026-11-29' }, nextId);
    expect(row(restored)).toMatchObject({ symptom_type: 'vomit', anchor_on: '2026-09-16' });
  });

  it('a visit that became a call meanwhile restores nothing (CareAnswerRefused)', async () => {
    seedExam();
    const original = await given();
    await retractCareAnswer(original.id, nextId);
    mockDb.prepare(`UPDATE vet_visits SET channel = 'phone' WHERE id = 'v1'`).run();
    await expect(restoreCareAnswer(original, nextId)).rejects.toBeInstanceOf(CareAnswerRefused);
    expect(await readVisitCareAnswerRows('v1')).toEqual([]);
  });

  // Adversarial pass (B2): retract, move the visit's date inside the snackbar's five
  // seconds, Undo. The answer would be dated to a day the visit no longer has.
  it('a visit whose date has moved since restores nothing', async () => {
    seedExam();
    const original = await given();
    await retractCareAnswer(original.id, nextId);
    const before = count();
    mockDb.prepare(`UPDATE vet_visits SET visited_at = '2026-09-10' WHERE id = 'v1'`).run();
    await expect(restoreCareAnswer(original, nextId)).rejects.toThrow(/date has moved/);
    expect(count()).toBe(before);
  });

  it.each([
    ['deleted', { deleted_at: '2026-10-01T00:00:00.000Z' }, /no longer on the record/],
    ['of a channel this phone never learned', { channel: null }, /not known to be an exam/],
  ])('a visit that is %s restores nothing', async (_name, over, message) => {
    seedExam();
    const original = await given();
    await retractCareAnswer(original.id, nextId);
    const before = count();
    if ('deleted_at' in over) mockDb.prepare(`UPDATE vet_visits SET deleted_at = ? WHERE id = 'v1'`).run(over.deleted_at);
    else mockDb.prepare(`UPDATE vet_visits SET channel = NULL WHERE id = 'v1'`).run();
    await expect(restoreCareAnswer(original, nextId)).rejects.toThrow(message);
    expect(count()).toBe(before);
  });

  it('a visit that is not on this phone at all restores nothing', async () => {
    const original = await given();
    await retractCareAnswer(original.id, nextId);
    await expect(restoreCareAnswer(original, nextId)).rejects.toThrow(/no longer on the record/);
  });
});

// Correct the visit row 13 (CUL-2825; the PM's ruling on CUL-2941, option 1): *Talked about
// it* on a saved visit. The quieter direction, so every fact it writes is read from the
// record at the press and each refusal is pinned with nothing written.
describe('answerVisitConcern — Talked about it on a saved visit, from the record alone', () => {
  const TODAY = '2026-12-02';
  const seedVisit = (over: { channel?: string | null; visited_at?: string; deleted_at?: string | null; pet?: string } = {}) =>
    mockDb
      .prepare(`INSERT INTO vet_visits (id, pet_id, visited_at, channel, deleted_at) VALUES ('v1', ?, ?, ?, ?)`)
      .run(over.pet ?? PET, over.visited_at ?? '2026-11-14', over.channel === undefined ? 'in_clinic' : over.channel, over.deleted_at ?? null);
  const count = () => (mockDb.prepare('SELECT COUNT(*) AS n FROM care_acknowledgements').get() as { n: number }).n;
  const dayOnRecord = () => (mockDb.prepare(`SELECT visited_at FROM vet_visits WHERE id = 'v1'`).get()?.visited_at as string | undefined) ?? '2026-11-14';
  const answer = (sign: 'vomit' | 'cough' = 'vomit') =>
    answerVisitConcern('v1', sign, { today: TODAY, newId: nextId, expectedOn: dayOnRecord() });

  it('writes one visit_answer under the VISIT’s pet, dated the VISIT’s day, queued for the push', async () => {
    seedVisit({ pet: 'pet-b' });
    const id = await answer();
    expect(row(id)).toMatchObject({
      pet_id: 'pet-b', symptom_type: 'vomit', source: 'visit_answer', anchor_on: '2026-11-14', vet_visit_id: 'v1', retracts: null, synced: 0,
    });
    expect(count()).toBe(1);
  });

  it('a visit that is not on the record, or deleted, takes no answer', async () => {
    await expect(answer()).rejects.toMatchObject({ reason: 'gone' });
    seedVisit({ deleted_at: '2026-11-20T00:00:00.000Z' });
    await expect(answer()).rejects.toMatchObject({ reason: 'gone' });
    expect(count()).toBe(0);
  });

  it.each(['phone', 'text', 'email'])('a %s contact takes no answer (CareAnswerRefused, as every visit source)', async (channel) => {
    seedVisit({ channel });
    await expect(answer()).rejects.toBeInstanceOf(CareAnswerRefused);
    expect(count()).toBe(0);
  });

  // Louder than `recordCareAnswer` alone, which lets a NULL channel through to its caller.
  it('a visit whose channel this phone never learned takes no answer', async () => {
    seedVisit({ channel: null });
    await expect(answer()).rejects.toMatchObject({ reason: 'not_exam' });
    expect(count()).toBe(0);
  });

  it('a visit dated after today has told a vet nothing yet; the visit’s own day is allowed', async () => {
    seedVisit({ visited_at: '2026-12-03' });
    await expect(answer()).rejects.toMatchObject({ reason: 'not_yet' });
    expect(count()).toBe(0);
    mockDb.prepare(`UPDATE vet_visits SET visited_at = ? WHERE id = 'v1'`).run(TODAY);
    await answer();
    expect(count()).toBe(1);
  });

  it('a second press writes no twin; another sign, and the same sign once taken back, may be answered', async () => {
    seedVisit();
    const first = await answer();
    await expect(answer()).rejects.toBeInstanceOf(VisitAnswerNotWritten);
    await expect(answer()).rejects.toMatchObject({ reason: 'answered' });
    expect(count()).toBe(1);
    await answer('cough');
    await retractCareAnswer(first, nextId);
    await answer();
    // vomit, cough, vomit's retraction, vomit again: exactly one stands per sign.
    expect(count()).toBe(4);
    expect(await readVisitCareAnswers('v1')).toEqual(new Set(['vomit', 'cough']));
    expect((await readVisitCareAnswerRows('v1')).filter((r) => r.sign === 'vomit')).toHaveLength(1);
  });

  it('readExamForAnswer answers only for a live exam with a day', async () => {
    expect(await readExamForAnswer('v1')).toBeNull();
    seedVisit({ pet: 'pet-b' });
    expect(await readExamForAnswer('v1')).toEqual({ petId: 'pet-b', visitedOn: '2026-11-14' });
    for (const sql of [
      `UPDATE vet_visits SET channel = 'phone'`,
      `UPDATE vet_visits SET channel = NULL`,
      `UPDATE vet_visits SET channel = 'in_clinic', deleted_at = '2026-11-20T00:00:00.000Z'`,
    ]) {
      mockDb.exec(sql);
      expect(await readExamForAnswer('v1')).toBeNull();
    }
  });
});
