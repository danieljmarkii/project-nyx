jest.mock('../../lib/haptics', () => ({ selectChip: jest.fn() }));
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => true }));

import { render, fireEvent, act } from '@testing-library/react-native';
import { selectChip } from '../../lib/haptics';
import { useReducedMotionStore } from '../../store/reducedMotionStore';
import { Animated, StyleSheet } from 'react-native';
import { SegmentedControl } from './SegmentedControl';
import { theme } from '../../constants/theme';

type Mode = 'saw' | 'found';
const OPTIONS = [
  { value: 'saw' as const, label: 'Saw it happen' },
  { value: 'found' as const, label: 'Found it' },
];

function flat(node: { props: { style: unknown } }): Record<string, unknown> {
  return (StyleSheet.flatten(node.props.style as never) ?? {}) as Record<string, unknown>;
}

describe('SegmentedControl', () => {
  it('reports the tapped segment', () => {
    const onChange = jest.fn();
    const { getByTestId } = render(
      <SegmentedControl<Mode> options={OPTIONS} value="saw" onChange={onChange} testID="seg" />,
    );
    fireEvent.press(getByTestId('seg-found'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('found');
  });

  it('marks only the selected segment, in its state and its paint', () => {
    const { getByTestId } = render(
      <SegmentedControl<Mode> options={OPTIONS} value="found" onChange={() => {}} testID="seg" />,
    );
    expect(getByTestId('seg-found').props.accessibilityState).toMatchObject({ selected: true });
    expect(getByTestId('seg-saw').props.accessibilityState).toMatchObject({ selected: false });
    expect(flat(getByTestId('seg-found')).backgroundColor).toBe(theme.colorSurface);
    expect(flat(getByTestId('seg-saw')).backgroundColor).toBeUndefined();
  });

  // An unanswered record selects nothing rather than a default the owner never picked.
  it('selects no segment when the value is null', () => {
    const { getByTestId } = render(
      <SegmentedControl<Mode> options={OPTIONS} value={null} onChange={() => {}} testID="seg" />,
    );
    for (const id of ['seg-saw', 'seg-found']) {
      expect(getByTestId(id).props.accessibilityState).toMatchObject({ selected: false });
    }
  });

  // C-5: flush siblings at the floor carry no slop, so neighbours never share a band.
  it('holds each segment at the 44pt floor with no hitSlop', () => {
    const { getByTestId } = render(
      <SegmentedControl<Mode> options={OPTIONS} value="saw" onChange={() => {}} testID="seg" />,
    );
    for (const id of ['seg-saw', 'seg-found']) {
      expect(flat(getByTestId(id)).minHeight).toBe(theme.hitTarget);
      expect(getByTestId(id).props.hitSlop).toBeUndefined();
    }
  });

  // CUL-2278: Patterns stacks its ranges at the accessibility sizes. Off by default, so
  // the row every other caller draws is unchanged.
  it('stacks into a column of label-sized segments only when asked, each still at the floor', () => {
    const row = render(
      <SegmentedControl<Mode> options={OPTIONS} value="saw" onChange={() => {}} testID="seg" />,
    );
    expect(flat(row.getByTestId('seg')).flexDirection).toBe('row');
    expect(flat(row.getByTestId('seg-saw')).flex).toBe(1);
    expect(flat(row.getByTestId('seg-saw')).flexBasis).toBeUndefined();
    row.unmount();

    const { getByTestId } = render(
      <SegmentedControl<Mode> options={OPTIONS} value="saw" onChange={() => {}} stacked testID="seg" />,
    );
    expect(flat(getByTestId('seg')).flexDirection).toBe('column');
    for (const id of ['seg-saw', 'seg-found']) {
      expect(flat(getByTestId(id))).toMatchObject({ flexGrow: 0, flexBasis: 'auto', minHeight: theme.hitTarget });
      expect(getByTestId(id).props.hitSlop).toBeUndefined();
    }
  });

  it('announces the visible word unless an option names a fuller one', () => {
    const { getByTestId } = render(
      <SegmentedControl<Mode>
        options={[OPTIONS[0], { ...OPTIONS[1], accessibilityLabel: 'Found it afterwards' }]}
        value="saw"
        onChange={() => {}}
        testID="seg"
      />,
    );
    expect(getByTestId('seg-saw').props.accessibilityLabel).toBeUndefined();
    expect(getByTestId('seg-found').props.accessibilityLabel).toBe('Found it afterwards');
    expect(getByTestId('seg-saw').props.accessibilityRole).toBe('button');
  });

  // CUL-3160 — the choice travels.
  describe('the choice travels (CUL-3160)', () => {
    const layout = (x: number) => ({ nativeEvent: { layout: { x, y: 2, width: 100, height: 44 } } });
    beforeEach(() => (selectChip as jest.Mock).mockClear());
    afterEach(() => {
      useReducedMotionStore.setState({ reduceMotion: null });
      jest.restoreAllMocks();
    });

    it('ticks on a change of segment, and a re-tap still reports but never ticks', () => {
      const onChange = jest.fn();
      const { getByTestId } = render(
        <SegmentedControl<Mode> options={OPTIONS} value="saw" onChange={onChange} testID="seg" />,
      );
      fireEvent.press(getByTestId('seg-saw'));
      expect(onChange).toHaveBeenCalledWith('saw');
      expect(selectChip).not.toHaveBeenCalled();
      fireEvent.press(getByTestId('seg-found'));
      expect(selectChip).toHaveBeenCalledTimes(1);
    });

    it('in flight the fill carries the paint; neither segment draws it, and a11y is unchanged', () => {
      useReducedMotionStore.setState({ reduceMotion: false });
      // Jest finishes a native-driver animation at once; hold it so the flight is visible.
      const held = { start: () => {}, stop: () => {}, reset: () => {} } as never;
      jest.spyOn(Animated, 'spring').mockReturnValue(held);
      jest.spyOn(Animated, 'timing').mockReturnValue(held);
      const { getByTestId, queryByTestId, rerender } = render(
        <SegmentedControl<Mode> options={OPTIONS} value="saw" onChange={() => {}} testID="seg" />,
      );
      act(() => {
        getByTestId('seg-saw').props.onLayout(layout(2));
        getByTestId('seg-found').props.onLayout(layout(106));
      });
      expect(queryByTestId('seg-fill')).toBeNull();
      rerender(<SegmentedControl<Mode> options={OPTIONS} value="found" onChange={() => {}} testID="seg" />);
      expect(flat(getByTestId('seg-fill'))).toMatchObject({ width: 100, height: 44, backgroundColor: theme.colorSurface });
      expect(flat(getByTestId('seg-saw')).backgroundColor).toBeUndefined();
      expect(flat(getByTestId('seg-found')).backgroundColor).toBeUndefined();
      expect(getByTestId('seg-found').props.accessibilityState).toMatchObject({ selected: true });
      expect(getByTestId('seg-found').props.accessibilityRole).toBe('button');
    });
  });
});
