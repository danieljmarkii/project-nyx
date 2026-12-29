// §9 criterion 1: the chart, the caption, the count line, the day headers and the list agree
// for every view, on one record. The rows go through the REAL History reads (production SQL
// over the production schema), so "the list" here is the list the page will draw, not a second
// model of it. CI runs this at UTC and in three other zones (B-514).

jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('./supabase', () => ({ supabase: {} }));
jest.mock('./sync', () => ({ syncPendingFeedingArrangements: jest.fn(), syncPendingEvents: jest.fn(), ensureEventAttachmentsSynced: jest.fn() }));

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

import { CHAPTER_INPUT, fixtureDayOf, fixtureEntries, fixtureFacts, LOOK_DAYS, at, spell, START, TODAY } from './__fixtures__/recordPage';
import { dayHeaderOf, unloggedDaysText, type HistoryFacts } from './historyDays';
import { historyFactsFor, readDayPage, readRecordFacts, type RecordFacts } from './historyQueries';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { chapterCountsText, jumpListOf, recordChaptersOf } from './recordChapters';
import { recordCountLineOf, viewTallyOf } from './recordCounts';
import { recordViewsOf, symptomViewsIn, viewFiltersOf, type RecordView } from './recordViews';
import { captionOf, recordWeeksOf, weekTalliesOf } from './recordWeeks';
import { latestVisitBefore } from './visitWindow';

const PET = 'pet-1';
const WHOLE = { fromDay: START, toDay: TODAY };
let record: RecordFacts;
let facts: HistoryFacts;
let views: RecordView[];

beforeAll(async () => {
  mockRaw = new DatabaseSync(':memory:');
  mockRaw.exec(BASE_SCHEMA_SQL);
  mockRaw.exec(MEDICATION_SCHEMA_SQL);
  await applyColumnUpgrades(async (sql: string) => {
    try {
      mockRaw.exec(sql);
    } catch {
      /* a table another schema constant owns: not one these reads touch */
    }
  });
  const run = (sql: string, ...params: (string | null)[]) => mockRaw.prepare(sql).run(...params);
  const event = (id: string, type: string, iso: string) =>
    run(
      `INSERT INTO events (id, pet_id, event_type, occurred_at, occurred_at_confidence, source, created_at, updated_at, synced)
       VALUES (?, ?, ?, ?, 'witnessed', 'manual', ?, ?, 1)`,
      id, PET, type, iso, iso, iso,
    );
  mockRaw.exec('BEGIN');
  for (const type of ['meal', 'treat']) {
    run(`INSERT INTO food_items_cache (id, brand, product_name, format, food_type) VALUES (?, 'Brand', ?, 'dry_kibble', ?)`, `food-${type}`, type, type);
  }
  fixtureEntries().forEach((e, k) => {
    event(e.id, e.type, spell(e.at, k));
    if (e.type === 'meal') run('INSERT INTO meals (id, event_id, pet_id, food_item_id) VALUES (?, ?, ?, ?)', `m-${e.id}`, e.id, PET, `food-${e.foodType}`);
    if (e.type === 'medication') {
      run('INSERT INTO medication_administrations (id, event_id, pet_id, adherence) VALUES (?, ?, ?, ?)', `d-${e.id}`, e.id, PET, e.dose ?? null);
    }
  });
  LOOK_DAYS.forEach((day) => {
    event(`look-${day}`, 'check_in', at(day, 20).toISOString());
    run(`INSERT INTO looks (id, event_id, pet_id, outcome, local_day) VALUES (?, ?, ?, 'observed', ?)`, `l-${day}`, `look-${day}`, PET, day);
  });
  mockRaw.exec('COMMIT');
  record = await readRecordFacts(PET, WHOLE);
  facts = historyFactsFor(record, WHOLE);
  views = recordViewsOf(record, TODAY);
});

afterAll(() => mockRaw.close());

/** The list's rows for a view, by local day: every page of every filter the view holds. */
async function listOf(view: RecordView): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const filter of viewFiltersOf(view)) {
    const page = await readDayPage(PET, { range: WHOLE, filter, search: null }, null, Number.POSITIVE_INFINITY);
    for (const d of page.days) out.set(d.day, (out.get(d.day) ?? 0) + d.rows.length);
  }
  return out;
}

const inSpan = (list: Map<string, number>, from: string, to: string) => [...list].reduce((n, [day, k]) => n + (day >= from && day <= to ? k : 0), 0);
/** What a span under All names beside the symptoms: '7 doses logged', '1 weigh-in'. */
const OTHERS = /,? ?(\d+) (doses? logged|weigh-ins?|formed stools?|other entr(y|ies))/g;
const othersSaid = (text: string) => sum([...text.matchAll(OTHERS)].map((m) => Number(m[1])));
/** The numbers a phrase counts entries with, without the lengths and subsets said beside them. */
const counted = (text: string, view: RecordView) =>
  sum((text.replace(view.kind === 'all' ? OTHERS : /$^/, '').replace(/ in (the )?\d+ days?.*$/, '').replace(/,? ?\d+ (days? with nothing logged|meals? (refused|not finished)|(doses? )?(not given in full|unconfirmed))/g, '').match(/\d+/g) ?? []).map(Number));
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

it('the hand built facts the other suites use are the facts the reads return', () => {
  const built = fixtureFacts();
  expect([...facts.days].sort()).toEqual([...built.days].sort());
  expect(facts.firsts.record).toBe(built.firsts.record);
  expect(facts.firsts.byType).toEqual(built.firsts.byType);
  expect(facts.duplicates).toEqual(built.duplicates);
  expect(views).toEqual(recordViewsOf(built, TODAY));
});

it('the fixture holds what the criterion asks for, in every view', () => {
  expect(views.map((v) => v.key)).toEqual(['all', 'vomit', 'diarrhea', 'cough_sneeze', 'lethargy', 'noticed', 'weight', 'eating', 'medicine']);
  expect(recordWeeksOf(facts, TODAY).some((w) => w.range.fromDay < '2027-01-01' && w.range.toDay >= '2027-01-01')).toBe(true);
});

it('chart, caption, count line, day headers, chapters, months and list agree for every view', async () => {
  const weeks = recordWeeksOf(facts, TODAY);
  const chapters = recordChaptersOf(facts, CHAPTER_INPUT, TODAY);
  const lastVisit = latestVisitBefore(CHAPTER_INPUT.examDays, TODAY);
  const entries = fixtureEntries().map((e) => ({ type: e.type, day: fixtureDayOf(e) })).filter((e) => e.day <= TODAY);

  for (const view of views) {
    const list = await listOf(view);
    const line = recordCountLineOf({ facts, view, lastVisit, today: TODAY });
    const tallies = weekTalliesOf(facts.days, weeks, view);
    if (view.kind === 'noticed') {
      expect([...list.keys()].sort()).toEqual([...LOOK_DAYS].sort());
      expect(line).toBeNull();
      expect(tallies.every((t) => t.count === null)).toBe(true);
      expect(jumpListOf(facts, CHAPTER_INPUT, view, views, TODAY).every((r) => r.count === null)).toBe(true);
      continue;
    }
    // Against the entries themselves, so two wrong readers cannot agree.
    const total = entries.filter((e) => view.kind === 'all' || (view.types as readonly string[]).includes(e.type)).length;
    expect(total).toBeGreaterThan(0);
    expect(sum([...list.values()])).toBe(total);

    // The chart, week by week, against the list's own rows; the caption says the week's number.
    tallies.forEach((t, i) => expect(t.count).toBe(inSpan(list, weeks[i].range.fromDay, weeks[i].range.toDay)));
    const named = view.kind === 'all' ? symptomViewsIn(views) : [view];
    const countedList = new Map<string, number>();
    for (const v of named) for (const [day, n] of await listOf(v)) countedList.set(day, (countedList.get(day) ?? 0) + n);
    for (const w of weeks) {
      const said = captionOf({ facts, weeks, chapters, view, views, day: w.range.toDay, today: TODAY })!.count!;
      const n = inSpan(countedList, w.range.fromDay, w.range.toDay);
      expect(counted(said, view)).toBe(n);
      if (n === 0) expect(said).toMatch(/^(no .+ logged(, \d.*)?(, answered in Noticed)?(, \d.*)?|nothing logged)$/);
      // All says the rest too, against the entries themselves (CUL-3428). No week here holds only
      // doses that went wrong, which are said once.
      const within = (day: string) => day >= w.range.fromDay && day <= w.range.toDay;
      const rest = entries.filter((e) => within(e.day) && (e.type === 'medication' || e.type === 'weight_check')).length;
      if (view.kind === 'all') expect(othersSaid(said)).toBe(rest);
      expect(said.includes('answered in Noticed')).toBe(view.kind === 'all' && LOOK_DAYS.some(within));
    }

    // Day headers: the filtered count each one prints is the rows under it.
    for (const [day, n] of list) {
      const headers = viewFiltersOf(view).map((f) => dayHeaderOf(facts.days.get(day)!, f));
      const first = headers.map((parts) => parts.filter((p) => !p.text.includes('in all') && p.tone !== 'unfinished'));
      const printed = view.kind === 'all' ? [first[0][0]] : first.flat();
      expect(sum(printed.map((p) => Number(/^\d+/.exec(p.text)?.[0] ?? 0)))).toBe(n);
    }

    // The count line: its number, its days, its unlogged days, its two windows.
    const strongTotal = line!.strong.replace(/ on [\d,]+ days?$/, '').match(/[\d,]+/g)!.map((x) => Number(x.replace(',', '')));
    expect(sum(strongTotal)).toBe(total);
    if (view.kind !== 'all') expect(line!.strong).toMatch(new RegExp(` on ${list.size} days?$`));
    expect(line!.second).toContain(unloggedDaysText(sum(weeks.map((w) => w.unloggedDays))));
    if (view.kind === 'symptom') {
      const { since, before } = line!.comparison!;
      expect(since.days).toBe(before!.days);
      for (const w of [since, before!]) expect(w.count).toBe(inSpan(list, w.range.fromDay, w.range.toDay));
    } else expect(line!.comparison).toBeNull();

    // Chapters and months each partition the record, so each adds up to the count line.
    expect(sum(chapters.map((c) => viewTallyOf(facts.days, c.range, view).count ?? 0))).toBe(total);
    const months = jumpListOf(facts, CHAPTER_INPUT, view, views, TODAY).filter((r) => r.kind === 'month');
    const monthTotal = sum(months.map((r) => counted(r.count!, view)));
    expect(monthTotal).toBe(sum([...countedList.values()]));
    for (const c of chapters) expect(counted(chapterCountsText(facts, c, view, views, TODAY)!, view)).toBe(inSpan(countedList, c.range.fromDay, c.range.toDay));
  }
});

it('nothing here says better, worse, improving, normal or good (§9 criterion 7)', () => {
  const lastVisit = latestVisitBefore(CHAPTER_INPUT.examDays, TODAY);
  const chapters = recordChaptersOf(facts, CHAPTER_INPUT, TODAY);
  const said = JSON.stringify(
    views.map((view) => [
      recordCountLineOf({ facts, view, lastVisit, today: TODAY }),
      jumpListOf(facts, CHAPTER_INPUT, view, views, TODAY),
      chapters.map((c) => [c.name, chapterCountsText(facts, c, view, views, TODAY)]),
    ]),
  );
  expect(said).not.toMatch(/better|worse|improv|normal|\bgood\b|missed|quiet|!/i);
});
