import { columnFor, sidesFor, tabRailFor } from '../../hooks/useLayoutClass';
import { fabSeatFor } from '../../lib/fanBudget';
import { openingSeatsFor } from './OpeningFilm';
import {
  DOT_R, LAYERS, MOON_R, PLUS_R, TAB_DOT_R, nightRadiusFor, openingFilm, openingTables, reduceCurve, toleranceFor,
  type LayerName, type OpeningKind, type OpeningSeats, type Pose, type Table,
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
    const { house, ...app } = film.handover(film.dur);
    expect(app).toEqual({ plus: 1, dot: 1, tabInk: 1 });
    expect(house).toBe(kind === 'long' ? 1 : null);
    expect(film.downAt).toBeLessThan(film.dur);
  });

  it.each(KINDS)('%s: at no moment are the + or the dot in neither place', (kind) => {
    const film = openingFilm(kind, seats);
    for (const t of every(film.dur, 1)) {
      const p = film.pose(t);
      const app = film.handover(t);
      // Before the + exists the night stands there; the button's disc is the thing that hands over.
      expect(Math.max(p.night.o, p.veil.o, app.plus)).toBe(1);
      expect(Math.max(p.teal.o, p.veil.o, app.dot)).toBe(1);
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
    expect(long.handover(0)).toEqual({ plus: 0, dot: 0, tabInk: 0, house: 0 });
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
