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
