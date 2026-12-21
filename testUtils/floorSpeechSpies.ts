import { AccessibilityInfo, Platform } from 'react-native';
import { FLOOR_SPEAKING_WINDOW_MS, markFloorSpoken, resetFloorSpeechForTests } from '../lib/floorSpeech';

// One harness for the CUL-3300 site tests: each routed site is asked the same three
// questions (inside a floor line's window on iOS it queues; past the window it is today's
// plain call; on Android it is always the plain call), so the spies, the platform and the
// stamp are set the same way everywhere and restored even when an assertion throws.

export interface FloorSpies {
  plain: jest.SpyInstance;
  queued: jest.SpyInstance;
}

/** Where the floor line was stamped, relative to now. */
export type FloorStamp = 'inside' | 'past' | 'none';

export function stampFloor(stamp: FloorStamp): void {
  if (stamp === 'inside') markFloorSpoken(performance.now());
  // One millisecond past the shortest window: the stamp carries no words, so its window is
  // the 15 s floor exactly. A test of a long line's word-scaled window needs its own stamp.
  if (stamp === 'past') markFloorSpoken(performance.now() - FLOOR_SPEAKING_WINDOW_MS - 1);
}

export async function withFloorSpies(
  os: 'ios' | 'android',
  stamp: FloorStamp,
  run: (spies: FloorSpies) => void | Promise<void>,
): Promise<void> {
  const prevOS = Platform.OS;
  Platform.OS = os;
  const plain = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  const queued = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
  plain.mockClear();
  queued.mockClear();
  try {
    stampFloor(stamp);
    await run({ plain, queued });
  } finally {
    plain.mockRestore();
    queued.mockRestore();
    resetFloorSpeechForTests();
    Platform.OS = prevOS;
  }
}

/**
 * CUL-3301 / CUL-3302: a call-level line was JUST spoken on iOS (by the site under test, on
 * the real speech clock). Asserts it holds the floor for its word-scaled window: inside it a
 * plain-call site (`announceAfterFloor`) queues and an app-made focus move (`focusAccessibility`)
 * waits; past it both act at once. Takes over the clock and the timers, and restores both.
 */
export function expectFloorHeld(spoken: string): void {
  // Required here so a suite that mocks either module for its own reasons still gets the real one.
  const floor = jest.requireActual('../lib/floorSpeech') as typeof import('../lib/floorSpeech');
  const focus = jest.requireActual('../lib/a11yFocus') as typeof import('../lib/a11yFocus');
  const rn = jest.requireActual('react-native') as typeof import('react-native');
  const t0 = performance.now();
  const window = floor.floorSpeakingMs(spoken);
  // The preset's `performance.now` is itself a mock, so a spy's restore would empty it: the
  // clock is swapped by hand and put back. Legacy timers leave `performance` alone.
  jest.useFakeTimers({ legacyFakeTimers: true });
  const realNow = performance.now;
  let clock = t0;
  performance.now = () => clock;
  const handle = jest.spyOn(rn, 'findNodeHandle').mockReturnValue(42);
  const setFocus = jest.spyOn(rn.AccessibilityInfo, 'setAccessibilityFocus').mockImplementation(() => {});
  const plain = jest.spyOn(rn.AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  const queued = jest.spyOn(rn.AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
  try {
    plain.mockClear();
    queued.mockClear();
    setFocus.mockClear();
    floor.announceAfterFloor('a plain-call site inside the window');
    expect(queued).toHaveBeenCalledWith('a plain-call site inside the window', { queue: true });
    expect(plain).not.toHaveBeenCalledWith('a plain-call site inside the window');
    expect(focus.focusAccessibility({} as never)).toBe(true);
    expect(setFocus).not.toHaveBeenCalled();
    // Past the line's own window: the deferred move lands, and a plain call is plain again.
    clock = t0 + window;
    jest.advanceTimersByTime(window + 1);
    expect(setFocus).toHaveBeenCalledTimes(1);
    expect(setFocus).toHaveBeenCalledWith(42);
    floor.announceAfterFloor('a plain-call site past the window');
    expect(plain).toHaveBeenCalledWith('a plain-call site past the window');
  } finally {
    focus.resetA11yFocusForTests();
    floor.resetFloorSpeechForTests();
    performance.now = realNow;
    jest.useRealTimers();
    handle.mockRestore();
    setFocus.mockRestore();
    plain.mockRestore();
    queued.mockRestore();
  }
}
