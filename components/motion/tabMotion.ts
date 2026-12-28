// The tab bar's motion (CUL-2253, PR-1 of the tab bar motion; PM ruling R-1 on CUL-2251,
// option 3). Design authority: `docs/culprit-tab-bar-motion-mockups.html` round 2, §03.
//
// WHAT MOVES. One dot for the whole bar. A tap on a tab that is not the one you are on
// springs it from where it is to the tab you chose, and it lands with one settle. Nothing
// else in the bar moves here; the glyphs answering is PR-2 (CUL-2254), which imports the
// spring from this file rather than restating it (C-30).
//
// THE GLYPHS ANSWER (CUL-2254, PR-2), further down: `useTabGestures`.
//
// THE SPRING IS THE APP'S SETTLE, at a tab's scale. The fold's damping ratio, 0.7, is
// imported (C-34: same value, same question, "one overshoot, never a second bounce").
// The natural frequency is the mock's own (ωn 18, stiffness 324 / damping 25.2 at mass 1):
// a tab is a fraction of a flight's travel, and at the flight's 370ms settle the dot
// would trail the tap. Derived, never typed: the test pins the numbers the mock names.
//
// THE RULES (mock §03, rules 1 to 8).
//   1. Only a tap that changes the tab plays. `travel` is called from the bar's own
//      `onPress` when the tab is not focused and the press was not prevented, never from
//      a change in `state.index`. A deep link, a widget link, the recovery redirect: the
//      index changes with no tap, and the dot is PLACED, not flown.
//   2. A second tap on the tab you are on plays nothing. `travel` to the tab the dot is
//      already heading for is a no-op, whatever the caller forgot to check.
//   3. A tap mid-slide springs from wherever the dot is. `stop()` leaves the value where
//      the spring had it, and the next spring starts there: never a snap to a centre.
//   4. The app leaves mid-slide: the dot jumps to its end (the fold's blur rule).
//   5. A layout change (fold, unfold, rotation, rail ↔ bar) places the dot under the
//      focused tab without animating it.
//   6. Silent: this file and the bar never import `lib/haptics.ts`.
//   7. Reduce Motion: the dot jumps. Read at the tap (`reducedMotionNow()`, C-43), so a
//      setting flipped while the app is open is right on the next tap.
//   8. Never a loop: one spring per tap, and it stops.
//
// A pet switch changes no index and no step, so it can never move the dot.

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, type EasingFunction } from 'react-native';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import { FLIGHT_MOTION } from './flightMotion';

export const TAB_MOTION = {
  /** The fold's damping ratio: one overshoot of about 5%, never a second bounce. */
  dampingRatio: FLIGHT_MOTION.dampingRatio,
  /** The mock's natural frequency (rad/s): about 460ms from tap to rest across a tab. */
  omegaN: 18,
  /** Where the spring declares itself arrived: sub-pixel, the flight's thresholds. */
  restPt: FLIGHT_MOTION.restPt,
  restPtPerS: FLIGHT_MOTION.restPtPerS,
} as const;

/** The one settle at a tab's scale: stiffness ωn², damping 2·ζ·ωn, mass 1. */
export const TAB_SPRING = {
  stiffness: TAB_MOTION.omegaN * TAB_MOTION.omegaN,
  damping: 2 * TAB_MOTION.dampingRatio * TAB_MOTION.omegaN,
  mass: 1,
} as const;

interface Params {
  /** The FACT (C-30): the focused tab's index. */
  index: number;
  /** One tab's length along the bar: a tab's width on the bottom row, its height on the rail. */
  stepPt: number;
  appActive: boolean;
}

export interface TabDot {
  /** Drives the dot's `translateX` (bar) or `translateY` (rail), from the first tab. */
  offset: Animated.Value;
  /** The bar's tap: spring the dot to tab `to`. A no-op when it is already headed there. */
  travel: (to: number) => void;
}

export function useTabDot({ index, stepPt, appActive }: Params): TabDot {
  const offset = useRef(new Animated.Value(index * stepPt)).current;
  // The tab the dot is at or heading for. Rule 2 keys on this, not on the focused index,
  // so a second tap mid-slide is a no-op too.
  const target = useRef(index);
  const running = useRef<Animated.CompositeAnimation | null>(null);
  const step = useRef(stepPt);
  step.current = stepPt;
  const focused = useRef(index);
  focused.current = index;

  // Cleared BEFORE the stop, so the stopped spring's callback knows it is not current.
  const halt = useCallback(() => {
    const anim = running.current;
    running.current = null;
    anim?.stop();
  }, []);

  const place = useCallback(
    (to: number) => {
      halt();
      target.current = to;
      offset.setValue(to * step.current);
    },
    [offset, halt],
  );

  const travel = useCallback(
    (to: number) => {
      if (to === target.current) return;
      if (reducedMotionNow()) {
        place(to);
        return;
      }
      // Stopping leaves the value where the spring had it, and a native spring starts
      // from the node's current value, so the next one leaves from there (rule 3).
      halt();
      target.current = to;
      const anim = Animated.spring(offset, {
        ...TAB_SPRING,
        toValue: to * step.current,
        useNativeDriver: true,
        restDisplacementThreshold: TAB_MOTION.restPt,
        restSpeedThreshold: TAB_MOTION.restPtPerS,
      });
      running.current = anim;
      anim.start(({ finished }) => {
        if (running.current !== anim) return;
        running.current = null;
        if (!finished) return;
        // The rest pins the pose, so JS and the native node agree on where the dot is
        // whatever the platform wrote back (the flight's rule).
        offset.setValue(to * step.current);
        // The tap was answered with a slide, but the navigation it asked for never landed
        // (a screen prevented it late, or the router refused): the dot goes back under
        // the tab that is focused, because the dot must never name a tab you are not on.
        if (focused.current !== target.current) place(focused.current);
      });
    },
    [offset, place, halt],
  );

  // Rules 1 and 5: an index or a step that a tap did not move is PLACED. When the index
  // arrives at the tab a slide is already heading for, the slide is that tap's and keeps
  // going; a step change always places, since the old spring's destination is stale.
  const lastStep = useRef(stepPt);
  useEffect(() => {
    const stepChanged = lastStep.current !== stepPt;
    lastStep.current = stepPt;
    if (!stepChanged && index === target.current) {
      if (!running.current) offset.setValue(index * stepPt);
      return;
    }
    place(index);
  }, [index, stepPt, offset, place]);

  // Rule 4: a blur mid-slide finishes, never pauses.
  useEffect(() => {
    if (!appActive && running.current) place(target.current);
  }, [appActive, place]);

  useEffect(() => halt, [halt]);

  return { offset, travel };
}

// ─── Each glyph answers the tap (CUL-2254, PR-2 of the tab bar motion) ──────────────────
//
// Design authority: the same mock, §03 rows three to six ("What the build types in").
// One gesture per tab, each playing once on the tab you tapped:
//
//   Home     the house settles: a squash and a recoil about its base (y 20 of 24).
//   History  the clock runs back an hour: the minute hand alone turns −360° on a spring
//            about the centre; the face and the hour hand hold.
//   Foods    the bowl is set down: it lifts 3 units and lands, and the mat spreads as it
//            lands, about the mat's own line (y 17.5 of 24).
//   Record   (CUL-3329, History's tab where the `record` switch is on; the Record mock's
//            `gesture('thread')`) the thread draws down from its top (y 5 of 24), and the
//            three entries drop 4 units onto it, one after the next, on the dot's own spring.
//   Pet      the ring draws in from twelve o'clock (an SVG stroke, so the JS driver), and
//            the avatar nods up from 0.88 on the dot's own spring.
//
// The rules are the dot's (rules 1 to 8 above), applied to every part:
//   1, 2. `play` is called from the bar's tap, beside `travel`, and is a no-op for the tab
//         the bar is already on or heading for. An index no tap moved plays nothing.
//   3.    A tap mid-gesture jumps every running part to its end, then the new one starts.
//   4.    The app leaving mid-gesture jumps everything to its end.
//   6.    Silent. 7. Reduce Motion, read at the tap: nothing starts, every part is at rest.
//   8.    Each part plays once and stops.
//
// THE NUMBERS. Each timed gesture is its total and the mock's keyframe offsets, the
// mock's own notation (`offset: 0.22` …), so a beat is derived, never typed: the house's
// 97 / 132 / 114 / 97 ms are 440 × those fractions. The springs are the fold's damping
// ratio at the mock's frequencies, derived like the dot's.

/** The gestures, one per tab (History's tab plays `record` where it is Record). */
export type TabGesture = 'home' | 'history' | 'record' | 'foods' | 'pet';

/** One segment of a timed gesture: where it ends (a fraction of the total), the value
 *  it ends on, and the curve that takes it there (the mock's per-keyframe easing). */
export interface Beat {
  at: number;
  to: number;
  easing: EasingFunction;
}

// CSS's named curves, which the mock's keyframes use.
const CSS_EASE_OUT = Easing.bezier(0, 0, 0.58, 1);
const CSS_EASE_IN_OUT = Easing.bezier(0.42, 0, 0.58, 1);

/** The glyph's drawing box: a 24-unit viewBox (`GlyphSvg`). */
export const GLYPH_UNITS = 24;

const pct = (units: number) => `${(units / GLYPH_UNITS) * 100}%`;

export const TAB_GESTURE = {
  /** Home: the whole gesture, from the tap to rest. */
  houseMs: 440,
  /** The squash, the recoil, the trace of a second, then rest (scaleX, scaleY). */
  houseX: [
    { at: 0.22, to: 1.06, easing: CSS_EASE_OUT },
    { at: 0.52, to: 0.985, easing: CSS_EASE_IN_OUT },
    { at: 0.78, to: 1.004, easing: CSS_EASE_IN_OUT },
    { at: 1, to: 1, easing: CSS_EASE_OUT },
  ] as readonly Beat[],
  houseY: [
    { at: 0.22, to: 0.88, easing: CSS_EASE_OUT },
    { at: 0.52, to: 1.035, easing: CSS_EASE_IN_OUT },
    { at: 0.78, to: 0.996, easing: CSS_EASE_IN_OUT },
    { at: 1, to: 1, easing: CSS_EASE_OUT },
  ] as readonly Beat[],
  /** The house squashes about its base: y 20 of the 24 box. */
  houseOrigin: `50% ${pct(20)}`,

  /** History: the minute hand turns back a full hour, in degrees. */
  minuteTurnDeg: -360,
  /** The minute hand's frequency (rad/s): about 16° past, then home, in ≈620ms. */
  minuteOmegaN: 14,

  /** Record: the thread draws down over this, on the mock's curve. */
  threadMs: 300,
  threadEasing: Easing.bezier(0.2, 0.7, 0.2, 1),
  /** The thread draws from its own top: y 5 of the 24 box. */
  threadOrigin: `50% ${pct(5)}`,
  /** Each entry starts this far above its place, in viewBox units, unseen. */
  entryFromUnits: -4,
  /** The first entry's wait, and each next one's behind it. */
  entryDelayMs: 60,
  entryStaggerMs: 90,

  /** Foods: the bowl and the mat share one clock, from the tap to rest. */
  setDownMs: 460,
  /** The bowl's translateY, in viewBox units: up, land a touch low, settle. */
  bowl: [
    { at: 0.3, to: -3, easing: Easing.out(Easing.cubic) },
    { at: 0.6, to: 0.5, easing: Easing.in(Easing.quad) },
    { at: 0.8, to: -0.2, easing: CSS_EASE_OUT },
    { at: 1, to: 0, easing: CSS_EASE_IN_OUT },
  ] as readonly Beat[],
  /** The mat's scaleX: it holds until the bowl lands, spreads, and closes. */
  mat: [
    { at: 0.56, to: 1, easing: Easing.linear },
    { at: 0.68, to: 1.3, easing: CSS_EASE_OUT },
    { at: 1, to: 1, easing: CSS_EASE_IN_OUT },
  ] as readonly Beat[],
  /** The mat spreads about its own line: y 17.5 of the 24 box. */
  matOrigin: `50% ${pct(17.5)}`,

  /** Pet: the ring draws in over this, on the mock's curve. */
  ringMs: 380,
  ringEasing: Easing.bezier(0.2, 0.7, 0.2, 1),
  /** The avatar nods up from this scale, on the dot's spring. */
  avatarFromScale: 0.88,
} as const;

/** The minute hand's spring: stiffness ωn², damping 2·ζ·ωn, mass 1 (196 / 19.6). */
export const MINUTE_SPRING = {
  stiffness: TAB_GESTURE.minuteOmegaN * TAB_GESTURE.minuteOmegaN,
  damping: 2 * TAB_MOTION.dampingRatio * TAB_GESTURE.minuteOmegaN,
  mass: 1,
} as const;

/** The animated values a glyph reads. Every one is at rest (its end state) unless a
 *  gesture is running: identity transforms, the ring fully drawn. */
export interface TabGestureValues {
  houseX: Animated.Value;
  houseY: Animated.Value;
  /** The minute hand's rotation, in degrees. */
  minuteDeg: Animated.Value;
  /** How much of Record's thread is drawn, from its top: its scaleY. */
  threadY: Animated.Value;
  /** Each of Record's entries on its way to its place, newest first: 0 above it and
   *  unseen, 1 in place. The spring runs a touch past 1. */
  entry1: Animated.Value;
  entry2: Animated.Value;
  entry3: Animated.Value;
  /** The bowl's translateY, in viewBox units (the glyph scales it to points). */
  bowlUnits: Animated.Value;
  matX: Animated.Value;
  /** How much of the ring is still to draw: 1 none drawn, 0 the full ring. JS driver. */
  ringUndrawn: Animated.Value;
  avatarScale: Animated.Value;
}

/** The value each part rests on. */
const REST: Record<keyof TabGestureValues, number> = {
  houseX: 1,
  houseY: 1,
  minuteDeg: 0,
  threadY: 1,
  entry1: 1,
  entry2: 1,
  entry3: 1,
  bowlUnits: 0,
  matX: 1,
  ringUndrawn: 0,
  avatarScale: 1,
};

/** A timed gesture as one sequence: each beat runs from the previous one's end. */
export function beatSequence(
  value: Animated.Value,
  beats: readonly Beat[],
  totalMs: number,
): Animated.CompositeAnimation {
  let from = 0;
  return Animated.sequence(
    beats.map((b) => {
      const anim = Animated.timing(value, {
        toValue: b.to,
        duration: totalMs * (b.at - from),
        easing: b.easing,
        useNativeDriver: true,
      });
      from = b.at;
      return anim;
    }),
  );
}

interface GestureParams {
  /** The FACT (C-30): the focused tab's index. */
  index: number;
  appActive: boolean;
}

export interface TabGestures {
  values: TabGestureValues;
  /** The bar's tap on tab `to`: play its gesture. A no-op for the tab already chosen. */
  play: (to: number, gesture: TabGesture | undefined) => void;
}

export function useTabGestures({ index, appActive }: GestureParams): TabGestures {
  const values = useMemo<TabGestureValues>(
    () => ({
      houseX: new Animated.Value(REST.houseX),
      houseY: new Animated.Value(REST.houseY),
      minuteDeg: new Animated.Value(REST.minuteDeg),
      threadY: new Animated.Value(REST.threadY),
      entry1: new Animated.Value(REST.entry1),
      entry2: new Animated.Value(REST.entry2),
      entry3: new Animated.Value(REST.entry3),
      bowlUnits: new Animated.Value(REST.bowlUnits),
      matX: new Animated.Value(REST.matX),
      ringUndrawn: new Animated.Value(REST.ringUndrawn),
      avatarScale: new Animated.Value(REST.avatarScale),
    }),
    [],
  );
  const running = useRef<Animated.CompositeAnimation | null>(null);
  // The tab the bar is on or heading for (the dot's rule 2, keyed the same way).
  const target = useRef(index);
  const focused = useRef(index);
  focused.current = index;

  // Rules 3, 4, 7: every part to its end. Cleared before the stop, so a stopped
  // gesture's callback knows it is not current.
  const settle = useCallback(() => {
    const anim = running.current;
    running.current = null;
    anim?.stop();
    (Object.keys(REST) as (keyof TabGestureValues)[]).forEach((k) => values[k].setValue(REST[k]));
  }, [values]);

  const play = useCallback(
    (to: number, gesture: TabGesture | undefined) => {
      // Heading there already, unless nothing runs and focus never arrived (a tap whose
      // navigation was refused): then this tap is a real change.
      if (to === target.current && (running.current !== null || focused.current === to)) return;
      target.current = to;
      settle();
      if (!gesture || reducedMotionNow()) return;
      let anim: Animated.CompositeAnimation;
      switch (gesture) {
        case 'home':
          anim = Animated.parallel([
            beatSequence(values.houseX, TAB_GESTURE.houseX, TAB_GESTURE.houseMs),
            beatSequence(values.houseY, TAB_GESTURE.houseY, TAB_GESTURE.houseMs),
          ]);
          break;
        case 'history':
          anim = Animated.spring(values.minuteDeg, {
            ...MINUTE_SPRING,
            toValue: TAB_GESTURE.minuteTurnDeg,
            useNativeDriver: true,
          });
          break;
        case 'record': {
          const entries = [values.entry1, values.entry2, values.entry3];
          values.threadY.setValue(0);
          entries.forEach((entry) => entry.setValue(0));
          anim = Animated.parallel([
            Animated.timing(values.threadY, {
              toValue: 1,
              duration: TAB_GESTURE.threadMs,
              easing: TAB_GESTURE.threadEasing,
              useNativeDriver: true,
            }),
            ...entries.map((entry, i) =>
              Animated.spring(entry, {
                ...TAB_SPRING,
                toValue: 1,
                delay: TAB_GESTURE.entryDelayMs + i * TAB_GESTURE.entryStaggerMs,
                useNativeDriver: true,
              }),
            ),
          ]);
          break;
        }
        case 'foods':
          anim = Animated.parallel([
            beatSequence(values.bowlUnits, TAB_GESTURE.bowl, TAB_GESTURE.setDownMs),
            beatSequence(values.matX, TAB_GESTURE.mat, TAB_GESTURE.setDownMs),
          ]);
          break;
        case 'pet':
          values.ringUndrawn.setValue(1);
          values.avatarScale.setValue(TAB_GESTURE.avatarFromScale);
          anim = Animated.parallel([
            // An SVG prop cannot ride the native driver.
            Animated.timing(values.ringUndrawn, {
              toValue: 0,
              duration: TAB_GESTURE.ringMs,
              easing: TAB_GESTURE.ringEasing,
              useNativeDriver: false,
            }),
            Animated.spring(values.avatarScale, {
              ...TAB_SPRING,
              toValue: 1,
              useNativeDriver: true,
            }),
          ]);
          break;
      }
      running.current = anim;
      anim.start(({ finished }) => {
        if (running.current !== anim) return;
        running.current = null;
        // −360° is where the hand began; the rest pins every part, so JS and the native
        // nodes agree whatever the platform wrote back.
        if (finished) settle();
        // The tap's navigation never landed: the next tap on that tab is a real change.
        if (focused.current !== target.current) target.current = focused.current;
      });
    },
    [values, settle],
  );

  // Rule 1: an index no tap moved plays nothing; it only re-keys the target. The tap's
  // own index arriving is already the target, so its gesture keeps going.
  useEffect(() => {
    if (index !== target.current) {
      target.current = index;
      settle();
    }
  }, [index, settle]);

  // Rule 4: a blur mid-gesture finishes, never pauses.
  useEffect(() => {
    if (!appActive && running.current) settle();
  }, [appActive, settle]);

  useEffect(
    () => () => {
      const anim = running.current;
      running.current = null;
      anim?.stop();
    },
    [],
  );

  return { values, play };
}
