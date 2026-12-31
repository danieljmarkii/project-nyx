// The chart's geometry against the record it draws (CUL-3326). Counts are checked against the
// entries themselves, so the drawing and the counter cannot be wrong together.

import {
  at, CHAPTER_INPUT, factsOf, fixtureDayOf, fixtureEntries, fixtureFacts, LOOK_DAYS, mealDays, row, START, TODAY, UNLOGGED,
} from './__fixtures__/recordPage';
import { shiftDay, type HistoryFacts, type PopulationRow } from './historyDays';
import type { RecordFacts } from './historyQueries';
import type { LookDayRow } from './lookDayCounts';
import {
  MARKER_LINE, chartSpokenOf, dayAtOffset, offsetAtX, offsetOf, panFor, pinAt, recordChartLayoutOf, weekEndFrom, xOfOffset,
  type RecordChartInput, type RecordChartLayout,
} from './recordChart';
import { recordChaptersOf, type ChapterInput } from './recordChapters';
import { recordViewsOf, type RecordView } from './recordViews';
import { captionOf, recordWeeksOf } from './recordWeeks';
import { lbsToKg } from './weightUnits';

const WIDTHS = [288, 358]; // 320 and 390, less the page's 16pt each side
const NO_CHAPTERS: ChapterInput = { examDays: [], trials: [] };

const look = (day: string, words: string[], outcome: LookDayRow['outcome'] = 'observed'): LookDayRow => ({
  eventId: `look-${day}-${words.join()}`, localDay: day, createdAt: `${day}T12:00:00.000Z`, outcome, words, vocabVersion: 1,
});

function inputOf(
  facts: RecordFacts & HistoryFacts,
  key: string,
  more: Partial<RecordChartInput> = {},
  today = TODAY,
  chapterInput: ChapterInput = NO_CHAPTERS,
): RecordChartInput {
  const views = recordViewsOf(facts, today);
  const view = views.find((v) => v.key === key);
  if (!view) throw new Error(`no ${key} view: ${views.map((v) => v.key).join()}`);
  return {
    facts, views, view, today, weeks: recordWeeksOf(facts, today), chapters: recordChaptersOf(facts, chapterInput, today),
    visitDays: chapterInput.examDays, weighIns: [], looks: [], looksOpen: true, lookPet: { species: 'cat' }, medicineNames: new Map(), ...more,
  };
}

const layoutOf = (input: RecordChartInput, width = 358): RecordChartLayout => {
  const l = recordChartLayoutOf(input, width);
  if (l === null) throw new Error('no layout');
  return l;
};
const all = <T,>(l: RecordChartLayout, pick: (c: RecordChartLayout['chapters'][number]) => T[]): T[] => l.chapters.flatMap(pick);

const fixture = fixtureFacts();
const entries = fixtureEntries().map((e) => ({ type: e.type, day: fixtureDayOf(e), foodType: e.foodType })).filter((e) => e.day <= TODAY);
const looks = LOOK_DAYS.map((d) => look(d, ['hiding', 'played']));

describe('every entry is a mark', () => {
  it.each(WIDTHS)('a symptom view draws one dot per entry at %i, in the chapter of its day', (width) => {
    const input = inputOf(fixture, 'vomit', {}, TODAY, CHAPTER_INPUT);
    const l = layoutOf(input, width);
    const vomits = entries.filter((e) => e.type === 'vomit');
    expect(vomits.length).toBeGreaterThan(40);
    expect(all(l, (c) => c.symptom)).toHaveLength(vomits.length);
    input.chapters.forEach((c, i) => {
      const n = vomits.filter((e) => e.day >= c.range.fromDay && e.day <= c.range.toDay).length;
      expect(l.chapters[i].symptom).toHaveLength(n);
    });
    // Inside the plot, and no two on one spot.
    const dots = all(l, (c) => c.symptom);
    dots.forEach((d) => {
      expect(d.y - d.r).toBeGreaterThanOrEqual(0);
      expect(d.y + d.r).toBeLessThanOrEqual(l.plotH);
    });
    expect(new Set(dots.map((d) => `${d.x.toFixed(2)},${d.y.toFixed(2)}`)).size).toBe(dots.length);
  });

  it('All stacks the first symptom and gives each further one a lane with a dot a week', () => {
    const input = inputOf(fixture, 'all');
    const l = layoutOf(input);
    const symptoms = input.views.filter((v) => v.kind === 'symptom');
    const weeksWith = (v: RecordView) =>
      input.weeks.filter((w) => entries.some((e) => (v.types as readonly string[]).includes(e.type) && e.day >= w.range.fromDay && e.day <= w.range.toDay)).length;
    const lanes = symptoms.slice(1).reduce((n, v) => n + weeksWith(v), 0);
    expect(all(l, (c) => c.symptom)).toHaveLength(entries.filter((e) => e.type === 'vomit').length + lanes);
    expect(l.pinnedLabels.map((p) => p.text)).toEqual(symptoms.slice(1).map((v) => v.label));
  });

  it('a symptom too rare for a lane is named under All', () => {
    expect(layoutOf(inputOf(fixture, 'all')).also).toBe('Also logged: Itching, Medicine, Weight');
    expect(layoutOf(inputOf(fixture, 'vomit')).also).toBeNull();
  });

  it('Eating stacks treats on meals, to one scale', () => {
    const input = inputOf(fixture, 'eating');
    const l = layoutOf(input);
    const meals = all(l, (c) => c.meals);
    const treats = all(l, (c) => c.treats);
    const total = (bars: { h: number }[]) => bars.reduce((n, b) => n + b.h, 0);
    const [m, t] = ['meal', 'treat'].map((f) => entries.filter((e) => e.type === 'meal' && e.foodType === f).length);
    expect(total(meals) / total(treats)).toBeCloseTo(m / t, 5);
    [...meals, ...treats].forEach((b) => expect(b.y).toBeGreaterThanOrEqual(0));
  });

  it('a lane name never covers a dot: it moves above its lane', () => {
    const l = layoutOf(inputOf(fixture, 'all'), 288);
    // The fixture coughs from its first week, under where the name would sit.
    const dots = all(l, (c) => c.symptom);
    for (const name of l.pinnedLabels) {
      const over = dots.filter((d) => d.x < name.text.length * 6 && Math.abs(d.y - name.y) < 6);
      expect(over).toEqual([]);
    }
  });
});

describe('what the first review found missing', () => {
  it('a worry marked before the first entry, or a day ahead, is named', () => {
    const facts = factsOf([row('m', 'meal', at('2027-01-10', 8))], TODAY, ['2027-01-15']);
    const marked = [look('2027-01-03', []), look('2027-01-04', ['hiding']), look('2027-01-15', ['played']), look('2027-01-21', ['stiff'])];
    const l = layoutOf(inputOf(facts, 'noticed', { looks: marked }));
    expect(all(l, (c) => c.words)).toHaveLength(1);
    expect(l.also).toBe('Marked before the first entry: a word this version of the app can’t show yet, Hiding. Marked after today: Stiff');
  });

  it('a week of kinds with no icon is named under All, never left to look quiet', () => {
    const facts = factsOf([
      ...['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => row(`v-${d}`, 'vomit', at(d, 9))),
      row('o', 'other', at('2026-12-22', 9)), row('s', 'stool_normal', at('2026-12-23', 9)), row('x', 'seizure_from_a_newer_app', at('2026-12-29', 9)),
    ], TODAY);
    expect(layoutOf(inputOf(facts, 'all')).also).toBe('Also logged: Stool, Other, something this version of the app can’t show yet');
  });

  it('a week of only doses or only a weigh in is named under All', () => {
    const facts = factsOf([
      ...['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => row(`v-${d}`, 'vomit', at(d, 9))),
      row('d', 'medication', at('2026-12-22', 9), { isDose: true }), row('w', 'weight_check', at('2026-12-29', 9)),
    ], TODAY);
    expect(layoutOf(inputOf(facts, 'all')).also).toBe('Also logged: Medicine, Weight');
  });

  it('a worry marked in Noticed is named under All, with no count', () => {
    const facts = factsOf([
      ...['2026-12-01', '2026-12-02', '2026-12-03'].map((d) => row(`v-${d}`, 'vomit', at(d, 9))), ...mealDays('2026-12-01', TODAY),
    ], TODAY, ['2027-01-12']);
    expect(layoutOf(inputOf(facts, 'all', { looks: [look('2027-01-12', ['hiding']), look('2027-01-13', ['hiding'])] })).also).toBe('Also logged: Noticed');
  });

  it('a thin week’s food and a lone treat both show, inside the plot', () => {
    const many = Array.from({ length: 99 }, (_, i) => row(`m${i}`, 'meal', at('2026-12-15', 1, i % 60)));
    const facts = factsOf([...many, row('t', 'meal', at('2026-12-15', 9), { foodType: 'treat' }), row('one', 'meal', at('2027-01-05', 9))], TODAY);
    for (const key of ['all', 'eating']) {
      const l = layoutOf(inputOf(facts, key));
      const bars = [...all(l, (c) => c.meals), ...all(l, (c) => c.treats)];
      expect(bars).toHaveLength(3);
      bars.forEach((b) => {
        expect(b.h).toBeGreaterThanOrEqual(MARKER_LINE);
        expect(b.y).toBeGreaterThanOrEqual(-0.001);
        expect(b.y + b.h).toBeLessThanOrEqual(l.plotH + 0.001);
      });
    }
  });

  it('one very bad week leaves every other dot wider than the marker’s line', () => {
    const july = Array.from({ length: 30 }, (_, i) => row(`j${i}`, 'vomit', at('2026-07-15', 1, i)));
    const facts = factsOf([...july, row('now', 'vomit', at(TODAY, 9)), ...mealDays('2026-06-01', TODAY)], TODAY);
    for (const width of WIDTHS) {
      const dots = all(layoutOf(inputOf(facts, 'all'), width), (c) => c.symptom);
      expect(dots).toHaveLength(31);
      dots.forEach((d) => {
        expect(d.r * 2).toBeGreaterThan(MARKER_LINE);
        expect(d.y - d.r).toBeGreaterThanOrEqual(-0.001);
      });
    }
  });

  it('a medicine named only by its regimen keeps its own line, and two nobody named stay two', () => {
    const dose = (reg: string, day: string) => row(`${reg}-${day}`, 'medication', at(day, 8), { isDose: true, medicationId: reg });
    const facts = factsOf([dose('pred', '2026-12-10'), dose('gaba', '2027-01-10'), dose('x', '2027-01-11'), dose('y', '2027-01-12')], TODAY);
    const l = layoutOf(inputOf(facts, 'medicine', { medicineNames: new Map([['pred', 'Prednisolone'], ['gaba', 'Gabapentin']]) }));
    expect([...l.labels, ...l.pinnedLabels].sort((a, b) => a.y - b.y).map((x) => x.text)).toEqual(['Prednisolone', 'Gabapentin', 'Medicine', 'Medicine']);
  });

  it('VoiceOver hears an empty week under Noticed, which prints nothing', () => {
    const say = (day: string) => chartSpokenOf(inputOf(fixture, 'noticed', { looks }), day);
    expect(say(UNLOGGED[1].fromDay)).toMatch(/, nothing logged$/);
    expect(say(LOOK_DAYS[0])).toMatch(/Hiding, Played, nothing else logged$/);
    expect(say(START)).not.toContain('nothing');
  });

  it('and never that nothing was logged while a warning counts entries this phone lacks (CUL-3609)', () => {
    const input = inputOf(fixture, 'noticed', { looks });
    const say = (day: string) => chartSpokenOf({ ...input, view: { ...input.view, behind: true } }, day);
    expect(say(UNLOGGED[1].fromDay)).toMatch(/, nothing on this phone$/);
    expect(say(LOOK_DAYS[0])).toMatch(/Hiding, Played, nothing else on this phone$/);
  });
});

describe('quiet weeks', () => {
  it.each(['all', 'vomit', 'noticed', 'weight', 'eating', 'medicine'])('a week with nothing logged is hatched under %s', (key) => {
    const input = inputOf(fixture, key, { looks });
    const l = layoutOf(input);
    expect(l.hatches).toHaveLength(input.weeks.filter((w) => w.hatched).length);
    expect(l.hatches.length).toBeGreaterThanOrEqual(UNLOGGED.length);
    expect(l.hatches.every((h) => h.h === l.plotH)).toBe(true);
  });

  it('the days before the record are blank, never hatched', () => {
    const facts = factsOf(mealDays('2027-01-15', TODAY), TODAY);
    const l = layoutOf(inputOf(facts, 'all'));
    expect(l.weekW).toBeCloseTo(358 / 9);
    expect(l.hatches).toEqual([]);
    expect(l.chapters[0].from).toBeGreaterThan(l.width * 0.7);
  });

  it('nothing logged at all draws nothing', () => {
    expect(recordChartLayoutOf(inputOf(factsOf([], TODAY), 'weight'), 358)).toBeNull();
  });
});

describe('Noticed', () => {
  const noted = (day: string, note: boolean): PopulationRow => row(`m-${day}`, 'meal', at(day, 8), { hasNote: note });
  const facts = factsOf([noted('2027-01-01', false), noted('2027-01-05', true), noted('2027-01-08', true)], TODAY, ['2027-01-02']);

  it('worries lead, nothing unusual is hollow, notes are ticks, and no number is printed', () => {
    const l = layoutOf(inputOf(facts, 'noticed', {
      looks: [look('2027-01-02', ['played']), look('2027-01-03', ['played', 'hiding']), look('2027-01-04', [], 'nothing_unusual')],
    }));
    expect([...l.labels, ...l.pinnedLabels].sort((a, b) => a.y - b.y).map((x) => x.text)).toEqual(['Hiding', 'Nothing unusual', 'Played', 'Your notes']);
    expect(all(l, (c) => c.words)).toHaveLength(3);
    expect(all(l, (c) => c.wordsHollow)).toHaveLength(1);
    expect(all(l, (c) => c.notes)).toHaveLength(2);
    expect(JSON.stringify([l.labels, l.pinnedLabels].flat().map((x) => x.text))).not.toMatch(/\d/);
  });

  it('a word marked twice in a day is one dot, and words past the fourth row are named', () => {
    const l = layoutOf(inputOf(facts, 'noticed', {
      looks: [
        look('2027-01-02', ['hiding', 'stiff', 'limping', 'drooling', 'played', 'from_a_newer_version']),
        look('2027-01-02', ['hiding']),
      ],
    }));
    expect(all(l, (c) => c.words)).toHaveLength(4);
    expect(l.also).toBe('Also marked: Played, a word this version of the app can’t show yet');
  });

  // A run of calm looks is not a sign a pet that is not eating is well (CUL-3608).
  describe.each([['not eating, or not known', { looksOpen: false }], ['not said', { looksOpen: undefined }]])('while the pet is %s', (_, held) => {
    const marked = [
      look('2026-12-30', ['lively']), look('2026-12-31', [], 'nothing_unusual'), // before the first entry
      look('2027-01-02', ['played']), look('2027-01-03', ['played', 'hiding']), look('2027-01-04', [], 'nothing_unusual'),
      look('2027-01-06', ['from_a_newer_version']), look('2027-01-21', ['jumped_high', 'limping']),
    ];
    const CALM = /nothing unusual|played|lively|jumped/i;
    const saidBy = (l: RecordChartLayout) => [...l.labels, ...l.pinnedLabels].map((x) => x.text).concat(l.also ?? '').join(' | ');

    it('no calm word is drawn or named, and every worry still is', () => {
      const open = layoutOf(inputOf(facts, 'noticed', { looks: marked }));
      expect(saidBy(open)).toMatch(/Nothing unusual.*Played.*Lively/);
      const l = layoutOf(inputOf(facts, 'noticed', { looks: marked, ...held }));
      expect(saidBy(l)).not.toMatch(CALM);
      expect(all(l, (c) => c.wordsHollow)).toEqual([]);
      const xs = (of: RecordChartLayout) => all(of, (c) => c.words).map((w) => w.x);
      const worries = marked.map((m) => ({ ...m, words: m.words.filter((w) => w === 'hiding') })).filter((m) => m.words.length > 0);
      expect(xs(l)).toEqual(xs(layoutOf(inputOf(facts, 'noticed', { looks: worries }))));
      expect(xs(l)).toHaveLength(1);
      expect(saidBy(l)).toMatch(/Hiding.*Your notes.*a word this version.*Marked after today: Limping/);
      expect(all(l, (c) => c.notes)).toEqual(all(open, (c) => c.notes).map((n) => ({ ...n, y: expect.any(Number) })));
    });

    it('and none is spoken, in any week', () => {
      const input = inputOf(facts, 'noticed', { looks: marked, ...held });
      const said = input.weeks.map((w) => chartSpokenOf(input, w.range.toDay)).join(' | ');
      expect(said).not.toMatch(CALM);
      expect(said).toMatch(/Hiding/);
    });

    it('a week whose one look is held is not a week with nothing in it', () => {
      const gap = factsOf([noted('2026-11-02', false), noted('2027-01-19', false)], TODAY, ['2026-12-08']);
      const say = (marks: LookDayRow[]) => chartSpokenOf(inputOf(gap, 'noticed', { looks: marks, ...held }), '2026-12-09');
      expect(say([look('2026-12-08', [], 'nothing_unusual')])).toMatch(/, nothing else logged$/);
      expect(say([])).toMatch(/, nothing logged$/);
    });
  });
});

describe('Medicine', () => {
  const dose = (item: string, day: string, h = 8) => row(`${item}-${day}-${h}`, 'medication', at(day, h), { isDose: true, medicationItemId: item });
  const names = new Map(['a', 'b', 'c', 'd', 'e'].map((k) => [k, `Med ${k.toUpperCase()}`]));

  it('one row a medicine, one tick a dose, and the one left off is the one stopped longest ago', () => {
    const facts = factsOf([
      dose('b', '2026-12-01'), dose('b', '2026-12-02'), dose('a', '2026-12-05'), dose('a', '2027-01-19'), dose('a', '2027-01-19', 20),
      dose('c', '2027-01-02'), dose('d', '2027-01-03'), dose('e', '2027-01-04'),
    ], TODAY);
    const l = layoutOf(inputOf(facts, 'medicine', { medicineNames: names }));
    expect(all(l, (c) => c.doses)).toHaveLength(6);
    expect([...l.labels, ...l.pinnedLabels].sort((x, y) => x.y - y.y).map((x) => x.text)).toEqual(['Med A', 'Med C', 'Med D', 'Med E']);
    expect(l.also).toBe('Also logged: Med B');
  });

  it('a medicine with no name on file still has its row', () => {
    const l = layoutOf(inputOf(factsOf([dose('zz', '2027-01-02')], TODAY), 'medicine'));
    expect([...l.labels, ...l.pinnedLabels].map((x) => x.text)).toEqual(['Medicine']);
  });
});

describe('Weight', () => {
  const weigh = (day: string, lbs: number) => ({ occurredAt: at(day, 12).toISOString(), weightKg: lbsToKg(lbs) });
  const facts = factsOf([...mealDays(START, TODAY), row('w', 'weight_check', at('2026-06-15', 12))], TODAY);
  const weightAt = (weighIns: RecordChartInput['weighIns'], width = 358) => layoutOf(inputOf(facts, 'weight', { weighIns }), width).weight!;

  it.each(WIDTHS)('each value sits beside its dot at %i, never across it', (width) => {
    const { points, ring } = weightAt([weigh('2026-11-14', 8.1), weigh('2026-06-15', 9.7), weigh('2026-09-16', 8.2)], width);
    expect(ring).toBeNull();
    expect(points.map((p) => p.label?.text)).toEqual(['9.7 lb', '8.2 lb', '8.1 lb']);
    points.forEach((p) => expect(Math.abs(p.label!.x - p.x)).toBeGreaterThan(p.r));
    expect(points[0].y).toBeLessThan(points[1].y);
  });

  it('none is a ring at today and no dot; one is a dot', () => {
    expect(weightAt([])).toEqual({ points: [], ring: expect.any(Object) });
    expect(weightAt([weigh('2026-11-14', 8.1)]).points).toHaveLength(1);
  });

  it('weekly weigh-ins keep every dot, print the newest, and overlap no two values', () => {
    const weekly = Array.from({ length: 30 }, (_, i) => weigh(shiftDay('2026-06-20', i * 7), 60 + (i % 3)));
    const { points } = weightAt(weekly);
    expect(points).toHaveLength(30);
    expect(points[29].label).not.toBeNull();
    const boxes = points.flatMap((p) => {
      if (!p.label) return [];
      const w = p.label.text.length * 7.5;
      const l = p.label.align === 'right' ? p.label.x - w : p.label.x;
      return [{ l, r: l + w, y: p.label.y }];
    });
    expect(boxes.length).toBeGreaterThan(2);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(a.l < b.r && b.l < a.r && Math.abs(a.y - b.y) < 16).toBe(false)));
  });
});

describe('the marker and the strip', () => {
  const long = factsOf(mealDays('2025-01-20', TODAY), TODAY);

  it('a day and its place agree both ways, and the record bounds it', () => {
    const l = layoutOf(inputOf(fixture, 'vomit'));
    for (let day = START; day <= TODAY; day = shiftDay(day, 1)) {
      expect(dayAtOffset(l, offsetAtX(l, xOfOffset(l, offsetOf(l, day))))).toBe(day);
    }
    expect(dayAtOffset(l, offsetAtX(l, -50))).toBe(START);
    expect(dayAtOffset(l, offsetAtX(l, 9999))).toBe(TODAY);
    expect(l.maxPan).toBe(0);
  });

  it('a week ends on its Saturday, or today, and stops at each end', () => {
    const l = layoutOf(inputOf(fixture, 'vomit'));
    const from = (day: string, by: number) => dayAtOffset(l, weekEndFrom(l, offsetOf(l, day), by));
    expect(from('2026-10-20', 0)).toBe('2026-10-24');
    expect(from('2026-10-20', -1)).toBe('2026-10-17');
    expect(from(TODAY, 1)).toBe(TODAY);
    expect(from(START, -1)).toBe(START);
  });

  it('two years slide under a 40 week window and every day can be reached', () => {
    const l = layoutOf(inputOf(long, 'eating'));
    expect(l.contentW / l.weekW).toBeGreaterThan(100);
    expect(l.width / l.weekW).toBeCloseTo(40);
    let pan = l.maxPan;
    for (let o = l.maxOffset; o >= l.minOffset; o--) {
      const x = xOfOffset(l, o);
      pan = panFor(l, x, pan);
      expect(x - pan).toBeGreaterThanOrEqual(0);
      expect(x - pan).toBeLessThanOrEqual(l.width);
    }
    expect(pan).toBe(0);
  });

  it('the chapters cover the record with no gap, and visits and months sit on it', () => {
    const l = layoutOf(inputOf(fixture, 'all', {}, TODAY, CHAPTER_INPUT));
    l.chapters.slice(1).forEach((c, i) => expect(c.from).toBeCloseTo(l.chapters[i].to));
    expect(l.visits).toHaveLength(2);
    expect(l.months.map((m) => m.text)).toContain('2027');
    expect(l.months.map((m) => m.text).slice(0, 3)).toEqual(['Jun', 'Jul', 'Aug']);
  });
});

describe('what it says aloud', () => {
  it('opens with the caption, and names what a week drew without a count', () => {
    const day = '2026-11-14';
    const vomit = inputOf(fixture, 'vomit', {}, TODAY, CHAPTER_INPUT);
    const caption = captionOf({ ...vomit, day })!;
    expect(chartSpokenOf(vomit, day)).toBe(`${caption.count}, ${caption.dates}, ${caption.title}, vet visit Nov 14, 2026`);
    expect(chartSpokenOf(inputOf(fixture, 'noticed', { looks }), LOOK_DAYS[1])).toMatch(/Hiding, Played$/);
    const weighIns = [{ occurredAt: at(day, 12).toISOString(), weightKg: lbsToKg(8.1) }];
    expect(chartSpokenOf(inputOf(fixture, 'weight', { weighIns }), day)).toMatch(/8\.1 lb on Nov 14, 2026$/);
  });
});

describe('the marks of AI’s notes (CUL-3339)', () => {
  const pinned = (pins: string[]) => inputOf(fixtureFacts(), 'all', { pins });
  it('stand over the middle of their week, are spoken there, and are nowhere without a note', () => {
    const l = recordChartLayoutOf(pinned(['2026-10-18', '1999-01-03']), 358)!;
    expect(l.pins).toEqual([{ week: '2026-10-18', x: (offsetOf(l, '2026-10-18') / 7 + 0.5) * l.weekW }]);
    expect(chartSpokenOf(pinned(['2026-10-18']), '2026-10-20')).toContain('has a note written by AI');
    expect(chartSpokenOf(pinned(['2026-10-18']), '2026-10-27')).not.toContain('AI');
    expect(recordChartLayoutOf(inputOf(fixtureFacts(), 'all'), 358)!.pins).toEqual([]);
  });
  it('a tap near one means the nearest, 44pt wide, and only up there', () => {
    const l = { pins: [{ week: 'a', x: 100 }, { week: 'b', x: 130 }] };
    expect([78, 114, 116, 152, 153, 77].map((x) => pinAt(l, x, 10))).toEqual(['a', 'a', 'b', 'b', null, null]);
    expect(pinAt(l, 100, 45)).toBeNull();
  });
});
