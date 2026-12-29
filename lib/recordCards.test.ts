// The cards' numbers (CUL-3330): each equals the entries it stands over, what it leaves out is
// counted, and a meal with no mark is never a finished one. Pure, over the shared fixture record.
import { CHAPTER_INPUT, TODAY, at, factsOf, fixtureFacts, row } from './__fixtures__/recordPage';
import { shiftDay, type PopulationRow } from './historyDays';
import type { AppBowl } from './mealBowls';
import type { OnsetConfidence } from './mealTiming';
import { TIME_OF_DAY_MIN_ENTRIES, cardsFor, lastGivenOf, notFinishedOf, sinceVisitRangeOf, timeOfDayOf, topFoodsOf } from './recordCards';
import { viewTallyOf } from './recordCounts';
import { recordViewsOf, type RecordView } from './recordViews';
import { lastGivenNote, notFinishedNotes, notFinishedRows, timeOfDayLine, topFoodsNotes, untimedLine } from '../components/record/cardWords';

jest.mock('./db', () => ({ getDb: jest.fn() }));
jest.mock('./supabase', () => ({ supabase: {} }));

const EATING: RecordView = { key: 'eating', kind: 'eating', types: ['meal'], label: 'Eating', hasEntry: true };
const VOMIT: RecordView = { key: 'vomit', kind: 'symptom', types: ['vomit'], label: 'Vomiting', hasEntry: true };
const RANGE = { fromDay: '2027-01-01', toDay: TODAY };
const NO_TRIALS = { examDays: [], trials: [] };
const sure = (rows: readonly PopulationRow[], c: OnsetConfidence | null = 'witnessed') => new Map(rows.map((r) => [r.id, c]));

describe('Time of day', () => {
  const facts = fixtureFacts();
  const rows = facts.population.filter((r) => r.eventType === 'vomit');

  it('is every entry of the view: those drawn and those counted in words', () => {
    const known = sure(rows);
    known.set(rows[0].id, 'estimated');
    known.set(rows[1].id, 'window');
    known.set(rows[2].id, null);
    known.delete(rows[3].id); // synced in between the two reads
    const m = timeOfDayOf(rows, known);
    expect(m.untimed).toBe(4);
    expect(m.timed + m.untimed).toBe(viewTallyOf(facts.days, facts.range, VOMIT).count);
    expect(m.hours.reduce((a, b) => a + b, 0)).toBe(m.timed);
    expect(m.quarters.reduce((a, b) => a + b, 0)).toBe(m.timed);
    expect(untimedLine(m)).toContain('4 were found later');
    expect(timeOfDayLine(m, VOMIT, '2026-05-14', TODAY)).toBe(`${m.timed} of ${m.total} vomits since May 14, 2026`);
  });

  it('places an entry at its local hour, midnight and the last minute included', () => {
    const edges = [at('2027-01-05', 0), at('2027-01-05', 5, 59), at('2027-01-05', 6), at('2027-01-05', 12), at('2027-01-05', 23, 59)].map((t, i) => row(`v${i}`, 'vomit', t));
    expect(timeOfDayOf(edges, sure(edges)).quarters).toEqual([2, 1, 1, 1]);
  });

  it('with no exact time at all it says so, and draws no hour', () => {
    const m = timeOfDayOf(rows.slice(0, 6), sure(rows, 'estimated'));
    expect(m.quarters).toEqual([0, 0, 0, 0]);
    expect(timeOfDayLine(m, VOMIT, '2026-05-14', TODAY)).toMatch(/^None of the 6 vomits .* has an exact time/);
  });

  it('comes with the fifth entry, and never counts one dated after today', () => {
    const vomits = (n: number) => Array.from({ length: n }, (_, i) => row(`v${i}`, 'vomit', at(shiftDay(TODAY, -i), 9)));
    const keys = (r: PopulationRow[]) => cardsFor(VOMIT, { facts: factsOf(r, TODAY), today: TODAY, chapterInput: NO_TRIALS });
    const later = row('later', 'vomit', at(shiftDay(TODAY, 1), 9));
    expect(keys([...vomits(TIME_OF_DAY_MIN_ENTRIES - 1), later])).toEqual(['timing']);
    expect(keys(vomits(TIME_OF_DAY_MIN_ENTRIES))).toEqual(['timeOfDay', 'timing']);
  });
});

describe('which cards', () => {
  const facts = fixtureFacts();
  const keysOf = (kind: string, running: boolean) =>
    cardsFor(recordViewsOf(facts, TODAY).find((v) => v.key === kind)!, {
      facts, today: TODAY, chapterInput: running ? { ...CHAPTER_INPUT, trials: [{ startedAt: '2027-01-01', endedAt: null, targetDurationDays: 56, label: 'Duck trial' }] } : CHAPTER_INPUT,
    });

  it('time since food is vomiting\'s alone, the trial\'s is All\'s and Eating\'s, and Weight has none', () => {
    expect(keysOf('vomit', true)).toEqual(['timeOfDay', 'timing']);
    expect(keysOf('cough_sneeze', true)).toEqual(['timeOfDay']);
    expect(keysOf('all', false)).toEqual([]);
    expect(keysOf('all', true)).toEqual(['trial']);
    expect(keysOf('eating', true)).toEqual(['foods', 'notFinished', 'trial']);
    expect(keysOf('medicine', true)).toEqual(['lastGiven']);
    expect(keysOf('weight', true)).toEqual([]);
    expect(keysOf('noticed', true)).toEqual([]);
  });

  it('Eating counts from the last exam before today, or from the start when there was none', () => {
    const from = (examDays: string[]) => sinceVisitRangeOf({ facts, today: TODAY, chapterInput: { examDays, trials: [] } })?.fromDay;
    expect(from(['2026-09-16', '2026-11-14', TODAY])).toBe('2026-11-14');
    expect(from([])).toBe('2026-05-14');
    expect(from(['2025-01-01'])).toBe('2026-05-14');
  });
});

describe('Not finished', () => {
  const RATINGS = ['refused', 'picked', 'some', 'most', 'all', null];
  const meal = (i: number, rating: string | null, more: Partial<PopulationRow> = {}) =>
    row(`m${i}`, 'meal', at(shiftDay('2027-01-01', i % 20), 8, i % 60), { foodItemId: 'kibble', foodType: 'meal', intakeRating: rating, ...more });

  it('counts exactly the meals the day headers call refused and not finished, whatever the marks', () => {
    for (let seed = 1; seed <= 40; seed++) {
      let s = seed;
      const next = (n: number) => (s = (s * 48271) % 2147483647) % n;
      const rows = Array.from({ length: 30 }, (_, i) => meal(i, RATINGS[next(6)], { foodType: ['meal', 'treat', null][next(3)] }));
      const tally = viewTallyOf(factsOf(rows, TODAY).days, RANGE, EATING);
      const m = notFinishedOf(rows, [], RANGE)!;
      expect(m.refused).toBe(tally.refused);
      expect(m.picked + m.someLeft).toBe(tally.notFinished);
      // Every meal is in one place, and the treats that were left are said.
      const mealsOnly = rows.filter((r) => r.foodType !== 'treat');
      expect(m.refused + m.picked + m.someLeft + m.finished + m.unmarked).toBe(mealsOnly.length);
      expect(m.unmarked).toBe(mealsOnly.filter((r) => r.intakeRating === null).length);
      expect(m.finished).toBe(mealsOnly.filter((r) => r.intakeRating === 'most' || r.intakeRating === 'all').length);
      expect(m.apart.treats).toBe(rows.length - mealsOnly.length);
      expect(m.apart.bowls).toBe(0);
      expect(m.apart.left).toBe(rows.filter((r) => r.foodType === 'treat' && ['refused', 'picked', 'some'].includes(r.intakeRating ?? '')).length);
    }
  });

  it('a meal with no mark is said to have none, beside what was marked', () => {
    const m = notFinishedOf([meal(1, 'refused'), meal(2, null), meal(3, null)], [], RANGE)!;
    expect(m.finished).toBe(0);
    expect(notFinishedRows(m)).toEqual([{ label: 'Refused', count: 1 }]);
    expect(notFinishedNotes(m)).toEqual(['Of 3 meals: 1 not finished, 2 with no mark.', "A meal with no mark isn't counted as finished."]);
  });

  it('nothing marked as left is no card, not a card that says all was eaten', () => {
    expect(notFinishedOf([meal(1, null), meal(2, 'all')], [], RANGE)).toBeNull();
  });

  it('a refused treat, and a refused bowl that was always down, are said even when they are all there is', () => {
    const down = [{ foodItemId: 'bowl', fromMs: at('2027-01-01', 0).getTime(), untilMs: Infinity }];
    const m = notFinishedOf([meal(1, 'refused', { foodType: 'treat' }), meal(2, 'picked', { foodItemId: 'bowl' }), meal(3, null, { foodItemId: 'bowl' }), meal(5, 'all', { foodItemId: 'bowl' }), meal(4, null)], down, RANGE)!;
    expect(m).toMatchObject({ refused: 0, picked: 0, unmarked: 1, apart: { treats: 1, bowls: 3, left: 2 } });
    expect(notFinishedNotes(m)).toEqual(['Counted apart from meals: 1 treat and 3 from an always available bowl.', '2 of these were marked refused, picked at or some left.']);
  });
});

describe('Most logged foods', () => {
  const NAMES = new Map(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => [id, { name: `Food ${id}`, treat: id === 'b' }]));
  const fed = (i: number, foodItemId: string | null) => row(`f${i}`, 'meal', at('2027-01-05', 8, i), { foodItemId });

  it('each count is the entries holding that food; the foods and entries not listed are said', () => {
    const rows = ['a', 'a', 'a', 'b', 'b', 'c', 'd', 'e', 'f', null, 'gone'].map((id, i) => fed(i, id));
    const m = topFoodsOf(rows, NAMES, new Map(), RANGE)!;
    expect(m.foods.map((f) => [f.key, f.count, f.treat])).toEqual([['a', 3, false], ['b', 2, true], ['c', 1, false], ['d', 1, false]]);
    expect(topFoodsNotes(m)).toBe('Of 11 meals and treats. 2 more foods logged. 2 entries name no food.');
  });

  it('a mixed bowl counts once for each food in it, and says so', () => {
    const part = (id: string) => ({ foodItemId: id, foodKey: id, foodLabel: `Food ${id}`, food: null });
    const bowls = new Map([['f1', { components: [part('a'), part('c'), part('a')] } as unknown as AppBowl]]);
    const m = topFoodsOf([fed(0, 'a'), fed(1, null)], NAMES, bowls, RANGE)!;
    expect(m.foods.map((f) => [f.key, f.count])).toEqual([['a', 2], ['c', 1]]);
    expect(topFoodsNotes(m)).toBe('Of 2 meals and treats. A mixed bowl counts once for each food in it.');
  });

  it('no food named anywhere is no card', () => {
    expect(topFoodsOf([fed(0, null)], NAMES, new Map(), RANGE)).toBeNull();
  });
});

describe('Last given', () => {
  const dose = (id: string, day: string, h: number, adherence: string | null, item = 'pred') => row(id, 'medication', at(day, h), { isDose: true, medicationItemId: item, adherence });
  const lines = (rows: PopulationRow[]) => lastGivenOf({ facts: factsOf(rows, TODAY), today: TODAY, medicineNames: new Map([['pred', 'Prednisolone'], ['pred-2', 'Prednisolone'], ['cer', 'Cerenia']]) });

  it('a line per medicine, newest first, by the chart\'s one name', () => {
    const got = lines([dose('1', '2027-01-02', 8, 'given'), dose('2', '2027-01-04', 8, 'given', 'pred-2'), dose('3', '2027-01-09', 8, 'given', 'cer')]);
    expect(got.map((l) => [l.name, l.last?.id])).toEqual([['Cerenia', '3'], ['Prednisolone', '2']]);
  });

  it('a part dose went in, so it dates the line and says so', () => {
    const [line] = lines([dose('1', '2027-01-02', 8, 'given'), dose('2', '2027-01-03', 8, 'partial')]);
    expect(line.last).toEqual({ id: '2', day: '2027-01-03', partial: true });
    expect(lastGivenNote(line)).toBe('Only some of it was given');
  });

  it('what was logged after it and may not have gone in is said, one at the same minute too', () => {
    const [line] = lines([
      dose('0', '2027-01-01', 8, 'missed'), dose('1', '2027-01-02', 8, 'given'), dose('2', '2027-01-02', 8, null),
      dose('3', '2027-01-03', 8, null), dose('4', '2027-01-04', 8, 'refused'),
    ]);
    expect(line.last?.id).toBe('1');
    expect(lastGivenNote(line)).toBe('2 doses since not confirmed. 1 dose since missed or refused');
  });

  it('a whole and a part dose at one instant: the part is said, whichever was read first', () => {
    for (const order of [['given', 'partial'], ['partial', 'given']]) {
      const [line] = lines(order.map((a, i) => dose(`${i}`, '2027-01-02', 8, a)));
      expect(line.last?.partial).toBe(true);
    }
  });

  it('none given is never a date', () => {
    const [line] = lines([dose('1', '2027-01-02', 8, 'missed'), dose('2', '2027-01-03', 8, null)]);
    expect(line.last).toBeNull();
    expect(lastGivenNote(line)).toBe('1 dose not confirmed. 1 dose missed or refused');
  });
});
