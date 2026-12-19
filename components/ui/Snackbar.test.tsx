// CUL-1691 PR 1 — the Snackbar on its daylight ground (docs/nyx-completion-card-requirements.md §1).
//
// What only a rendered Snackbar can answer: the shadow sits on an OPAQUE ground (the
// #1125 grain, keyed on shadowColor because the wrapper carries elevation and no
// ground), and the message and the action read in the light-ground inks, so moving the
// ground to white did not leave either one white on white.

// The bar's height is all the Snackbar reads from the tab bar; the bar itself pulls in
// the pet store and storage, which this suite has no use for.
jest.mock('../nav/NyxTabBar', () => ({ TAB_HEIGHT: 80 }));

// The iOS Switch Control read (CUL-3215, modules/switch-control): a stand-in each test sets.
// Null is a binary without the module, which is also what every suite before this one saw.
type SwitchControlStub = {
  isRunning: jest.Mock<Promise<boolean>, []>;
  addListener: jest.Mock<{ remove: jest.Mock }, [string, (e: { running: boolean }) => void]>;
};
let mockSwitchControl: SwitchControlStub | null = null;
jest.mock('../../modules/switch-control', () => ({
  get SwitchControl() {
    return mockSwitchControl;
  },
}));

import { act, fireEvent, render } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, Platform, StyleSheet } from 'react-native';
import { Snackbar, snackbarSpokenLine } from './Snackbar';
import * as actionWhere from '../../constants/actionWhereCopy';

// What a screen reader hears for the Undo seed: its words, then where the action is (CUL-3215).
const UNDO_SAID = 'Removed from your library. Undo is at the bottom of the screen.';
import {
  bindSnackbarBerth,
  setSnackbarAssistive,
  SNACKBAR_ASSISTIVE_DWELL_MS,
  SNACKBAR_QUEUE_GAP_MS,
  useSnackbarStore,
} from '../../store/snackbarStore';
import { colorRoles, theme } from '../../constants/theme';
import { COMPLETION_MOTION, EASE } from '../motion/completionMotion';
import { useReducedMotionStore } from '../../store/reducedMotionStore';
import { OPAQUE_HEX, shadowedGrounds } from '../../testUtils/tree';

const color = (node: { props: { style?: unknown } }) =>
  (StyleSheet.flatten(node.props.style as never) as { color?: string }).color;

function seed(onAction?: () => void) {
  act(() => {
    useSnackbarStore.getState().show(
      onAction
        ? { message: 'Removed from your library', actionLabel: 'Undo', onAction }
        : { message: 'Copied support@getculprit.app' },
    );
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  act(() => useSnackbarStore.getState().hide());
  useSnackbarStore.setState({ payload: null, visible: false });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Snackbar — the daylight ground (CUL-1691)', () => {
  it('renders nothing before the first show', () => {
    const view = render(<Snackbar />);
    expect(view.toJSON()).toBeNull();
  });

  it('puts its shadow on an opaque ground', () => {
    const view = render(<Snackbar />);
    seed(jest.fn());
    const grounds = shadowedGrounds(view.UNSAFE_root);
    expect(grounds.length).toBeGreaterThan(0);
    for (const g of grounds) expect(g).toMatch(OPAQUE_HEX);
    expect(grounds).toContain(theme.colorSurface);
  });

  it('reads the message and the action in the light-ground inks', () => {
    const view = render(<Snackbar />);
    seed(jest.fn());
    expect(color(view.getByText('Removed from your library') as never)).toBe(theme.colorTextPrimary);
    expect(color(view.getByText('Undo') as never)).toBe(colorRoles.action.onLight);
  });

  it('shows a message with no action as a message alone', () => {
    const view = render(<Snackbar />);
    seed();
    expect(color(view.getByText('Copied support@getculprit.app') as never)).toBe(theme.colorTextPrimary);
    expect(view.queryByRole('button')).toBeNull();
  });

  it('runs the action from its button', () => {
    const onAction = jest.fn();
    const view = render(<Snackbar />);
    seed(onAction);
    fireEvent.press(view.getByRole('button', { name: 'Undo' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});

// CUL-1691 PR 4 — the card's entry and exit (spec §2.3). Every expectation reads its
// number from COMPLETION_MOTION, never a literal, so a retuned constant moves both.
describe('Snackbar — the card\'s entry and exit (CUL-1691 PR 4)', () => {
  const M = COMPLETION_MOTION;
  let timing: jest.SpyInstance;
  let spring: jest.SpyInstance;

  function setReduced(reduceMotion: boolean) {
    act(() => useReducedMotionStore.setState({ reduceMotion }));
  }
  function translateYOf(view: ReturnType<typeof render>): number {
    const wrapper = view.UNSAFE_root.findAll(
      (n: { type: unknown; props: { style?: unknown } }) => typeof n.type !== 'string' && Array.isArray((StyleSheet.flatten(n.props.style as never) as { transform?: unknown })?.transform),
    )[0];
    const t = (StyleSheet.flatten(wrapper.props.style) as { transform: { translateY: unknown }[] }).transform;
    const v = t[0].translateY as { __getValue?: () => number } | number;
    return typeof v === 'number' ? v : v.__getValue!();
  }
  const configs = (spy: jest.SpyInstance) => spy.mock.calls.map((c) => c[1] as Record<string, unknown>);

  beforeEach(() => {
    timing = jest.spyOn(Animated, 'timing');
    spring = jest.spyOn(Animated, 'spring');
  });
  afterEach(() => {
    timing.mockRestore();
    spring.mockRestore();
    act(() => useReducedMotionStore.setState({ reduceMotion: null }));
  });

  it('animates nothing on mount with nothing shown', () => {
    setReduced(false);
    render(<Snackbar />);
    expect(timing).not.toHaveBeenCalled();
    expect(spring).not.toHaveBeenCalled();
  });

  it('enters as the card does: fades in over groundInMs and rises riseFromPt on the card spring', () => {
    setReduced(false);
    const view = render(<Snackbar />);
    seed(jest.fn());
    expect(configs(timing)).toEqual([
      expect.objectContaining({ toValue: 1, duration: M.groundInMs, easing: EASE.fade, useNativeDriver: true }),
    ]);
    expect(configs(spring)).toEqual([
      expect.objectContaining({ toValue: 0, useNativeDriver: true, ...M.riseSpring }),
    ]);
    // The rise starts riseFromPt below rest.
    expect(translateYOf(view)).toBe(M.riseFromPt);
  });

  it('leaves as the card does: fades out and drifts exitDriftPt over exitMs, in cubic', () => {
    setReduced(false);
    render(<Snackbar />);
    seed(jest.fn());
    timing.mockClear();
    spring.mockClear();
    act(() => useSnackbarStore.getState().hide());
    expect(configs(timing)).toEqual([
      expect.objectContaining({ toValue: 0, duration: M.exitMs, easing: EASE.exit, useNativeDriver: true }),
      expect.objectContaining({ toValue: M.exitDriftPt, duration: M.exitMs, easing: EASE.exit, useNativeDriver: true }),
    ]);
    expect(spring).not.toHaveBeenCalled();
  });

  it('does not replay the entry when a second show lands over a visible Snackbar', () => {
    setReduced(false);
    const view = render(<Snackbar />);
    seed(jest.fn());
    timing.mockClear();
    spring.mockClear();
    act(() => useSnackbarStore.getState().show({ message: 'Copied support@getculprit.app' }));
    expect(view.getByText('Copied support@getculprit.app')).toBeTruthy();
    expect(timing).not.toHaveBeenCalled();
    expect(spring).not.toHaveBeenCalled();
  });

  it('re-enters from its first frame when shown again after an exit', () => {
    setReduced(false);
    const view = render(<Snackbar />);
    seed(jest.fn());
    // A native-driver value never moves under jest, so the exit's two timings jump to
    // their end frame: the drift is left at exitDriftPt, as a finished exit leaves it.
    const jump = (value: Animated.Value, cfg: { toValue: number }) =>
      ({ start: (cb?: Parameters<Animated.CompositeAnimation['start']>[0]) => { value.setValue(cfg.toValue); cb?.({ finished: true }); }, stop() {}, reset() {} }) as never;
    timing.mockImplementationOnce(jump).mockImplementationOnce(jump);
    act(() => useSnackbarStore.getState().hide());
    expect(translateYOf(view)).toBe(M.riseFromPt + M.exitDriftPt);
    spring.mockClear();
    seed(jest.fn());
    expect(spring).toHaveBeenCalledTimes(1);
    expect(translateYOf(view)).toBe(M.riseFromPt);
  });

  describe('Reduce Motion', () => {
    it('crossfades in over crossfadeMs and never translates', () => {
      setReduced(true);
      const view = render(<Snackbar />);
      seed(jest.fn());
      expect(configs(timing)).toEqual([
        expect.objectContaining({ toValue: 1, duration: M.crossfadeMs, useNativeDriver: true }),
      ]);
      expect(spring).not.toHaveBeenCalled();
      expect(translateYOf(view)).toBe(0);
    });

    it('leaves on opacity alone', () => {
      setReduced(true);
      const view = render(<Snackbar />);
      seed(jest.fn());
      timing.mockClear();
      act(() => useSnackbarStore.getState().hide());
      expect(configs(timing)).toEqual([
        expect.objectContaining({ toValue: 0, duration: M.exitMs, easing: EASE.exit, useNativeDriver: true }),
      ]);
      expect(translateYOf(view)).toBe(0);
    });
  });
});

// CUL-1709 — the Snackbar is heard (C-44). The message carries an Android live region and
// `useLiveRegionAnnouncement` is its iOS half, handed the message itself. What a blind
// owner needs: every show spoken (a word swap and a repeat of the same words included),
// nothing spoken on the way out, and an Undo they can only reach while it can be seen.
describe('Snackbar — announced to a screen reader (CUL-1709)', () => {
  let announce: jest.SpyInstance;
  const originalOS = Platform.OS;

  beforeEach(() => {
    // React Native's jest preset already makes this a mock, which spyOn hands back with
    // every earlier test's calls on it: clear it, or this suite reads the others' words.
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    announce.mockClear();
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'ios' });
  });
  afterEach(() => {
    announce.mockRestore();
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOS });
  });

  const spoken = () => announce.mock.calls.map((c) => c[0]);

  it('speaks the message on show, and nothing before it', () => {
    render(<Snackbar />);
    expect(announce).not.toHaveBeenCalled();
    seed(jest.fn());
    expect(spoken()).toEqual([UNDO_SAID]);
  });

  it('puts the Android live region on the node whose words iOS speaks', () => {
    const view = render(<Snackbar />);
    seed(jest.fn());
    expect(view.getByText('Removed from your library').props.accessibilityLiveRegion).toBe('polite');
    expect(spoken()).toEqual([UNDO_SAID]);
  });

  it('speaks a word swap over a visible Snackbar', () => {
    render(<Snackbar />);
    seed(jest.fn());
    act(() => useSnackbarStore.getState().show({ message: 'Copied support@getculprit.app' }));
    expect(spoken()).toEqual([UNDO_SAID, 'Copied support@getculprit.app']);
  });

  it('speaks the same words again when they are a second show', () => {
    render(<Snackbar />);
    seed(jest.fn());
    seed(jest.fn());
    expect(spoken()).toEqual([UNDO_SAID, UNDO_SAID]);
  });

  it('speaks a delayed show when it appears, not when it is armed', () => {
    render(<Snackbar />);
    act(() => {
      useSnackbarStore.getState().show({ message: 'Password updated' }, { delayMs: 300 });
    });
    expect(announce).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(300));
    expect(spoken()).toEqual(['Password updated']);
  });

  it('says nothing on the way out: the dwell ending, a hide or the action', () => {
    render(<Snackbar />);
    seed(jest.fn());
    announce.mockClear();
    act(() => jest.advanceTimersByTime(5000));
    seed(jest.fn());
    announce.mockClear();
    act(() => useSnackbarStore.getState().runAction());
    expect(announce).not.toHaveBeenCalled();
  });

  // CUL-3261: a line that stepped aside for a completion card returns as the SAME payload (its
  // caller still finds it by identity), and is still a new show: heard again.
  it('speaks a line again when it returns after a completion card, the same payload revealed again', () => {
    const cards = { visible: false, incoming: null as unknown, payload: null as unknown };
    const listeners = new Set<() => void>();
    const ping = (): void => listeners.forEach((l) => l());
    bindSnackbarBerth({ getState: () => cards, subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); } });
    try {
      const view = render(<Snackbar />);
      const line = { message: 'Removed from your library', actionLabel: 'Undo', onAction: jest.fn() };
      act(() => useSnackbarStore.getState().show(line));
      const first = view.getByText('Removed from your library');
      act(() => { cards.visible = true; cards.payload = { eventId: 'e1' }; ping(); });
      expect(useSnackbarStore.getState().visible).toBe(false);
      act(() => { cards.visible = false; cards.payload = null; ping(); });
      act(() => jest.advanceTimersByTime(SNACKBAR_QUEUE_GAP_MS));
      expect(useSnackbarStore.getState().payload).toBe(line);
      expect(spoken()).toEqual([UNDO_SAID, UNDO_SAID]);
      // A new node, so TalkBack hears the live region again (the card is keyed by the reveal).
      expect(view.getByText('Removed from your library')).not.toBe(first);
    } finally {
      bindSnackbarBerth({ getState: () => ({ visible: false, incoming: null, payload: null }), subscribe: () => () => undefined });
    }
  });

  it('keeps Undo reachable while shown and hides it from a screen reader once gone', () => {
    const view = render(<Snackbar />);
    seed(jest.fn());
    expect(view.getByRole('button', { name: 'Undo' })).toBeTruthy();
    act(() => useSnackbarStore.getState().hide());
    // Still mounted for the fade, but out of the accessibility tree.
    expect(view.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(view.getByText('Undo', { includeHiddenElements: true })).toBeTruthy();
  });
});

// CUL-3215 — an Undo toast under assistive tech. The root Snackbar reads the OS and hands the bar
// the answer: a screen reader on either platform, and on Android any accessibility service (how
// Switch Access shows itself). With neither, the toast is today's 5 s, exactly. Either way it is
// said once per reveal, however long it stays.
describe('Snackbar — under assistive tech (CUL-3215)', () => {
  const originalOS = Platform.OS;
  type Listener = (on: boolean) => void;
  let listeners: Record<string, Listener>;
  let announce: jest.SpyInstance;

  const as = (os: 'ios' | 'android') => Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });

  function stubOs(reader: boolean, service: boolean) {
    listeners = {};
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(reader);
    // The preset's mocks carry every earlier test's calls: clear before counting.
    jest.spyOn(AccessibilityInfo, 'isAccessibilityServiceEnabled').mockResolvedValue(service).mockClear();
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((name: string, l: Listener) => {
      listeners[name] = l;
      return { remove: jest.fn() };
    }) as never);
  }

  // The OS answers on a promise: let it land.
  async function mountRead() {
    const view = render(<Snackbar />);
    await act(async () => { await Promise.resolve(); });
    return view;
  }

  beforeEach(() => {
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    announce.mockClear();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    setSnackbarAssistive(false);
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOS });
  });

  const up = () => useSnackbarStore.getState().visible;

  it('with neither on, an Undo toast hides at 5 s exactly, as today', async () => {
    as('ios');
    stubOs(false, false);
    await mountRead();
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(4999));
    expect(up()).toBe(true);
    act(() => jest.advanceTimersByTime(1));
    expect(up()).toBe(false);
  });

  it('with VoiceOver on, an Undo toast stays up for the assistive dwell and is said once', async () => {
    as('ios');
    stubOs(true, false);
    const view = await mountRead();
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1));
    expect(up()).toBe(true);
    expect(view.getByRole('button', { name: 'Undo' })).toBeTruthy();
    act(() => jest.advanceTimersByTime(1));
    expect(up()).toBe(false);
    expect(announce.mock.calls.map((c) => c[0])).toEqual([UNDO_SAID]);
  });

  it('with VoiceOver on, a toast with no action keeps its own 5 s', async () => {
    as('ios');
    stubOs(true, false);
    await mountRead();
    seed();
    act(() => jest.advanceTimersByTime(5000));
    expect(up()).toBe(false);
  });

  it('on Android an accessibility service alone (Switch Access) gives the assistive dwell, with one live-region node', async () => {
    as('android');
    stubOs(false, true);
    const view = await mountRead();
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1));
    expect(up()).toBe(true);
    expect(view.getAllByText('Removed from your library')).toHaveLength(1);
    // Android speaks through the live region, never the iOS announcement: no double speech.
    expect(announce).not.toHaveBeenCalled();
  });

  it('on iOS it never asks for an accessibility service, which is Android-only', async () => {
    as('ios');
    stubOs(false, true);
    await mountRead();
    expect(AccessibilityInfo.isAccessibilityServiceEnabled).not.toHaveBeenCalled();
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(5000));
    expect(up()).toBe(false);
  });

  it('VoiceOver turned on under a visible Undo toast keeps it up for the assistive dwell, not said again', async () => {
    as('ios');
    stubOs(false, false);
    await mountRead();
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(4000));
    act(() => listeners.screenReaderChanged(true));
    act(() => jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1));
    expect(up()).toBe(true);
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('VoiceOver turned off again: the next Undo toast is back to 5 s', async () => {
    as('ios');
    stubOs(true, false);
    await mountRead();
    act(() => listeners.screenReaderChanged(false));
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(5000));
    expect(up()).toBe(false);
  });

  it('says where the Undo is: the iOS announcement and the Android live region carry the same spoken line, the words on screen unchanged', async () => {
    as('android');
    stubOs(false, false);
    const view = await mountRead();
    seed(jest.fn());
    const node = view.getByText('Removed from your library');
    expect(node.props.accessibilityLabel).toBe(UNDO_SAID);
    expect(node.props.accessibilityLiveRegion).toBe('polite');
  });

  it('a line with no action is said as its own words, nothing added', () => {
    expect(snackbarSpokenLine('Copied support@getculprit.app', undefined, false)).toBe('Copied support@getculprit.app');
    expect(snackbarSpokenLine('Copied', 'Undo', false)).toBe('Copied');
    expect(snackbarSpokenLine('Recheck cleared · 3 Jan', 'Undo', true)).toBe('Recheck cleared, 3 Jan. Undo is at the bottom of the screen.');
    expect(snackbarSpokenLine('Taken off the visit.', 'Undo', true)).toBe('Taken off the visit. Undo is at the bottom of the screen.');
  });

  // CUL-3277: the completion cards say the same sentence, so the toast reads it from the one
  // helper they read rather than spelling it a second time. The words above stay pinned.
  it('reads where the action is from the helper the completion cards share', () => {
    const spy = jest.spyOn(actionWhere, 'actionAtBottomLine').mockImplementation((label) => `<<${label}>>`);
    try {
      expect(snackbarSpokenLine('Taken off the visit.', 'Undo', true)).toBe('Taken off the visit. <<Undo>>');
    } finally {
      spy.mockRestore();
    }
  });

  it('a first read that answers after a change event never overwrites the newer answer', async () => {
    as('ios');
    listeners = {};
    let answer: (on: boolean) => void = () => {};
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockReturnValue(new Promise<boolean>((r) => { answer = r; }));
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((name: string, l: Listener) => {
      listeners[name] = l;
      return { remove: jest.fn() };
    }) as never);
    render(<Snackbar />);
    act(() => listeners.screenReaderChanged(true));
    await act(async () => { answer(false); await Promise.resolve(); });
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1));
    expect(up()).toBe(true);
  });
});

describe('Snackbar — iOS Switch Control with VoiceOver off (CUL-3215, modules/switch-control)', () => {
  const originalOS = Platform.OS;
  let switchListener: ((e: { running: boolean }) => void) | null;
  let readerListener: ((on: boolean) => void) | null;

  const as = (os: 'ios' | 'android' | 'web') => Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
  const up = () => useSnackbarStore.getState().visible;

  // VoiceOver off and (on Android) no accessibility service, so Switch Control is the only source.
  function stub(running: boolean | Promise<boolean>) {
    switchListener = null;
    readerListener = null;
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
    jest.spyOn(AccessibilityInfo, 'isAccessibilityServiceEnabled').mockResolvedValue(false);
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((name: string, l: (on: boolean) => void) => {
      if (name === 'screenReaderChanged') readerListener = l;
      return { remove: jest.fn() };
    }) as never);
    mockSwitchControl = {
      isRunning: jest.fn(() => (typeof running === 'boolean' ? Promise.resolve(running) : running)),
      addListener: jest.fn((_name: string, l: (e: { running: boolean }) => void) => {
        switchListener = l;
        return { remove: jest.fn() };
      }),
    };
    return mockSwitchControl;
  }

  async function mountRead() {
    const view = render(<Snackbar />);
    await act(async () => { await Promise.resolve(); });
    return view;
  }

  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    mockSwitchControl = null;
    setSnackbarAssistive(false);
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOS });
  });

  it('Switch Control on, VoiceOver off: an Undo toast stays up the full assistive dwell', async () => {
    as('ios');
    stub(true);
    const view = await mountRead();
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1));
    expect(up()).toBe(true);
    expect(view.getByRole('button', { name: 'Undo' })).toBeTruthy();
    act(() => jest.advanceTimersByTime(1));
    expect(up()).toBe(false);
  });

  it('Switch Control on: a toast with no action keeps its own 5 s', async () => {
    as('ios');
    stub(true);
    await mountRead();
    seed();
    act(() => jest.advanceTimersByTime(5000));
    expect(up()).toBe(false);
  });

  it('Switch Control off and everything else off: an Undo toast hides at 5 s exactly, as today', async () => {
    as('ios');
    stub(false);
    await mountRead();
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(4999));
    expect(up()).toBe(true);
    act(() => jest.advanceTimersByTime(1));
    expect(up()).toBe(false);
  });

  it('Switch Control turned on under a visible Undo toast keeps it up for the assistive dwell from then', async () => {
    as('ios');
    stub(false);
    await mountRead();
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(4000));
    act(() => switchListener?.({ running: true }));
    act(() => jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1));
    expect(up()).toBe(true);
    act(() => jest.advanceTimersByTime(1));
    expect(up()).toBe(false);
  });

  it('Switch Control turned off again: the next Undo toast is back to 5 s', async () => {
    as('ios');
    stub(true);
    await mountRead();
    act(() => switchListener?.({ running: false }));
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(5000));
    expect(up()).toBe(false);
  });

  it('Switch Control off never turns off a VoiceOver that is on: the sources are or-ed', async () => {
    as('ios');
    stub(true);
    await mountRead();
    act(() => readerListener?.(true));
    act(() => switchListener?.({ running: false }));
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1));
    expect(up()).toBe(true);
  });

  it('a first read that answers after a change event never overwrites the newer answer', async () => {
    as('ios');
    let answer: (on: boolean) => void = () => {};
    stub(new Promise<boolean>((r) => { answer = r; }));
    render(<Snackbar />);
    act(() => switchListener?.({ running: true }));
    await act(async () => { answer(false); await Promise.resolve(); });
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(SNACKBAR_ASSISTIVE_DWELL_MS - 1));
    expect(up()).toBe(true);
  });

  it('a read that fails leaves Switch Control off: today\'s 5 s', async () => {
    as('ios');
    stub(Promise.reject(new Error('no answer')));
    await mountRead();
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(5000));
    expect(up()).toBe(false);
  });

  it('a binary without the module (null) gives today\'s 5 s and never throws', async () => {
    as('ios');
    stub(true);
    mockSwitchControl = null;
    await mountRead();
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(5000));
    expect(up()).toBe(false);
  });

  it.each(['android', 'web'] as const)('on %s the module is never called, and a running flag changes nothing', async (os) => {
    as(os);
    const sc = stub(true);
    await mountRead();
    expect(sc.isRunning).not.toHaveBeenCalled();
    expect(sc.addListener).not.toHaveBeenCalled();
    seed(jest.fn());
    act(() => jest.advanceTimersByTime(5000));
    expect(up()).toBe(false);
  });

  it('lets go of the change notice when the bar unmounts', async () => {
    as('ios');
    const sc = stub(false);
    const view = await mountRead();
    const sub = sc.addListener.mock.results[0].value as { remove: jest.Mock };
    view.unmount();
    expect(sub.remove).toHaveBeenCalledTimes(1);
  });
});
