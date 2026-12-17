// History's *With a video or link* against the REAL schema on node:sqlite (Links PR-10,
// CUL-3191; spec docs/nyx-links-requirements.md §2.3 (B), criterion 12). The filter, its
// count, the row's flag and the record's first day all run the production SQL over the
// production DDL, so a join that multiplied a log, or a predicate that forgot the log half
// of "live", reds here rather than on a phone.
//
// Instants are built from LOCAL components (B-514).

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

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { dayFactsOn, windowTotalOf, type DayRange, type HistoryFilter } from './historyDays';
import { readDayPage, readHistoryFacts, type DayPage, type DayPageScope } from './historyQueries';
import { toLocalDayKey } from './utils';

const PET = 'pet-1';
const OTHER_PET = 'pet-2';
const RANGE: DayRange = { fromDay: '2026-09-01', toDay: '2026-09-21' };
const LINKED: HistoryFilter = { kind: 'linked' };
const ALL: HistoryFilter = { kind: 'all' };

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

const localAt = (day: number, h: number, m = 0) => new Date(2026, 8, day, h, m, 0);
const hydrated = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, '+00:00');
const dayOf = (d: Date) => toLocalDayKey(d);

function insertEvent(id: string, at: Date, type: string, opts: { pet?: string; deleted?: boolean; notes?: string | null } = {}) {
  const iso = hydrated(at);
  mockRaw
    .prepare(
      `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, notes,
                           source, created_at, updated_at, deleted_at, synced)
       VALUES (?, ?, ?, ?, 'witnessed', ?, 'manual', ?, ?, ?, 1)`,
    )
    .run(id, opts.pet ?? PET, type, iso, opts.notes ?? null, iso, iso, opts.deleted ? iso : null);
}

/** One clip or link on a log. `pet` is the item's own frozen pet_id (BKL-3). */
function insertItem(id: string, eventId: string, opts: { pet?: string; removed?: boolean; title?: string | null; source?: 'link' | 'device' } = {}) {
  const source = opts.source ?? 'link';
  mockRaw
    .prepare(
      `INSERT INTO event_links (id, event_id, pet_id, source, url, title, label, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, '2026-09-10T00:00:00.000Z', '2026-09-10T00:00:00.000Z', ?)`,
    )
    .run(
      id,
      eventId,
      opts.pet ?? PET,
      source,
      source === 'link' && !opts.removed ? 'https://youtu.be/abc' : null,
      opts.removed ? null : (opts.title ?? null),
      opts.removed ? '2026-09-11T00:00:00.000Z' : null,
    );
}

const scopeOf = (filter: HistoryFilter, search: string | null = null): DayPageScope => ({ range: RANGE, filter, search });

async function allPages(scope: DayPageScope): Promise<DayPage[]> {
  const pages: DayPage[] = [];
  let page = await readDayPage(PET, scope, null);
  pages.push(page);
  for (let guard = 0; page.next !== null && guard < 100; guard++) {
    page = await readDayPage(PET, scope, page.next);
    pages.push(page);
  }
  return pages;
}

const idsOf = (pages: readonly DayPage[]) => pages.flatMap((p) => p.days.flatMap((d) => d.rows.map((r) => r.id)));

/**
 * A record that exercises every way an item can be live or not:
 *   cough-two  : two live links on one log            → ONE log
 *   meal-clip  : a phone clip marker on a meal          → one log
 *   vomit-gone : its only item removed                  → none
 *   vomit-dead : a live item on a REMOVED log           → none (the log half of "live")
 *   other-moved: a log moved to this pet, its item's pet_id still the old pet → this pet's
 *   plain      : nothing attached                        → none
 *   other-pet  : another pet's linked log                → never here
 */
function seed() {
  insertEvent('cough-two', localAt(3, 9), 'cough');
  insertItem('i-1', 'cough-two', { title: 'Honk at the door' });
  insertItem('i-2', 'cough-two');
  insertEvent('meal-clip', localAt(3, 18), 'meal');
  insertItem('i-3', 'meal-clip', { source: 'device' });
  insertEvent('vomit-gone', localAt(5, 7), 'vomit');
  insertItem('i-4', 'vomit-gone', { removed: true });
  insertEvent('vomit-dead', localAt(6, 7), 'vomit', { deleted: true });
  insertItem('i-5', 'vomit-dead');
  insertEvent('other-moved', localAt(8, 12), 'other');
  insertItem('i-6', 'other-moved', { pet: OTHER_PET });
  insertEvent('plain', localAt(8, 13), 'cough');
  insertEvent('other-pet', localAt(8, 14), 'cough', { pet: OTHER_PET });
  insertItem('i-7', 'other-pet', { pet: OTHER_PET });
}

describe('With a video or link — the filter and its count are of LOGS (criterion 12)', () => {
  it('the filter lists each live-linked log once, and nothing else', async () => {
    seed();
    const ids = idsOf(await allPages(scopeOf(LINKED)));
    expect(ids.sort()).toEqual(['cough-two', 'meal-clip', 'other-moved']);
  });

  it('the count equals the list: two items on one log count one', async () => {
    seed();
    const facts = await readHistoryFacts(PET, RANGE);
    expect(dayFactsOn(facts.days, dayOf(localAt(3, 9))).linked).toBe(2); // the cough and the meal
    expect(windowTotalOf(facts.days, LINKED)).toEqual({ count: 3, days: 2 });
    const listed = idsOf(await allPages(scopeOf(LINKED)));
    expect(windowTotalOf(facts.days, LINKED)?.count).toBe(listed.length);
  });

  it('a removed item, or a live item on a removed log, never counts or lists', async () => {
    seed();
    const facts = await readHistoryFacts(PET, RANGE);
    expect(dayFactsOn(facts.days, dayOf(localAt(5, 7))).linked).toBe(0);
    expect(dayFactsOn(facts.days, dayOf(localAt(6, 7))).linked).toBe(0);
    const ids = idsOf(await allPages(scopeOf(LINKED)));
    expect(ids).not.toContain('vomit-gone');
    expect(ids).not.toContain('vomit-dead');
  });

  it('scopes by the LOG\'s pet, never the item\'s frozen pet_id (BKL-3)', async () => {
    seed();
    expect(idsOf(await allPages(scopeOf(LINKED)))).toContain('other-moved');
    const other = await readDayPage(OTHER_PET, scopeOf(LINKED), null);
    expect(other.days.flatMap((d) => d.rows.map((r) => r.id))).toEqual(['other-pet']);
  });

  it('Undo writes a new live row: the log counts again, once', async () => {
    seed();
    insertItem('i-4-again', 'vomit-gone');
    const facts = await readHistoryFacts(PET, RANGE);
    expect(dayFactsOn(facts.days, dayOf(localAt(5, 7))).linked).toBe(1);
  });
});

describe('the row carries its mark as a yes, and no row is multiplied', () => {
  it('All types lists every log once, each with has_link true or false', async () => {
    seed();
    const rows = (await allPages(scopeOf(ALL))).flatMap((p) => p.days.flatMap((d) => d.rows));
    expect(rows.map((r) => r.id).sort()).toEqual(['cough-two', 'meal-clip', 'other-moved', 'plain', 'vomit-gone']);
    const mark = Object.fromEntries(rows.map((r) => [r.id, r.has_link]));
    expect(mark).toEqual({ 'cough-two': true, 'meal-clip': true, 'other-moved': true, plain: false, 'vomit-gone': false });
  });

  it('the population total is unchanged by the join: a log with two items is one row', async () => {
    seed();
    const facts = await readHistoryFacts(PET, RANGE);
    expect(windowTotalOf(facts.days, ALL)?.count).toBe(5);
  });
});

describe('the record\'s first linked day, and search', () => {
  it('the first day is the first LIVE-linked log, never a removed one', async () => {
    seed();
    const { firsts } = await readHistoryFacts(PET, RANGE);
    expect(firsts.linked).toBe(dayOf(localAt(3, 9)));
    expect(firsts.record).toBe(dayOf(localAt(3, 9)));
  });

  it('a record with no live item has no first linked day', async () => {
    insertEvent('v', localAt(4, 8), 'vomit');
    insertItem('gone', 'v', { removed: true });
    const { firsts } = await readHistoryFacts(PET, RANGE);
    expect(firsts.linked).toBeNull();
  });

  it('search reads no link field: a word only an item\'s title holds finds nothing (§2.3 B)', async () => {
    seed();
    const found = idsOf(await allPages(scopeOf(ALL, 'Honk')));
    expect(found).toEqual([]);
    // Search still runs inside the filter: a type label finds the linked cough.
    expect(idsOf(await allPages(scopeOf(LINKED, 'Cough')))).toEqual(['cough-two']);
  });
});
