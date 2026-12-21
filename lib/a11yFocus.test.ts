// CUL-3302: a focus move the app makes on its own is skipped while a floor line may still be
// speaking, and is today's move past it; a move on the owner's own tap is always immediate.
// Every bound is the shipped window's.
import { AccessibilityInfo, Platform } from 'react-native';
import { focusAccessibility, focusAccessibilityOnTap } from './a11yFocus';
import { FLOOR_SPEAKING_WINDOW_MS, markFloorSpoken, resetFloorSpeechForTests } from './floorSpeech';

// The module object itself (a wildcard import is a copy), so the spy reaches the helper's import.
const RN = require('react-native') as typeof import('react-native');

const T0 = 1_766_000_000_000;
const A = { name: 'a' } as never;

// The preset's `performance.now` is itself a mock, so a spy's restore would empty it: swapped
// by hand and put back.
const realNow = performance.now;
let clock = T0;
let setFocus: jest.SpyInstance;
let prevOS: typeof Platform.OS;

beforeEach(() => {
  prevOS = Platform.OS;
  Platform.OS = 'ios';
  clock = T0;
  performance.now = () => clock;
  jest.useFakeTimers({ legacyFakeTimers: true });
  jest.spyOn(RN, 'findNodeHandle').mockImplementation((n: unknown) => (n === A ? 1 : undefined));
  setFocus = jest.spyOn(AccessibilityInfo, 'setAccessibilityFocus').mockImplementation(() => {});
  setFocus.mockClear();
});
afterEach(() => {
  resetFloorSpeechForTests();
  jest.useRealTimers();
  jest.restoreAllMocks();
  performance.now = realNow;
  Platform.OS = prevOS;
});

describe('focusAccessibility — the app’s own move', () => {
  it('no floor line: moves at once, exactly as before', () => {
    expect(focusAccessibility(A)).toBe(true);
    expect(setFocus).toHaveBeenCalledWith(1);
  });

  it('inside a floor line’s window: skipped, and nothing lands later', () => {
    markFloorSpoken(T0);
    clock = T0 + FLOOR_SPEAKING_WINDOW_MS - 1;
    expect(focusAccessibility(A)).toBe(false);
    clock = T0 + 10 * FLOOR_SPEAKING_WINDOW_MS;
    jest.advanceTimersByTime(10 * FLOOR_SPEAKING_WINDOW_MS);
    expect(setFocus).not.toHaveBeenCalled();
  });

  it('a long line’s word-scaled window holds it past the 15 s floor', () => {
    const line = Array.from({ length: 20 }, () => 'word').join(' ');
    markFloorSpoken(T0, line);
    clock = T0 + FLOOR_SPEAKING_WINDOW_MS + 1;
    expect(focusAccessibility(A)).toBe(false);
    expect(setFocus).not.toHaveBeenCalled();
  });

  it('past the window: moves at once', () => {
    markFloorSpoken(T0);
    clock = T0 + FLOOR_SPEAKING_WINDOW_MS;
    expect(focusAccessibility(A)).toBe(true);
    expect(setFocus).toHaveBeenCalledWith(1);
  });

  it('a node with no native tag is a no-op, as before', () => {
    expect(focusAccessibility({} as never)).toBe(false);
    expect(focusAccessibility(null)).toBe(false);
    expect(setFocus).not.toHaveBeenCalled();
  });

  it('Android is unchanged inside a window: the move is immediate', () => {
    Platform.OS = 'android';
    markFloorSpoken(T0);
    expect(focusAccessibility(A)).toBe(true);
    expect(setFocus).toHaveBeenCalledWith(1);
  });
});

describe('focusAccessibilityOnTap — the owner’s own tap', () => {
  it('moves at once inside a window: the tap already interrupted VoiceOver', () => {
    markFloorSpoken(T0);
    expect(focusAccessibilityOnTap(A)).toBe(true);
    expect(setFocus).toHaveBeenCalledWith(1);
  });
});
