// Engines v3 PR-28b (CUL-1436): EN-4's durable re-check marker and its drain, against a
// REAL database (node:sqlite over the app's own schema constants, C-35). Spec §8.3, §8.4.
//
// Pinned here: the marker shares the write's transaction (a write that throws leaves no
// marker, and a marker never outlives its write); flag-off writes nothing new; the drain
// holds a marker until its event and a meal's row have landed, sends ONE `refloor` per
// event, marks what landed, waits on a transient failure for free, spends an attempt on a
// refusal, and hands the re-floored reads to the arrival rule.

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
// The fallback's two switches: a BEGIN refused because another transaction is open, and a
// marker INSERT that fails (CUL-3198).
let mockBusy = false;
let mockMarkerFails = false;
jest.mock('./db', () => ({
  getDb: () => ({
    runAsync: jest.fn(async (sql: string, params: unknown[] = []) => {
      if (mockMarkerFails && /INSERT INTO incident_floor_queue/.test(sql)) throw new Error('disk I/O error');
      return mockDb.prepare(sql).run(...(params as never[]));
    }),
    getAllAsync: jest.fn(async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...(params as never[]))),
    getFirstAsync: jest.fn(async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).get(...(params as never[])) ?? null),
    withTransactionAsync: jest.fn(async (fn: () => Promise<void>) => {
      if (mockBusy) throw new Error('cannot start a transaction within a transaction');
      mockDb.exec('BEGIN');
      try {
        await fn();
        mockDb.exec('COMMIT');
      } catch (e) {
        mockDb.exec('ROLLBACK');
        throw e;
      }
    }),
  }),
  getWatermark: jest.fn(),
  setWatermark: jest.fn(),
  transactionsSettledWithin: (ms: number) => mockSettled(ms),
}));
// Whether every open transaction settles in time (lib/db.ts). Settled by default.
let mockSettled: (ms: number) => Promise<boolean> = async () => true;

let mockFlags: Record<string, boolean> = {};
jest.mock('../hooks/useAppConfig', () => ({
  allowlistFlagNow: (key: string) => mockFlags[key] === true,
}));

// The server, at the one call the drain makes. Every invoke is recorded.
const mockInvokes: { name: string; body: Record<string, unknown> }[] = [];
let mockAnswer: (body: Record<string, unknown>) => { data: unknown; error: unknown } = () => ({
  data: { success: true, refloored: 0, results: [] },
  error: null,
});
jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: jest.fn(async () => ({ data: { session: { user: { id: 'u1' } } } })) },
    // The events / meals pushes the re-check asks for first. Offline, so a row that has
    // not landed stays unlanded and the marker behind it is held.
    from: jest.fn(() => ({
      upsert: () => ({ select: async () => ({ data: null, error: { code: '', message: 'Network request failed' } }) }),
    })),
    functions: {
      invoke: jest.fn(async (name: string, opts: { body: Record<string, unknown> }) => {
        mockInvokes.push({ name, body: opts.body });
        return mockAnswer(opts.body);
      }),
    },
  },
}));
const mockLanded = jest.fn(async (_l: unknown) => undefined);
jest.mock('./incidentFloorArrival', () => ({ onFloorLanded: (l: unknown) => mockLanded(l) }));
jest.mock('./signal', () => ({ triggerSignalRegenDebounced: jest.fn() }));

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import {
  floorOnNow, owesFloorCheck, writeOwingFloorCheck, insertFloorMarker, runOwingCheck,
  owedMarkerRetryCount, retryOwedMarkers, eventRowExists, FALLBACK_SETTLE_WAIT_MS,
} from './incidentFloorQueue';
import { syncPendingIncidentFloors, notifySignedOut } from './sync';
import { MAX_SYNC_ATTEMPTS } from './syncQueue';

const PET = 'pet-a';
const ON = { engines_v3_en4: true, engines_v3_en3: true };

function seedEvent(id: string, type: string, synced = 1): void {
  mockDb
    .prepare(
      `INSERT INTO events (id, pet_id, event_type, occurred_at, source, occurred_at_source, created_at, updated_at, synced)
       VALUES (?, ?, ?, '2026-10-08T12:00:00.000Z', 'manual', 'manual', '2026-10-08T12:00:00.000Z', '2026-10-08T12:00:00.000Z', ?)`,
    )
    .run(id, PET, type, synced);
}
const RUN = { runAsync: async (sql: string, params: (string | number | null)[]) => mockDb.prepare(sql).run(...(params as never[])) };
const markers = () => mockDb.prepare('SELECT * FROM incident_floor_queue ORDER BY created_at, rowid').all();

beforeEach(async () => {
  mockDb = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockDb.exec(sql);
  await applyColumnUpgrades(async (sql: string) => mockDb.exec(sql));
  mockFlags = {};
  mockBusy = false;
  mockMarkerFails = false;
  mockSettled = async () => true;
  mockInvokes.length = 0;
  mockLanded.mockClear();
  mockAnswer = () => ({ data: { success: true, refloored: 0, results: [] }, error: null });
});
afterEach(() => mockDb.close());

describe('the floor keys (spec §8.10)', () => {
  it('needs BOTH keys, as the server does', () => {
    expect(floorOnNow()).toBe(false);
    mockFlags = { engines_v3_en4: true };
    expect(floorOnNow()).toBe(false);
    mockFlags = { engines_v3_en3: true };
    expect(floorOnNow()).toBe(false);
    mockFlags = ON;
    expect(floorOnNow()).toBe(true);
  });

  it('owes a check on the server’s three trigger types only', () => {
    expect(['vomit', 'lethargy', 'meal'].every(owesFloorCheck)).toBe(true);
    expect(['diarrhea', 'stool_normal', 'check_in', 'medication', null].some(owesFloorCheck)).toBe(false);
  });
});

describe('writeOwingFloorCheck — the marker shares the write’s transaction (§8.4)', () => {
  const softDelete = (id: string) => async () => {
    mockDb.prepare('UPDATE events SET deleted_at = ?, synced = 0 WHERE id = ?').run('2026-10-08T13:00:00.000Z', id);
  };

  it('flag off: the write runs, and nothing else is written', async () => {
    seedEvent('v1', 'vomit');
    await writeOwingFloorCheck('v1', softDelete('v1'));
    expect(markers()).toEqual([]);
    expect(mockDb.prepare('SELECT deleted_at FROM events WHERE id = ?').get('v1')).toEqual({ deleted_at: '2026-10-08T13:00:00.000Z' });
  });

  it('flag on, a trigger type: one marker, for that event and its pet', async () => {
    mockFlags = ON;
    seedEvent('l1', 'lethargy');
    await writeOwingFloorCheck('l1', softDelete('l1'));
    expect(markers()).toEqual([expect.objectContaining({ event_id: 'l1', pet_id: PET, synced: 0, sync_error: null })]);
  });

  it('flag on, another type: no marker', async () => {
    mockFlags = ON;
    seedEvent('d1', 'diarrhea');
    await writeOwingFloorCheck('d1', softDelete('d1'));
    expect(markers()).toEqual([]);
  });

  it('a write that throws leaves no marker behind (rolled back together)', async () => {
    mockFlags = ON;
    seedEvent('v1', 'vomit');
    await expect(
      writeOwingFloorCheck('v1', async () => {
        throw new Error('disk full');
      }),
    ).rejects.toThrow('disk full');
    expect(markers()).toEqual([]);
  });
});

describe('the drain (drainIncidentFloorQueue)', () => {
  beforeEach(() => {
    mockFlags = ON;
  });

  it('sends one refloor per event, however many markers wait on it, and marks them all', async () => {
    seedEvent('v1', 'vomit');
    seedEvent('l1', 'lethargy');
    for (const e of ['v1', 'v1', 'l1']) await insertFloorMarker(RUN, e, PET);
    await syncPendingIncidentFloors();
    expect(mockInvokes).toEqual([
      { name: 'analyze-vomit', body: { event_id: 'v1', mode: 'refloor' } },
      { name: 'analyze-vomit', body: { event_id: 'l1', mode: 'refloor' } },
    ]);
    expect(markers().every((m) => m.synced === 1)).toBe(true);
  });

  it('holds a marker until its event has landed', async () => {
    seedEvent('v1', 'vomit', 0);
    await insertFloorMarker(RUN, 'v1', PET);
    await syncPendingIncidentFloors();
    expect(mockInvokes).toEqual([]);
    expect(markers()[0]).toEqual(expect.objectContaining({ synced: 0, sync_attempts: 0 }));
  });

  it('holds a meal’s marker until the meal row (its rating) has landed', async () => {
    seedEvent('m1', 'meal');
    mockDb
      .prepare(`INSERT INTO meals (id, event_id, pet_id, quantity, intake_rating, created_at, updated_at, synced)
                VALUES ('meal-1', 'm1', ?, 'unknown', 'refused', '2026-10-08T12:00:00.000Z', '2026-10-08T12:00:00.000Z', 0)`)
      .run(PET);
    await insertFloorMarker(RUN, 'm1', PET);
    await syncPendingIncidentFloors();
    expect(mockInvokes).toEqual([]);
    mockDb.prepare(`UPDATE meals SET synced = 1 WHERE id = 'meal-1'`).run();
    await syncPendingIncidentFloors();
    expect(mockInvokes).toEqual([{ name: 'analyze-vomit', body: { event_id: 'm1', mode: 'refloor' } }]);
  });

  it('holds a vomit’s marker until an intake answer under it has landed (PR-30q)', async () => {
    // The refloor reads the answer into the cat intake arm: sent first, it would read the
    // record without the answer that owed it.
    seedEvent('v1', 'vomit');
    mockDb
      .prepare(`INSERT INTO intake_checks (id, pet_id, event_id, since, form, answer, answered_at, synced)
                VALUES ('ic-1', ?, 'v1', '2026-10-07T12:00:00.000Z', 'meal_fed', 'no', '2026-10-08T13:00:00.000Z', 0)`)
      .run(PET);
    await insertFloorMarker(RUN, 'v1', PET);
    await syncPendingIncidentFloors();
    expect(mockInvokes).toEqual([]);
    mockDb.prepare(`UPDATE intake_checks SET synced = 1 WHERE id = 'ic-1'`).run();
    await syncPendingIncidentFloors();
    expect(mockInvokes).toEqual([{ name: 'analyze-vomit', body: { event_id: 'v1', mode: 'refloor' } }]);
  });

  it('a skipped answer (flags off on the server) has landed: re-sending cannot change it', async () => {
    seedEvent('v1', 'vomit');
    await insertFloorMarker(RUN, 'v1', PET);
    mockAnswer = () => ({ data: { success: true, skipped: 'floor_off' }, error: null });
    await syncPendingIncidentFloors();
    expect(markers()[0]).toEqual(expect.objectContaining({ synced: 1 }));
    expect(mockLanded).not.toHaveBeenCalled();
  });

  it('offline (no status): stays queued and costs nothing', async () => {
    seedEvent('v1', 'vomit');
    await insertFloorMarker(RUN, 'v1', PET);
    mockAnswer = () => ({ data: null, error: new Error('Failed to send a request to the Edge Function') });
    await syncPendingIncidentFloors();
    expect(markers()[0]).toEqual(expect.objectContaining({ synced: 0, sync_attempts: 0, sync_error: null }));
  });

  it('a refusal spends an attempt, and parks after the budget rather than re-sending forever', async () => {
    seedEvent('v1', 'vomit');
    await insertFloorMarker(RUN, 'v1', PET);
    mockAnswer = () => ({ data: null, error: Object.assign(new Error('Edge Function returned a non-2xx status code'), { context: { status: 404 } }) });
    await syncPendingIncidentFloors();
    expect(markers()[0]).toEqual(expect.objectContaining({ synced: 0, sync_attempts: 1, sync_error: null }));
    for (let i = 1; i < MAX_SYNC_ATTEMPTS; i++) await syncPendingIncidentFloors();
    expect(markers()[0]).toEqual(expect.objectContaining({ synced: 0, sync_attempts: MAX_SYNC_ATTEMPTS }));
    expect(String(markers()[0].sync_error)).toMatch(/^refloor-404/);
  });

  it('hands the re-floored reads to the arrival rule, with the trigger that raised them', async () => {
    seedEvent('l1', 'lethargy');
    await insertFloorMarker(RUN, 'l1', PET);
    mockAnswer = () => ({
      data: { success: true, refloored: 2, results: [{ event_id: 'v1', status: 200 }, { event_id: 'v2', status: 200 }] },
      error: null,
    });
    await syncPendingIncidentFloors();
    expect(mockLanded).toHaveBeenCalledWith(expect.objectContaining({ triggerEventId: 'l1', petId: PET, eventIds: ['v1', 'v2'] }));
  });

  it('carries the newest device claim waiting on the event (§8.5)', async () => {
    seedEvent('v1', 'vomit');
    await insertFloorMarker(RUN, 'v1', PET);
    mockDb.prepare(`UPDATE incident_floor_queue SET device_claim = ? WHERE event_id = 'v1'`).run(JSON.stringify({ rule: 'vomit3', reads: [] }));
    await syncPendingIncidentFloors();
    expect(mockInvokes[0].body).toEqual({ event_id: 'v1', mode: 'refloor', device_claim: { rule: 'vomit3', reads: [] } });
  });

  it('a sign-out while one trigger’s answer is being said sends nothing for the next', async () => {
    seedEvent('l1', 'lethargy');
    seedEvent('l2', 'lethargy');
    await insertFloorMarker(RUN, 'l1', PET);
    await insertFloorMarker(RUN, 'l2', PET);
    mockAnswer = () => ({ data: { success: true, results: [{ event_id: 'v1', status: 200 }] }, error: null });
    mockLanded.mockImplementationOnce(async () => {
      notifySignedOut();
      return undefined;
    });
    await syncPendingIncidentFloors();
    expect(mockInvokes.map((i) => i.body.event_id)).toEqual(['l1']);
  });

  it('a sign-out mid-request marks and says nothing', async () => {
    seedEvent('v1', 'vomit');
    await insertFloorMarker(RUN, 'v1', PET);
    mockAnswer = () => {
      notifySignedOut();
      return { data: { success: true, results: [{ event_id: 'v1', status: 200 }] }, error: null };
    };
    await syncPendingIncidentFloors();
    expect(markers()[0]).toEqual(expect.objectContaining({ synced: 0 }));
    expect(mockLanded).not.toHaveBeenCalled();
  });
});

describe('runOwingCheck — an owed re-check never fails the write it rides on', () => {
  it('another transaction already open: BEGIN is refused, the write and its marker go plainly', async () => {
    const order: string[] = [];
    const db = {
      withTransactionAsync: async () => {
        throw new Error('Call to function NativeDatabase.execAsync has been rejected. cannot start a transaction within a transaction');
      },
    };
    const out = await runOwingCheck(db, async () => { order.push('write'); return 7; }, async () => { order.push('marker'); }, async () => true);
    expect(out).toBe(7);
    expect(order).toEqual(['write', 'marker']);
  });

  it('a failure INSIDE the transaction is the write’s own, and is never retried outside it', async () => {
    let writes = 0;
    const db = {
      withTransactionAsync: async (fn: () => Promise<void>) => {
        await fn();
      },
    };
    await expect(
      runOwingCheck(db, async () => {
        writes += 1;
        throw new Error('cannot start a transaction within a transaction');
      }, async () => undefined, async () => true),
    ).rejects.toThrow();
    expect(writes).toBe(1);
  });

  it('any other refusal to begin is thrown, not swallowed', async () => {
    const db = { withTransactionAsync: async () => { throw new Error('database is locked'); } };
    await expect(runOwingCheck(db, async () => 1, async () => undefined, async () => true)).rejects.toThrow('database is locked');
  });
});

// CUL-3198 (PM ruling, option A): in the fallback a marker that throws after the row
// landed must not fail the save (the owner's retry would write the episode twice). It is
// owed again and written by the next floor drain, whichever path reaches it.
describe('runOwingCheck — a marker that fails after the row landed is retried, never lost (CUL-3198)', () => {
  const BUSY = {
    withTransactionAsync: async () => {
      throw new Error('Call to function NativeDatabase.execAsync has been rejected. cannot start a transaction within a transaction');
    },
  };
  const LOOKUP = {
    getFirstAsync: async <R,>(sql: string, params: string[]) => (mockDb.prepare(sql).get(...(params as never[])) ?? null) as R | null,
  };
  const landed = (id: string) => () => eventRowExists(LOOKUP, id);
  const writeVomit = (id: string) => async () => {
    seedEvent(id, 'vomit');
    return id;
  };
  const events = () => mockDb.prepare('SELECT id FROM events').all();
  /** A marker writer whose first `failures` calls throw, then writes through. */
  const flakyMarker = (id: string, failures: number, onCall?: (n: number) => void) => {
    let calls = 0;
    return async () => {
      calls += 1;
      onCall?.(calls);
      if (calls <= failures) throw new Error('disk I/O error');
      await insertFloorMarker(RUN, id, PET);
    };
  };
  const owe = (id: string, failures = 1, onCall?: (n: number) => void) =>
    runOwingCheck(BUSY, writeVomit(id), flakyMarker(id, failures, onCall), landed(id));

  beforeEach(() => {
    mockFlags = ON;
    // The retry list is module state: a sign-out drops anything an earlier test left owed.
    notifySignedOut();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('a marker throw resolves the write, writes the row once, and leaves one retry owed', async () => {
    await retryOwedMarkers();
    expect(owedMarkerRetryCount()).toBe(0);
    await expect(owe('v1')).resolves.toBe('v1');
    expect(events()).toEqual([{ id: 'v1' }]);
    expect(markers()).toEqual([]);
    expect(owedMarkerRetryCount()).toBe(1);
  });

  it('the next drain writes the marker, and the re-check is sent exactly once', async () => {
    await owe('v1');
    await syncPendingIncidentFloors();
    expect(markers()).toEqual([expect.objectContaining({ event_id: 'v1', pet_id: PET, synced: 1 })]);
    expect(mockInvokes).toEqual([{ name: 'analyze-vomit', body: { event_id: 'v1', mode: 'refloor' } }]);
    expect(owedMarkerRetryCount()).toBe(0);
    await syncPendingIncidentFloors();
    expect(markers()).toHaveLength(1);
    expect(mockInvokes).toHaveLength(1);
  });

  it('every path into the floor queue reaches the retry (a foreground sync, not only a log’s kick)', () => {
    // syncNow's full cycle needs every table, so this pins the wiring at the source: each
    // serialized entry to the queue runs `drainIncidentFloorQueue`, and that drain writes the
    // owed markers before it reads the queue (the test above drives it for real).
    const src: string = require('fs').readFileSync(require('path').join(__dirname, 'sync.ts'), 'utf8');
    const entries = src.match(/serializeQueuePush\('incident_floor_queue',\s*(\w+)\)/g) ?? [];
    expect(entries.length).toBeGreaterThanOrEqual(2);
    for (const e of entries) expect(e).toMatch(/drainIncidentFloorQueue\)$/);
    const body = src.slice(src.indexOf('async function drainIncidentFloorQueue('));
    const retry = body.indexOf('await retryOwedMarkers()');
    expect(retry).toBeGreaterThan(-1);
    expect(retry).toBeLessThan(body.indexOf('incidentFloorPushQueueSql()'));
  });

  it('two drains in the same instant write the owed marker once', async () => {
    await owe('v1');
    await Promise.all([syncPendingIncidentFloors(), syncPendingIncidentFloors()]);
    expect(markers()).toHaveLength(1);
    expect(mockInvokes).toEqual([{ name: 'analyze-vomit', body: { event_id: 'v1', mode: 'refloor' } }]);
  });

  it('a retry that fails again stays owed for the drain after, never dropped', async () => {
    await owe('v1', 2);
    await syncPendingIncidentFloors();
    expect(markers()).toEqual([]);
    expect(owedMarkerRetryCount()).toBe(1);
    await syncPendingIncidentFloors();
    expect(markers()).toHaveLength(1);
    expect(mockInvokes).toHaveLength(1);
    expect(owedMarkerRetryCount()).toBe(0);
  });

  it('a write throw still rejects, and owes no marker', async () => {
    let markerCalls = 0;
    await expect(
      runOwingCheck(BUSY, async () => { throw new Error('disk full'); }, async () => { markerCalls += 1; }, landed('v1')),
    ).rejects.toThrow('disk full');
    expect(markerCalls).toBe(0);
    expect(owedMarkerRetryCount()).toBe(0);
  });

  it('a row that is not there after all (rolled back with a borrowed transaction) still rejects', async () => {
    const vanishing = async () => {
      seedEvent('v1', 'vomit');
      mockDb.prepare('DELETE FROM events WHERE id = ?').run('v1');
      return 'v1';
    };
    await expect(runOwingCheck(BUSY, vanishing, flakyMarker('v1', 1), landed('v1'))).rejects.toThrow('disk I/O error');
    expect(owedMarkerRetryCount()).toBe(0);
  });

  it('a landed check that cannot answer is never read as landed', async () => {
    await expect(
      runOwingCheck(BUSY, writeVomit('v1'), flakyMarker('v1', 1), async () => { throw new Error('database is locked'); }),
    ).rejects.toThrow('disk I/O error');
    expect(owedMarkerRetryCount()).toBe(0);
  });

  it('a marker throw INSIDE an open transaction still rejects (rolled back with its write)', async () => {
    const db = {
      withTransactionAsync: async (fn: () => Promise<void>) => {
        mockDb.exec('BEGIN');
        try {
          await fn();
          mockDb.exec('COMMIT');
        } catch (e) {
          mockDb.exec('ROLLBACK');
          throw e;
        }
      },
    };
    await expect(runOwingCheck(db, writeVomit('v1'), flakyMarker('v1', 1), landed('v1'))).rejects.toThrow('disk I/O error');
    expect(events()).toEqual([]);
    expect(owedMarkerRetryCount()).toBe(0);
  });

  it('waits for open transactions to settle before calling the row landed, and rejects past the ceiling', async () => {
    const waits: number[] = [];
    mockSettled = async (ms) => { waits.push(ms); return false; };
    await expect(owe('v1')).rejects.toThrow('disk I/O error');
    expect(waits).toEqual([FALLBACK_SETTLE_WAIT_MS]);
    expect(owedMarkerRetryCount()).toBe(0);
  });

  it('a borrowed transaction that rolls back while we wait takes the row with it: rejects', async () => {
    // The row was visible when the marker failed; the transaction it rode then rolls back.
    mockSettled = async () => {
      mockDb.prepare('DELETE FROM events WHERE id = ?').run('v1');
      return true;
    };
    await expect(owe('v1')).rejects.toThrow('disk I/O error');
    expect(owedMarkerRetryCount()).toBe(0);
  });

  it('an edit, rating or Undo (writeOwingFloorCheck) still rejects: an existing row proves nothing', async () => {
    seedEvent('v1', 'vomit');
    mockBusy = true;
    mockMarkerFails = true;
    await expect(
      writeOwingFloorCheck('v1', async () => {
        mockDb.prepare('UPDATE events SET severity = 3 WHERE id = ?').run('v1');
      }),
    ).rejects.toThrow('disk I/O error');
    expect(owedMarkerRetryCount()).toBe(0);
  });

  it('a sign-out between the write and the failed marker owes the next account nothing', async () => {
    await owe('v1', 1, (n) => { if (n === 1) notifySignedOut(); });
    await retryOwedMarkers();
    expect(markers()).toEqual([]);
    expect(owedMarkerRetryCount()).toBe(0);
  });

  it('a sign-out mid-retry writes none of the previous account’s remaining markers', async () => {
    await owe('v1', 1, (n) => { if (n === 2) notifySignedOut(); });
    await owe('v2', 1);
    await retryOwedMarkers();
    // v1's retry ran when the sign-out landed inside it; v2's must not run after.
    expect(markers().map((m) => m.event_id)).toEqual(['v1']);
    expect(owedMarkerRetryCount()).toBe(0);
  });

  it('an event gone by the retry owes nothing (no marker for a missing record)', async () => {
    await owe('v1');
    mockDb.prepare('DELETE FROM events WHERE id = ?').run('v1');
    await retryOwedMarkers();
    expect(markers()).toEqual([]);
    expect(owedMarkerRetryCount()).toBe(0);
  });
});
