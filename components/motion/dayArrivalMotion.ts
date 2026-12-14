// A logged row arriving in the day (Delight PR-04, CUL-3161; the delight plan's demo 3):
// the box opens, the row lands, its node lands last, and a celebrate-tone row carries a
// brief wash that fades. Home's Today card is the first caller (`dayArrival.ts` decides
// WHICH row; this is only HOW it moves).
//
// C-30: the fold's vocabulary, imported, never restated. The box is the fold's own
// `UNFOLD_LAYOUT` (one settle on iOS), configured by the host on the commit that puts the
// row in the list, so every row above and below moves in that one native transaction and
// nothing jumps. The row lands on the fold's `landDelayMs` / `landMs` / `driftPt`, the way
// an unfolded face lands. The node lands last on `FLIGHT_SPRING`, the app's settle (the
// fold's damping ratio at the fold's `openMs`). The count's digits roll on the same spring.
//
// TWO ENGINES, ONE JOB EACH (the fold's split): `LayoutAnimation` moves geometry, never a
// `create` fade; `Animated` on the native driver moves opacity, the drift, the node's scale
// and the wash.
//
// REDUCE MOTION is a crossfade in place: the row and the new count fade in over
// `durationFast`, nothing moves, no wash. The setting is read when the arrival starts.
//
// No haptic here and none may be added: the commit already buzzed, a symptom row lands on
// this, and this file drives a surface that lists a day's incidents.

import { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import { theme } from '../../constants/theme';
import { FLIGHT_SPRING } from './flightMotion';
import { FOLD_MOTION, UNFOLD_LAYOUT } from './foldMotion';

/** The commit that puts the arriving row in the list moves the day on the fold's settle. */
export const DAY_ARRIVAL_LAYOUT = UNFOLD_LAYOUT;

export const DAY_ARRIVAL_MOTION = {
  /** The row lands a beat after the box begins, the fold's face landing. */
  landDelayMs: FOLD_MOTION.landDelayMs,
  landMs: FOLD_MOTION.landMs,
  driftPt: FOLD_MOTION.driftPt,
  /** The node starts once the row has landed: it lands last. */
  beadDelayMs: FOLD_MOTION.landDelayMs + FOLD_MOTION.landMs,
  /** The wash holds until the node has landed (the settle's `openMs` after it starts),
   *  then fades over the slow beat: seen, and gone before the moment is. */
  washHoldMs: FOLD_MOTION.landDelayMs + FOLD_MOTION.landMs + FOLD_MOTION.openMs,
  washFadeMs: theme.durationSlow,
  /** Reduce Motion's crossfade. */
  fadeMs: theme.durationFast,
} as const;

/** From the box to the idle row; a host may drop the arrival once this has passed. */
export const DAY_ARRIVAL_TOTAL_MS = DAY_ARRIVAL_MOTION.washHoldMs + DAY_ARRIVAL_MOTION.washFadeMs + FOLD_MOTION.settleSlackMs;

/** A row's arrival in the day, handed down to the row that mounts with it. */
export interface RowArrival {
  /** A celebrate-tone log; a calm one (every symptom) lands with no wash. */
  wash: boolean;
  reducedMotion: boolean;
}

export interface RowArrivalValues {
  opacity: Animated.Value;
  shift: Animated.Value;
  bead: Animated.Value;
  wash: Animated.Value;
}

/**
 * The arriving row's values, started once on mount. `null` for a row that is not arriving,
 * so every other row renders exactly what it rendered before.
 */
export function useRowArrival(arrival: RowArrival | null): RowArrivalValues | null {
  // Created once, from the first render's answer: a row arrives as it mounts, and a later
  // render that drops the arrival must not reset values mid-flight.
  const ref = useRef<RowArrivalValues | null | undefined>(undefined);
  if (ref.current === undefined) {
    ref.current = arrival
      ? {
          opacity: new Animated.Value(0),
          shift: new Animated.Value(arrival.reducedMotion ? 0 : -DAY_ARRIVAL_MOTION.driftPt),
          bead: new Animated.Value(arrival.reducedMotion ? 1 : 0),
          wash: new Animated.Value(arrival.wash && !arrival.reducedMotion ? 1 : 0),
        }
      : null;
  }
  const values = ref.current;
  const start = useRef(arrival).current;

  useEffect(() => {
    if (!values || !start) return;
    const anim = start.reducedMotion
      ? Animated.timing(values.opacity, {
          toValue: 1,
          duration: DAY_ARRIVAL_MOTION.fadeMs,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        })
      : Animated.parallel([
          Animated.timing(values.opacity, {
            toValue: 1,
            duration: DAY_ARRIVAL_MOTION.landMs,
            delay: DAY_ARRIVAL_MOTION.landDelayMs,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(values.shift, {
            toValue: 0,
            duration: DAY_ARRIVAL_MOTION.landMs,
            delay: DAY_ARRIVAL_MOTION.landDelayMs,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.sequence([
            Animated.delay(DAY_ARRIVAL_MOTION.beadDelayMs),
            Animated.spring(values.bead, { toValue: 1, useNativeDriver: true, ...FLIGHT_SPRING }),
          ]),
          Animated.sequence([
            Animated.delay(DAY_ARRIVAL_MOTION.washHoldMs),
            Animated.timing(values.wash, {
              toValue: 0,
              duration: DAY_ARRIVAL_MOTION.washFadeMs,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
          ]),
        ]);
    anim.start(() => {
      // Pinned at rest whatever ended it: a native-driver animation never writes its end
      // back to JS, and a row cut mid-arrival (a blur, an unmount) must not stay half-drawn.
      values.opacity.setValue(1);
      values.shift.setValue(0);
      values.bead.setValue(1);
      values.wash.setValue(0);
    });
    return () => anim.stop();
  }, [values, start]);

  return values;
}

/**
 * The count's roll: the old number leaves upward as the new one rises into its place, on
 * the app's settle; under Reduce Motion the new number fades in where it stands.
 * `progress` runs 0 → 1.
 */
export function startCountRoll(progress: Animated.Value, reducedMotion: boolean): Animated.CompositeAnimation {
  progress.setValue(0);
  const anim = reducedMotion
    ? Animated.timing(progress, {
        toValue: 1,
        duration: DAY_ARRIVAL_MOTION.fadeMs,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      })
    : Animated.spring(progress, { toValue: 1, useNativeDriver: true, ...FLIGHT_SPRING });
  anim.start(() => progress.setValue(1));
  return anim;
}
