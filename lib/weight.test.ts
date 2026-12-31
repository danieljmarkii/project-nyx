// B-186 — weight-check write helper + the lbs<->kg conversion contract.
//
// Two things matter here:
//  1. The pure conversion/validation rules (parseWeightLbsToKg) are the gate that
//     keeps a 0/NaN out of the trend line — the client half of the DB CHECK.
//  2. insertWeightCheck must fire BOTH durable writes (event + weight_checks child)
//     AND the sync push, in FK order — the drift-guard insertMeal/insertMedicationDose
//     exist to prevent (a half-written weight check would sync an orphaned event).
//
// jest hoists jest.mock() above the imports, so any variable a factory closes over
// must be `mock`-prefixed.

const mockRunAsync = jest.fn().mockResolvedValue(undefined);
const mockGetFirstAsync = jest.fn().mockResolvedValue(null);
const mockGetAllAsync = jest.fn().mockResolvedValue([]);
// withTransactionAsync runs its callback immediately (the real one wraps in a txn);
// the test only cares that the callback's writes land.
const mockWithTransactionAsync = jest.fn(async (cb: () => Promise<void>) => { await cb(); });
jest.mock('./db', () => ({
  getDb: () => ({
    runAsync: mockRunAsync,
    getFirstAsync: mockGetFirstAsync,
    getAllAsync: mockGetAllAsync,
    withTransactionAsync: mockWithTransactionAsync,
  }),
}));

const mockSyncPendingEvents = jest.fn().mockResolvedValue(undefined);
const mockSyncPendingWeightChecks = jest.fn().mockResolvedValue(undefined);
jest.mock('./sync', () => ({
  syncPendingEvents: (...a: unknown[]) => mockSyncPendingEvents(...a),
  syncPendingWeightChecks: (...a: unknown[]) => mockSyncPendingWeightChecks(...a),
}));

let mockIdCounter = 0;
jest.mock('./utils', () => ({
  ...jest.requireActual('./utils'),
  uuid: () => `id-${++mockIdCounter}`,
}));

// supabase.from('pets').update({ weight_kg }).eq('id', petId)[.in('weight_kg', […])]
// The second filter is the identity gate, answered by the database in the write that depends
// on it, so the first `.eq` returns something both awaitable and chainable.
const mockPetsGate = jest.fn().mockResolvedValue({ error: null });
const mockFilter = (answer: Promise<{ error: null }>) => {
  const query = Object.assign(answer, { in: mockPetsGate, or: mockPetsGate, abortSignal: () => query });
  return query;
};
const mockPetsEq = jest.fn((): ReturnType<typeof mockFilter> =>
  mockFilter(Promise.resolve({ error: null })),
);
const mockPetsUpdate = jest.fn(() => ({ eq: mockPetsEq }));
jest.mock('./supabase', () => ({
  supabase: {
    from: jest.fn(() => ({ update: mockPetsUpdate })),
    auth: { getSession: async () => ({ data: { session: {} } }) },
  },
}));

// The one row of the local table the writer keeps its unsent moves in, per pet.
const mockOwed = new Map<string, string>();
const mockLocalRun = async (sql: string, params: unknown[] = []) => {
  if (/INSERT INTO sync_watermarks/.test(sql)) mockOwed.set(params[0] as string, params[1] as string);
  if (/DELETE FROM sync_watermarks/.test(sql) && mockOwed.get(params[0] as string) === params[1]) mockOwed.delete(params[0] as string);
  return { changes: 1 };
};
const mockLocalAll = async (sql: string, params: unknown[] = []) => {
  const owed = /FROM sync_watermarks WHERE table_name/.test(sql) ? mockOwed.get(params[0] as string) : undefined;
  return owed ? [{ watermark: owed }] : [];
};

import { beginGapRead, clearGapWarnings, keepGapAnswer, keptGapAnswer } from './gapWarningMemory';
import {
  kgToLbs, kgToLbsNum, lbsToKg, parseWeightLbsToKg, MAX_WEIGHT_LBS,
  insertWeightCheck, getLatestWeightKg, getLatestWeighing, getWeightKgForEvent, updateWeightCheck,
  getWeightHistory, getWeightReadings, getWeightReadingCount,
  computeWeightTrend, reconcileWeightSnapshotAfterDelete,
  describeWeightDelta, formatWeightDate, weightHint, weightFarOffLine, weighInWhen, pushWeightSnapshot, type WeightTrend,
} from './weight';
import { usePetStore, type Pet } from '../store/petStore';

// Drain past the fire-and-forget syncPendingEvents().then(syncPendingWeightChecks)
// chain (a macrotask, like meals.test.ts).
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  mockOwed.clear();
  mockRunAsync.mockClear().mockImplementation(mockLocalRun);
  mockGetFirstAsync.mockClear().mockResolvedValue(null);
  mockGetAllAsync.mockClear().mockImplementation(mockLocalAll);
  mockWithTransactionAsync.mockClear();
  mockSyncPendingEvents.mockClear();
  mockSyncPendingWeightChecks.mockClear();
  mockPetsEq.mockClear();
  mockPetsGate.mockClear().mockResolvedValue({ error: null });
  mockPetsUpdate.mockClear();
  mockIdCounter = 0;
});

describe('kg <-> lbs conversion', () => {
  it('lbsToKg rounds to 2dp; kgToLbs rounds to 0.1', () => {
    expect(lbsToKg(10)).toBeCloseTo(4.54, 2);
    expect(kgToLbs(4.54)).toBe('10');
    // round-trips a typical cat weight within display precision
    expect(kgToLbs(lbsToKg(8.6))).toBe('8.6');
  });

  it('kgToLbs returns a string (the pre-fill value)', () => {
    expect(typeof kgToLbs(5)).toBe('string');
  });
});

describe('parseWeightLbsToKg (the no-junk-in-the-trend gate)', () => {
  it('parses a valid lbs string into rounded kg', () => {
    expect(parseWeightLbsToKg('10')).toBeCloseTo(4.54, 2);
    expect(parseWeightLbsToKg('  8.6 ')).toBeCloseTo(3.9, 1);
  });

  it('rejects empty, non-numeric, zero, and negative input (returns null)', () => {
    expect(parseWeightLbsToKg('')).toBeNull();
    expect(parseWeightLbsToKg('   ')).toBeNull();
    expect(parseWeightLbsToKg('abc')).toBeNull();
    expect(parseWeightLbsToKg('0')).toBeNull();
    expect(parseWeightLbsToKg('-5')).toBeNull();
  });

  // CUL-3370: 9,7 then 9,1 used to store 9 and 9, so the loss vanished.
  it('keeps the decimals of a comma, so a loss between two weigh-ins survives', () => {
    expect(parseWeightLbsToKg('9,7')).toBe(lbsToKg(9.7));
    expect(parseWeightLbsToKg('9,1')).toBe(lbsToKg(9.1));
  });

  it('refuses text it cannot read in full rather than storing the part it could', () => {
    expect(parseWeightLbsToKg('8 9')).toBeNull();
    expect(parseWeightLbsToKg('8,9,1')).toBeNull();
    expect(parseWeightLbsToKg('1,250')).toBeNull();
  });

  it('rejects an implausibly-large value so it never wedges the sync queue', () => {
    // A fat-fingered "9999" would convert to ~4536 kg and 23514 against the
    // NUMERIC(5,2) column, sticking in the queue forever — rejected at the gate.
    expect(parseWeightLbsToKg('9999')).toBeNull();
    expect(parseWeightLbsToKg(String(MAX_WEIGHT_LBS + 1))).toBeNull();
    // The boundary itself is allowed.
    expect(parseWeightLbsToKg(String(MAX_WEIGHT_LBS))).not.toBeNull();
  });

  // CUL-698. The input guard reads POUNDS and the write stores KILOGRAMS, so a
  // positive pound value that rounds to 0 kg used to clear `lbs <= 0` and reach
  // the write as the one value the whole gate exists to refuse. Asserted on the
  // CONVERTED value, not just for null: `toBeNull()` alone would still pass if a
  // later change returned 0 by a different route, and 0 is the defect.
  it('rejects a positive lbs value that rounds to zero kg', () => {
    expect(parseWeightLbsToKg('0.01')).toBeNull();
    expect(parseWeightLbsToKg('0.005')).toBeNull();
    expect(parseWeightLbsToKg('0.0001')).toBeNull();
    expect(parseWeightLbsToKg('1e-9')).toBeNull();
  });

  it('accepts the smallest lbs input that still stores a non-zero kg', () => {
    // 0.02 lb → 0.01 kg: the boundary on the allowed side, so the guard above is
    // rejecting a rounds-to-zero value rather than everything small. Together
    // these two pin the edge from both directions.
    expect(parseWeightLbsToKg('0.02')).toBe(0.01);
  });

  it('never returns a value the DB CHECK (weight_kg > 0) would refuse', () => {
    // The gate's contract in one line, swept rather than sampled: whatever it
    // returns is storable. A rounds-to-zero input must come back null — never 0.
    for (let lbs = 0; lbs <= 1; lbs += 0.001) {
      const kg = parseWeightLbsToKg(String(lbs));
      if (kg !== null) expect(kg).toBeGreaterThan(0);
    }
  });
});

describe('insertWeightCheck', () => {
  const PARAMS = {
    petId: 'pet-1',
    weightKg: 4.54,
    occurredAt: new Date('2026-06-26T08:00:00.000Z'),
    occurredAtSource: 'now' as const,
  };

  it('writes BOTH rows in a transaction and pushes events-before-weight_checks', async () => {
    await insertWeightCheck(PARAMS);
    await flush();

    expect(mockWithTransactionAsync).toHaveBeenCalledTimes(1);
    const sql = mockRunAsync.mock.calls.map((c) => c[0] as string);
    expect(sql.some((s) => /INSERT INTO events/.test(s))).toBe(true);
    expect(sql.some((s) => /INSERT INTO weight_checks/.test(s))).toBe(true);

    // FK push order: events before weight_checks (the child FK→events.id).
    expect(mockSyncPendingEvents).toHaveBeenCalledTimes(1);
    expect(mockSyncPendingWeightChecks).toHaveBeenCalledTimes(1);
  });

  it('writes the event as a witnessed weight_check with the given time + source', async () => {
    await insertWeightCheck(PARAMS);
    const eventCall = mockRunAsync.mock.calls.find((c) => /INSERT INTO events/.test(c[0] as string))!;
    const sql = eventCall[0] as string;
    const args = eventCall[1] as unknown[];
    expect(sql).toMatch(/'weight_check'/);
    expect(sql).toMatch(/'witnessed'/);
    // Placeholders === params — guards the B-057 INSERT-drift class.
    expect((sql.match(/\?/g) ?? []).length).toBe(args.length);
    // id, pet_id, occurred_at, notes (on the EVENT), occurred_at_source, created_at, updated_at
    expect(args).toEqual(['id-1', 'pet-1', '2026-06-26T08:00:00.000Z', null, 'now', expect.any(String), expect.any(String)]);
  });

  it('writes the owner note to the EVENT row (where it renders), not the child', async () => {
    await insertWeightCheck({ ...PARAMS, notes: 'weighed at the vet' });
    const eventCall = mockRunAsync.mock.calls.find((c) => /INSERT INTO events/.test(c[0] as string))!;
    expect((eventCall[1] as unknown[])).toContain('weighed at the vet');
    // The child's notes column is a literal NULL in the SQL (forward-compatible),
    // so the note is never duplicated onto weight_checks.
    const childCall = mockRunAsync.mock.calls.find((c) => /INSERT INTO weight_checks/.test(c[0] as string))!;
    expect((childCall[1] as unknown[])).not.toContain('weighed at the vet');
  });

  it('weight_checks INSERT carries the value and matches its placeholder count', async () => {
    await insertWeightCheck(PARAMS);
    const childCall = mockRunAsync.mock.calls.find((c) => /INSERT INTO weight_checks/.test(c[0] as string))!;
    const sql = childCall[0] as string;
    const args = childCall[1] as unknown[];
    expect((sql.match(/\?/g) ?? []).length).toBe(args.length);
    // id, event_id, pet_id, weight_kg, created_at, updated_at (notes is literal NULL)
    expect(args[0]).toBe('id-2');
    expect(args[1]).toBe('id-1'); // event_id links to the parent event
    expect(args[2]).toBe('pet-1');
    expect(args[3]).toBe(4.54);   // the measured value
  });

  it('aborts the weight push when the parent-event push rejects (FK order holds)', async () => {
    mockSyncPendingEvents.mockRejectedValueOnce(new Error('offline'));
    await insertWeightCheck(PARAMS);
    await flush();
    // The .then(syncPendingWeightChecks) chain must not run if events failed —
    // pushing a child before its FK parent would 23503 server-side.
    expect(mockSyncPendingEvents).toHaveBeenCalledTimes(1);
    expect(mockSyncPendingWeightChecks).not.toHaveBeenCalled();
  });

  it('returns the ids + timestamps the caller needs', async () => {
    const res = await insertWeightCheck(PARAMS);
    expect(res.eventId).toBe('id-1');
    expect(res.weightCheckId).toBe('id-2');
    expect(res.occurredAtIso).toBe('2026-06-26T08:00:00.000Z');
    expect(typeof res.now).toBe('string');
  });
});

// CUL-3197 — the reading is committed before the sync kick, so a synchronous throw there
// is logged and the write resolves: a rejection reads to the log screen as "nothing
// saved", and the owner's retry would write the reading twice.
describe('insertWeightCheck — the tail after the commit never rejects (CUL-3197)', () => {
  it('a sync push that throws synchronously: the reading still resolves with its row', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSyncPendingEvents.mockImplementationOnce(() => { throw new Error('drain'); });
    const res = await insertWeightCheck({
      petId: 'pet-1', weightKg: 4.54, occurredAt: new Date('2026-06-26T08:00:00.000Z'), occurredAtSource: 'now',
    });
    expect(res.eventId).toEqual(expect.any(String));
    expect(mockRunAsync.mock.calls.some((c) => /INSERT INTO weight_checks/.test(String(c[0])))).toBe(true);
    err.mockRestore();
  });
});

describe('getLatestWeightKg', () => {
  it('returns the most-recent reading in kg, or null when none', async () => {
    mockGetFirstAsync.mockResolvedValueOnce({ weight_kg: 4.31 });
    expect(await getLatestWeightKg('pet-1')).toBe(4.31);

    mockGetFirstAsync.mockResolvedValueOnce(null);
    expect(await getLatestWeightKg('pet-1')).toBeNull();
  });

  it('orders by occurred_at and filters soft-deleted parents', async () => {
    await getLatestWeightKg('pet-1');
    const sql = mockGetFirstAsync.mock.calls[0][0] as string;
    expect(sql).toMatch(/ORDER BY julianday\(e\.occurred_at\) DESC, julianday\(e\.created_at\) DESC/);
    expect(sql).toMatch(/e\.deleted_at IS NULL/);
  });
});

// Three answers, never two (CUL-3351): the hint says "first weigh-in" only over a null.
describe('getLatestWeighing', () => {
  const occurred_at = '2026-10-02T13:00:00.000Z';

  it('a reading, with its date', async () => {
    mockGetFirstAsync.mockResolvedValueOnce({ weight_kg: 3.67, occurred_at });
    expect(await getLatestWeighing('p1')).toEqual({ weightKg: 3.67, occurredAt: occurred_at });
  });

  it('null for a pet never weighed', async () => {
    mockGetFirstAsync.mockResolvedValueOnce(null);
    expect(await getLatestWeighing('p1')).toBeNull();
  });

  it('undefined, not null, for a weigh-in whose value is not on this phone yet', async () => {
    mockGetFirstAsync.mockResolvedValueOnce({ weight_kg: null, occurred_at });
    expect(await getLatestWeighing('p1')).toBeUndefined();
  });
});

describe('getWeightKgForEvent (edit pre-fill, B-197)', () => {
  it('returns the child weight_kg for the event, or null when none', async () => {
    mockGetFirstAsync.mockResolvedValueOnce({ weight_kg: 4.31 });
    expect(await getWeightKgForEvent('evt-1')).toBe(4.31);
    mockGetFirstAsync.mockResolvedValueOnce(null);
    expect(await getWeightKgForEvent('evt-1')).toBeNull();
  });

  it('reads the child by event_id', async () => {
    mockGetFirstAsync.mockResolvedValueOnce({ weight_kg: 4.31 });
    await getWeightKgForEvent('evt-1');
    const [sql, args] = mockGetFirstAsync.mock.calls[0];
    expect(sql).toMatch(/FROM weight_checks WHERE event_id = \?/);
    expect(args).toEqual(['evt-1']);
  });
});

describe('updateWeightCheck (edit the value, B-197)', () => {
  it('updates the child (synced=0), re-points the snapshot, does NOT self-push, returns petId+snapshot', async () => {
    // 1st getFirstAsync = pet_id lookup; 2nd = the latest reading (the new snapshot).
    mockGetFirstAsync
      .mockResolvedValueOnce({ pet_id: 'pet-1' })
      .mockResolvedValueOnce({ event_id: 'evt-9', weight_kg: 4.2 });
    mockGetAllAsync.mockImplementation(async (sql: string, params: unknown[] = []) =>
      /DISTINCT weight_kg/.test(sql) ? [{ weight_kg: 5 }] : mockLocalAll(sql, params));
    usePetStore.setState({ pets: [{ id: 'pet-1', weight_kg: 5 } as Pet] });

    const res = await updateWeightCheck('evt-9', 4.2);
    await flush();

    // child UPDATE, marked unsynced so it re-pushes under last-write-wins
    const upd = mockRunAsync.mock.calls.find((c) => /UPDATE weight_checks SET/.test(c[0] as string))!;
    expect(upd[0]).toMatch(/weight_kg = \?/);
    expect(upd[0]).toMatch(/synced = 0/);
    expect(upd[0]).toMatch(/WHERE event_id = \?/);
    expect(upd[1]).toEqual([4.2, expect.any(String), 'evt-9']);

    // snapshot re-pointed to the latest reading (by occurred_at)
    expect(mockPetsUpdate).toHaveBeenCalledWith({ weight_kg: 4.2 });
    expect(mockPetsEq).toHaveBeenCalledWith('id', 'pet-1');

    // Does NOT self-push: the child's sync gate needs the parent event synced=1,
    // but the caller (edit-event) just marked it synced=0 — so the ordered push
    // (events → then meals + weight_checks) is the caller's job (B-197 review).
    expect(mockSyncPendingWeightChecks).not.toHaveBeenCalled();
    expect(res).toEqual({ petId: 'pet-1', snapshotKg: 4.2 });
  });

  it('no-ops when the event has no weight child (returns null; no write, snapshot, or sync)', async () => {
    mockGetFirstAsync.mockResolvedValueOnce(null); // pet_id lookup misses
    const res = await updateWeightCheck('evt-x', 4.2);
    await flush();
    expect(res).toBeNull();
    expect(mockRunAsync).not.toHaveBeenCalled();
    expect(mockPetsUpdate).not.toHaveBeenCalled();
    expect(mockSyncPendingWeightChecks).not.toHaveBeenCalled();
  });
});

describe('kgToLbsNum', () => {
  it('returns a number rounded to 0.1 lb, matching kgToLbs', () => {
    expect(kgToLbsNum(4.54)).toBe(10);
    expect(typeof kgToLbsNum(5)).toBe('number');
    // The string and numeric forms agree (one rounding rule, so chart === caption).
    expect(String(kgToLbsNum(3.9))).toBe(kgToLbs(3.9));
  });
});

describe('getWeightHistory', () => {
  it('reverses the DESC-LIMIT query into oldest-first readings', async () => {
    // Query returns most-recent-first (so LIMIT keeps the latest window); the card
    // draws oldest-first, so the helper reverses.
    mockGetAllAsync.mockResolvedValueOnce([
      { weight_kg: 4.3, occurred_at: '2026-06-20T08:00:00.000Z' },
      { weight_kg: 4.5, occurred_at: '2026-06-10T08:00:00.000Z' },
      { weight_kg: 4.7, occurred_at: '2026-06-01T08:00:00.000Z' },
    ]);
    const readings = await getWeightHistory('pet-1');
    expect(readings.map((r) => r.weightKg)).toEqual([4.7, 4.5, 4.3]);
    expect(readings[0].occurredAt).toBe('2026-06-01T08:00:00.000Z');
  });

  it('joins to events for occurred_at, filters soft-deletes, scopes by pet + limit', async () => {
    await getWeightHistory('pet-1', 12);
    const [sql, args] = mockGetAllAsync.mock.calls[0];
    expect(sql).toMatch(/JOIN events e ON e\.id = wc\.event_id/);
    expect(sql).toMatch(/e\.deleted_at IS NULL/);
    expect(sql).toMatch(/ORDER BY julianday\(e\.occurred_at\) DESC, julianday\(e\.created_at\) DESC/);
    expect(sql).toMatch(/LIMIT \?/);
    expect(args).toEqual(['pet-1', 12]);
  });

  it('returns [] when there are no readings', async () => {
    mockGetAllAsync.mockResolvedValueOnce([]);
    expect(await getWeightHistory('pet-1')).toEqual([]);
  });
});

describe('getWeightReadings (CUL-223 — the history screen\'s read)', () => {
  it('carries the parent event id, which is the row\'s tap target', async () => {
    mockGetAllAsync.mockResolvedValueOnce([
      { event_id: 'e2', weight_kg: 4.3, occurred_at: '2026-06-20T08:00:00.000Z',
        occurred_at_confidence: 'witnessed', occurred_at_earliest: null, occurred_at_latest: null },
    ]);
    const rows = await getWeightReadings('pet-1');
    expect(rows[0].eventId).toBe('e2');
  });

  it('returns NEWEST-first — the order a history list is read in', async () => {
    // The opposite of getWeightHistory, which reverses to chronological for the
    // sparkline. Sharing one order would put either the chart or the list backwards.
    mockGetAllAsync.mockResolvedValueOnce([
      { event_id: 'newest', weight_kg: 4.3, occurred_at: '2026-06-20T08:00:00.000Z',
        occurred_at_confidence: 'witnessed', occurred_at_earliest: null, occurred_at_latest: null },
      { event_id: 'oldest', weight_kg: 4.7, occurred_at: '2026-06-01T08:00:00.000Z',
        occurred_at_confidence: 'witnessed', occurred_at_earliest: null, occurred_at_latest: null },
    ]);
    const rows = await getWeightReadings('pet-1');
    expect(rows.map((r) => r.eventId)).toEqual(['newest', 'oldest']);
  });

  it('is UNLIMITED, scoped by pet, and drops soft-deleted readings', async () => {
    // No LIMIT by design: the screen answers "which readings?", and a list that
    // silently stops at the card's 12 cannot — the reading an owner opened it to
    // correct is exactly as likely to be the oldest one.
    await getWeightReadings('pet-1');
    const [sql, args] = mockGetAllAsync.mock.calls[0];
    expect(sql).toMatch(/JOIN events e ON e\.id = wc\.event_id/);
    expect(sql).toMatch(/e\.deleted_at IS NULL/);
    expect(sql).toMatch(/ORDER BY julianday\(e\.occurred_at\) DESC, julianday\(e\.created_at\) DESC/);
    expect(sql).not.toMatch(/LIMIT/);
    expect(args).toEqual(['pet-1']);
  });
});

describe('getWeightReadingCount (CUL-223 — the count the cards SPEAK)', () => {
  it('counts under the same filters as the list, so the two cannot disagree', async () => {
    mockGetFirstAsync.mockResolvedValueOnce({ n: 20 });
    expect(await getWeightReadingCount('pet-1')).toBe(20);
    const [sql, args] = mockGetFirstAsync.mock.calls[0];
    expect(sql).toMatch(/COUNT\(\*\)/);
    expect(sql).toMatch(/JOIN events e ON e\.id = wc\.event_id/);
    expect(sql).toMatch(/e\.deleted_at IS NULL/);
    expect(args).toEqual(['pet-1']);
  });

  it('reads 0 rather than null when the pet has no readings', async () => {
    mockGetFirstAsync.mockResolvedValueOnce(null);
    expect(await getWeightReadingCount('pet-1')).toBe(0);
  });
});

describe('computeWeightTrend — the window is not the record (CUL-223)', () => {
  const r = (weightKg: number, occurredAt: string) => ({ weightKg, occurredAt });
  // A 12-reading window read from a pet who has 20.
  const window12 = Array.from({ length: 12 }, (_, i) =>
    r(4.0 + i * 0.1, `2026-06-${String(i + 1).padStart(2, '0')}T08:00:00.000Z`));

  it('SPEAKS the total, not the size of the window it was handed', () => {
    // The defect: both cards render readingCount as a fact about the record while
    // deriving it from a window capped at 12, so a 20-weigh-in pet read "12 readings"
    // — and that count now labels a tap-through to all 20.
    expect(computeWeightTrend(window12, 20).readingCount).toBe(20);
  });

  it('INDEXES the window, not the total — the latest reading is the last one READ', () => {
    // The other half, and the one that crashes rather than lying: a total used as an
    // index reads seriesLbs[19] (undefined) and sorted[19] (throws) over a 12-row
    // window. Pinned on the values so a re-conflation cannot pass by returning
    // undefined quietly.
    const t = computeWeightTrend(window12, 20);
    expect(t.seriesLbs).toHaveLength(12);
    expect(t.latestLbs).toBe(kgToLbsNum(4.0 + 11 * 0.1));
    expect(t.latestOccurredAt).toBe('2026-06-12T08:00:00.000Z');
    expect(t.earliestOccurredAt).toBe('2026-06-01T08:00:00.000Z');
    expect(t.deltaLbs).not.toBeNull();
  });

  it('falls back to the window when no total is given (an uncapped caller)', () => {
    expect(computeWeightTrend(window12).readingCount).toBe(12);
  });

  it('never speaks a count BELOW the list it labels, if the two reads raced', () => {
    // A reading logged between the count query and the history query. Math.max keeps
    // the card from printing a number smaller than the list about to open.
    expect(computeWeightTrend(window12, 3).readingCount).toBe(12);
  });

  it('renders the EMPTY shape when nothing was read, whatever the total claims', () => {
    // Keyed on the window: with no values in hand there is nothing to show, and a
    // "20 readings" caption over a blank card is a claim the surface cannot back.
    const t = computeWeightTrend([], 20);
    expect(t.readingCount).toBe(0);
    expect(t.latestLbs).toBeNull();
  });

  it('keeps a lone reading a point, not a trend', () => {
    const t = computeWeightTrend([r(4.5, '2026-06-10T08:00:00.000Z')], 1);
    expect(t.readingCount).toBe(1);
    expect(t.deltaLbs).toBeNull();
    expect(t.direction).toBeNull();
  });
});

describe('computeWeightTrend (descriptive, never a verdict)', () => {
  it('at one instant, and at one second, the later entry is the latest (CUL-3378)', () => {
    const first = { weightKg: 4.4, occurredAt: '2026-06-10T10:30:00.000Z', createdAt: '2026-06-10T10:31:00.000Z' };
    const fix = { weightKg: 3.72, occurredAt: '2026-06-10T10:30:00+00:00', createdAt: '2026-06-10T10:32:00+00:00' };
    expect(computeWeightTrend([first, fix]).latestLbs).toBe(8.2);
    expect(computeWeightTrend([fix, first]).latestLbs).toBe(8.2);
    const milli = { ...fix, occurredAt: '2026-06-10T10:30:00.001+00:00' };
    const synced = { ...first, occurredAt: '2026-06-10T10:30:00+00:00' };
    expect(computeWeightTrend([milli, synced]).latestLbs).toBe(8.2);
  });

  const r = (weightKg: number, occurredAt: string) => ({ weightKg, occurredAt });

  it('returns the empty shape for no readings', () => {
    const t = computeWeightTrend([]);
    expect(t.readingCount).toBe(0);
    expect(t.seriesLbs).toEqual([]);
    expect(t.latestLbs).toBeNull();
    expect(t.deltaLbs).toBeNull();
    expect(t.direction).toBeNull();
  });

  it('a single reading is a point, not a trend — value but no delta/direction', () => {
    const t = computeWeightTrend([r(4.54, '2026-06-10T08:00:00.000Z')]);
    expect(t.readingCount).toBe(1);
    expect(t.latestLbs).toBe(10);
    expect(t.seriesLbs).toEqual([10]);
    expect(t.deltaLbs).toBeNull();
    expect(t.direction).toBeNull();
  });

  it('sorts defensively into oldest-first and builds the lbs series', () => {
    const t = computeWeightTrend([
      r(4.3, '2026-06-20T08:00:00.000Z'),
      r(4.7, '2026-06-01T08:00:00.000Z'),
      r(4.5, '2026-06-10T08:00:00.000Z'),
    ]);
    // 4.7kg→10.4, 4.5→9.9, 4.3→9.5
    expect(t.seriesLbs).toEqual([10.4, 9.9, 9.5]);
    expect(t.latestLbs).toBe(9.5);
    expect(t.latestOccurredAt).toBe('2026-06-20T08:00:00.000Z');
    expect(t.earliestOccurredAt).toBe('2026-06-01T08:00:00.000Z');
  });

  it('a falling weight reads "down" — the delta is latest − earliest of the DRAWN numbers', () => {
    const t = computeWeightTrend([
      r(4.7, '2026-06-01T08:00:00.000Z'), // 10.4 lbs
      r(4.3, '2026-06-20T08:00:00.000Z'), // 9.5 lbs
    ]);
    // Delta is computed from the rounded display values so chart === caption: 9.5 − 10.4.
    expect(t.deltaLbs).toBe(-0.9);
    expect(t.direction).toBe('down');
  });

  it('a rising weight reads "up" — never softened (rising ≠ wellness)', () => {
    const t = computeWeightTrend([
      r(4.3, '2026-06-01T08:00:00.000Z'),
      r(4.7, '2026-06-20T08:00:00.000Z'),
    ]);
    expect(t.deltaLbs).toBe(0.9);
    expect(t.direction).toBe('up');
  });

  it('no measurable change reads "flat" (0 delta), never "stable"/reassuring', () => {
    const t = computeWeightTrend([
      r(4.54, '2026-06-01T08:00:00.000Z'),
      r(4.54, '2026-06-20T08:00:00.000Z'),
    ]);
    expect(t.deltaLbs).toBe(0);
    expect(t.direction).toBe('flat');
  });
});

describe('describeWeightDelta (the shared, never-reassuring delta phrase)', () => {
  const r = (weightKg: number, occurredAt: string) => ({ weightKg, occurredAt });
  const trendFrom = (...readings: { weightKg: number; occurredAt: string }[]): WeightTrend =>
    computeWeightTrend(readings);

  it('returns null with no trend yet (zero or one reading)', () => {
    expect(describeWeightDelta(computeWeightTrend([]))).toBeNull();
    expect(describeWeightDelta(trendFrom(r(4.54, '2026-06-10T08:00:00.000Z')))).toBeNull();
  });

  it('a falling weight reads "Down X lbs since …" — loss is never softened', () => {
    const text = describeWeightDelta(
      trendFrom(r(4.7, '2026-06-01T08:00:00.000Z'), r(4.3, '2026-06-20T08:00:00.000Z')),
    );
    expect(text).toMatch(/^Down 0\.9 lbs since /);
  });

  it('a rising weight reads "Up X lbs since …" — rising is not framed as wellness', () => {
    const text = describeWeightDelta(
      trendFrom(r(4.3, '2026-06-01T08:00:00.000Z'), r(4.7, '2026-06-20T08:00:00.000Z')),
    );
    expect(text).toMatch(/^Up 0\.9 lbs since /);
  });

  it('no change reads "No change since …", never "stable"/"steady"/"holding"', () => {
    const text = describeWeightDelta(
      trendFrom(r(4.54, '2026-06-01T08:00:00.000Z'), r(4.54, '2026-06-20T08:00:00.000Z')),
    );
    expect(text).toMatch(/^No change since /);
  });

  // GUARDRAIL: a weight trend never reassures — no verdict word in any direction.
  it('carries no reassuring/valenced vocabulary in any direction', () => {
    const cases = [
      trendFrom(r(4.7, '2026-06-01T08:00:00.000Z'), r(4.3, '2026-06-20T08:00:00.000Z')), // down
      trendFrom(r(4.3, '2026-06-01T08:00:00.000Z'), r(4.7, '2026-06-20T08:00:00.000Z')), // up
      trendFrom(r(4.54, '2026-06-01T08:00:00.000Z'), r(4.54, '2026-06-20T08:00:00.000Z')), // flat
    ];
    const banned = /improv|stable|steady|holding|healthy|better|worse|good|great|fine|on track/i;
    for (const t of cases) {
      const text = describeWeightDelta(t);
      expect(text).not.toBeNull();
      expect(text!).not.toMatch(banned);
    }
  });
});

describe('formatWeightDate', () => {
  it('omits the year for a reading in the current year', () => {
    const thisYear = new Date().getFullYear();
    const out = formatWeightDate(`${thisYear}-06-01T08:00:00.000Z`);
    // No 4-digit year shown when it's this year (an ambiguous date would read as now).
    expect(out).not.toMatch(/\d{4}/);
  });

  it('shows the year for a reading in a different year (an old reading is not "now")', () => {
    const lastYear = new Date().getFullYear() - 1;
    const out = formatWeightDate(`${lastYear}-06-01T08:00:00.000Z`);
    expect(out).toContain(String(lastYear));
  });
});

// The line under the log's empty field (weight log spec §2.2, CUL-3351).
describe('weightHint', () => {
  // Built from local components (C-29): the hint names a local day.
  const nov14 = new Date(new Date().getFullYear(), 10, 14, 19, 30).toISOString();

  it('names the last weigh-in and its day, whatever the profile says', () => {
    const last = { weightKg: 3.67, occurredAt: nov14 };
    expect(weightHint({ petName: 'Nyx', last, profileKg: 3.67 })).toBe('Last: 8.1 lb on Nov 14');
    expect(weightHint({ petName: 'Nyx', last, profileKg: 21 })).toBe('Last: 8.1 lb on Nov 14');
    expect(weightHint({ petName: 'Nyx', last, profileKg: null })).toBe('Last: 8.1 lb on Nov 14');
  });

  it('stamps the year on a weigh-in from another year', () => {
    const year = new Date().getFullYear() - 1;
    const last = { weightKg: 3.67, occurredAt: new Date(year, 10, 14, 19, 30).toISOString() };
    expect(weightHint({ petName: 'Nyx', last, profileKg: null })).toBe(`Last: 8.1 lb on Nov 14, ${year}`);
  });

  it('says a setup weight is the profile’s, and never calls it a weigh-in', () => {
    expect(weightHint({ petName: 'Nyx', last: null, profileKg: 3.67 })).toBe('From Nyx’s profile: 8.1 lb');
  });

  it('with neither, says this is the first', () => {
    expect(weightHint({ petName: 'Nyx', last: null, profileKg: null })).toBe('Nyx’s first weigh-in');
    expect(weightHint({ petName: 'Nyx', last: null, profileKg: undefined })).toBe('Nyx’s first weigh-in');
  });

  it('a profile value that is not a weight is not offered as one', () => {
    expect(weightHint({ petName: 'Nyx', last: null, profileKg: 0 })).toBe('Nyx’s first weigh-in');
    expect(weightHint({ petName: 'Nyx', last: null, profileKg: -2 })).toBe('Nyx’s first weigh-in');
  });

  it('a read that has not answered says nothing, with a profile weight or without', () => {
    expect(weightHint({ petName: 'Nyx', last: undefined, profileKg: 3.67 })).toBeNull();
    expect(weightHint({ petName: 'Nyx', last: undefined, profileKg: null })).toBeNull();
  });
});

// Weight log spec §2.2's last row and §7 criterion 8 (CUL-3352).
describe('weightFarOffLine', () => {
  const nov14 = new Date(new Date().getFullYear(), 10, 14, 19, 30).toISOString();
  const eight = { weightKg: 3.67, occurredAt: nov14 }; // 8.1 lb
  const eighty = { weightKg: 36.51, occurredAt: nov14 }; // 80.5 lb
  const line = (typed: string, last: typeof eight | null | undefined = eight, settled = false) =>
    weightFarOffLine({ typed, last, settled });

  it('shows at 81 and at 0.8 against 8.1, in the ruled words', () => {
    const words = 'That’s a long way from 8.1 lb on Nov 14. Check the number, or log it if it’s right.';
    expect(line('81')).toBe(words);
    expect(line('0.8')).toBe(words);
    expect(line('0,8')).toBe(words);
  });

  it('never at the 8 on the way to 80.5; only once the typing rests on it', () => {
    for (const step of ['8', '80', '80.', '80.5']) expect(line(step, eighty)).toBeNull();
    expect(line('8', eighty, true)).toContain('80.5 lb');
    expect(line('8.', eighty)).toBeNull();
  });

  it('is quiet between two thirds and one and a half times the last one', () => {
    for (const near of ['5.4', '8.1', '12.1']) expect(line(near, eight, true)).toBeNull();
    expect(line('5.3')).not.toBeNull();
    expect(line('12.2')).not.toBeNull();
  });

  it('never invites a save the button refuses, and needs a weigh-in to compare with', () => {
    for (const refused of ['', '0', '0.0', '801', '8..1', '8,125']) expect(line(refused, eight, true)).toBeNull();
    expect(line('81', null, true)).toBeNull();
    expect(weightFarOffLine({ typed: '81', last: undefined, settled: true })).toBeNull();
  });
});

describe('weighInWhen', () => {
  const now = new Date(2026, 10, 15, 0, 20);
  it('names today, yesterday, then the date, on local days', () => {
    expect(weighInWhen(new Date(2026, 10, 15, 0, 5), now)).toMatch(/^today, 12:05/);
    expect(weighInWhen(new Date(2026, 10, 14, 23, 50), now)).toMatch(/^yesterday, 11:50/);
    expect(weighInWhen(new Date(2025, 10, 13, 9, 0), now)).toMatch(/^Nov 13, 2025, 0?9:00/);
  });
});

// ── CUL-641: the delete-side snapshot reconcile ──────────────────────────────
//
// The defect this closes: `pets.weight_kg` is re-pointed on every weigh-in WRITE
// and was re-pointed on no delete at all, so undoing a fat-fingered "124" left the
// Profile chip, the next weigh-in's pre-fill and EditPetModal offering 124 forever.
// These cases are the rule stated in lib/weight.ts's delete-side header, one branch
// at a time — with the two that decide whether the fix loses data first.
describe('reconcileWeightSnapshotAfterDelete (CUL-641)', () => {
  const PET: Pet = {
    id: 'pet-1', name: 'Pixel', species: 'cat', breed: null,
    date_of_birth: null, date_of_birth_precision: 'exact', sex: 'unknown',
    weight_kg: 56.25, photo_path: null,
  } as Pet;

  /**
   * 1st getFirstAsync = the parent+child lookup (type, pet, the DELETED reading's own
   * value); 2nd = getLatestWeightKg. `deletedKg` defaults to the fixture pet's snapshot
   * so the common case is "the snapshot IS this reading" — the only case in which the
   * helper is allowed to touch anything.
   */
  function localReads(opts: {
    eventType?: string;
    deletedKg?: number | null;
    latestKg: number | null;
    petId?: string;
  }) {
    const eventType = opts.eventType ?? 'weight_check';
    const deletedKg = opts.deletedKg === undefined ? PET.weight_kg : opts.deletedKg;
    mockGetFirstAsync
      .mockResolvedValueOnce({ event_type: eventType, pet_id: opts.petId ?? PET.id, weight_kg: deletedKg })
      .mockResolvedValueOnce(opts.latestKg == null ? null : { weight_kg: opts.latestKg });
  }

  beforeEach(() => {
    // mockRESET, not the file-level mockClear: `mockClear` drops call data but leaves
    // the `mockResolvedValueOnce` QUEUE intact, and the not-a-weigh-in case below
    // deliberately queues a second read it never consumes (the early return is the
    // thing under test). That leftover then answered the NEXT test's pet_id lookup,
    // which is how two of these first went red — a leak the file-level reset cannot
    // reach because it does not know about the queue.
    mockGetFirstAsync.mockReset().mockResolvedValue(null);
    usePetStore.setState({ pets: [PET], activePet: PET, isOnboarded: true });
  });

  // Every server write below carries TWO filters: `.eq('id', …)` and
  // `.in('weight_kg', [<the deleted reading's own value>])`. That second one is the
  // identity gate, and it lives in the write rather than ahead of it — asked of the
  // database, against the authoritative value, atomically. The first version asked the
  // pet STORE and then acted on the server, and the adversarial pass broke it in both
  // directions: a stale store refused a correction the server needed (permanently, when
  // no reading remained), and permitted one the server had to refuse (a shared-credential
  // household where the other device had typed a profile weight).
  const gate = (kg: number) => expect(mockPetsGate).toHaveBeenCalledWith('weight_kg', [kg]);

  it('re-points the snapshot at the latest REMAINING reading', async () => {
    localReads({ latestKg: 5.62 });
    const out = await reconcileWeightSnapshotAfterDelete('ev-1');
    expect(out).toEqual({ petId: 'pet-1', intendedSnapshotKg: 5.62 });
    await flush();
    expect(mockPetsUpdate).toHaveBeenCalledWith({ weight_kg: 5.62 });
    gate(56.25);
    expect(usePetStore.getState().activePet?.weight_kg).toBe(5.62);
  });

  it('restores the displaced value when NO reading remains — the first-ever weigh-in', async () => {
    // The case option A could not reach: with nothing left to reconcile TO, the profile
    // weight this log overwrote is the only correct answer.
    localReads({ latestKg: null });
    const out = await reconcileWeightSnapshotAfterDelete('ev-1', { restoreToKg: 4.2 });
    expect(out).toEqual({ petId: 'pet-1', intendedSnapshotKg: 4.2 });
    await flush();
    expect(mockPetsUpdate).toHaveBeenCalledWith({ weight_kg: 4.2 });
    gate(56.25);
    expect(usePetStore.getState().activePet?.weight_kg).toBe(4.2);
  });

  it('restores a displaced NULL — "no weight on file" is a value, not a missing one', async () => {
    localReads({ latestKg: null });
    const out = await reconcileWeightSnapshotAfterDelete('ev-1', { restoreToKg: null });
    expect(out).toEqual({ petId: 'pet-1', intendedSnapshotKg: null });
    await flush();
    expect(mockPetsUpdate).toHaveBeenCalledWith({ weight_kg: null });
    expect(usePetStore.getState().activePet?.weight_kg).toBeNull();
  });

  it('NULLS a snapshot that is the deleted reading itself, when nothing remains', async () => {
    // The History/detail Remove path on a first-ever weigh-in. The first draft left this
    // alone, reasoning it protected the owner's onboarding weight — but the WRITE side
    // already destroyed that at log time, so what "leave alone" preserved was the deleted
    // reading, which `WeightTrendCard` captions "From {pet}'s profile." and `EditPetModal`
    // writes back on Save. Null is the honest reading of a record holding no weigh-in.
    localReads({ latestKg: null });
    const out = await reconcileWeightSnapshotAfterDelete('ev-1');
    expect(out).toEqual({ petId: 'pet-1', intendedSnapshotKg: null });
    await flush();
    expect(mockPetsUpdate).toHaveBeenCalledWith({ weight_kg: null });
    gate(56.25);
    expect(usePetStore.getState().activePet?.weight_kg).toBeNull();
  });

  it('waits for the save’s own server write, or the undone number would land last (CUL-3352)', async () => {
    let land: () => void = () => undefined;
    const order: string[] = [];
    mockPetsEq.mockImplementationOnce(() => {
      order.push('save sent');
      const answer = new Promise<{ error: null }>((resolve) => {
        land = () => { order.push('save landed'); resolve({ error: null }); };
      });
      return mockFilter(answer);
    });
    void pushWeightSnapshot('pet-1', 56.25, 4.2);
    localReads({ latestKg: 5.62 });
    await reconcileWeightSnapshotAfterDelete('ev-1');
    // The phone's own copy never waits.
    expect(usePetStore.getState().activePet?.weight_kg).toBe(5.62);
    await flush();
    expect(order).toEqual(['save sent']);
    expect(mockPetsGate).not.toHaveBeenCalled();
    land();
    await flush();
    // The save's write may have failed, so the number it replaced is allowed too.
    expect(mockPetsGate).toHaveBeenCalledWith('weight_kg', [4.2, 56.25]);
  });

  // ── The gate: a delete may only undo the snapshot write THIS reading made ───
  it('cannot destroy an owner-entered profile weight — the DB refuses the write', async () => {
    // The vector the un-gated version introduced. The owner types a vet-measured 18.0 kg
    // into Edit profile, then removes an unrelated older weigh-in. The local store
    // refuses the patch, and — the half that actually protects the server — the write
    // carries `weight_kg = 10.0`, the deleted reading's value, so it matches zero rows
    // against a snapshot holding 18.0. Asserting the FILTER rather than "no call" is the
    // point: the protection has to survive a stale local copy.
    usePetStore.setState({ pets: [{ ...PET, weight_kg: 18.0 }], activePet: { ...PET, weight_kg: 18.0 }, isOnboarded: true });
    localReads({ deletedKg: 10.0, latestKg: 20.0 });

    await reconcileWeightSnapshotAfterDelete('ev-old');

    await flush();
    gate(10.0);
    expect(usePetStore.getState().activePet?.weight_kg).toBe(18.0);
  });

  it('returns the INTENDED value even when both gates refuse — never a report of what landed', async () => {
    // CUL-699 residual 3. The same setup as the test above: the local gate refuses (the
    // store holds an owner-typed 18.0) and the server write carries the deleted
    // reading's 10.0, so it matches zero rows too. Nothing is written anywhere, and the
    // return is still `{ petId, intendedSnapshotKg: 20.0 }` — which is the honest shape,
    // because the server gate's verdict is a row count on a write this function
    // deliberately never awaits (an Undo tap must not wait on a round trip). The field
    // name is what carries that: it says INTENT, so a caller cannot read it as state.
    // Returning null on the local gate's refusal alone would be the opposite false
    // claim, since the two gates are independent and one says nothing about the other.
    usePetStore.setState({ pets: [{ ...PET, weight_kg: 18.0 }], activePet: { ...PET, weight_kg: 18.0 }, isOnboarded: true });
    localReads({ deletedKg: 10.0, latestKg: 20.0 });

    await expect(reconcileWeightSnapshotAfterDelete('ev-old')).resolves.toEqual({
      petId: 'pet-1', intendedSnapshotKg: 20.0,
    });

    await flush();
    gate(10.0);
    expect(usePetStore.getState().activePet?.weight_kg).toBe(18.0);
  });

  it('does not patch the local store when a NEWER reading owns the snapshot', async () => {
    localReads({ deletedKg: 4.0, latestKg: 56.25 });
    await reconcileWeightSnapshotAfterDelete('ev-old');
    await flush();
    gate(4.0);
    expect(usePetStore.getState().activePet?.weight_kg).toBe(56.25);
  });

  it('still asks the server even when the LOCAL copy says no — a stale store must not veto', async () => {
    // The other direction the first gate got wrong, and the costlier one. `app/log.tsx`
    // patches the store only when its server write succeeded AND the pet is still
    // active, so the store is knowingly allowed to lag. An offline weigh-in that syncs
    // later, or an Undo after a pet switch, leaves the store holding a value the server
    // does not have — and a store-only gate then refuses a correction the server needs,
    // permanently, because with no reading left nothing ever re-runs. The write goes out
    // regardless; the database decides.
    usePetStore.setState({ pets: [{ ...PET, weight_kg: 5.0 }], activePet: { ...PET, weight_kg: 5.0 }, isOnboarded: true });
    localReads({ deletedKg: 56.2, latestKg: null });

    await reconcileWeightSnapshotAfterDelete('ev-1');

    await flush();
    expect(mockPetsUpdate).toHaveBeenCalledWith({ weight_kg: null });
    gate(56.2);
  });

  it('compares the LOCAL patch at the precision the data has, not by float identity', async () => {
    usePetStore.setState({ pets: [{ ...PET, weight_kg: 0.1 + 0.2 }], activePet: { ...PET, weight_kg: 0.1 + 0.2 }, isOnboarded: true });
    localReads({ deletedKg: 0.3, latestKg: 5.62 });

    await reconcileWeightSnapshotAfterDelete('ev-1');

    expect(usePetStore.getState().activePet?.weight_kg).toBe(5.62);
  });

  it('treats an unhydrated child as an UNEVALUABLE weigh-in, not as a non-weigh-in', async () => {
    // On the PULL path `hydrateEvents` completes before `hydrateWeightChecks`, so on a
    // fresh install a weigh-in can render with no local child. Scoring that as "this
    // wasn't a weigh-in" is a logging gap read as an absence — and without the child
    // there is no value to gate on, so nothing is written either.
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    localReads({ deletedKg: null, latestKg: 5.62 });

    expect(await reconcileWeightSnapshotAfterDelete('ev-1')).toBeNull();

    await flush();
    expect(mockPetsUpdate).not.toHaveBeenCalled();
    expect(mockGetFirstAsync).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('is a no-op for an event that is not a weigh-in', async () => {
    // Every delete path calls this unconditionally, so the overwhelmingly common input
    // is a vomit / meal / dose. One local read and nothing else.
    localReads({ eventType: 'vomit', latestKg: 9.9 });
    expect(await reconcileWeightSnapshotAfterDelete('ev-not-weight')).toBeNull();
    await flush();
    expect(mockGetFirstAsync).toHaveBeenCalledTimes(1);
    expect(mockPetsUpdate).not.toHaveBeenCalled();
  });

  it("patches the RECORD's pet even when another pet is active, and only that one", async () => {
    // The cross-pet MAINLINE, not a race. A record screen is reached by id for any pet —
    // the day-summary spine pushes /event/[id] for every pet's rows (CUL-574) — so
    // removing a non-active pet's weigh-in is ordinary. `updatePet` can only patch the
    // ACTIVE pet, so an is-it-active guard left the record's pet holding the deleted
    // reading; `selectPet` repoints into the already-loaded array without refetching.
    const other = { ...PET, id: 'pet-2', name: 'Juniper', weight_kg: 3.1 } as Pet;
    usePetStore.setState({ pets: [PET, other], activePet: other, isOnboarded: true });
    localReads({ latestKg: 5.62 });

    await reconcileWeightSnapshotAfterDelete('ev-1');
    await flush();

    expect(usePetStore.getState().pets.find((p) => p.id === 'pet-1')?.weight_kg).toBe(5.62);
    // The other animal is untouched — a by-id patch cannot land on the wrong pet.
    expect(usePetStore.getState().pets.find((p) => p.id === 'pet-2')?.weight_kg).toBe(3.1);
    expect(usePetStore.getState().activePet?.weight_kg).toBe(3.1);
  });

  it('survives a later switch to that pet — the defect was only visible after one', async () => {
    const other = { ...PET, id: 'pet-2', name: 'Juniper', weight_kg: 3.1 } as Pet;
    usePetStore.setState({ pets: [PET, other], activePet: other, isOnboarded: true });
    localReads({ latestKg: 5.62 });

    await reconcileWeightSnapshotAfterDelete('ev-1');
    await flush();
    usePetStore.getState().selectPet('pet-1');

    expect(usePetStore.getState().activePet?.weight_kg).toBe(5.62);
  });

  it('still corrects the SERVER for a record whose pet is not in the local list', async () => {
    // An archived pet's record. There is nothing on screen to patch, but the server
    // snapshot is still wrong and still gated, so the correction goes out.
    usePetStore.setState({ pets: [], activePet: null, isOnboarded: true });
    localReads({ latestKg: 5.62 });

    await reconcileWeightSnapshotAfterDelete('ev-1');
    await flush();

    expect(mockPetsUpdate).toHaveBeenCalledWith({ weight_kg: 5.62 });
    gate(56.25);
    expect(usePetStore.getState().activePet).toBeNull();
  });

  it('patches the store even when the server write fails — the device stays right offline', async () => {
    localReads({ latestKg: 5.62 });
    mockPetsGate.mockResolvedValueOnce({ error: { message: 'network' } });
    await expect(reconcileWeightSnapshotAfterDelete('ev-1')).resolves.toEqual({
      petId: 'pet-1', intendedSnapshotKg: 5.62,
    });
    await flush();
    expect(usePetStore.getState().activePet?.weight_kg).toBe(5.62);
  });

  it('swallows a local read failure — a cosmetic snapshot never fails a reversal', async () => {
    // Best-effort by contract. The event is already soft-deleted and that is the
    // durable truth; throwing here would surface as a failed Undo over a denormalized
    // convenience, and tell the owner a removal did not happen when it did.
    mockGetFirstAsync.mockRejectedValueOnce(new Error('db closed'));
    await expect(reconcileWeightSnapshotAfterDelete('ev-1')).resolves.toBeNull();
  });
});

describe('the kept gap warning follows a new entry (CUL-3665)', () => {
  beforeEach(() => {
    clearGapWarnings();
    keepGapAnswer('pet-1', { vomits: [], logs: [] }, beginGapRead());
  });

  it('one that saved', async () => {
    const { eventId, occurredAtIso } = await insertWeightCheck({ petId: 'pet-1', weightKg: 4.5, occurredAt: new Date('2026-08-13T17:33:00.000Z'), occurredAtSource: 'now' });
    const entry = { id: eventId, ms: Date.parse(occurredAtIso) };
    expect(keptGapAnswer('pet-1')?.rows).toEqual({ vomits: [], logs: [entry] });
  });

  it('and not one that did not', async () => {
    mockRunAsync.mockRejectedValueOnce(new Error('database is locked'));
    await expect(insertWeightCheck({ petId: 'pet-1', weightKg: 4.5, occurredAt: new Date('2026-08-13T17:33:00.000Z'), occurredAtSource: 'now' })).rejects.toThrow('database is locked');
    expect(keptGapAnswer('pet-1')?.rows).toEqual({ vomits: [], logs: [] });
  });
});
