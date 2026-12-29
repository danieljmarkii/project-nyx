// Earlier, Later and Around it (CUL-3332; docs/nyx-record-requirements.md §9 criteria 9 and 10),
// over the REAL schema on node:sqlite, as `historyQueries.test.ts` does: the walk is a query, and
// a wrong join passes every mocked test.
//
// Instants are built from local parts and written in both spellings a phone holds (B-514, C-40).

jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('./supabase', () => ({ supabase: {} }));
jest.mock('./sync', () => ({
  syncPendingFeedingArrangements: jest.fn(),
  syncPendingEvents: jest.fn(),
  ensureEventAttachmentsSynced: jest.fn(),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
let mockRaw: InstanceType<typeof DatabaseSync>;
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => ({
    getAllAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).all(...(params as never[])),
    getFirstAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).get(...(params as never[])) ?? null,
    runAsync: async (sql: string, params: unknown[] = []) => mockRaw.prepare(sql).run(...(params as never[])),
  }),
}));

import { fixtureEntries, spell, at, TODAY } from './__fixtures__/recordPage';
import { SYMPTOM_TYPES } from '../constants/eventTypes';
import { readDayPage, readHistoryFacts, readRecordFacts, readWalk } from './historyQueries';
import { dayCountFor } from './historyDays';
import { applyColumnUpgrades, BASE_SCHEMA_SQL } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { readAroundIt, readEntryWalk, walkFiltersOf, type AroundIt } from './recordNeighbours';
import { recordViewsOf, viewFiltersOf } from './recordViews';
import { toLocalDayKey } from './utils';

const PET = 'pet-1';
const ALL_TIME = { fromDay: '2026-05-01', toDay: TODAY };

beforeEach(async () => {
  mockRaw = new DatabaseSync(':memory:');
  mockRaw.exec(BASE_SCHEMA_SQL);
  mockRaw.exec(MEDICATION_SCHEMA_SQL);
  await applyColumnUpgrades(async (sql: string) => {
    try {
      mockRaw.exec(sql);
    } catch {
      /* a table another schema constant owns */
    }
  });
});

interface Opts {
  pet?: string;
  deleted?: boolean;
  confidence?: string | null;
  earliest?: Date;
  latest?: Date;
}
let n = 0;
function event(id: string, type: string, when: Date, o: Opts = {}) {
  const iso = spell(when, n++);
  mockRaw
    .prepare(
      `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, occurred_at_earliest, occurred_at_latest,
                           source, created_at, updated_at, deleted_at, synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, 1)`,
    )
    .run(id, o.pet ?? PET, type, iso, o.confidence === undefined ? 'witnessed' : o.confidence, o.earliest?.toISOString() ?? null, o.latest?.toISOString() ?? null, iso, iso, o.deleted ? iso : null);
}
function meal(id: string, when: Date, rating: string | null = null, o: Opts = {}) {
  event(id, 'meal', when, o);
  mockRaw.prepare(`INSERT OR IGNORE INTO food_items_cache (id, brand, product_name, format, food_type) VALUES ('f1', 'Acme', 'Rabbit', 'dry_kibble', 'meal')`).run();
  mockRaw.prepare(`INSERT INTO meals (id, event_id, pet_id, food_item_id, intake_rating) VALUES (?, ?, ?, 'f1', ?)`).run(`m-${id}`, id, PET, rating);
}
function dose(id: string, when: Date, adherence: string | null, pairedWith: string | null = null) {
  event(id, 'medication', when);
  mockRaw.prepare(`INSERT OR IGNORE INTO medication_items_cache (id, generic_name) VALUES ('d1', 'Prednisone')`).run();
  mockRaw
    .prepare(`INSERT INTO medication_administrations (id, event_id, pet_id, medication_item_id, adherence, paired_event_id) VALUES (?, ?, ?, 'd1', ?, ?)`)
    .run(`a-${id}`, id, PET, adherence, pairedWith);
}
function look(id: string, when: Date, outcome = 'nothing_unusual', localDay = toLocalDayKey(when)) {
  event(id, 'check_in', when);
  mockRaw
    .prepare(`INSERT INTO looks (id, event_id, pet_id, local_day, outcome, words, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '[]', ?, ?)`)
    .run(`l-${id}`, id, PET, localDay, outcome, when.toISOString(), when.toISOString());
}
function seedRecord() {
  for (const e of fixtureEntries()) {
    if (e.type === 'meal') meal(e.id, e.at);
    else if (e.type === 'medication') dose(e.id, e.at, e.dose ?? null);
    else event(e.id, e.type, e.at);
  }
  look('look-1', at('2026-08-18', 9));
  look('look-2', at('2026-12-01', 9));
  event('gone', 'vomit', at('2026-12-02', 9), { deleted: true });
  event('other-pet', 'vomit', at('2026-12-02', 9), { pet: 'pet-2' });
}
const entry = (id: string, eventType: string) => ({ id, petId: PET, eventType });

/** Step from one end to the other through `readEntryWalk`, the way the buttons do. */
async function stepThrough(startId: string, eventType: string, view: string | null): Promise<string[]> {
  const ids = [startId];
  for (let guard = 0; guard < 2000; guard++) {
    const walk = await readEntryWalk(entry(ids[ids.length - 1], eventType), view, TODAY);
    if (!walk?.later) return ids;
    ids.push(walk.later.id);
  }
  throw new Error('the walk never ended');
}

describe('the walk (criterion 9)', () => {
  it('holds exactly the entries of every view, in the list’s order, and its length is the count', async () => {
    seedRecord();
    const facts = await readRecordFacts(PET, ALL_TIME);
    const views = recordViewsOf(facts, TODAY);
    expect(views.map((v) => v.key)).toEqual(expect.arrayContaining(['all', 'vomit', 'cough_sneeze', 'diarrhea', 'noticed', 'weight', 'eating', 'medicine']));
    for (const view of views) {
      const walk = await readWalk(PET, walkFiltersOf(view.key)!, TODAY);
      // The list: History's own pages for the view's filters, newest day first.
      const listed: { id: string; day: string; ms: number }[] = [];
      let counted = 0;
      for (const filter of viewFiltersOf(view)) {
        const page = await readDayPage(PET, { range: ALL_TIME, filter, search: null }, null, 100_000);
        for (const d of page.days) for (const r of d.rows) listed.push({ id: r.id, day: d.day, ms: Date.parse(r.occurred_at) });
        for (const f of (await readHistoryFacts(PET, ALL_TIME)).days.values()) counted += dayCountFor(f, filter) ?? 0;
      }
      listed.sort((a, b) => a.day.localeCompare(b.day) || a.ms - b.ms || (a.id < b.id ? -1 : 1));
      expect([view.key, walk.map((w) => w.id)]).toEqual([view.key, listed.map((l) => l.id)]);
      if (view.kind !== 'noticed') expect([view.key, walk.length]).toEqual([view.key, counted]);
    }
  });

  it('every symptom has a walk of its own, so a new one never falls through', () => {
    for (const type of SYMPTOM_TYPES) expect([type, walkFiltersOf(type)]).toEqual([type, [{ kind: 'type', type }]]);
    expect(walkFiltersOf('check_in')).toBeNull();
    expect(walkFiltersOf('nonsense')).toBeNull();
    expect(walkFiltersOf(null)).toBeNull();
  });

  it('steps one at a time from the first to the last, and stops at each end', async () => {
    seedRecord();
    const expected = (await readWalk(PET, walkFiltersOf('cough_sneeze')!, TODAY)).map((e) => e.id);
    expect(expected.length).toBeGreaterThan(20);
    expect(await stepThrough(expected[0], 'cough', 'cough_sneeze')).toEqual(expected);
    const first = await readEntryWalk(entry(expected[0], 'cough'), 'cough_sneeze', TODAY);
    expect(first).toMatchObject({ earlier: null, position: { at: 1, of: expected.length }, view: 'cough_sneeze' });
    const last = await readEntryWalk(entry(expected[expected.length - 1], 'cough'), 'cough_sneeze', TODAY);
    expect(last).toMatchObject({ later: null, position: { at: expected.length, of: expected.length } });
  });

  it('from anywhere but Record it walks the same type, and says so by carrying no view', async () => {
    seedRecord();
    const coughs = (await readWalk(PET, [{ kind: 'type', type: 'cough' }], TODAY)).map((e) => e.id);
    const walk = await readEntryWalk(entry(coughs[1], 'cough'), null, TODAY);
    expect(walk).toEqual({
      earlier: expect.objectContaining({ id: coughs[0] }),
      later: expect.objectContaining({ id: coughs[2] }),
      position: { at: 2, of: coughs.length },
      view: null,
    });
  });

  it('a view that does not hold the entry gives way to its own type', async () => {
    event('v1', 'vomit', at('2026-06-01', 9));
    event('i1', 'itch', at('2026-06-02', 9));
    event('i2', 'itch', at('2026-06-03', 9));
    // Opened from Vomiting, then edited to an itch.
    expect(await readEntryWalk(entry('i1', 'itch'), 'vomit', TODAY)).toMatchObject({ earlier: null, later: { id: 'i2' }, view: null });
  });

  it('a look walks the looks with no number, from Noticed and from All alike', async () => {
    event('v1', 'vomit', at('2026-06-01', 9));
    look('k1', at('2026-06-01', 10));
    look('k2', at('2026-06-02', 10));
    for (const view of ['noticed', 'all', null]) {
      expect(await readEntryWalk(entry('k1', 'check_in'), view, TODAY)).toMatchObject({ earlier: null, later: { id: 'k2' }, position: null });
    }
    // And under All an entry is never followed by a look the count leaves out.
    expect(await readEntryWalk(entry('v1', 'vomit'), 'all', TODAY)).toMatchObject({ later: null, position: { at: 1, of: 1 } });
  });

  it('an entry dated after today has no place in any walk', async () => {
    seedRecord();
    const future = fixtureEntries().find((e) => toLocalDayKey(e.at) > TODAY)!;
    expect(await readEntryWalk(entry(future.id, future.type), 'all', TODAY)).toBeNull();
  });
});

describe('Around it (criterion 10)', () => {
  const DAY = '2026-06-10';
  const around = (id: string, eventType: string, when: Date): Promise<AroundIt | null> =>
    readAroundIt({ id, petId: PET, eventType, occurredAt: when.toISOString() });

  it('every entry within four hours either side, the same day, and no other', async () => {
    const t = at(DAY, 12);
    event('v', 'vomit', t);
    meal('edge-before', at(DAY, 8));
    meal('out-before', at(DAY, 7, 59));
    dose('dose', at(DAY, 11, 15), 'given');
    event('w', 'weight_check', at(DAY, 12));
    look('k', at(DAY, 13));
    event('edge-after', 'itch', at(DAY, 16));
    event('out-after', 'itch', at(DAY, 16, 1));
    event('gone', 'itch', at(DAY, 12, 5), { deleted: true });
    event('theirs', 'itch', at(DAY, 12, 5), { pet: 'pet-2' });
    const a = (await around('v', 'vomit', t))!;
    const all = [...a.before, ...a.after];
    expect(all.map((r) => r.id).sort()).toEqual(['dose', 'edge-after', 'edge-before', 'k', 'w']);
    expect(a.before.map((r) => [r.id, r.when])).toEqual([['edge-before', '4 h before'], ['dose', '45 min before']]);
    expect(Object.fromEntries(a.after.map((r) => [r.id, r.when]))).toEqual({ w: 'same time', k: '1 h after', 'edge-after': '4 h after' });
    expect(a.self).toEqual({ category: 'symptom', title: 'This vomit', when: null });
    expect(a.orderMayDiffer).toBe(false);
  });

  it('midnight ends it: last evening’s dinner is another day', async () => {
    const t = at(DAY, 1);
    event('v', 'vomit', t);
    meal('dinner', at('2026-06-09', 22));
    expect(await around('v', 'vomit', t)).toBeNull();
    meal('snack', at(DAY, 0, 0));
    expect((await around('v', 'vomit', t))!.before.map((r) => r.id)).toEqual(['snack']);
  });

  it('a meal says how it went and a dose says whether it went in, never more than was recorded', async () => {
    const t = at(DAY, 12);
    event('v', 'vomit', t);
    meal('refused', at(DAY, 9), 'refused');
    meal('picked', at(DAY, 10), 'picked');
    meal('unrated', at(DAY, 11));
    dose('missed', at(DAY, 11, 10), 'missed');
    dose('doubt', at(DAY, 10, 1), null, 'picked');
    const rows = Object.fromEntries((await around('v', 'vomit', t))!.before.map((r) => [r.id, r]));
    expect(rows.refused.detail).toBe('Acme · Rabbit · dry · refused');
    expect(rows.picked.detail).toBe('Acme · Rabbit · dry · picked at');
    expect(rows.unrated.detail).toBe('Acme · Rabbit · dry');
    expect(rows.missed).toMatchObject({ title: 'Prednisone', detail: 'missed' });
    expect(rows.doubt.detail).toMatch(/picked at · unconfirmed$/);
  });

  it('a run of meals the day card folds is opened here, one row each', async () => {
    const t = at(DAY, 12);
    event('v', 'vomit', t);
    for (const h of [9, 10, 11]) meal(`m${h}`, at(DAY, h), 'all');
    expect((await around('v', 'vomit', t))!.before.map((r) => [r.id, r.detail])).toEqual(
      ['m9', 'm10', 'm11'].map((id) => [id, 'Acme · Rabbit · dry · all eaten']),
    );
  });

  it('a found entry prints its own time, no gap, and says the order may differ', async () => {
    const t = at(DAY, 7);
    event('v', 'vomit', t, { confidence: 'window', latest: t });
    meal('m', at(DAY, 6), 'all');
    const a = (await around('v', 'vomit', t))!;
    expect(a.self.when).toMatch(/^found by /);
    expect(a.before[0].when).toMatch(/^0?6:00/);
    expect(a.before[0].when).not.toMatch(/before|after/);
    expect(a.orderMayDiffer).toBe(true);
  });

  it('a found neighbour does the same to an exact entry, and an estimated one keeps its ~', async () => {
    const t = at(DAY, 9);
    event('i', 'itch', t);
    event('v', 'vomit', at(DAY, 10), { confidence: 'window', earliest: at(DAY, 2), latest: at(DAY, 10) });
    event('s', 'sneeze', at(DAY, 11), { confidence: 'estimated' });
    const a = (await around('i', 'itch', t))!;
    expect(a.after.map((r) => r.when)).toEqual([expect.stringMatching(/^between /), expect.stringMatching(/^~/)]);
    expect(a.orderMayDiffer).toBe(true);
    mockRaw.prepare(`UPDATE events SET deleted_at = 'x' WHERE id = 'v'`).run();
    expect((await around('i', 'itch', t))!).toMatchObject({ after: [{ id: 's' }], orderMayDiffer: true });
  });

  it('a found window reaches from its start: a refused breakfast inside it is listed', async () => {
    const t = at(DAY, 14);
    event('v', 'vomit', t, { confidence: 'window', earliest: at(DAY, 6), latest: t });
    meal('breakfast', at(DAY, 7), 'refused');
    meal('too-early', at(DAY, 1, 59));
    expect((await around('v', 'vomit', t))!.before.map((r) => r.id)).toEqual(['breakfast']);
  });

  it('a look uses its own day, a day off its instant’s for an owner who crossed a zone', async () => {
    const t = at(DAY, 0, 30);
    look('k', t, 'nothing_unusual', '2026-06-09');
    event('v', 'vomit', at('2026-06-09', 23, 30));
    event('other-day', 'itch', at(DAY, 1));
    const a = (await around('k', 'check_in', t))!;
    expect(a.before.map((r) => r.id)).toEqual(['v']);
    expect(a.after).toEqual([]);
    expect(a.self.title).toBe('What you noticed');
    // Its list IS that evening's, so only what came after midnight is left out.
    expect(a.leftOut).toEqual({ eveningBefore: false, afterMidnight: true });
  });

  it('a row with no stored confidence prints its clock time, never a gap (C-10)', async () => {
    const t = at(DAY, 12);
    event('v', 'vomit', t);
    meal('legacy', at(DAY, 11), null, { confidence: null });
    expect((await around('v', 'vomit', t))!.before[0].when).toMatch(/^11:00/);
  });

  it('says which side of midnight is left out when four hours, or a found window, reach past it', async () => {
    const left = async (id: string, h: number, o: Opts = {}) => {
      const t = at(DAY, h);
      event(id, 'itch', t, o);
      event(`${id}-near`, 'sneeze', at(DAY, h, 5));
      return (await around(id, 'itch', t))!.leftOut;
    };
    expect(await left('three', 3)).toEqual({ eveningBefore: true, afterMidnight: false });
    expect(await left('four', 4)).toEqual({ eveningBefore: false, afterMidnight: false });
    expect(await left('found', 7, { confidence: 'window', earliest: at('2026-06-09', 22), latest: at(DAY, 7) })).toEqual({ eveningBefore: true, afterMidnight: false });
    expect(await left('late', 23)).toEqual({ eveningBefore: false, afterMidnight: true });
  });

  it('a found entry with no window edges still says the order may differ', async () => {
    const t = at(DAY, 12);
    event('v', 'vomit', t, { confidence: 'window' });
    meal('m', at(DAY, 11));
    expect((await around('v', 'vomit', t))!.orderMayDiffer).toBe(true);
  });

  it('nothing else that close is null, not an empty list', async () => {
    const t = at(DAY, 12);
    event('v', 'vomit', t);
    expect(await around('v', 'vomit', t)).toBeNull();
  });
});
