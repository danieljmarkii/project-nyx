// CUL-3292: the "worth a call" line's speaking window, and the both-platforms call that
// queues behind it. Every bound is derived from the shipped constant, never restated.
import { AccessibilityInfo, Platform } from 'react-native';
import {
  FLOOR_SPEAKING_WINDOW_MS,
  announceAfterFloor,
  announceCallVerdict,
  floorWindowRemainingMs,
  floorMaySpeak,
  floorSpeakingMs,
  markFloorSpoken,
  resetFloorSpeechForTests,
} from './floorSpeech';
import { phoneWorkedOutLine, raisedReadLine } from './incidentFloorWords';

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

  it('the speech clock is monotonic: a wall clock moved forward does not close the window', () => {
    jest.spyOn(performance, 'now').mockReturnValue(T0);
    markFloorSpoken();
    jest.spyOn(Date, 'now').mockReturnValue(T0 + 3_600_000);
    expect(floorMaySpeak()).toBe(true);
  });

  it('a clock that stepped back a little counts as inside (queue, never cut)', () => {
    markFloorSpoken(T0);
    expect(floorMaySpeak(T0 - 1_000)).toBe(true);
  });

  it('the window covers the longest floor line, a long name included, at 1.5 s a word', () => {
    // Drive the real sentence builders with a worst-case name (no name cap exists).
    const name = 'Sir Reginald Fluffington the Third';
    const line = `${raisedReadLine({
      petName: name,
      tier: 'call_today',
      vomitAt: new Date(2026, 9, 22, 1, 30).toISOString(),
      self: false,
      nowMs: new Date(2026, 11, 21, 9, 0).getTime(),
    })} ${phoneWorkedOutLine(name)}`;
    const words = line.split(/\s+/).length;
    expect(words).toBeGreaterThan(30);
    markFloorSpoken(T0, line);
    expect(floorMaySpeak(T0 + words * 1_500 - 1)).toBe(true);
    expect(floorSpeakingMs(line)).toBeGreaterThanOrEqual(words * 1_500);
  });

  it('a short line still gets the 15 s floor', () => {
    expect(floorSpeakingMs('Short line.')).toBe(FLOOR_SPEAKING_WINDOW_MS);
  });

  it('a second floor line inside the window extends it to the end of both', () => {
    markFloorSpoken(T0, 'first');
    markFloorSpoken(T0 + 5_000, 'second');
    // First ends at T0+15 s; the second, queued behind it, needs 15 s more.
    expect(floorMaySpeak(T0 + 29_999)).toBe(true);
    expect(floorMaySpeak(T0 + 30_000)).toBe(false);
  });
});

describe('floorMaySpeak — the same read, and a clock before the stamp', () => {
  it('a window opened by a read does not count against that same read', () => {
    markFloorSpoken(T0, 'line', 'v1');
    expect(floorMaySpeak(T0 + 1_000, 'v1')).toBe(false);
    expect(floorMaySpeak(T0 + 1_000, 'v2')).toBe(true);
    expect(floorMaySpeak(T0 + 1_000)).toBe(true);
  });

  it('the same read said again starts its window over; another read extends it', () => {
    markFloorSpoken(T0, 'line', 'v1');
    markFloorSpoken(T0 + 5_000, 'line', 'v1');
    expect(floorMaySpeak(T0 + 5_000 + FLOOR_SPEAKING_WINDOW_MS)).toBe(false);
    resetFloorSpeechForTests();
    markFloorSpoken(T0, 'line', 'v1');
    markFloorSpoken(T0 + 5_000, 'line', 'v2');
    expect(floorMaySpeak(T0 + 5_000 + FLOOR_SPEAKING_WINDOW_MS)).toBe(true);
  });

  it('with two reads in the window, neither is exempt from it', () => {
    markFloorSpoken(T0, 'line', 'a');
    markFloorSpoken(T0 + 2_000, 'line', 'b');
    expect(floorMaySpeak(T0 + 4_000, 'b')).toBe(true);
    expect(floorMaySpeak(T0 + 4_000, 'a')).toBe(true);
  });

  it('a window that closed forgets its reads: a new read alone is exempt from its own', () => {
    markFloorSpoken(T0, 'line', 'a');
    const later = T0 + 2 * FLOOR_SPEAKING_WINDOW_MS;
    markFloorSpoken(later, 'line', 'b');
    expect(floorMaySpeak(later + 1_000, 'b')).toBe(false);
  });

  it('any reading before the stamp, however far, counts as inside (queue, never cut)', () => {
    markFloorSpoken(T0, 'line');
    expect(floorMaySpeak(T0 - 10 * FLOOR_SPEAKING_WINDOW_MS)).toBe(true);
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
    jest.spyOn(performance, 'now').mockReturnValue(T0 + 5_900);
    markFloorSpoken(T0);
    withSpies('ios', (plain, queued) => {
      announceAfterFloor('Something new in Nyx’s Signal');
      expect(queued).toHaveBeenCalledWith('Something new in Nyx’s Signal', { queue: true });
      expect(plain).not.toHaveBeenCalled();
    });
  });

  it('after the window on iOS: plain again', () => {
    jest.spyOn(performance, 'now').mockReturnValue(T0 + FLOOR_SPEAKING_WINDOW_MS);
    markFloorSpoken(T0);
    withSpies('ios', (plain, queued) => {
      announceAfterFloor('Something new');
      expect(plain).toHaveBeenCalledWith('Something new');
      expect(queued).not.toHaveBeenCalled();
    });
  });

  it('Android is unchanged inside the window: the plain call', () => {
    jest.spyOn(performance, 'now').mockReturnValue(T0 + 1_000);
    markFloorSpoken(T0);
    withSpies('android', (plain, queued) => {
      announceAfterFloor('Something new');
      expect(plain).toHaveBeenCalledWith('Something new');
      expect(queued).not.toHaveBeenCalled();
    });
  });
});

// CUL-3301: a call-level line spoken anywhere but FloorRaiseLine holds the same floor.
describe('announceCallVerdict', () => {
  const LONG =
    'Biscuit has vomited 4 times this week, and twice in the last day, so it is worth a call to your vet today about what is going on with Biscuit.';

  it('no floor line, plain shape: today’s plain call, and it opens the word-scaled window', () => {
    jest.spyOn(performance, 'now').mockReturnValue(T0);
    withSpies('ios', (plain, queued) => {
      announceCallVerdict(LONG, 'ev-1');
      expect(plain).toHaveBeenCalledWith(LONG);
      expect(queued).not.toHaveBeenCalled();
    });
    expect(floorSpeakingMs(LONG)).toBeGreaterThan(FLOOR_SPEAKING_WINDOW_MS);
    expect(floorMaySpeak(T0 + floorSpeakingMs(LONG) - 1)).toBe(true);
    expect(floorMaySpeak(T0 + floorSpeakingMs(LONG))).toBe(false);
  });

  it('queue shape: queued exactly as before, and it opens the window', () => {
    jest.spyOn(performance, 'now').mockReturnValue(T0);
    withSpies('ios', (plain, queued) => {
      announceCallVerdict('Nyx: call your vet today.', 'safety:a', { queue: true });
      expect(queued).toHaveBeenCalledWith('Nyx: call your vet today.', { queue: true });
      expect(plain).not.toHaveBeenCalled();
    });
    expect(floorMaySpeak(T0 + FLOOR_SPEAKING_WINDOW_MS - 1)).toBe(true);
    expect(floorWindowRemainingMs(T0 + 1_000)).toBe(FLOOR_SPEAKING_WINDOW_MS - 1_000);
  });

  it('plain shape behind ANOTHER read’s floor line: queued, and the window runs to the end of both', () => {
    markFloorSpoken(T0, '', 'ev-1');
    jest.spyOn(performance, 'now').mockReturnValue(T0 + 5_000);
    withSpies('ios', (plain, queued) => {
      announceCallVerdict('Nyx’s read: call your vet now.', 'ev-2');
      expect(queued).toHaveBeenCalledWith('Nyx’s read: call your vet now.', { queue: true });
      expect(plain).not.toHaveBeenCalled();
    });
    expect(floorMaySpeak(T0 + 5_000 + 10_000 + FLOOR_SPEAKING_WINDOW_MS - 1)).toBe(true);
  });

  it('plain shape, the SAME read said again: it replaces itself (plain), and its window starts over', () => {
    markFloorSpoken(T0, '', 'ev-1');
    jest.spyOn(performance, 'now').mockReturnValue(T0 + 5_000);
    withSpies('ios', (plain, queued) => {
      announceCallVerdict('Nyx’s read: call your vet now.', 'ev-1');
      expect(plain).toHaveBeenCalledWith('Nyx’s read: call your vet now.');
      expect(queued).not.toHaveBeenCalled();
    });
    expect(floorMaySpeak(T0 + 5_000 + FLOOR_SPEAKING_WINDOW_MS - 1)).toBe(true);
    expect(floorMaySpeak(T0 + 5_000 + FLOOR_SPEAKING_WINDOW_MS)).toBe(false);
  });

  it('queue shape behind its own read’s line: still behind it, so the window extends', () => {
    markFloorSpoken(T0, '', 'ev-1');
    jest.spyOn(performance, 'now').mockReturnValue(T0 + 5_000);
    withSpies('ios', () => announceCallVerdict('Nyx: worth a call today.', 'ev-1', { queue: true }));
    expect(floorMaySpeak(T0 + FLOOR_SPEAKING_WINDOW_MS + FLOOR_SPEAKING_WINDOW_MS - 1)).toBe(true);
  });

  it('Android: today’s plain call, either shape, and no window opens', () => {
    jest.spyOn(performance, 'now').mockReturnValue(T0);
    withSpies('android', (plain, queued) => {
      announceCallVerdict('a', 'ev-1');
      announceCallVerdict('b', 'safety:a', { queue: true });
      expect(plain.mock.calls).toEqual([['a'], ['b']]);
      expect(queued).not.toHaveBeenCalled();
    });
    expect(floorMaySpeak(T0)).toBe(false);
  });
});

describe('floorWindowRemainingMs', () => {
  it('0 with no window, the rest of it inside, 0 past it, and the whole window before the stamp', () => {
    expect(floorWindowRemainingMs(T0)).toBe(0);
    markFloorSpoken(T0);
    expect(floorWindowRemainingMs(T0 + 4_000)).toBe(FLOOR_SPEAKING_WINDOW_MS - 4_000);
    expect(floorWindowRemainingMs(T0 + FLOOR_SPEAKING_WINDOW_MS + 9)).toBe(0);
    expect(floorWindowRemainingMs(T0 - 1)).toBe(FLOOR_SPEAKING_WINDOW_MS);
  });
});
