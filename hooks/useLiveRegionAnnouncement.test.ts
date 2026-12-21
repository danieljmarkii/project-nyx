// CUL-1275 — the iOS half of a live region. Every case drives the real hook against a
// spy on the one native call it makes; the platform is set per case and restored in a
// `finally`, because a leaked `Platform.OS` reds unrelated suites further down (the
// SignalZone mutation pass found that the hard way).
import { renderHook } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';
import { useLiveRegionAnnouncement } from './useLiveRegionAnnouncement';
import { floorMaySpeak, floorSpeakingMs, resetFloorSpeechForTests } from '../lib/floorSpeech';

function onPlatform(os: 'ios' | 'android', body: (announce: jest.SpyInstance) => void) {
  const prev = Platform.OS;
  Platform.OS = os;
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  // RN's jest preset already makes this a `jest.fn`, and `spyOn` over a mock returns THAT
  // mock with its calls — clear it, or a previous case's utterance counts here.
  announce.mockClear();
  try {
    body(announce);
  } finally {
    announce.mockRestore();
    Platform.OS = prev;
  }
}

type Props = { message: string | null; id?: string | null };

describe('useLiveRegionAnnouncement', () => {
  it('speaks a message on iOS the moment it appears', () => {
    onPlatform('ios', (announce) => {
      renderHook(({ message }: Props) => useLiveRegionAnnouncement(message), {
        initialProps: { message: 'Vomit logged. Saved to Nyx’s record' },
      });
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith('Vomit logged. Saved to Nyx’s record');
    });
  });

  it('is silent on Android — the paired live region already speaks there', () => {
    onPlatform('android', (announce) => {
      const view = renderHook(({ message }: Props) => useLiveRegionAnnouncement(message), {
        initialProps: { message: 'Removed. Taken out of Nyx’s record' },
      });
      view.rerender({ message: 'Something else' });
      expect(announce).not.toHaveBeenCalled();
    });
  });

  it('says nothing for null, and a re-render with the same message does not repeat it', () => {
    onPlatform('ios', (announce) => {
      const view = renderHook(({ message }: Props) => useLiveRegionAnnouncement(message), {
        initialProps: { message: null } as Props,
      });
      expect(announce).not.toHaveBeenCalled();
      view.rerender({ message: 'Dose logged' });
      view.rerender({ message: 'Dose logged' });
      expect(announce).toHaveBeenCalledTimes(1);
    });
  });

  it('re-arms through null — a card that hides and comes back speaks again', () => {
    onPlatform('ios', (announce) => {
      const view = renderHook(({ message }: Props) => useLiveRegionAnnouncement(message), {
        initialProps: { message: 'Dose logged' } as Props,
      });
      view.rerender({ message: null });
      view.rerender({ message: 'Dose logged' });
      expect(announce).toHaveBeenCalledTimes(2);
    });
  });

  it('speaks an identical sentence again when the KEY changes (a second save, same words)', () => {
    onPlatform('ios', (announce) => {
      const view = renderHook(
        ({ message, id }: Props) => useLiveRegionAnnouncement(message, id),
        { initialProps: { message: 'Vomit · today at 2:14', id: 'e1' } as Props },
      );
      view.rerender({ message: 'Vomit · today at 2:14', id: 'e2' });
      expect(announce).toHaveBeenCalledTimes(2);
    });
  });

  it('does not speak a key change with nothing to say', () => {
    onPlatform('ios', (announce) => {
      const view = renderHook(
        ({ message, id }: Props) => useLiveRegionAnnouncement(message, id),
        { initialProps: { message: null, id: 'e1' } as Props },
      );
      view.rerender({ message: null, id: 'e2' });
      expect(announce).not.toHaveBeenCalled();
    });
  });
});

// CUL-3288 — the opt-in queue. Off (the default) is today's exact call for every caller;
// on, the line waits behind speech in progress instead of cutting it off.
describe('useLiveRegionAnnouncement — queue (opt-in)', () => {
  type QProps = { message: string | null; id?: string | null; queue?: boolean };
  function withBoth(os: 'ios' | 'android', body: (plain: jest.SpyInstance, queued: jest.SpyInstance) => void) {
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
  const hook = ({ message, id, queue }: QProps) =>
    useLiveRegionAnnouncement(message, id, queue === undefined ? undefined : { queue });

  it('off by default: the plain call, exactly as before', () => {
    withBoth('ios', (plain, queued) => {
      renderHook(hook, { initialProps: { message: 'Dose logged' } as QProps });
      expect(plain).toHaveBeenCalledWith('Dose logged');
      expect(queued).not.toHaveBeenCalled();
    });
  });

  it('queue: false is the plain call too', () => {
    withBoth('ios', (plain, queued) => {
      renderHook(hook, { initialProps: { message: 'Dose logged', queue: false } as QProps });
      expect(plain).toHaveBeenCalledTimes(1);
      expect(queued).not.toHaveBeenCalled();
    });
  });

  it('on: posts the line queued, never the interrupting call', () => {
    withBoth('ios', (plain, queued) => {
      renderHook(hook, { initialProps: { message: 'Vomit logged', queue: true } as QProps });
      expect(queued).toHaveBeenCalledTimes(1);
      expect(queued).toHaveBeenCalledWith('Vomit logged', { queue: true });
      expect(plain).not.toHaveBeenCalled();
    });
  });

  it('turning queue on later does not say the same line again', () => {
    withBoth('ios', (plain, queued) => {
      const view = renderHook(hook, { initialProps: { message: 'Vomit logged', id: 'e1', queue: false } as QProps });
      view.rerender({ message: 'Vomit logged', id: 'e1', queue: true });
      expect(plain).toHaveBeenCalledTimes(1);
      expect(queued).not.toHaveBeenCalled();
    });
  });

  it('is silent on Android, queued or not', () => {
    withBoth('android', (plain, queued) => {
      renderHook(hook, { initialProps: { message: 'Vomit logged', queue: true } as QProps });
      expect(plain).not.toHaveBeenCalled();
      expect(queued).not.toHaveBeenCalled();
    });
  });
});

// CUL-3292 — a floor line's speaking window. The floor line stamps when it posts and keeps
// its plain call; any OTHER caller inside the window queues behind it, whether or not it set
// `queue`; after the window, and with no floor line, every call is today's.
describe('useLiveRegionAnnouncement — after a floor line (CUL-3292)', () => {
  type FProps = { message: string | null; id?: string | null };
  const T0 = 1_766_000_000_000;
  const FLOOR = "Mochi's read for the vomit at 7:02 AM is now: call your vet now.";
  let now = T0;
  function withBoth(os: 'ios' | 'android', body: (plain: jest.SpyInstance, queued: jest.SpyInstance) => void) {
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
  // The read's id doubles as the key here: one floor line per read, as FloorRaiseLine keys it.
  const floorLine = ({ message, id }: FProps) => useLiveRegionAnnouncement(message, id, { floor: id ?? 'v1' });
  // A second card with no floor line of its own: no options at all, today's exact call site.
  const plainCard = ({ message, id }: FProps) => useLiveRegionAnnouncement(message, id);

  beforeEach(() => {
    resetFloorSpeechForTests();
    now = T0;
    jest.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    resetFloorSpeechForTests();
  });

  it('the floor line keeps its plain, interrupting call, and stamps the window', () => {
    withBoth('ios', (plain, queued) => {
      renderHook(floorLine, { initialProps: { message: FLOOR, id: 'v1' } });
      expect(plain).toHaveBeenCalledWith(FLOOR);
      expect(queued).not.toHaveBeenCalled();
      expect(floorMaySpeak(T0)).toBe(true);
    });
  });

  it('a card summary posted inside the window queues behind the floor line', () => {
    withBoth('ios', (plain, queued) => {
      renderHook(floorLine, { initialProps: { message: FLOOR, id: 'v1' } });
      now = T0 + 3_000;
      renderHook(plainCard, { initialProps: { message: 'Lethargy logged', id: 'e2' } });
      expect(queued).toHaveBeenCalledWith('Lethargy logged', { queue: true });
      expect(plain).toHaveBeenCalledTimes(1); // the floor line only
      expect(plain).not.toHaveBeenCalledWith('Lethargy logged');
    });
  });

  it('a long floor line (a long pet name) holds its window past 15 s, word by word', () => {
    const LONG = `${'Sir Reginald Fluffington the Third '.repeat(6)}is worth a call.`;
    const words = LONG.split(/\s+/).length;
    withBoth('ios', (plain, queued) => {
      renderHook(floorLine, { initialProps: { message: LONG, id: 'v1' } });
      now = T0 + words * 1_000 - 1;
      renderHook(plainCard, { initialProps: { message: 'Lethargy logged', id: 'e2' } });
      expect(queued).toHaveBeenCalledWith('Lethargy logged', { queue: true });
      expect(plain).not.toHaveBeenCalledWith('Lethargy logged');
    });
  });

  it('a card summary posted after the window is plain', () => {
    withBoth('ios', (plain, queued) => {
      renderHook(floorLine, { initialProps: { message: FLOOR, id: 'v1' } });
      now = T0 + floorSpeakingMs(FLOOR);
      renderHook(plainCard, { initialProps: { message: 'Lethargy logged', id: 'e2' } });
      expect(plain).toHaveBeenCalledWith('Lethargy logged');
      expect(queued).not.toHaveBeenCalled();
    });
  });

  it('no floor line: every call is today’s', () => {
    withBoth('ios', (plain, queued) => {
      renderHook(plainCard, { initialProps: { message: 'Lethargy logged', id: 'e2' } });
      expect(plain).toHaveBeenCalledWith('Lethargy logged');
      expect(queued).not.toHaveBeenCalled();
    });
  });

  it('a second floor line inside the window queues behind the first; after it, plain', () => {
    withBoth('ios', (plain, queued) => {
      renderHook(floorLine, { initialProps: { message: FLOOR, id: 'v1' } });
      now = T0 + 2_000;
      renderHook(floorLine, { initialProps: { message: `${FLOOR} again`, id: 'v2' } });
      expect(plain).toHaveBeenCalledTimes(1);
      expect(queued).toHaveBeenCalledWith(`${FLOOR} again`, { queue: true });
      now = T0 + 60_000;
      renderHook(floorLine, { initialProps: { message: 'Third line', id: 'v3' } });
      expect(plain).toHaveBeenLastCalledWith('Third line');
    });
  });

  it('the SAME read raised inside its own window (call today → call now) keeps the plain call', () => {
    // Adversarial pass 2: queueing here would hold the louder line behind the quieter one
    // it replaces, and behind anything queued after it.
    withBoth('ios', (plain, queued) => {
      const view = renderHook(floorLine, { initialProps: { message: "Mochi's read: call your vet today.", id: 'v1' } });
      now = T0 + 3_000;
      renderHook(plainCard, { initialProps: { message: 'Something new in the Signal', id: 'a' } });
      now = T0 + 4_000;
      view.rerender({ message: "Mochi's read: call your vet now.", id: 'v1' });
      expect(plain).toHaveBeenLastCalledWith("Mochi's read: call your vet now.");
      expect(queued).not.toHaveBeenCalledWith("Mochi's read: call your vet now.", { queue: true });
      // …and it re-opens the window: what follows still queues behind it.
      now = T0 + 6_000;
      renderHook(plainCard, { initialProps: { message: 'Lethargy logged', id: 'e2' } });
      expect(queued).toHaveBeenLastCalledWith('Lethargy logged', { queue: true });
    });
  });

  it('a read QUEUED behind another read, then raised, queues again: it never cuts the line ahead', () => {
    // Code review: A speaking, B queued behind it, B raised. A plain call for B's raise would
    // cut A, which is still the line being read.
    withBoth('ios', (plain, queued) => {
      renderHook(floorLine, { initialProps: { message: FLOOR, id: 'a' } });
      now = T0 + 2_000;
      const b = renderHook(floorLine, { initialProps: { message: "Biscuit's read: call your vet today.", id: 'b' } });
      now = T0 + 4_000;
      b.rerender({ message: "Biscuit's read: call your vet now.", id: 'b' });
      expect(queued).toHaveBeenLastCalledWith("Biscuit's read: call your vet now.", { queue: true });
      expect(plain).toHaveBeenCalledTimes(1); // A only
    });
  });

  it('Android is unchanged: the floor line neither speaks here nor stamps', () => {
    withBoth('android', (plain, queued) => {
      renderHook(floorLine, { initialProps: { message: FLOOR, id: 'v1' } });
      renderHook(plainCard, { initialProps: { message: 'Lethargy logged', id: 'e2' } });
      expect(plain).not.toHaveBeenCalled();
      expect(queued).not.toHaveBeenCalled();
      expect(floorMaySpeak(T0)).toBe(false);
    });
  });
});
