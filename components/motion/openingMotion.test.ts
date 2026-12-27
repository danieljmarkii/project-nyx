import { columnFor, sidesFor, tabRailFor } from '../../hooks/useLayoutClass';
import { fabSeatFor } from '../../lib/fanBudget';
import { openingSeatsFor } from './OpeningFilm';
import {
  DOT_R, LAYERS, MOON_R, PLUS_R, TAB_DOT_R, nightRadiusFor, openingFilm, openingTables, reduceCurve, toleranceFor,
  type LayerName, type MarkBox, type OpeningEnd, type OpeningKind, type OpeningSeats, type Pose, type Table,
} from './openingMotion';

// The seats come from the tab bar's file, whose avatar reads signed photo links.
jest.mock('../../lib/storage', () => ({}));

// The opening's motion (CUL-3345). What is pinned: it starts on one picture whatever its
// length, it lands on the app's own seats at every phone width, it leaves nothing behind,
// the tables stay inside the tolerance the issue set, and Reduce Motion moves nothing.

type Frame = [name: string, width: number, height: number, bar: 'leading' | 'trailing' | null, bottom: number];
const FRAMES: Frame[] = [
  ['320', 320, 568, null, 0],
  ['375', 375, 667, null, 0],
  ['393', 393, 852, null, 34],
  ['440', 440, 956, null, 34],
  ['the Duo folded, its rail on the right', 466, 678, 'trailing', 34],
  ['the Duo folded, its rail on the left', 466, 678, 'leading', 34],
  ['the Duo unfolded and upright', 678, 932, null, 34],
];
const KINDS: OpeningKind[] = ['long', 'short', 'reduced'];

function seatsOn([, width, height, bar, bottom]: Frame): OpeningSeats {
  const sides = sidesFor(null, bar);
  return openingSeatsFor({
    frame: { width, height },
    rail: tabRailFor(sides),
    column: columnFor(width, sides),
    safeBottom: bottom,
  });
}
const PHONE = seatsOn(FRAMES[2]);
const seen = (pose: Record<LayerName, Pose>) =>
  Object.fromEntries(LAYERS.filter((k) => pose[k].o > 0).map((k) => [k, pose[k]]));
const every = (dur: number, step: number) => Array.from({ length: Math.floor(dur / step) + 1 }, (_, i) => i * step);

function read(table: Table, t: number): number {
  if (typeof table === 'number') return table;
  const { inputRange: xs, outputRange: ys } = table;
  const j = Math.max(1, xs.findIndex((x) => x >= t));
  return ys[j - 1] + ((ys[j] - ys[j - 1]) * (t - xs[j - 1])) / (xs[j] - xs[j - 1]);
}

describe('the seats', () => {
  it("reads the mock's numbers on the phone it was drawn for", () => {
    expect(PHONE.plus).toEqual({ x: 341, y: 752 });
    expect(PHONE.dot).toEqual({ x: 49.125, y: 826 });
  });

  it.each(FRAMES)('%s: the + is where the button stands', (...frame) => {
    const [, width, height, bar, bottom] = frame;
    const sides = sidesFor(null, bar);
    const seat = fabSeatFor({ rail: tabRailFor(sides), gutterRight: columnFor(width, sides).gutters.right, safeBottom: bottom });
    const { plus } = seatsOn(frame);
    expect(seat.side === 'left' ? plus.x : width - plus.x).toBeCloseTo(seat.inset + PLUS_R);
    expect(height - plus.y).toBeCloseTo(seat.bottom + PLUS_R);
  });
});

describe.each(FRAMES)('on %s', (...frame) => {
  const seats = seatsOn(frame);

  it.each(['long', 'short'] as const)('%s: the night becomes the button and the dot lands under Home', (kind) => {
    const film = openingFilm(kind, seats);
    // The last moment the film still draws the button: its size and place are the real one's.
    const lastNight = every(film.dur, 1).filter((t) => film.pose(t).night.o > 0).pop() ?? 0;
    const button = film.pose(lastNight);
    expect(button.night.x).toBeCloseTo(seats.plus.x, 3);
    expect(button.night.y).toBeCloseTo(seats.plus.y, 3);
    expect(Math.abs(button.night.sx * film.nightR - PLUS_R)).toBeLessThan(0.1);
    expect(button.plusUp).toMatchObject({ x: seats.plus.x, y: seats.plus.y });
    expect(button.plusUp.sy).toBeCloseTo(1, 1);
    expect(button.plusAcross.sx).toBeCloseTo(1, 1);

    const lastDot = every(film.dur, 1).filter((t) => film.pose(t).teal.o > 0).pop() ?? 0;
    const dot = film.pose(lastDot);
    expect(dot.teal.x).toBeCloseTo(seats.dot.x, 3);
    expect(dot.teal.y).toBeCloseTo(seats.dot.y, 3);
    expect(Math.abs(dot.teal.sx * DOT_R - TAB_DOT_R)).toBeLessThan(0.05);
    expect(dot.indigo.o).toBeGreaterThan(0.98);
  });

  it.each(['long', 'short'] as const)('%s: the night covers the whole window until it folds', (kind) => {
    const film = openingFilm(kind, seats);
    for (const t of every(film.dur, 10)) {
      const { night } = film.pose(t);
      const corners = [[0, 0], [seats.width, 0], [0, seats.height], [seats.width, seats.height]];
      const reach = Math.max(...corners.map(([x, y]) => Math.hypot(night.x - x, night.y - y)));
      if (reach > night.sx * film.nightR) {
        // It opens only once the fold has begun, and the crescent is up with it.
        expect(film.pose(t).crescent.o).toBe(1);
        return;
      }
    }
    throw new Error('the night never opened');
  });

  it.each(KINDS)('%s: it ends with nothing of its own on screen and the app put back', (kind) => {
    const film = openingFilm(kind, seats);
    expect(seen(film.pose(film.dur))).toEqual({});
    const { house, plus, dot, tabInk } = film.handover(film.dur);
    expect([plus, dot, tabInk]).toEqual([1, 1, 1]);
    expect(house).toBe(kind === 'long' ? 1 : null);
    expect(film.downAt).toBeLessThan(film.dur);
  });

  it.each(KINDS)('%s: at no moment are the + or the dot in neither place', (kind) => {
    const film = openingFilm(kind, seats);
    for (const t of every(film.dur, 1)) {
      const p = film.pose(t);
      const app = film.handover(t);
      // Before the + exists the night stands there; the button's disc is the thing that hands over.
      expect(Math.max(p.night.o, p.veil.o, app.plus ?? 0)).toBe(1);
      expect(Math.max(p.teal.o, p.veil.o, app.dot ?? 0)).toBe(1);
    }
  });

  it.each(KINDS)('%s: every table stays inside its tolerance', (kind) => {
    const film = openingFilm(kind, seats);
    const tables = openingTables(film);
    const worst: Record<string, number> = {};
    for (const t of every(film.dur, 4)) {
      const pose = film.pose(t);
      for (const layer of LAYERS) {
        for (const key of ['x', 'y', 'sx', 'sy', 'o'] as const) {
          const miss = Math.abs(read(tables[layer][key], t) - pose[layer][key]) / toleranceFor(layer, key, film.nightR);
          worst[`${layer}.${key}`] = Math.max(worst[`${layer}.${key}`] ?? 0, miss);
        }
      }
    }
    expect(Object.entries(worst).filter(([, miss]) => miss > 1.0001)).toEqual([]);
  });
});

describe('the story', () => {
  const long = openingFilm('long', PHONE);
  const short = openingFilm('short', PHONE);
  const reduced = openingFilm('reduced', PHONE);

  it('Long, Short and Reduce Motion start on the same picture', () => {
    const { sky: _sky, stars: _stars, ...first } = seen(long.pose(0));
    expect(seen(short.pose(0))).toEqual(first);
    expect(seen(reduced.pose(0))).toEqual(first);
    // And that picture is the thin moon and its dot, with the app's pieces held back.
    expect(Object.keys(first).sort()).toEqual(['bite', 'full', 'light', 'night', 'teal']);
    expect(long.handover(0)).toMatchObject({ plus: 0, dot: 0, tabInk: 0, house: 0 });
  });

  it('is exactly the app icon by 910: the moon, and a bite at the icon\'s place and size', () => {
    const p = long.pose(910);
    expect(p.moon.o).toBe(1);
    expect((p.bite.x - p.full.x) / p.full.sx).toBeCloseTo((189 / 330) * MOON_R, 3);
    expect(p.bite.sx / p.full.sx).toBeCloseTo(1, 3);
  });

  it('a slow phone waits on a still logo: moon and dot up, nothing leaving yet', () => {
    for (const film of [long, short]) {
      const p = film.pose(film.hold);
      expect(p.moon.o).toBe(1);
      expect(p.night).toMatchObject({ sx: 1, o: 1 });
      expect(film.handover(film.hold)).toMatchObject({ plus: 0, dot: 0, tabInk: 0 });
    }
    expect(long.hold).toBe(1500);
  });

  it("keeps the issue's times", () => {
    expect([long.dur, short.dur, reduced.dur]).toEqual([3300, 1300, 1150]);
    expect(long.downAt).toBeCloseTo(2803, -1);
  });

  it('floats the dot up before it falls', () => {
    const slot = long.pose(0).teal.y;
    expect(slot - long.pose(2190).teal.y).toBeCloseTo(7, 1);
    expect(long.pose(2500).teal.y).toBeGreaterThan(slot);
  });

  it('turns the clock dark once, while the night is leaving', () => {
    for (const film of [long, short, reduced]) {
      expect(film.clockAt).toBeGreaterThan(film.hold);
      expect(film.clockAt).toBeLessThan(film.dur);
    }
  });

  it('grows the night past the corner of a bigger phone', () => {
    expect(nightRadiusFor(393, 852)).toBe(520);
    expect(nightRadiusFor(440, 956)).toBeGreaterThan(520);
  });

  it('Reduce Motion moves nothing: every place and size is one number for the whole film', () => {
    const tables = openingTables(reduced);
    for (const layer of LAYERS) {
      for (const key of ['x', 'y', 'sx', 'sy'] as const) {
        expect({ layer, key, moves: typeof tables[layer][key] !== 'number' }).toEqual({ layer, key, moves: false });
      }
    }
    expect(reduced.handover(reduced.dur).house).toBeNull();
  });
});

describe('reduceCurve', () => {
  it('keeps a step, and drops what a straight line already says', () => {
    expect(reduceCurve([0, 1, 2, 3], [0, 1, 2, 3], 0.1)).toEqual({ inputRange: [0, 3], outputRange: [0, 3] });
    expect(reduceCurve([0, 1, 2, 3], [0, 0, 1, 1], 0.1)).toEqual({ inputRange: [0, 1, 2, 3], outputRange: [0, 0, 1, 1] });
    expect(reduceCurve([0, 1, 2], [5, 5, 5], 0.1)).toBe(5);
  });
});

// The two other endings (CUL-3360): the welcome screen, and the fade for a screen with no +.
describe.each(FRAMES.slice(1, 4))('the other endings on %s', (...frame) => {
  const seats = seatsOn(frame);
  const size = Math.round(seats.width * 0.44);
  const mark: MarkBox = { x: (seats.width - size) / 2, y: 180, size };
  const welcome = (late: boolean): OpeningEnd => ({ to: 'welcome', mark, late });
  const LATE: [string, 'long' | 'short', OpeningEnd][] = [
    ['welcome, long', 'long', welcome(true)],
    ['welcome, short', 'short', welcome(true)],
    ['fade, long', 'long', { to: 'fade' }],
    ['fade, short', 'short', { to: 'fade' }],
  ];

  it.each(LATE)('%s: it is the same film up to the finished logo, so a late answer never jumps', (_name, kind, end) => {
    const base = openingFilm(kind, seats);
    const film = openingFilm(kind, seats, end);
    expect(film.hold).toBe(base.hold);
    // The first light stands behind the night, which covers the window here.
    for (const t of every(base.hold, 10)) {
      const { light: _a, ...got } = film.pose(t);
      const { light: _b, ...want } = base.pose(t);
      expect(got).toEqual(want);
    }
  });

  it.each([[false, 2300], [true, 1500 + 1320]])('welcome (late: %s): the logo ends exactly on the welcome screen\'s own', (late, dur) => {
    const film = openingFilm('long', seats, welcome(late));
    expect(film.dur).toBe(dur);
    const last = film.pose(film.dur - 1);
    const unit = size / 100;
    expect(last.moon).toMatchObject({ x: expect.closeTo(mark.x + 56 * unit, 3), y: expect.closeTo(mark.y + 50 * unit, 3), o: 1 });
    expect(last.moon.sx * MOON_R).toBeCloseTo(33 * unit, 1);
    expect(last.teal).toMatchObject({ x: expect.closeTo(mark.x + 70 * unit, 1), y: expect.closeTo(mark.y + 50 * unit, 3), o: 1 });
    expect(last.teal.sx * DOT_R).toBeCloseTo(7 * unit, 1);
    // Nothing else of the film is left over the screen, and the last frame leaves nothing.
    expect(Object.keys(seen(last)).sort()).toEqual(['moon', 'teal']);
    expect(seen(film.pose(film.dur))).toEqual({});
    expect(film.handover(film.dur)).toEqual({ plus: null, dot: null, tabInk: null, house: null, mark: 1, word: 1, way: 1 });
  });

  it('welcome: the name comes up from 1400 and the buttons from 1700, and the mark is never in neither place', () => {
    const film = openingFilm('long', seats, welcome(false));
    expect(film.handover(1400)).toMatchObject({ word: 0, way: 0, mark: 0 });
    expect(film.handover(1700)).toMatchObject({ word: 1, way: 0 });
    expect(film.handover(2050).way).toBe(1);
    expect(film.pose(980).moon.y).toBeCloseTo(seats.height / 2, 3);
    for (const t of every(film.dur, 1)) {
      const p = film.pose(t);
      expect(Math.max(p.moon.o, p.full.o, film.handover(t).mark ?? 0)).toBe(1);
    }
  });

  it.each(['long', 'short'] as const)('fade, %s: the screen shows only from behind the night', (kind) => {
    const film = openingFilm(kind, seats, { to: 'fade' });
    for (const t of every(film.dur, 1)) {
      const p = film.pose(t);
      const app = film.handover(t);
      if (app.plus !== 1) expect(Math.max(p.night.o, p.veil.o)).toBe(1);
      if (p.night.o === 0) expect([app.plus, app.dot, app.mark, app.word, app.way]).toEqual([1, 1, 1, 1, 1]);
    }
    expect(seen(film.pose(film.dur))).toEqual({});
  });

  it.each(LATE)('%s: the tables stay inside the tolerance', (_name, kind, end) => {
    const film = openingFilm(kind, seats, end);
    const tables = openingTables(film);
    for (const t of every(film.dur - 1, 4)) {
      const p = film.pose(t);
      for (const layer of ['moon', 'teal', 'night', 'veil'] as const) {
        for (const key of ['x', 'y', 'sx', 'o'] as const) {
          expect(Math.abs(read(tables[layer][key], t) - p[layer][key])).toBeLessThanOrEqual(toleranceFor(layer, key, film.nightR) + 1e-9);
        }
      }
    }
  });
});
