// Vet contacts PR-03 (CUL-2765): the local mirror, the sync and the exam-only readers, driven
// for real over node:sqlite built from the app's own schema constants and column upgrades,
// with the production write path, push and hydrate (C-39: no mock narrower than the API).
//
// What it pins (spec AC 3, 4, 5, 6 and §5.1):
//   • a phone contact is written, pushed and hydrated WITH its channel and time: a push
//     that dropped the column would land the row as the server's default, an EXAM;
//   • the rehydrate fill corrects a synced row an older build stored as 'in_clinic';
//   • *Also about* writes one independent row per pet;
//   • every exam reader on the phone answers Sep 18 for a Sep 18 visit plus a Nov 9 phone
//     contact, on Nov 14;
//   • the flag-off differential (C-36): over the rows a flag-off build can write (every row
//     'in_clinic'), each filtered reader answers exactly what the unfiltered query does, so
//     the filter is invisible until a contact exists.
//
// Day keys are local calendar days and every `now` is built from LOCAL components (C-29), so
// each case means the same under the non-UTC CI clocks.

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
    Promise.resolve(
      mockServer.readFails.has(table)
        ? { data: null, error: { message: 'network' } }
        : { data: [...mockServerTable(table).values()], error: null },
    ).then(res, rej);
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
import { getDb, initDb, installVisitDirtyFlags } from './db';
import { hydrateFromCloud, neverRestores, syncPendingVetVisits, visitQuestionsForPush } from './sync';
import { logVetVisit, parseAppointmentQuestions, readVisitConsequence, readVisitPrefill, updateVisitDetails, visitMovedNearBuild } from './vetVisits';
import { latestVisitBefore, readLatestVisitBefore, readVisitDaysBefore } from './visitWindow';
import { readCareQuestionRecord } from './careAnswers';
import { ANSWER_MAX_LENGTH, QUESTION_LIST_PUSH_BOUND, questionsHomeFor } from './visitQuestions';

const PET = 'pet-1';
const OTHER_PET = 'pet-2';
/** Nov 14, midday, built from LOCAL components (C-29). */
const NOV_14 = new Date(2026, 10, 14, 12, 0, 0);
const TODAY = '2026-11-14';

const localRow = (id: string) => mockLocal.db!.prepare('SELECT * FROM vet_visits WHERE id = ?').get(id) as Row;
const localRows = () =>
  mockLocal.db!.prepare('SELECT * FROM vet_visits ORDER BY pet_id, visited_at').all() as Row[];

/** Insert a synced visit row directly, as a hydrate from an earlier day would have left it. */
function seedVisit(over: Row): void {
  const r: Row = {
    id: 'v', pet_id: PET, visited_at: '2026-09-18', clinic_name: 'Riverside', vet_name: 'Dr. Chen',
    reason: 'GI', notes: null, next_visit_at: '2026-12-01', deleted_at: null, channel: 'in_clinic',
    contacted_at: null, created_at: '2026-09-18T15:00:00.000Z', updated_at: '2026-09-18T15:00:00.000Z',
    synced: 1, ...over,
  };
  const cols = Object.keys(r);
  mockLocal.db!.prepare(`INSERT INTO vet_visits (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...(cols.map((c) => r[c]) as never[]));
}

beforeEach(async () => {
  mockLocal.db = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL]) {
    mockLocal.db.exec(sql);
  }
  await applyColumnUpgrades(async (sql) => mockLocal.db!.exec(sql));
  // The production install (CUL-2843), not the bare SQL: a fixture cannot skip the triggers.
  await installVisitDirtyFlags(getDb());
  mockServer.rows.clear();
  mockServer.upserts.length = 0;
  mockServer.readFails.clear();
  mockServer.upsertFails.clear();
  mockServer.upsertLosesResponse.clear();
  mockServer.beforeLand = null;
  mockRegen.mockClear();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  mockLocal.db?.close();
  mockLocal.db = null;
});

describe('the local mirror (§5.1)', () => {
  it('a fresh install carries channel (nullable, NO default: unknown is never an exam) and contacted_at', () => {
    const cols = (mockLocal.db!.prepare('PRAGMA table_info(vet_visits)').all() as { name: string; dflt_value: string | null; notnull: number }[]);
    const channel = cols.find((c) => c.name === 'channel');
    expect(channel).toMatchObject({ notnull: 0, dflt_value: null });
    expect(cols.some((c) => c.name === 'contacted_at')).toBe(true);
  });

  it('AC 5 on an upgrading phone: a row written before the column reads UNKNOWN until the re-pull', async () => {
    // An upgrading phone: the table as an earlier build made it, holding a visit, then the
    // upgrade path adds the column.
    const old = new DatabaseSync(':memory:');
    old.exec(`CREATE TABLE vet_visits (id TEXT PRIMARY KEY, pet_id TEXT NOT NULL, visited_at TEXT NOT NULL,
      clinic_name TEXT, vet_name TEXT, reason TEXT, notes TEXT, next_visit_at TEXT, deleted_at TEXT,
      created_at TEXT, updated_at TEXT, synced INTEGER NOT NULL DEFAULT 0, sync_attempts INTEGER NOT NULL DEFAULT 0, sync_error TEXT)`);
    old.prepare(`INSERT INTO vet_visits (id, pet_id, visited_at) VALUES ('old', ?, '2026-03-02')`).run(PET);
    const added = await applyColumnUpgrades(async (sql) => {
      if (/vet_visits/.test(sql)) old.exec(sql);
    });
    expect(added.filter((u) => u.table === 'vet_visits').map((u) => [u.column, u.rehydrate])).toEqual(
      expect.arrayContaining([['channel', true], ['contacted_at', true]]),
    );
    // Not 'in_clinic': the phone has not learned it. The server row reads in_clinic (migration
    // 122's default), and the rehydrate this upgrade re-arms writes that back (below).
    expect(old.prepare(`SELECT channel, contacted_at FROM vet_visits WHERE id = 'old'`).get()).toEqual({
      channel: null, contacted_at: null,
    });
    old.close();
  });
});

describe('the write (logVetVisit)', () => {
  it('names the channel on every write: no channel given is in_clinic, no time', async () => {
    const id = await logVetVisit({ petId: PET, visitedAt: '2026-09-18', now: NOV_14 });
    expect(localRow(id)).toMatchObject({ channel: 'in_clinic', contacted_at: null, synced: 0 });
  });

  it('AC 3: a phone contact writes its channel and the time as a UTC instant', async () => {
    const at = new Date(2026, 10, 9, 16, 40, 0); // 4:40pm local on Nov 9
    const id = await logVetVisit({
      petId: PET, visitedAt: '2026-11-09', channel: 'phone', contactedAt: at.toISOString(), now: NOV_14,
    });
    expect(localRow(id)).toMatchObject({ channel: 'phone', contacted_at: at.toISOString(), visited_at: '2026-11-09' });
  });

  it('refuses a channel the server would refuse, and a time that is not an instant', async () => {
    await expect(
      logVetVisit({ petId: PET, visitedAt: '2026-11-09', channel: 'fax' as never }),
    ).rejects.toThrow(/unknown channel/);
    await expect(
      logVetVisit({ petId: PET, visitedAt: '2026-11-09', channel: 'phone', contactedAt: 'teatime' }),
    ).rejects.toThrow(/not an instant/);
    expect(localRows()).toEqual([]);
  });

  it('AC 4: *Also about* writes one independent row per pet, and an edit to one leaves the other', async () => {
    const id = await logVetVisit({
      petId: PET, visitedAt: '2026-11-09', channel: 'email', reason: 'Both cats scratching',
      alsoForPetIds: [OTHER_PET, PET, OTHER_PET], now: NOV_14,
    });
    const rows = localRows();
    expect(rows.map((r) => [r.pet_id, r.channel, r.reason])).toEqual([
      [PET, 'email', 'Both cats scratching'],
      [OTHER_PET, 'email', 'Both cats scratching'],
    ]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
    expect(rows.find((r) => r.pet_id === PET)!.id).toBe(id);
    const other = rows.find((r) => r.pet_id === OTHER_PET)!;
    mockLocal.db!.prepare(`UPDATE vet_visits SET notes = 'Juniper is fine' WHERE id = ?`).run(other.id);
    expect(localRow(id).notes).toBeNull();
  });

  it('writes every pet’s row or none: a failed second insert leaves no first', async () => {
    let n = 0;
    await expect(
      logVetVisit({
        petId: PET, visitedAt: '2026-11-09', channel: 'phone', alsoForPetIds: [OTHER_PET],
        // The second id collides with the first: the primary key refuses the second insert.
        newId: () => (n++ === 0 ? 'same' : 'same'),
      }),
    ).rejects.toThrow();
    expect(localRows()).toEqual([]);
  });
});

describe('the sync (§5.1: the push enumerates columns)', () => {
  it('AC 3: the push carries channel and contacted_at, so the server row reads phone', async () => {
    const at = new Date(2026, 10, 9, 16, 40, 0).toISOString();
    const id = await logVetVisit({ petId: PET, visitedAt: '2026-11-09', channel: 'phone', contactedAt: at });
    await syncPendingVetVisits();
    const sent = mockServer.upserts.filter((u) => u.table === 'vet_visits').flatMap((u) => u.rows);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ id, channel: 'phone', contacted_at: at });
    expect(mockServerTable('vet_visits').get(id)).toMatchObject({ channel: 'phone', contacted_at: at });
    expect(localRow(id).synced).toBe(1);
  });

  it('hydration maps both columns back onto a fresh phone', async () => {
    mockServerTable('vet_visits').set('srv-call', {
      id: 'srv-call', pet_id: PET, visited_at: '2026-11-09', clinic_name: null, vet_name: 'Dr. Chen',
      reason: 'Ear drops', notes: null, next_visit_at: null, deleted_at: null, channel: 'text',
      contacted_at: '2026-11-09T21:40:00+00:00',
      created_at: '2026-11-09T21:41:00+00:00', updated_at: '2026-11-09T21:41:00+00:00',
    });
    await hydrateFromCloud();
    expect(localRow('srv-call')).toMatchObject({
      channel: 'text', contacted_at: '2026-11-09T21:40:00+00:00', synced: 1,
    });
  });

  it('the rehydrate fill corrects a SYNCED row an older build stored as an exam, never an unpushed edit', async () => {
    // Both rows were pulled by a build without the column: the local default says exam.
    const same = '2026-11-09T21:41:00.000Z';
    seedVisit({ id: 'pulled', visited_at: '2026-11-09', updated_at: same, synced: 1 });
    seedVisit({ id: 'edited', visited_at: '2026-11-10', updated_at: same, synced: 0, notes: 'my edit' });
    for (const id of ['pulled', 'edited']) {
      mockServerTable('vet_visits').set(id, {
        ...localRow(id), channel: 'phone', contacted_at: '2026-11-09T21:40:00.000Z', updated_at: same,
      });
    }
    await hydrateFromCloud();
    expect(localRow('pulled')).toMatchObject({ channel: 'phone', contacted_at: '2026-11-09T21:40:00.000Z' });
    // The unpushed edit is the owner's newer word on this phone: untouched, still queued.
    expect(localRow('edited')).toMatchObject({ channel: 'in_clinic', synced: 0, notes: 'my edit' });
  });

  it('unknown-channel rows travel in their own batch, never beside a row that names its channel', async () => {
    seedVisit({ id: 'known', visited_at: '2026-11-01', channel: 'email', synced: 0 });
    seedVisit({ id: 'unknown', visited_at: '2026-11-02', channel: null, synced: 0 });
    await syncPendingVetVisits();
    const batches = mockServer.upserts.filter((u) => u.table === 'vet_visits').map((u) => u.rows.map((r) => r.id));
    expect(batches).toEqual([['known'], ['unknown']]);
  });

  it('an unknown-channel edit never re-stamps a phone contact as an exam (the adversarial pass)', async () => {
    // An older build pulled another device's phone contact without the column, the owner edited
    // it offline, and the phone upgraded: the row is unsynced and its channel is UNKNOWN (NULL).
    mockServerTable('vet_visits').set('pulled-call', {
      id: 'pulled-call', pet_id: PET, visited_at: '2026-11-09', clinic_name: null, vet_name: 'Dr. Chen',
      reason: 'Ear drops', notes: null, next_visit_at: null, deleted_at: null, channel: 'phone',
      contacted_at: '2026-11-09T21:40:00.000Z',
      created_at: '2026-11-09T21:41:00.000Z', updated_at: '2026-11-09T21:41:00.000Z',
    });
    seedVisit({
      id: 'pulled-call', visited_at: '2026-11-09', channel: null, clinic_name: null, next_visit_at: null,
      notes: 'my edit', updated_at: '2026-11-12T08:00:00.000Z', synced: 0,
    });
    mockLocal.db!.prepare(`INSERT INTO sync_watermarks (table_name, watermark) VALUES ('vet_visits', '2026-11-13T00:00:00.000Z')`).run();
    // Unknown is not an exam: it anchors nothing on this phone meanwhile.
    expect(await readLatestVisitBefore(getDb(), PET, TODAY)).toBeNull();

    await syncPendingVetVisits();
    const sent = mockServer.upserts.filter((u) => u.table === 'vet_visits').flatMap((u) => u.rows);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty('channel');
    expect(sent[0]).not.toHaveProperty('contacted_at');
    expect(sent[0]).toMatchObject({ notes: 'my edit' });
    // The server keeps what it knew: still a phone contact, with the owner's edit.
    expect(mockServerTable('vet_visits').get('pulled-call')).toMatchObject({ channel: 'phone', notes: 'my edit' });
    // The re-pull is re-armed, and the next hydrate teaches this phone the channel.
    expect(mockLocal.db!.prepare(`SELECT * FROM sync_watermarks WHERE table_name = 'vet_visits'`).get()).toBeUndefined();
    await hydrateFromCloud();
    expect(localRow('pulled-call')).toMatchObject({ channel: 'phone', synced: 1, notes: 'my edit' });
    expect(await readLatestVisitBefore(getDb(), PET, TODAY)).toBeNull();
  });
});

describe('AC 6: the exam readers on the phone, a Sep 18 visit and a Nov 9 phone contact', () => {
  beforeEach(() => {
    seedVisit({ id: 'exam', visited_at: '2026-09-18' });
    seedVisit({
      id: 'call', visited_at: '2026-11-09', channel: 'phone', clinic_name: null, next_visit_at: null,
      contacted_at: '2026-11-09T21:40:00.000Z', created_at: '2026-11-09T21:41:00.000Z',
      updated_at: '2026-11-09T21:41:00.000Z',
    });
  });

  it('the report window and Rundown’s "since the last visit" start Sep 18 on Nov 14', async () => {
    expect(await readLatestVisitBefore(getDb(), PET, TODAY)).toBe('2026-09-18');
  });

  it('every remote channel is skipped; a contact alone anchors nothing', async () => {
    mockLocal.db!.prepare(`DELETE FROM vet_visits WHERE id = 'exam'`).run();
    for (const channel of ['phone', 'text', 'email']) {
      mockLocal.db!.prepare(`UPDATE vet_visits SET channel = ? WHERE id = 'call'`).run(channel);
      expect(await readLatestVisitBefore(getDb(), PET, TODAY)).toBeNull();
    }
    // Non-vacuity: the same row as an exam anchors the window, so the filter is what skipped it.
    mockLocal.db!.prepare(`UPDATE vet_visits SET channel = 'in_clinic' WHERE id = 'call'`).run();
    expect(await readLatestVisitBefore(getDb(), PET, TODAY)).toBe('2026-11-09');
  });

  it('masking reads every CONTACT (R5): the call withholds zeros near it like an exam', async () => {
    expect(await readVisitDaysBefore(getDb(), PET, TODAY)).toEqual(['2026-09-18', '2026-11-09']);
    // Unknown counts for masking too: the louder side.
    mockLocal.db!.prepare(`UPDATE vet_visits SET channel = NULL WHERE id = 'call'`).run();
    expect(await readVisitDaysBefore(getDb(), PET, TODAY)).toEqual(['2026-09-18', '2026-11-09']);
  });

  it('the care questions’ latest visit is the exam', async () => {
    const rec = await readCareQuestionRecord(PET);
    expect(rec.latestVisit).toEqual({ id: 'exam', visitedAt: '2026-09-18' });
  });

  it('a later phone contact does not make the exam stop being the latest visit', async () => {
    const c = await readVisitConsequence({ id: 'exam', pet_id: PET, visited_at: '2026-09-18' }, NOV_14);
    expect(c.isLatest).toBe(true);
  });

  it('a contact is never "the latest visit": reopening it claims no window (adversarial pass 2)', async () => {
    const c = await readVisitConsequence({ id: 'call', pet_id: PET, visited_at: '2026-11-09' }, NOV_14);
    expect(c.isLatest).toBe(false);
    // Unknown is not an exam either.
    mockLocal.db!.prepare(`UPDATE vet_visits SET channel = NULL WHERE id = 'call'`).run();
    expect((await readVisitConsequence({ id: 'call', pet_id: PET, visited_at: '2026-11-09' }, NOV_14)).isLatest).toBe(false);
    // Non-vacuity: the same row as an exam is the latest.
    mockLocal.db!.prepare(`UPDATE vet_visits SET channel = 'in_clinic' WHERE id = 'call'`).run();
    expect((await readVisitConsequence({ id: 'call', pet_id: PET, visited_at: '2026-11-09' }, NOV_14)).isLatest).toBe(true);
  });

  it('a booking prefills from the exam, never from the call', async () => {
    expect(await readVisitPrefill(PET)).toEqual({
      clinicName: 'Riverside', vetName: 'Dr. Chen', suggestedDate: '2026-12-01',
    });
  });
});

describe('the flag-off differential (C-36): over exam-only rows, the filter is invisible', () => {
  // A flag-off build writes only 'in_clinic' (logVetVisit's default; no surface passes a
  // channel). So over such a record each filtered reader must answer EXACTLY what its query
  // answered before this PR, which is the same query without the filter, run here against the
  // same database. The fixtures are varied on purpose: two visits on a day, a deleted one, a
  // future one, another pet's.
  beforeEach(() => {
    seedVisit({ id: 'a', visited_at: '2026-06-02', next_visit_at: null });
    seedVisit({ id: 'b', visited_at: '2026-09-18', created_at: '2026-09-18T15:00:00.000Z' });
    seedVisit({ id: 'c', visited_at: '2026-09-18', created_at: '2026-09-18T18:00:00.000Z', clinic_name: 'Second' });
    seedVisit({ id: 'd', visited_at: '2026-10-30', deleted_at: '2026-10-31T00:00:00.000Z' });
    seedVisit({ id: 'e', visited_at: '2026-12-05' });
    seedVisit({ id: 'f', pet_id: OTHER_PET, visited_at: '2026-11-12' });
  });

  const unfiltered = (sql: string, ...params: unknown[]) =>
    mockLocal.db!.prepare(sql).all(...(params as never[])) as Row[];

  it('the window', async () => {
    const days = unfiltered('SELECT visited_at FROM vet_visits WHERE pet_id = ? AND deleted_at IS NULL', PET)
      .map((r) => String(r.visited_at));
    const before = latestVisitBefore(days, TODAY);
    expect(before).toBe('2026-09-18'); // non-vacuity: the fixture has an answer
    expect(await readLatestVisitBefore(getDb(), PET, TODAY)).toBe(before);
  });

  it('the care questions’ latest visit', async () => {
    const [top] = unfiltered(
      `SELECT id, visited_at FROM vet_visits WHERE pet_id = ? AND deleted_at IS NULL
        ORDER BY visited_at DESC, created_at DESC LIMIT 1`, PET,
    );
    expect((await readCareQuestionRecord(PET)).latestVisit).toEqual({ id: top.id, visitedAt: top.visited_at });
  });

  it('the consequence and the prefill', async () => {
    for (const v of ['a', 'b', 'c', 'e']) {
      const row = localRow(v);
      const [{ later }] = unfiltered(
        `SELECT COUNT(*) AS later FROM vet_visits
          WHERE pet_id = ? AND id != ? AND deleted_at IS NULL AND visited_at >= ?`,
        PET, v, row.visited_at,
      ) as { later: number }[];
      const c = await readVisitConsequence({ id: v, pet_id: PET, visited_at: String(row.visited_at) }, NOV_14);
      expect(c.isLatest).toBe(later === 0);
    }
    const [last] = unfiltered(
      `SELECT clinic_name, vet_name, next_visit_at FROM vet_visits WHERE pet_id = ? AND deleted_at IS NULL
        ORDER BY visited_at DESC, created_at DESC LIMIT 1`, PET,
    );
    expect(await readVisitPrefill(PET)).toEqual({
      clinicName: last.clinic_name, vetName: last.vet_name, suggestedDate: last.next_visit_at,
    });
  });
});

// PR-04 (CUL-2766), spec AC 19 / R12: editing a saved contact's channel. The exam readers
// filter when they READ, so the window follows the corrected record both ways, and the push
// carries the corrected channel so the server's composer reads the same row.
describe('AC 19: an edited channel moves the report window both ways', () => {
  beforeEach(() => {
    seedVisit({ id: 'exam', visited_at: '2026-09-18' });
    seedVisit({ id: 'call', visited_at: '2026-11-09', channel: 'phone', next_visit_at: null });
  });

  it('Phone to At the clinic starts the window Nov 9; back to Phone returns it to Sep 18', async () => {
    expect(await readLatestVisitBefore(getDb(), PET, TODAY)).toBe('2026-09-18');

    await updateVisitDetails('call', { channel: 'in_clinic' });
    expect(localRow('call').channel).toBe('in_clinic');
    expect(await readLatestVisitBefore(getDb(), PET, TODAY)).toBe('2026-11-09');

    await updateVisitDetails('call', { channel: 'phone' });
    expect(await readLatestVisitBefore(getDb(), PET, TODAY)).toBe('2026-09-18');
  });

  it('the edit re-queues the row and the push carries the corrected channel and time', async () => {
    const at = new Date(2026, 10, 9, 9, 30, 0).toISOString();
    await updateVisitDetails('call', { channel: 'in_clinic', contactedAt: at });
    expect(localRow('call').synced).toBe(0);
    await syncPendingVetVisits();
    expect(mockServerTable('vet_visits').get('call')).toMatchObject({ channel: 'in_clinic', contacted_at: at });
  });

  it('refuses a channel the server would refuse and a time that is not an instant, writing nothing', async () => {
    await expect(updateVisitDetails('call', { channel: 'fax' as never })).rejects.toThrow();
    await expect(updateVisitDetails('call', { contactedAt: 'teatime' })).rejects.toThrow();
    expect(localRow('call')).toMatchObject({ channel: 'phone', synced: 1 });
  });

  it('clearing the time writes NULL: the record holds the day only', async () => {
    mockLocal.db!.prepare(`UPDATE vet_visits SET contacted_at = '2026-11-09T21:40:00.000Z' WHERE id = 'call'`).run();
    await updateVisitDetails('call', { contactedAt: null });
    expect(localRow('call').contacted_at).toBeNull();
  });
});

// CUL-2842: Home's warnings rebuild when a visit's channel or deletion LANDS. Since PR-09 the
// server refuses a "Talked about it" answer on a visit that is not an exam or is deleted, but only
// a Signal rebuild carries that refusal to Home. Judged against the server's prior row, so the
// case PR-09 exists for (the answer written on another phone, none of it held here) still rebuilds.
describe('a corrected visit rebuilds its pet\'s warnings when it lands (CUL-2842)', () => {
  /** The server's row for a visit this phone pulled synced, and the answer only the server holds. */
  function seedSyncedExam(id: string, petId = PET): void {
    seedVisit({ id, pet_id: petId, visited_at: '2026-11-09', synced: 1 });
    mockServerTable('vet_visits').set(id, { ...localRow(id) });
  }
  const regenPets = () => mockRegen.mock.calls.map((c) => c[0]);

  it('the far phone: an exam corrected to a call, with no answers on this phone, rebuilds that pet', async () => {
    seedSyncedExam('far');
    // The answer that keeps Home quiet lives on the server only: this phone holds none.
    expect(mockLocal.db!.prepare('SELECT COUNT(*) AS n FROM care_acknowledgements').get()).toEqual({ n: 0 });
    await updateVisitDetails('far', { channel: 'phone' });
    await syncPendingVetVisits();
    expect(mockServerTable('vet_visits').get('far')).toMatchObject({ channel: 'phone' });
    expect(regenPets()).toEqual([PET]);
  });

  it('a deleted visit rebuilds its pet', async () => {
    seedSyncedExam('gone');
    mockLocal.db!.prepare(
      `UPDATE vet_visits SET deleted_at = '2026-11-14T12:00:00.000Z', updated_at = '2026-11-14T12:00:00.000Z', synced = 0 WHERE id = 'gone'`,
    ).run();
    await syncPendingVetVisits();
    expect(regenPets()).toEqual([PET]);
  });

  it('a call corrected back to an exam rebuilds too: the answer on it counts again', async () => {
    seedVisit({ id: 'back', visited_at: '2026-11-09', channel: 'phone', synced: 1 });
    mockServerTable('vet_visits').set('back', { ...localRow('back') });
    await updateVisitDetails('back', { channel: 'in_clinic' });
    await syncPendingVetVisits();
    expect(regenPets()).toEqual([PET]);
  });

  it('only the pet whose visit moved: a notes edit on another pet\'s visit beside it spends nothing', async () => {
    seedSyncedExam('moved', PET);
    seedSyncedExam('notes', OTHER_PET);
    await updateVisitDetails('moved', { channel: 'text' });
    await updateVisitDetails('notes', { notes: 'ears look better' });
    await syncPendingVetVisits();
    expect(regenPets()).toEqual([PET]);
  });

  it('the same deletion spelled two ways is not a move (C-40): presence, never the text', async () => {
    seedVisit({ id: 'tomb', visited_at: '2026-11-09', deleted_at: '2026-11-14T12:00:00.000Z', synced: 0, notes: 'x' });
    mockServerTable('vet_visits').set('tomb', { ...localRow('tomb'), deleted_at: '2026-11-14T12:00:00+00:00' });
    await syncPendingVetVisits();
    expect(regenPets()).toEqual([]);
  });

  it('a new visit arms nothing: no answer can name it on the server until it lands', async () => {
    await logVetVisit({ petId: PET, visitedAt: '2026-11-09', channel: 'phone', contactedAt: new Date(2026, 10, 9, 9, 0).toISOString() });
    await syncPendingVetVisits();
    expect(mockServer.upserts).toHaveLength(1);
    expect(regenPets()).toEqual([]);
  });

  it('when the prior read fails, every pet whose landed visit SENT a channel or delete rebuilds (the louder of the two)', async () => {
    seedSyncedExam('corrected', PET);
    seedSyncedExam('notes-only', OTHER_PET);
    await updateVisitDetails('corrected', { channel: 'phone' });
    await updateVisitDetails('notes-only', { notes: 'fine' });
    mockServer.readFails.add('vet_visits');
    await syncPendingVetVisits();
    expect(mockServerTable('vet_visits').get('corrected')).toMatchObject({ channel: 'phone' });
    expect(mockServerTable('vet_visits').get('notes-only')).toMatchObject({ notes: 'fine', channel: 'in_clinic' });
    // CUL-2843: the notes edit sent neither guarded column, so it cannot have moved a care fact,
    // read or no read. Only the correction rebuilds.
    expect(regenPets()).toEqual([PET]);
  });

  it('a call corrected to a text moves nothing the care read asks (exam-ness), so it spends nothing', async () => {
    seedVisit({ id: 'call', visited_at: '2026-11-09', channel: 'phone', synced: 1 });
    mockServerTable('vet_visits').set('call', { ...localRow('call') });
    await updateVisitDetails('call', { channel: 'text' });
    await syncPendingVetVisits();
    expect(mockServerTable('vet_visits').get('call')).toMatchObject({ channel: 'text' });
    expect(regenPets()).toEqual([]);
  });

  // Adversarial pass 1: the push commits and its response is lost, so the drain arms nothing and
  // the next cycle's prior read already shows the call. The drain can never rebuild it again;
  // the Signal's own backstop (`visitMovedNearBuild`, asked by landedReadRebuildKey) does.
  it('committed but the response lost: the drain cannot rebuild, and the backstop finds the visit', async () => {
    seedSyncedExam('lost');
    const builtBefore = new Date(Date.now() - 60 * 60_000).toISOString();
    await updateVisitDetails('lost', { channel: 'phone' });
    mockServer.upsertLosesResponse.add('vet_visits');
    await syncPendingVetVisits();
    expect(mockServerTable('vet_visits').get('lost')).toMatchObject({ channel: 'phone' });
    mockServer.upsertLosesResponse.clear();
    await syncPendingVetVisits(); // the retry lands; the server already said phone
    expect(regenPets()).toEqual([]);
    // A Signal built an hour ago never saw the call: the backstop names it.
    expect(await visitMovedNearBuild(PET, builtBefore, 120_000)).toMatchObject({ afterBuild: true });
  });

  it('the backstop: only a visit that stopped being an exam or was deleted, never an exam, never one long before the build', async () => {
    const built = '2026-11-14T12:00:00.000Z';
    seedVisit({ id: 'exam', visited_at: '2026-11-13', updated_at: '2026-11-14T13:00:00.000Z' });
    expect(await visitMovedNearBuild(PET, built, 120_000)).toBeNull();
    seedVisit({ id: 'old-call', visited_at: '2026-11-01', channel: 'phone', updated_at: '2026-11-02T13:00:00.000Z' });
    expect(await visitMovedNearBuild(PET, built, 120_000)).toBeNull();
    // Inside the margin before the build, spelled the server's way (C-40): counted, not after.
    seedVisit({ id: 'race', visited_at: '2026-11-14', channel: 'text', updated_at: '2026-11-14T11:59:30+00:00' });
    expect(await visitMovedNearBuild(PET, built, 120_000)).toEqual({ updatedAt: '2026-11-14T11:59:30+00:00', afterBuild: false });
    seedVisit({ id: 'gone', visited_at: '2026-11-10', deleted_at: '2026-11-14T12:30:00.000Z', updated_at: '2026-11-14T12:30:00.000Z' });
    expect(await visitMovedNearBuild(PET, built, 120_000)).toEqual({ updatedAt: '2026-11-14T12:30:00.000Z', afterBuild: true });
    expect(await visitMovedNearBuild(OTHER_PET, built, 120_000)).toBeNull();
  });

  // CUL-2844: a build slower than the margin. The row carries the instant generate-signal took
  // before its first read, so a correction landing early in the build is after it. Against the old
  // end-of-build stamp the same correction sat more than the margin before it and was never rebuilt.
  it('a visit corrected early in a build slower than LANDED_READ_RACE_MS is after the start stamp (CUL-2844)', async () => {
    const { LANDED_READ_RACE_MS } = jest.requireActual('./signal') as typeof import('./signal');
    const startMs = Date.parse('2026-11-14T12:00:00.000Z');
    const buildMs = LANDED_READ_RACE_MS + 180_000;
    const landedMs = startMs + 30_000;
    seedVisit({ id: 'slow', visited_at: '2026-11-14', channel: 'phone', updated_at: new Date(landedMs).toISOString() });
    expect(await visitMovedNearBuild(PET, new Date(startMs).toISOString(), LANDED_READ_RACE_MS)).toEqual({
      updatedAt: '2026-11-14T12:00:30.000Z',
      afterBuild: true,
    });
    expect(buildMs - (landedMs - startMs)).toBeGreaterThan(LANDED_READ_RACE_MS);
    expect(await visitMovedNearBuild(PET, new Date(startMs + buildMs).toISOString(), LANDED_READ_RACE_MS)).toBeNull();
  });

  it('pass 2 (B4): pulling a visit corrected elsewhere nudges Home to re-check; an exam pulled does not', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { useSyncStore } = require('../store/syncStore') as typeof import('../store/syncStore');
    const tick = () => useSyncStore.getState().signalTick;
    const remote = (id: string, channel: string) => ({
      id, pet_id: PET, visited_at: '2026-11-09', clinic_name: null, vet_name: null, reason: null, notes: null,
      next_visit_at: null, deleted_at: null, channel, contacted_at: null,
      created_at: '2026-11-09T21:41:00+00:00', updated_at: '2026-11-15T09:00:00+00:00',
    });
    mockServerTable('vet_visits').set('exam-only', remote('exam-only', 'in_clinic'));
    let before = tick();
    await hydrateFromCloud();
    expect(tick()).toBe(before);
    mockServerTable('vet_visits').set('far-call', { ...remote('far-call', 'phone'), updated_at: '2026-11-15T10:00:00+00:00' });
    before = tick();
    await hydrateFromCloud();
    expect(tick()).toBeGreaterThan(before);
  });

  it('a correction that did not land arms nothing, and rebuilds on the retry that lands', async () => {
    seedSyncedExam('retry');
    await updateVisitDetails('retry', { channel: 'email' });
    mockServer.upsertFails.add('vet_visits');
    await syncPendingVetVisits();
    expect(regenPets()).toEqual([]);
    mockServer.upsertFails.clear();
    await syncPendingVetVisits();
    expect(regenPets()).toEqual([PET]);
  });
});

// CUL-2843 (PM ruling A): a visit's push sends `channel` (with its time) and `deleted_at` only when
// THIS phone changed them, so a second phone's stale whole-row save cannot undo a correction to a
// call or a delete. This suite's local database is phone B; phone A is the server row it has not
// pulled yet (A's push already landed there). Every other column stays whole-row last-write-wins.
describe('a stale second phone cannot undo a correction or a delete (CUL-2843)', () => {
  const sentRows = () => mockServer.upserts.filter((u) => u.table === 'vet_visits').flatMap((u) => u.rows);
  const flags = (id: string) => {
    const r = localRow(id);
    return { channel_dirty: r.channel_dirty, deleted_dirty: r.deleted_dirty };
  };
  /** Phone B pulled the visit as an exam; phone A has since changed the server's row. */
  function staleOnB(id: string, onA: Row): void {
    seedVisit({ id, visited_at: '2026-11-09', synced: 1 });
    mockServerTable('vet_visits').set(id, {
      ...localRow(id), synced: undefined, channel_dirty: undefined, deleted_dirty: undefined,
      updated_at: '2026-11-14T09:00:00.000Z', ...onA,
    });
  }

  it('A corrects to a call; B, still holding the exam, edits the notes: the server keeps the call and takes the notes', async () => {
    staleOnB('v1', { channel: 'phone', contacted_at: '2026-11-09T21:40:00.000Z' });
    expect(flags('v1')).toEqual({ channel_dirty: 0, deleted_dirty: 0 });
    await updateVisitDetails('v1', { notes: 'ears look better' });
    expect(flags('v1')).toEqual({ channel_dirty: 0, deleted_dirty: 0 }); // a notes edit claims nothing

    await syncPendingVetVisits();
    const [sent] = sentRows();
    expect(sent).toMatchObject({ id: 'v1', notes: 'ears look better' });
    expect(sent).not.toHaveProperty('channel');
    expect(sent).not.toHaveProperty('contacted_at');
    expect(sent).not.toHaveProperty('deleted_at');
    expect(mockServerTable('vet_visits').get('v1')).toMatchObject({
      channel: 'phone', contacted_at: '2026-11-09T21:40:00.000Z', notes: 'ears look better',
    });
    // B learns the call at once (the value read before the push), and is no longer queued.
    expect(localRow('v1')).toMatchObject({
      channel: 'phone', contacted_at: '2026-11-09T21:40:00.000Z', synced: 1, notes: 'ears look better',
    });
    // Nothing B sent moved a care fact, so B spends nothing on a rebuild (A's own landing did).
    expect(mockRegen).not.toHaveBeenCalled();
    // And B's exam readers stop anchoring on a call the server holds.
    expect(await readLatestVisitBefore(getDb(), PET, TODAY)).toBeNull();
  });

  it('A deletes the visit; B\'s stale notes edit leaves it deleted on the server and on B', async () => {
    staleOnB('v2', { deleted_at: '2026-11-14T09:00:00+00:00' });
    await updateVisitDetails('v2', { notes: 'a stale edit' });
    await syncPendingVetVisits();
    // CUL-2826 (CV-10.7): the server's tombstone, read before the push, wins outright: the stale
    // edit is dropped and never sent (the owner is told; lib/syncVisitDelete.test.ts).
    expect(sentRows()).toEqual([]);
    expect(mockServerTable('vet_visits').get('v2')).toMatchObject({ deleted_at: '2026-11-14T09:00:00+00:00' });
    expect(localRow('v2')).toMatchObject({ deleted_at: '2026-11-14T09:00:00+00:00', synced: 1 });
  });

  it('a real channel change still travels, and its flag clears once that version lands', async () => {
    staleOnB('v3', {});
    await updateVisitDetails('v3', { channel: 'text', contactedAt: new Date(2026, 10, 9, 9, 0).toISOString() });
    expect(flags('v3')).toEqual({ channel_dirty: 1, deleted_dirty: 0 });
    await syncPendingVetVisits();
    expect(sentRows()[0]).toMatchObject({ channel: 'text' });
    expect(sentRows()[0]).not.toHaveProperty('deleted_at');
    expect(mockServerTable('vet_visits').get('v3')).toMatchObject({ channel: 'text' });
    expect(localRow('v3')).toMatchObject({ synced: 1, channel_dirty: 0, deleted_dirty: 0 });
  });

  it('a delete this phone made travels (the tombstone and the un-delete both)', async () => {
    staleOnB('v4', {});
    mockLocal.db!.prepare(
      `UPDATE vet_visits SET deleted_at = '2026-11-15T10:00:00.000Z', updated_at = '2026-11-15T10:00:00.000Z',
         synced = 0, sync_attempts = 0, sync_error = NULL WHERE id = 'v4'`,
    ).run();
    expect(flags('v4')).toEqual({ channel_dirty: 0, deleted_dirty: 1 });
    await syncPendingVetVisits();
    expect(sentRows()[0]).toMatchObject({ deleted_at: '2026-11-15T10:00:00.000Z' });
    expect(sentRows()[0]).not.toHaveProperty('channel');
    expect(mockServerTable('vet_visits').get('v4')).toMatchObject({ deleted_at: '2026-11-15T10:00:00.000Z' });
  });

  it('a channel changed while the push is in flight keeps its flag and travels next cycle', async () => {
    staleOnB('v5', {});
    await updateVisitDetails('v5', { channel: 'phone' });
    mockServer.beforeLand = () => {
      mockServer.beforeLand = null;
      // The owner corrects it again before the first push answers.
      mockLocal.db!.prepare(
        `UPDATE vet_visits SET channel = 'email', updated_at = '2026-11-20T08:00:00.000Z',
           synced = 0, sync_attempts = 0, sync_error = NULL WHERE id = 'v5'`,
      ).run();
    };
    await syncPendingVetVisits();
    expect(localRow('v5')).toMatchObject({ channel: 'email', synced: 0, channel_dirty: 1 });
    await syncPendingVetVisits();
    expect(mockServerTable('vet_visits').get('v5')).toMatchObject({ channel: 'email' });
    expect(localRow('v5')).toMatchObject({ channel: 'email', synced: 1, channel_dirty: 0 });
  });

  it('a correction already delivered is not re-sent over a later one when a notes edit rode the push (pass 1, b)', async () => {
    staleOnB('v9', {});
    await updateVisitDetails('v9', { channel: 'phone' });
    mockServer.beforeLand = () => {
      mockServer.beforeLand = null;
      // The owner types a note while the correction is in flight: the version moves.
      mockLocal.db!.prepare(
        `UPDATE vet_visits SET notes = 'typing', updated_at = '2026-11-20T08:00:00.000Z',
           synced = 0, sync_attempts = 0, sync_error = NULL WHERE id = 'v9'`,
      ).run();
    };
    await syncPendingVetVisits();
    // The call landed, so the flag is spent even though the row is still queued for the note.
    expect(localRow('v9')).toMatchObject({ channel: 'phone', synced: 0, channel_dirty: 0 });
    // Another phone corrects it back to an exam before this phone's next push.
    mockServerTable('vet_visits').set('v9', { ...mockServerTable('vet_visits').get('v9'), channel: 'in_clinic' });
    mockServer.upserts.length = 0;
    await syncPendingVetVisits();
    expect(sentRows()[0]).not.toHaveProperty('channel');
    expect(mockServerTable('vet_visits').get('v9')).toMatchObject({ channel: 'in_clinic', notes: 'typing' });
  });

  it('a pulled time re-saved in this phone\'s spelling is not a change (pass 1, a; C-40)', async () => {
    // Pulled as a call with PostgREST's `+00:00`; another phone has since made it an exam.
    seedVisit({ id: 'v10', visited_at: '2026-11-09', channel: 'phone', contacted_at: '2026-11-09T21:40:00+00:00', synced: 1 });
    mockServerTable('vet_visits').set('v10', {
      ...localRow('v10'), synced: undefined, channel_dirty: undefined, deleted_dirty: undefined,
      channel: 'in_clinic', contacted_at: null, updated_at: '2026-11-14T09:00:00.000Z',
    });
    // The contact Edit sheet passes the stored time back unchanged, beside the clinic it edits.
    await updateVisitDetails('v10', { clinicName: 'Riverside', contactedAt: '2026-11-09T21:40:00+00:00' });
    expect(localRow('v10').contacted_at).toBe('2026-11-09T21:40:00.000Z'); // respelled
    expect(flags('v10')).toEqual({ channel_dirty: 0, deleted_dirty: 0 });
    await syncPendingVetVisits();
    expect(mockServerTable('vet_visits').get('v10')).toMatchObject({ channel: 'in_clinic', clinic_name: 'Riverside' });
    // A real change of time still counts.
    await updateVisitDetails('v10', { contactedAt: '2026-11-09T22:00:00.000Z' });
    expect(flags('v10').channel_dirty).toBe(1);
  });

  it('a mixed queue goes in one batch per key set: no row is ever sent a channel or delete it left out', async () => {
    staleOnB('stale', { channel: 'phone' });
    staleOnB('fixed', {});
    await updateVisitDetails('stale', { notes: 'n' });
    await updateVisitDetails('fixed', { channel: 'text' });
    await logVetVisit({ petId: PET, visitedAt: '2026-11-16', channel: 'email', newId: () => 'fresh' });
    await syncPendingVetVisits();
    const batches = mockServer.upserts.filter((u) => u.table === 'vet_visits');
    for (const b of batches) {
      const keys = b.rows.map((r) => Object.keys(r).sort().join(','));
      expect(new Set(keys).size).toBe(1);
    }
    // CUL-2931: 'fresh' no longer sends a NULL deleted_at, so it has the key set 'fixed' has.
    expect(batches.map((b) => b.rows.map((r) => r.id))).toEqual([['stale'], ['fixed', 'fresh']]);
    expect(mockServerTable('vet_visits').get('stale')).toMatchObject({ channel: 'phone', notes: 'n' });
    expect(mockServerTable('vet_visits').get('fixed')).toMatchObject({ channel: 'text' });
    expect(mockServerTable('vet_visits').get('fresh')).toMatchObject({ channel: 'email' });
  });

  it('the server read fails: a channel this phone did not change is still never sent on a guess', async () => {
    staleOnB('v6', { channel: 'phone' });
    await updateVisitDetails('v6', { notes: 'n' });
    mockServer.readFails.add('vet_visits');
    await syncPendingVetVisits();
    expect(sentRows()[0]).not.toHaveProperty('channel');
    expect(mockServerTable('vet_visits').get('v6')).toMatchObject({ channel: 'phone', notes: 'n' });
  });

  it('a new call logged while the server read fails still lands as a call, never the default exam', async () => {
    // Only the insert trigger knows this row is wholly this phone's: no read says it is new.
    const id = await logVetVisit({ petId: PET, visitedAt: '2026-11-09', channel: 'phone' });
    expect(flags(id)).toEqual({ channel_dirty: 1, deleted_dirty: 1 });
    mockServer.readFails.add('vet_visits');
    await syncPendingVetVisits();
    expect(mockServerTable('vet_visits').get(id)).toMatchObject({ channel: 'phone' });
  });

  it('a row the server does not hold sends its channel even unflagged (an insert takes the default)', async () => {
    // A queued row whose flag was never set (the upgrade's backfill lost): new on the server.
    seedVisit({ id: 'v7', visited_at: '2026-11-09', channel: 'phone', synced: 0 });
    mockLocal.db!.prepare(`UPDATE vet_visits SET channel_dirty = 0, deleted_dirty = 0 WHERE id = 'v7'`).run();
    await syncPendingVetVisits();
    expect(mockServerTable('vet_visits').get('v7')).toMatchObject({ channel: 'phone' });
  });

  it('only an owner write sets a flag: hydrate and its fill never do, and a pull zeroes them', async () => {
    mockServerTable('vet_visits').set('srv', {
      id: 'srv', pet_id: PET, visited_at: '2026-11-09', clinic_name: null, vet_name: null, reason: null,
      notes: null, next_visit_at: null, deleted_at: null, channel: 'phone', contacted_at: null,
      created_at: '2026-11-09T21:41:00.000Z', updated_at: '2026-11-09T21:41:00.000Z',
    });
    await hydrateFromCloud();
    expect(localRow('srv')).toMatchObject({ synced: 1, channel_dirty: 0, deleted_dirty: 0 });
    // A flag left set on a synced row (its clear failed) is zeroed by the next pull of a newer row.
    mockLocal.db!.prepare(`UPDATE vet_visits SET channel_dirty = 1 WHERE id = 'srv'`).run();
    mockServerTable('vet_visits').set('srv', {
      ...mockServerTable('vet_visits').get('srv'), channel: 'text', updated_at: '2026-11-10T08:00:00.000Z',
    });
    await hydrateFromCloud();
    expect(localRow('srv')).toMatchObject({ channel: 'text', channel_dirty: 0 });
  });

  it('the upgrade marks every row still queued as dirty, once, and never a synced one', async () => {
    const db = mockLocal.db!;
    for (const t of ['trg_vet_visits_dirty_insert', 'trg_vet_visits_dirty_channel', 'trg_vet_visits_dirty_deleted']) {
      db.exec(`DROP TRIGGER ${t}`);
    }
    db.exec('ALTER TABLE vet_visits DROP COLUMN channel_dirty');
    db.exec('ALTER TABLE vet_visits DROP COLUMN deleted_dirty');
    seedVisit({ id: 'queued', visited_at: '2026-11-09', channel: 'phone', synced: 0 });
    seedVisit({ id: 'pulled', visited_at: '2026-11-10', synced: 1 });
    await initDb();
    expect(flags('queued')).toEqual({ channel_dirty: 1, deleted_dirty: 1 });
    expect(flags('pulled')).toEqual({ channel_dirty: 0, deleted_dirty: 0 });
    // A second launch adds nothing and re-marks nothing.
    db.exec(`UPDATE vet_visits SET channel_dirty = 0, deleted_dirty = 0 WHERE id = 'queued'`);
    await initDb();
    expect(flags('queued')).toEqual({ channel_dirty: 0, deleted_dirty: 0 });
    // And the triggers exist again after the launch.
    await updateVisitDetails('pulled', { channel: 'email' });
    expect(flags('pulled')).toEqual({ channel_dirty: 1, deleted_dirty: 0 });
  });

  it('the install is retried until it lands: a launch that died after the columns re-marks the queue', async () => {
    const db = mockLocal.db!;
    for (const t of ['trg_vet_visits_dirty_insert', 'trg_vet_visits_dirty_channel', 'trg_vet_visits_dirty_deleted']) {
      db.exec(`DROP TRIGGER ${t}`);
    }
    // The columns were added on the launch that died; the triggers and the marking never ran.
    seedVisit({ id: 'queued', visited_at: '2026-11-09', channel: 'phone', synced: 0 });
    expect(flags('queued')).toEqual({ channel_dirty: 0, deleted_dirty: 0 });
    await initDb(); // adds no column this time
    expect(flags('queued')).toEqual({ channel_dirty: 1, deleted_dirty: 1 });
  });

  it('a phone whose column upgrade failed keeps writing visits and pushes whole rows', async () => {
    const db = mockLocal.db!;
    for (const t of ['trg_vet_visits_dirty_insert', 'trg_vet_visits_dirty_channel', 'trg_vet_visits_dirty_deleted']) {
      db.exec(`DROP TRIGGER ${t}`);
    }
    db.exec('ALTER TABLE vet_visits DROP COLUMN channel_dirty');
    db.exec('ALTER TABLE vet_visits DROP COLUMN deleted_dirty');
    await installVisitDirtyFlags(getDb());
    expect(db.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'
      AND name LIKE 'trg_vet_visits_dirty_%'`).get()).toEqual({ n: 0 });
    staleOnB('v8', {});
    await updateVisitDetails('v8', { channel: 'phone' }); // no "no such column"
    await syncPendingVetVisits();
    // Whole rows, less the one value no push sends (CUL-2931): a NULL deleted_at, which over a
    // row deleted elsewhere would restore it.
    expect(sentRows()[0]).toMatchObject({ channel: 'phone', notes: null, clinic_name: 'Riverside' });
    expect(sentRows()[0]).not.toHaveProperty('deleted_at');
  });

  const dropTriggers = () => {
    for (const t of ['trg_vet_visits_dirty_insert', 'trg_vet_visits_dirty_channel', 'trg_vet_visits_dirty_deleted']) {
      mockLocal.db!.exec(`DROP TRIGGER IF EXISTS ${t}`);
    }
  };

  it('triggers missing with both columns present: a correction still travels, never copied back (pass 2, T)', async () => {
    dropTriggers(); // the install threw on this launch
    staleOnB('v11', {});
    await updateVisitDetails('v11', { channel: 'phone' });
    expect(flags('v11').channel_dirty).toBe(0); // nothing writes the flag
    await syncPendingVetVisits();
    expect(sentRows()[0]).toMatchObject({ channel: 'phone' });
    expect(mockServerTable('vet_visits').get('v11')).toMatchObject({ channel: 'phone' });
    expect(localRow('v11')).toMatchObject({ channel: 'phone', synced: 1 });
  });

  it('a half-failed upgrade (one flag column) pushes whole rows: the correction travels (pass 2, H)', async () => {
    dropTriggers();
    mockLocal.db!.exec('ALTER TABLE vet_visits DROP COLUMN deleted_dirty');
    await installVisitDirtyFlags(getDb()); // refuses: a column is missing
    staleOnB('v12', {});
    await updateVisitDetails('v12', { channel: 'phone' });
    await syncPendingVetVisits();
    expect(mockServerTable('vet_visits').get('v12')).toMatchObject({ channel: 'phone' });
    expect(localRow('v12')).toMatchObject({ channel: 'phone' });
  });

  it('a partial trigger set is completed without re-claiming the queue (pass 2 residual)', async () => {
    staleOnB('v13', {});
    await updateVisitDetails('v13', { notes: 'n' }); // queued, nothing of this phone's to claim
    mockLocal.db!.exec('DROP TRIGGER trg_vet_visits_dirty_deleted');
    await installVisitDirtyFlags(getDb());
    expect(flags('v13')).toEqual({ channel_dirty: 0, deleted_dirty: 0 });
    expect(mockLocal.db!.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'
      AND name LIKE 'trg_vet_visits_dirty_%'`).get()).toEqual({ n: 3 });
  });

  it('a time re-spelled while the correction is in flight still spends the flag (pass 2, S; C-40)', async () => {
    // Pulled as a call with PostgREST's `+00:00`.
    seedVisit({ id: 'v14', visited_at: '2026-11-09', channel: 'phone', contacted_at: '2026-11-09T21:40:00+00:00', synced: 1 });
    mockServerTable('vet_visits').set('v14', {
      ...localRow('v14'), synced: undefined, channel_dirty: undefined, deleted_dirty: undefined,
    });
    await updateVisitDetails('v14', { channel: 'in_clinic' }); // the time keeps its spelling
    mockServer.beforeLand = () => {
      mockServer.beforeLand = null;
      // The Edit sheet saves the clinic and hands the stored time back, which updateVisitDetails
      // writes respelled `.000Z` (the hook is synchronous, so its statement is written here).
      mockLocal.db!.prepare(
        `UPDATE vet_visits SET clinic_name = 'Riverside', contacted_at = '2026-11-09T21:40:00.000Z',
           updated_at = '2026-11-20T08:00:00.000Z', synced = 0, sync_attempts = 0, sync_error = NULL
         WHERE id = 'v14'`,
      ).run();
    };
    await syncPendingVetVisits();
    expect(localRow('v14')).toMatchObject({ contacted_at: '2026-11-09T21:40:00.000Z', synced: 0, channel_dirty: 0 });
    // Another phone makes it a call again; this phone's next push must not send the exam back.
    mockServerTable('vet_visits').set('v14', { ...mockServerTable('vet_visits').get('v14'), channel: 'phone' });
    mockServer.upserts.length = 0;
    await syncPendingVetVisits();
    expect(sentRows()[0]).not.toHaveProperty('channel');
    expect(mockServerTable('vet_visits').get('v14')).toMatchObject({ channel: 'phone', clinic_name: 'Riverside' });
  });

  // Refactor-safety, green before and after by design: for one phone the server row is the whole
  // local row, exactly what the whole-row push produced. The insert carries every column (new on
  // the server), and the edit after it leaves out only columns the server already holds unchanged.
  it('flag off, one phone: a log then a notes edit still round-trips the whole row to the server', async () => {
    // A flag-off build writes only 'in_clinic' and never deletes, so its row carries every
    // column on its insert, and the edit after it changes only what the owner typed.
    const id = await logVetVisit({ petId: PET, visitedAt: '2026-09-18', clinicName: 'Riverside', now: NOV_14 });
    await syncPendingVetVisits();
    await updateVisitDetails(id, { notes: 'ears look better', reason: 'GI' });
    await syncPendingVetVisits();
    const local = localRow(id);
    const wholeRow = Object.fromEntries(
      ['id', 'pet_id', 'visited_at', 'clinic_name', 'vet_name', 'reason', 'notes', 'next_visit_at',
        'deleted_at', 'channel', 'contacted_at', 'created_at', 'updated_at'].map((c) => [c, local[c]]),
    );
    expect(wholeRow).toMatchObject({ channel: 'in_clinic', notes: 'ears look better' }); // non-vacuous
    expect(mockServerTable('vet_visits').get(id)).toEqual(wholeRow);
  });
});

// CUL-2846 (adversarial pass 1, B1): the visits drain owes a FRESH rebuild token before its push.
// No rebuild flushes this queue, so a rebuild already running under the pet's earlier token (a
// meal logged a moment before) must not be able to settle a correction it never read.
describe('a visit push owes its own rebuild, which a rebuild already running cannot settle (CUL-2846)', () => {
  const owed = () =>
    (mockLocal.db!.prepare(`SELECT token FROM signal_unseen_writes WHERE pet_id = ?`).get(PET) as { token: string } | undefined)?.token ?? null;
  function seedSyncedExam(id: string): void {
    seedVisit({ id, pet_id: PET, visited_at: '2026-11-09', synced: 1 });
    mockServerTable('vet_visits').set(id, { ...localRow(id) });
  }

  it('a rebuild that captured the earlier token settles it, and the corrected visit stays owed', async () => {
    const { markSignalUnseen, clearSignalUnseen } = jest.requireActual('./signalUnseen') as typeof import('./signalUnseen');
    seedSyncedExam('mid');
    await markSignalUnseen(PET); // the meal's write; rebuild R captures this token
    const captured = owed() as string;
    await updateVisitDetails('mid', { channel: 'phone' });
    await syncPendingVetVisits(); // lands while R reads
    await clearSignalUnseen(PET, captured); // R succeeds
    expect(owed()).not.toBeNull();
  });

  it('a retry of a push whose response was lost re-arms nothing, so it nudges Home to find the debt', async () => {
    const { useSyncStore } = jest.requireActual('../store/syncStore') as typeof import('../store/syncStore');
    seedSyncedExam('lost');
    await updateVisitDetails('lost', { channel: 'phone' });
    mockServer.upsertLosesResponse.add('vet_visits');
    await syncPendingVetVisits(); // committed on the server; this phone still holds it unsent
    mockServer.upsertLosesResponse.clear();
    mockRegen.mockClear();
    const tick = useSyncStore.getState().signalTick;
    await syncPendingVetVisits(); // the server already shows the call: no care fact moved
    expect(mockRegen).not.toHaveBeenCalled();
    expect(owed()).not.toBeNull();
    expect(useSyncStore.getState().signalTick).toBeGreaterThan(tick);
  });

  it('pass 2: while the push runs no rebuild may settle a debt, and a landed correction owes a fresh token before it ends', async () => {
    const { visitPushInFlight } = jest.requireActual('./signalUnseen') as typeof import('./signalUnseen');
    seedSyncedExam('race');
    await updateVisitDetails('race', { channel: 'phone' });
    let pushingAtLanding: boolean | null = null;
    let tokenAtLanding: string | null = null;
    mockServer.beforeLand = (table) => {
      if (table !== 'vet_visits') return;
      pushingAtLanding = visitPushInFlight();
      tokenAtLanding = owed();
    };
    await syncPendingVetVisits();
    expect(pushingAtLanding).toBe(true);
    expect(tokenAtLanding).not.toBeNull(); // owed before it went
    expect(owed()).not.toBe(tokenAtLanding); // a rebuild holding the pre-push token cannot settle this one
    expect(visitPushInFlight()).toBe(false);
  });

  it('pass 2 (CUL-2845’s class): a push that keeps failing keeps one token, so it mints no new rebuild each cycle', async () => {
    seedSyncedExam('stuck');
    await updateVisitDetails('stuck', { channel: 'phone' });
    mockServer.upsertFails.add('vet_visits');
    await syncPendingVetVisits();
    const first = owed();
    await syncPendingVetVisits();
    expect(first).not.toBeNull();
    expect(owed()).toBe(first);
  });

  it('an exam whose channel did not move owes nothing', async () => {
    seedSyncedExam('notes-only');
    await updateVisitDetails('notes-only', { notes: 'ears look better' });
    await syncPendingVetVisits();
    expect(owed()).toBeNull();
  });
});

// CUL-2931 (row 03 of "the visit can be corrected", CV-03.2, CV-03.3, CV-03.5): a visit logged
// with no booking holds its questions in `vet_visits.questions` (migration 124). Driven through
// the production push and hydrate over the same real local database as the suites above.
// No app code writes the column until row 04, so each case sets it the way that writer will:
// a local UPDATE that moves `updated_at` and re-queues the row.
describe('a visit\'s own questions sync both ways (CUL-2931)', () => {
  const sentRows = () => mockServer.upserts.filter((u) => u.table === 'vet_visits').flatMap((u) => u.rows);
  const QUESTIONS = [
    { id: 'q1', text: 'Is the itching the food?', source: 'owner', source_ref: null, asked_at: '2026-11-14T17:05:00.000Z', answer: 'Too early to say. Recheck in "two weeks".' },
    { id: 'q2', text: 'Can she have the dental chews?', source: 'owner', source_ref: null, asked_at: null },
  ];
  /** A phone as a fresh install leaves it: the schema, the upgrades, the dirty-flag triggers. */
  async function freshPhone(): Promise<void> {
    mockLocal.db?.close();
    mockLocal.db = new DatabaseSync(':memory:');
    for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL]) {
      mockLocal.db.exec(sql);
    }
    await applyColumnUpgrades(async (sql) => mockLocal.db!.exec(sql));
    await installVisitDirtyFlags(getDb());
  }
  function writeQuestions(id: string, json: string | null, at = '2026-11-15T10:00:00.000Z'): void {
    mockLocal.db!.prepare(
      `UPDATE vet_visits SET questions = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL WHERE id = ?`,
    ).run(json, at, id);
  }
  /** The server's copy of a local row, as a push of it would have left it. */
  function landOnServer(id: string, over: Row = {}): void {
    mockServerTable('vet_visits').set(id, {
      ...localRow(id), synced: undefined, channel_dirty: undefined, deleted_dirty: undefined,
      sync_attempts: undefined, sync_error: undefined, questions: null, ...over,
    });
  }

  it('the local mirror carries questions on a fresh install and on an upgrading phone, which re-pulls', async () => {
    const cols = mockLocal.db!.prepare('PRAGMA table_info(vet_visits)').all() as { name: string; type: string; notnull: number; dflt_value: string | null }[];
    expect(cols.find((c) => c.name === 'questions')).toMatchObject({ type: 'TEXT', notnull: 0, dflt_value: null });

    const old = new DatabaseSync(':memory:');
    old.exec(`CREATE TABLE vet_visits (id TEXT PRIMARY KEY, pet_id TEXT NOT NULL, visited_at TEXT NOT NULL,
      clinic_name TEXT, vet_name TEXT, reason TEXT, notes TEXT, next_visit_at TEXT, deleted_at TEXT,
      created_at TEXT, updated_at TEXT, synced INTEGER NOT NULL DEFAULT 0, sync_attempts INTEGER NOT NULL DEFAULT 0, sync_error TEXT)`);
    const added = await applyColumnUpgrades(async (sql) => {
      if (/vet_visits/.test(sql)) old.exec(sql);
    });
    expect(added.filter((u) => u.table === 'vet_visits').map((u) => [u.column, u.rehydrate])).toEqual(
      expect.arrayContaining([['questions', true]]),
    );
    old.close();
  });

  it('CV-03.2 round trip: written on one phone, pushed, pulled on another, the same list', async () => {
    const id = await logVetVisit({ petId: PET, visitedAt: '2026-11-14', now: NOV_14 });
    writeQuestions(id, JSON.stringify(QUESTIONS));
    await syncPendingVetVisits();

    // The server receives the LIST, not its text: a string would fail jsonb_typeof = 'array'.
    expect(sentRows()).toHaveLength(1);
    expect(sentRows()[0].questions).toEqual(QUESTIONS);
    expect(mockServerTable('vet_visits').get(id)!.questions).toEqual(QUESTIONS);
    expect(localRow(id)).toMatchObject({ synced: 1 });
    const onA = parseAppointmentQuestions(localRow(id).questions as string);

    // Phone B: nothing local, the server as phone A left it.
    await freshPhone();
    await hydrateFromCloud();
    expect(localRow(id)).toMatchObject({ synced: 1 });
    const onB = parseAppointmentQuestions(localRow(id).questions as string);
    expect(onB).toEqual(onA);
    expect(onB).toEqual(QUESTIONS);

    // And back: B ticks the second question, A's copy on the server takes it.
    const ticked = onB.map((q) => (q.id === 'q2' ? { ...q, asked_at: '2026-11-16T09:00:00.000Z' } : q));
    writeQuestions(id, JSON.stringify(ticked), '2026-11-16T09:00:00.000Z');
    await syncPendingVetVisits();
    expect(mockServerTable('vet_visits').get(id)!.questions).toEqual(ticked);
  });

  it('a phone that holds no list never sends one: its stale notes edit leaves another phone\'s questions', async () => {
    // Phone B pulled the visit before the column existed here (NULL); phone A has since asked.
    seedVisit({ id: 'b1', visited_at: '2026-11-09', synced: 1 });
    landOnServer('b1', { questions: QUESTIONS, updated_at: '2026-11-14T09:00:00.000Z' });
    expect(localRow('b1').questions).toBeNull();

    await updateVisitDetails('b1', { notes: 'ears look better' });
    await syncPendingVetVisits();
    expect(sentRows()[0]).toMatchObject({ id: 'b1', notes: 'ears look better' });
    expect(sentRows()[0]).not.toHaveProperty('questions');
    expect(mockServerTable('vet_visits').get('b1')).toMatchObject({ questions: QUESTIONS, notes: 'ears look better' });

    // The next pull returns the row at the version B now holds; the fill still learns the list.
    await hydrateFromCloud();
    expect(parseAppointmentQuestions(localRow('b1').questions as string)).toEqual(QUESTIONS);
    expect(localRow('b1')).toMatchObject({ synced: 1, notes: 'ears look better' });
  });

  it('the fill never touches an unpushed edit, and never stamps a NULL over a list', async () => {
    seedVisit({ id: 'f1', visited_at: '2026-11-09', synced: 1 });
    landOnServer('f1', { questions: QUESTIONS });
    writeQuestions('f1', JSON.stringify([QUESTIONS[1]]));
    mockServer.upsertFails.add('vet_visits'); // offline: the edit stays queued through the pull
    await hydrateFromCloud();
    expect(parseAppointmentQuestions(localRow('f1').questions as string)).toEqual([QUESTIONS[1]]);
    expect(localRow('f1')).toMatchObject({ synced: 0 });

    // A synced row holding a list, against a server row at the same version holding none.
    seedVisit({ id: 'f2', visited_at: '2026-11-08', synced: 1, questions: JSON.stringify(QUESTIONS) });
    landOnServer('f2', { questions: null });
    await hydrateFromCloud();
    expect(parseAppointmentQuestions(localRow('f2').questions as string)).toEqual(QUESTIONS);
  });

  it('an emptied list travels as an empty list, so removing the last question reaches the server', async () => {
    seedVisit({ id: 'e1', visited_at: '2026-11-09', synced: 1, questions: JSON.stringify(QUESTIONS) });
    landOnServer('e1', { questions: QUESTIONS });
    writeQuestions('e1', '[]');
    await syncPendingVetVisits();
    expect(sentRows()[0].questions).toEqual([]);
    expect(mockServerTable('vet_visits').get('e1')!.questions).toEqual([]);
  });

  it('a list the server would refuse is left out, never sent as null: the rest of the row still lands', async () => {
    seedVisit({ id: 'o1', visited_at: '2026-11-09', synced: 1 });
    landOnServer('o1', { questions: QUESTIONS });
    const huge = JSON.stringify([{ id: 'q', text: 'x'.repeat(60001), source: 'owner', source_ref: null, asked_at: null }]);
    writeQuestions('o1', huge);
    await syncPendingVetVisits();
    expect(sentRows()[0]).not.toHaveProperty('questions');
    expect(mockServerTable('vet_visits').get('o1')!.questions).toEqual(QUESTIONS);
    expect(localRow('o1')).toMatchObject({ synced: 1 });

    expect(visitQuestionsForPush(null)).toBeNull();
    expect(visitQuestionsForPush(undefined)).toBeNull();
    expect(visitQuestionsForPush('')).toBeNull();
    expect(visitQuestionsForPush('{ not json')).toBeNull();
    expect(visitQuestionsForPush('{"a":1}')).toBeNull();
    expect(visitQuestionsForPush('[]')).toEqual([]);
  });

  it('a row with a list and a row without never share a batch (a shared one would send the second a null)', async () => {
    seedVisit({ id: 'm1', visited_at: '2026-11-09', synced: 1 });
    seedVisit({ id: 'm2', visited_at: '2026-11-08', synced: 1 });
    landOnServer('m1');
    landOnServer('m2', { questions: QUESTIONS });
    writeQuestions('m1', JSON.stringify([QUESTIONS[1]]));
    await updateVisitDetails('m2', { notes: 'a stale edit' });
    await syncPendingVetVisits();
    const batches = mockServer.upserts.filter((u) => u.table === 'vet_visits');
    expect(batches).toHaveLength(2);
    for (const b of batches) {
      const shapes = new Set(b.rows.map((r) => Object.keys(r).sort().join(',')));
      expect(shapes.size).toBe(1);
    }
    expect(mockServerTable('vet_visits').get('m2')!.questions).toEqual(QUESTIONS);
    expect(mockServerTable('vet_visits').get('m1')!.questions).toEqual([QUESTIONS[1]]);
  });

  // CV-03.5, the phone's half: migration 124 refuses deleted_at going back to NULL with a
  // terminal 23514, which would quarantine the row. So no push sends a NULL there at all.
  describe('no push restores a deleted visit', () => {
    it('neverRestores drops only a NULL tombstone', () => {
      expect(neverRestores({ deleted_at: null }, { channel: true, deleted: true, recheck: true })).toEqual({ channel: true, deleted: false, recheck: true });
      expect(neverRestores({ deleted_at: '2026-11-15T10:00:00.000Z' }, { channel: false, deleted: true, recheck: true })).toEqual({ channel: false, deleted: true, recheck: true });
      expect(neverRestores({ deleted_at: null }, { channel: true, deleted: false, recheck: true })).toEqual({ channel: true, deleted: false, recheck: true });
    });

    it('the whole-row fallback (no dirty flags, the prior read failed) still leaves a deleted visit deleted', async () => {
      seedVisit({ id: 'w1', visited_at: '2026-11-09', synced: 1 });
      landOnServer('w1', { deleted_at: '2026-11-14T09:00:00+00:00' });
      // The fallback: a phone whose flag triggers are missing pushes whole rows.
      for (const t of ['trg_vet_visits_dirty_insert', 'trg_vet_visits_dirty_channel', 'trg_vet_visits_dirty_deleted']) {
        mockLocal.db!.exec(`DROP TRIGGER IF EXISTS ${t}`);
      }
      await updateVisitDetails('w1', { notes: 'a stale edit' });
      await syncPendingVetVisits();
      // CUL-2826 (CV-10.7): the prior read answered and shows the tombstone, so the stale edit
      // is dropped before any push, with or without the flags.
      expect(sentRows()).toEqual([]);
      expect(mockServerTable('vet_visits').get('w1')).toMatchObject({ deleted_at: '2026-11-14T09:00:00+00:00' });
      // And this phone takes the tombstone, so it stops showing the visit.
      expect(localRow('w1')).toMatchObject({ deleted_at: '2026-11-14T09:00:00+00:00', synced: 1 });
    });

    it('a row flagged as this phone\'s own delete change but holding no tombstone sends none', async () => {
      seedVisit({ id: 'w2', visited_at: '2026-11-09', synced: 1 });
      landOnServer('w2', { deleted_at: '2026-11-14T09:00:00+00:00' });
      mockLocal.db!.prepare(
        `UPDATE vet_visits SET notes = 'queued at upgrade', deleted_dirty = 1, updated_at = '2026-11-15T10:00:00.000Z',
           synced = 0, sync_attempts = 0, sync_error = NULL WHERE id = 'w2'`,
      ).run();
      await syncPendingVetVisits();
      // CUL-2826 (CV-10.7): the server's tombstone wins; nothing is sent.
      expect(sentRows()).toEqual([]);
      expect(mockServerTable('vet_visits').get('w2')).toMatchObject({ deleted_at: '2026-11-14T09:00:00+00:00' });
      expect(localRow('w2')).toMatchObject({ deleted_at: '2026-11-14T09:00:00+00:00', synced: 1 });
    });

    it('a new visit lands without the column and reads not deleted; a real delete still travels', async () => {
      const id = await logVetVisit({ petId: PET, visitedAt: '2026-11-14', now: NOV_14 });
      await syncPendingVetVisits();
      expect(sentRows()[0]).not.toHaveProperty('deleted_at');
      expect(localRow(id)).toMatchObject({ deleted_at: null, synced: 1 });
      mockLocal.db!.prepare(
        `UPDATE vet_visits SET deleted_at = '2026-11-15T10:00:00.000Z', updated_at = '2026-11-15T10:00:00.000Z',
           synced = 0, sync_attempts = 0, sync_error = NULL WHERE id = ?`,
      ).run(id);
      await syncPendingVetVisits();
      expect(mockServerTable('vet_visits').get(id)).toMatchObject({ deleted_at: '2026-11-15T10:00:00.000Z' });
    });
  });

  describe('CV-03.3: one element shape, one home', () => {
    it('the parser keeps an answer and a key it does not know, and its output parses to itself', () => {
      const raw = JSON.stringify([
        { ...QUESTIONS[0], follow_up: { by: '2026-12-01' } },
        QUESTIONS[1],
        { id: 'q3', text: 'Blank answer', source: 'owner', asked_at: null, answer: '' },
        { id: 'q4', text: 'Not a string', source: 'owner', asked_at: null, answer: 7 },
      ]);
      const parsed = parseAppointmentQuestions(raw);
      expect(parsed[0]).toEqual({ ...QUESTIONS[0], follow_up: { by: '2026-12-01' } });
      expect(parsed[1]).toEqual(QUESTIONS[1]);
      expect(parsed[1]).not.toHaveProperty('answer');
      expect(parsed[2]).not.toHaveProperty('answer');
      expect(parsed[3]).not.toHaveProperty('answer');
      // The round trip every writer makes: parse, stringify, parse.
      expect(parseAppointmentQuestions(JSON.stringify(parsed))).toEqual(parsed);
    });

    it('an answer past ANSWER_MAX_LENGTH is cut at it, and twelve at the bound stay under the push bound', () => {
      const long = 'a'.repeat(ANSWER_MAX_LENGTH + 500);
      const [q] = parseAppointmentQuestions(JSON.stringify([{ ...QUESTIONS[0], answer: long }]));
      expect(q.answer).toHaveLength(ANSWER_MAX_LENGTH);
      // The worst case the constant is derived from: every character one JSON must escape.
      const worst = Array.from({ length: 12 }, (_, i) => ({
        id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, text: '"'.repeat(280), source: 'owner',
        source_ref: null, asked_at: '2026-11-14T17:05:00.000Z', answer: '"'.repeat(ANSWER_MAX_LENGTH),
      }));
      const json = JSON.stringify(parseAppointmentQuestions(JSON.stringify(worst)));
      expect(json.length).toBeLessThan(60000);
      expect(visitQuestionsForPush(json)).toHaveLength(12);
    });

    it('the entry bound IS the push bound: a list at it is sent, one character past is not (CV-04.1, C-34)', () => {
      // `QUESTION_LIST_PUSH_BOUND` mirrors a constant `lib/sync.ts` does not export, so the
      // real push function is driven at the boundary: were either number to move, one of
      // these two lines reds.
      const listOfLength = (n: number) => {
        const empty = JSON.stringify([{ id: 'q', text: 'x', pad: '' }]).length;
        return JSON.stringify([{ id: 'q', text: 'x', pad: 'p'.repeat(n - empty) }]);
      };
      const at = listOfLength(QUESTION_LIST_PUSH_BOUND);
      const past = listOfLength(QUESTION_LIST_PUSH_BOUND + 1);
      expect(at).toHaveLength(QUESTION_LIST_PUSH_BOUND);
      expect(visitQuestionsForPush(at)).toHaveLength(1);
      expect(visitQuestionsForPush(past)).toBeNull();
    });

    it('questionsHomeFor: the booking when a live one names the visit, the visit otherwise', async () => {
      seedVisit({ id: 'h1', visited_at: '2026-11-09' });
      expect(await questionsHomeFor('h1')).toEqual({ column: 'vet_visits.questions', visitId: 'h1' });

      const booking = (id: string, over: Row = {}) => {
        const r: Row = {
          id, pet_id: PET, scheduled_at: '2026-11-09T15:00:00.000Z', vet_visit_id: 'h1', deleted_at: null,
          created_at: '2026-11-01T10:00:00.000Z', updated_at: '2026-11-01T10:00:00.000Z', synced: 1, ...over,
        };
        const cols = Object.keys(r);
        mockLocal.db!.prepare(`INSERT INTO vet_appointments (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
          .run(...(cols.map((c) => r[c]) as never[]));
      };
      // A deleted booking is not a home: the visit keeps its own.
      booking('gone', { deleted_at: '2026-11-02T10:00:00.000Z' });
      expect(await questionsHomeFor('h1')).toEqual({ column: 'vet_visits.questions', visitId: 'h1' });
      booking('live');
      expect(await questionsHomeFor('h1')).toEqual({ column: 'vet_appointments.questions', appointmentId: 'live' });
      // Another visit's booking is not this visit's.
      seedVisit({ id: 'h2', visited_at: '2026-11-10' });
      expect(await questionsHomeFor('h2')).toEqual({ column: 'vet_visits.questions', visitId: 'h2' });
    });
  });
});
