// CUL-2944: a visit's push sends the recheck (`next_visit_at`) only when THIS phone changed it,
// as `channel` and `deleted_at` already were (CUL-2843). Driven for real over node:sqlite built
// from the app's schema constants, with the production triggers, write path, push and hydrate.
//
// The two-phone case is the issue's instance 1: phone A clears the recheck and pushes; phone B,
// still holding the old date, saves a notes edit. Before this fix B's push carried its stale
// date and the cleared recheck came back on both phones. The server mock below keeps any column
// a payload leaves out, which is what a PostgREST upsert does to an existing row.
//
// Day keys are plain local calendar days ('YYYY-MM-DD'), the shape the app writes (C-29).

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

type Row = Record<string, unknown>;

const mockLocal = { db: null as InstanceType<typeof DatabaseSync> | null };
const mockServer = {
  /** Every row the server holds, by table and id. */
  rows: new Map<string, Map<string, Row>>(),
  /** Every upsert payload the server received, in order. */
  upserts: [] as { table: string; rows: Row[] }[],
  /** Tables whose READ answers an error (CUL-2842's prior read failing). */
  readFails: new Set<string>(),
  /** Tables whose upsert answers a network error, so nothing lands. */
  upsertFails: new Set<string>(),
  /** Tables whose upsert COMMITS and then loses its response (a timeout after the write). */
  upsertLosesResponse: new Set<string>(),
  /** Runs as an upsert arrives, before it lands: an owner edit made while the push is in flight. */
  beforeLand: null as null | ((table: string) => void),
  /** Runs as a read is answered: the launch's install finishing while a drain waits on the network. */
  onRead: null as null | (() => Promise<void>),
};

function mockServerTable(table: string): Map<string, Row> {
  if (!mockServer.rows.has(table)) mockServer.rows.set(table, new Map());
  return mockServer.rows.get(table)!;
}

/** A PostgREST builder: `upsert().select()` lands rows; a read chain answers the table. */
function mockServerFrom(table: string) {
  const read: Record<string, unknown> = {};
  for (const m of ['select', 'order', 'range', 'gte', 'eq', 'is', 'in', 'not', 'lte', 'lt', 'limit', 'neq']) {
    read[m] = () => read;
  }
  read.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
    (mockServer.onRead ? mockServer.onRead() : Promise.resolve())
      .then(() =>
        mockServer.readFails.has(table)
          ? { data: null, error: { message: 'network' } }
          : { data: [...mockServerTable(table).values()], error: null },
      )
      .then(res, rej);
  read.maybeSingle = async () => ({ data: null, error: null });
  read.upsert = (payload: Row | Row[]) => {
    const rows = Array.isArray(payload) ? payload : [payload];
    const land = () => {
      mockServer.beforeLand?.(table);
      if (mockServer.upsertFails.has(table)) return { data: null, error: { message: 'network' } };
      mockServer.upserts.push({ table, rows });
      for (const r of rows) {
        const prior = mockServerTable(table).get(String(r.id));
        // A column absent from the payload keeps its value, or the server default for a new
        // row: exactly what migration 122's DEFAULT 'in_clinic' does to a push that omits it,
        // and what a nullable `deleted_at` does now that no push sends it as NULL (CUL-2931).
        mockServerTable(table).set(String(r.id), {
          ...(table === 'vet_visits' ? { channel: 'in_clinic', contacted_at: null, deleted_at: null } : {}),
          ...prior,
          ...r,
        });
      }
      if (mockServer.upsertLosesResponse.has(table)) return { data: null, error: { message: 'timeout' } };
      return { data: rows.map((r) => ({ id: String(r.id) })), error: null };
    };
    return { select: async () => land(), then: (res: (v: unknown) => unknown) => Promise.resolve(land()).then(res) };
  };
  return read;
}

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
    getFirstAsync: async (sql: string, params: unknown[] = []) => db().prepare(sql).get(...(params as never[])) ?? null,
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
    storage: { from: () => ({ download: async () => ({ data: null, error: { message: 'n/a' } }) }) },
  },
}));
jest.mock('./storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn() }));
// CUL-2842: the Signal rebuild is the observable. Everything else in the module stays real.
const mockRegen = jest.fn();
jest.mock('./signal', () => ({
  ...jest.requireActual('./signal'),
  triggerSignalRegenDebounced: (petId: string) => mockRegen(petId),
}));
jest.mock('./dailyRecapOffer', () => ({
  surfaceOfferForValueMoment: jest.fn().mockResolvedValue(undefined),
}));

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { NOTIFICATION_SCHEMA_SQL } from './notificationPreferences';
import { getDb, installVisitDirtyFlags, installVisitRecheckFlag, VET_VISIT_RECHECK_TRIGGERS } from './db';
import { hydrateFromCloud, syncPendingVetVisits } from './sync';
import { clearVisitRecheck, restoreVisitRecheck, updateVisitDetails } from './vetVisits';

const PET = 'pet-1';
const OLD_DATE = '2026-12-01';

const localRow = (id: string) => mockLocal.db!.prepare('SELECT * FROM vet_visits WHERE id = ?').get(id) as Row;
const recheckFlag = (id: string) => Number(localRow(id).recheck_dirty);
const visitUpserts = () => mockServer.upserts.filter((u) => u.table === 'vet_visits');
const lastPushed = (id: string): Row | undefined =>
  visitUpserts().flatMap((u) => u.rows).filter((r) => r.id === id).at(-1);

const BASE: Row = {
  id: 'v', pet_id: PET, visited_at: '2026-09-18', clinic_name: 'Riverside', vet_name: 'Dr. Chen',
  reason: 'GI', notes: null, next_visit_at: OLD_DATE, deleted_at: null, channel: 'in_clinic',
  contacted_at: null, created_at: '2026-09-18T15:00:00.000Z', updated_at: '2026-09-18T15:00:00.000Z',
};

/** A local row, as a hydrate left it (synced) or as an owner wrote it (queued). */
function seedLocal(over: Row): void {
  const r: Row = { ...BASE, synced: 1, ...over };
  const cols = Object.keys(r);
  mockLocal.db!.prepare(`INSERT INTO vet_visits (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...(cols.map((c) => r[c]) as never[]));
}

/** What the server holds: the row as another phone last pushed it. */
function seedServer(over: Row): void {
  const r: Row = { ...BASE, ...over };
  mockServerTable('vet_visits').set(String(r.id), r);
}

const serverRow = (id: string) => mockServerTable('vet_visits').get(id) as Row;

beforeEach(async () => {
  mockLocal.db = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL]) {
    mockLocal.db.exec(sql);
  }
  await applyColumnUpgrades(async (sql) => mockLocal.db!.exec(sql));
  // The production installs, not the bare SQL: a fixture cannot skip the triggers.
  await installVisitDirtyFlags(getDb());
  await installVisitRecheckFlag(getDb());
  mockServer.rows.clear();
  mockServer.upserts.length = 0;
  mockServer.readFails.clear();
  mockServer.upsertFails.clear();
  mockServer.upsertLosesResponse.clear();
  mockServer.beforeLand = null;
  mockServer.onRead = null;
  mockRegen.mockClear();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  mockLocal.db?.close();
  mockLocal.db = null;
});

describe('two phones, one visit (CUL-2944 instance 1)', () => {
  it('phone A clears the recheck; phone B, still holding the old date, saves notes: the clear stands', async () => {
    // Phone A cleared and pushed; phone B pulled the visit before that and has not pulled since.
    seedServer({ next_visit_at: null, updated_at: '2026-11-10T09:00:00.000Z' });
    seedLocal({});

    await updateVisitDetails('v', { notes: 'Ate well after the visit' });
    expect(recheckFlag('v')).toBe(0); // a notes edit claims nothing about the recheck
    await syncPendingVetVisits();

    const pushed = lastPushed('v');
    expect(pushed).toMatchObject({ notes: 'Ate well after the visit' });
    expect(pushed).not.toHaveProperty('next_visit_at');
    expect(serverRow('v')).toMatchObject({ next_visit_at: null, notes: 'Ate well after the visit' });
    // And phone B stops showing a recheck the record no longer has.
    expect(localRow('v')).toMatchObject({ next_visit_at: null, synced: 1, recheck_dirty: 0 });
  });

  it('phone A sets a new date; phone B saves notes from its old copy: the new date stands', async () => {
    seedServer({ next_visit_at: '2027-01-05', updated_at: '2026-11-10T09:00:00.000Z' });
    seedLocal({});

    await updateVisitDetails('v', { reason: 'GI recheck' });
    await syncPendingVetVisits();

    expect(lastPushed('v')).not.toHaveProperty('next_visit_at');
    expect(serverRow('v').next_visit_at).toBe('2027-01-05');
    expect(localRow('v').next_visit_at).toBe('2027-01-05');
  });

  it('the Edit sheet re-saving the same date with every field claims nothing', async () => {
    seedServer({ next_visit_at: null });
    seedLocal({});
    // The sheet passes every field back, the recheck unchanged.
    await updateVisitDetails('v', { notes: 'x', nextVisitAt: OLD_DATE, clinicName: 'Riverside' });
    expect(recheckFlag('v')).toBe(0);
    await syncPendingVetVisits();
    expect(lastPushed('v')).not.toHaveProperty('next_visit_at');
    expect(serverRow('v').next_visit_at).toBeNull();
  });

  it('a date this phone re-reads in another spelling of the same day claims nothing (C-40)', async () => {
    seedLocal({ next_visit_at: '2026-12-01T00:00:00+00:00' });
    await updateVisitDetails('v', { nextVisitAt: OLD_DATE });
    expect(recheckFlag('v')).toBe(0);
  });
});

describe('this phone\'s own recheck change still travels', () => {
  it('a clear is sent as null, and the flag clears once it lands', async () => {
    seedServer({});
    seedLocal({});
    expect(await clearVisitRecheck('v')).toBe(OLD_DATE);
    expect(recheckFlag('v')).toBe(1);
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('next_visit_at', null);
    expect(serverRow('v').next_visit_at).toBeNull();
    expect(localRow('v')).toMatchObject({ synced: 1, recheck_dirty: 0 });

    // The next notes edit no longer carries it.
    await updateVisitDetails('v', { notes: 'later' });
    await syncPendingVetVisits();
    expect(lastPushed('v')).not.toHaveProperty('next_visit_at');
  });

  it('an Undo of the clear (restore) and a set from the Edit sheet are sent', async () => {
    seedServer({ next_visit_at: null });
    seedLocal({ next_visit_at: null });
    expect(await restoreVisitRecheck('v', OLD_DATE)).toBe(true);
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('next_visit_at', OLD_DATE);

    await updateVisitDetails('v', { nextVisitAt: '2027-02-02' });
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('next_visit_at', '2027-02-02');
    expect(serverRow('v').next_visit_at).toBe('2027-02-02');
  });

  it('a new visit sends its recheck (wholly this phone\'s)', async () => {
    seedLocal({ id: 'new', synced: 0 });
    expect(recheckFlag('new')).toBe(1);
    await syncPendingVetVisits();
    expect(lastPushed('new')).toHaveProperty('next_visit_at', OLD_DATE);
  });

  it('a recheck changed while the push is in flight keeps its flag and goes next', async () => {
    seedServer({});
    seedLocal({});
    await updateVisitDetails('v', { notes: 'first' });
    mockServer.beforeLand = (table) => {
      if (table !== 'vet_visits') return;
      mockServer.beforeLand = null;
      mockLocal.db!.prepare(
        `UPDATE vet_visits SET next_visit_at = NULL, updated_at = '2026-11-20T10:00:00.000Z', synced = 0 WHERE id = 'v'`,
      ).run();
    };
    await syncPendingVetVisits();
    expect(localRow('v')).toMatchObject({ next_visit_at: null, synced: 0, recheck_dirty: 1 });
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('next_visit_at', null);
    expect(serverRow('v').next_visit_at).toBeNull();
  });
});

describe('when the phone cannot tell, it sends (never a stale value on a guess, never a change dropped)', () => {
  it('the server read failed: a notes edit still leaves the recheck out; the flag alone decides', async () => {
    seedServer({ next_visit_at: null });
    seedLocal({});
    mockServer.readFails.add('vet_visits');
    await updateVisitDetails('v', { notes: 'n' });
    await syncPendingVetVisits();
    expect(lastPushed('v')).not.toHaveProperty('next_visit_at');
    expect(serverRow('v').next_visit_at).toBeNull();
    // With nothing read, nothing is copied back: this phone shows its old date until the next pull.
    expect(localRow('v').next_visit_at).toBe(OLD_DATE);
  });

  it('a row queued before the upgrade is marked dirty at install, so it sends what it was queued to send', async () => {
    for (const t of VET_VISIT_RECHECK_TRIGGERS) mockLocal.db!.exec(`DROP TRIGGER ${t}`);
    seedLocal({ id: 'queued', synced: 0, next_visit_at: '2027-03-03' });
    seedLocal({ id: 'pulled' });
    expect(recheckFlag('queued')).toBe(0); // nothing wrote it before the install
    await installVisitRecheckFlag(getDb());
    expect(recheckFlag('queued')).toBe(1);
    expect(recheckFlag('pulled')).toBe(0);
  });

  it('a clear made while the update trigger was missing is still sent once the trigger is re-created', async () => {
    mockLocal.db!.exec(`DROP TRIGGER ${VET_VISIT_RECHECK_TRIGGERS[1]}`);
    seedServer({});
    seedLocal({});
    expect(await clearVisitRecheck('v')).toBe(OLD_DATE);
    expect(recheckFlag('v')).toBe(0); // nothing wrote it
    await installVisitRecheckFlag(getDb());
    expect(recheckFlag('v')).toBe(1);
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('next_visit_at', null);
    expect(serverRow('v').next_visit_at).toBeNull();
  });

  it('a row the server does not hold yet sends its recheck even with the flag down', async () => {
    seedLocal({ id: 'fresh' });
    mockLocal.db!.prepare(
      `UPDATE vet_visits SET notes = 'n', synced = 0, recheck_dirty = 0, updated_at = '2026-11-20T10:00:00.000Z' WHERE id = 'fresh'`,
    ).run();
    expect(recheckFlag('fresh')).toBe(0);
    await syncPendingVetVisits();
    expect(lastPushed('fresh')).toHaveProperty('next_visit_at', OLD_DATE);
  });

  it('a missing trigger means the flag is not trusted: every push sends the recheck, as before', async () => {
    mockLocal.db!.exec(`DROP TRIGGER ${VET_VISIT_RECHECK_TRIGGERS[1]}`);
    seedServer({ next_visit_at: null });
    seedLocal({});
    mockLocal.db!.prepare(`UPDATE vet_visits SET notes = 'n', synced = 0, updated_at = '2026-11-20T10:00:00.000Z' WHERE id = 'v'`).run();
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('next_visit_at', OLD_DATE);
  });

  it('a phone without the column refuses the install and pushes the recheck on every row', async () => {
    for (const t of VET_VISIT_RECHECK_TRIGGERS) mockLocal.db!.exec(`DROP TRIGGER ${t}`);
    mockLocal.db!.exec('ALTER TABLE vet_visits DROP COLUMN recheck_dirty');
    await installVisitRecheckFlag(getDb());
    expect((mockLocal.db!.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'
      AND name LIKE 'trg_vet_visits_recheck_%'`).get() as Row).n).toBe(0);
    seedServer({ next_visit_at: null });
    seedLocal({});
    await updateVisitDetails('v', { notes: 'n' });
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('next_visit_at', OLD_DATE);
  });
});

describe('batches never mix shapes', () => {
  it('a row sending its recheck and one leaving it out go in separate upserts', async () => {
    seedServer({ id: 'a', next_visit_at: '2027-01-01' });
    seedServer({ id: 'b' });
    seedLocal({ id: 'a' });
    seedLocal({ id: 'b' });
    await updateVisitDetails('a', { notes: 'stale edit' });
    await clearVisitRecheck('b');
    await syncPendingVetVisits();
    for (const u of visitUpserts()) {
      const withKey = u.rows.filter((r) => 'next_visit_at' in r).length;
      expect(withKey === 0 || withKey === u.rows.length).toBe(true);
    }
    // PostgREST would have sent the union's missing key as NULL and wiped a's newer date.
    expect(serverRow('a').next_visit_at).toBe('2027-01-01');
    expect(serverRow('b').next_visit_at).toBeNull();
  });
});

describe('hydrate', () => {
  it('a pulled row is the server\'s: it writes no flag, and zeroes one a failed settle left', async () => {
    seedLocal({ recheck_dirty: 1 });
    seedServer({ next_visit_at: '2027-04-04', updated_at: '2026-11-30T09:00:00.000Z' });
    await hydrateFromCloud();
    expect(localRow('v')).toMatchObject({ next_visit_at: '2027-04-04', recheck_dirty: 0 });
  });
});

// Adversarial pass 2: the install runs unawaited at launch (initDb), on the drain's connection.
describe('the launch install racing a drain', () => {
  it('an offline clear queued under the old build is sent when the install finishes mid-drain', async () => {
    for (const t of VET_VISIT_RECHECK_TRIGGERS) mockLocal.db!.exec(`DROP TRIGGER ${t}`);
    seedServer({ next_visit_at: OLD_DATE });
    // Queued under the old build: this phone cleared the recheck offline; the ALTER left a 0.
    seedLocal({ synced: 0, next_visit_at: null, updated_at: '2026-11-20T10:00:00.000Z' });
    let fired = false;
    mockServer.onRead = async () => {
      if (fired) return;
      fired = true;
      await installVisitRecheckFlag(getDb());
    };
    await syncPendingVetVisits();
    expect(fired).toBe(true);
    expect(lastPushed('v')).toHaveProperty('next_visit_at', null);
    expect(serverRow('v').next_visit_at).toBeNull();
    expect(localRow('v').next_visit_at).toBeNull();
  });

  it('an owner clear landing inside the install, before its triggers exist, is still sent', async () => {
    for (const t of VET_VISIT_RECHECK_TRIGGERS) mockLocal.db!.exec(`DROP TRIGGER ${t}`);
    seedServer({});
    seedLocal({});
    const db = getDb() as unknown as { execAsync: (sql: string) => Promise<void> };
    const realExec = db.execAsync;
    let landed = false;
    db.execAsync = async (sql: string) => {
      if (!landed && sql.includes('trg_vet_visits_recheck_insert')) {
        landed = true;
        await clearVisitRecheck('v');
      }
      return realExec(sql);
    };
    try {
      await installVisitRecheckFlag(getDb());
    } finally {
      db.execAsync = realExec;
    }
    expect(landed).toBe(true);
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('next_visit_at', null);
    expect(serverRow('v').next_visit_at).toBeNull();
  });

  it('the same holds for the CUL-2843 flags: a channel correction queued before them is sent', async () => {
    for (const t of ['trg_vet_visits_dirty_insert', 'trg_vet_visits_dirty_channel', 'trg_vet_visits_dirty_deleted']) {
      mockLocal.db!.exec(`DROP TRIGGER ${t}`);
    }
    seedServer({ channel: 'in_clinic' });
    seedLocal({ synced: 0, channel: 'phone', updated_at: '2026-11-20T10:00:00.000Z' });
    mockLocal.db!.prepare(`UPDATE vet_visits SET channel_dirty = 0, deleted_dirty = 0 WHERE id = 'v'`).run();
    let fired = false;
    mockServer.onRead = async () => {
      if (fired) return;
      fired = true;
      await installVisitDirtyFlags(getDb());
    };
    await syncPendingVetVisits();
    expect(fired).toBe(true);
    expect(lastPushed('v')).toHaveProperty('channel', 'phone');
    expect(serverRow('v').channel).toBe('phone');
  });

  it('a second install over a complete set marks nothing', async () => {
    seedLocal({ id: 'q', synced: 0 });
    mockLocal.db!.prepare(`UPDATE vet_visits SET recheck_dirty = 0 WHERE id = 'q'`).run();
    await installVisitRecheckFlag(getDb());
    expect(recheckFlag('q')).toBe(0);
  });
});
