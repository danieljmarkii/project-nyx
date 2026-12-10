// CUL-3101 — an empty re-pull counts as done, so a take off never waits forever.
//
// The counterexample (adversarial pass 2 on CUL-3089): an upgraded phone whose account holds
// no course (or no trial) on the server. `initDb` deletes the table's watermark on the launch
// that adds `visit_origin`; the hydrate returned before `setWatermark` on an empty batch, so
// `visitOriginPullPending` read pending for good and every *Take off this visit* refused.
//
// Driven end to end: `hydrateFromCloud` over a fake Supabase that answers each table, into a
// REAL database built from the app's schema constants, then the real take off against it.
// Every other hydrate step runs too; one that reaches a table this schema lacks fails soft
// (runHydrationStep), which is what it does on a phone as well.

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
const mockFailing = new Set<string>();
const mockServerRows = new Map<string, Record<string, unknown>[]>();
const mockOnPull: { fn: ((table: string) => void) | null } = { fn: null };
let mockSignedIn = true;
let mockToken = 'token-1';

function mockQueryFor(table: string): unknown {
  mockOnPull.fn?.(table);
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'order', 'range', 'gte', 'eq', 'is', 'in', 'not', 'lte', 'limit', 'or', 'neq']) q[m] = () => q;
  q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
    Promise.resolve(
      mockFailing.has(table)
        ? { data: null, error: { message: 'Network request failed' } }
        : { data: mockServerRows.get(table) ?? [], error: null },
    ).then(res, rej);
  return q;
}

jest.mock('./storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn() }));
jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: mockSignedIn ? { user: { id: 'u1' }, access_token: mockToken } : null } }) },
    from: (table: string) => mockQueryFor(table),
    storage: { from: () => ({ download: async () => ({ data: null, error: { message: 'n/a' } }) }) },
  },
}));
jest.mock('./db', () => {
  const run = async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).run(...(params as never[]));
  const all = async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...(params as never[]));
  const first = async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...(params as never[]))[0] ?? null;
  return {
    getDb: () => ({
      runAsync: run,
      getAllAsync: all,
      getFirstAsync: first,
      execAsync: async (sql: string) => mockDb.exec(sql),
      withTransactionAsync: async (cb: () => Promise<void>) => cb(),
    }),
    getWatermark: async (table: string) =>
      ((await first('SELECT watermark FROM sync_watermarks WHERE table_name = ?', [table])) as { watermark?: string } | null)
        ?.watermark ?? null,
    setWatermark: async (table: string, value: string) => {
      await run(
        `INSERT INTO sync_watermarks (table_name, watermark) VALUES (?, ?)
         ON CONFLICT(table_name) DO UPDATE SET watermark = excluded.watermark`,
        [table, value],
      );
    },
  };
});

import { BASE_SCHEMA_SQL } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { advanceWatermark, watermarkQueryFloor } from './hydration';
import { EMPTY_PULL_WATERMARK, hydrateFromCloud, notifySignedOut } from './sync';
import { takeOffVisitKeepingOrigin, undoTakeOff } from './vetVisits';

const PET = 'pet-nyx';
const SEP = 'v-sep-16';
const SEEDED_AT = '2026-11-01T00:00:00.000Z';

const watermark = (table: string) =>
  (mockDb.prepare('SELECT watermark FROM sync_watermarks WHERE table_name = ?').all(table)[0]?.watermark as string | undefined) ??
  null;
const row = (table: string, id: string) => mockDb.prepare(`SELECT * FROM ${table} WHERE id = ?`).all(id)[0];

/** A course on this phone only (never pushed), linked by hand to the Sep visit. */
function seedLocalCourse(origin: string | null = null): void {
  mockDb
    .prepare(
      `INSERT INTO medications (id, pet_id, drug_name, dose_amount, doses_per_day, started_at, status,
                                vet_visit_id, visit_origin, created_at, updated_at, synced)
       VALUES ('m-pred', ?, 'Prednisolone', '5 mg', 1, '2026-09-16', 'active', ?, ?, ?, ?, 0)`,
    )
    .run(PET, SEP, origin, SEEDED_AT, SEEDED_AT);
}

function seedLocalTrial(): void {
  mockDb
    .prepare(
      `INSERT INTO diet_trials (id, pet_id, started_at, target_duration_days, status, food_label,
                                vet_visit_id, created_at, updated_at, synced, sync_error)
       VALUES ('t-local', ?, '2026-09-16', 56, 'active', 'Royal Canin Selected Protein PR, Dry', ?, ?, ?, 0, 'quarantined')`,
    )
    .run(PET, SEP, SEEDED_AT, SEEDED_AT);
}

let warn: jest.SpyInstance;
beforeEach(() => {
  mockDb = new DatabaseSync(':memory:');
  mockDb.exec(BASE_SCHEMA_SQL);
  mockDb.exec(MEDICATION_SCHEMA_SQL);
  mockDb.exec(DIET_TRIAL_SCHEMA_SQL);
  mockDb
    .prepare(
      `INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, channel, created_at, updated_at, synced)
       VALUES (?, ?, '2026-09-16', 'Riverside Animal Hospital', 'in_clinic', ?, ?, 1)`,
    )
    .run(SEP, PET, SEEDED_AT, SEEDED_AT);
  mockFailing.clear();
  mockServerRows.clear();
  mockOnPull.fn = null;
  mockSignedIn = true;
  mockToken = 'token-1';
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  warn.mockRestore();
  mockDb.close();
});

describe('an empty full pull is a finished pull (CUL-3101)', () => {
  it('the counterexample: no course on the server, the take off waited for good, now it goes through', async () => {
    seedLocalCourse();
    // Pre-pull, the take off is refused (ruling A2 unchanged).
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'syncing' });
    await hydrateFromCloud();
    expect(watermark('medications')).toBe(EMPTY_PULL_WATERMARK);
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'took', origin: null });
  });

  it('the same for a trial: a quarantined local trial is no longer refused once the empty pull lands', async () => {
    seedLocalTrial();
    expect(await takeOffVisitKeepingOrigin('trial', 't-local', SEP)).toEqual({ status: 'syncing' });
    await hydrateFromCloud();
    expect(watermark('diet_trials')).toBe(EMPTY_PULL_WATERMARK);
    expect(await takeOffVisitKeepingOrigin('trial', 't-local', SEP)).toEqual({ status: 'took', origin: null });
  });

  it.each(['medications', 'diet_trials'])('a %s read that failed (offline) is not a finished pull: still refused', async (table) => {
    if (table === 'medications') seedLocalCourse();
    else seedLocalTrial();
    mockFailing.add(table);
    await hydrateFromCloud();
    expect(watermark(table)).toBeNull();
    const kind = table === 'medications' ? 'course' : 'trial';
    const id = table === 'medications' ? 'm-pred' : 't-local';
    expect(await takeOffVisitKeepingOrigin(kind, id, SEP)).toEqual({ status: 'syncing' });
  });

  it('a sign-out during the pull leaves no watermark for the next account', async () => {
    mockOnPull.fn = (table) => {
      if (table === 'medications') notifySignedOut();
    };
    await hydrateFromCloud();
    expect(watermark('medications')).toBeNull();
    expect(watermark('diet_trials')).toBeNull();
  });

  it('an empty answer after the session dropped (the anon key, an involuntary sign-out) writes no floor', async () => {
    seedLocalCourse();
    // The session goes before the epoch moves: RLS answers the anon key with [] and no error.
    mockOnPull.fn = (table) => {
      if (table === 'medications') mockSignedIn = false;
    };
    await hydrateFromCloud();
    expect(watermark('medications')).toBeNull();
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'syncing' });
  });

  it('a refresh during the fetch (it may have gone out anon) writes no floor this cycle, and the next one does', async () => {
    seedLocalCourse();
    // A retryable refresh failure sends the request anon; the next getSession refreshes fine.
    mockOnPull.fn = (table) => {
      if (table === 'medications') mockToken = 'token-2';
    };
    await hydrateFromCloud();
    expect(watermark('medications')).toBeNull();
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'syncing' });
    // A cycle with a steady token finishes the pull.
    mockOnPull.fn = null;
    await hydrateFromCloud();
    expect(watermark('medications')).toBe(EMPTY_PULL_WATERMARK);
  });

  it('an incremental pull that answers empty keeps the watermark it had (never rewound to the floor)', async () => {
    mockDb.prepare(`INSERT INTO sync_watermarks (table_name, watermark) VALUES ('medications', ?)`).run(SEEDED_AT);
    await hydrateFromCloud();
    expect(watermark('medications')).toBe(SEEDED_AT);
  });

  it('the floor is still a full pull next time, and the first row lifts it', () => {
    expect(new Date(watermarkQueryFloor(EMPTY_PULL_WATERMARK) as string).getTime()).toBeLessThanOrEqual(0);
    expect(advanceWatermark([SEEDED_AT], EMPTY_PULL_WATERMARK)).toBe(SEEDED_AT);
  });

  it('CUL-3089 holds: a course saved from a visit, pulled, keeps its marker through a take off and Undo', async () => {
    // A server holding the course with its marker; the phone holds the link without it.
    mockDb
      .prepare(
        `INSERT INTO medications (id, pet_id, drug_name, dose_amount, doses_per_day, started_at, status,
                                  vet_visit_id, visit_origin, created_at, updated_at, synced)
         VALUES ('m-pred', ?, 'Prednisolone', '5 mg', 1, '2026-09-16', 'active', ?, NULL, ?, ?, 1)`,
      )
      .run(PET, SEP, SEEDED_AT, SEEDED_AT);
    mockServerRows.set('medications', [
      {
        id: 'm-pred', pet_id: PET, medication_item_id: null, drug_name: 'Prednisolone', dose_amount: '5 mg',
        route: null, doses_per_day: 1, schedule_notes: null, indication: null, prescribed_by: null,
        started_at: '2026-09-16', target_duration_days: null, target_duration_doses: null, status: 'active',
        ended_at: null, notes: null, vet_visit_id: SEP, visit_origin: 'summary_made',
        created_at: SEEDED_AT, updated_at: SEEDED_AT,
      },
    ]);
    await hydrateFromCloud();
    expect(watermark('medications')).toBe(SEEDED_AT);
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'took', origin: 'summary_made' });
    expect(await undoTakeOff('course', 'm-pred', SEP, 'summary_made')).toBe(true);
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: SEP, visit_origin: 'summary_made' });
  });
});
