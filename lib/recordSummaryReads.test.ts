// The phone's entries and the server's are one record (CUL-3339): the same rows, read here from
// real SQLite and there by `summarize-record/sources.ts`, answer every selector alike.

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
jest.mock('./db', () => ({ getDb: () => ({ getAllAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).all(...(params as never[])) }) }));
jest.mock('./supabase', () => ({ supabase: {} }));

import { applyColumnUpgrades, BASE_SCHEMA_SQL } from './localSchema';
import { parseFreeFedIntakeSpans } from './freeFedIntake';
import { MEDICATION_SCHEMA_SQL } from './medications';
import type { Entry } from './recordSummaryEntries';
import { readSummaryEntries } from './recordSummaryReads';

// By `require`: the server file's Deno import has no types here.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { entryOf } = require('../supabase/functions/summarize-record/sources') as {
  entryOf: (r: EntryRow, who: { petId: string; uid: string }, courses: ReadonlyMap<string, object>, spans: ReturnType<typeof parseFreeFedIntakeSpans>) => Entry | null;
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
  await applyColumnUpgrades(async (sql: string) => {
    try { mockRaw.exec(sql); } catch { /* another schema constant's table */ }
  });
  for (const [id, f] of Object.entries(FOODS)) run('INSERT INTO food_items_cache (id, brand, product_name, format, food_type) VALUES (?, ?, ?, \'other\', ?)', id, f.brand ?? '', f.product_name, f.food_type);
  run(`INSERT INTO medications (id, pet_id, drug_name, started_at) VALUES ('c1', ?, ' Motozol ', '2026-12-01')`, PET);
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
  const courses = new Map([['c1', { id: 'c1', medication_item_id: null, drug_name: ' Motozol ' }]]);
  const bare = (e: Entry) => ({ id: e.id, type: e.type, ms: e.ms, note: e.note, kg: e.kg, dose: e.dose, meal: e.meal && { ...e.meal, foods: e.meal.foods.map((f) => f.key) } });
  const theirs = server.map((r) => bare(entryOf(r, { petId: PET, uid: UID }, courses, spans)!));
  const ours = (await readSummaryEntries(PET)).map(bare);
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
  expect(ours.sort(byId)).toEqual(theirs.sort(byId));
  // Not vacuous: each branch was read.
  expect(ours.find((e) => e.id === 'bowl')?.meal?.freeFed).toBe(true);
  expect(ours.find((e) => e.id === 'mix')?.meal).toMatchObject({ treat: false, foods: ['f1', 't1'] });
  expect(ours.find((e) => e.id === 'treatmix')?.meal?.treat).toBe(true);
  expect(ours.find((e) => e.id === 'course')?.dose?.drugKey).toBe('motozol');
});
