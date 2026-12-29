jest.mock('./supabase', () => ({ supabase: {} }));

import { at, factsOf, fixtureFacts, mealDays, row, START, TODAY } from './__fixtures__/recordPage';
import { buildDayFacts, countLineOf, shiftDay, type PopulationRow } from './historyDays';
import { historyDateFormatFor } from './historyDateFormat';
import { ONE_WEIGH_IN, recordCountLineOf, recordSpanOf, spanCountText, visitComparisonOf } from './recordCounts';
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
    expect(c.since).toEqual({ range: { fromDay: visit, toDay: today }, days: 28, count: 2, logged: 28, unlogged: 0 });
    expect(c.before).toEqual({ range: { fromDay: beforeFrom, toDay: '2026-11-23' }, days: 28, count: 2, logged: 28, unlogged: 0 });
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
    expect(l.second).toBe(
      '2 logged in the 28 days since the last visit (entries on 9 days), 12 in the 28 before (entries on 28 days). In all, 19 days with nothing logged',
    );
  });

  it('an old gap never reads as the window before the visit (B1)', () => {
    const old = '2026-09-01';
    const sparse = (d: string) => (d > old && d <= '2026-09-26') || (d > visit && d < '2026-12-15') || d === '2026-10-30' || d === '2026-11-01';
    const rows = [...mealDays(old, today, sparse), ...vomits([...twelve.slice(0, 1), ...twelve.slice(4), visit])];
    expect(lineFor(rows, 'vomit', today, [visit]).second).toBe(
      '1 logged in the 28 days since the last visit (entries on 8 days), 9 in the 28 before (entries on 26 days). In all, 47 days with nothing logged',
    );
  });

  it('a gap older than both windows says so; one inside either names both', () => {
    const gap = (d: string, openToday = false) => lineFor([...mealDays(start, today, (x) => x === d || (openToday && x === today)), ...vomits([visit, openToday ? '2026-12-20' : today])], 'vomit', today, [visit]).second;
    expect(gap('2026-10-05')).toBe('2 logged in the 28 days since the last visit, none in the 28 before. Before that, 1 day with nothing logged');
    expect(gap('2026-10-05', true)).toBe('2 logged in the 28 days since the last visit, none in the 28 before. Before that, 1 day with nothing logged. Nothing logged yet today');
    expect(gap('2026-12-05')).toBe('2 logged in the 28 days since the last visit (entries on 27 days), none in the 28 before (entries on 28 days). In all, 1 day with nothing logged');
    expect(gap('2026-11-05')).toBe('2 logged in the 28 days since the last visit (entries on 28 days), none in the 28 before (entries on 27 days). In all, 1 day with nothing logged');
  });
});

describe('the second pass', () => {
  it('a rise is never explained away by an old gap', () => {
    const rows = [...mealDays('2026-09-01', today, (d) => d > '2026-09-01' && d <= '2026-09-26'), ...vomits([beforeFrom, ...Array.from({ length: 12 }, (_, i) => shiftDay(visit, i))])];
    expect(lineFor(rows, 'vomit', today, [visit]).second).toBe('12 logged in the 28 days since the last visit, 1 in the 28 before. Before that, 25 days with nothing logged');
  });

  it('the morning after a visit, an empty today is said', () => {
    const yesterday = shiftDay(today, -1);
    const rows = [...mealDays(start, yesterday), ...vomits([shiftDay(today, -3), shiftDay(today, -2)]), row('later', 'vomit', at(shiftDay(today, -2), 15))];
    expect(lineFor(rows, 'vomit', today, [yesterday]).second).toBe('none logged in the 2 days since the last visit, 3 in the 2 before, nothing logged yet today');
    const facts = factsOf(rows, today);
    const views = recordViewsOf(facts, today);
    expect(spanCountText(facts, { fromDay: yesterday, toDay: today }, views[1], views, today)).toBe('no vomits logged, nothing logged yet today');
  });

  it('a look answered today is never told nothing was logged (CUL-1244)', () => {
    const rows = [...mealDays(start, shiftDay(today, -1)), ...vomits([shiftDay(today, -4), shiftDay(today, -3), shiftDay(today, -2)])];
    const facts = factsOf(rows, today, [today]);
    const views = recordViewsOf(facts, today);
    const lastVisit = latestVisitBefore([shiftDay(today, -1)], today);
    const line = recordCountLineOf({ facts, view: views[1], lastVisit, today })!;
    expect(line.second).toBe('none logged in the 2 days since the last visit, 2 in the 2 before, nothing else logged yet today');
    expect(spanCountText(facts, { fromDay: today, toDay: today }, views[1], views, today)).toBe('no vomits logged, nothing else logged yet today');
  });

  it('doses not given are named under All, with their noun', () => {
    const doses = Array.from({ length: 3 }, (_, i) => row(`d${i}`, 'medication', at(shiftDay(today, -i), 9), { isDose: true, adherence: i < 2 ? 'refused' : null }));
    const say = (rows: PopulationRow[]) => {
      const facts = factsOf(rows, today);
      const views = recordViewsOf(facts, today);
      return spanCountText(facts, { fromDay: shiftDay(today, -2), toDay: today }, views[0], views, today);
    };
    expect(say(doses)).toBe('3 logged, 2 doses not given in full, 1 dose unconfirmed');
    expect(say([...doses, ...vomits([start, start, start].map((d, i) => shiftDay(d, i)))])).toMatch(/^no vomits logged, 2 doses not given in full, 1 dose unconfirmed$/);
  });
});

describe('a span never says less than it holds', () => {
  const span = { fromDay: visit, toDay: today };
  const say = (rows: PopulationRow[], key: string, looks: string[] = []) => {
    const facts = factsOf(rows, today, looks);
    const views = recordViewsOf(facts, today);
    return spanCountText(facts, span, views.find((v) => v.key === key)!, views, today, ' in 28 days');
  };
  const n = (type: string, days: string[]) => days.map((d, i) => row(`${type}${i}-${d}`, type, at(d, 10)));
  const early = [0, 1, 2].map((i) => shiftDay(start, i));

  it('All names every symptom in it, icon or not, and an absence only when it holds none (B3)', () => {
    const base = [...mealDays(start, today), ...n('itch', early), ...n('cough', early)];
    expect(say(base, 'all')).toBe('no itches logged in 28 days');
    expect(say([...base, ...vomits([visit, today])], 'all')).toBe('2 vomits in 28 days');
    expect(say([...base, ...n('diarrhea', [visit, shiftDay(visit, 1)])], 'all')).toBe('2 loose stools in 28 days');
    expect(say(mealDays(start, today), 'all')).toBe('28 logged in 28 days');
  });

  it('a lone look never turns nobody logged into none (B4)', () => {
    const rows = [...mealDays(start, shiftDay(visit, -1)), ...vomits(early)];
    expect(say(rows, 'vomit')).toBe('nothing logged in 28 days');
    expect(say(rows, 'vomit', [visit])).toBe('no vomits logged in 28 days, 27 days with nothing logged, nothing logged yet today');
    expect(say(mealDays(start, shiftDay(visit, -1)), 'all', [visit])).toBe('Noticed answered, 27 days with nothing logged, nothing logged yet today');
  });

  it('All names what is neither a symptom nor a meal (CUL-3428)', () => {
    // Only `visit` holds anything in the span, and today is open. A look leaves its day unlogged.
    const rest = '26 days with nothing logged, nothing logged yet today';
    const old = [...mealDays(start, shiftDay(visit, -1)), ...vomits(early)];
    const dose = (id: string, adherence: string | null) => row(id, 'medication', at(visit, 9), { isDose: true, adherence });
    const alone = (rows: PopulationRow[], looks: string[] = []) => say([...old, ...rows], 'all', looks);
    expect(alone(n('other', [visit]))).toBe(`no vomits logged in 28 days, 1 other entry, ${rest}`);
    expect(alone(n('weight_check', [visit]))).toBe(`no vomits logged in 28 days, 1 weigh-in, ${rest}`);
    expect(alone(n('stool_normal', [visit, visit]))).toBe(`no vomits logged in 28 days, 2 formed stools, ${rest}`);
    expect(alone(n('from_a_later_build', [visit]))).toBe(`no vomits logged in 28 days, 1 entry this version of the app can’t show yet, ${rest}`);
    expect(alone([dose('d1', 'given')])).toBe(`no vomits logged in 28 days, 1 dose logged, ${rest}`);
    expect(alone([], [visit])).toBe(`no vomits logged in 28 days, Noticed answered, 27 days with nothing logged, nothing logged yet today`);
    // Beside a symptom too: a week with a vomit in it holds the rest all the same.
    expect(alone([...vomits([visit]), ...n('other', [visit])], [visit])).toBe(`1 vomit in 28 days, 1 other entry, Noticed answered, ${rest}`);
    // Doses already named are not said twice; one given beside them is.
    expect(alone([dose('d1', 'refused'), dose('d2', null)])).toBe(`no vomits logged in 28 days, 1 dose not given in full, 1 dose unconfirmed, ${rest}`);
    expect(alone([dose('d1', 'refused'), dose('d2', 'given')])).toBe(`no vomits logged in 28 days, 2 doses logged, 1 dose not given in full, ${rest}`);
    // With no symptom view the count has them already, and a view of one kind speaks only of it.
    expect(say([...mealDays(start, today), ...n('other', [visit])], 'all')).toBe('29 logged in 28 days');
    expect(say([...old, ...n('other', [visit])], 'vomit')).toBe(`no vomits logged in 28 days, ${rest}`);
  });

  it('food refused or left outside the intake rate is said, apart from the meals in it (CUL-3428)', () => {
    const rated = (id: string, i: number, foodItemId: string, foodType: string, intakeRating: string | null) => row(id, 'meal', at(shiftDay(visit, i), 8), { foodItemId, foodType, intakeRating });
    const old = [...mealDays(start, shiftDay(visit, -1)), ...vomits(early)];
    const sayBowl = (rows: PopulationRow[], key: string) => {
      const facts = factsOf([...old, ...rows], today);
      const days = buildDayFacts({ rows: [...old, ...rows], lookDays: [], range: facts.range, regimens: [], freeFedSpans: [{ foodItemId: 'kibble', fromMs: at(start, 0).getTime(), untilMs: Infinity }] });
      const views = recordViewsOf(facts, today);
      return spanCountText({ ...facts, days }, { fromDay: visit, toDay: shiftDay(visit, 6) }, views.find((v) => v.key === key)!, views, today);
    };
    const week = Array.from({ length: 7 }, (_, i) => rated(`k${i}`, i, 'kibble', 'meal', 'refused'));
    expect(sayBowl(week, 'all')).toBe('no vomits logged, 7 meals refused from a bowl left out');
    expect(sayBowl(week, 'eating')).toBe('7 meals, 7 meals refused from a bowl left out');
    expect(sayBowl(week, 'vomit')).toBe('no vomits logged');
    expect(sayBowl([rated('t', 0, 'chew', 'treat', 'refused')], 'all')).toBe('no vomits logged, 1 treat refused, 6 days with nothing logged');
    const mixed = [rated('a', 0, 'wet', 'meal', 'refused'), rated('b', 1, 'kibble', 'meal', 'some'), rated('c', 2, 'chew', 'treat', 'picked'), rated('d', 3, 'kibble', 'meal', null), rated('e', 4, 'chew', 'treat', 'all')];
    expect(sayBowl(mixed, 'all')).toBe('no vomits logged, 1 meal refused, 1 meal not finished from a bowl left out, 1 treat not finished, 2 days with nothing logged');
  });

  it('refused and unfinished meals, and doses not given, travel with every count of them (B5)', () => {
    const meals = mealDays(start, today).map((r, i) => ({ ...r, foodType: 'meal', intakeRating: i % 30 < 3 ? 'refused' : i % 30 < 5 ? 'some' : 'all' }));
    const inSpan = meals.filter((r) => r.id.slice(5) >= visit);
    const refused = inSpan.filter((r) => r.intakeRating === 'refused').length;
    const some = inSpan.filter((r) => r.intakeRating === 'some').length;
    expect([refused, some]).toEqual([3, 2]);
    expect(say(meals, 'eating')).toBe('28 meals in 28 days, 3 meals refused, 2 meals not finished');
    expect(say(meals, 'all')).toBe('28 logged in 28 days, 3 meals refused, 2 meals not finished');
    expect(say([...meals, ...vomits(early)], 'all')).toBe('no vomits logged in 28 days, 3 meals refused, 2 meals not finished');
    expect(lineFor(meals, 'eating', today).second).toBe('9 meals refused, 6 meals not finished');
    const doses = [visit, today].map((d, i) => row(`d${i}`, 'medication', at(d, 9), { isDose: true, adherence: i === 0 ? 'refused' : null }));
    expect(say([...mealDays(start, today), ...doses], 'medicine')).toBe('2 logged in 28 days, 1 not given in full, 1 unconfirmed');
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
      // The same facts: beside the visit's windows, the record's own total is its own sentence.
      expect(ours.second!.replace(/\. (In all|Before that), /, ', ').split(/, |\. /).slice(added).sort()).toEqual(theirs.line2!.split(' · ').sort());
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
