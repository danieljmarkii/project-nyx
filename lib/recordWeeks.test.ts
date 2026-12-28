jest.mock('./supabase', () => ({ supabase: {} }));

import { at, CHAPTER_INPUT, factsOf, fixtureFacts, mealDays, row, START, TODAY, UNLOGGED } from './__fixtures__/recordPage';
import { shiftDay } from './historyDays';
import { recordChaptersOf } from './recordChapters';
import { recordViewsOf } from './recordViews';
import { captionOf, recordWeeksOf, weekTalliesOf } from './recordWeeks';

const facts = fixtureFacts();
const views = recordViewsOf(facts, TODAY);
const weeks = recordWeeksOf(facts, TODAY);
const chapters = recordChaptersOf(facts, CHAPTER_INPUT, TODAY);
const caption = (key: string, day: string) => captionOf({ facts, weeks, chapters, view: views.find((v) => v.key === key)!, views, day, today: TODAY });

it('weeks are Sunday to Saturday, clipped to the record and today, and partition its days', () => {
  expect(weeks[0]).toMatchObject({ startDay: '2026-05-10', range: { fromDay: START, toDay: '2026-05-16' } });
  expect(weeks[weeks.length - 1].range).toEqual({ fromDay: '2027-01-17', toDay: TODAY });
  weeks.slice(1).forEach((w, i) => expect(w.range.fromDay).toBe(shiftDay(weeks[i].range.toDay, 1)));
});

describe('§9 criterion 3 — the hatch', () => {
  it('exactly the weeks with nothing logged, a week holding only a look included', () => {
    expect(weeks.filter((w) => w.hatched).map((w) => w.startDay)).toEqual(['2026-08-09', '2026-08-16', '2027-01-03']);
    expect(weeks.filter((w) => w.hatched).every((w) => UNLOGGED.some((r) => w.startDay >= r.fromDay && w.startDay <= r.toDay))).toBe(true);
  });

  it('one entry of any kind lifts it', () => {
    for (const type of ['vomit', 'meal', 'medication', 'weight_check', 'other', 'a_type_this_build_does_not_know']) {
      const f = factsOf([row('a', 'meal', at('2026-06-01', 8)), row('b', type, at('2026-06-10', 23, 59))], '2026-06-20');
      expect(recordWeeksOf(f, '2026-06-20').map((w) => w.hatched)).toEqual([false, false, true]);
    }
  });

  it('in every view a hatched week tallies to nothing', () => {
    for (const view of views) {
      weekTalliesOf(facts.days, weeks, view).forEach((t, i) => {
        if (weeks[i].hatched) expect(t.count ?? 0).toBe(0);
        else expect(t.logged).toBeGreaterThan(0);
      });
    }
  });

  it('counts unlogged days in a week that is not hatched, and never today', () => {
    const f = factsOf(mealDays('2026-06-07', '2026-06-09'), '2026-06-13');
    expect(recordWeeksOf(f, '2026-06-13')[0]).toMatchObject({ hatched: false, unloggedDays: 3 });
  });
});

describe('the caption', () => {
  it.each([
    ['all', '2026-10-20', 'The rabbit trial, after a visit', '1 vomit', 'Oct 18 to 24, 2026'],
    ['vomit', '2026-12-31', 'Since the last visit', '1 vomit', 'Dec 27, 2026 to Jan 2'],
    ['vomit', '2026-08-10', 'The rabbit trial', 'nothing logged', 'Aug 9 to 15, 2026'],
    ['vomit', '2026-08-18', 'The rabbit trial', 'no vomits logged, 7 days with nothing logged', 'Aug 16 to 22, 2026'],
    ['lethargy', '2026-12-31', 'Since the last visit', 'no lethargy entries logged', 'Dec 27, 2026 to Jan 2'],
    ['noticed', '2026-12-01', 'Since the last visit', null, 'Nov 29 to Dec 5, 2026'],
    ['weight', '2026-11-14', 'Since the last visit', '1 weigh-in', 'Nov 8 to 14, 2026'],
    ['medicine', '2026-09-21', 'The rabbit trial, after a visit', '6 logged, 1 not given in full, 1 unconfirmed', 'Sep 20 to 26, 2026'],
  ])('%s on %s', (key, day, title, count, dates) => {
    expect(caption(key, day)).toEqual({ title, count, dates });
  });

  it('a partly logged week says its empty days, whether or not it holds the kind (B4)', () => {
    const gappy = (d: string) => d >= '2026-06-09' && d <= '2026-06-13';
    const rows = [...mealDays('2026-06-01', '2026-06-20', gappy), ...['2026-06-02', '2026-06-03', '2026-06-08'].map((d) => row(`v${d}`, 'vomit', at(d, 9)))];
    const say = () => {
      const f = factsOf(rows, '2026-06-20');
      const v = recordViewsOf(f, '2026-06-20');
      return captionOf({ facts: f, weeks: recordWeeksOf(f, '2026-06-20'), chapters: recordChaptersOf(f, { examDays: [], trials: [] }, '2026-06-20'), view: v[1], views: v, day: '2026-06-10', today: '2026-06-20' })?.count;
    };
    expect(say()).toBe('1 vomit, 5 days with nothing logged');
  });

  it('says nothing for a day outside the record', () => {
    expect(caption('all', shiftDay(START, -1))).toBeNull();
    expect(caption('all', shiftDay(TODAY, 1))).toBeNull();
  });

  it('a pet with no symptom is counted in everything logged', () => {
    const f = factsOf(mealDays('2026-06-07', '2026-06-13'), '2026-06-14');
    const v = recordViewsOf(f, '2026-06-14');
    const w = recordWeeksOf(f, '2026-06-14');
    const say = (day: string) => captionOf({ facts: f, weeks: w, chapters: recordChaptersOf(f, { examDays: [], trials: [] }, '2026-06-14'), view: v[0], views: v, day, today: '2026-06-14' })?.count;
    expect(say('2026-06-10')).toBe('7 logged');
    expect(say('2026-06-14')).toBe('nothing logged yet');
  });
});

it('nothing logged: no weeks', () => {
  expect(recordWeeksOf(factsOf([], TODAY), TODAY)).toEqual([]);
});
