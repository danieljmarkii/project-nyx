jest.mock('./supabase', () => ({ supabase: {} }));

import { at, CHAPTER_INPUT, factsOf, fixtureFacts, mealDays, RABBIT, row, START, TODAY } from './__fixtures__/recordPage';
import { TRIAL_OVERRUN_GRACE_DAYS } from './dietTrial';
import { shiftDay } from './historyDays';
import { chapterBreaksOf, chapterCountsText, chapterOn, examDaysOf, jumpListOf, recordChaptersOf, type ChapterInput } from './recordChapters';
import { recordViewsOf } from './recordViews';
import type { HistoryVisitRow } from './vetVisits';

const facts = fixtureFacts();
const views = recordViewsOf(facts, TODAY);
const view = (key: string) => views.find((v) => v.key === key)!;

/** A record of meals from Jan 1 2026, day N being Jan 1 + N. */
const day = (n: number) => shiftDay('2026-01-01', n);
const chaptersOf = (length: number, input: Partial<ChapterInput>) =>
  recordChaptersOf(factsOf(mealDays(day(0), day(length)), day(length)), { examDays: [], trials: [], ...input }, day(length)).map((c) => [c.range.fromDay, c.name]);
const trial = (first: number, last: number | null, target = 56) => ({ startedAt: day(first), endedAt: last === null ? null : day(last), targetDurationDays: target, label: 'Duck trial' });

describe('the fixture', () => {
  const chapters = recordChaptersOf(facts, CHAPTER_INPUT, TODAY);

  it('breaks at both visits and at the trial\'s start and end, and partitions the record', () => {
    expect(chapters.map((c) => [c.range.fromDay, c.range.toDay, c.name])).toEqual([
      [START, '2026-07-25', 'Before the trial'],
      ['2026-07-26', '2026-09-15', 'The rabbit trial'],
      ['2026-09-16', '2026-10-20', 'The rabbit trial, after a visit'],
      ['2026-10-21', '2026-11-13', 'After the trial'],
      ['2026-11-14', TODAY, 'Since the last visit'],
    ]);
    expect(chapterOn(chapters, '2026-10-21')?.name).toBe('After the trial');
    expect(chapterOn(chapters, shiftDay(TODAY, 1))).toBeNull();
  });

  it('says a chapter\'s counts with its unlogged days', () => {
    const say = (i: number, key: string) => chapterCountsText(facts, chapters[i], view(key), views, TODAY);
    expect(say(1, 'all')).toBe('7 vomits, 4 coughs and 2 sneezes in 52 days, answered in Noticed, 14 days with nothing logged');
    expect(say(3, 'lethargy')).toBe('no lethargy entries logged in 24 days');
    expect(say(1, 'noticed')).toBeNull();
  });

  it('draws the older chapter under each break, and none in the Weight view (T-10)', () => {
    const breaks = chapterBreaksOf(chapters, view('all'));
    expect(breaks.map((b) => [b.belowDay, b.chapter.name])).toEqual([
      ['2026-11-14', 'After the trial'], ['2026-10-21', 'The rabbit trial, after a visit'], ['2026-09-16', 'The rabbit trial'], ['2026-07-26', 'Before the trial'],
    ]);
    expect(chapterBreaksOf(chapters, view('weight'))).toEqual([]);
  });

  it('go to a date: today, two visits, the trial, then months whose counts add up', () => {
    const rows = jumpListOf(facts, CHAPTER_INPUT, view('vomit'), views, TODAY);
    expect(rows.slice(0, 5)).toEqual([
      { kind: 'today', label: 'Today', detail: null, day: TODAY, count: null },
      { kind: 'visit', label: 'The last visit', detail: 'Nov 14, 2026', day: '2026-11-14', count: '14 vomits in the 68 days since, 7 days with nothing logged' },
      { kind: 'visit', label: 'The visit before', detail: 'Sep 16, 2026', day: '2026-09-16', count: '12 vomits in the 59 days until the next' },
      { kind: 'trial', label: 'The rabbit trial', detail: 'Jul 26 to Oct 20, 2026', day: '2026-07-26', count: '14 vomits in 87 days, 14 days with nothing logged' },
      { kind: 'month', label: 'January', detail: 'to Jan 20', day: TODAY, count: '2 vomits, 7 days with nothing logged' },
    ]);
    const months = rows.filter((r) => r.kind === 'month');
    expect(months.map((r) => r.day)).toEqual([TODAY, '2026-12-31', '2026-11-30', '2026-10-31', '2026-09-30', '2026-08-31', '2026-07-31', '2026-06-30', '2026-05-31']);
    expect(months[1].label).toBe('December 2026');
    expect(months.map((r) => r.detail).filter(Boolean)).toEqual(['to Jan 20', 'from May 14, 2026']);
    expect(jumpListOf(facts, CHAPTER_INPUT, view('noticed'), views, TODAY).every((r) => r.count === null)).toBe(true);
  });
});

describe('the merge, the cap and the edges', () => {
  it.each<[string, number, Partial<ChapterInput>, [string, string][]]>([
    ['no breaks', 40, {}, [[day(0), 'The whole record']]],
    ['day one', 0, {}, [[day(0), 'Today']]],
    ['day five', 4, {}, [[day(0), 'The first days']]],
    ['14 days apart merge into the later', 100, { examDays: [day(40), day(54)] }, [[day(0), 'The first weeks'], [day(54), 'Since the last visit']]],
    ['15 days apart do not', 100, { examDays: [day(40), day(55)] }, [[day(0), 'The first weeks'], [day(40), 'Between visits'], [day(55), 'Since the last visit']]],
    ['a run of visits thins, it does not collapse', 100, { examDays: [day(40), day(50), day(60)] }, [[day(0), 'The first weeks'], [day(40), 'Between visits'], [day(60), 'Since the last visit']]],
    ['a visit just before a trial joins it', 78, { examDays: [day(42)], trials: [trial(49, null)] }, [[day(0), 'Before the trial'], [day(49), 'The duck trial']]],
    ['a visit today is no break until tomorrow', 78, { examDays: [day(78)] }, [[day(0), 'The whole record']]],
    ['a visit dated ahead never swallows a real one', 78, { examDays: [day(70), day(80)] }, [[day(0), 'The first months'], [day(70), 'Since the last visit']]],
    ['a visit on or before the first entry opens nothing', 78, { examDays: [day(0), day(-9)] }, [[day(0), 'Since the last visit']]],
    ['a visit inside a running trial', 78, { examDays: [day(60)], trials: [trial(20, null)] }, [[day(0), 'Before the trial'], [day(20), 'The duck trial'], [day(60), 'The duck trial, since the last visit']]],
    ['a trial ended today is still the trial', 78, { trials: [trial(20, 78)] }, [[day(0), 'Before the trial'], [day(20), 'The duck trial']]],
    ['a trial nobody closed ends where belief does', 200, { trials: [trial(20, null, 28)] }, [[day(0), 'Before the trial'], [day(20), 'The duck trial'], [day(20 + 28 + TRIAL_OVERRUN_GRACE_DAYS), 'After the trial']]],
    ['a trial end folded into a visit is not all trial', 100, { examDays: [day(70)], trials: [trial(20, 60)] }, [[day(0), 'Before the trial'], [day(20), 'The duck trial and after'], [day(70), 'Since the last visit']]],
    ['a trial start folded into a visit', 100, { examDays: [day(30)], trials: [trial(20, null)] }, [[day(0), 'Before the duck trial and its first days'], [day(30), 'The duck trial, since the last visit']]],
    ['a trial shorter than the merge', 100, { trials: [trial(20, 29)] }, [[day(0), 'Before and during the duck trial'], [day(30), 'After the trial']]],
    ['a trial that began before the record', 100, { trials: [trial(-30, 40)] }, [[day(0), 'The duck trial'], [day(41), 'After the trial']]],
    ['a trial ending before it starts is left out', 100, { trials: [trial(40, 20)] }, [[day(0), 'The whole record']]],
  ])('%s', (_, length, input, expected) => {
    expect(chaptersOf(length, input)).toEqual(expected);
  });

  it('at most six: past that the oldest join as Earlier', () => {
    const examDays = [20, 40, 60, 80, 100].map(day);
    expect(chaptersOf(130, { examDays })).toHaveLength(6);
    expect(chaptersOf(130, { examDays })[0][1]).toBe('The first weeks');
    const seven = chaptersOf(130, { examDays: [...examDays, day(120)] });
    expect(seven.map((c) => c[1])).toEqual(['Earlier', 'Between visits', 'Between visits', 'Between visits', 'Between visits', 'Since the last visit']);
    expect(seven.map((c) => c[0])).toEqual([0, 40, 60, 80, 100, 120].map(day));
  });

  it('only an in clinic visit is an exam', () => {
    const visit = (channel?: HistoryVisitRow['channel']) => ({ visitedAt: '2026-09-16', ...(channel ? { channel } : {}) }) as HistoryVisitRow;
    expect(examDaysOf([visit('in_clinic')])).toEqual(['2026-09-16']);
    expect(examDaysOf([visit(), visit('call' as HistoryVisitRow['channel'])])).toEqual([]);
  });

  it('the jump list leaves out what the chart cannot land on', () => {
    const f = factsOf(mealDays(day(0), day(50)), day(50));
    const v = recordViewsOf(f, day(50));
    const rows = jumpListOf(f, { examDays: [day(-5), day(50), day(60)], trials: [trial(-90, -40), { ...RABBIT, startedAt: day(60), endedAt: null }] }, v[0], v, day(50));
    expect(rows.map((r) => r.kind)).toEqual(['today', 'month', 'month']);
    const running = jumpListOf(f, { examDays: [], trials: [trial(20, null)] }, v[0], v, day(50));
    expect(running[1]).toEqual({ kind: 'trial', label: 'The duck trial', detail: 'since Jan 21', day: day(20), count: '31 logged in 31 days' });
    // Closed by nobody: no end is printed for it.
    const late = Array.from({ length: 12 }, (_, i) => row(`v${i}`, 'vomit', at(day(185 + i), 9)));
    const lapsed = factsOf([...mealDays(day(0), day(200)), ...late], day(200));
    const lv = recordViewsOf(lapsed, day(200));
    const jump = (t: ReturnType<typeof trial>) => jumpListOf(lapsed, { examDays: [], trials: [t] }, lv[1], lv, day(200))[1];
    expect(jump(trial(20, null, 28))).toMatchObject({ detail: 'from Jan 21, no end recorded', count: '12 vomits in 181 days' });
    expect(jump(trial(-9, 9))).toMatchObject({ detail: 'Dec 23, 2025 to Jan 10', count: 'no vomits logged in 10 days on record' });
  });

  it('a month that is not whole says which days it covers', () => {
    const months = (from: number, to: number) => {
      const f = factsOf(mealDays(day(from), day(to)), day(to));
      const v = recordViewsOf(f, day(to));
      return jumpListOf(f, { examDays: [], trials: [] }, v[0], v, day(to)).filter((r) => r.kind === 'month').map((r) => r.detail);
    };
    expect(months(0, 92)).toEqual(['to Apr 3', null, null, null]);
    expect(months(0, 89)).toEqual([null, null, null]); // Mar 31: over but for today
    expect(months(4, 9)).toEqual(['Jan 5 to 10']);
  });
});
