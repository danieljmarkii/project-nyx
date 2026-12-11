// CUL-2978: a visit's push sends notes, clinic_name, vet_name, reason, visited_at and questions
// only when THIS phone changed them, as the recheck (CUL-2944) and the channel and delete
// (CUL-2843) already were. CUL-2985: the CUL-2843 install's order and ready marker. Driven for
// real over node:sqlite built from the app's schema constants, with the production installs,
// triggers, write path, push and hydrate.
//
// The two-phone case: phone A changes a field and pushes; phone B, still holding the old copy,
// saves a different field. Before this fix B's push carried its whole stale copy and A's change
// went back on both phones. The server mock keeps any column a payload leaves out, which is what
// a PostgREST upsert does to an existing row, and refuses a visit payload without `visited_at`
// with the 23502 Postgres raises (DATE NOT NULL, checked before ON CONFLICT).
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
  /** Visit payloads refused for a missing date. */
  refusedForDate: 0,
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
      if (table === 'vet_visits' && rows.some((r) => r.visited_at === undefined || r.visited_at === null)) {
        mockServer.refusedForDate += 1;
        return { data: null, error: { code: '23502', message: 'null value in column "visited_at"' } };
      }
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
import {
  getDb, installVisitDirtyFlags, installVisitFieldsFlag, installVisitRecheckFlag,
  VET_VISIT_DIRTY_TRIGGERS, VET_VISIT_FIELDS_TRIGGERS,
} from './db';
import { VISIT_FIELD, VISIT_FIELDS_ALL } from './visitFieldFlags';
import { hydrateFromCloud, syncPendingVetVisits } from './sync';
import { updateVisitDetails } from './vetVisits';

const PET = 'pet-1';

const localRow = (id: string) => mockLocal.db!.prepare('SELECT * FROM vet_visits WHERE id = ?').get(id) as Row;
const fieldsFlag = (id: string) => Number(localRow(id).fields_dirty);
const visitUpserts = () => mockServer.upserts.filter((u) => u.table === 'vet_visits');
const lastPushed = (id: string): Row | undefined =>
  visitUpserts().flatMap((u) => u.rows).filter((r) => r.id === id).at(-1);

const BASE: Row = {
  id: 'v', pet_id: PET, visited_at: '2026-09-18', clinic_name: 'Riverside', vet_name: 'Dr. Chen',
  reason: 'GI', notes: null, next_visit_at: null, deleted_at: null, channel: 'in_clinic',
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
  await installVisitFieldsFlag(getDb());
  mockServer.rows.clear();
  mockServer.refusedForDate = 0;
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


const Q_A = [{ id: 'q1', text: 'Is the itching the food?', source: 'owner', source_ref: null, asked_at: null }];
const Q_OLD = [{ id: 'q0', text: 'Old question', source: 'owner', source_ref: null, asked_at: null }];

/** The questions writer's statement (lib/visitQuestionWrites.ts writeQuestionsRaw), as it runs. */
function writeQuestions(id: string, list: unknown[]): void {
  mockLocal.db!.prepare(
    `UPDATE vet_visits SET questions = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND deleted_at IS NULL`,
  ).run(JSON.stringify(list), '2026-11-20T10:00:00.000Z', id);
}

const fieldTriggers = () => mockLocal.db!.prepare(
  `SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_vet_visits_fields_%' ORDER BY name`,
).all() as { name: string }[];

describe('the flag (CUL-2978)', () => {
  it('each column sets its own bit, and only when its value moved', async () => {
    const edits: [keyof typeof VISIT_FIELD, () => Promise<void>][] = [
      ['notes', () => updateVisitDetails('v', { notes: 'n' })],
      ['clinic_name', () => updateVisitDetails('v', { clinicName: 'Northside' })],
      ['vet_name', () => updateVisitDetails('v', { vetName: 'Dr. Ito' })],
      ['reason', () => updateVisitDetails('v', { reason: 'Itching' })],
      ['visited_at', () => updateVisitDetails('v', { visitedAt: '2026-09-19' })],
      ['questions', async () => writeQuestions('v', Q_A)],
    ];
    for (const [col, edit] of edits) {
      mockLocal.db!.exec(`DELETE FROM vet_visits`);
      seedLocal({});
      await edit();
      expect([col, fieldsFlag('v')]).toEqual([col, VISIT_FIELD[col]]);
    }
    expect(Object.values(VISIT_FIELD).reduce((a, b) => a | b, 0)).toBe(VISIT_FIELDS_ALL);
  });

  it('the Edit sheet re-saving every field unchanged claims nothing; the same day re-spelled claims nothing', async () => {
    seedLocal({ visited_at: '2026-09-18T00:00:00+00:00' });
    await updateVisitDetails('v', {
      visitedAt: '2026-09-18', clinicName: 'Riverside', vetName: 'Dr. Chen', reason: 'GI', notes: 'x',
    });
    expect(fieldsFlag('v')).toBe(VISIT_FIELD.notes);
  });

  it('a new visit is wholly this phone\'s; a pulled one holds nothing of it', async () => {
    seedLocal({ id: 'new', synced: 0 });
    seedLocal({ id: 'pulled' });
    expect(fieldsFlag('new')).toBe(VISIT_FIELDS_ALL);
    expect(fieldsFlag('pulled')).toBe(0);
  });
});

describe('two phones, one visit (CUL-2978)', () => {
  it('instance 1: phone A changes the clinic, vet and reason; phone B saves notes from its old copy: A\'s stand', async () => {
    seedServer({ clinic_name: 'Northside', vet_name: 'Dr. Ito', reason: 'Itching', updated_at: '2026-11-10T09:00:00.000Z' });
    seedLocal({});

    await updateVisitDetails('v', { notes: 'Ate well after the visit' });
    await syncPendingVetVisits();

    const pushed = lastPushed('v')!;
    expect(pushed).toMatchObject({ notes: 'Ate well after the visit' });
    for (const col of ['clinic_name', 'vet_name', 'reason']) expect(pushed).not.toHaveProperty(col);
    expect(serverRow('v')).toMatchObject({
      clinic_name: 'Northside', vet_name: 'Dr. Ito', reason: 'Itching', notes: 'Ate well after the visit',
    });
    // And phone B stops showing what the record no longer says.
    expect(localRow('v')).toMatchObject({
      clinic_name: 'Northside', vet_name: 'Dr. Ito', reason: 'Itching', notes: 'Ate well after the visit',
      synced: 1, fields_dirty: 0,
    });
  });

  it('instance 1, the other way: phone A wrote notes; phone B corrects the clinic: A\'s notes stand', async () => {
    seedServer({ notes: 'Vomited twice the night before', updated_at: '2026-11-10T09:00:00.000Z' });
    seedLocal({});
    await updateVisitDetails('v', { clinicName: 'Northside' });
    await syncPendingVetVisits();
    expect(lastPushed('v')).toMatchObject({ clinic_name: 'Northside' });
    expect(lastPushed('v')).not.toHaveProperty('notes');
    expect(serverRow('v')).toMatchObject({ notes: 'Vomited twice the night before', clinic_name: 'Northside' });
    expect(localRow('v')).toMatchObject({ notes: 'Vomited twice the night before', clinic_name: 'Northside' });
  });

  it('instance 2: phone A moves the visit date; phone B saves notes: the new date stands, and B sends the server\'s', async () => {
    seedServer({ visited_at: '2026-09-20', updated_at: '2026-11-10T09:00:00.000Z' });
    seedLocal({});
    await updateVisitDetails('v', { notes: 'n' });
    await syncPendingVetVisits();
    // Never absent (23502): the server's own date, a write of what is there.
    expect(lastPushed('v')).toHaveProperty('visited_at', '2026-09-20');
    expect(mockServer.refusedForDate).toBe(0);
    expect(serverRow('v').visited_at).toBe('2026-09-20');
    expect(localRow('v')).toMatchObject({ visited_at: '2026-09-20', synced: 1, fields_dirty: 0 });
  });

  it('instance 4: phone A edits a no-booking visit\'s questions; phone B saves notes: A\'s list stands', async () => {
    seedServer({ questions: Q_A, updated_at: '2026-11-10T09:00:00.000Z' });
    seedLocal({ questions: JSON.stringify(Q_OLD) });
    await updateVisitDetails('v', { notes: 'n' });
    await syncPendingVetVisits();
    expect(lastPushed('v')).not.toHaveProperty('questions');
    expect(serverRow('v').questions).toEqual(Q_A);
    expect(JSON.parse(String(localRow('v').questions))).toEqual(Q_A);
  });
});

describe('this phone\'s own change still travels', () => {
  it('each field it changed, and only those; the bit clears once it lands', async () => {
    seedServer({});
    seedLocal({});
    await updateVisitDetails('v', { visitedAt: '2026-09-19', reason: 'Itching' });
    writeQuestions('v', Q_A);
    await syncPendingVetVisits();
    const pushed = lastPushed('v')!;
    expect(pushed).toMatchObject({ visited_at: '2026-09-19', reason: 'Itching', questions: Q_A });
    for (const col of ['notes', 'clinic_name', 'vet_name']) expect(pushed).not.toHaveProperty(col);
    expect(serverRow('v')).toMatchObject({ visited_at: '2026-09-19', reason: 'Itching', questions: Q_A });
    expect(localRow('v')).toMatchObject({ synced: 1, fields_dirty: 0 });

    // The next notes edit carries only the notes (and the server's date).
    await updateVisitDetails('v', { notes: 'later' });
    await syncPendingVetVisits();
    expect(Object.keys(lastPushed('v')!).sort()).toEqual(
      ['created_at', 'id', 'notes', 'pet_id', 'updated_at', 'visited_at'],
    );
  });

  it('a field cleared to empty is sent as null', async () => {
    seedServer({});
    seedLocal({});
    await updateVisitDetails('v', { vetName: '' });
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('vet_name', null);
    expect(serverRow('v').vet_name).toBeNull();
  });

  it('a new visit sends every field', async () => {
    seedLocal({ id: 'new', synced: 0, notes: 'n', questions: JSON.stringify(Q_A) });
    await syncPendingVetVisits();
    expect(lastPushed('new')).toMatchObject({
      visited_at: BASE.visited_at, clinic_name: 'Riverside', vet_name: 'Dr. Chen', reason: 'GI', notes: 'n', questions: Q_A,
    });
  });

  it('a row the server does not hold yet sends every field even with the flag down', async () => {
    seedLocal({ id: 'fresh' });
    mockLocal.db!.prepare(
      `UPDATE vet_visits SET notes = 'n', synced = 0, fields_dirty = 0, updated_at = '2026-11-20T10:00:00.000Z' WHERE id = 'fresh'`,
    ).run();
    await syncPendingVetVisits();
    expect(lastPushed('fresh')).toMatchObject({ clinic_name: 'Riverside', reason: 'GI', notes: 'n' });
  });

  it('a field changed while the push is in flight keeps its bit and goes next', async () => {
    seedServer({});
    seedLocal({});
    await updateVisitDetails('v', { notes: 'first' });
    mockServer.beforeLand = (table) => {
      if (table !== 'vet_visits') return;
      mockServer.beforeLand = null;
      mockLocal.db!.prepare(
        `UPDATE vet_visits SET clinic_name = 'Northside', updated_at = '2026-11-20T10:00:00.000Z', synced = 0 WHERE id = 'v'`,
      ).run();
    };
    await syncPendingVetVisits();
    expect(localRow('v')).toMatchObject({ clinic_name: 'Northside', synced: 0, fields_dirty: VISIT_FIELD.clinic_name });
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('clinic_name', 'Northside');
    expect(serverRow('v').clinic_name).toBe('Northside');
  });

  it('a list the push refuses keeps its bit and is never copied over', async () => {
    seedServer({ questions: Q_A });
    seedLocal({});
    mockLocal.db!.prepare(
      `UPDATE vet_visits SET questions = 'not json', synced = 0, updated_at = '2026-11-20T10:00:00.000Z' WHERE id = 'v'`,
    ).run();
    await syncPendingVetVisits();
    expect(lastPushed('v')).not.toHaveProperty('questions');
    expect(serverRow('v').questions).toEqual(Q_A);
    expect(localRow('v')).toMatchObject({ questions: 'not json', fields_dirty: VISIT_FIELD.questions });
  });
});

describe('when the phone cannot tell (never a stale value on a guess, never a change dropped)', () => {
  it('the server read failed and the date is this phone\'s: it goes, the other fields by the flag alone', async () => {
    seedServer({ clinic_name: 'Northside' });
    seedLocal({});
    mockServer.readFails.add('vet_visits');
    await updateVisitDetails('v', { visitedAt: '2026-09-19' });
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('visited_at', '2026-09-19');
    expect(lastPushed('v')).not.toHaveProperty('clinic_name');
    expect(serverRow('v').clinic_name).toBe('Northside');
  });

  it('the server read failed and the date is not this phone\'s: the row waits, unattempted, and goes next time', async () => {
    seedServer({ visited_at: '2026-09-20' });
    seedLocal({});
    mockServer.readFails.add('vet_visits');
    await updateVisitDetails('v', { notes: 'n' });
    await syncPendingVetVisits();
    expect(visitUpserts()).toHaveLength(0);
    expect(mockServer.refusedForDate).toBe(0);
    expect(localRow('v')).toMatchObject({ synced: 0, sync_attempts: 0, notes: 'n' });

    mockServer.readFails.clear();
    await syncPendingVetVisits();
    expect(lastPushed('v')).toMatchObject({ notes: 'n', visited_at: '2026-09-20' });
    expect(serverRow('v').visited_at).toBe('2026-09-20');
    expect(localRow('v')).toMatchObject({ synced: 1, visited_at: '2026-09-20' });
  });

  it('a missing trigger means the flag is not trusted: every field goes, as before', async () => {
    mockLocal.db!.exec(`DROP TRIGGER ${VET_VISIT_FIELDS_TRIGGERS[1]}`);
    seedServer({ clinic_name: 'Northside' });
    seedLocal({});
    await updateVisitDetails('v', { notes: 'n' });
    await syncPendingVetVisits();
    expect(lastPushed('v')).toMatchObject({ clinic_name: 'Riverside', notes: 'n', visited_at: BASE.visited_at });
  });

  it('a phone without the column refuses the install and sends every field', async () => {
    for (const t of VET_VISIT_FIELDS_TRIGGERS) mockLocal.db!.exec(`DROP TRIGGER ${t}`);
    mockLocal.db!.exec('ALTER TABLE vet_visits DROP COLUMN fields_dirty');
    await installVisitFieldsFlag(getDb());
    expect(fieldTriggers()).toHaveLength(0);
    seedServer({ clinic_name: 'Northside' });
    seedLocal({});
    await updateVisitDetails('v', { notes: 'n' }); // no "no such column"
    await syncPendingVetVisits();
    expect(lastPushed('v')).toMatchObject({ clinic_name: 'Riverside', notes: 'n' });
  });

  it('a row queued before the upgrade is marked at install, so it sends what it was queued to send', async () => {
    for (const t of VET_VISIT_FIELDS_TRIGGERS) mockLocal.db!.exec(`DROP TRIGGER ${t}`);
    seedLocal({ id: 'queued', synced: 0 });
    seedLocal({ id: 'pulled' });
    expect(fieldsFlag('queued')).toBe(0);
    await installVisitFieldsFlag(getDb());
    expect(fieldsFlag('queued')).toBe(VISIT_FIELDS_ALL);
    expect(fieldsFlag('pulled')).toBe(0);
    expect(fieldTriggers().map((t) => t.name).sort()).toEqual([...VET_VISIT_FIELDS_TRIGGERS].sort());
  });
});

describe('batches never mix shapes', () => {
  it('a row sending its clinic and one leaving it out go in separate upserts', async () => {
    seedServer({ id: 'a', clinic_name: 'Northside' });
    seedServer({ id: 'b' });
    seedLocal({ id: 'a' });
    seedLocal({ id: 'b' });
    await updateVisitDetails('a', { notes: 'stale edit' });
    await updateVisitDetails('b', { clinicName: 'Eastside' });
    await syncPendingVetVisits();
    for (const u of visitUpserts()) {
      const keys = new Set(u.rows.map((r) => Object.keys(r).sort().join(',')));
      expect(keys.size).toBe(1);
    }
    // PostgREST would have sent the union's missing key as NULL and wiped a's clinic.
    expect(serverRow('a').clinic_name).toBe('Northside');
    expect(serverRow('b').clinic_name).toBe('Eastside');
  });
});

describe('hydrate', () => {
  it('a pulled row is the server\'s: it writes no flag, and zeroes one a failed settle left', async () => {
    seedLocal({ fields_dirty: VISIT_FIELD.notes });
    seedServer({ notes: 'from A', updated_at: '2026-11-30T09:00:00.000Z' });
    await hydrateFromCloud();
    expect(localRow('v')).toMatchObject({ notes: 'from A', fields_dirty: 0 });
  });
});

// The installs run unawaited at launch (initDb), on the drain's own connection.
describe('the launch install racing an owner write', () => {
  /** Run `during` as the install creates its first trigger: an owner write landing mid-install. */
  async function installWith(install: () => Promise<void>, marker: string, during: () => Promise<void>): Promise<boolean> {
    const db = getDb() as unknown as { execAsync: (sql: string) => Promise<void> };
    const realExec = db.execAsync;
    let landed = false;
    db.execAsync = async (sql: string) => {
      if (!landed && sql.includes(marker)) {
        landed = true;
        await during();
      }
      return realExec(sql);
    };
    try {
      await install();
    } finally {
      db.execAsync = realExec;
    }
    return landed;
  }

  it('CUL-2985: a correction to a call landing inside the CUL-2843 install, before its triggers, is sent', async () => {
    for (const t of VET_VISIT_DIRTY_TRIGGERS) mockLocal.db!.exec(`DROP TRIGGER ${t}`);
    seedServer({ channel: 'in_clinic' });
    seedLocal({});
    const landed = await installWith(
      () => installVisitDirtyFlags(getDb()), 'trg_vet_visits_dirty_insert',
      () => updateVisitDetails('v', { channel: 'phone', contactedAt: '2026-09-18T15:00:00.000Z' }),
    );
    expect(landed).toBe(true);
    expect(localRow('v')).toMatchObject({ channel_dirty: 1 });
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('channel', 'phone');
    expect(serverRow('v').channel).toBe('phone');
  });

  it('CUL-2985: a delete landing inside the install is sent', async () => {
    for (const t of VET_VISIT_DIRTY_TRIGGERS) mockLocal.db!.exec(`DROP TRIGGER ${t}`);
    seedServer({});
    seedLocal({});
    await installWith(
      () => installVisitDirtyFlags(getDb()), 'trg_vet_visits_dirty_insert',
      async () => {
        mockLocal.db!.prepare(
          `UPDATE vet_visits SET deleted_at = '2026-11-20T10:00:00.000Z', updated_at = '2026-11-20T10:00:00.000Z', synced = 0 WHERE id = 'v'`,
        ).run();
      },
    );
    await syncPendingVetVisits();
    expect(serverRow('v').deleted_at).toBe('2026-11-20T10:00:00.000Z');
  });

  it('CUL-2985: the drain does not trust the flags until the ready marker exists', async () => {
    mockLocal.db!.exec('DROP TRIGGER trg_vet_visits_dirty_ready');
    seedServer({ channel: 'in_clinic' });
    seedLocal({});
    // Written with the flag down, as a write inside the old install's gap was.
    mockLocal.db!.prepare(
      `UPDATE vet_visits SET channel = 'phone', synced = 0, updated_at = '2026-11-20T10:00:00.000Z' WHERE id = 'v'`,
    ).run();
    mockLocal.db!.prepare(`UPDATE vet_visits SET channel_dirty = 0 WHERE id = 'v'`).run();
    await syncPendingVetVisits();
    expect(serverRow('v').channel).toBe('phone');
  });

  it('CUL-2985: a phone with the old three triggers gains only the marker; its queue is not re-claimed', async () => {
    // Re-marking would send this phone's stale channel over another phone's newer correction
    // (adversarial pass 1).
    mockLocal.db!.exec('DROP TRIGGER trg_vet_visits_dirty_ready');
    seedServer({ id: 'q', channel: 'phone' });
    seedLocal({ id: 'q' });
    await updateVisitDetails('q', { notes: 'stale edit' });
    expect(localRow('q')).toMatchObject({ channel_dirty: 0, deleted_dirty: 0 });
    await installVisitDirtyFlags(getDb());
    expect(localRow('q')).toMatchObject({ channel_dirty: 0, deleted_dirty: 0 });
    expect((mockLocal.db!.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'
      AND name = 'trg_vet_visits_dirty_ready'`).get() as Row).n).toBe(1);
    await syncPendingVetVisits();
    expect(lastPushed('q')).not.toHaveProperty('channel');
    expect(serverRow('q').channel).toBe('phone');
  });

  it('CUL-2978: a field edit landing inside the field install, before its triggers, is sent', async () => {
    for (const t of VET_VISIT_FIELDS_TRIGGERS) mockLocal.db!.exec(`DROP TRIGGER ${t}`);
    seedServer({});
    seedLocal({});
    const landed = await installWith(
      () => installVisitFieldsFlag(getDb()), 'trg_vet_visits_fields_insert',
      () => updateVisitDetails('v', { clinicName: 'Northside' }),
    );
    expect(landed).toBe(true);
    await syncPendingVetVisits();
    expect(lastPushed('v')).toHaveProperty('clinic_name', 'Northside');
    expect(serverRow('v').clinic_name).toBe('Northside');
  });

  it('CUL-2978: an edit queued under the old build is sent whole when the install finishes mid-drain', async () => {
    for (const t of VET_VISIT_FIELDS_TRIGGERS) mockLocal.db!.exec(`DROP TRIGGER ${t}`);
    seedServer({});
    seedLocal({ synced: 0, clinic_name: 'Northside', updated_at: '2026-11-20T10:00:00.000Z' });
    let fired = false;
    mockServer.onRead = async () => {
      if (fired) return;
      fired = true;
      await installVisitFieldsFlag(getDb());
    };
    await syncPendingVetVisits();
    expect(fired).toBe(true);
    expect(serverRow('v').clinic_name).toBe('Northside');
  });
});

describe('no visit payload ever leaves out the date (23502)', () => {
  it('across every shape this suite pushed', async () => {
    seedServer({ id: 'a' });
    seedServer({ id: 'b', visited_at: '2026-09-25' });
    seedLocal({ id: 'a' });
    seedLocal({ id: 'b' });
    seedLocal({ id: 'c', synced: 0 });
    await updateVisitDetails('a', { notes: 'n' });
    await updateVisitDetails('b', { channel: 'phone', contactedAt: '2026-09-18T15:00:00.000Z' });
    await syncPendingVetVisits();
    expect(mockServer.refusedForDate).toBe(0);
    const rows = visitUpserts().flatMap((u) => u.rows);
    expect(rows.map((r) => r.id).sort()).toEqual(['a', 'b', 'c']);
    for (const r of rows) expect(typeof r.visited_at).toBe('string');
    expect(serverRow('b').visited_at).toBe('2026-09-25');
  });
});
