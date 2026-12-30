// Record's reads over the real schema (CUL-3327): what the page gets, and how little of a two
// year record its first screen waits on (docs/nyx-record-requirements.md §8 "Speed").

jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('./supabase', () => ({ supabase: {} }));
jest.mock('./sync', () => ({ syncPendingFeedingArrangements: jest.fn(), syncPendingEvents: jest.fn(), ensureEventAttachmentsSynced: jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
const mockSql: string[] = [];
let mockFail: ((sql: string) => boolean) | null = null;
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    getAllAsync: async (sql: string, params: unknown[] = []) => {
      mockSql.push(sql);
      if (mockFail?.(sql)) throw new Error('disk I/O error');
      return mockRaw.prepare(sql).all(...(params as never[]));
    },
    getFirstAsync: async (sql: string, params: unknown[] = []) => {
      mockSql.push(sql);
      if (mockFail?.(sql)) throw new Error('disk I/O error');
      return mockRaw.prepare(sql).get(...(params as never[])) ?? null;
    },
    runAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).run(...(params as never[])),
  }),
}));

import { at } from './__fixtures__/recordPage';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { shiftDay } from './historyDays';
import { POPULATION_SQL } from './historyQueries';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { chapterBreaksOf } from './recordChapters';
import { chunkEndOf, dayKeysOf, recordSectionsOf } from './recordList';
import { NO_KNOWN_READS, NO_RECORD_ROWS, keepPhotoAnswer, readRecordPage, readRecordRows, withPhotoReads, type KnownReads, type RecordPageData, type RecordRows } from './recordPageReads';
import type { SpineAnalysisRow } from './spineNode';
import type { RecordView } from './recordViews';

const PET = 'pet-1';
const TODAY = '2027-01-20';
const DAYS = 730;
const NYX = { id: PET, name: 'Nyx', species: 'cat' as const };

const run = (sql: string, ...params: (string | number | null)[]) => mockRaw.prepare(sql).run(...(params as never[]));
function event(id: string, type: string, when: Date, pet = PET): void {
  const iso = when.toISOString();
  run(
    `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, created_at, updated_at, synced)
     VALUES (?, ?, ?, ?, 'witnessed', 'manual', ?, ?, 1)`,
    id, pet, type, iso, iso, iso,
  );
}

beforeEach(async () => {
  mockRaw = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockRaw.exec(sql);
  await applyColumnUpgrades(async (sql: string) => {
    try {
      mockRaw.exec(sql);
    } catch {
      /* another schema constant's table */
    }
  });
  run(`INSERT INTO food_items_cache (id, brand, product_name, format, food_type, primary_protein) VALUES ('f1', 'Brand', 'Rabbit', 'wet_food', 'meal', 'rabbit')`);
  mockSql.length = 0;
});
afterEach(() => {
  mockFail = null;
  mockRaw.close();
});

function firstScreen(data: RecordPageData, view: RecordView) {
  const all = recordSectionsOf({ facts: data.facts, view, breaks: chapterBreaksOf(data.chapters, view), itemDays: new Set(data.items.keys()), today: TODAY });
  return all.slice(0, chunkEndOf(data.facts, view, all, 0, 1));
}

/** Two years of a pet logged eight times a day, vomits and doses among the meals: 5,840 entries. */
function seedTwoYears(): void {
  mockRaw.exec('BEGIN');
  for (let n = 0; n < DAYS; n++) {
    const day = shiftDay(TODAY, -n);
    for (let i = 0; i < 8; i++) {
      const id = `e-${n}-${i}`;
      const type = i === 6 && n % 4 === 0 ? 'vomit' : i === 7 ? 'medication' : 'meal';
      event(id, type, at(day, 1 + i * 2, n % 50));
      if (type === 'meal') run(`INSERT INTO meals (id, event_id, pet_id, food_item_id) VALUES (?, ?, ?, 'f1')`, `m-${id}`, id, PET);
      if (type === 'medication') run(`INSERT INTO medication_administrations (id, event_id, pet_id, adherence) VALUES (?, ?, ?, 'given')`, `d-${id}`, id, PET);
    }
  }
  mockRaw.exec('COMMIT');
}

describe('the first screen of a two year record', () => {
  it('reads the record once and a week or so of rows, and never sweeps it for duplicates', async () => {
    seedTwoYears();
    mockSql.length = 0;
    const data = await readRecordPage(PET, TODAY);
    expect(data.facts.population.length).toBe(DAYS * 8);
    expect(data.facts).not.toHaveProperty('duplicates');
    const once = mockSql.length;
    // The population is read once, whatever the record's length.
    expect(mockSql.filter((q) => q === POPULATION_SQL)).toHaveLength(1);
    const rows = await readRecordRows(PET, data.views[0], firstScreen(data, data.views[0]), NO_RECORD_ROWS);
    const read = [...rows.days.values()].flat().length;
    expect(read).toBeGreaterThanOrEqual(40);
    expect(read).toBeLessThanOrEqual(80);
    expect(mockSql.slice(once)).not.toContain(POPULATION_SQL);
  });

  it('is inside 300 ms here, warm (a phone is measured on the phone)', async () => {
    seedTwoYears();
    const open = async () => {
      const from = performance.now();
      const data = await readRecordPage(PET, TODAY, NYX);
      await readRecordRows(PET, data.views[0], firstScreen(data, data.views[0]), NO_RECORD_ROWS);
      return performance.now() - from;
    };
    const cold = await open();
    const runs = [await open(), await open(), await open(), await open()].sort((a, b) => a - b);
    if (process.env.RECORD_TIMING) process.stderr.write(`record first screen: cold ${cold.toFixed(0)} ms, warm ${runs.map((r) => r.toFixed(0)).join(', ')} ms\n`);
    // The best of four: a shared runner's pauses are not this code's.
    expect(runs[0]).toBeLessThan(300);
  }, 30_000);
});

it('names a trial as the trial card does, and a medicine by its regimen before its library name', async () => {
  event('e1', 'meal', at('2026-06-01', 8));
  run(`INSERT INTO diet_trials (id, pet_id, started_at, target_duration_days, status) VALUES ('t1', ?, '2026-08-01', 56, 'active')`, PET);
  run(`INSERT INTO diet_trial_foods (id, diet_trial_id, pet_id, food_item_id, role, food_label, allowed_from) VALUES ('tf', 't1', ?, 'f1', 'primary_diet', 'Rabbit', '2026-08-01')`, PET);
  run(`INSERT INTO medication_items_cache (id, generic_name, brand_name) VALUES ('mi', 'cetirizine', 'Zyrtec')`);
  run(`INSERT INTO medications (id, pet_id, medication_item_id, drug_name, started_at) VALUES ('rg', ?, 'mi', 'Zyrtec 5 mg', '2026-09-01')`, PET);
  const data = await readRecordPage(PET, TODAY);
  expect(data.chapterInput.trials).toMatchObject([{ label: 'Rabbit trial', endedAt: null }]);
  expect(data.medicineNames.get('rg')).toBe('Zyrtec 5 mg');
  expect(data.medicineNames.get('mi')).toContain('Zyrtec');
});

it('a clinic visit cuts a chapter whatever the contacts switch says; a phone call never does', async () => {
  event('e1', 'meal', at('2026-06-01', 8));
  run(`INSERT INTO vet_visits (id, pet_id, visited_at, reason, channel) VALUES ('v1', ?, '2026-10-01', 'Recheck', 'in_clinic')`, PET);
  run(`INSERT INTO vet_visits (id, pet_id, visited_at, reason, channel) VALUES ('v2', ?, '2026-11-20', 'Refill', 'phone')`, PET);
  const data = await readRecordPage(PET, TODAY);
  expect(data.chapterInput.examDays).toEqual(['2026-10-01']);
  expect([...data.items.keys()].sort()).toEqual(['2026-10-01', '2026-11-20']);
});

it('reaches back to a look from before the first entry, so Noticed holds it', async () => {
  event('look', 'check_in', at('2026-05-01', 20));
  run(`INSERT INTO looks (id, event_id, pet_id, outcome, words, local_day, created_at) VALUES ('l', 'look', ?, 'observed', '["hiding"]', '2026-05-01', '2026-05-01T20:00:00Z')`, PET);
  event('e1', 'meal', at('2026-06-01', 8));
  const data = await readRecordPage(PET, TODAY);
  const noticed = data.views.find((v) => v.key === 'noticed')!;
  const sections = firstScreen(data, noticed);
  expect(dayKeysOf(sections)).toEqual(['2026-05-01']);
  const rows = await readRecordRows(PET, noticed, sections, NO_RECORD_ROWS);
  expect(rows.looks.get('2026-05-01')?.map((r) => r.id)).toEqual(['look']);
});

it('reads only the days it does not already hold, and never asks twice for an empty one', async () => {
  event('e1', 'meal', at('2026-06-01', 8));
  event('e2', 'meal', at('2026-06-02', 8));
  const data = await readRecordPage(PET, TODAY);
  const all = data.views[0];
  const one = await readRecordRows(PET, all, [{ kind: 'day', day: '2026-06-02' }], NO_RECORD_ROWS);
  const two = await readRecordRows(PET, all, [{ kind: 'day', day: '2026-06-02' }, { kind: 'day', day: '2026-06-01' }], one);
  expect(two.days.get('2026-06-02')).toBe(one.days.get('2026-06-02'));
  expect(two.days.get('2026-06-01')?.map((r) => r.id)).toEqual(['e1']);
});

it('rejects when the record cannot be read: never an empty record', async () => {
  mockRaw.exec('DROP TABLE events');
  await expect(readRecordPage(PET, TODAY)).rejects.toThrow();
});

describe('what is known of the photos (CUL-3439)', () => {
  const row = (id: string, recommendation: string | null, status = 'completed') => ({ event_id: id, status, recommendation }) as unknown as SpineAnalysisRow;
  const found = (...rows: SpineAnalysisRow[]) => ({ answered: new Set(rows.map((r) => r.event_id)), rows: new Map(rows.map((r) => [r.event_id, r])), failed: new Set<string>() });
  const failed = (...ids: string[]) => ({ answered: new Set<string>(), rows: new Map(), failed: new Set(ids) });
  const says = (k: KnownReads, id: string) => (k.answered.has(id) ? (k.analysis.get(id)?.recommendation ?? 'no read') : 'unanswered');

  it('the newest question wins, entry by entry, whichever answer is last', () => {
    let k = keepPhotoAnswer(NO_KNOWN_READS, found(row('a', 'worth_a_call')), 2);
    // Asked first, back last: old news for a, and the only news for b.
    k = keepPhotoAnswer(k, found(row('a', 'monitor'), row('b', 'worth_a_call')), 1);
    expect([says(k, 'a'), says(k, 'b')]).toEqual(['worth_a_call', 'worth_a_call']);
    k = keepPhotoAnswer(k, found(row('a', 'monitor')), 3);
    expect([says(k, 'a'), says(k, 'b')]).toEqual(['monitor', 'worth_a_call']);
  });

  it('a failed look keeps a call and a pending read, never a calm; an older one changes nothing', () => {
    const k = keepPhotoAnswer(NO_KNOWN_READS, found(row('call', 'worth_a_call'), row('calm', 'monitor'), row('wait', null, 'pending')), 5);
    const after = keepPhotoAnswer(k, failed('call', 'calm', 'wait'), 6);
    expect([says(after, 'call'), says(after, 'calm')]).toEqual(['worth_a_call', 'unanswered']);
    expect(after.analysis.get('calm')).toBeUndefined();
    expect(after.analysis.get('wait')?.status).toBe('pending');
    expect(says(keepPhotoAnswer(k, failed('calm'), 4), 'calm')).toBe('monitor');
  });

  it('a calm asked for before a look that failed is not drawn after it; a call is', () => {
    let k = keepPhotoAnswer(NO_KNOWN_READS, failed('a', 'b', 'c'), 3);
    k = keepPhotoAnswer(k, found(row('a', 'monitor'), row('b', 'worth_a_call'), row('c', null, 'pending')), 2);
    expect([says(k, 'a'), says(k, 'b')]).toEqual(['unanswered', 'worth_a_call']);
    expect(k.analysis.get('c')?.status).toBe('pending');
    // A look asked for after the failure settles it.
    expect(says(keepPhotoAnswer(k, found(row('a', 'monitor')), 4), 'a')).toBe('monitor');
  });

  it('a look that finds the read gone takes it down', () => {
    const k = keepPhotoAnswer(NO_KNOWN_READS, found(row('a', 'worth_a_call')), 1);
    const gone = keepPhotoAnswer(k, { answered: new Set(['a']), rows: new Map(), failed: new Set() }, 2);
    expect(says(gone, 'a')).toBe('no read');
  });

  it('draws only the entries the list holds, and forgets none of the others', () => {
    const k = keepPhotoAnswer(NO_KNOWN_READS, found(row('here', 'worth_a_call'), row('elsewhere', 'worth_a_call')), 1);
    const rows = { ...NO_RECORD_ROWS, days: new Map([[TODAY, [{ id: 'here' }]]]) } as unknown as RecordRows;
    const drawn = withPhotoReads(rows, k);
    expect([...drawn.analysis.keys()]).toEqual(['here']);
    expect([...drawn.answered]).toEqual(['here']);
    expect(withPhotoReads(NO_RECORD_ROWS, k).analysis.size).toBe(0);
    expect(says(k, 'elsewhere')).toBe('worth_a_call');
  });
});

describe('whether the calm looks may be drawn (CUL-3608)', () => {
  const HOUR = 3_600_000;
  const bowl = (id: string, hoursAgo: number, rating: string, pet = PET) => {
    event(id, 'meal', new Date(Date.now() - hoursAgo * HOUR), pet);
    run(`INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating) VALUES (?, ?, ?, 'f1', ?)`, `m-${id}`, id, pet, rating);
  };
  const openFor = async (pet?: { id: string; name: string; species: 'cat' | 'dog' }) => (await readRecordPage(PET, TODAY, pet)).looksOpen;

  it('a pet that eats: they may', async () => {
    [4, 16, 28, 40].forEach((h) => bowl(`b${h}`, h, 'all'));
    expect(await openFor(NYX)).toBe(true);
  });

  it('refused bowls hold them, and another pet’s refusals do not', async () => {
    [4, 16, 28, 40].forEach((h) => bowl(`b${h}`, h, 'all'));
    [2, 14, 26].forEach((h) => bowl(`t${h}`, h, 'refused', 'pet-2'));
    expect(await openFor(NYX)).toBe(true);
    [1, 13, 25].forEach((h) => bowl(`r${h}`, h, 'refused'));
    expect(await openFor(NYX)).toBe(false);
  });

  it('nobody said whose record it is, or named another pet: they are held', async () => {
    bowl('b', 4, 'all');
    expect(await openFor()).toBe(false);
    expect(await openFor({ ...NYX, id: 'pet-2' })).toBe(false);
  });

  it('a trial that cannot be read holds them, and the record is still read', async () => {
    bowl('b', 4, 'all');
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockFail = (sql) => /FROM diet_trials/.test(sql) && /LIMIT 1/.test(sql);
    const data = await readRecordPage(PET, TODAY, NYX);
    expect(data.looksOpen).toBe(false);
    expect(data.facts.population).toHaveLength(1);
    mockFail = null;
    expect(await openFor(NYX)).toBe(true);
  });
});
