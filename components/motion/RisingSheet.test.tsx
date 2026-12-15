// The bottom sheet's Modal on the app's rise (CUL-3176). What is pinned: the Modal presents
// with no platform transition and is held to the column; asked down it stays presented
// through the exit, with its content, and `onExited` fires once it is down; `onDismiss`
// is the Modal's own, passed through; the scrim takes the tap only when given one. And
// SheetPresence: a sheet its parent unmounts still leaves, frozen at its last props; a
// different sheet asked for meanwhile waits for the exit (C-14); the same sheet asked back
// rises again; and the host's door out runs once the sheet is down.

import { AppState, Modal, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { RisingSheet, SheetPresence, useSheetSlot } from './RisingSheet';
import { SHEET_MOTION } from './sheetMotion';
import { useReducedMotionStore } from '../../store/reducedMotionStore';

function settle() {
  act(() => { jest.advanceTimersByTime(SHEET_MOTION.shownTtlMs + 2000); });
}

function SheetA({ label, onClose }: { label: string; onClose?: () => void }) {
  return (
    <RisingSheet onScrimPress={onClose} scrimTestID="scrim-a" testID="sheet-a">
      <Text>{label}</Text>
    </RisingSheet>
  );
}

function SheetB() {
  return (
    <RisingSheet testID="sheet-b">
      <Text>B</Text>
    </RisingSheet>
  );
}

// A blurred app finishes every transition at its end state (the fold's rule), and the test
// renderer's AppState is not `active`, so the motion is only observable with it foregrounded.
const appState = AppState as { currentState: string };
const realState = appState.currentState;

describe('RisingSheet — CUL-3176', () => {
  beforeEach(() => {
    appState.currentState = 'active';
    jest.useFakeTimers();
    useReducedMotionStore.setState({ reduceMotion: false });
  });
  afterEach(() => {
    appState.currentState = realState;
    jest.useRealTimers();
    useReducedMotionStore.setState({ reduceMotion: null });
  });

  it('presents transparent with no platform transition, and leaves with its content', () => {
    const onExited = jest.fn();
    const onDismiss = jest.fn();
    const { rerender } = render(
      <RisingSheet visible onDismiss={onDismiss} onExited={onExited} testID="sheet"><Text>Body</Text></RisingSheet>,
    );
    const modal = screen.UNSAFE_getByType(Modal);
    expect(modal.props.animationType).toBe('none');
    expect(modal.props.transparent).toBe(true);
    // The Modal's own dismissal callback, untouched: the C-14 hand-offs ride it.
    expect(modal.props.onDismiss).toBe(onDismiss);
    settle();
    expect(screen.getByText('Body')).toBeTruthy();

    rerender(<RisingSheet visible={false} onDismiss={onDismiss} onExited={onExited} testID="sheet"><Text>Body</Text></RisingSheet>);
    // Mid-exit: still presented, still showing what it showed.
    expect(screen.UNSAFE_getByType(Modal).props.visible).toBe(true);
    expect(screen.getByText('Body')).toBeTruthy();
    expect(onExited).not.toHaveBeenCalled();
    settle();
    expect(screen.UNSAFE_getByType(Modal).props.visible).toBe(false);
    expect(onExited).toHaveBeenCalledTimes(1);
  });

  it('the scrim takes the tap only when given one', () => {
    const onClose = jest.fn();
    render(<SheetA label="A" onClose={onClose} />);
    settle();
    expect(screen.getByTestId('scrim-a', { includeHiddenElements: true })).toBeTruthy();
    fireEvent.press(screen.getByTestId('scrim-a', { includeHiddenElements: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('scrim-a', { includeHiddenElements: true }).props.accessibilityRole).toBe('button');
  });

  it('a scrim with no tap is not announced as a control (C-7)', () => {
    render(<RisingSheet scrimTestID="scrim"><Text>Body</Text></RisingSheet>);
    settle();
    expect(screen.getByTestId('scrim', { includeHiddenElements: true }).props.accessible).toBe(false);
    expect(screen.getByTestId('scrim', { includeHiddenElements: true }).props.accessibilityRole).toBeUndefined();
  });

  describe('SheetPresence', () => {
    it('holds an unmounted sheet through its exit, at its last props', () => {
      const { rerender } = render(<SheetPresence><SheetA label="first" /></SheetPresence>);
      settle();
      rerender(<SheetPresence><SheetA label="last" /></SheetPresence>);
      rerender(<SheetPresence>{null}</SheetPresence>);
      expect(screen.getByText('last')).toBeTruthy();
      expect(screen.UNSAFE_getByType(Modal).props.visible).toBe(true);
      settle();
      expect(screen.UNSAFE_queryByType(Modal)).toBeNull();
    });

    it('a different sheet asked for meanwhile waits for the exit: never two Modals (C-14)', () => {
      const { rerender } = render(<SheetPresence><SheetA label="A" /></SheetPresence>);
      settle();
      rerender(<SheetPresence><SheetB /></SheetPresence>);
      expect(screen.UNSAFE_getAllByType(Modal)).toHaveLength(1);
      expect(screen.getByText('A')).toBeTruthy();
      expect(screen.queryByText('B')).toBeNull();
      settle();
      expect(screen.UNSAFE_getAllByType(Modal)).toHaveLength(1);
      expect(screen.queryByText('A')).toBeNull();
      expect(screen.getByText('B')).toBeTruthy();
    });

    it('the same sheet asked back mid-exit rises again and stays', () => {
      const { rerender } = render(<SheetPresence><SheetA label="A" /></SheetPresence>);
      settle();
      rerender(<SheetPresence>{null}</SheetPresence>);
      act(() => { jest.advanceTimersByTime(SHEET_MOTION.exitMs / 2); });
      rerender(<SheetPresence><SheetA label="A again" /></SheetPresence>);
      settle();
      expect(screen.UNSAFE_getByType(Modal).props.visible).toBe(true);
      expect(screen.getByText('A again')).toBeTruthy();
    });

    it('a caller that passes `visible` still leaves when the presence does', () => {
      const { rerender } = render(
        <SheetPresence><RisingSheet visible testID="s"><Text>Body</Text></RisingSheet></SheetPresence>,
      );
      settle();
      rerender(<SheetPresence>{null}</SheetPresence>);
      settle();
      expect(screen.UNSAFE_queryByType(Modal)).toBeNull();
    });

    it('the host’s door out runs once the sheet is down, never in the closing commit', () => {
      const onExited = jest.fn();
      const { rerender } = render(<SheetPresence onExited={onExited}><SheetA label="A" /></SheetPresence>);
      settle();
      rerender(<SheetPresence onExited={onExited}>{null}</SheetPresence>);
      expect(onExited).not.toHaveBeenCalled();
      settle();
      expect(onExited).toHaveBeenCalledTimes(1);
    });
  });

  describe('useSheetSlot', () => {
    // A host with one rising sheet and a sibling Modal it may present (the reason sheet, Remind
    // me's primer): the sibling waits on `held`, a door out on `afterDown`.
    function Host({ open, door }: { open: boolean; door?: jest.Mock }) {
      const slot = useSheetSlot(open);
      return (
        <>
          <SheetPresence onExited={slot.onExited}>{open ? <SheetA label="A" /> : null}</SheetPresence>
          {!slot.held ? <Modal visible testID="sibling" /> : null}
          <Text testID="door" onPress={() => slot.afterDown(door ?? (() => undefined))}>door</Text>
        </>
      );
    }
    const presented = () => screen.UNSAFE_queryAllByType(Modal).filter((m) => m.props.visible);

    it('a sibling Modal waits for the sheet to have LEFT, never only asked down (C-14)', () => {
      const { rerender } = render(<Host open />);
      settle();
      expect(presented()).toHaveLength(1);
      rerender(<Host open={false} />);
      // Mid-exit: the sheet is still presented, and the sibling has not joined it.
      expect(presented()).toHaveLength(1);
      expect(screen.queryByTestId('sibling')).toBeNull();
      settle();
      expect(screen.getByTestId('sibling')).toBeTruthy();
      expect(presented()).toHaveLength(1);
    });

    it('a door taken in the closing commit runs once the sheet has left; with none up, at once', () => {
      const door = jest.fn();
      const { rerender } = render(<Host open door={door} />);
      settle();
      rerender(<Host open={false} door={door} />);
      fireEvent.press(screen.getByText('door'));
      expect(door).not.toHaveBeenCalled();
      settle();
      expect(door).toHaveBeenCalledTimes(1);
      fireEvent.press(screen.getByText('door'));
      expect(door).toHaveBeenCalledTimes(2);
    });
  });
});
