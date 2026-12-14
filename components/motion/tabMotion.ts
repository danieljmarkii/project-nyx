// The tab bar's motion (CUL-2253, PR-1 of the tab bar motion; PM ruling R-1 on CUL-2251,
// option 3). Design authority: `docs/culprit-tab-bar-motion-mockups.html` round 2, §03.
//
// WHAT MOVES. One dot for the whole bar. A tap on a tab that is not the one you are on
// springs it from where it is to the tab you chose, and it lands with one settle. Nothing
// else in the bar moves here; the glyphs answering is PR-2 (CUL-2254), which imports the
// spring from this file rather than restating it (C-30).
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

import { useCallback, useEffect, useRef } from 'react';
import { Animated } from 'react-native';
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
        // The rest pins the pose: a native-driver value never writes its end back to JS,
        // and the next `place` or the effect below reads it.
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
