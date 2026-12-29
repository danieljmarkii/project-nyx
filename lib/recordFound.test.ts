// Record's search, filters and date ranges (CUL-3331): every filter, in every date range, with
// and without words, over the real schema. Done when: the chart's matches equal the list's, and
// both equal what History's own page would list.
//
// symptom-list-ok: test data, one record holding several kinds; it decides no membership.

jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('./supabase', () => ({ supabase: {} }));
jest.mock('./sync', () => ({ syncPendingFeedingArrangements: jest.fn(), syncPendingEvents: jest.fn(), ensureEventAttachmentsSynced: jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
let mockFail: ((sql: string) => boolean) | null = null;
const mockCheck = (sql: string) => {
  if (mockFail?.(sql)) throw new Error('disk I/O error');
};
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    getAllAsync: async (sql: string, params: unknown[] = []) => {
      mockCheck(sql);
      return mockRaw.prepare(sql).all(...(params as never[]));
    },
    getFirstAsync: async (sql: string, params: unknown[] = []) => {
      mockCheck(sql);
      return mockRaw.prepare(sql).get(...(params as never[])) ?? null;
    },
    runAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).run(...(params as never[])),
  }),
}));

import { at, spell } from './__fixtures__/recordPage';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { TYPE_SHEET_ORDER } from './historyControls';
import { shiftDay, type HistoryFilter } from './historyDays';
import { readDayPage } from './historyQueries';
import { offeredWindows, type HistoryWindowKey } from './historyWindows';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { MATCH_SHADE_FLOOR, chartSpokenOf, recordChartLayoutOf, type RecordChartInput } from './recordChart';
import { findFactsOf, readFoundView } from './recordFound';
import { gapTextOf, headerPartsOf, recordSectionsOf, shownRowsOf } from './recordList';
import { NO_RECORD_ROWS, readRecordPage, readRecordRows, type RecordPageData } from './recordPageReads';
import { actsAs, type RecordView } from './recordViews';
import { captionOf, foundIn, weekInRange } from './recordWeeks';

const PET = { id: 'pet-1', name: 'Nyx', species: 'cat' as const, sex: 'female' as const };
const TODAY = '2027-01-20';
const START = '2026-10-05';

const run = (sql: string, ...params: (string | number | null)[]) => mockRaw.prepare(sql).run(...(params as never[]));
let made = 0;
function event(id: string, type: string, when: Date, note: string | null = null, pet = PET.id): void {
  const iso = spell(when, made++);
  run(
    `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, notes, created_at, updated_at, synced)
     VALUES (?, ?, ?, ?, 'witnessed', 'manual', ?, ?, ?, 1)`,
    id, pet, type, iso, note, iso, iso,
  );
}
function meal(id: string, when: Date, food: string, rating: string | null = null, note: string | null = null, pet = PET.id): void {
  event(id, 'meal', when, note, pet);
  run('INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating) VALUES (?, ?, ?, ?, ?)', `m-${id}`, id, pet, food, rating);
}
function dose(id: string, when: Date, adherence: string | null, regimen: string | null, item: string | null): void {
  event(id, 'medication', when);
  run('INSERT INTO medication_administrations (id, event_id, pet_id, medication_id, medication_item_id, adherence) VALUES (?, ?, ?, ?, ?, ?)', `a-${id}`, id, PET.id, regimen, item, adherence);
}
const photo = (id: string) => run(`INSERT INTO event_attachments (id, event_id, pet_id, local_uri, storage_path) VALUES (?, ?, ?, 'a', 'b')`, `p-${id}`, id, PET.id);
const link = (id: string) => run(`INSERT INTO event_links (id, event_id, pet_id, source, url) VALUES (?, ?, ?, 'link', 'https://example.com')`, `l-${id}`, id, PET.id);

beforeEach(async () => {
  jest.useFakeTimers({ now: at(TODAY, 12), doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout'] });
  mockFail = null;
  made = 0;
  mockRaw = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockRaw.exec(sql);
  await applyColumnUpgrades(async (sql: string) => {
    try {
      mockRaw.exec(sql);
    } catch {
      /* another schema constant's table */
    }
  });
  mockRaw.exec('BEGIN');
  run(`INSERT INTO food_items_cache (id, brand, product_name, format, food_type) VALUES ('rabbit', 'Brand', 'Rabbit 50% pate', 'wet_food', 'meal'), ('salmon', 'Other', 'Salmon bites', 'treat', 'treat')`);
  run(`INSERT INTO medication_items_cache (id, generic_name, brand_name) VALUES ('mi', 'maropitant', 'Cerenia')`);
  run(`INSERT INTO medications (id, pet_id, medication_item_id, drug_name, started_at) VALUES ('rg', ?, 'mi', 'Cerenia', '2026-11-01')`, PET.id);
  run(`INSERT INTO medications (id, pet_id, drug_name, started_at, status, ended_at) VALUES ('old', ?, 'Metronidazole', '2026-10-10', 'completed', '2026-10-20')`, PET.id);
  run(`INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, reason, channel) VALUES ('v', ?, '2026-12-28', 'Riverside', 'Recheck', 'in_clinic')`, PET.id);
  run(`INSERT INTO diet_trials (id, pet_id, started_at, target_duration_days, status) VALUES ('t', ?, '2026-12-15', 56, 'active')`, PET.id);
  let i = 0;
  for (let day = START; day <= TODAY; day = shiftDay(day, 1), i++) {
    if (day >= '2026-11-20' && day <= '2026-11-29') continue; // nothing logged at all
    // Both edges of the day: a row placed by its UTC day would move in every zone but one.
    meal(`rab-${day}`, at(day, 0, 0), 'rabbit', i % 9 === 0 ? 'refused' : null);
    if (i % 4 === 0) meal(`sal-${day}`, at(day, 23, 59), 'salmon', null, i % 8 === 0 ? 'left it by\nthe  sofa' : null);
    if (i % 6 === 1) event(`vom-${day}`, 'vomit', at(day, 23, 58), i % 12 === 1 ? 'on the sofa' : null);
    if (i % 12 === 1) photo(`vom-${day}`);
    if (i % 24 === 1) link(`vom-${day}`);
    if (i % 17 === 3) event(`cou-${day}`, 'cough', at(day, 9));
    if (day >= '2026-11-05' && day <= '2026-12-20' && i % 3 === 0) dose(`dose-${day}`, at(day, 20), i % 2 === 0 ? 'refused' : null, 'rg', 'mi');
    if (day >= '2026-10-10' && day <= '2026-10-14') dose(`old-${day}`, at(day, 8), 'given', 'old', null);
  }
  event('weigh', 'weight_check', at('2026-12-28', 10), 'on the sofa scale');
  for (const day of ['2026-11-22', '2027-01-18']) {
    event(`look-${day}`, 'check_in', at(day, 20));
    run(`INSERT INTO looks (id, event_id, pet_id, outcome, words, local_day, created_at) VALUES (?, ?, ?, 'observed', '["hiding"]', ?, ?)`, `lk-${day}`, `look-${day}`, PET.id, day, at(day, 20).toISOString());
  }
  event('later', 'vomit', at('2027-02-01', 12), 'sofa'); // dated after today: in no date range
  meal('theirs', at('2027-01-19', 12), 'rabbit', null, 'sofa', 'pet-2');
  mockRaw.exec('COMMIT');
});
afterEach(() => {
  mockRaw.close();
  jest.useRealTimers();
});

const load = () => readRecordPage(PET.id, TODAY);
const inputOf = (data: RecordPageData, view: RecordView): RecordChartInput => ({
  facts: data.facts, weeks: data.weeks, chapters: data.chapters, views: data.views, view, visitDays: data.chapterInput.examDays,
  weighIns: data.weighIns, looks: data.looks, lookPet: PET, medicineNames: data.medicineNames, today: data.today,
});
const sectionsOf = (data: RecordPageData, view: RecordView) =>
  recordSectionsOf({ facts: data.facts, view, breaks: [], itemDays: new Set(data.items.keys()), today: TODAY });

/** The ids the list draws, by day, through the functions the list draws with. */
async function listed(data: RecordPageData, view: RecordView): Promise<Map<string, string[]>> {
  const sections = sectionsOf(data, view);
  const rows = await readRecordRows(PET.id, view, sections, NO_RECORD_ROWS);
  const from = actsAs(view) === 'noticed' ? rows.looks : rows.days;
  const out = new Map<string, string[]>();
  for (const s of sections) {
    const ids = s.kind === 'day' ? shownRowsOf(from.get(s.day) ?? [], view).map((r) => r.id).sort() : [];
    if (s.kind === 'day' && ids.length > 0) out.set(s.day, ids);
  }
  return out;
}

const ALL: HistoryFilter = { kind: 'all' };
const LONG: HistoryWindowKey = { kind: 'all' };

describe('every filter, in every date range, with and without words', () => {
  it('the chart, the list and History\'s own page hold the same entries', async () => {
    const data = await load();
    const { windowFacts } = await findFactsOf(PET, data);
    const windows: HistoryWindowKey[] = [...offeredWindows(windowFacts), { kind: 'month', month: '2026-11' }];
    expect(windows.map((w) => w.kind)).toEqual(expect.arrayContaining(['all', 'today', 'last', 'trial', 'visit', 'month']));
    expect(data.courses).toHaveLength(2);
    const filters: HistoryFilter[] = [
      ALL, { kind: 'symptoms' }, { kind: 'photographed' }, { kind: 'noted' }, { kind: 'linked' }, { kind: 'noticed' },
      ...TYPE_SHEET_ORDER.filter((type) => ['vomit', 'cough', 'meal', 'medication', 'weight_check', 'itch'].includes(type)).map((type): HistoryFilter => ({ kind: 'type', type })),
      ...data.courses.map((c): HistoryFilter => ({ kind: 'course', courseKey: c.key })),
    ];
    expect(filters).toHaveLength(14);
    let holding = 0;
    for (const filter of filters) {
      for (const window of windows) {
        for (const search of [null, 'sofa', 'rabbit', 'vomit', 'cerenia', '50%', 'by the sofa']) {
          const name = JSON.stringify({ filter, window, search });
          const view = await readFoundView(PET, data, { filter, window, search });
          const { range } = view.found!;
          const page = await readDayPage(PET.id, { range, filter, search }, null, Number.POSITIVE_INFINITY);
          const history = new Map(page.days.map((d) => [d.day, d.rows.map((r) => r.id).sort()]));
          expect([name, new Map([...(await listed(data, view))].sort())]).toEqual([name, new Map([...history].sort())]);

          const layout = recordChartLayoutOf(inputOf(data, view), 358)!;
          const weeks = data.weeks.map((w) => {
            const within = weekInRange(w, range);
            const rows = within === null ? 0 : [...history].reduce((n, [day, ids]) => (day >= within.fromDay && day <= within.toDay ? n + ids.length : n), 0);
            expect([name, within === null ? 0 : foundIn(view.found!, within)]).toEqual([name, rows]);
            return rows;
          });
          const held = weeks.filter((n) => n > 0);
          // A date range alone is All's own drawing over its days, never a bar of everything logged.
          if (filter.kind === 'all' && search === null) {
            expect([name, layout.matches.length]).toEqual([name, 0]);
            const lead = data.views.find((v) => v.kind === 'symptom')!;
            const logged = [...data.facts.days.values()].filter((f) => f.day >= range.fromDay && f.day <= range.toDay).reduce((n, f) => n + lead.types.reduce((k, t) => k + (f.byType[t] ?? 0), 0), 0);
            expect(layout.chapters[0].symptom.length).toBeGreaterThanOrEqual(logged);
            expect(layout.chapters[0].symptom.length > 0).toBe([...data.facts.days.values()].some((f) => f.day >= range.fromDay && f.day <= range.toDay && (f.byType.vomit ?? 0) + (f.byType.cough ?? 0) > 0));
            continue;
          }
          expect([name, layout.matches.length]).toEqual([name, held.length]);
          if (held.length > 0) holding += 1;
          // The fullest week is the darkest, and the order of shades is the order of counts.
          if (filter.kind !== 'noticed' && held.length > 0) {
            expect(layout.matches.map((m) => m.shade)).toEqual(held.map((n) => MATCH_SHADE_FLOOR + (1 - MATCH_SHADE_FLOOR) * (n / Math.max(...held))));
          }
        }
      }
    }
    // Not vacuous: most of the grid finds something, and some of it nothing.
    expect(holding).toBeGreaterThan(150);
    expect(holding).toBeLessThan(filters.length * windows.length * 7);
  });
});

describe('what the page says about it', () => {
  it('a search counts nothing, says no absence, and names the week the marker is on', async () => {
    const data = await load();
    const view = await readFoundView(PET, data, { filter: ALL, window: LONG, search: 'cough' });
    const sections = sectionsOf(data, view);
    expect(sections.every((s) => s.kind === 'day')).toBe(true);
    const day = (sections[0] as { day: string }).day;
    expect(headerPartsOf(data.facts.days.get(day)!, view, { isToday: false, hasItems: false })).toEqual([]);
    const caption = (d: string) => captionOf({ ...inputOf(data, view), day: d });
    expect(caption(day)).toMatchObject({ title: 'In your search', count: 'found here' });
    // An answered look in the empty week: not nothing, and not a match. The next week holds neither.
    expect(caption('2026-11-24')).toMatchObject({ count: 'nothing found' });
    expect(caption('2026-10-14')!.count).toBe('nothing found');
    expect(chartSpokenOf(inputOf(data, view), day)).toMatch(/^found here, /);
    for (const d of data.weeks.map((w) => w.range.toDay)) expect(caption(d)!.count).not.toMatch(/\d/);
  });

  it('a filter keeps its count, its gaps, and what a count of meals or doses has to carry', async () => {
    const data = await load();
    const on = async (filter: HistoryFilter, day: string, window: HistoryWindowKey = LONG) => {
      const view = await readFoundView(PET, data, { filter, window, search: null });
      return { view, count: captionOf({ ...inputOf(data, view), day })!.count };
    };
    const photos = await on({ kind: 'photographed' }, '2026-10-06');
    expect(photos.count).toBe('1 with a photo');
    expect((await on({ kind: 'photographed' }, '2026-10-14')).count).toBe('no photo logged');
    const gap = sectionsOf(data, photos.view).find((s) => s.kind === 'no-match')!;
    expect(gapTextOf(gap as never, photos.view, TODAY)).toMatch(/, no photo logged$/);
    // The ten days nobody logged are never "no photo".
    expect(sectionsOf(data, photos.view)).toContainEqual({ kind: 'unlogged', fromDay: '2026-11-20', toDay: '2026-11-29' });
    expect((await on({ kind: 'type', type: 'meal' }, '2026-10-06')).count).toMatch(/meals and \d treats?, 1 meal refused/);
    const cerenia = data.courses.find((c) => c.name === 'Cerenia')!;
    expect((await on({ kind: 'course', courseKey: cerenia.key }, '2026-11-11')).count).toMatch(/logged, .*(not given in full|unconfirmed)/);
    const old = data.courses.find((c) => c.name === 'Metronidazole')!;
    const ended = await on({ kind: 'course', courseKey: old.key }, '2026-10-12');
    // A course that ended claims nothing about the days after it.
    expect(sectionsOf(data, ended.view).every((s) => s.kind !== 'chapter' && ('day' in s ? s.day : s.toDay) <= '2026-10-20')).toBe(true);
    expect((await on({ kind: 'noticed' }, '2027-01-18')).count).toBeNull();
  });

  it('a date range alone is everything in it: the visit, the look, the empty days and no other day', async () => {
    const data = await load();
    const visit = await readFoundView(PET, data, { filter: ALL, window: { kind: 'visit' }, search: null });
    const days = sectionsOf(data, visit).flatMap((s) => (s.kind === 'day' ? [s.day] : []));
    expect([days[0], days[days.length - 1]]).toEqual([TODAY, '2026-12-28']);
    const november = await readFoundView(PET, data, { filter: ALL, window: { kind: 'month', month: '2026-11' }, search: null });
    // The look on the 22nd is a day of its own in the empty stretch.
    expect(sectionsOf(data, november).filter((s) => s.kind === 'unlogged')).toEqual([
      { kind: 'unlogged', fromDay: '2026-11-23', toDay: '2026-11-29' },
      { kind: 'unlogged', fromDay: '2026-11-20', toDay: '2026-11-21' },
    ]);
    const layout = recordChartLayoutOf(inputOf(data, november), 358)!;
    expect(layout.maxOffset - layout.minOffset).toBe(29);
    expect(layout.also).toMatch(/Noticed/);
    const october = await readFoundView(PET, data, { filter: ALL, window: { kind: 'month', month: '2026-10' }, search: null });
    const quiet = recordChartLayoutOf(inputOf(data, october), 358)!;
    expect(quiet.also).not.toMatch(/Noticed/);
    // Picking a date range never changes the chart's height.
    expect(quiet.plotH).toBe(recordChartLayoutOf(inputOf(data, data.views[0]), 358)!.plotH);
    expect(layout.chapters).toHaveLength(1);
  });

  it('nothing in the range is no list at all, so the quiet state speaks', async () => {
    const data = await load();
    const view = await readFoundView(PET, data, { filter: { kind: 'type', type: 'weight_check' }, window: { kind: 'last', days: 7 }, search: null });
    expect(sectionsOf(data, view)).toEqual([]);
  });
});

it('a read that fails rejects, and is asked again: never "nothing matches" (C-12)', async () => {
  const data = await load();
  const ask = { filter: ALL, window: LONG, search: 'sofa' };
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockFail = (sql) => sql.includes('diet_trials');
  await expect(readFoundView(PET, data, ask)).rejects.toThrow();
  mockFail = null;
  expect((await readFoundView(PET, data, ask)).found!.days.size).toBeGreaterThan(0);
  mockFail = (sql) => sql.includes('LIKE');
  await expect(readFoundView(PET, data, ask)).rejects.toThrow();
});
