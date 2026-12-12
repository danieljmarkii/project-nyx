// CUL-3123 — a dose's combo link (paired_event_id) reaches a phone that synced doses before the
// column existed, including one that already ran CUL-3118's how_given_refill re-pull.
//
// The paired_event_id ALTER carried no `rehydrate`, so a build between #194 (the dose mirror) and
// slice C's local column could pull doses another phone had paired and move the watermark past
// them. The link stayed NULL locally, and administrationRowToRemote pushes it whole, so the
// dose's next local edit (setDoseVehicle, say) erased the server's link. A second local-only
// marker (`paired_event_refill`) fires initDb's reset once more on every phone, and
// hydrateMedicationAdministrations fills a local NULL link at the server's version only.
//
// Part 1 runs initDb's upgrade-and-reset sequence (the reset read out of lib/db.ts). Part 2
// drives the real hydrateFromCloud over the runtime schema. Harness: lib/howGivenRefill.test.ts.

import * as fs from 'fs';
import * as path from 'path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

type Db = InstanceType<typeof DatabaseSync>;
type Row = Record<string, unknown>;

const mockLocal = { db: null as Db | null, writes: [] as string[] };
const mockServerRows: Record<string, Row[]> = {};

function mockQuery(table: string): unknown {
  const rows = mockServerRows[table] ?? [];
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'order', 'range', 'gte', 'eq', 'is', 'in', 'not', 'or', 'lte', 'limit']) q[m] = () => q;
  q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null, count: rows.length }).then(res, rej);
  return q;
}

function mockAdapter() {
  const db = () => {
    if (!mockLocal.db) throw new Error('no local database');
    return mockLocal.db;
  };
  return {
    runAsync: async (sql: string, params: unknown[] = []) => {
      mockLocal.writes.push(sql);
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

jest.mock('./db', () => ({
  getDb: () => mockAdapter(),
  getWatermark: async () => null,
  setWatermark: async () => undefined,
}));
jest.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-1' } } } }) },
    from: (table: string) => mockQuery(table),
    storage: { from: () => ({ download: async () => ({ data: null, error: { message: 'n/a' } }) }) },
  },
}));
jest.mock('./storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn() }));

import { BASE_SCHEMA_SQL, COLUMN_UPGRADES, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { NOTIFICATION_SCHEMA_SQL } from './notificationPreferences';
import { hydrateFromCloud } from './sync';

const MARKER = 'paired_event_refill';
const isMarker = (u: { table: string; column: string }) =>
  u.table === 'medication_administrations' && u.column === MARKER;

function runtimeDb(): Db {
  const d = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL]) d.exec(sql);
  return d;
}

/** initDb's launch: the upgrade list, then a watermark reset for every `rehydrate` table it
 *  added a column to (the reset statement is read out of lib/db.ts, not re-typed). */
async function launch(d: Db, upgrades = COLUMN_UPGRADES) {
  const src = fs.readFileSync(path.join(__dirname, 'db.ts'), 'utf8');
  const reset = src.match(/'(DELETE FROM sync_watermarks WHERE table_name = \?)'/);
  expect(reset).not.toBeNull();
  const added = await applyColumnUpgrades(async (sql) => d.exec(sql), upgrades);
  for (const t of new Set(added.filter((u) => u.rehydrate).map((u) => u.table))) d.prepare(reset![1]).run(t);
  return added;
}

const watermark = (d: Db, table: string) =>
  (d.prepare('SELECT watermark FROM sync_watermarks WHERE table_name = ?').get(table) as { watermark: string } | undefined)
    ?.watermark;

describe('the second one-time dose re-pull, for the combo link (CUL-3123)', () => {
  it('the marker is local-only: in no CREATE, so every phone takes its ALTER', () => {
    expect(COLUMN_UPGRADES.filter(isMarker)).toEqual([
      { table: 'medication_administrations', column: MARKER, type: 'INTEGER', rehydrate: true },
    ]);
    expect(MEDICATION_SCHEMA_SQL).not.toContain(MARKER);
  });

  it('clears the dose watermark once on a phone that already spent the how_given_refill re-pull', async () => {
    // The phone as PR-55 left it: every column and how_given_refill, but not this marker.
    const d = runtimeDb();
    await applyColumnUpgrades(async (sql) => d.exec(sql), COLUMN_UPGRADES.filter((u) => !isMarker(u)));
    expect(d.prepare("SELECT 1 FROM pragma_table_info('medication_administrations') WHERE name = 'how_given_refill'").get()).toBeTruthy();
    for (const t of ['medication_administrations', 'events', 'medications']) {
      d.prepare('INSERT INTO sync_watermarks (table_name, watermark) VALUES (?, ?)').run(t, '2026-12-11T12:00:00Z');
    }

    const first = await launch(d);
    expect(first.map((u) => `${u.table}.${u.column}`)).toEqual([`medication_administrations.${MARKER}`]);
    expect(watermark(d, 'medication_administrations')).toBeUndefined();
    expect(watermark(d, 'events')).toBe('2026-12-11T12:00:00Z');
    expect(watermark(d, 'medications')).toBe('2026-12-11T12:00:00Z');

    d.prepare('INSERT INTO sync_watermarks (table_name, watermark) VALUES (?, ?)').run('medication_administrations', '2026-12-13T09:00:00Z');
    expect(await launch(d)).toEqual([]);
    expect(watermark(d, 'medication_administrations')).toBe('2026-12-13T09:00:00Z');
  });
});

/** The instant both copies were last written, as PostgREST spells it. */
const UPDATED_AT = '2026-06-21T08:15:00+00:00';
/** The phone's own spelling of that same instant: the gate must parse, not compare text. */
const UPDATED_AT_LOCAL = '2026-06-21T08:15:00.000Z';

function serverDose(id: string, pairedEventId: string | null, howGiven: string | null = 'in_food'): Row {
  return {
    id, event_id: `e-${id}`, pet_id: 'pet-1', medication_id: 'm-1', medication_item_id: null,
    adherence: 'given', dose_amount: '1 tab', how_given: howGiven, paired_event_id: pairedEventId, notes: null,
    created_at: '2026-06-21T08:00:00+00:00', updated_at: UPDATED_AT, logged_via: 'app',
  };
}

function insertLocal(server: Row, local: Row): void {
  const d = mockLocal.db!;
  d.prepare(
    `INSERT INTO events (id, pet_id, event_type, occurred_at, created_at, updated_at, synced)
     VALUES (?, 'pet-1', 'medication', '2026-06-21T08:00:00Z', '2026-06-21T08:00:00Z', '2026-06-21T08:00:00Z', 1)`,
  ).run(String(server.event_id));
  const row: Row = { ...server, synced: 1, ...local };
  const cols = Object.keys(row);
  d.prepare(`INSERT INTO medication_administrations (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => row[c] as never));
}

const localDose = (id: string) =>
  mockLocal.db!.prepare('SELECT * FROM medication_administrations WHERE id = ?').get(id) as Row;

let warn: jest.SpyInstance;

beforeEach(async () => {
  mockLocal.db = runtimeDb();
  await applyColumnUpgrades(async (sql) => mockLocal.db!.exec(sql));
  mockLocal.writes.length = 0;
  for (const t of Object.keys(mockServerRows)) delete mockServerRows[t];
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  warn.mockRestore();
  mockLocal.db?.close();
  mockLocal.db = null;
});

describe('the hydrate fills a NULL paired_event_id on rows last-write-wins skips (CUL-3123, the wiring)', () => {
  it('fills a combo dose the old build pulled bare, at the server version, moving nothing else', async () => {
    const server = serverDose('pulled-bare', 'meal-7');
    mockServerRows.medication_administrations = [server];
    insertLocal(server, { paired_event_id: null, updated_at: UPDATED_AT_LOCAL });
    const before = localDose('pulled-bare');

    await hydrateFromCloud();

    // Non-vacuity: the step ran clean, and last-write-wins wrote nothing, so the link below
    // came from the fill.
    expect(warn.mock.calls.some((c) => String(c[0]).includes('medication_administrations step failed'))).toBe(false);
    expect(mockLocal.writes.some((sql) => /INSERT INTO medication_administrations/.test(sql))).toBe(false);

    const after = localDose('pulled-bare');
    expect(after.paired_event_id).toBe('meal-7');
    expect({ ...after, paired_event_id: null }).toEqual({ ...before, paired_event_id: null });
    expect(after).toMatchObject({ updated_at: UPDATED_AT_LOCAL, synced: 1 });
  });

  it('fills both columns on a dose the oldest build pulled with neither', async () => {
    const server = serverDose('pulled-oldest', 'treat-3', 'in_pill_pocket');
    mockServerRows.medication_administrations = [server];
    insertLocal(server, { paired_event_id: null, how_given: null, updated_at: UPDATED_AT_LOCAL });

    await hydrateFromCloud();

    expect(localDose('pulled-oldest')).toMatchObject({ paired_event_id: 'treat-3', how_given: 'in_pill_pocket' });
  });

  it('never refills a deliberate unlink (newer local version), nor writes under an unpushed edit or over a link', async () => {
    const unlinked = serverDose('owner-unlinked', 'meal-1');
    const pending = serverDose('pending-edit', 'meal-2');
    const known = serverDose('known-here', 'meal-3');
    mockServerRows.medication_administrations = [unlinked, pending, known];
    // The combo unlink moved updated_at and has since pushed (synced = 1).
    insertLocal(unlinked, { paired_event_id: null, updated_at: '2026-06-22T09:00:00.000Z' });
    insertLocal(pending, { paired_event_id: null, synced: 0 });
    insertLocal(known, { paired_event_id: 'meal-9' });

    await hydrateFromCloud();

    expect(localDose('owner-unlinked').paired_event_id).toBeNull();
    expect(localDose('pending-edit')).toMatchObject({ paired_event_id: null, synced: 0 });
    expect(localDose('known-here').paired_event_id).toBe('meal-9');
  });

  it('a server link that is NULL writes nothing, so a local link is never cleared by the fill', async () => {
    const server = serverDose('server-null', null);
    mockServerRows.medication_administrations = [server];
    insertLocal(server, { paired_event_id: 'meal-4', updated_at: UPDATED_AT_LOCAL });

    await hydrateFromCloud();

    expect(localDose('server-null').paired_event_id).toBe('meal-4');
    expect(mockLocal.writes.some((sql) => /SET paired_event_id/.test(sql))).toBe(false);
  });
});
