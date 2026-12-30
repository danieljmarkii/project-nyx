// The phone's entries and the server's are one record (CUL-3339): the same rows, read here from
// real SQLite and there by `summarize-record/sources.ts`, answer every selector alike.

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
jest.mock('./db', () => ({ getDb: () => ({ getAllAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).all(...(params as never[])) }) }));
jest.mock('./supabase', () => ({ supabase: {} }));

import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { applyColumnUpgrades, BASE_SCHEMA_SQL } from './localSchema';
import { parseFreeFedIntakeSpans } from './freeFedIntake';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { contextOf, type Entry, type RecordContext } from './recordSummaryEntries';
import { readSummaryContext, readSummaryEntries } from './recordSummaryReads';

// By `require`: the server file's Deno import has no types here.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { entryOf, readRecord } = require('../supabase/functions/summarize-record/sources') as {
  entryOf: (r: EntryRow, who: { petId: string; uid: string }, courses: ReadonlyMap<string, object>, spans: ReturnType<typeof parseFreeFedIntakeSpans>) => Entry | null;
  readRecord: (admin: unknown, owned: { petId: string; uid: string; petName: string; sex: string }) => Promise<RecordContext | null>;
};
/** A row as PostgREST embeds it. */
type EntryRow = { id: string; event_type: string; occurred_at: string; notes: string | null } & Record<string, unknown>;

const PET = 'pet-1';
const UID = 'u';
const T = (d: number, h = 8) => new Date(Date.UTC(2026, 11, d, h)).toISOString();
const run = (sql: string, ...p: (string | number | null)[]) => mockRaw.prepare(sql).run(...(p as never[]));
const FOODS: Record<string, { brand: string | null; product_name: string; food_type: string }> = {
  f1: { brand: 'Harbor', product_name: 'Whitefish', food_type: 'meal' },
  t1: { brand: null, product_name: 'Little Bites', food_type: 'treat' },
};
const server: EntryRow[] = [];

function event(id: string, type: string, at: string, more: Partial<EntryRow> = {}, note: string | null = null): void {
  run('INSERT INTO events (id, pet_id, event_type, occurred_at, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, PET, type, at, note, at);
  server.push({ id, event_type: type, occurred_at: at, notes: note, ...more });
}
function meal(id: string, at: string, food: string | null, rating: string | null, parts: string[] = []): void {
  const own = food === null ? null : { id: food, created_by_user_id: UID, ...FOODS[food] };
  event(id, 'meal', at, {
    meals: [{ pet_id: PET, food_item_id: food, intake_rating: rating, component_count: parts.length || null, food_items: own }],
    meal_components: parts.map((f, i) => ({ id: `${id}-${i}`, pet_id: PET, position: i, food_item_id: f, food_label: FOODS[f].product_name, share: null, share_source: 'unknown', amount_value: null, amount_unit: null, updated_at: at, deleted_at: null, food_items: { id: f, created_by_user_id: UID, ...FOODS[f] } })),
  });
  run('INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating, component_count) VALUES (?, ?, ?, ?, ?, ?)', `m-${id}`, id, PET, food, rating, parts.length || null);
  parts.forEach((f, i) => run('INSERT INTO meal_components (id, event_id, pet_id, position, food_item_id, food_label, share_source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', `${id}-${i}`, id, PET, i, f, FOODS[f].product_name, 'unknown', at));
}
function dose(id: string, at: string, course: string | null, item: string | null, adherence: string | null): void {
  event(id, 'medication', at, { medication_administrations: [{ pet_id: PET, medication_id: course, medication_item_id: item, adherence, medication_items: item ? { generic_name: 'Famotidine', created_by_user_id: UID } : null }] });
  run('INSERT INTO medication_administrations (id, event_id, pet_id, medication_id, medication_item_id, adherence) VALUES (?, ?, ?, ?, ?, ?)', `d-${id}`, id, PET, course, item, adherence);
}

beforeAll(async () => {
  mockRaw = new DatabaseSync(':memory:');
  mockRaw.exec(BASE_SCHEMA_SQL);
  mockRaw.exec(MEDICATION_SCHEMA_SQL);
  mockRaw.exec(DIET_TRIAL_SCHEMA_SQL);
  await applyColumnUpgrades(async (sql: string) => {
    try { mockRaw.exec(sql); } catch { /* another schema constant's table */ }
  });
  for (const [id, f] of Object.entries(FOODS)) run('INSERT INTO food_items_cache (id, brand, product_name, format, food_type) VALUES (?, ?, ?, \'other\', ?)', id, f.brand ?? '', f.product_name, f.food_type);
  run(`INSERT INTO medications (id, pet_id, medication_item_id, drug_name, started_at) VALUES ('c1', ?, 'i9', ' Motozol ', '2026-12-01')`, PET);
  run(`INSERT INTO medication_items_cache (id, generic_name) VALUES ('i1', 'Famotidine')`);
  run(`INSERT INTO feeding_arrangements (id, pet_id, food_item_id, method, active_from, active_until, created_at, ended_at) VALUES ('b1', ?, 'f1', 'free_choice', '2026-12-10', '2026-12-12', ?, ?)`, PET, T(10, 0), T(12, 23));
  meal('plain', T(1), 'f1', 'refused');
  meal('unrated', T(2), 'f1', null);
  meal('treat', T(3), 't1', 'picked');
  meal('nofood', T(4), null, 'all');
  meal('bowl', T(11), 'f1', 'some');
  meal('mix', T(5), null, 'some', ['f1', 't1']);
  meal('treatmix', T(6), null, 'refused', ['t1', 't1']);
  dose('course', T(7), 'c1', null, 'given');
  dose('item', T(8), null, 'i1', 'partial');
  dose('neither', T(9), null, null, null);
  event('weigh', 'weight_check', T(13), { weight_checks: [{ pet_id: PET, weight_kg: '4.2' }] });
  run(`INSERT INTO weight_checks (id, event_id, pet_id, weight_kg) VALUES ('w', 'weigh', ?, 4.2)`, PET);
  event('vomit', 'vomit', '2026-12-14T08:00:00+00:00', {}, 'Yellow');
  // Neither side may read these.
  run(`INSERT INTO events (id, pet_id, event_type, occurred_at) VALUES ('look', ?, 'check_in', ?)`, PET, T(14));
  run(`INSERT INTO events (id, pet_id, event_type, occurred_at, deleted_at) VALUES ('gone', ?, 'vomit', ?, ?)`, PET, T(14), T(15));
  run(`INSERT INTO events (id, pet_id, event_type, occurred_at) VALUES ('other', 'pet-2', 'vomit', ?)`, T(14));
});
afterAll(() => mockRaw.close());

it('a meal this phone can’t show to be one says so, whichever part has not come (CUL-3489)', async () => {
  const unsure = async (without: string) => {
    mockRaw.exec('SAVEPOINT whole');
    try {
      mockRaw.exec(without);
      return (await readSummaryEntries(PET)).filter((e) => e.mealUnsure).map((e) => e.id).sort();
    } finally {
      mockRaw.exec('ROLLBACK TO whole; RELEASE whole');
    }
  };
  expect(await unsure('')).toEqual([]);
  // Not the bowl with a meal in it, and not the one that names no food.
  expect(await unsure(`DELETE FROM food_items_cache WHERE id = 't1'`)).toEqual(['treat', 'treatmix']);
  expect(await unsure(`DELETE FROM meals WHERE event_id = 'treat'`)).toEqual(['treat']);
  expect(await unsure(`DELETE FROM meal_components WHERE event_id = 'treatmix'`)).toEqual(['treatmix']);
  expect(await unsure(`DELETE FROM meal_components WHERE id = 'mix-1'`)).toEqual(['mix']);
  // Changed to one treat elsewhere: the meal says so, and its old parts are still here.
  expect(await unsure(`UPDATE meals SET food_item_id = 't1', component_count = NULL WHERE event_id = 'mix'`)).toEqual(['mix']);
  // A food that is here with no type is a meal, as it is on the server.
  expect(await unsure(`UPDATE food_items_cache SET food_type = NULL WHERE id = 't1'`)).toEqual([]);
});

it('every entry reads the same on both sides, but for a food’s name, which only the phone reads', async () => {
  const spans = parseFreeFedIntakeSpans([{ foodItemId: 'f1', activeFrom: '2026-12-10', activeUntil: '2026-12-12', createdAt: T(10, 0), endedAt: T(12, 23) }]);
  const courses = new Map([['c1', { id: 'c1', medication_item_id: 'i9', drug_name: ' Motozol ' }]]);
  const bare = (e: Entry) => ({ id: e.id, type: e.type, ms: e.ms, note: e.note, kg: e.kg, dose: e.dose, meal: e.meal && { ...e.meal, foods: e.meal.foods.map((f) => f.key) } });
  const theirs = server.map((r) => bare(entryOf(r, { petId: PET, uid: UID }, courses, spans)!));
  const ours = (await readSummaryEntries(PET)).map(bare);
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
  expect(ours.sort(byId)).toEqual(theirs.sort(byId));
  // Not vacuous: each branch was read.
  expect(ours.find((e) => e.id === 'bowl')?.meal?.freeFed).toBe(true);
  expect(ours.find((e) => e.id === 'mix')?.meal).toMatchObject({ treat: false, foods: ['f1', 't1'] });
  expect(ours.find((e) => e.id === 'treatmix')?.meal?.treat).toBe(true);
  expect(ours.find((e) => e.id === 'course')?.dose).toMatchObject({ drugKey: 'motozol', items: ['i9'] });
});

describe('the visits and trials (CUL-3504)', () => {
  /** PostgREST over this same database, so the server's own filters choose the rows. */
  const admin = {
    from: (table: string) => {
      let rows: Record<string, unknown>[] = table === 'vet_visits' || table === 'diet_trials' ? mockRaw.prepare(`SELECT * FROM ${table}`).all() : [];
      const keep = (f: (r: Record<string, unknown>) => boolean) => { rows = rows.filter(f); return q; };
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => keep((r) => r[k] === v),
        neq: (k: string, v: unknown) => keep((r) => r[k] !== v),
        is: (k: string, v: null) => keep((r) => r[k] === v),
        order: () => q,
        range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), count: rows.length, error: null }),
      };
      return q;
    },
  };
  const visit = (id: string, day: string, channel: string, pet = PET, deleted: string | null = null) =>
    run('INSERT INTO vet_visits (id, pet_id, visited_at, channel, deleted_at) VALUES (?, ?, ?, ?, ?)', id, pet, day, channel, deleted);
  const trial = (id: string, start: string, target: number, status: string, ended: string | null, completed: string | null, pet = PET) =>
    run('INSERT INTO diet_trials (id, pet_id, started_at, target_duration_days, status, ended_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, pet, start, target, status, ended, completed);

  it('one set of rows gives both sides the same ones, and the same answer on every day', async () => {
    visit('v1', '2026-11-05', 'in_clinic');
    visit('v2', '2026-12-04', 'in_clinic');
    visit('soon', '2026-12-20', 'in_clinic');
    visit('call', '2026-12-10', 'phone');
    visit('gone', '2026-12-12', 'in_clinic', PET, T(13));
    visit('theirs', '2026-12-14', 'in_clinic', 'pet-2');
    trial('open', '2026-10-20', 10, 'active', null, null);
    trial('stopped', '2026-10-01', 56, 'abandoned', '2026-12-06', null);
    trial('older', '2026-08-01', 56, 'completed', null, '2026-12-08');
    trial('both', '2026-09-01', 56, 'completed', '2026-12-15', '2026-12-18');
    trial('marked', '2026-11-10', 56, 'active', '2026-12-16', null);
    trial('later', '2026-12-22', 56, 'active', null, null);
    trial('theirs', '2026-12-01', 10, 'active', null, null, 'pet-2');
    const theirs = (await readRecord(admin, { petId: PET, uid: UID, petName: 'Nyx', sex: 'female' }))!;
    const ours = await readSummaryContext(PET);
    const sorted = (c: RecordContext) => ({ exams: [...c.exams].sort(), trials: [...c.trials].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1)) });
    expect(sorted(ours)).toEqual(sorted(theirs));
    expect(sorted(ours).exams).toEqual(['2026-11-05', '2026-12-04', '2026-12-20']);
    expect(ours.trials).toHaveLength(6);
    const seen = new Set<string>();
    for (let d = -30; d <= 40; d++) {
      const ms = Date.parse(T(1)) + d * 86_400_000;
      const mine = contextOf(ours, ms, 'America/New_York');
      expect([d, mine]).toEqual([d, contextOf(theirs, ms, 'America/New_York')]);
      seen.add(mine);
    }
    expect(seen.size).toBeGreaterThan(8);
  });

  it.each(['vet_visits', 'diet_trials'])('a failed read of %s is an error, never "none"', async (table) => {
    mockRaw.exec(`ALTER TABLE ${table} RENAME TO away`);
    try {
      await expect(readSummaryContext(PET)).rejects.toThrow();
    } finally {
      mockRaw.exec(`ALTER TABLE away RENAME TO ${table}`);
    }
  });
});

it('a dose marked refused later says when it was changed, as a meal does (CUL-3585)', async () => {
  const touched = async () => (await readSummaryEntries(PET)).find((e) => e.id === 'course')!.touchedMs;
  mockRaw.exec('SAVEPOINT whole');
  try {
    const before = await touched();
    // What `lib/db.ts` writes: the dose's own row, and nothing on its entry.
    run(`UPDATE medication_administrations SET adherence = 'refused', updated_at = ? WHERE event_id = 'course'`, '2030-01-01T00:00:00.000Z');
    expect(await touched()).toBe(Date.parse('2030-01-01T00:00:00.000Z'));
    expect(await touched()).toBeGreaterThan(before);
  } finally {
    mockRaw.exec('ROLLBACK TO whole; RELEASE whole');
  }
});
