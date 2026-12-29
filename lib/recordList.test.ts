import { CHAPTER_INPUT, LOOK_DAYS, TODAY, at, factsOf, fixtureFacts, mealDays, row } from './__fixtures__/recordPage';
import { dayCountFor, dayFactsOn, shiftDay } from './historyDays';
import { chapterBreaksOf, recordChaptersOf } from './recordChapters';
import {
  CHUNK_DAYS,
  chunkEndOf,
  gapTextOf,
  headerPartsOf,
  recordSectionsOf,
  sectionIndexOn,
  sectionKeyOf,
  sectionRangeOf,
  stretchIn,
  stretchOf,
  type RecordSection,
} from './recordList';
import { recordViewsOf, viewFiltersOf, type RecordView } from './recordViews';

const facts = fixtureFacts();
const views = recordViewsOf(facts, TODAY);
const chapters = recordChaptersOf(facts, CHAPTER_INPUT, TODAY);
const viewOf = (key: string): RecordView => views.find((v) => v.key === key)!;
const sectionsFor = (view: RecordView, itemDays: readonly string[] = []) =>
  recordSectionsOf({ facts, view, breaks: chapterBreaksOf(chapters, view), itemDays: new Set(itemDays), today: TODAY });

describe('the whole record, one line of days per view', () => {
  it.each(views.map((v) => [v.key, v] as const))('%s: the days are exactly those its counts are on, newest first', (_key, view) => {
    const days = sectionsFor(view).flatMap((s) => (s.kind === 'day' ? [s.day] : []));
    const counted = [...facts.days.values()]
      .filter((f) => f.day <= TODAY)
      .filter((f) =>
        view.kind === 'noticed'
          ? f.looked
          : viewFiltersOf(view).some((filter) => (dayCountFor(f, filter) ?? 0) > 0) || (view.kind === 'all' && f.looked),
      )
      .map((f) => f.day)
      .sort()
      .reverse();
    expect(days).toEqual(counted);
    expect(days.length).toBeGreaterThan(0);
  });

  it.each(views.map((v) => [v.key, v] as const))('%s: days and gaps cover each day once, down to its first entry', (_key, view) => {
    if (view.kind === 'noticed') return; // a look claims nothing about the days around it
    const covered = sectionsFor(view).filter((s) => s.kind !== 'chapter').map(sectionRangeOf);
    // Today with none of this view's kind says nothing, so a list may start a day down.
    let next = covered[0].toDay;
    expect([TODAY, shiftDay(TODAY, -1)]).toContain(next);
    for (const r of covered) {
      expect(r.toDay).toBe(next);
      next = shiftDay(r.fromDay, -1);
    }
    const first = viewFiltersOf(view).flatMap((f) => (f.kind === 'type' ? [facts.firsts.byType[f.type]!] : [facts.firsts.record!])).sort()[0];
    expect(shiftDay(next, 1)).toBe(first);
  });

  it('puts a chapter under the first day of the newer one, and a gap never runs across it', () => {
    for (const view of [viewOf('all'), viewOf('vomit'), viewOf('cough_sneeze')]) {
      const sections = sectionsFor(view);
      const at = sections.flatMap((s, i) => (s.kind === 'chapter' ? [i] : []));
      expect(at).toHaveLength(chapters.length - 1);
      for (const i of at) {
        const chapter = (sections[i] as Extract<RecordSection, { kind: 'chapter' }>).chapter;
        expect(sectionRangeOf(sections[i - 1]).fromDay).toBe(shiftDay(chapter.range.toDay, 1));
        expect(sectionRangeOf(sections[i + 1]).toDay).toBe(chapter.range.toDay);
      }
    }
    expect(sectionsFor(viewOf('weight')).some((s) => s.kind === 'chapter')).toBe(false);
  });

  it('keeps a day with nothing logged apart from one that only lacks this kind', () => {
    const vomit = sectionsFor(viewOf('vomit'));
    for (const s of vomit) {
      if (!('fromDay' in s)) continue;
      for (let day = s.fromDay; day <= s.toDay; day = shiftDay(day, 1)) {
        expect(dayFactsOn(facts.days, day).total === 0).toBe(s.kind === 'unlogged');
      }
    }
    expect(vomit.some((s) => s.kind === 'unlogged')).toBe(true);
  });

  it('shows a visit on a day with nothing logged under All, and under no other view', () => {
    const quiet = '2026-08-12';
    expect(sectionsFor(viewOf('all'), [quiet])).toContainEqual({ kind: 'day', day: quiet });
    expect(sectionsFor(viewOf('vomit'), [quiet])).not.toContainEqual({ kind: 'day', day: quiet });
  });

  it('opens today under All before anything is logged in it, and claims nothing about it elsewhere', () => {
    const yesterday = shiftDay(TODAY, -1);
    const f = factsOf([...mealDays(shiftDay(TODAY, -9), yesterday), row('v', 'vomit', at(shiftDay(TODAY, -5), 9))], TODAY);
    const both = recordViewsOf(f, TODAY);
    const of = (key: string) => recordSectionsOf({ facts: f, view: both.find((v) => v.key === key)!, breaks: [], itemDays: new Set(), today: TODAY });
    expect(of('all')[0]).toEqual({ kind: 'today-open', day: TODAY });
    expect(of('vomit')[0]).toMatchObject({ kind: 'no-match', toDay: yesterday });
  });

  it('is empty for a record with nothing in it, and for Weight before a weigh-in', () => {
    const empty = factsOf([], TODAY);
    for (const view of recordViewsOf(empty, TODAY)) {
      expect(recordSectionsOf({ facts: empty, view, breaks: [], itemDays: new Set(), today: TODAY })).toEqual([]);
    }
  });
});

describe('the words', () => {
  const gap = (kind: 'unlogged' | 'no-match', fromDay = '2026-11-17', toDay = '2026-11-24') => ({ kind, fromDay, toDay });
  it('a gap says its dates, then what the record holds: never that the pet was well', () => {
    expect(gapTextOf(gap('no-match'), viewOf('vomit'), TODAY)).toBe('Nov 17 to 24, 2026, no vomit logged');
    expect(gapTextOf(gap('unlogged'), viewOf('vomit'), TODAY)).toBe('Nov 17 to 24, 2026, nothing logged');
    expect(gapTextOf(gap('no-match', TODAY, TODAY), viewOf('cough_sneeze'), TODAY)).toBe('Jan 20, no cough or sneeze logged');
    expect(gapTextOf(gap('no-match'), viewOf('weight'), TODAY)).toMatch(/, not weighed$/);
  });

  it('a day of coughs and sneezes counts each, and the day once', () => {
    const f = factsOf([row('c', 'cough', at(TODAY, 8)), row('s1', 'sneeze', at(TODAY, 9)), row('s2', 'sneeze', at(TODAY, 9, 5)), row('m', 'meal', at(TODAY, 7))], TODAY);
    const view = recordViewsOf(f, TODAY).find((v) => v.key === 'cough_sneeze')!;
    expect(headerPartsOf(dayFactsOn(f.days, TODAY), view, { isToday: true, hasItems: false }).map((p) => p.text)).toEqual(['1 cough', '2 sneezes', '4 in all']);
  });
});

describe('the stretch on screen', () => {
  const view = viewOf('all');
  const all = sectionsFor(view);

  it('reads enough to fill a phone and no more, in either direction, and always moves', () => {
    const end = chunkEndOf(facts, view, all, 0, 1);
    expect(end).toBeGreaterThan(5);
    expect(all.slice(0, end).filter((s) => s.kind === 'day').length).toBeLessThanOrEqual(CHUNK_DAYS);
    const from = 100;
    expect(chunkEndOf(facts, view, all, from, -1)).toBeLessThan(from);
    expect(chunkEndOf(facts, view, all, all.length - 1, 1)).toBe(all.length);
    expect(chunkEndOf(facts, view, all, 0, -1)).toBe(-1);
  });

  it('survives a re-read that adds a day at the top, and takes the day in only when it was open there', () => {
    const [start, end] = [0, 12];
    const older = all.slice(1); // the same record a day earlier: its newest day not logged yet
    expect(stretchIn(all, stretchOf(older, start, end))).toEqual({ start: 0, end: end + 1 });
    const middle = stretchOf(all, 40, 52);
    expect(stretchIn(all, middle)).toEqual({ start: 40, end: 52 });
    expect(stretchIn(older, middle)).toEqual({ start: 39, end: 51 });
  });

  it('starts where it started when a chapter breaks there, on the break or on the line under it', () => {
    const at = all.flatMap((s, i) => (s.kind === 'chapter' ? [i] : []));
    expect(at.length).toBeGreaterThan(1);
    for (const i of at) {
      for (const start of [i, i + 1]) expect(stretchIn(all, stretchOf(all, start, start + 5))).toEqual({ start, end: start + 5 });
    }
  });

  it('keeps a stretch whose own edge day was removed', () => {
    const without = all.filter((_, i) => i !== 40 && i !== 51);
    const { start, end } = stretchIn(without, stretchOf(all, 40, 52));
    expect(without.slice(start, end)).toEqual(all.slice(41, 51));
  });

  it('lands on the day, on the gap that holds it, or on the next older line, never on a break', () => {
    for (const day of [TODAY, '2026-08-15', '2026-11-13', chapters[1].range.toDay]) {
      const s = all[sectionIndexOn(all, day)];
      expect(s.kind).not.toBe('chapter');
      expect(sectionRangeOf(s).fromDay <= day && day <= sectionRangeOf(s).toDay).toBe(true);
    }
    const noticed = sectionsFor(viewOf('noticed'));
    expect(noticed[sectionIndexOn(noticed, '2026-11-01')]).toEqual({ kind: 'day', day: LOOK_DAYS[0] });
    expect(noticed[sectionIndexOn(noticed, '2026-06-01')]).toEqual({ kind: 'day', day: LOOK_DAYS[0] });
    expect(sectionIndexOn([], TODAY)).toBe(-1);
  });

  it('gives every line its own key', () => {
    for (const v of views) {
      const keys = sectionsFor(v).map(sectionKeyOf);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});
