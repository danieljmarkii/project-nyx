// CUL-3292: the "worth a call" line's speaking window, and the both-platforms call that
// queues behind it. Every bound is derived from the shipped constant, never restated.
import { AccessibilityInfo, Platform } from 'react-native';
import {
  FLOOR_SPEAKING_WINDOW_MS,
  announceAfterFloor,
  floorMaySpeak,
  markFloorSpoken,
  resetFloorSpeechForTests,
} from './floorSpeech';

const T0 = 1_766_000_000_000;

function withSpies(os: 'ios' | 'android', body: (plain: jest.SpyInstance, queued: jest.SpyInstance) => void) {
  const prev = Platform.OS;
  Platform.OS = os;
  const plain = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  const queued = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
  plain.mockClear();
  queued.mockClear();
  try {
    body(plain, queued);
  } finally {
    plain.mockRestore();
    queued.mockRestore();
    Platform.OS = prev;
  }
}

beforeEach(() => resetFloorSpeechForTests());
afterEach(() => jest.restoreAllMocks());

describe('floorMaySpeak', () => {
  it('is false with no floor line ever spoken', () => {
    expect(floorMaySpeak(T0)).toBe(false);
  });

  it('is true inside the window and false at its edge', () => {
    markFloorSpoken(T0);
    expect(floorMaySpeak(T0)).toBe(true);
    expect(floorMaySpeak(T0 + FLOOR_SPEAKING_WINDOW_MS - 1)).toBe(true);
    expect(floorMaySpeak(T0 + FLOOR_SPEAKING_WINDOW_MS)).toBe(false);
  });

  it('a clock that stepped back a little counts as inside (queue, never cut)', () => {
    markFloorSpoken(T0);
    expect(floorMaySpeak(T0 - 1_000)).toBe(true);
  });

  it('the window covers the longest floor line at 2 words a second', () => {
    const longest =
      "Biscuit's read for the vomit at Oct 22, 1:30 AM is now: call your vet today. Worked out on this phone. It's saved when Biscuit's record syncs.";
    const words = longest.split(/\s+/).length;
    expect(FLOOR_SPEAKING_WINDOW_MS).toBeGreaterThanOrEqual(words * 500);
  });
});

describe('announceAfterFloor', () => {
  it('no floor line: today’s plain call, on iOS', () => {
    withSpies('ios', (plain, queued) => {
      announceAfterFloor('Something new in Nyx’s Signal');
      expect(plain).toHaveBeenCalledWith('Something new in Nyx’s Signal');
      expect(queued).not.toHaveBeenCalled();
    });
  });

  it('inside the window on iOS: queued behind the floor line', () => {
    jest.spyOn(Date, 'now').mockReturnValue(T0 + 5_900);
    markFloorSpoken(T0);
    withSpies('ios', (plain, queued) => {
      announceAfterFloor('Something new in Nyx’s Signal');
      expect(queued).toHaveBeenCalledWith('Something new in Nyx’s Signal', { queue: true });
      expect(plain).not.toHaveBeenCalled();
    });
  });

  it('after the window on iOS: plain again', () => {
    jest.spyOn(Date, 'now').mockReturnValue(T0 + FLOOR_SPEAKING_WINDOW_MS);
    markFloorSpoken(T0);
    withSpies('ios', (plain, queued) => {
      announceAfterFloor('Something new');
      expect(plain).toHaveBeenCalledWith('Something new');
      expect(queued).not.toHaveBeenCalled();
    });
  });

  it('Android is unchanged inside the window: the plain call', () => {
    jest.spyOn(Date, 'now').mockReturnValue(T0 + 1_000);
    markFloorSpoken(T0);
    withSpies('android', (plain, queued) => {
      announceAfterFloor('Something new');
      expect(plain).toHaveBeenCalledWith('Something new');
      expect(queued).not.toHaveBeenCalled();
    });
  });
});
