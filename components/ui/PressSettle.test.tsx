import { Animated, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as reducedMotion from '../../store/reducedMotionStore';
import { PressSettle } from './PressSettle';
import { ThemedText } from './ThemedText';
import { useReducedMotionStore } from '../../store/reducedMotionStore';
import { PILL_PRESS_SCALE, PRESS_IN_SPRING, PRESS_OUT_SPRING } from '../motion/pressMotion';

// CUL-3159: the settle moves under the finger, and Reduce Motion keeps today's dim.

function transformOf(testID: string): unknown {
  const flat = StyleSheet.flatten(screen.getByTestId(testID).props.style) ?? {};
  return (flat as { transform?: unknown }).transform;
}

function renderButton(props: Partial<Parameters<typeof PressSettle>[0]> = {}) {
  const onPress = jest.fn();
  const onPressIn = jest.fn();
  const onPressOut = jest.fn();
  render(
    <PressSettle
      testID="settle"
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      activeOpacity={0.85}
      accessibilityRole="button"
      {...props}
    >
      <ThemedText>Save</ThemedText>
    </PressSettle>,
  );
  return { onPress, onPressIn, onPressOut };
}

describe('PressSettle', () => {
  let spring: jest.SpyInstance;
  beforeEach(() => {
    spring = jest.spyOn(Animated, 'spring');
  });
  afterEach(() => {
    spring.mockRestore();
    act(() => useReducedMotionStore.setState({ reduceMotion: null }));
  });

  describe('in motion', () => {
    beforeEach(() => useReducedMotionStore.setState({ reduceMotion: false }));

    it('sinks on press-in without overshoot and springs back on release, on the FAB springs', () => {
      const { onPressIn, onPressOut } = renderButton();
      expect(transformOf('settle')).toBeDefined();

      fireEvent(screen.getByTestId('settle'), 'pressIn', {});
      expect(spring).toHaveBeenCalledTimes(1);
      expect(spring.mock.calls[0][1]).toEqual({
        toValue: PILL_PRESS_SCALE,
        useNativeDriver: true,
        overshootClamping: true,
        ...PRESS_IN_SPRING,
      });
      expect(onPressIn).toHaveBeenCalledTimes(1);

      fireEvent(screen.getByTestId('settle'), 'pressOut', {});
      expect(spring).toHaveBeenCalledTimes(2);
      expect(spring.mock.calls[1][1]).toEqual({ toValue: 1, useNativeDriver: true, ...PRESS_OUT_SPRING });
      expect(onPressOut).toHaveBeenCalledTimes(1);
    });

    it('still presses', () => {
      const { onPress } = renderButton();
      fireEvent.press(screen.getByTestId('settle'));
      expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('settle={false} is the plain dim: no transform, no spring', () => {
      const { onPressIn } = renderButton({ settle: false });
      expect(transformOf('settle')).toBeUndefined();
      fireEvent(screen.getByTestId('settle'), 'pressIn', {});
      expect(spring).not.toHaveBeenCalled();
      expect(onPressIn).toHaveBeenCalledTimes(1);
    });

    it('a setting flipped to reduced while mounted drops the transform and starts no spring', () => {
      renderButton();
      act(() => useReducedMotionStore.setState({ reduceMotion: true }));
      fireEvent(screen.getByTestId('settle'), 'pressIn', {});
      expect(spring).not.toHaveBeenCalled();
      expect(transformOf('settle')).toBeUndefined();
    });
  });

  describe('state changes while mounted', () => {
    beforeEach(() => useReducedMotionStore.setState({ reduceMotion: false }));

    it('turning the settle off keeps the children mounted and drops the transform', () => {
      const onPress = jest.fn();
      const view = (settle: boolean) => (
        <PressSettle testID="settle" settle={settle} onPress={onPress}>
          <ThemedText testID="child">Log</ThemedText>
        </PressSettle>
      );
      const { rerender } = render(view(true));
      const child = screen.getByTestId('child');
      expect(transformOf('settle')).toBeDefined();
      rerender(view(false));
      // Same instance: a remount would hand back a new node and drop a live touch.
      expect(screen.getByTestId('child')).toBe(child);
      expect(transformOf('settle')).toBeUndefined();
    });

    it('a press cut off by the settle turning off is at rest when the settle returns', () => {
      spring.mockImplementation(((value: Animated.Value, config: { toValue: number }) => ({
        start: () => value.setValue(config.toValue),
        stop: () => undefined,
        reset: () => undefined,
      })) as never);
      const view = (settle: boolean) => (
        <PressSettle testID="settle" settle={settle} onPress={jest.fn()}>
          <ThemedText>Log</ThemedText>
        </PressSettle>
      );
      const { rerender } = render(view(true));
      fireEvent(screen.getByTestId('settle'), 'pressIn', {});
      expect(transformOf('settle')).toEqual([{ scale: PILL_PRESS_SCALE }]);
      rerender(view(false));
      fireEvent(screen.getByTestId('settle'), 'pressOut', {});
      rerender(view(true));
      expect(transformOf('settle')).toEqual([{ scale: 1 }]);
    });

    it('reads the setting at the press: reduced at that moment starts no spring', () => {
      const now = jest.spyOn(reducedMotion, 'reducedMotionNow').mockReturnValue(true);
      try {
        const { onPressIn } = renderButton();
        expect(transformOf('settle')).toBeDefined();
        fireEvent(screen.getByTestId('settle'), 'pressIn', {});
        fireEvent(screen.getByTestId('settle'), 'pressOut', {});
        expect(spring).not.toHaveBeenCalled();
        expect(onPressIn).toHaveBeenCalledTimes(1);
      } finally {
        now.mockRestore();
      }
    });
  });

  describe.each([
    ['on', true],
    ['unknown', null],
  ] as const)('Reduce Motion %s', (_label, setting) => {
    beforeEach(() => useReducedMotionStore.setState({ reduceMotion: setting }));

    it('keeps today\'s dim: no transform, no spring, handlers and press still fire', () => {
      const { onPress, onPressIn, onPressOut } = renderButton();
      expect(transformOf('settle')).toBeUndefined();

      fireEvent(screen.getByTestId('settle'), 'pressIn', {});
      fireEvent(screen.getByTestId('settle'), 'pressOut', {});
      fireEvent.press(screen.getByTestId('settle'));

      expect(spring).not.toHaveBeenCalled();
      expect(onPressIn).toHaveBeenCalledTimes(1);
      expect(onPressOut).toHaveBeenCalledTimes(1);
      expect(onPress).toHaveBeenCalledTimes(1);
    });
  });
});
