// Correct the visit row 13 (CUL-2825; the PM's ruling on CUL-2941, option 1): what the
// Visited face may offer *Talked about it* for, and the press. Driven against a REAL
// database through the real writer (C-34, C-35): only Home's concerns, a network read, are
// stood in for.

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
const mockAfterRead: Array<() => void> = [];
const mockAfterStatement: Array<{ match: RegExp; then: () => Promise<void> | void }> = [];
jest.mock('./db', () => ({
  getDb: () => ({
    runAsync: jest.fn(async (sql: string, params: unknown[] = []) => {
      const done = mockDb.prepare(sql).run(...(params as never[]));
      // Another writer landing right after a named statement (adversarial pass 2).
      const i = mockAfterStatement.findIndex((g) => g.match.test(sql));
      if (i > -1) await mockAfterStatement.splice(i, 1)[0].then();
      return done;
    }),
    withTransactionAsync: jest.fn(async (fn: () => Promise<void>) => {
      mockDb.exec('BEGIN');
      try {
        await fn();
        mockDb.exec('COMMIT');
      } catch (e) {
        mockDb.exec('ROLLBACK');
        throw e;
      }
    }),
    getAllAsync: jest.fn(async (sql: string, params: unknown[] = []) => {
      const rows = mockDb.prepare(sql).all(...(params as never[]));
      const i = mockAfterStatement.findIndex((g) => g.match.test(sql));
      if (i > -1) await mockAfterStatement.splice(i, 1)[0].then();
      return rows;
    }),
    getFirstAsync: jest.fn(async (sql: string, params: unknown[] = []) => {
      const found = mockDb.prepare(sql).get(...(params as never[])) ?? null;
      // What another writer does in the gap after a read answered (the adversarial B1 race).
      const gap = mockAfterRead.shift();
      if (gap) gap();
      return found;
    }),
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


import type { HomeConcernRow } from './careVisitConcerns';
let mockConcerns: HomeConcernRow[] | null = [];
jest.mock('./careVisitConcerns', () => ({
  ...jest.requireActual('./careVisitConcerns'),
  readHomeConcerns: jest.fn(async () => mockConcerns),
}));

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { CareAnswerRefused, readVisitCareAnswers, retractVisitSignAnswers, VisitAnswerNotWritten } from './careAnswers';
import { readHomeConcerns } from './careVisitConcerns';
import { answerConcernAtVisit, readConcernsToOffer } from './visitConcernAnswer';

const NOW = new Date(2026, 11, 2, 12);
const concern = (over: Partial<HomeConcernRow> = {}): HomeConcernRow => ({
  sign: 'vomit', title: 'Vomiting 3 times this week', state: 'raised', answerableFrom: '2026-11-01', ...over,
});
const seedVisit = (over: { channel?: string | null; visited_at?: string; deleted_at?: string | null; pet?: string } = {}) =>
  mockDb
    .prepare(`INSERT INTO vet_visits (id, pet_id, visited_at, channel, deleted_at) VALUES ('v1', ?, ?, ?, ?)`)
    .run(over.pet ?? 'pet-a', over.visited_at ?? '2026-11-14', over.channel === undefined ? 'in_clinic' : over.channel, over.deleted_at ?? null);
const count = () => (mockDb.prepare('SELECT COUNT(*) AS n FROM care_acknowledgements').get() as { n: number }).n;
const offered = async () => (await readConcernsToOffer('v1', NOW))?.map((c) => c.sign) ?? null;

beforeEach(async () => {
  mockDb = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockDb.exec(sql);
  await applyColumnUpgrades(async (sql: string) => mockDb.exec(sql));
  mockConcerns = [concern()];
  mockAfterRead.length = 0;
  mockAfterStatement.length = 0;
  (readHomeConcerns as jest.Mock).mockClear();
});
afterEach(() => mockDb.close());

describe('readConcernsToOffer', () => {
  it('offers an open concern the visit’s day can answer, read for the VISIT’s pet', async () => {
    seedVisit({ pet: 'pet-b' });
    expect(await offered()).toEqual(['vomit']);
    expect(readHomeConcerns).toHaveBeenCalledWith('pet-b');
  });

  it.each(['raised', 'raised_again', 'visit_booked'] as const)('%s still takes an answer', async (state) => {
    seedVisit();
    mockConcerns = [concern({ state })];
    expect(await offered()).toEqual(['vomit']);
  });

  // Narrower than the retired screen, which offered every concern with a care state.
  it.each(['with_vet', 'recheck_booked'] as const)('%s is not offered: the server already holds an answer', async (state) => {
    seedVisit();
    mockConcerns = [concern({ state })];
    expect(await offered()).toEqual([]);
  });

  it('a visit before the concern began is not asked about it; the onset day itself is', async () => {
    seedVisit({ visited_at: '2026-10-31' });
    expect(await offered()).toEqual([]);
    mockDb.exec(`UPDATE vet_visits SET visited_at = '2026-11-01'`);
    expect(await offered()).toEqual(['vomit']);
  });

  it('a concern with no onset the record can name is offered, and the server judges it', async () => {
    seedVisit();
    mockConcerns = [concern({ answerableFrom: null })];
    expect(await offered()).toEqual(['vomit']);
  });

  it('a sign already answered at this visit is not offered again, and comes back once taken back', async () => {
    seedVisit();
    await answerConcernAtVisit('v1', 'vomit', NOW);
    expect(await offered()).toEqual([]);
    await retractVisitSignAnswers('v1', 'vomit');
    expect(await offered()).toEqual(['vomit']);
  });

  it.each([
    ['a call', { channel: 'phone' }],
    ['an unknown channel', { channel: null }],
    ['a deleted visit', { deleted_at: '2026-11-20T00:00:00.000Z' }],
    ['a visit dated after today', { visited_at: '2026-12-03' }],
  ])('%s is offered nothing, and Home’s concerns are not even read', async (_label, over) => {
    seedVisit(over);
    expect(await offered()).toEqual([]);
    expect(readHomeConcerns).not.toHaveBeenCalled();
  });

  it('an unread Signal is null, never an empty list (C-12)', async () => {
    seedVisit();
    mockConcerns = null;
    expect(await readConcernsToOffer('v1', NOW)).toBeNull();
  });
});

describe('answerConcernAtVisit — the press asks the record again', () => {
  it('writes the answer the offer described', async () => {
    seedVisit();
    await answerConcernAtVisit('v1', 'vomit', NOW);
    expect(await readVisitCareAnswers('v1')).toEqual(new Set(['vomit']));
    expect(mockDb.prepare('SELECT source, anchor_on, pet_id FROM care_acknowledgements').get()).toEqual({
      source: 'visit_answer', anchor_on: '2026-11-14', pet_id: 'pet-a',
    });
  });

  // The page drew the row, then the world moved. Each is refused with nothing written.
  it('the concern closed since the page drew it (the server now holds an answer)', async () => {
    seedVisit();
    mockConcerns = [concern({ state: 'with_vet' })];
    await expect(answerConcernAtVisit('v1', 'vomit', NOW)).rejects.toMatchObject({ reason: 'not_offered' });
    expect(count()).toBe(0);
  });

  it('the concern left Home since', async () => {
    seedVisit();
    mockConcerns = [];
    await expect(answerConcernAtVisit('v1', 'vomit', NOW)).rejects.toMatchObject({ reason: 'not_offered' });
    expect(count()).toBe(0);
  });

  it('a sign Home never raised cannot be answered by naming it', async () => {
    seedVisit();
    await expect(answerConcernAtVisit('v1', 'cough', NOW)).rejects.toBeInstanceOf(VisitAnswerNotWritten);
    expect(count()).toBe(0);
  });

  it('Home’s concerns cannot be read: refused as unread, never written blind', async () => {
    seedVisit();
    mockConcerns = null;
    await expect(answerConcernAtVisit('v1', 'vomit', NOW)).rejects.toMatchObject({ reason: 'unread' });
    expect(count()).toBe(0);
  });

  it('the visit’s date moved to before the concern began', async () => {
    seedVisit();
    mockDb.exec(`UPDATE vet_visits SET visited_at = '2026-10-20'`);
    await expect(answerConcernAtVisit('v1', 'vomit', NOW)).rejects.toMatchObject({ reason: 'not_offered' });
    expect(count()).toBe(0);
  });

  it('the visit became a call on another phone', async () => {
    seedVisit();
    mockDb.exec(`UPDATE vet_visits SET channel = 'phone'`);
    await expect(answerConcernAtVisit('v1', 'vomit', NOW)).rejects.toMatchObject({ reason: 'not_offered' });
    expect(count()).toBe(0);
    // And the writer alone refuses it too, should a caller skip the offer.
    const { answerVisitConcern } = jest.requireActual('./careAnswers');
    await expect(answerVisitConcern('v1', 'vomit', { today: '2026-12-02', expectedOn: '2026-11-14' })).rejects.toBeInstanceOf(CareAnswerRefused);
    expect(count()).toBe(0);
  });

  it('two presses write one answer', async () => {
    seedVisit();
    await answerConcernAtVisit('v1', 'vomit', NOW);
    await expect(answerConcernAtVisit('v1', 'vomit', NOW)).rejects.toMatchObject({ reason: 'not_offered' });
    expect(count()).toBe(1);
  });
});

// Adversarial pass, B1 (CUL-2825): the record moves BETWEEN a read and the write. Each read
// below answers from the record as it was, then another writer lands before the INSERT.
// The row goes in through one statement that repeats every condition, so none of these
// leaves an answer standing.
describe('the write is one statement: nothing landing after the reads gets an answer written', () => {
  const { answerVisitConcern } = jest.requireActual('./careAnswers');
  const write = () => answerVisitConcern('v1', 'vomit', { today: '2026-12-02', expectedOn: '2026-11-14' });

  it('the date moves after the writer read the visit: refused, nothing dated the old day or the new', async () => {
    seedVisit();
    mockAfterRead.push(() => mockDb.exec(`UPDATE vet_visits SET visited_at = '2026-10-20'`));
    await expect(write()).rejects.toMatchObject({ reason: 'not_offered' });
    expect(count()).toBe(0);
  });

  it('the visit becomes a call after the writer read it as an exam', async () => {
    seedVisit();
    mockAfterRead.push(() => mockDb.exec(`UPDATE vet_visits SET channel = 'phone'`));
    await expect(write()).rejects.toBeInstanceOf(VisitAnswerNotWritten);
    expect(count()).toBe(0);
  });

  it('the visit is deleted after the writer read it', async () => {
    seedVisit();
    mockAfterRead.push(() => mockDb.exec(`UPDATE vet_visits SET deleted_at = '2026-12-02T00:00:00.000Z'`));
    await expect(write()).rejects.toBeInstanceOf(VisitAnswerNotWritten);
    expect(count()).toBe(0);
  });

  it('a second writer lands the same answer in the gap: one stands, and the refusal says answered', async () => {
    seedVisit();
    mockAfterRead.push(() =>
      mockDb.exec(
        `INSERT INTO care_acknowledgements (id, pet_id, symptom_type, source, anchor_on, vet_visit_id, created_at, synced)
         VALUES ('other', 'pet-a', 'vomit', 'visit_answer', '2026-11-14', 'v1', '2026-12-02T00:00:00.000Z', 0)`,
      ),
    );
    await expect(write()).rejects.toMatchObject({ reason: 'answered' });
    expect(count()).toBe(1);
  });

  it('the date the offer was judged against is not the record’s: refused before any write', async () => {
    seedVisit({ visited_at: '2026-11-20' });
    await expect(write()).rejects.toMatchObject({ reason: 'not_offered' });
    expect(count()).toBe(0);
  });

  it('the press carries the offer’s day: a date moved between the offer and the write is refused', async () => {
    seedVisit();
    // The offer's reads: the exam (1), then the standing answers have no getFirst. The move
    // lands after the offer's own read of the visit, before the writer's.
    mockAfterRead.push(() => mockDb.exec(`UPDATE vet_visits SET visited_at = '2026-11-02'`));
    await expect(answerConcernAtVisit('v1', 'vomit', NOW)).rejects.toBeInstanceOf(VisitAnswerNotWritten);
    expect(count()).toBe(0);
  });
});

// Adversarial pass 2 (CUL-2825): the date move has a gap of its own, between reading which
// answers to take back and writing the new day. It closes it by ORDER: the day is written
// first. Driven through the real `moveVisitDateTakingOff` and the real answer writer on one
// connection, with the answer landing at the exact statement the pass found.
describe('a Talked about it answer racing a date move never ends up dated a day the visit no longer has', () => {
  const { answerVisitConcern, readVisitCareAnswerRows } = jest.requireActual('./careAnswers');
  const { moveVisitDateTakingOff } = jest.requireActual('./vetVisits');
  const press = () => answerVisitConcern('v1', 'vomit', { today: '2026-12-02', expectedOn: '2026-11-14' });
  const visitDay = () => (mockDb.prepare(`SELECT visited_at FROM vet_visits WHERE id = 'v1'`).get() as { visited_at: string }).visited_at;

  // THE GAP PASS 2 FOUND: right after the move has read which answers to take back. With the
  // read first (as it was) the visit still held its old day here, so the press was written
  // and stood, misdated. With the day written first, the press is refused.
  it('the press lands right after the move read the answers to take back: refused, nothing stands', async () => {
    seedVisit();
    let refusal: unknown = null;
    mockAfterStatement.push({ match: /FROM care_acknowledgements a\s+WHERE a\.vet_visit_id = \? AND a\.retracts IS NULL AND a\.anchor_on <> \?/, then: () => press().catch((e: unknown) => { refusal = e; }) });
    await moveVisitDateTakingOff('v1', '2026-11-20', []);
    expect(refusal).toBeInstanceOf(VisitAnswerNotWritten);
    expect(visitDay()).toBe('2026-11-20');
    expect(await readVisitCareAnswerRows('v1')).toEqual([]);
  });

  it('the press landed just before the move: the move reads it after writing the day, and takes it back', async () => {
    seedVisit();
    await press();
    expect(await moveVisitDateTakingOff('v1', '2026-11-20', [])).toEqual(['vomit']);
    expect(await readVisitCareAnswerRows('v1')).toEqual([]);
  });

  it('the order itself: the day is written before the answers to take back are read', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, 'vetVisits.ts'), 'utf8') as string;
    const fn = source.slice(source.indexOf('export async function moveVisitDateTakingOff'));
    const body = fn.slice(0, fn.indexOf('\n}\n'));
    expect(body.indexOf('SET visited_at = ?')).toBeGreaterThan(-1);
    expect(body.indexOf('SET visited_at = ?')).toBeLessThan(body.indexOf('FROM care_acknowledgements a'));
  });
});
