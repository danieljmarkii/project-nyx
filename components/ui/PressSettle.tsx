import { useCallback, useEffect, useRef } from 'react';
import { Animated, TouchableOpacity, type GestureResponderEvent, type TouchableOpacityProps } from 'react-native';
import { PILL_PRESS_SCALE, PRESS_IN_SPRING, PRESS_OUT_SPRING } from '../motion/pressMotion';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { reducedMotionNow } from '../../store/reducedMotionStore';

// The press settle on a commit control (CUL-3159, Delight PR-01). A drop-in
// `TouchableOpacity`: the control sinks to `PILL_PRESS_SCALE` on touch-down and springs
// back on release, on the FAB's springs (`motion/pressMotion.ts`), native driver, a
// transform only, so it moves no geometry and never widens or shrinks a hit area (C-5).
// It keeps the opacity dim it always had; the settle rides on top.
//
// COMMIT CONTROLS ONLY (D1, 2026-12-11): a save, a log, a tile that writes. Never a list
// row, a link or every touchable. `settle={false}` hands a caller today's plain dim for
// a state that is not a commit (a tile in select mode, a text-only button).
//
// NO HAPTIC. A press is not a commit; the commit's own haptic fires where it always did.
//
// REDUCE MOTION applies no transform and starts no spring: the dim alone, today's
// control. The handlers read the setting at the press too (C-43), so a
// setting flipped while the control is mounted never starts a spring.
//
// Press-in clamps overshoot: the AC asks that the press never sink past its rest. The
// release keeps the FAB's underdamped spring, the one beat of weight the press is allowed.

const AnimatedTouchable = Animated.createAnimatedComponent(TouchableOpacity);

export type PressSettleProps = TouchableOpacityProps & {
  /** Default true. False renders the plain dim: a state of the control that is not a commit. */
  settle?: boolean;
};

export function PressSettle({ settle = true, onPressIn, onPressOut, style, ...rest }: PressSettleProps) {
  const reducedMotion = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const moving = settle && !reducedMotion;

  // A press that began while settling and ends after the settle turned off (a long press
  // putting a FoodTile into select mode) never springs back, so the value would wait at
  // the pressed depth and show it the next time the settle turns on. Rest it here.
  useEffect(() => {
    if (!moving) scale.setValue(1);
  }, [moving, scale]);

  const pressIn = useCallback((e: GestureResponderEvent) => {
    if (moving && !reducedMotionNow()) {
      Animated.spring(scale, {
        toValue: PILL_PRESS_SCALE,
        useNativeDriver: true,
        overshootClamping: true,
        ...PRESS_IN_SPRING,
      }).start();
    }
    onPressIn?.(e);
  }, [moving, onPressIn, scale]);

  const pressOut = useCallback((e: GestureResponderEvent) => {
    if (moving && !reducedMotionNow()) {
      Animated.spring(scale, { toValue: 1, useNativeDriver: true, ...PRESS_OUT_SPRING }).start();
    }
    onPressOut?.(e);
  }, [moving, onPressOut, scale]);

  // One element type in every state: swapping to a plain TouchableOpacity when the
  // settle turns off (a FoodTile entering select mode mid-touch, a Reduce Motion flip)
  // would remount the subtree and drop the touch. Off, the scale is simply not applied.
  return (
    <AnimatedTouchable
      {...rest}
      style={moving ? [style, { transform: [{ scale }] }] : style}
      onPressIn={pressIn}
      onPressOut={pressOut}
    />
  );
}
