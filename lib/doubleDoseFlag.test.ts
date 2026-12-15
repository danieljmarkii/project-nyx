// CUL-572: the repeat-dose check over the REAL local schema and SQL (node:sqlite, C-35).
// lib/medications.test.ts pins the pure detector and grouping; this pins that
// getDoubleDoseFlag reads the focal dose's own row, groups a typed-in course, and filters
// adherence the way the predicate says, with rows shaped as production writes them.
const { DatabaseSync } = require('node:sqlite');

type Row = Record<string, unknown>;

const mockLocal = { db: null as InstanceType<typeof DatabaseSync> | null };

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
  };
}

jest.mock('expo-sqlite', () => ({ openDatabaseSync: () => mockAdapter() }));
jest.mock('./supabase', () => ({ supabase: { functions: { invoke: jest.fn() } } }));
jest.mock('./sync', () => ({ syncPendingEvents: jest.fn(), syncPendingMeals: jest.fn() }));
jest.mock('./profile', () => ({ getDeviceTimezone: jest.fn(() => 'America/Chicago') }));

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL, doubleDoseWindowHours } from './medications';
import { getDoubleDoseFlag } from './db';

const PET = 'pet-1';
const OTHER_PET = 'pet-2';
const T0 = '2026-12-15T08:00:00.000Z';

function insert(table: string, values: Row): void {
  const db = mockLocal.db!;
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as {
    name: string; type: string; notnull: number; dflt_value: unknown;
  }[];
  const row: Row = {};
  for (const c of cols) {
    if (c.notnull && c.dflt_value === null) row[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : `${c.name}-x`;
  }
  Object.assign(row, values);
  const keys = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(
    ...keys.map((k) => row[k] as never),
  );
}

function course(id: string, drugName: string, opts: { itemId?: string | null; dpd?: number | null; pet?: string; status?: string } = {}): void {
  insert('medications', {
    id, pet_id: opts.pet ?? PET, medication_item_id: opts.itemId ?? null, drug_name: drugName,
    doses_per_day: opts.dpd === undefined ? 2 : opts.dpd, started_at: '2026-12-01T00:00:00.000Z',
    status: opts.status ?? 'active',
  });
}

function item(id: string, generic: string, brand: string | null = null): void {
  insert('medication_items_cache', { id, generic_name: generic, brand_name: brand });
}

// A dose as insertMedicationDose writes it: the event row + its administration child.
function dose(eventId: string, at: string, opts: {
  courseId?: string | null; itemId?: string | null; adherence?: string | null; pet?: string; deleted?: boolean;
} = {}): void {
  const pet = opts.pet ?? PET;
  insert('events', {
    id: eventId, pet_id: pet, event_type: 'medication', occurred_at: at,
    deleted_at: opts.deleted ? at : null,
  });
  insert('medication_administrations', {
    id: `ma-${eventId}`, event_id: eventId, pet_id: pet,
    medication_id: opts.courseId ?? null, medication_item_id: opts.itemId ?? null,
    adherence: opts.adherence === undefined ? 'given' : opts.adherence,
  });
}

const flag = (eventId: string, at: string, adherence: string | null = 'given', medicationItemId: string | null = null) =>
  getDoubleDoseFlag({ eventId, petId: PET, medicationItemId, occurredAt: at, adherence });

beforeEach(async () => {
  mockLocal.db = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL]) mockLocal.db.exec(sql);
  await applyColumnUpgrades(async (sql) => mockLocal.db!.exec(sql));
});

afterEach(() => {
  mockLocal.db?.close();
  mockLocal.db = null;
});

describe('getDoubleDoseFlag — a typed-in course (CUL-572)', () => {
  it('the Pet tab tapped twice: two doses of one typed course 40 minutes apart flag', async () => {
    course('c-apo', 'apoquel');
    dose('d1', T0, { courseId: 'c-apo' });
    dose('d2', '2026-12-15T08:40:00.000Z', { courseId: 'c-apo' });
    expect(await flag('d2', '2026-12-15T08:40:00.000Z')).toEqual({ conflict: true, otherEventId: 'd1', gapMinutes: 40 });
  });

  it('the caller passing a null item no longer matters: the check reads the dose row', async () => {
    course('c-apo', 'apoquel');
    dose('d1', T0, { courseId: 'c-apo' });
    dose('d2', '2026-12-15T09:00:00.000Z', { courseId: 'c-apo' });
    // Before CUL-572 this exact call returned no conflict on a null medicationItemId.
    expect((await flag('d2', '2026-12-15T09:00:00.000Z', 'given', null)).conflict).toBe(true);
  });

  it('a duplicate typed course ("Apoquel " vs "apoquel") groups by name', async () => {
    course('c-a', 'apoquel');
    course('c-b', 'Apoquel ');
    dose('d1', T0, { courseId: 'c-a' });
    dose('d2', '2026-12-15T08:30:00.000Z', { courseId: 'c-b' });
    expect((await flag('d2', '2026-12-15T08:30:00.000Z')).conflict).toBe(true);
  });

  it('a typed course and a library dose spelled the same group, both ways', async () => {
    item('item-apo', 'oclacitinib', 'Apoquel');
    course('c-typed', 'apoquel');
    dose('d-typed', T0, { courseId: 'c-typed' });
    dose('d-lib', '2026-12-15T08:20:00.000Z', { itemId: 'item-apo' });
    expect((await flag('d-lib', '2026-12-15T08:20:00.000Z', 'given', 'item-apo')).conflict).toBe(true);
    expect((await flag('d-typed', T0)).conflict).toBe(true);
  });

  it('a different typed drug never pairs', async () => {
    course('c-apo', 'apoquel');
    course('c-cer', 'cerenia');
    dose('d1', T0, { courseId: 'c-apo' });
    dose('d2', '2026-12-15T08:10:00.000Z', { courseId: 'c-cer' });
    expect((await flag('d2', '2026-12-15T08:10:00.000Z')).conflict).toBe(false);
  });

  it('another pet\'s dose of the same typed drug never pairs', async () => {
    course('c-apo', 'apoquel');
    course('c-apo-2', 'apoquel', { pet: OTHER_PET });
    dose('d1', T0, { courseId: 'c-apo-2', pet: OTHER_PET });
    dose('d2', '2026-12-15T08:10:00.000Z', { courseId: 'c-apo' });
    expect((await flag('d2', '2026-12-15T08:10:00.000Z')).conflict).toBe(false);
  });

  it('a dose on an ENDED course still groups with it', async () => {
    course('c-apo', 'apoquel', { status: 'ended' });
    dose('d1', T0, { courseId: 'c-apo' });
    dose('d2', '2026-12-15T08:30:00.000Z', { courseId: 'c-apo' });
    expect((await flag('d2', '2026-12-15T08:30:00.000Z')).conflict).toBe(true);
  });

  it('a removed (soft-deleted) earlier dose never pairs', async () => {
    course('c-apo', 'apoquel');
    dose('d1', T0, { courseId: 'c-apo', deleted: true });
    dose('d2', '2026-12-15T08:30:00.000Z', { courseId: 'c-apo' });
    expect((await flag('d2', '2026-12-15T08:30:00.000Z')).conflict).toBe(false);
  });
});

describe('getDoubleDoseFlag — the window comes from the typed course', () => {
  it('flags inside the shipped window and not past it (derived from the constant, C-34)', async () => {
    course('c-apo', 'apoquel', { dpd: 2 });
    const windowMin = doubleDoseWindowHours(2) * 60;
    const inside = new Date(Date.parse(T0) + windowMin * 60_000).toISOString();
    const outside = new Date(Date.parse(T0) + (windowMin + 1) * 60_000).toISOString();
    dose('d1', T0, { courseId: 'c-apo' });
    dose('d-in', inside, { courseId: 'c-apo' });
    expect((await flag('d-in', inside)).conflict).toBe(true);
    mockLocal.db!.prepare(`UPDATE events SET deleted_at = ? WHERE id = 'd-in'`).run(inside);
    dose('d-out', outside, { courseId: 'c-apo' });
    expect((await flag('d-out', outside)).conflict).toBe(false);
  });

  it('a q2h course narrows the window to its own half-interval', async () => {
    course('c-fast', 'metoclopramide', { dpd: 12 });
    const at = new Date(Date.parse(T0) + 90 * 60_000).toISOString(); // 1.5h, past the 1h window
    dose('d1', T0, { courseId: 'c-fast' });
    dose('d2', at, { courseId: 'c-fast' });
    expect((await flag('d2', at)).conflict).toBe(false);
  });
});

describe('getDoubleDoseFlag — the window is never narrower than before CUL-572 (adversarial pass 1)', () => {
  it('A: a dense course does not shrink the window under a slower active course of the drug', async () => {
    item('item-gaba', 'gabapentin');
    insert('medications', { id: 'c-dense', pet_id: PET, medication_item_id: 'item-gaba', drug_name: 'gabapentin',
      doses_per_day: 12, started_at: '2026-11-01T00:00:00.000Z', status: 'active' });
    insert('medications', { id: 'c-daily', pet_id: PET, medication_item_id: 'item-gaba', drug_name: 'gabapentin',
      doses_per_day: 1, started_at: '2026-12-01T00:00:00.000Z', status: 'active' });
    dose('d1', T0, { courseId: 'c-daily', itemId: 'item-gaba' });
    dose('d2', '2026-12-15T09:30:00.000Z', { courseId: 'c-dense', itemId: 'item-gaba' });
    expect(await flag('d2', '2026-12-15T09:30:00.000Z', 'given', 'item-gaba'))
      .toEqual({ conflict: true, otherEventId: 'd1', gapMinutes: 90 });
  });

  it('B: a dose on an ENDED dense course, with nothing active, keeps the default window', async () => {
    item('item-x', 'ofloxacin');
    course('c-ended', 'ofloxacin', { itemId: 'item-x', dpd: 8, status: 'ended' });
    dose('d1', T0, { courseId: 'c-ended', itemId: 'item-x' });
    dose('d2', '2026-12-15T09:45:00.000Z', { courseId: 'c-ended', itemId: 'item-x' });
    expect((await flag('d2', '2026-12-15T09:45:00.000Z', 'given', 'item-x')).conflict).toBe(true);
  });

  it('X1: a picker dose with no course keeps the default beside an active q2h typed course of that name', async () => {
    item('i-x', 'gabapentin');
    course('c-typed', 'Gabapentin', { dpd: 12 });
    dose('d1', T0, { itemId: 'i-x' });
    dose('d2', '2026-12-15T09:30:00.000Z', { itemId: 'i-x' });
    expect((await flag('d2', '2026-12-15T09:30:00.000Z', 'given', 'i-x')).conflict).toBe(true);
  });

  it('X2: a q2h course on a sibling library item of the same generic does not narrow it', async () => {
    item('i-x', 'gabapentin');
    item('i-y', 'gabapentin', 'Gralise');
    course('c-y', 'Gralise', { itemId: 'i-y', dpd: 12 });
    dose('d1', T0, { itemId: 'i-x' });
    dose('d2', '2026-12-15T09:30:00.000Z', { itemId: 'i-x' });
    expect((await flag('d2', '2026-12-15T09:30:00.000Z', 'given', 'i-x')).conflict).toBe(true);
  });

  it('X3: a paused own course beside an active q2h typed course keeps the default', async () => {
    item('i-x', 'gabapentin');
    course('c-own', 'gabapentin', { itemId: 'i-x', dpd: 2, status: 'paused' });
    course('c-typed', 'gabapentin', { dpd: 12 });
    dose('d1', T0, { itemId: 'i-x' });
    dose('d2', '2026-12-15T09:30:00.000Z', { itemId: 'i-x' });
    expect((await flag('d2', '2026-12-15T09:30:00.000Z', 'given', 'i-x')).conflict).toBe(true);
  });

  it('X8: a row whose item differs from the caller\'s still groups on the caller\'s item', async () => {
    item('i-x', 'gabapentin');
    item('i-y', 'pregabalin');
    dose('d1', T0, { itemId: 'i-y' });
    dose('d2', '2026-12-15T08:30:00.000Z', { itemId: 'i-x' });
    expect((await flag('d2', '2026-12-15T08:30:00.000Z', 'given', 'i-y')).conflict).toBe(true);
  });

  it('a row with no item still takes the caller\'s item', async () => {
    item('item-gaba', 'gabapentin');
    dose('d1', T0, { itemId: 'item-gaba' });
    dose('d2', '2026-12-15T08:30:00.000Z'); // row: no item, no course
    expect((await flag('d2', '2026-12-15T08:30:00.000Z', 'given', 'item-gaba')).conflict).toBe(true);
  });
});

describe('getDoubleDoseFlag — which answers count (CUL-572, brief 2 A)', () => {
  const later = '2026-12-15T08:45:00.000Z';

  it.each([
    ['unanswered (NULL)', null, true],
    ['Some of it', 'partial', true],
    ['Given', 'given', true],
    ['None of it (refused)', 'refused', false],
    ['Not given (missed)', 'missed', false],
  ])('an earlier dose answered %s → conflict %s', async (_label, earlier, expected) => {
    course('c-apo', 'apoquel');
    dose('d1', T0, { courseId: 'c-apo', adherence: earlier });
    dose('d2', later, { courseId: 'c-apo' });
    expect((await flag('d2', later)).conflict).toBe(expected);
  });

  it('two phones that each left the 8:00 dose unanswered pair after sync', async () => {
    course('c-apo', 'apoquel');
    dose('phone-a', T0, { courseId: 'c-apo', adherence: null });
    dose('phone-b', '2026-12-15T08:03:00.000Z', { courseId: 'c-apo', adherence: null });
    expect((await flag('phone-b', '2026-12-15T08:03:00.000Z', null)).conflict).toBe(true);
  });

  it('a focal dose marked refused or missed never flags', async () => {
    course('c-apo', 'apoquel');
    dose('d1', T0, { courseId: 'c-apo' });
    dose('d2', later, { courseId: 'c-apo' });
    expect((await flag('d2', later, 'refused')).conflict).toBe(false);
    expect((await flag('d2', later, 'missed')).conflict).toBe(false);
  });
});

describe('getDoubleDoseFlag — a library dose keeps its behaviour', () => {
  it('two picker doses of one library drug, no course, flag on the default window', async () => {
    item('item-gaba', 'gabapentin');
    dose('d1', T0, { itemId: 'item-gaba' });
    dose('d2', '2026-12-15T09:30:00.000Z', { itemId: 'item-gaba' });
    expect((await flag('d2', '2026-12-15T09:30:00.000Z', 'given', 'item-gaba')).conflict).toBe(true);
  });

  it('a dose row not on this device falls back to the caller\'s item', async () => {
    item('item-gaba', 'gabapentin');
    dose('d1', T0, { itemId: 'item-gaba' });
    expect((await flag('not-here', '2026-12-15T08:30:00.000Z', 'given', 'item-gaba')).conflict).toBe(true);
  });

  it('a dose with neither a library drug nor a course has nothing to group on', async () => {
    dose('d1', T0);
    dose('d2', '2026-12-15T08:10:00.000Z');
    expect((await flag('d2', '2026-12-15T08:10:00.000Z')).conflict).toBe(false);
  });
});
