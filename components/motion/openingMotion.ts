// The opening, "The night folds away" (CUL-3345). Design authority:
// `docs/culprit-opening-mockups.html`, the block above `Opening.foldFilm`. The numbers and
// curves are that block's; the names are too, where they help a side by side read.
//
// WHAT IT IS. A film is a pure function: milliseconds in, the pose of every layer out.
// `openingTables` samples it and reduces each curve to an interpolation table, so ONE
// linear native driver clock plays everything and no curve needs the JavaScript thread.
// Only transforms and opacity are in a pose, because only they can ride that driver.
//
// THE SEATS ARE THE CALLER'S. Where the + and the Home dot sit is the app's to say
// (`openingSeatsFor`), never this file's: the film lands on whatever it is handed.
//
// WHAT WAS TRIED AND REVERSED (the issue's list; do not improve these back in): no closed
// ring round the night, no bands, no dot centred in the shrinking night (each read as an
// eyeball), no ears or paws, no name, no whorl, no loop. The trailing edge is one open
// crescent, and the night heads for the + from its first frame.
//
// WHERE IT DIFFERS FROM THE MOCK, on purpose:
//   · `hand`, when the film's button gives way to the real +, waits until the swell and
//     the +'s opening are both over. The mock swapped mid swell by swelling the real one
//     too; at rest the two are the same picture, so the real + never has to move.
//   · The real + and the real dot are up a few frames before the film's own copies leave,
//     underneath them, so two animations a frame apart can never show neither.
//   · The dot's fall has a floor on its time. On the Duo's rail Home sits about 20pt under
//     the logo, and gravity alone would cross 190pt sideways in under a tenth of a second.

import { Easing } from 'react-native';
import { MARK_GEOMETRY } from '../brand/CulpritMark';
import { TAB_GESTURE } from './tabMotion';

export interface Point {
  x: number;
  y: number;
}

/** What the film must land on, in window points. */
export interface OpeningSeats {
  width: number;
  height: number;
  /** The + button's centre. */
  plus: Point;
  /** The active dot's centre, under Home. */
  dot: Point;
  /** Where the clock and the battery stand: the night's edge passing the last of them
   *  turns the status bar dark. */
  clock: readonly Point[];
}

export type OpeningKind = 'long' | 'short' | 'reduced';

/** The welcome screen's own mark as it was laid out: its box, a square, in window points. */
export interface MarkBox {
  x: number;
  y: number;
  size: number;
}

/**
 * Where a film ends (CUL-3360). All three are one film up to `hold`, the finished logo, so
 * a launch that learns late where it is going joins there and nothing jumps.
 *   · home: the night folds into the + and the dot falls into its place.
 *   · welcome: the logo glides up to where the welcome screen draws it. `late` when the
 *     film already stands on the finished logo; otherwise it leaves on the mock's beat.
 *   · fade: a screen with no + to fold into. The night closes over the logo, then lifts.
 */
export type OpeningEnd = { to: 'home' } | { to: 'fade' } | { to: 'welcome'; mark: MarkBox; late: boolean };

/** Icon units to points: the icon's moon is 330 units, drawn at 57pt. */
export const MOON_R = 57;
const U = MOON_R / 330;
const ICON = { biteR: 270, biteAt: 189, dotR: 70, dotAt: 140 } as const;
export const BITE_R = ICON.biteR * U;
export const DOT_R = ICON.dotR * U;
/** Where the bite starts (a thin moon), and the tip line the moon's two points sit on. */
const YOUNG = 50;
const TIP = 189.7;
/** The moon and its dot are centred as one mark, so the moon stands left of its dot. */
const MARK_SHIFT = 60 * U;

export const PLUS_R = 28;
export const TAB_DOT_R = 2;
/** The dot lands a little fat, then takes the tab dot's size. */
const LANDED_DOT_R = 3.4;
/** The real + is two bars, 20 by 2.5 (`FAB.test.tsx` holds the two
 *  together); the film's copy is the same drawing. */
export const PLUS_LENGTH = 20;
export const PLUS_WEIGHT = 2.5;
/** The trailing moon's opening, the icon's own proportion: (330 - 270) / 189. */
const OPEN = 0.4;
const NIGHT_R_MIN = 520;
// Milliseconds, as every time in this file is.
const MIN_FALL = 420;
const SAMPLE = 4;
/** Overlap at a swap between two copies of one picture, so no frame shows neither. */
const OVERLAP = 24;

type Curve = (x: number) => number;

interface Timing {
  dur: number;
  /** The breath in (draws back), then the fill. */
  wax: number;
  back: number;
  thin: number;
  waxFor: number;
  fill: Curve;
  swell: number;
  nudge: number;
  /** The sky, or null for none. */
  lit: number | null;
  fold: number;
  breath: number;
  span: number;
  ease: Curve;
  bow: number;
  thick: number;
  close: number;
  tone: number;
  pull: readonly [number, number];
  float: number;
  /** Gravity, points per second squared. */
  g: number;
  drop: number;
  rest: number;
  /** The Home icon's answer to the landing, or null for none. */
  house: number | null;
  plus: number;
  shut: number;
  open: number;
  dusk: readonly [opacity: number, from: number, to: number];
  /** Where a slow phone waits: the finished logo, standing still. */
  hold: number;
}

const LONG: Timing = {
  dur: 3300, wax: 240, back: 130, thin: 12, waxFor: 540, fill: Easing.bezier(0.5, 0, 0.2, 1),
  swell: 0.045, nudge: 5, lit: 910, fold: 1760, breath: 220, span: 900, ease: Easing.bezier(0.35, 0, 0.3, 1),
  bow: -40, thick: 0.3, close: 0.34, tone: 0.28, pull: [110, 170], float: 7, g: 2200, drop: 2190,
  rest: 180, house: TAB_GESTURE.houseMs, plus: 2530, shut: 130, open: 220, dusk: [0.55, 300, 1050], hold: 1500,
};

const SHORT: Timing = {
  dur: 1300, wax: 0, back: 0, thin: 0, waxFor: 240, fill: Easing.bezier(0.4, 0, 0.2, 1),
  swell: 0, nudge: 0, lit: null, fold: 330, breath: 60, span: 620, ease: Easing.bezier(0.25, 0.1, 0.33, 1),
  bow: -40, thick: 0.3, close: 0.34, tone: 0.2, pull: [60, 120], float: 4, g: 2800, drop: 530,
  rest: 150, house: null, plus: 810, shut: 90, open: 150, dusk: [0.55, 140, 660], hold: 240,
};

/** Reduce Motion: the first picture goes into the night, the night goes off Home. */
const REDUCED = { dur: 1150, veilIn: 280, veilUp: 520, swap: 540, veilOut: 1080, hold: 270 } as const;

/** Signed out (the mock's `foldIn`, 2300ms from the first picture): when the logo leaves,
 *  then every other beat counted from that moment. */
const WELCOME = {
  rise: 980, up: 720, ease: Easing.bezier(0.4, 0, 0.12, 1), ground: 420, word: [420, 720], way: [720, 1070], dur: 1320,
} as const;

export interface Pose {
  x: number;
  y: number;
  sx: number;
  sy: number;
  o: number;
}

/** Every layer the film draws, back to front. */
export const LAYERS = [
  'light', 'crescent', 'night', 'sky', 'stars', 'tone', 'full', 'bite', 'moon', 'plusUp', 'plusAcross', 'teal', 'indigo', 'veil',
] as const;
export type LayerName = (typeof LAYERS)[number];

/** How far the app's own pieces have come, 0 hidden to 1 as the app draws them, null where
 *  this film does not play that piece. `house` is the squash's progress. The last three are
 *  the welcome screen's: its mark, its name, and its words and buttons. */
export interface Handover {
  plus: number | null;
  dot: number | null;
  tabInk: number | null;
  house: number | null;
  mark: number | null;
  word: number | null;
  way: number | null;
}
const NO_WELCOME = { mark: null, word: null, way: null } as const;

export interface OpeningFilm {
  kind: OpeningKind;
  dur: number;
  hold: number;
  /** The night disc's drawn radius: past the farthest corner of this window. */
  nightR: number;
  /** When the status bar turns dark. */
  clockAt: number;
  /** When the dot touches down. */
  downAt: number;
  pose: (t: number) => Record<LayerName, Pose>;
  handover: (t: number) => Handover;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const line: Curve = (x) => x;
const sine: Curve = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(x));
const settle = Easing.bezier(0.2, 0.8, 0.2, 1);
const suckIn = Easing.bezier(0.55, 0, 0.75, 0.35);
const seg = (t: number, a: number, b: number, f: Curve = line) => f(clamp01((t - a) / (b - a)));
/** The house spring as a curve in time: `ms` is when it is within 2%. */
const spring = (t: number, t0: number, ms: number, zeta: number) => {
  const s = (t - t0) / 1000;
  if (s <= 0) return 0;
  const w = 4 / ((zeta * ms) / 1000);
  const wd = w * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * w * s) * (Math.cos(wd * s) + ((zeta * w) / wd) * Math.sin(wd * s));
};
const at = (x: number, y: number, o: number, sx = 1, sy = sx): Pose => ({ x, y, sx, sy, o });

export function nightRadiusFor(width: number, height: number): number {
  return Math.max(NIGHT_R_MIN, Math.ceil(Math.hypot(width / 2, height / 2)) + 24);
}

function foldFilm(kind: OpeningKind, T: Timing, seats: OpeningSeats): OpeningFilm {
  const O = { x: seats.width / 2, y: seats.height / 2 };
  const { plus: P, dot: D } = seats;
  const R0 = nightRadiusFor(seats.width, seats.height);
  const moonAt = { x: O.x + MARK_SHIFT, y: O.y };
  const slot = { x: moonAt.x + ICON.dotAt * U, y: moonAt.y };
  const away = { x: O.x - P.x, y: O.y - P.y };
  const dist = Math.hypot(away.x, away.y) || 1;

  const go = T.wax + T.back;
  const whole = go + T.waxFor;
  const land = T.fold + T.span;
  const gulpAt = land - T.span * 0.12;
  const hand = Math.max(T.plus + T.shut + T.open, gulpAt + 200);

  const top = slot.y - T.float;
  const tail = Math.max(T.rest, T.house ?? 0);
  const free = Math.sqrt((2 * Math.max(0, D.y - top)) / T.g) * 1000;
  const fallFor = Math.min(Math.max(free, MIN_FALL), T.dur - tail - T.drop);
  const downAt = T.drop + fallFor;

  // The night's size and place are one number, k: 1 fills the phone, 0 is the button.
  const night = (t: number) => {
    const k = 1 - T.ease(clamp01((t - T.fold) / T.span));
    const w = 4 * T.bow * k * (1 - k);
    return {
      k,
      x: mix(P.x, O.x, k) + (away.y / dist) * w,
      y: mix(P.y, O.y, k) - (away.x / dist) * w,
      r: mix(PLUS_R, R0, k),
    };
  };

  const pose = (t: number): Record<LayerName, Pose> => {
    // 1. One breath. The night draws back and the moon fills and swells; then it settles to
    // the exact icon and the sky comes up behind it.
    const draws = T.back ? seg(t, T.wax, go, sine) * (1 - seg(t, go, go + T.waxFor * 0.45, sine)) : 0;
    const biteAt = mix(YOUNG, ICON.biteAt, seg(t, go, whole, T.fill)) - T.thin * draws;
    // The bite's radius follows its place, so the moon's two tips never move.
    const biteR = Math.sqrt((TIP - biteAt) ** 2 + ICON.biteR ** 2) * U;
    const swell =
      1 + T.swell * seg(t, go, whole - T.waxFor * 0.2, sine) * (1 - spring(t, whole - T.waxFor * 0.2, 520, 0.72));
    const nudge =
      T.nudge * seg(t, go + T.waxFor * 0.18, go + T.waxFor * 0.48, sine) * (1 - spring(t, go + T.waxFor * 0.48, 440, 0.5));
    const lit = T.lit === null ? 0 : seg(t, T.lit, T.lit + 560, sine);
    const rise = T.lit === null ? 0 : 1 - seg(t, T.lit, T.lit + 900, settle);

    // 2. The night draws a breath, then goes.
    const breath = seg(t, T.fold - T.breath, T.fold + 40, sine) * (1 - seg(t, T.fold + 40, T.fold + 260, sine));
    const n = night(t);
    const gulp = 1 + 0.06 * Math.sin(Math.PI * clamp01((t - gulpAt) / 200));
    const nx = n.x - 5 * breath;
    const ny = n.y - 9 * breath;
    const ns = (1 + 0.035 * breath) * gulp;
    const nightOn = t < hand ? 1 : 0;

    // The trailing crescent hangs on the side the dot was left.
    const off = T.thick * (1 - seg(t, land - T.span * T.close, land + 20, sine));
    const ax = slot.x - n.x;
    const ay = slot.y - n.y;
    const al = Math.hypot(ax, ay) || 1;
    const crescent = at(
      n.x + (ax / al) * n.r * off,
      n.y + (ay / al) * n.r * off,
      t > T.fold && t < land + 20 ? 1 : 0,
      ((n.r - 1) * (1 + OPEN * off)) / R0,
    );

    // 3. The dot. It rides the moon, floats up as the night leaves it, then falls.
    const f = clamp01((t - T.drop) / fallFor);
    const launch = 0.22;
    const across = (f < launch ? (f * f) / (2 * launch) : f - launch / 2) / (1 - launch / 2);
    let dx = moonAt.x + ICON.dotAt * U * swell + nudge;
    let dy = slot.y;
    if (t >= T.fold - 60) {
      dx = slot.x;
      dy = mix(slot.y, top, seg(t, T.fold - 60, T.drop, sine));
    }
    if (t >= T.drop) {
      dx = mix(slot.x, D.x, across);
      dy = mix(top, D.y, f * f);
    }
    const rest = clamp01((t - downAt) / T.rest);
    const dotScale =
      f < 1
        ? mix(1, LANDED_DOT_R / DOT_R, seg(f, 0.3, 1, (x) => x ** 1.5))
        : mix(LANDED_DOT_R, TAB_DOT_R, settle(rest)) / DOT_R;
    const dotOn = rest >= 1 ? 0 : 1;

    // The small moon draws into the dot just before the night draws in round it.
    const suck = seg(t, T.fold - T.pull[0], T.fold + T.pull[1], suckIn);
    const q = swell * (1 - suck);
    const mx = mix(moonAt.x, slot.x, suck);
    const my = mix(moonAt.y - 4.5 * breath, dy, suck);
    const filling = t < whole + OVERLAP / 2 ? 1 : 0;

    // 4. The + opens out of the middle of the button.
    const up = seg(t, T.plus, T.plus + T.shut + T.open * 0.5, settle);
    const open = seg(t, T.plus + T.shut, T.plus + T.shut + T.open, settle);
    const plusOn = t >= T.plus && t < hand ? 1 : 0;

    return {
      light: at(0, 0, T.dusk[0] * (1 - seg(t, T.fold + T.dusk[1], T.fold + T.dusk[2], sine))),
      crescent,
      night: at(nx, ny, nightOn, (n.r / R0) * ns),
      sky: at(0, 70 * rise, lit * nightOn),
      stars: at(0, 18 * rise, lit * seg(n.k, 0.25, 0.7)),
      // A hair wider than the night, so no dark line shows round the button's colour.
      tone: at(nx, ny, nightOn * (1 - seg(n.k, 0, T.tone, sine)), ((n.r + 0.8 * clamp01((n.r - PLUS_R) / 12)) / R0) * ns),
      full: at(mx, my, filling, q),
      bite: at(mx + biteAt * U * q, my, filling, (q * biteR) / BITE_R),
      moon: at(mx, my, t >= whole && suck < 1 ? 1 : 0, q),
      plusUp: at(P.x, P.y, plusOn, gulp, gulp * up),
      plusAcross: at(P.x, P.y, plusOn * (open > 0 ? 1 : 0), gulp * open, gulp),
      teal: at(dx, dy, dotOn, dotScale),
      indigo: at(dx, dy, dotOn * sine(clamp01((t - downAt - 20) / (T.rest - 30))), dotScale),
      veil: at(0, 0, 0),
    };
  };

  const inNight = (t: number, p: Point) => {
    const n = night(t);
    return Math.hypot(n.x - p.x, n.y - p.y) < n.r;
  };
  let clockAt = T.fold;
  while (clockAt < T.dur && seats.clock.some((p) => inNight(clockAt, p))) clockAt += SAMPLE;

  return {
    kind,
    dur: T.dur,
    hold: T.hold,
    nightR: R0,
    clockAt,
    downAt,
    pose,
    handover: (t) => ({
      plus: seg(t, land - 60, land + 30),
      dot: t >= downAt + OVERLAP ? 1 : 0,
      tabInk: seg(t, downAt - 10, downAt + 110),
      house: T.house === null ? null : seg(t, downAt, downAt + T.house),
      ...NO_WELCOME,
    }),
  };
}

/** The night closes over `under` from `start`, and lifts off whatever screen is there. */
function fadeFilm(kind: OpeningKind, base: OpeningFilm, start: number, under: (t: number) => Record<LayerName, Pose>): OpeningFilm {
  const R = REDUCED;
  const shift = start - R.hold;
  return {
    kind,
    dur: R.dur + shift,
    hold: start,
    nightR: base.nightR,
    clockAt: (R.swap + R.veilOut) / 2 + shift,
    downAt: R.swap + shift,
    pose: (time) => {
      const t = time - shift;
      const drawn = under(time);
      const on = t < R.swap ? 1 : 0;
      const out = { ...drawn };
      LAYERS.forEach((k) => {
        out[k] = { ...drawn[k], o: drawn[k].o * on };
      });
      out.veil = at(0, 0, t < R.swap ? seg(t, R.veilIn, R.veilUp, sine) : 1 - seg(t, R.swap, R.veilOut, sine));
      return out;
    },
    // Behind the full veil, before it lifts.
    handover: (time) => {
      const on = time - shift >= R.veilUp + SAMPLE ? 1 : 0;
      return { plus: on, dot: on, tabInk: on, house: null, mark: on, word: on, way: on };
    },
  };
}

/** The finished logo, held: the film's own pose at `hold`, without the two discs that drew
 *  the filling moon (they are only true on a flat night). */
function heldPose(base: OpeningFilm, t: number): Record<LayerName, Pose> {
  const pose = base.pose(Math.min(t, base.hold));
  if (t <= base.hold + OVERLAP / 2) return pose;
  return { ...pose, full: { ...pose.full, o: 0 }, bite: { ...pose.bite, o: 0 } };
}

function welcomeFilm(base: OpeningFilm, seats: OpeningSeats, mark: MarkBox, late: boolean): OpeningFilm {
  const W = WELCOME;
  const rise = late ? base.hold : W.rise;
  const dur = rise + W.dur;
  const from = { x: seats.width / 2 + MARK_SHIFT, y: seats.height / 2 };
  const { viewBox, moon } = MARK_GEOMETRY;
  const to = { x: mark.x + (moon.cx / viewBox) * mark.size, y: mark.y + (moon.cy / viewBox) * mark.size };
  const grown = ((moon.r / viewBox) * mark.size) / MOON_R;
  return {
    ...base,
    dur,
    hold: Math.min(base.hold, rise),
    // The screen it ends on is night too, so the clock stays light.
    clockAt: dur,
    downAt: dur,
    pose: (t) => {
      const p = heldPose(base, t);
      const k = seg(t, rise, rise + W.up, W.ease);
      const s = mix(1, grown, k);
      const on = t < dur ? 1 : 0;
      const ride = (l: Pose): Pose => ({
        x: mix(from.x, to.x, k) + (l.x - from.x) * s,
        y: mix(from.y, to.y, k) + (l.y - from.y) * s,
        sx: l.sx * s,
        sy: l.sy * s,
        o: l.o * on,
      });
      // The film's night gives way to the welcome screen's own, which is under it.
      const ground = 1 - seg(t, rise, rise + W.ground, sine);
      const thin = (l: Pose): Pose => ({ ...l, o: l.o * ground });
      return {
        ...p,
        light: { ...p.light, o: 0 },
        night: thin(p.night),
        sky: thin(p.sky),
        stars: thin(p.stars),
        full: ride(p.full),
        bite: ride(p.bite),
        moon: ride(p.moon),
        teal: ride(p.teal),
      };
    },
    handover: (t) => ({
      plus: null,
      dot: null,
      tabInk: null,
      house: null,
      mark: t >= dur - 2 * OVERLAP ? 1 : 0,
      word: seg(t, rise + W.word[0], rise + W.word[1], sine),
      way: seg(t, rise + W.way[0], rise + W.way[1], sine),
    }),
  };
}

export function openingFilm(kind: OpeningKind, seats: OpeningSeats, end: OpeningEnd = { to: 'home' }): OpeningFilm {
  if (kind === 'reduced') {
    const long = foldFilm('long', LONG, seats);
    const first = long.pose(0);
    return fadeFilm(kind, long, REDUCED.hold, () => first);
  }
  const base = foldFilm(kind, kind === 'long' ? LONG : SHORT, seats);
  if (end.to === 'home') return base;
  if (end.to === 'fade') return fadeFilm(kind, base, base.hold, (t) => heldPose(base, t));
  return welcomeFilm(base, seats, end.mark, end.late);
}

// ─── Curves to tables ───────────────────────────────────────────────────────────────────

/** A curve as straight lines. A number where the layer never moves on that axis. */
export type Table = number | { inputRange: number[]; outputRange: number[] };
export type LayerTables = Record<keyof Pose, Table>;
export type OpeningTables = Record<LayerName, LayerTables>;

/** The most a table may miss its curve by: points on the screen, and opacity. */
export const TOLERANCE = { pt: 0.15, opacity: 0.004 } as const;

/** Each layer's reach from its own centre, so a scale's miss is measured in points. */
function reachOf(layer: LayerName, nightR: number): number {
  switch (layer) {
    case 'crescent':
    case 'night':
    case 'tone':
      return nightR;
    case 'full':
    case 'moon':
      return MOON_R;
    case 'bite':
      return BITE_R;
    case 'plusUp':
    case 'plusAcross':
      return PLUS_LENGTH / 2;
    case 'teal':
    case 'indigo':
      return DOT_R;
    default:
      return 1;
  }
}

export function toleranceFor(layer: LayerName, key: keyof Pose, nightR: number): number {
  if (key === 'o') return TOLERANCE.opacity;
  if (key === 'x' || key === 'y') return TOLERANCE.pt;
  return TOLERANCE.pt / reachOf(layer, nightR);
}

/** Keep only the samples a straight line would miss (Douglas and Peucker, on a graph). */
export function reduceCurve(ts: readonly number[], ys: readonly number[], tolerance: number): Table {
  const last = ts.length - 1;
  if (Math.max(...ys) - Math.min(...ys) < 1e-9) return ys[0];
  const keep = new Set<number>([0, last]);
  const stack: [number, number][] = [[0, last]];
  for (let span = stack.pop(); span; span = stack.pop()) {
    const [i, j] = span;
    let worst = tolerance;
    let split = -1;
    for (let k = i + 1; k < j; k += 1) {
      const miss = Math.abs(ys[k] - mix(ys[i], ys[j], (ts[k] - ts[i]) / (ts[j] - ts[i])));
      if (miss > worst) {
        worst = miss;
        split = k;
      }
    }
    if (split > 0) {
      keep.add(split);
      stack.push([i, split], [split, j]);
    }
  }
  const kept = [...keep].sort((a, b) => a - b);
  return { inputRange: kept.map((k) => ts[k]), outputRange: kept.map((k) => ys[k]) };
}

export function openingTables(film: OpeningFilm): OpeningTables {
  const ts: number[] = [];
  for (let t = 0; t < film.dur; t += SAMPLE) ts.push(t);
  ts.push(film.dur);
  const poses = ts.map(film.pose);
  // Half the curves are another one again (a scale's two axes, the dot's two colours), and
  // this runs while the owner waits, so a curve already reduced is used as it is.
  const done: { ys: number[]; tolerance: number; table: Table }[] = [];
  const table = (layer: LayerName, key: keyof Pose): Table => {
    const ys = poses.map((p) => p[layer][key]);
    const tolerance = toleranceFor(layer, key, film.nightR);
    const same = done.find((d) => d.tolerance === tolerance && d.ys.every((y, i) => y === ys[i]));
    if (same) return same.table;
    const reduced = reduceCurve(ts, ys, tolerance);
    done.push({ ys, tolerance, table: reduced });
    return reduced;
  };
  const out = {} as OpeningTables;
  LAYERS.forEach((layer) => {
    out[layer] = {
      x: table(layer, 'x'),
      y: table(layer, 'y'),
      sx: table(layer, 'sx'),
      sy: table(layer, 'sy'),
      o: table(layer, 'o'),
    };
  });
  return out;
}
