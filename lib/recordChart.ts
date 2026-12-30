// Record's chart as geometry (CUL-3326; docs/nyx-record-requirements.md §2.2, the drawing in
// docs/culprit-record-mockups.html round 3, and docs/culprit-weight-mockups.html round 1 for the
// Weight view). Pure: facts in, marks at a width out. `components/record/RecordChart.tsx` draws it.
//
// ONE COUNT. Every symptom dot, lane and bar is History's `dayCountFor`, the call the caption,
// the count line and the day headers sum, so the drawing cannot disagree with the words.
//
// THE WHOLE RECORD ON ONE STRIP. x runs from the first week drawn; the component slides the
// strip under a 40 week window, so nothing here depends on where the window is.
//
// EACH MARK BELONGS TO A CHAPTER, by its day (a lane's dot by its first entry, a bar by its
// week's middle), because the component lights one chapter at a time by moving one value.
//
// NOTHING IS LEFT OUT IN SILENCE. Noticed draws at most four words and Medicine four lines, and All draws
// only the symptoms with an icon and the meals, so a week of anything else (a dose, a weigh-in,
// a rare symptom) would stand blank and unhatched, like a quiet one. Whatever is left off is named in `also`, a look outside the record's days (before
// its first entry, or a day ahead after a flight west) included. A lane label moves above its
// lane when it would cover an entry, and a dot is never narrower than the marker's line.

import { EVENT_TYPES, SYMPTOM_TYPES, type EventTypeKey } from '../constants/eventTypes';
import { dayCountFor, dayFactsOn, dayOfInstant, shiftDay } from './historyDays';
import type { HistoryFacts } from './historyDays';
import type { RecordFacts } from './historyQueries';
import type { LookDayRow } from './lookDayCounts';
import { resolveWord, type LookPetContext } from './lookDisplay';
import { lookWordKind } from '../constants/lookWords';
import type { RecordChapter } from './recordChapters';
import { recordDay, recordDayIndex } from './recordDates';
import { symptomOccurrenceLabel } from './metricDetail';
import { actsAs, hereWords, viewFiltersOf, type FoundEntries, type RecordView } from './recordViews';
import { CHART_WEEKS, captionOf, foundIn, weekInRange, type RecordWeek } from './recordWeeks';
import type { WeightReading } from './weight';
import { kgToLbs, kgToLbsNum } from './weightUnits';

/** A record shorter than this still draws this many weeks, so a dot keeps its size (day five). */
export const MIN_WEEKS = 9;
/** The most words Noticed draws, beside the row of notes, and the most lines Medicine draws. */
export const MAX_ROWS = 4;

/** Room above the plot for a visit's cap. */
export const PLOT_TOP = 20;
/** Room under it for the chapter band and the months. */
export const PLOT_FOOT = 28;
const MIN_PLOT = 96;
const FOOD_H = 20;
/** One row of words or medicines. */
const ROW_PITCH = 20;
/** A lane with its label above it. */
const TALL_LANE = 22;
/** The marker's line, and the least a dot's radius may be: always wider than the line. */
export const MARKER_LINE = 1.5;
const MIN_DOT = 1.6;
/** The palest a week with a match may be: still 3:1 on the page's ground, so one match among many
 *  is seen (`constants/theme.contrast.test.ts`). */
export const MATCH_SHADE_FLOOR = 0.6;
/** What a build that does not know a stored kind says for it (§8 of the history spec). */
const UNKNOWN_KIND = 'something this version of the app can’t show yet';
const UNKNOWN_WORD = 'a word this version of the app can’t show yet';
/** Estimates of a character's width at textXS and at textSM semibold: they only decide which
 *  side a label takes. */
const XS_CHAR = 6;
const SM_CHAR = 7.5;

export interface RecordChartInput {
  /** The whole record's facts: `historyFactsFor(record, All time)` with its population. */
  facts: Pick<HistoryFacts, 'range' | 'days' | 'firsts'> & Pick<RecordFacts, 'population'>;
  weeks: readonly RecordWeek[];
  chapters: readonly RecordChapter[];
  views: readonly RecordView[];
  view: RecordView;
  /** Exam days (`examDaysOf`), in any order. */
  visitDays: readonly string[];
  /** Weigh-ins only. A weight typed at setup is not one and is never passed (§2.2). */
  weighIns: readonly WeightReading[];
  looks: readonly LookDayRow[];
  /** True only once the shared predicate answered that this pet is eating (`readLooksOpen`).
   *  Otherwise, absent included, no *Nothing unusual* and no activity word is drawn, named or
   *  spoken: a run of them is not a sign a pet that is not eating is well (floor item 12 of
   *  docs/nyx-daily-look-requirements.md). A worry word always is. */
  looksOpen?: boolean;
  /** The pet's species and sex, for a look word's own label. */
  lookPet: LookPetContext;
  /** A medicine's name by its `medicationItemId`, or by its regimen's id (`medicationId`) where
   *  the regimen names it in free text and no library item exists. */
  medicineNames: ReadonlyMap<string, string>;
  today: string;
  /** The Sundays of the weeks that hold a note written by AI. */
  pins?: readonly string[];
}

export interface Circle { x: number; y: number; r: number }
export interface Bar { x: number; y: number; w: number; h: number }

export interface ChapterLayer {
  /** Where the marker must be for this chapter to be lit. */
  from: number;
  to: number;
  band: Bar;
  symptom: Circle[];
  meals: Bar[];
  treats: Bar[];
  words: Circle[];
  /** Nothing unusual: hollow, so it is told from a word by shape. */
  wordsHollow: Circle[];
  notes: Bar[];
  doses: Bar[];
}

export interface ChartLabel {
  text: string;
  /** The edge the text is set against. */
  x: number;
  /** Its middle. */
  y: number;
  align: 'left' | 'right';
}

export interface WeightPoint extends Circle {
  /** '8.1 lb', beside the dot; null where it would cover another value or dot. */
  label: ChartLabel | null;
}

export interface RecordChartLayout {
  width: number;
  /** Plot height, the same in every view so a switch never moves the page. */
  plotH: number;
  weekW: number;
  /** The strip's full width, and how far it can slide. */
  contentW: number;
  maxPan: number;
  /** The strip's first Sunday. */
  firstDay: string;
  /** The days the marker can stand on, as offsets from `firstDay`. */
  minOffset: number;
  maxOffset: number;
  hatches: Bar[];
  /** Vet visits, by x. */
  visits: number[];
  months: { x: number; text: string }[];
  chapters: ChapterLayer[];
  /** Row and lane names that stay put while the strip slides. */
  pinnedLabels: ChartLabel[];
  /** Row names set beside their first mark. */
  labels: ChartLabel[];
  weight: { points: WeightPoint[]; ring: { x: number; y: number } | null } | null;
  /** A search's or a filter's weeks: a bar where one holds a match, the fullest darkest. */
  matches: (Bar & { shade: number })[];
  /** What this view logged and does not draw, or null. */
  also: string | null;
  /** The weeks that hold a note, by their middle. */
  pins: { week: string; x: number }[];
}

/** Where a note's mark sits above the plot, how big it is, and how far a tap may miss it: 44pt
 *  across, from the top of the chart down. */
export const PIN_Y = 10;
export const PIN_R = 5.2;
export const PIN_REACH = 22;

/** The noted week a tap up there means: the nearest within reach, or null. */
export function pinAt(layout: Pick<RecordChartLayout, 'pins'>, x: number, y: number): string | null {
  if (y > PIN_REACH * 2) return null;
  let best: { week: string; far: number } | null = null;
  for (const pin of layout.pins) {
    const far = Math.abs(pin.x - x);
    if (far <= PIN_REACH && (best === null || far < best.far)) best = { week: pin.week, far };
  }
  return best?.week ?? null;
}

// ── Days and x ───────────────────────────────────────────────────────────────────

export function offsetOf(layout: Pick<RecordChartLayout, 'firstDay'>, day: string): number {
  return (recordDayIndex(day) ?? 0) - (recordDayIndex(layout.firstDay) ?? 0);
}

/** A day's middle on the strip. */
export function xOfOffset(layout: Pick<RecordChartLayout, 'weekW'>, offset: number): number {
  return ((offset + 0.5) / 7) * layout.weekW;
}

/** The day under a point of the strip, held inside the record. */
export function offsetAtX(layout: RecordChartLayout, x: number): number {
  const raw = Math.round((x / layout.weekW) * 7 - 0.5);
  return Math.max(layout.minOffset, Math.min(layout.maxOffset, raw));
}

export function dayAtOffset(layout: Pick<RecordChartLayout, 'firstDay'>, offset: number): string {
  return shiftDay(layout.firstDay, offset);
}

/** The last day of the week `weeks` away from a day's: where a tap and a swipe land (§2.3). */
export function weekEndFrom(layout: RecordChartLayout, offset: number, weeks: number): number {
  const end = (Math.floor(offset / 7) + weeks) * 7 + 6;
  return Math.max(layout.minOffset, Math.min(layout.maxOffset, end));
}

/** How far the strip must slide for a marker at `x` to stand clear of the window's edges. */
export function panFor(layout: RecordChartLayout, x: number, pan: number): number {
  const edge = 3 * layout.weekW;
  const next = x - pan < edge ? x - edge : x - pan > layout.width - edge ? x - layout.width + edge : pan;
  return Math.max(0, Math.min(layout.maxPan, next));
}

// ── The rows of Noticed and Medicine ─────────────────────────────────────────────

interface Row {
  text: string;
  days: string[];
  shape: 'word' | 'hollow' | 'dose' | 'note';
}

interface Rows { rows: Row[]; also: string[] }

const addTo = (map: Map<string, string[]>, key: string, day: string): void => {
  const days = map.get(key);
  if (days) days.push(day);
  else map.set(key, [day]);
};

/** The word may be drawn, named or spoken now. One this build does not know is never held: it may
 *  be a worry, and what is said for it says nothing calm. */
const wordShown = (input: RecordChartInput, key: string): boolean => input.looksOpen === true || lookWordKind(key) !== 'positive';

/** Worries first, then nothing unusual, then things done, then the notes on entries (never a
 *  look's own note). A word is marked once a day. */
function noticedRows(input: RecordChartInput, inRecord: (day: string) => boolean): Rows {
  const marked = new Map<string, string[]>();
  const nothing = new Set<string>();
  let unnamed = false;
  for (const look of input.looks) {
    if (!inRecord(look.localDay)) continue;
    if (look.outcome === 'nothing_unusual') {
      if (input.looksOpen === true) nothing.add(look.localDay);
    } else if (look.words.length === 0) unnamed = true;
    for (const key of look.words) {
      if (!wordShown(input, key)) continue;
      if (resolveWord(key, input.lookPet) === null) unnamed = true;
      else if (!marked.get(key)?.includes(look.localDay)) addTo(marked, key, look.localDay);
    }
  }
  const words = [...marked].map(([key, days]) => ({
    rank: lookWordKind(key) === 'positive' ? 2 : 0,
    row: { text: resolveWord(key, input.lookPet)!.head, days, shape: 'word' } as Row,
  }));
  if (nothing.size > 0) words.push({ rank: 1, row: { text: 'Nothing unusual', days: [...nothing], shape: 'hollow' } });
  words.sort((a, b) => a.rank - b.rank || b.row.days.length - a.row.days.length);
  const rows = words.map((w) => w.row);
  const noted = [...input.facts.days.values()].filter((f) => f.noted > 0 && inRecord(f.day)).map((f) => f.day);
  const kept = rows.slice(0, MAX_ROWS);
  if (noted.length > 0) kept.push({ text: 'Your notes', days: noted, shape: 'note' });
  const also = rows.slice(MAX_ROWS).map((r) => r.text);
  if (unnamed) also.push(UNKNOWN_WORD);
  return { rows: kept, also };
}

/** Words marked on a day the chart has no place for. The record starts at its first entry and a
 *  look is not one, so a worry marked before it would otherwise be nowhere. */
function wordsOn(input: RecordChartInput, outside: (day: string) => boolean): string[] {
  const out = new Set<string>();
  for (const look of input.looks) {
    if (!outside(look.localDay)) continue;
    if (look.outcome === 'nothing_unusual') {
      if (input.looksOpen === true) out.add('Nothing unusual');
    } else if (look.words.length === 0) out.add(UNKNOWN_WORD);
    for (const key of look.words) if (wordShown(input, key)) out.add(resolveWord(key, input.lookPet)?.head ?? UNKNOWN_WORD);
  }
  return [...out];
}

/** Everything logged that All does not draw: a symptom too rare for an icon, doses and weigh-ins
 *  and looks (their own views draw them; no look is counted), a kind with no icon, a kind this build does not know. */
function kindsNotUnderAll(input: RecordChartInput, inRecord: (day: string) => boolean): string[] {
  const drawn = new Set<string>(input.views.filter((v) => v.kind === 'symptom' || v.kind === 'eating').flatMap((v) => v.types));
  const iconOf = (type: string) => input.views.find((v) => (v.types as readonly string[]).includes(type))?.label;
  const kinds = new Set<string>();
  let unknown = false;
  for (const f of input.facts.days.values()) {
    if (!inRecord(f.day)) continue;
    let known = 0;
    for (const [type, n] of Object.entries(f.byType)) {
      known += n;
      if (n > 0 && !drawn.has(type)) kinds.add(type);
    }
    if (f.total > known) unknown = true;
  }
  const names = (Object.keys(EVENT_TYPES) as EventTypeKey[])
    .filter((type) => kinds.has(type))
    .map((type) => iconOf(type) ?? (SYMPTOM_TYPES.has(type) ? symptomOccurrenceLabel(type) : EVENT_TYPES[type].label));
  if (input.looks.some((l) => inRecord(l.localDay)) || (!input.view.found && input.looks.length > 0)) names.push('Noticed');
  return unknown ? [...names, UNKNOWN_KIND] : names;
}

/** One row per medicine, oldest first. The four given last are drawn; when more than four share
 *  a last day, the ones started last are the ones named below instead. */
function medicineRows(input: RecordChartInput, inRecord: (day: string) => boolean): Rows {
  const { medicineNames: names } = input;
  const byMedicine = new Map<string, { text: string; days: string[] }>();
  for (const p of input.facts.population) {
    const day = p.eventType === 'medication' ? dayOfInstant(p.occurredAt) : null;
    if (day === null || !inRecord(day)) continue;
    const name = (p.medicationItemId && names.get(p.medicationItemId)) || (p.medicationId && names.get(p.medicationId)) || null;
    // One name is one line; two medicines nobody named stay two.
    const key = name ?? `id:${p.medicationItemId ?? p.medicationId ?? ''}`;
    const row = byMedicine.get(key);
    if (row) row.days.push(day);
    else byMedicine.set(key, { text: name ?? 'Medicine', days: [day] });
  }
  const rows = [...byMedicine.values()].map(({ text, days }): Row => ({ text, days: days.sort(), shape: 'dose' }));
  const last = (r: Row) => r.days[r.days.length - 1];
  const byFirst = (a: Row, b: Row) => (a.days[0] < b.days[0] ? -1 : a.days[0] > b.days[0] ? 1 : 0);
  rows.sort(byFirst);
  const recent = [...rows].sort((a, b) => (last(a) < last(b) ? 1 : last(a) > last(b) ? -1 : 0)).slice(0, MAX_ROWS);
  return { rows: rows.filter((r) => recent.includes(r)), also: rows.filter((r) => !recent.includes(r)).map((r) => r.text) };
}

// ── The layout ───────────────────────────────────────────────────────────────────

/** The chart at a width, or null for a pet with nothing logged. */
export function recordChartLayoutOf(input: RecordChartInput, width: number): RecordChartLayout | null {
  const { facts, weeks, view, views, today } = input;
  if (weeks.length === 0 || width <= 0) return null;
  const total = Math.max(MIN_WEEKS, weeks.length);
  const firstDay = shiftDay(weeks[weeks.length - 1].startDay, -(total - 1) * 7);
  const weekW = width / Math.min(CHART_WEEKS, total);
  const contentW = total * weekW;
  const base = { firstDay, weekW };
  const at = (day: string) => offsetOf(base, day);
  const X = (day: string) => xOfOffset(base, at(day));
  const edge = (offset: number) => (offset / 7) * weekW;
  const recordStart = weeks[0].range.fromDay;
  // A date range alone is All's own drawing, over its days only.
  const [oldest, latest] = view.found ? [view.found.range.fromDay, view.found.range.toDay] : [recordStart, today];
  const inRecord = (day: string) => day >= oldest && day <= latest;
  const anyDay = (day: string) => day >= recordStart && day <= today;
  const weekX = (w: RecordWeek) => edge(at(w.startDay));
  const mid = (w: RecordWeek) => weekX(w) + weekW / 2;

  // A search, a filter or a date range has one stretch, its own days: the band says which.
  const spans = view.found ? [{ range: view.found.range }] : input.chapters;
  const chapters = spans.map((c, i): ChapterLayer => {
    const from = edge(at(c.range.fromDay));
    const to = edge(at(c.range.toDay) + 1);
    const x = from + (i > 0 ? 1 : 0);
    return {
      from, to,
      band: { x, y: 0, w: Math.max(3, to - 1 - x), h: 4 },
      symptom: [], meals: [], treats: [], words: [], wordsHollow: [], notes: [], doses: [],
    };
  });
  const layerOn = (day: string): ChapterLayer => {
    const i = spans.findIndex((c) => day <= c.range.toDay);
    return chapters[i === -1 ? chapters.length - 1 : i];
  };
  const countOn = (v: RecordView, day: string): number =>
    viewFiltersOf(v).reduce((n, filter) => n + (dayCountFor(dayFactsOn(facts.days, day), filter) ?? 0), 0);
  const eachDay = (w: RecordWeek, fn: (day: string) => void, within = inRecord): void => {
    for (let day = w.range.fromDay; day <= w.range.toDay; day = shiftDay(day, 1)) if (within(day)) fn(day);
  };
  /** A view's entries by week, one day per entry. */
  const entriesOf = (v: RecordView, within = inRecord): string[][] =>
    weeks.map((w) => {
      const out: string[] = [];
      eachDay(w, (day) => {
        for (let n = countOn(v, day); n > 0; n--) out.push(day);
      }, within);
      return out;
    });

  // ── Heights: from the record, never from the view on screen ──
  const symptoms = views.filter((v) => v.kind === 'symptom');
  const lanes = symptoms.slice(1).map((v) => ({ v, entries: entriesOf(v) }));
  // A name over its own dots would hide them; on a strip that slides, any name could be.
  const covers = ({ v }: (typeof lanes)[number]) =>
    entriesOf(v, anyDay).some((e, i) => e.length > 0 && mid(weeks[i]) - weekW / 2 < v.label.length * XS_CHAR);
  const tall = contentW > width + 0.5 || lanes.some(covers);
  const laneH = tall ? TALL_LANE : lanes.length > 2 ? 11 : 12;
  const noticed = noticedRows(input, anyDay);
  const medicine = medicineRows(input, anyDay);
  const plotH = Math.max(
    MIN_PLOT,
    68 + lanes.length * (tall ? TALL_LANE : 11),
    Math.max(noticed.rows.length, medicine.rows.length) * ROW_PITCH,
  );

  const pinnedLabels: ChartLabel[] = [];
  const labels: ChartLabel[] = [];
  let weight: RecordChartLayout['weight'] = null;
  let matches: RecordChartLayout['matches'] = [];
  const also: string[] = [];

  /** One dot per entry, stacked up from `floor`. */
  const stack = (v: RecordView, floor: number): void => {
    const entries = entriesOf(v);
    const most = Math.max(6, ...entries.map((e) => e.length));
    const even = Math.min(weekW, 11, floor / most);
    const radius = Math.max(MIN_DOT, even * 0.41);
    // In a very full week dots at their least size overlap, and still all stand inside the plot.
    const step = radius * 2 > even ? (floor - radius * 2) / (most - 1) : even;
    const foot = floor - Math.max(radius, step / 2);
    entries.forEach((days, i) => days.forEach((day, j) => layerOn(day).symptom.push({ x: mid(weeks[i]), y: foot - j * step, r: radius })));
  };
  /** Meals then treats by week, up from `y` or down from it. */
  const bars = (y: number, height: number, up: boolean): void => {
    const counts = weeks.map((w) => {
      const n = { all: 0, treats: 0 };
      eachDay(w, (day) => {
        const f = dayFactsOn(facts.days, day);
        n.all += dayCountFor(f, { kind: 'type', type: 'meal' }) ?? 0;
        n.treats += f.treats;
      });
      return n;
    });
    const unit = height / Math.max(1, ...counts.map((c) => c.all));
    counts.forEach(({ all, treats }, i) => {
      if (all === 0) return;
      const x = weekX(weeks[i]) + 1.4;
      const w = weekW - 2.8;
      // A thin week still shows: a bar is never thinner than the marker's line.
      const tallOf = (n: number) => (n === 0 ? 0 : Math.max(MARKER_LINE, n * unit));
      const treatH = tallOf(treats);
      const mealH = Math.min(tallOf(all - treats), height - treatH);
      const middle = shiftDay(weeks[i].startDay, 3);
      const layer = layerOn(middle < recordStart ? recordStart : middle);
      if (mealH > 0) layer.meals.push({ x, y: up ? y - mealH : y, w, h: mealH });
      if (treatH > 0) layer.treats.push({ x, y: up ? y - mealH - treatH : y + mealH, w, h: treatH });
    });
  };
  const rowsAt = ({ rows, also: left }: Rows, verb: 'marked' | 'logged'): void => {
    const pitch = plotH / Math.max(3, rows.length);
    rows.forEach((row, i) => {
      const y = (i + 0.5) * pitch + 2;
      row.days.forEach((day) => {
        const layer = layerOn(day);
        const x = X(day);
        if (row.shape === 'word') layer.words.push({ x, y, r: 3.4 });
        else if (row.shape === 'hollow') layer.wordsHollow.push({ x, y, r: 3.4 });
        else if (row.shape === 'note') layer.notes.push({ x: x - 1, y: y - 4, w: 2, h: 8 });
        else layer.doses.push({ x: x - 1, y: y - 4, w: 2, h: 8 });
      });
      // Beside its first mark while that fits; above the row at the edge when it does not, or
      // when the strip slides and the first mark can leave the window.
      const beside = Math.min(...row.days.map(X)) - 8;
      const fits = contentW <= width + 0.5 && row.shape !== 'note' && beside >= row.text.length * XS_CHAR;
      if (fits) labels.push({ text: row.text, x: beside, y, align: 'right' });
      else pinnedLabels.push({ text: row.text, x: 0, y: y - 11, align: 'left' });
    });
    if (left.length > 0) also.push(`Also ${verb}: ${left.join(', ')}`);
  };

  switch (view.found && actsAs(view) === 'all' ? 'all' : view.kind) {
    case 'all': {
      const foodTop = plotH - FOOD_H;
      const lanesTop = foodTop - lanes.length * laneH - 9;
      if (symptoms.length > 0) stack(symptoms[0], lanesTop);
      lanes.forEach(({ v, entries }, i) => {
        const top = lanesTop + 4 + i * laneH;
        const y = top + (tall ? 16 : laneH / 2);
        const dotH = tall ? 11 : laneH;
        const most = Math.max(3, ...entries.map((e) => e.length));
        entries.forEach((days, w) => {
          if (days.length === 0) return;
          layerOn(days[0]).symptom.push({ x: mid(weeks[w]), y, r: dotH * (0.2 + 0.27 * Math.sqrt(days.length / most)) });
        });
        pinnedLabels.push({ text: v.label, x: 0, y: tall ? top + 4 : y, align: 'left' });
      });
      bars(foodTop, FOOD_H, false);
      const rest = kindsNotUnderAll(input, inRecord);
      if (rest.length > 0) also.push(`Also logged: ${rest.join(', ')}`);
      break;
    }
    case 'symptom':
      stack(view, plotH);
      break;
    case 'eating':
      bars(plotH, plotH - 8, true);
      break;
    case 'noticed': {
      rowsAt(noticed, 'marked');
      const before = wordsOn(input, (day) => day < recordStart);
      const after = wordsOn(input, (day) => day > today);
      if (before.length > 0) also.push(`Marked before the first entry: ${before.join(', ')}`);
      if (after.length > 0) also.push(`Marked after today: ${after.join(', ')}`);
      break;
    }
    case 'medicine':
      rowsAt(medicine, 'logged');
      break;
    case 'found':
      if (view.found) matches = matchesOf(view.found, weeks, { weekX, weekW, plotH });
      break;
    case 'weight':
      weight = weightOf(input, { X, inRecord, plotH });
      break;
  }

  const months: { x: number; text: string }[] = [];
  const lastX = edge(at(today) - 6);
  for (let first = `${firstDay.slice(0, 7)}-01`; first <= today; first = nextMonth(first)) {
    const x = edge(at(first));
    // Not one that would run off the end, or a month that has only just begun.
    if (x < 0 || x >= lastX || x > contentW - 2 * weekW) continue;
    months.push({ x, text: first.slice(5, 7) === '01' ? first.slice(0, 4) : (recordDay(first, today) ?? '').split(' ')[0] });
  }

  return {
    width, plotH, weekW, contentW, firstDay, chapters, pinnedLabels, labels, weight, matches, months,
    also: also.length > 0 ? also.join('. ') : null,
    pins: weeks.filter((w) => input.pins?.includes(w.startDay)).map((w) => ({ week: w.startDay, x: mid(w) })),
    maxPan: Math.max(0, contentW - width),
    minOffset: at(view.found ? view.found.range.fromDay : recordStart),
    maxOffset: at(view.found ? view.found.range.toDay : today),
    hatches: weeks.filter((w) => w.hatched).map((w) => ({ x: weekX(w), y: 0, w: weekW, h: plotH })),
    visits: [...new Set(input.visitDays)].filter((day) => day >= firstDay && day <= today).sort().map(X),
  };
}

/** One bar per week that holds a match. Under *Noticed* every bar is one shade: how many looks
 *  were answered is never drawn as a number (H-9). */
function matchesOf(
  found: FoundEntries,
  weeks: readonly RecordWeek[],
  g: { weekX: (w: RecordWeek) => number; weekW: number; plotH: number },
): RecordChartLayout['matches'] {
  const counts = weeks.map((w) => {
    const range = weekInRange(w, found.range);
    return range === null ? 0 : foundIn(found, range);
  });
  const most = Math.max(1, ...counts);
  return counts.flatMap((n, i) => {
    if (n === 0) return [];
    const shade = found.filter.kind === 'noticed' ? 1 : MATCH_SHADE_FLOOR + (1 - MATCH_SHADE_FLOOR) * (n / most);
    return [{ x: g.weekX(weeks[i]) + 1.4, y: g.plotH * 0.25, w: g.weekW - 2.8, h: g.plotH * 0.75, shade }];
  });
}

const nextMonth = (first: string): string => `${shiftDay(first, 31).slice(0, 7)}-01`;

/** Weigh-ins by date, oldest first, inside the record. */
function weighInsOf(input: RecordChartInput, inRecord: (day: string) => boolean): { day: string; lbs: number; text: string }[] {
  return [...input.weighIns]
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))
    .flatMap((w) => {
      const day = dayOfInstant(w.occurredAt);
      return day !== null && inRecord(day) ? [{ day, lbs: kgToLbsNum(w.weightKg), text: `${kgToLbs(w.weightKg)} lb` }] : [];
    });
}

/**
 * Each weigh-in at its date, its value beside the dot and never across it: the marker stands on
 * a dot, so a centred value would be cut in half. Values are placed newest first, then the
 * rest, and one that would cover another value or a dot is left to the list, which prints
 * every weigh-in.
 */
function weightOf(
  input: RecordChartInput,
  g: { X: (day: string) => number; inRecord: (day: string) => boolean; plotH: number },
): NonNullable<RecordChartLayout['weight']> {
  const read = weighInsOf(input, g.inRecord);
  if (read.length === 0) return { points: [], ring: { x: g.X(input.today), y: g.plotH / 2 } };
  const values = read.map((r) => r.lbs);
  const low = Math.min(...values);
  const spread = Math.max(...values) - low;
  const pad = Math.max(0.4, spread * 0.45);
  const dots = read.map((r): Circle => ({ x: g.X(r.day), y: g.plotH - ((r.lbs - low + pad) / (spread + 2 * pad)) * g.plotH, r: 4.5 }));

  type Box = { l: number; r: number; t: number; b: number };
  const hit = (a: Box, b: Box) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  const taken: Box[] = [];
  const points: WeightPoint[] = dots.map((d) => ({ ...d, label: null }));
  for (let i = read.length - 1; i >= 0; i--) {
    const { x, y } = dots[i];
    const w = read[i].text.length * SM_CHAR;
    const left = x > w + 10;
    // Off the line it joins: on the far side from the dot before or, set to the right, the dot
    // after. Level with the dot only where no line leaves on that side.
    const near = left ? dots[i - 1] : dots[i + 1];
    const labelY = near === undefined ? y : y > near.y ? y + 12 : y - 13;
    const box: Box = { l: left ? x - 10 - w : x + 10, r: left ? x - 10 : x + 10 + w, t: labelY - 8, b: labelY + 8 };
    const onDot = dots.some((d, k) => k !== i && hit(box, { l: d.x - d.r, r: d.x + d.r, t: d.y - d.r, b: d.y + d.r }));
    if (onDot || taken.some((t) => hit(box, t))) continue;
    taken.push(box);
    points[i].label = { text: read[i].text, x: left ? x - 10 : x + 10, y: labelY, align: left ? 'right' : 'left' };
  }
  return { points, ring: null };
}

// ── What the chart says aloud ────────────────────────────────────────────────────

/** The week under a day, spoken: the caption's own words, then what this view draws in that
 *  week and does not count, then a visit. */
export function chartSpokenOf(input: RecordChartInput, day: string): string {
  const { facts, weeks, chapters, view, views, today } = input;
  const week = weeks.find((w) => day >= w.range.fromDay && day <= w.range.toDay);
  const caption = captionOf({ facts, weeks, chapters, view, views, day, today });
  if (!week || !caption) return '';
  const within = view.found ? (weekInRange(week, view.found.range) ?? week.range) : week.range;
  const inWeek = (d: string) => d >= within.fromDay && d <= within.toDay;
  const drawn: string[] = [];
  // Under a search the caption says whether it was found; what else the week holds is not it.
  const spoken = view.found && view.found.search !== null ? 'found' : actsAs(view);
  const one = view.found?.filter.kind === 'course';
  if (spoken === 'noticed' || (spoken === 'medicine' && !one)) {
    const words = spoken === 'noticed' ? noticedRows(input, inWeek) : medicineRows(input, inWeek);
    drawn.push(...words.rows.map((r) => r.text), ...words.also);
    // The caption prints nothing under Noticed, and the hatch is only ever seen.
    // An answered look whose words are held is still not "nothing" (CUL-1244).
    const looked = drawn.length > 0 || input.looks.some((l) => inWeek(l.localDay));
    if (spoken === 'noticed' && week.hatched) drawn.push(hereWords(view, looked ? 'nothing else logged' : 'nothing logged'));
  }
  if (spoken === 'weight') {
    drawn.push(...weighInsOf(input, inWeek).map((w) => `${w.text} on ${recordDay(w.day, today)}`));
  }
  for (const visit of [...new Set(input.visitDays)].filter((d) => inWeek(d) && d <= today).sort()) {
    drawn.push(`vet visit ${recordDay(visit, today)}`);
  }
  if (input.pins?.includes(week.startDay)) drawn.push('has a note written by AI');
  return [caption.count, caption.dates, caption.title, caption.aside, ...drawn].filter(Boolean).join(', ');
}
