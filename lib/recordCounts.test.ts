jest.mock('./supabase', () => ({ supabase: {} }));

import { at, factsOf, fixtureFacts, mealDays, row, START, TODAY } from './__fixtures__/recordPage';
import { countLineOf, shiftDay, type PopulationRow } from './historyDays';
import { historyDateFormatFor } from './historyDateFormat';
import { ONE_WEIGH_IN, recordCountLineOf, recordSpanOf, visitComparisonOf } from './recordCounts';
import { recordViewsOf, viewFiltersOf } from './recordViews';
import { latestVisitBefore } from './visitWindow';

const lineFor = (rows: PopulationRow[], key: string, today: string, exams: string[] = []) => {
  const facts = factsOf(rows, today);
  const view = recordViewsOf(facts, today).find((v) => v.key === key)!;
  return recordCountLineOf({ facts, view, lastVisit: latestVisitBefore(exams, today), today })!;
};
const vomits = (days: string[]) => days.map((d, i) => row(`v${i}-${d}`, 'vomit', at(d, 9)));

const today = '2026-12-21';
const visit = '2026-11-24'; // 28 days, today included
const beforeFrom = '2026-10-27';
const start = '2026-10-01';

describe('§9 criterion 5 — the two windows', () => {
  it('are the same length, meet at the visit, and share no day', () => {
    const facts = factsOf([...mealDays(start, today), ...vomits(['2026-11-01', '2026-11-23', visit, today])], today);
    const view = recordViewsOf(facts, today)[1];
    const c = visitComparisonOf(facts, view, latestVisitBefore([visit], today), today)!;
    expect(c.since).toEqual({ range: { fromDay: visit, toDay: today }, days: 28, count: 2, unlogged: 0 });
    expect(c.before).toEqual({ range: { fromDay: beforeFrom, toDay: '2026-11-23' }, days: 28, count: 2, unlogged: 0 });
  });

  it('the second is there when the record starts on its first day, and absent one day short', () => {
    const says = (from: string) => lineFor([...mealDays(from, today), ...vomits([visit, today])], 'vomit', today, [visit]);
    expect(says(beforeFrom).comparison?.before?.days).toBe(28);
    expect(says(beforeFrom).second).toBe('2 logged in the 28 days since the last visit, none in the 28 before');
    expect(says(shiftDay(beforeFrom, 1)).comparison?.before).toBeNull();
    expect(says(shiftDay(beforeFrom, 1)).second).toBe('2 logged in the 28 days since the last visit');
  });

  it('a visit dated before the record counts only the days on record', () => {
    const l = lineFor([...mealDays('2026-12-02', today), ...vomits(['2026-12-05', today])], 'vomit', today, [visit]);
    expect(l.second).toBe('2 logged in the 20 days on record since the last visit');
  });

  it('a visit today anchors nothing, and one ahead anchors nothing', () => {
    const rows = [...mealDays(start, today), ...vomits([visit, today])];
    expect(lineFor(rows, 'vomit', today, [today, '2026-12-25']).comparison).toBeNull();
    expect(lineFor(rows, 'vomit', today, [today, visit]).comparison?.since.range.fromDay).toBe(visit);
  });

  it('a bound minted for a later day is not this day\'s', () => {
    const facts = factsOf([...mealDays(start, today), ...vomits([visit, today])], today);
    const stale = latestVisitBefore([today], shiftDay(today, 1));
    expect(stale).toBe(today);
    expect(visitComparisonOf(facts, recordViewsOf(facts, today)[1], stale, today)).toBeNull();
  });

  it('spans a year boundary', () => {
    const l = lineFor([...mealDays('2026-10-01', '2027-01-10'), ...vomits(['2026-12-30', '2027-01-02'])], 'vomit', '2027-01-10', ['2026-12-28']);
    expect(l).toMatchObject({ strong: '2 vomits on 2 days', tail: ' since Oct 1, 2026', second: '2 logged in the 14 days since the last visit, none in the 14 before' });
  });
});

describe('fewer entries never stands alone (T-9)', () => {
  const twelve = Array.from({ length: 12 }, (_, i) => shiftDay(beforeFrom, i * 2));

  it('12 vomits to 2 while logged days fall from 28 to 9', () => {
    const logged = new Set([0, 3, 6, 9, 12, 15, 18, 21, 27].map((i) => shiftDay(visit, i)));
    const rows = [...mealDays(beforeFrom, today, (d) => d >= visit && !logged.has(d)), ...vomits([...twelve, visit, shiftDay(visit, 9)])];
    const l = lineFor(rows, 'vomit', today, [visit]);
    expect([l.comparison?.before, l.comparison?.since].map((w) => [w?.count, w!.days - w!.unlogged])).toEqual([[12, 28], [2, 9]]);
    expect(l.second).toBe('2 logged in the 28 days since the last visit, 12 in the 28 before, 19 days with nothing logged, all since the visit');
  });

  it('gaps on both sides: says how many are since the visit', () => {
    const rows = [...mealDays(start, today, (d) => (d > visit && d < '2026-12-01') || d === '2026-10-05'), ...vomits([...twelve, visit])];
    expect(lineFor(rows, 'vomit', today, [visit]).second).toBe(
      '1 logged in the 28 days since the last visit, 12 in the 28 before, 7 days with nothing logged, 6 of them since the visit',
    );
  });

  it('gaps only before the visit, and one gap since it', () => {
    const gap = (d: string) => lineFor([...mealDays(start, today, (x) => x === d), ...vomits([visit, today])], 'vomit', today, [visit]).second;
    expect(gap('2026-10-05')).toBe('2 logged in the 28 days since the last visit, none in the 28 before, 1 day with nothing logged');
    expect(gap('2026-12-05')).toBe('2 logged in the 28 days since the last visit, none in the 28 before, 1 day with nothing logged, since the visit');
  });
});

describe('every view\'s line', () => {
  const facts = fixtureFacts();
  const views = recordViewsOf(facts, TODAY);
  const line = (key: string) => recordCountLineOf({ facts, view: views.find((v) => v.key === key)!, lastVisit: latestVisitBefore(['2026-09-16', '2026-11-14'], TODAY), today: TODAY });

  it('a view of one type says exactly what History\'s count line says', () => {
    const window = { longName: 'All time', anchorDay: null, isAllTime: true, isTrial: false, range: facts.range, recordFrom: null, pastPlannedEnd: false };
    let checked = 0;
    for (const v of views) {
      const [filter, ...rest] = viewFiltersOf(v);
      if (rest.length > 0 || filter.kind === 'noticed') continue;
      const theirs = countLineOf({ filter, filterLabel: '', search: null, window, facts, course: null, trialRange: null, today: TODAY, dates: historyDateFormatFor(TODAY) });
      if (theirs.kind !== 'count') throw new Error(theirs.kind);
      const ours = line(v.key)!;
      expect([ours.strong, ours.tail]).toEqual([theirs.line1.strong, theirs.line1.tail]);
      const added = v.kind === 'symptom' ? 2 : 0;
      expect(ours.second!.split(', ').slice(added).filter((p) => !p.includes('since the visit'))).toEqual(theirs.line2!.split(' · '));
      checked += 1;
    }
    expect(checked).toBe(7);
  });

  it('names coughs and sneezes apart, doses by what was recorded, and nothing under Noticed', () => {
    expect(line('cough_sneeze')?.strong).toBe('22 coughs and 9 sneezes on 30 days');
    expect(line('medicine')).toMatchObject({ strong: '15 logged on 15 days', second: '4 not given in full, 1 unconfirmed, 21 days with nothing logged' });
    expect(line('noticed')).toBeNull();
    expect(line('eating')?.comparison).toBeNull();
    expect(line('vomit')?.second).toContain('1 possible repeat within a minute');
  });

  it('Weight: its sentence at one weigh-in only', () => {
    const weigh = (n: number) => lineFor([...mealDays(start, today), ...Array.from({ length: n }, (_, i) => row(`w${i}`, 'weight_check', at(shiftDay(start, i), 9)))], 'weight', today);
    expect(weigh(0)).toMatchObject({ strong: 'no weigh-ins logged', note: null });
    expect(weigh(1)).toMatchObject({ strong: '1 weigh-in on 1 day', note: ONE_WEIGH_IN });
    expect(weigh(2).note).toBeNull();
  });

  it('nothing logged: no line. Facts read over less than the record: refused, never counted as empty', () => {
    const none = factsOf([], TODAY);
    expect(recordCountLineOf({ facts: none, view: views[0], lastVisit: null, today: TODAY })).toBeNull();
    expect(() => recordSpanOf({ ...facts, range: { fromDay: shiftDay(START, 1), toDay: TODAY } }, TODAY)).toThrow(RangeError);
    expect(() => recordSpanOf(facts, shiftDay(TODAY, 1))).toThrow(RangeError);
  });
});
