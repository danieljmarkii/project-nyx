// The tab bar's dot (CUL-2253). What is pinned: the spring is the fold's damping ratio at
// the mock's frequency, derived, never typed; a tap slides the dot and it settles once;
// a second tap of the tab it is on (or heading for) moves nothing; a tap mid-slide
// springs from where the dot is, never from a tab centre; Reduce Motion jumps; a change
// of index or layout that no tap started places the dot without motion; a blur
// mid-slide finishes.

import { act, renderHook } from '@testing-library/react-native';
import { Animated } from 'react-native';
import { FLIGHT_MOTION } from './flightMotion';
import { TAB_MOTION, TAB_SPRING, useTabDot } from './tabMotion';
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
