// The choice travels (CUL-3160, Delight PR-2; the plan page's demo 1). Picking an option
// in a small closed set moves its selected fill to the choice with the house settle,
// instead of the highlight blinking from one option to the other.
//
// THREE MOVES, ONE PHYSICS.
//   Travel     a fixed row of options (`SegmentedControl`, Saw it / Found it): one fill
//              leaves the option that was selected and springs to the measured rect of
//              the new one. A tap mid-travel re-aims the running springs, which start
//              from where the fill IS on the native side, so a retarget never snaps.
//   Settle in  wrapping chips (`ChipGroup`): travelling across rows would read as noise,
//              so the new chip's fill settles in place (0.94 → 1) while the old one fades.
//   The line   the confirm sheet's time line crossfades in the same beat as the fill.
//
// THE SETTLE IS THE FOLD'S. `FLIGHT_SPRING` is the fold's unfold spring (damping ratio
// 0.7, the 2 % settle at `FOLD_MOTION.openMs`) restated once for `Animated` on the
// native driver; `sheetMotion` takes it from the same place (C-30: lift, never restate).
// When the tab bar's `tabMotion.ts` (CUL-2253) lands with its own settle, both moves
// should read from one module; until then this is the one source.
//
// HAND-OFF, NOT A PERMANENT FILL. At rest every option paints itself exactly as it did
// before this module existed, so a screen that never changes its choice renders the
// same pixels, a `null` value paints nothing, and no first-frame measurement is needed
// to show what is selected. The travelling fill exists only during a flight: it appears
// exactly over the option that was painted (scale 1, same rect, one commit with that
// option's paint going away) and hands back to the new option's own paint the commit it
// lands, again exactly over it. Each hand-off swaps two identical rects, so a frame of
// skew between the commit and the native values shows nothing.
//
// The fill is laid out at the ORIGIN's size for the whole flight and reaches a target of
// another width by `scaleX` (Saw it is narrower than Found it). Heights in these rows are
// one height, so `scaleY` stays 1 in practice; it is driven anyway so a stacked control
// whose segments differ cannot leave the fill short.
//
// Reduce Motion, an unmeasured option, or no previous choice: the swap is instant (the
// content is already on screen, so the still frame is the end state). A blur mid-flight
// lands it at once (the fold's rule: a moment cut short is worse than one missed).
//
// NO HAPTIC HERE. The selection tick belongs to the component that owns the choice
// (`selectChip()` on a change, never on a re-tap); this module also drives `ChipGroup`,
// which renders on safety surfaces (`MonthInstrument`), and must stay silent.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, type LayoutChangeEvent } from 'react-native';
import { FLIGHT_SPRING } from './flightMotion';
import { FOLD_MOTION } from './foldMotion';
import { theme } from '../../constants/theme';

/** The settle, on the native driver. */
export const CHOICE_SPRING = {
  ...FLIGHT_SPRING,
  useNativeDriver: true,
  // Sub-pixel on a point value; the scale's rest is a proportion, so it is judged as
  // finely. Arrival is declared once both are inside these.
  restDisplacementThreshold: 0.01,
  restSpeedThreshold: 0.01,
} as const;

export const CHOICE_MOTION = {
  /** The chip fill's start scale when it settles in place. */
  settleFromScale: 0.94,
  /** The old chip's fill fading out, and the new one's fade up beside its settle. */
  fadeMs: theme.durationFast,
  /** The time line's crossfade: the fill's own beat, so the words land as it does. */
  lineMs: FOLD_MOTION.leaveMs,
} as const;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Track<K extends string> {
  /** The value the host is showing. */
  selected: K | null;
  /** A fill is in flight from `origin` toward `selected`. */
  flying: boolean;
  /** The option whose paint the fill left; its rect is the fill's laid-out size. */
  origin: K | null;
}

/** The transform that lays a fill of `base`'s size exactly over `target`. Exposed for
 *  the tests: translate moves the centre, scale is about the centre. */
export function fillTransformFor(base: Rect, target: Rect) {
  return {
    translateX: target.x + target.width / 2 - base.width / 2,
    translateY: target.y + target.height / 2 - base.height / 2,
    scaleX: base.width > 0 ? target.width / base.width : 1,
    scaleY: base.height > 0 ? target.height / base.height : 1,
  };
}

export interface ChoiceTravel<K extends string> {
  /** True while the fill is travelling: no option paints itself. */
  flying: boolean;
  /** Whether `key` should draw its own selected paint this render. */
  paints: (key: K) => boolean;
  /** Attach to each option, in the same parent the fill renders in. */
  onOptionLayout: (key: K) => (e: LayoutChangeEvent) => void;
  /** The fill's size and transform while flying; null when nothing should be drawn. */
  fill: null | {
    width: number;
    height: number;
    transform: [
      { translateX: Animated.Value },
      { translateY: Animated.Value },
      { scaleX: Animated.Value },
      { scaleY: Animated.Value },
    ];
  };
}

/**
 * The travelling fill. `selected` is the host's value; `reducedMotion` and `appActive`
 * are the house reads (`useReducedMotion`, `useAppActive`), passed in so the hook stays
 * a pure function of its inputs under test.
 */
export function useChoiceTravel<K extends string>(
  selected: K | null,
  reducedMotion: boolean,
  appActive: boolean,
): ChoiceTravel<K> {
  const layouts = useRef(new Map<K, Rect>()).current;
  const values = useRef({
    tx: new Animated.Value(0),
    ty: new Animated.Value(0),
    sx: new Animated.Value(1),
    sy: new Animated.Value(1),
  }).current;
  const running = useRef<Animated.CompositeAnimation | null>(null);

  const [track, setTrack] = useState<Track<K>>({ selected, flying: false, origin: selected });

  // A change of value is folded into the track DURING render (React's "adjust state when
  // a prop changes"), so the very commit that shows the new value already hides both
  // options' paint and shows the fill over the old one. An effect would let one commit
  // paint the new option before the fill took over: the snap this module exists to stop.
  let current = track;
  if (track.selected !== selected) {
    const from = track.flying ? track.origin : track.selected;
    const canTravel =
      !reducedMotion &&
      appActive &&
      selected !== null &&
      from !== null &&
      layouts.has(from) &&
      layouts.has(selected);
    current = canTravel
      ? { selected, flying: true, origin: from }
      : { selected, flying: false, origin: selected };
    setTrack(current);
  }

  // Rest: the fill's values sit exactly over the painted option at scale 1, so the next
  // flight can show it without a first-frame setValue. Set only while the fill is not
  // drawn, so nothing on screen reads them.
  const restOver = useCallback(
    (key: K | null) => {
      const r = key === null ? undefined : layouts.get(key);
      if (!r) return;
      values.tx.setValue(r.x);
      values.ty.setValue(r.y);
      values.sx.setValue(1);
      values.sy.setValue(1);
    },
    [layouts, values],
  );

  const land = useCallback(() => {
    running.current?.stop();
    running.current = null;
    setTrack((t) => (t.flying ? { selected: t.selected, flying: false, origin: t.selected } : t));
  }, []);

  useEffect(() => {
    if (!current.flying) {
      running.current?.stop();
      running.current = null;
      restOver(current.selected);
      return;
    }
    const base = current.origin === null ? undefined : layouts.get(current.origin);
    const target = current.selected === null ? undefined : layouts.get(current.selected);
    if (!base || !target) {
      land();
      return;
    }
    // Re-aiming: the springs below start from each value's current native position.
    running.current?.stop();
    const to = fillTransformFor(base, target);
    const flight = Animated.parallel([
      Animated.spring(values.tx, { ...CHOICE_SPRING, toValue: to.translateX }),
      Animated.spring(values.ty, { ...CHOICE_SPRING, toValue: to.translateY }),
      Animated.spring(values.sx, { ...CHOICE_SPRING, toValue: to.scaleX }),
      Animated.spring(values.sy, { ...CHOICE_SPRING, toValue: to.scaleY }),
    ]);
    running.current = flight;
    flight.start(({ finished }) => {
      // `finished: false` is a stop (retarget, blur, unmount): whoever stopped it owns
      // the end state.
      if (!finished || running.current !== flight) return;
      running.current = null;
      setTrack((t) =>
        t.flying && t.selected === current.selected
          ? { selected: t.selected, flying: false, origin: t.selected }
          : t,
      );
    });
  }, [current.flying, current.origin, current.selected, layouts, values, restOver, land]);

  // A blur, or Reduce Motion switched on mid-flight, lands it.
  useEffect(() => {
    if (current.flying && (!appActive || reducedMotion)) land();
  }, [appActive, reducedMotion, current.flying, land]);

  useEffect(() => () => running.current?.stop(), []);

  const onOptionLayout = useCallback(
    (key: K) => (e: LayoutChangeEvent) => {
      const { x, y, width, height } = e.nativeEvent.layout;
      layouts.set(key, { x, y, width, height });
      // The painted option moved or resized (rotation, text size): keep the fill's rest
      // over it. Never touch the values mid-flight; the next retarget reads the new rect.
      if (!running.current && key === current.selected) restOver(key);
    },
    [layouts, restOver, current.selected],
  );

  const base = current.flying && current.origin !== null ? layouts.get(current.origin) : undefined;
  return {
    flying: current.flying,
    paints: (key: K) => !current.flying && key === current.selected,
    onOptionLayout,
    fill: base
      ? {
          width: base.width,
          height: base.height,
          transform: [
            { translateX: values.tx },
            { translateY: values.ty },
            { scaleX: values.sx },
            { scaleY: values.sy },
          ],
        }
      : null,
  };
}

/**
 * A chip's fill settling in place (`ChipGroup`). Returns the fill layer's opacity and
 * scale: on becoming active it is there at once and settles 0.94 → 1; on going inactive
 * it fades out where it is. The first render, Reduce Motion and a blur are still.
 */
export function useSettleIn(active: boolean, reducedMotion: boolean, appActive: boolean) {
  const opacity = useRef(new Animated.Value(active ? 1 : 0)).current;
  const scale = useRef(new Animated.Value(1)).current;
  // The value last acted on, so a re-run of the effect with no change (Strict Mode's
  // double mount) moves nothing.
  const prev = useRef(active);

  useEffect(() => {
    if (prev.current === active) return;
    prev.current = active;
    opacity.stopAnimation();
    scale.stopAnimation();
    if (reducedMotion || !appActive) {
      opacity.setValue(active ? 1 : 0);
      scale.setValue(1);
      return;
    }
    const fade = Animated.timing(opacity, {
      toValue: active ? 1 : 0,
      duration: CHOICE_MOTION.fadeMs,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    });
    if (!active) {
      fade.start();
      return;
    }
    // The new fill is at full at once and only its size settles: the label's ink flips
    // in this same commit, and a fill fading up under it would show on-dark words on the
    // white ground for the length of the fade (the `filled` variant).
    opacity.setValue(1);
    scale.setValue(CHOICE_MOTION.settleFromScale);
    Animated.spring(scale, { ...CHOICE_SPRING, toValue: 1 }).start();
    // `reducedMotion` / `appActive` are read at the change, never a trigger of their own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => () => {
    opacity.stopAnimation();
    scale.stopAnimation();
  }, [opacity, scale]);

  return { opacity, transform: [{ scale }] };
}

interface Line<C> {
  key: string;
  /** The words leaving, held while they fade; null when nothing is crossing. */
  outgoing: C | null;
  /** The incoming words' opacity. A fresh value per change, born at its start (0, or 1
   *  when the swap is instant), so the first frame of new words is never at full. */
  incoming: Animated.Value;
}

/**
 * A line of words that changes WITH a choice (the confirm sheet's time line). `key` is
 * the choice; `content` is what the line says now. On a change of `key` the outgoing
 * words are held and fade out under the incoming ones fading up, in the fill's beat. A
 * change of words without a change of choice (the owner edited the time) is not a
 * moment and swaps at once.
 */
export function useLineCrossfade<C>(key: string, content: C, reducedMotion: boolean, appActive: boolean) {
  const [line, setLine] = useState<Line<C>>(() => ({ key, outgoing: null, incoming: new Animated.Value(1) }));
  // The words last COMMITTED, so a change reads what was on screen, never a render that
  // React threw away.
  const committed = useRef(content);
  useEffect(() => {
    committed.current = content;
  });

  let current = line;
  if (line.key !== key) {
    // A second change while words are still crossing swaps at once: crossing from words
    // that are themselves half-faded would snap one of the two layers.
    const still = reducedMotion || !appActive || line.outgoing !== null;
    current = {
      key,
      outgoing: still ? null : committed.current,
      incoming: new Animated.Value(still ? 1 : 0),
    };
    setLine(current);
  }

  useEffect(() => {
    if (current.outgoing === null) return;
    const fade = Animated.timing(current.incoming, {
      toValue: 1,
      duration: CHOICE_MOTION.lineMs,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: true,
    });
    fade.start(({ finished }) => {
      if (finished) setLine((l) => (l.incoming === current.incoming ? { ...l, outgoing: null } : l));
    });
    return () => fade.stop();
  }, [current.incoming, current.outgoing]);

  // A blur mid-crossfade lands it.
  useEffect(() => {
    if (appActive || current.outgoing === null) return;
    current.incoming.setValue(1);
    setLine((l) => ({ ...l, outgoing: null }));
  }, [appActive, current.incoming, current.outgoing]);

  const outgoingOpacity = useMemo(
    () => current.incoming.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
    [current.incoming],
  );
  return {
    incoming: current.incoming,
    /** The outgoing words' opacity: the incoming's complement, so the two cross. */
    outgoingOpacity,
    outgoing: current.outgoing,
  };
}
