// The choice travels (CUL-3160). What is pinned: the settle is the fold's (via the
// flight's derivation, never restated); a change with both options measured flies from
// the painted option to the new one and hands back on landing; a re-tap, a null, an
// unmeasured option, Reduce Motion and a blur never fly; a tap mid-travel re-aims without
// a snap (the fill keeps its laid-out size and no option paints until it lands); the
// chip fill settles in from 0.94; the time line holds its old words while they cross.

// Under jest a native-driver animation completes at once without moving the JS value, so
// these tests stand a controlled fake in for `Animated.spring` / `Animated.timing`: each
// records its target and finishes only when the test says so. What is asserted is the
// choreography (who paints, what the fill aims at, what is never reset mid-flight), not
// a spring's frames.

import { act, renderHook } from '@testing-library/react-native';
import { Animated, type LayoutChangeEvent } from 'react-native';
import { FLIGHT_SPRING } from './flightMotion';
import {
  CHOICE_MOTION,
  CHOICE_SPRING,
  fillTransformFor,
  useChoiceTravel,
  useLineCrossfade,
  useSettleIn,
  type Rect,
} from './choiceMotion';

const valueOf = (v: unknown) => (v as { __getValue: () => number }).__getValue();

interface Pending {
  kind: 'spring' | 'timing';
  value: Animated.Value;
  toValue: number;
  config: Record<string, unknown>;
  done?: (r: { finished: boolean }) => void;
  over: boolean;
}
let pending: Pending[] = [];

function fakeAnimation(kind: Pending['kind']) {
  return (value: Animated.Value, config: Record<string, unknown>) => {
    const p: Pending = { kind, value, toValue: config.toValue as number, config, over: false };
    const end = (finished: boolean) => {
      if (p.over) return;
      p.over = true;
      if (finished) value.setValue(p.toValue);
      p.done?.({ finished });
    };
    return {
      start: (cb?: (r: { finished: boolean }) => void) => { p.done = cb; pending.push(p); },
      stop: () => end(false),
      reset: () => {},
      _finish: () => end(true),
    } as unknown as Animated.CompositeAnimation;
  };
}

/** Finish every animation still running, as the native side would at rest. */
function settleAll() {
  act(() => {
    for (const p of pending.filter((q) => !q.over)) {
      p.over = true;
      p.value.setValue(p.toValue);
      p.done?.({ finished: true });
    }
  });
}
const live = () => pending.filter((p) => !p.over);

beforeEach(() => {
  pending = [];
  jest.spyOn(Animated, 'spring').mockImplementation(fakeAnimation('spring') as never);
  jest.spyOn(Animated, 'timing').mockImplementation(fakeAnimation('timing') as never);
});
afterEach(() => jest.restoreAllMocks());
const layoutEvent = (r: Rect) => ({ nativeEvent: { layout: r } }) as LayoutChangeEvent;

type K = 'saw' | 'found' | 'other';
const RECTS: Record<K, Rect> = {
  saw: { x: 0, y: 0, width: 70, height: 32 },
  found: { x: 74, y: 0, width: 86, height: 32 },
  other: { x: 164, y: 0, width: 70, height: 32 },
};

type P = { selected: K | null; reduced?: boolean; active?: boolean };

function mountTravel(initial: P, measure = true) {
  const hook = renderHook(
    (p: P) => useChoiceTravel<K>(p.selected, p.reduced ?? false, p.active ?? true),
    { initialProps: initial },
  );
  if (measure) {
    act(() => {
      for (const k of Object.keys(RECTS) as K[]) hook.result.current.onOptionLayout(k)(layoutEvent(RECTS[k]));
    });
  }
  return hook;
}

const fillRect = (t: ReturnType<typeof useChoiceTravel<K>>) => {
  const f = t.fill!;
  const [tx, ty, sx, sy] = f.transform.map((o) => valueOf(Object.values(o)[0]));
  const width = f.width * sx;
  const height = f.height * sy;
  return { x: tx + f.width / 2 - width / 2, y: ty + f.height / 2 - height / 2, width, height };
};

describe('choiceMotion — CUL-3160', () => {
  it('the settle is the fold’s spring, by way of the flight’s derivation, on the native driver', () => {
    expect(CHOICE_SPRING).toMatchObject({ ...FLIGHT_SPRING, useNativeDriver: true });
    expect(CHOICE_MOTION.settleFromScale).toBeCloseTo(0.94);
  });

  it('lays a fill of the origin’s size exactly over the target', () => {
    const t = fillTransformFor(RECTS.saw, RECTS.found);
    expect(t.scaleX).toBeCloseTo(86 / 70);
    expect(t.scaleY).toBe(1);
    // The scaled box, centred by the translate, lands on the target's rect.
    const width = RECTS.saw.width * t.scaleX;
    expect(t.translateX + RECTS.saw.width / 2 - width / 2).toBeCloseTo(RECTS.found.x);
    expect(fillTransformFor(RECTS.found, RECTS.found)).toEqual({
      translateX: RECTS.found.x, translateY: 0, scaleX: 1, scaleY: 1,
    });
  });

  it('at rest the selected option paints itself and no fill is drawn', () => {
    const { result } = mountTravel({ selected: 'saw' });
    expect(result.current.flying).toBe(false);
    expect(result.current.fill).toBeNull();
    expect(result.current.paints('saw')).toBe(true);
    expect(result.current.paints('found')).toBe(false);
  });

  it('a change flies from the painted option and hands back to the new one when it lands', () => {
    const { result, rerender } = mountTravel({ selected: 'saw' });
    rerender({ selected: 'found' });
    // The commit that shows the new value already hides both paints and shows the fill
    // exactly where the old paint was: no frame paints the new option early.
    expect(result.current.flying).toBe(true);
    expect(result.current.paints('saw')).toBe(false);
    expect(result.current.paints('found')).toBe(false);
    expect(result.current.fill).toMatchObject({ width: 70, height: 32 });
    expect(fillRect(result.current)).toEqual(RECTS.saw);

    // Four springs, the house settle, aimed so the origin-sized fill lands on `found`.
    expect(live().map((p) => p.kind)).toEqual(['spring', 'spring', 'spring', 'spring']);
    for (const p of live()) expect(p.config).toMatchObject(CHOICE_SPRING);
    const aim = fillTransformFor(RECTS.saw, RECTS.found);
    expect(live().map((p) => p.toValue)).toEqual([aim.translateX, aim.translateY, aim.scaleX, aim.scaleY]);

    // Where the springs come to rest, the fill covers `found` exactly: the hand-off swaps
    // two identical rects.
    act(() => { for (const p of live()) p.value.setValue(p.toValue); });
    expect(fillRect(result.current).x).toBeCloseTo(RECTS.found.x, 5);
    expect(fillRect(result.current).width).toBeCloseTo(RECTS.found.width, 5);
    settleAll();
    expect(result.current.flying).toBe(false);
    expect(result.current.fill).toBeNull();
    expect(result.current.paints('found')).toBe(true);
  });

  it('settles once per change: landing starts nothing more', () => {
    const { rerender } = mountTravel({ selected: 'saw' });
    rerender({ selected: 'found' });
    settleAll();
    expect(pending).toHaveLength(4);
    expect(live()).toHaveLength(0);
  });

  it('a re-tap of the selected option moves nothing', () => {
    const { result, rerender } = mountTravel({ selected: 'saw' });
    rerender({ selected: 'saw' });
    expect(result.current.flying).toBe(false);
    expect(result.current.fill).toBeNull();
    expect(pending).toHaveLength(0);
  });

  it('a tap mid-travel re-aims from where the fill is, keeps its size, and lands once', () => {
    const { result, rerender } = mountTravel({ selected: 'saw' });
    rerender({ selected: 'found' });
    // Somewhere mid-way, as the native side would report it.
    act(() => { for (const p of live()) p.value.setValue(p.toValue * 0.4); });
    const before = fillRect(result.current);
    const setValue = jest.spyOn(Animated.Value.prototype, 'setValue');

    rerender({ selected: 'other' });
    // No snap: the same fill at the same origin size, and nothing reset its values; the
    // new springs run from where the old ones were stopped.
    expect(setValue).not.toHaveBeenCalled();
    expect(result.current.flying).toBe(true);
    expect(result.current.fill).toMatchObject({ width: 70, height: 32 });
    expect(fillRect(result.current)).toEqual(before);
    for (const k of ['saw', 'found', 'other'] as K[]) expect(result.current.paints(k)).toBe(false);
    const aim = fillTransformFor(RECTS.saw, RECTS.other);
    expect(live().map((p) => p.toValue)).toEqual([aim.translateX, aim.translateY, aim.scaleX, aim.scaleY]);
    setValue.mockRestore();

    settleAll();
    expect(result.current.flying).toBe(false);
    expect(result.current.paints('other')).toBe(true);
  });

  it('a tap back to the origin mid-travel flies back rather than snapping home', () => {
    const { result, rerender } = mountTravel({ selected: 'saw' });
    rerender({ selected: 'found' });
    rerender({ selected: 'saw' });
    expect(result.current.flying).toBe(true);
    expect(result.current.paints('saw')).toBe(false);
    const aim = fillTransformFor(RECTS.saw, RECTS.saw);
    expect(live().map((p) => p.toValue)).toEqual([aim.translateX, aim.translateY, 1, 1]);
    settleAll();
    expect(result.current.paints('saw')).toBe(true);
  });

  it('is instant under Reduce Motion, from no choice, and before the options are measured', () => {
    const reduced = mountTravel({ selected: 'saw', reduced: true });
    reduced.rerender({ selected: 'found', reduced: true });
    expect(reduced.result.current.flying).toBe(false);
    expect(reduced.result.current.paints('found')).toBe(true);

    const fromNull = mountTravel({ selected: null });
    fromNull.rerender({ selected: 'found' });
    expect(fromNull.result.current.flying).toBe(false);
    expect(fromNull.result.current.paints('found')).toBe(true);

    const unmeasured = mountTravel({ selected: 'saw' }, false);
    unmeasured.rerender({ selected: 'found' });
    expect(unmeasured.result.current.flying).toBe(false);
    expect(unmeasured.result.current.paints('found')).toBe(true);
  });

  it('a blur mid-flight lands it', () => {
    const { result, rerender } = mountTravel({ selected: 'saw' });
    rerender({ selected: 'found' });
    expect(result.current.flying).toBe(true);
    rerender({ selected: 'found', active: false });
    expect(result.current.flying).toBe(false);
    expect(result.current.paints('found')).toBe(true);
  });
});

describe('useSettleIn — the chip fill settles in place', () => {
  type S = { active: boolean; reduced?: boolean };
  const mount = (initial: S) =>
    renderHook((p: S) => useSettleIn(p.active, p.reduced ?? false, true), { initialProps: initial });
  const scaleOf = (r: { current: ReturnType<typeof useSettleIn> }) => valueOf(r.current.transform[0].scale);

  it('the first render is still', () => {
    expect(valueOf(mount({ active: true }).result.current.opacity)).toBe(1);
    expect(valueOf(mount({ active: false }).result.current.opacity)).toBe(0);
  });

  it('a chip becoming selected settles from 0.94; the old one fades out', () => {
    const on = mount({ active: false });
    on.rerender({ active: true });
    expect(scaleOf(on.result)).toBeCloseTo(CHOICE_MOTION.settleFromScale);
    // There at once (the label's ink flips in the same commit); only its size settles.
    expect(valueOf(on.result.current.opacity)).toBe(1);
    expect(live().map((p) => [p.kind, p.toValue])).toEqual([['spring', 1]]);
    expect(live()[0].config).toMatchObject(CHOICE_SPRING);
    settleAll();
    expect(valueOf(on.result.current.opacity)).toBe(1);
    expect(scaleOf(on.result)).toBeCloseTo(1, 2);

    const off = mount({ active: true });
    off.rerender({ active: false });
    // The old fill fades where it is: no settle, no scale.
    expect(live().map((p) => [p.kind, p.toValue])).toEqual([['timing', 0]]);
    settleAll();
    expect(valueOf(off.result.current.opacity)).toBe(0);
    expect(scaleOf(off.result)).toBe(1);
  });

  it('is a plain swap under Reduce Motion', () => {
    const { result, rerender } = mount({ active: false, reduced: true });
    rerender({ active: true, reduced: true });
    expect(valueOf(result.current.opacity)).toBe(1);
    expect(scaleOf(result)).toBe(1);
  });
});

describe('useLineCrossfade — the line moves with the choice', () => {
  type L = { k: string; words: string; reduced?: boolean };
  const mount = (initial: L) =>
    renderHook((p: L) => useLineCrossfade(p.k, p.words, p.reduced ?? false, true), { initialProps: initial });

  it('a change of choice holds the old words while the new ones fade up over them', () => {
    const { result, rerender } = mount({ k: 'saw', words: 'Today · 2:40 PM' });
    expect(result.current.outgoing).toBeNull();
    rerender({ k: 'found', words: 'Found it by 2:40 PM' });
    expect(result.current.outgoing).toBe('Today · 2:40 PM');
    expect(valueOf(result.current.incoming)).toBe(0);
    expect(live()[0].config).toMatchObject({ duration: CHOICE_MOTION.lineMs, useNativeDriver: true });
    settleAll();
    expect(result.current.outgoing).toBeNull();
    expect(valueOf(result.current.incoming)).toBe(1);
  });

  it('a second change while the words still cross swaps at once rather than snapping', () => {
    const { result, rerender } = mount({ k: 'saw', words: 'a' });
    rerender({ k: 'found', words: 'b' });
    expect(result.current.outgoing).toBe('a');
    rerender({ k: 'saw', words: 'a' });
    expect(result.current.outgoing).toBeNull();
    expect(valueOf(result.current.incoming)).toBe(1);
  });

  it('new words with no change of choice swap at once (an edited time is not a moment)', () => {
    const { result, rerender } = mount({ k: 'saw', words: 'Today · 2:40 PM' });
    rerender({ k: 'saw', words: 'Today · 2:10 PM' });
    expect(result.current.outgoing).toBeNull();
    expect(valueOf(result.current.incoming)).toBe(1);
  });

  it('is a plain swap under Reduce Motion', () => {
    const { result, rerender } = mount({ k: 'saw', words: 'a', reduced: true });
    rerender({ k: 'found', words: 'b', reduced: true });
    expect(result.current.outgoing).toBeNull();
    expect(valueOf(result.current.incoming)).toBe(1);
  });
});
