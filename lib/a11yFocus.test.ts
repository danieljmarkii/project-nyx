// CUL-3302: a focus move the app makes on its own waits behind a floor line that may still be
// speaking; a move on the owner's own tap does not. Every bound is the shipped window's.
import { AccessibilityInfo, Platform } from 'react-native';
// The module object itself (a wildcard import is a copy), so the spy reaches the helper's import.
const RN = require('react-native') as typeof import('react-native');
import { cancelDeferredFocus, focusAccessibility, focusAccessibilityOnTap, resetA11yFocusForTests } from './a11yFocus';
import { FLOOR_SPEAKING_WINDOW_MS, markFloorSpoken, resetFloorSpeechForTests } from './floorSpeech';

const T0 = 1_766_000_000_000;
const A = { name: 'a' } as never;
const B = { name: 'b' } as never;

let now: jest.SpyInstance;
let setFocus: jest.SpyInstance;
let prevOS: typeof Platform.OS;

beforeEach(() => {
  prevOS = Platform.OS;
  Platform.OS = 'ios';
  jest.useFakeTimers({ doNotFake: ['performance'] });
  now = jest.spyOn(performance, 'now').mockReturnValue(T0);
  jest.spyOn(RN, 'findNodeHandle').mockImplementation((n: unknown) => (n === A ? 1 : n === B ? 2 : undefined));
  setFocus = jest.spyOn(AccessibilityInfo, 'setAccessibilityFocus').mockImplementation(() => {});
  setFocus.mockClear();
});
afterEach(() => {
  resetA11yFocusForTests();
  resetFloorSpeechForTests();
  jest.useRealTimers();
  jest.restoreAllMocks();
  Platform.OS = prevOS;
});

const at = (ms: number) => {
  now.mockReturnValue(T0 + ms);
};

describe('focusAccessibility — the app’s own move', () => {
  it('no floor line: moves at once, exactly as before', () => {
    expect(focusAccessibility(A)).toBe(true);
    expect(setFocus).toHaveBeenCalledWith(1);
  });

  it('inside a floor line’s window: waits, and lands the moment the window closes', () => {
    markFloorSpoken(T0);
    at(2_000);
    expect(focusAccessibility(A)).toBe(true);
    expect(setFocus).not.toHaveBeenCalled();
    at(FLOOR_SPEAKING_WINDOW_MS - 1);
    jest.advanceTimersByTime(FLOOR_SPEAKING_WINDOW_MS - 2_000 - 1);
    expect(setFocus).not.toHaveBeenCalled();
    at(FLOOR_SPEAKING_WINDOW_MS + 1);
    jest.advanceTimersByTime(2);
    expect(setFocus).toHaveBeenCalledTimes(1);
    expect(setFocus).toHaveBeenCalledWith(1);
  });

  it('past the window: moves at once', () => {
    markFloorSpoken(T0);
    at(FLOOR_SPEAKING_WINDOW_MS);
    focusAccessibility(A);
    expect(setFocus).toHaveBeenCalledWith(1);
  });

  it('a window extended while it waits (a second floor line) makes it wait again', () => {
    markFloorSpoken(T0, '', 'ev-1');
    focusAccessibility(A);
    at(10_000);
    markFloorSpoken(T0 + 10_000, '', 'ev-2');
    at(FLOOR_SPEAKING_WINDOW_MS + 1);
    jest.advanceTimersByTime(FLOOR_SPEAKING_WINDOW_MS + 1);
    expect(setFocus).not.toHaveBeenCalled();
    const end = 10_000 + 5_000 + FLOOR_SPEAKING_WINDOW_MS;
    at(end + 1);
    jest.advanceTimersByTime(end);
    expect(setFocus).toHaveBeenCalledTimes(1);
  });

  it('two moves inside one window end where the later points, as today’s back-to-back moves do', () => {
    markFloorSpoken(T0);
    focusAccessibility(A);
    focusAccessibility(B);
    at(FLOOR_SPEAKING_WINDOW_MS + 1);
    jest.advanceTimersByTime(FLOOR_SPEAKING_WINDOW_MS + 1);
    expect(setFocus.mock.calls).toEqual([[2]]);
  });

  it('a node with no native tag is a no-op, and leaves a pending move where it is', () => {
    markFloorSpoken(T0);
    focusAccessibility(A);
    expect(focusAccessibility({} as never)).toBe(false);
    expect(focusAccessibility(null)).toBe(false);
    at(FLOOR_SPEAKING_WINDOW_MS + 1);
    jest.advanceTimersByTime(FLOOR_SPEAKING_WINDOW_MS + 1);
    expect(setFocus.mock.calls).toEqual([[1]]);
  });

  it('Android is unchanged inside a window: the move is immediate', () => {
    Platform.OS = 'android';
    markFloorSpoken(T0);
    focusAccessibility(A);
    expect(setFocus).toHaveBeenCalledWith(1);
  });
});

describe('focusAccessibilityOnTap — the owner’s own tap', () => {
  it('moves at once inside a window: the tap already interrupted VoiceOver', () => {
    markFloorSpoken(T0);
    expect(focusAccessibilityOnTap(A)).toBe(true);
    expect(setFocus).toHaveBeenCalledWith(1);
  });

  it('replaces a pending app move, so focus ends where it ends today', () => {
    markFloorSpoken(T0);
    focusAccessibility(A);
    focusAccessibilityOnTap(B);
    at(FLOOR_SPEAKING_WINDOW_MS + 1);
    jest.advanceTimersByTime(FLOOR_SPEAKING_WINDOW_MS + 1);
    expect(setFocus.mock.calls).toEqual([[2]]);
  });
});

describe('an arrival skips, and the owner can take the screen back (adversarial pass 1, B1)', () => {
  it('`whileFloorSpeaks: skip` inside a window: no move, then or later', () => {
    markFloorSpoken(T0);
    expect(focusAccessibility(A, { whileFloorSpeaks: 'skip' })).toBe(false);
    at(FLOOR_SPEAKING_WINDOW_MS + 1);
    jest.advanceTimersByTime(FLOOR_SPEAKING_WINDOW_MS + 1);
    expect(setFocus).not.toHaveBeenCalled();
  });

  it('`whileFloorSpeaks: skip` outside a window: moves at once, exactly as before', () => {
    expect(focusAccessibility(A, { whileFloorSpeaks: 'skip' })).toBe(true);
    expect(setFocus).toHaveBeenCalledWith(1);
  });

  it('cancelDeferredFocus drops a waiting move; with a node, only a move to that node', () => {
    markFloorSpoken(T0);
    focusAccessibility(A);
    cancelDeferredFocus(B);
    cancelDeferredFocus(A);
    focusAccessibility(B);
    cancelDeferredFocus(A);
    at(FLOOR_SPEAKING_WINDOW_MS + 1);
    jest.advanceTimersByTime(FLOOR_SPEAKING_WINDOW_MS + 1);
    expect(setFocus.mock.calls).toEqual([[2]]);
    markFloorSpoken(T0 + FLOOR_SPEAKING_WINDOW_MS + 1);
    focusAccessibility(A);
    cancelDeferredFocus();
    at(3 * FLOOR_SPEAKING_WINDOW_MS);
    jest.advanceTimersByTime(3 * FLOOR_SPEAKING_WINDOW_MS);
    expect(setFocus.mock.calls).toEqual([[2]]);
  });
});
