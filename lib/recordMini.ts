// The small drawings on Record's view icons (CUL-3327; docs/nyx-record-requirements.md §2.1,
// the drawing is docs/culprit-record-mockups.html round 3). Pure: the view's last 40 weeks as
// bars and dots in a 46 by 24 box.
//
// THE SAME COUNTS AS THE CHART (`viewTallyOf`), a week to a column. An icon is a picture of the
// view, not a reading of it, so it prints nothing and says nothing: the label is the word.

import { symptomViewsIn, type RecordView } from './recordViews';
import { viewTallyOf, type RecordCountFacts } from './recordCounts';
import { MIN_WEEKS } from './recordChart';
import { CHART_WEEKS, type RecordWeek } from './recordWeeks';

export const MINI_W = 46;
export const MINI_H = 24;

export type MiniInk = 'symptom' | 'meal' | 'treat' | 'look' | 'dose' | 'weight';
export interface MiniMark {
  ink: MiniInk;
  /** One SVG path. */
  d: string;
}
export interface MiniDrawing {
  marks: MiniMark[];
  /** Weight before the first weigh-in (R-8). */
  ring: boolean;
}

const n = (v: number): string => String(Math.round(v * 100) / 100);
const bar = (x: number, y: number, w: number, h: number): string => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`;
const dot = (x: number, y: number, r: number): string => `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0z`;

export function miniDrawingOf(input: {
  facts: RecordCountFacts;
  weeks: readonly RecordWeek[];
  view: RecordView;
  views: readonly RecordView[];
  /** Each weigh-in by its week's place in `weeks`, oldest first; only Weight reads it. */
  weights: readonly { week: number; value: number }[];
}): MiniDrawing {
  const { facts, view, views } = input;
  if (view.kind === 'weight' && !view.hasEntry) return { marks: [], ring: true };
  const weeks = input.weeks.slice(-CHART_WEEKS);
  const skipped = input.weeks.length - weeks.length;
  // The chart's own width of a week: a short record fills the box as it fills the chart.
  const colW = MINI_W / Math.max(MIN_WEEKS, weeks.length);
  const x = (i: number): number => MINI_W - (weeks.length - i) * colW;
  /** Columns of a count by week, standing on `base` or hanging from it. */
  const columns = (counts: readonly number[], base: number, height: number, up: boolean): string => {
    const most = Math.max(4, ...counts);
    return counts
      .map((count, i) => {
        if (count === 0) return '';
        const h = Math.max(1.2, (count / most) * height);
        return bar(x(i), up ? base - h : base, colW * 0.8, h);
      })
      .join('');
  };
  const marks: MiniMark[] = [];
  const add = (ink: MiniInk, d: string): void => {
    if (d !== '') marks.push({ ink, d });
  };
  const count = (v: RecordView): number[] => weeks.map((w) => viewTallyOf(facts.days, w.range, v).count ?? 0);

  if (view.kind === 'all') {
    const symptoms = symptomViewsIn(views).map(count);
    const eating = views.find((v) => v.kind === 'eating');
    add('symptom', columns(weeks.map((_, i) => symptoms.reduce((sum, c) => sum + c[i], 0)), 12, 10, true));
    if (eating) add('meal', columns(count(eating), 13.5, 9, false));
  } else if (view.kind === 'symptom') add('symptom', columns(count(view), 22, 18, true));
  else if (view.kind === 'eating') {
    const tallies = weeks.map((w) => viewTallyOf(facts.days, w.range, view));
    const most = Math.max(4, ...tallies.map((t) => t.count ?? 0));
    const unit = 18 / most;
    add('meal', tallies.map((t, i) => ((t.count ?? 0) > t.treats ? bar(x(i), 22 - ((t.count ?? 0) - t.treats) * unit, colW * 0.8, ((t.count ?? 0) - t.treats) * unit) : '')).join(''));
    add('treat', tallies.map((t, i) => (t.treats > 0 ? bar(x(i), 22 - (t.count ?? 0) * unit, colW * 0.8, t.treats * unit) : '')).join(''));
  } else if (view.kind === 'medicine') add('dose', count(view).map((c, i) => (c > 0 ? bar(x(i), 9, colW * 0.8, 6) : '')).join(''));
  else if (view.kind === 'noticed') {
    add('look', weeks.map((w, i) => (viewTallyOf(facts.days, w.range, view).looked ? dot(x(i) + colW / 2, 12, 1.3) : '')).join(''));
  } else {
    const inView = input.weights.filter((w) => w.week >= skipped);
    const low = Math.min(...inView.map((w) => w.value));
    const span = Math.max(...inView.map((w) => w.value)) - low;
    add('weight', inView.map((w) => dot(Math.min(MINI_W - 2.2, Math.max(2.2, x(w.week - skipped) + colW / 2)), span === 0 ? 12 : 20 - ((w.value - low) / span) * 16, 2.2)).join(''));
  }
  return { marks, ring: false };
}

// ── The row the icons sit in ─────────────────────────────────────────────────────

export const SHELF_MIN = 68;
/** An estimate of a label's width at textXS medium: it only decides how wide an icon is. */
const LABEL_CHAR = 6.2;
const LABEL_PAD = 16;
/** How much of the icon at the screen's edge must show, and how much must not, for it to read
 *  as cut. */
const CUT = 16;
/** Wider in steps until one is; a row this much wider still reads as the same row. */
const STEP = 0.02;
const WIDEST = 1.5;

/**
 * Each icon's width. When the row runs past the screen its last visible icon is cut part way,
 * so it is plain there is more (§2.1): an icon ending at the edge would hide the rest.
 */
export function shelfWidthsOf(labels: readonly string[], width: number, scale: number): number[] {
  const natural = labels.map((label) => Math.max(SHELF_MIN, Math.ceil(label.length * LABEL_CHAR * scale + LABEL_PAD)));
  if (natural.reduce((a, b) => a + b, 0) <= width) return natural;
  for (let by = 1; by <= WIDEST; by += STEP) {
    const widths = natural.map((w) => w * by);
    let left = 0;
    for (const w of widths) {
      if (left + w > width) {
        if (width - left >= CUT && left + w - width >= CUT) return widths;
        break;
      }
      left += w;
    }
  }
  return natural;
}
