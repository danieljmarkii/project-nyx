// The tab bar's dot (CUL-2253), and each glyph's answer (CUL-2254, at the foot). What is pinned: the spring is the fold's damping ratio at
// the mock's frequency, derived, never typed; a tap slides the dot and it settles once;
// a second tap of the tab it is on (or heading for) moves nothing; a tap mid-slide
// springs from where the dot is, never from a tab centre; Reduce Motion jumps; a change
// of index or layout that no tap started places the dot without motion; a blur
// mid-slide finishes.

import { act, renderHook } from '@testing-library/react-native';
import { Animated, Easing } from 'react-native';
import { FLIGHT_MOTION } from './flightMotion';
import {
  GLYPH_UNITS,
  MINUTE_SPRING,
  TAB_GESTURE,
  TAB_MOTION,
  TAB_SPRING,
  beatSequence,
  useTabDot,
  useTabGestures,
  type Beat,
} from './tabMotion';
import { useReducedMotionStore } from '../../store/reducedMotionStore';

const valueOf = (v: unknown) => (v as { __getValue: () => number }).__getValue();
const STEP = 80;

type P = { index: number; stepPt?: number; appActive?: boolean };

function mount(initial: P) {
  return renderHook(
    (p: P) => useTabDot({ index: p.index, stepPt: p.stepPt ?? STEP, appActive: p.appActive ?? true }),
    { initialProps: initial },
  );
}

const at = (r: { current: ReturnType<typeof useTabDot> }) => valueOf(r.current.offset);

type Fake = {
  start: (cb?: (r: { finished: boolean }) => void) => void;
  stop: () => void;
  cb: ((r: { finished: boolean }) => void) | null;
};

describe('useTabDot — CUL-2253', () => {
  // The spring runs on the native driver, which jest cannot step, so it is a fake whose
  // end the test calls: `rest()` is the spring arriving, `stop()` is a stop. Mid-slide
  // positions are written the way the native node would hold them.
  let springs: Array<{ value: Animated.Value; config: Record<string, unknown>; anim: Fake }>;
  let springSpy: jest.SpyInstance;
  const rest = (i = springs.length - 1) => act(() => springs[i].anim.cb?.({ finished: true }));

  beforeEach(() => {
    useReducedMotionStore.setState({ reduceMotion: false });
    springs = [];
    springSpy = jest.spyOn(Animated, 'spring').mockImplementation(((value: Animated.Value, config: Record<string, unknown>) => {
      const anim: Fake = {
        cb: null,
        start(cb) {
          anim.cb = cb ?? null;
        },
        stop() {
          const cb = anim.cb;
          anim.cb = null;
          cb?.({ finished: false });
        },
      };
      springs.push({ value, config, anim });
      return anim as unknown as Animated.CompositeAnimation;
    }) as unknown as typeof Animated.spring);
  });
  afterEach(() => {
    springSpy.mockRestore();
    useReducedMotionStore.setState({ reduceMotion: null });
  });

  it('the spring is the fold’s damping ratio at the mock’s frequency: 324 / 25.2 at mass 1', () => {
    expect(TAB_MOTION.dampingRatio).toBe(FLIGHT_MOTION.dampingRatio);
    expect(TAB_SPRING.stiffness).toBeCloseTo(324, 6);
    expect(TAB_SPRING.damping).toBeCloseTo(25.2, 6);
    expect(TAB_SPRING.mass).toBe(1);
    // One overshoot, never a second bounce: underdamped, and not by much.
    const zeta = TAB_SPRING.damping / (2 * Math.sqrt(TAB_SPRING.stiffness * TAB_SPRING.mass));
    expect(zeta).toBeGreaterThan(0.5);
    expect(zeta).toBeLessThan(1);
  });

  it('starts under the focused tab', () => {
    const { result } = mount({ index: 2 });
    expect(at(result)).toBe(2 * STEP);
  });

  it('a tap springs the dot on the native driver, once, and the rest pins it on the new tab', () => {
    const { result, rerender } = mount({ index: 0 });
    act(() => result.current.travel(2));
    rerender({ index: 2 });
    expect(springs).toHaveLength(1);
    expect(springs[0].value).toBe(result.current.offset);
    expect(springs[0].config).toMatchObject({
      ...TAB_SPRING,
      toValue: 2 * STEP,
      useNativeDriver: true,
      restDisplacementThreshold: TAB_MOTION.restPt,
      restSpeedThreshold: TAB_MOTION.restPtPerS,
    });
    rest();
    expect(at(result)).toBe(2 * STEP);
    expect(springs).toHaveLength(1);
  });

  it('a second tap of the tab the dot is on moves nothing', () => {
    const { result } = mount({ index: 1 });
    act(() => result.current.travel(1));
    expect(springs).toHaveLength(0);
    expect(at(result)).toBe(STEP);
  });

  it('a second tap of the tab the dot is heading for, mid-slide, moves nothing', () => {
    const { result, rerender } = mount({ index: 0 });
    act(() => result.current.travel(3));
    rerender({ index: 3 });
    const stop = jest.spyOn(springs[0].anim, 'stop');
    act(() => result.current.travel(3));
    expect(springs).toHaveLength(1);
    expect(stop).not.toHaveBeenCalled();
  });

  it('the navigation that follows the tap neither stops nor snaps the slide', () => {
    const { result, rerender } = mount({ index: 0 });
    act(() => result.current.travel(2));
    const stop = jest.spyOn(springs[0].anim, 'stop');
    act(() => result.current.offset.setValue(40)); // where the native node has it
    rerender({ index: 2 });
    expect(stop).not.toHaveBeenCalled();
    expect(at(result)).toBe(40);
  });

  it('a tap mid-slide springs from where the dot is, never from a tab centre', () => {
    const { result, rerender } = mount({ index: 0 });
    act(() => result.current.travel(3));
    rerender({ index: 3 });
    act(() => result.current.offset.setValue(130)); // mid-slide, between tabs 1 and 2
    act(() => result.current.travel(1));
    rerender({ index: 1 });
    // The first spring stopped; nothing wrote a centre between the two springs.
    expect(springs[0].anim.cb).toBeNull();
    expect(at(result)).toBe(130);
    expect(springs).toHaveLength(2);
    expect(springs[1].config.toValue).toBe(STEP);
    expect(springs[1].config).not.toHaveProperty('fromValue');
    rest();
    expect(at(result)).toBe(STEP);
  });

  it('Reduce Motion: the dot jumps, and no spring is started', () => {
    useReducedMotionStore.setState({ reduceMotion: true });
    const { result } = mount({ index: 0 });
    act(() => result.current.travel(2));
    expect(springs).toHaveLength(0);
    expect(at(result)).toBe(2 * STEP);
  });

  it('Reduce Motion is read at the tap: switched on mid-session, the next tap jumps', () => {
    const { result } = mount({ index: 0 });
    useReducedMotionStore.setState({ reduceMotion: true });
    act(() => result.current.travel(1));
    expect(springs).toHaveLength(0);
    expect(at(result)).toBe(STEP);
  });

  it('an index change no tap started (a deep link, a redirect) places the dot without motion', () => {
    const { result, rerender } = mount({ index: 0 });
    rerender({ index: 3 });
    expect(springs).toHaveLength(0);
    expect(at(result)).toBe(3 * STEP);
  });

  it('an index change no tap started, mid-slide, stops the slide and places the dot', () => {
    const { result, rerender } = mount({ index: 0 });
    act(() => result.current.travel(2));
    rerender({ index: 1 });
    expect(springs[0].anim.cb).toBeNull();
    expect(at(result)).toBe(STEP);
  });

  it('a layout change places the dot under the focused tab, even mid-slide', () => {
    const { result, rerender } = mount({ index: 0 });
    act(() => result.current.travel(2));
    rerender({ index: 2 });
    rerender({ index: 2, stepPt: 120 });
    expect(springs[0].anim.cb).toBeNull();
    expect(at(result)).toBe(2 * 120);
    expect(springs).toHaveLength(1);
  });

  it('a re-render with nothing changed (a pet switch) never moves the dot', () => {
    const { result, rerender } = mount({ index: 1 });
    rerender({ index: 1 });
    rerender({ index: 1 });
    expect(springs).toHaveLength(0);
    expect(at(result)).toBe(STEP);
  });

  it('the app leaving mid-slide jumps the dot to its end', () => {
    const { result, rerender } = mount({ index: 0 });
    act(() => result.current.travel(3));
    rerender({ index: 3 });
    act(() => result.current.offset.setValue(70));
    rerender({ index: 3, appActive: false });
    expect(springs[0].anim.cb).toBeNull();
    expect(at(result)).toBe(3 * STEP);
  });

  it('a tap whose navigation never lands puts the dot back under the focused tab', () => {
    const { result } = mount({ index: 0 });
    act(() => result.current.travel(2));
    rest();
    expect(at(result)).toBe(0);
  });

  it('unmounting stops what is running', () => {
    const { result, unmount } = mount({ index: 0 });
    act(() => result.current.travel(2));
    const stop = jest.spyOn(springs[0].anim, 'stop');
    unmount();
    expect(stop).toHaveBeenCalled();
  });
});

// CUL-2254 — each glyph answers the tap (mock round 2, §03 rows three to six). What is
// pinned: the beats and pivots are the mock's numbers, derived from its totals and its
// keyframe offsets; the springs are the fold's damping ratio at the mock's frequencies; a
// gesture plays only on a tap that changes the tab; a second tap, an index no tap moved
// and Reduce Motion play nothing; a tap or a blur mid-gesture jumps every part to its end.
describe('useTabGestures — CUL-2254', () => {
  type Made = {
    kind: 'timing' | 'spring' | 'sequence' | 'parallel';
    value?: Animated.Value;
    config?: Record<string, unknown>;
    children?: Made[];
    cb: ((r: { finished: boolean }) => void) | null;
    stopped: boolean;
    start: (cb?: (r: { finished: boolean }) => void) => void;
    stop: () => void;
  };
  let made: Made[];
  let spies: jest.SpyInstance[];

  const fake = (m: Omit<Made, 'cb' | 'stopped' | 'start' | 'stop'>): Made => {
    const anim: Made = {
      ...m,
      cb: null,
      stopped: false,
      start(cb) {
        anim.cb = cb ?? null;
      },
      stop() {
        anim.stopped = true;
        const cb = anim.cb;
        anim.cb = null;
        cb?.({ finished: false });
      },
    };
    made.push(anim);
    return anim;
  };

  beforeEach(() => {
    useReducedMotionStore.setState({ reduceMotion: false });
    made = [];
    spies = [
      jest.spyOn(Animated, 'timing').mockImplementation(((value: Animated.Value, config: Record<string, unknown>) =>
        fake({ kind: 'timing', value, config })) as unknown as typeof Animated.timing),
      jest.spyOn(Animated, 'spring').mockImplementation(((value: Animated.Value, config: Record<string, unknown>) =>
        fake({ kind: 'spring', value, config })) as unknown as typeof Animated.spring),
      jest.spyOn(Animated, 'sequence').mockImplementation(((children: Made[]) =>
        fake({ kind: 'sequence', children })) as unknown as typeof Animated.sequence),
      jest.spyOn(Animated, 'parallel').mockImplementation(((children: Made[]) =>
        fake({ kind: 'parallel', children })) as unknown as typeof Animated.parallel),
    ];
  });
  afterEach(() => {
    spies.forEach((s) => s.mockRestore());
    useReducedMotionStore.setState({ reduceMotion: null });
  });

  type GP = { index: number; appActive?: boolean };
  const mountG = (initial: GP) =>
    renderHook((p: GP) => useTabGestures({ index: p.index, appActive: p.appActive ?? true }), {
      initialProps: initial,
    });
  /** The animation `play` started: the last one built, which is the outermost. */
  const started = () => made.filter((m) => m.cb !== null || m.stopped).at(-1);
  const timingsOf = (m: Made | undefined): Made[] =>
    !m ? [] : m.kind === 'timing' ? [m] : (m.children ?? []).flatMap(timingsOf);
  const durations = (seq: Made) => (seq.children ?? []).map((t) => t.config?.duration as number);
  const atRest = (v: ReturnType<typeof useTabGestures>['values']) => ({
    houseX: valueOf(v.houseX),
    houseY: valueOf(v.houseY),
    minuteDeg: valueOf(v.minuteDeg),
    threadY: valueOf(v.threadY),
    entry1: valueOf(v.entry1),
    entry2: valueOf(v.entry2),
    entry3: valueOf(v.entry3),
    bowlUnits: valueOf(v.bowlUnits),
    matX: valueOf(v.matX),
    ringUndrawn: valueOf(v.ringUndrawn),
    avatarScale: valueOf(v.avatarScale),
  });
  const REST = { houseX: 1, houseY: 1, minuteDeg: 0, threadY: 1, entry1: 1, entry2: 1, entry3: 1, bowlUnits: 0, matX: 1, ringUndrawn: 0, avatarScale: 1 };

  describe('the beats are the mock’s, derived from its totals and offsets', () => {
    const seqMs = (beats: readonly Beat[], total: number) =>
      durations(beatSequence(new Animated.Value(0), beats, total) as unknown as Made);

    it('the house: 97 / 132 / 114 / 97 ms, 440 in all, squash (1.06, 0.88) and recoil', () => {
      const ms = seqMs(TAB_GESTURE.houseX, TAB_GESTURE.houseMs);
      [97, 132, 114, 97].forEach((want, i) => expect(Math.abs(ms[i] - want)).toBeLessThan(0.5));
      expect(ms.reduce((a, b) => a + b, 0)).toBeCloseTo(440, 6);
      expect(TAB_GESTURE.houseX.map((b) => b.to)).toEqual([1.06, 0.985, 1.004, 1]);
      expect(TAB_GESTURE.houseY.map((b) => b.to)).toEqual([0.88, 1.035, 0.996, 1]);
      expect(TAB_GESTURE.houseX.map((b) => b.at)).toEqual(TAB_GESTURE.houseY.map((b) => b.at));
    });

    it('the bowl: 138 / 138 / 92 / 92 ms, up 3 units, a touch low, settle; the mat holds 258, spreads to 1.3', () => {
      const bowl = seqMs(TAB_GESTURE.bowl, TAB_GESTURE.setDownMs);
      [138, 138, 92, 92].forEach((want, i) => expect(Math.abs(bowl[i] - want)).toBeLessThan(0.5));
      expect(TAB_GESTURE.bowl.map((b) => b.to)).toEqual([-3, 0.5, -0.2, 0]);
      const mat = seqMs(TAB_GESTURE.mat, TAB_GESTURE.setDownMs);
      [258, 55, 147].forEach((want, i) => expect(Math.abs(mat[i] - want)).toBeLessThan(0.5));
      expect(TAB_GESTURE.mat.map((b) => b.to)).toEqual([1, 1.3, 1]);
      // One clock: the mat lands with the bowl.
      expect(mat.reduce((a, b) => a + b, 0)).toBeCloseTo(bowl.reduce((a, b) => a + b, 0), 6);
    });

    it('every timed gesture ends at rest and on its last beat', () => {
      for (const beats of [TAB_GESTURE.houseX, TAB_GESTURE.houseY, TAB_GESTURE.bowl, TAB_GESTURE.mat]) {
        expect(beats.at(-1)?.at).toBe(1);
        beats.forEach((b, i) => i > 0 && expect(b.at).toBeGreaterThan(beats[i - 1].at));
      }
      expect(TAB_GESTURE.houseX.at(-1)?.to).toBe(1);
      expect(TAB_GESTURE.bowl.at(-1)?.to).toBe(0);
    });

    it('the pivots: the house about its base (y 20), the mat about its line (y 17.5), of 24', () => {
      expect(GLYPH_UNITS).toBe(24);
      const y = (origin: string) => parseFloat(origin.split(' ')[1]);
      expect(TAB_GESTURE.houseOrigin.startsWith('50% ')).toBe(true);
      expect(y(TAB_GESTURE.houseOrigin)).toBeCloseTo(83.3, 1);
      expect(TAB_GESTURE.matOrigin.startsWith('50% ')).toBe(true);
      expect(y(TAB_GESTURE.matOrigin)).toBeCloseTo(72.9, 1);
    });

    it('the minute hand: 196 / 19.6 at mass 1, the fold’s damping ratio at ωn 14, back a full turn', () => {
      expect(MINUTE_SPRING.stiffness).toBeCloseTo(196, 6);
      expect(MINUTE_SPRING.damping).toBeCloseTo(19.6, 6);
      expect(MINUTE_SPRING.mass).toBe(1);
      expect(MINUTE_SPRING.damping / (2 * Math.sqrt(MINUTE_SPRING.stiffness))).toBeCloseTo(TAB_MOTION.dampingRatio, 6);
      expect(TAB_GESTURE.minuteTurnDeg).toBe(-360);
    });

    it('the ring: 380ms on the mock’s curve; the avatar nods up from 0.88', () => {
      expect(TAB_GESTURE.ringMs).toBe(380);
      const mock = Easing.bezier(0.2, 0.7, 0.2, 1);
      [0.1, 0.3, 0.5, 0.8].forEach((t) => expect(TAB_GESTURE.ringEasing(t)).toBeCloseTo(mock(t), 6));
      expect(TAB_GESTURE.avatarFromScale).toBe(0.88);
    });
  });

  it('rests with every part at its end: identity transforms, the ring fully drawn', () => {
    const { result } = mountG({ index: 0 });
    expect(atRest(result.current.values)).toEqual(REST);
  });

  it('a tap on Home squashes the house on the native driver', () => {
    const { result } = mountG({ index: 1 });
    act(() => result.current.play(0, 'home'));
    const anim = started();
    expect(anim?.kind).toBe('parallel');
    const ts = timingsOf(anim);
    expect(ts).toHaveLength(8);
    ts.forEach((t) => expect(t.config?.useNativeDriver).toBe(true));
    expect(new Set(ts.map((t) => t.value))).toEqual(
      new Set([result.current.values.houseX, result.current.values.houseY]),
    );
  });

  it('a tap on History turns the minute hand alone, −360° on its spring', () => {
    const { result } = mountG({ index: 0 });
    act(() => result.current.play(1, 'history'));
    const anim = started();
    expect(anim?.kind).toBe('spring');
    expect(anim?.value).toBe(result.current.values.minuteDeg);
    expect(anim?.config).toMatchObject({ ...MINUTE_SPRING, toValue: -360, useNativeDriver: true });
  });

  // CUL-3329, the Record mock's `gesture('thread')`.
  it('a tap on Record draws the thread down in 300ms, then drops the entries 60, 150 and 240ms after the tap', () => {
    const { result } = mountG({ index: 0 });
    act(() => result.current.play(1, 'record'));
    const { threadY, entry1, entry2, entry3, minuteDeg } = result.current.values;
    const [thread, ...entries] = started()?.children ?? [];
    expect(thread.value).toBe(threadY);
    expect(thread.config).toMatchObject({ toValue: 1, duration: 300, useNativeDriver: true });
    const mock = Easing.bezier(0.2, 0.7, 0.2, 1);
    [0.1, 0.3, 0.5, 0.8].forEach((t) => expect(TAB_GESTURE.threadEasing(t)).toBeCloseTo(mock(t), 6));
    expect(entries.map((e) => e.value)).toEqual([entry1, entry2, entry3]);
    expect(entries.map((e) => e.config?.delay)).toEqual([60, 150, 240]);
    entries.forEach((e) => expect(e.config).toMatchObject({ ...TAB_SPRING, toValue: 1, useNativeDriver: true }));
    // Nothing is drawn until its part starts, and the clock's hand holds.
    [threadY, entry1, entry2, entry3].forEach((v) => expect(valueOf(v)).toBe(0));
    expect(valueOf(minuteDeg)).toBe(0);
  });

  it('Record, left mid-gesture by a tap, a blur or a finish, is the whole icon', () => {
    const ends: ((m: ReturnType<typeof mountG>) => void)[] = [
      (m) => m.result.current.play(2, 'foods'),
      (m) => m.rerender({ index: 1, appActive: false }),
      () => started()?.cb?.({ finished: true }),
    ];
    for (const end of ends) {
      made = [];
      const m = mountG({ index: 0 });
      act(() => m.result.current.play(1, 'record'));
      m.rerender({ index: 1 });
      act(() => end(m));
      expect(atRest(m.result.current.values)).toEqual(REST);
      m.unmount();
    }
  });

  it('Record under Reduce Motion: nothing starts and the icon stays whole', () => {
    const { result } = mountG({ index: 0 });
    useReducedMotionStore.setState({ reduceMotion: true });
    act(() => result.current.play(1, 'record'));
    expect(made).toHaveLength(0);
    expect(atRest(result.current.values)).toEqual(REST);
  });

  it('a tap on Foods sets the bowl down and spreads the mat, on the native driver', () => {
    const { result } = mountG({ index: 0 });
    act(() => result.current.play(2, 'foods'));
    const ts = timingsOf(started());
    expect(new Set(ts.map((t) => t.value))).toEqual(
      new Set([result.current.values.bowlUnits, result.current.values.matX]),
    );
    ts.forEach((t) => expect(t.config?.useNativeDriver).toBe(true));
  });

  it('a tap on the pet draws the ring in on the JS driver and nods the avatar on the dot’s spring', () => {
    const { result } = mountG({ index: 0 });
    act(() => result.current.play(3, 'pet'));
    const anim = started();
    const [ring, nod] = anim?.children ?? [];
    expect(ring.value).toBe(result.current.values.ringUndrawn);
    expect(ring.config).toMatchObject({ toValue: 0, duration: 380, useNativeDriver: false });
    expect(valueOf(result.current.values.ringUndrawn)).toBe(1);
    expect(nod.value).toBe(result.current.values.avatarScale);
    expect(nod.config).toMatchObject({ ...TAB_SPRING, toValue: 1, useNativeDriver: true });
    expect(valueOf(result.current.values.avatarScale)).toBe(0.88);
  });

  it('the gesture’s end pins every part at rest (the minute hand back at 0°, not −360°)', () => {
    const { result, rerender } = mountG({ index: 0 });
    act(() => result.current.play(1, 'history'));
    rerender({ index: 1 });
    act(() => result.current.values.minuteDeg.setValue(-360));
    act(() => started()?.cb?.({ finished: true }));
    expect(atRest(result.current.values)).toEqual(REST);
  });

  it('the navigation that follows the tap neither stops nor restarts the gesture', () => {
    const { result, rerender } = mountG({ index: 0 });
    act(() => result.current.play(2, 'foods'));
    const anim = started();
    rerender({ index: 2 });
    expect(anim?.stopped).toBe(false);
    expect(made.filter((m) => m.kind === 'parallel')).toHaveLength(1);
  });

  it('a second tap on the tab you are on, or are heading for, plays nothing', () => {
    const { result } = mountG({ index: 1 });
    act(() => result.current.play(1, 'history'));
    expect(made).toHaveLength(0);
    act(() => result.current.play(2, 'foods'));
    const count = made.length;
    act(() => result.current.play(2, 'foods'));
    expect(made).toHaveLength(count);
    expect(started()?.stopped).toBe(false);
  });

  it('an index no tap moved (a deep link, a redirect) plays nothing', () => {
    const { rerender } = mountG({ index: 0 });
    rerender({ index: 3 });
    rerender({ index: 1 });
    expect(made).toHaveLength(0);
  });

  it('a re-render with nothing changed (a pet switch) plays nothing', () => {
    const { rerender } = mountG({ index: 3 });
    rerender({ index: 3 });
    expect(made).toHaveLength(0);
  });

  it('Reduce Motion, read at the tap: nothing starts and every part is at rest', () => {
    const { result } = mountG({ index: 0 });
    useReducedMotionStore.setState({ reduceMotion: true });
    act(() => result.current.play(3, 'pet'));
    expect(made).toHaveLength(0);
    expect(atRest(result.current.values)).toEqual(REST);
  });

  it('a tap mid-gesture jumps the tab you left to its end, then the new gesture starts', () => {
    const { result, rerender } = mountG({ index: 0 });
    act(() => result.current.play(3, 'pet'));
    rerender({ index: 3 });
    const first = started();
    act(() => result.current.values.ringUndrawn.setValue(0.4)); // a half-drawn ring
    act(() => result.current.play(2, 'foods'));
    expect(first?.stopped).toBe(true);
    expect(valueOf(result.current.values.ringUndrawn)).toBe(0);
    expect(valueOf(result.current.values.avatarScale)).toBe(1);
    expect(started()?.stopped).toBe(false);
    expect(timingsOf(started()).every((t) => t.value !== result.current.values.ringUndrawn)).toBe(true);
  });

  it('the app leaving mid-gesture jumps every part to its end', () => {
    const { result, rerender } = mountG({ index: 0 });
    act(() => result.current.play(2, 'foods'));
    rerender({ index: 2 });
    act(() => result.current.values.bowlUnits.setValue(-2));
    rerender({ index: 2, appActive: false });
    expect(made.find((m) => m.kind === 'parallel')?.stopped).toBe(true);
    expect(atRest(result.current.values)).toEqual(REST);
  });

  it('a tab with no gesture plays nothing but still counts as the tab chosen', () => {
    const { result, rerender } = mountG({ index: 0 });
    act(() => result.current.play(1, undefined));
    expect(made).toHaveLength(0);
    rerender({ index: 1 });
    act(() => result.current.play(1, 'history'));
    expect(made).toHaveLength(0);
  });

  it('a tap whose navigation never lands: the next tap on that tab plays again', () => {
    const { result } = mountG({ index: 0 });
    act(() => result.current.play(2, 'foods'));
    act(() => started()?.cb?.({ finished: true }));
    act(() => result.current.play(2, 'foods'));
    expect(made.filter((m) => m.kind === 'parallel')).toHaveLength(2);
  });

  it('a tap whose navigation was refused, with nothing running, leaves the next tap free to play', () => {
    const { result } = mountG({ index: 0 });
    useReducedMotionStore.setState({ reduceMotion: true });
    act(() => result.current.play(2, 'foods')); // refused: the index never moves
    useReducedMotionStore.setState({ reduceMotion: false });
    act(() => result.current.play(2, 'foods'));
    expect(made.filter((m) => m.kind === 'parallel')).toHaveLength(1);
  });

  it('unmounting stops what is running', () => {
    const { result, unmount } = mountG({ index: 0 });
    act(() => result.current.play(1, 'history'));
    const anim = started();
    unmount();
    expect(anim?.stopped).toBe(true);
  });
});
