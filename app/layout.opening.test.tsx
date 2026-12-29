import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as SplashScreen from 'expo-splash-screen';
import RootLayout from './_layout';
import { HOLD_CEILING_MS, MEASURE_WITHIN_MS, PHOTO_WAIT_MS } from '../lib/opening';
import { CRASH_COPY } from '../components/CrashScreen';
import { openingHandover } from '../components/motion/openingHandover';
import { useAuthStore } from '../store/authStore';
import { useCrashStore } from '../store/crashStore';
import {
  notePhotoSettled, noteSignalAnswered, noteWelcomeMark, __resetOpeningForTest, useOpeningStore,
} from '../store/openingStore';
import { usePetStore } from '../store/petStore';
import { useReducedMotionStore } from '../store/reducedMotionStore';
import { resetCrashHandlersForTest } from '../lib/crashHandlers';

// Every launch route, driven through the real root layout, the real welcome screen and the
// real cold start (CUL-3360). Only the router, the session's storage and the layout's other
// hosts stand in. Whether the welcome screen drew itself is counted at
// every render of it, never sampled at the end. The test renderer's native clock
// plays any stretch of film in one frame, so lengths are `OpeningFilm.test.tsx`'s to hold.

// ─── The router: one route at a time, `replace` moves it ────────────────────────────────
let mockRoute = '/(auth)';
const mockMoves: { to: string; slides: boolean }[] = [];
const mockListeners = new Set<() => void>();
let mockStill: Record<string, boolean> = {};
const mockGo = (to: string) => {
  mockMoves.push({ to, slides: !mockStill[to.split('/')[1]] });
  mockRoute = to;
  mockListeners.forEach((l) => l());
};
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  const { Text: T, View: V } = jest.requireActual('react-native');
  const useRoute = () =>
    React.useSyncExternalStore((l: () => void) => { mockListeners.add(l); return () => mockListeners.delete(l); }, () => mockRoute);
  const Screen = () => null;
  const Stack = ({ children }: { children: unknown }) => {
    const route = useRoute();
    React.Children.forEach(children, (c: { props?: { name?: string; options?: { animation?: string } } }) => {
      if (c?.props?.name) mockStill[c.props.name] = c.props.options?.animation === 'none';
    });
    const Landing = jest.requireActual('./(auth)/index').default;
    if (route === '/(auth)') return <Landing />;
    return <V testID={`route ${route}`}><T>{route}</T></V>;
  };
  Stack.Screen = Screen;
  return {
    Stack,
    router: { replace: (to: string) => mockGo(to), push: jest.fn(), canDismiss: () => false, dismissAll: jest.fn() },
    useSegments: () => useRoute().split('/').filter(Boolean),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(() => cb(), [cb]),
  };
});

// ─── The launch: what opened it, and what its session read says ─────────────────────────
let mockLink: string | null = null;
let mockResponse: object | null = null;
jest.mock('expo-linking', () => ({ getLinkingURL: () => mockLink, addEventListener: () => ({ remove: () => {} }) }));
jest.mock('expo-notifications', () => ({
  getLastNotificationResponse: () => { if (mockResponse instanceof Error) throw mockResponse; return mockResponse; },
}));
type Answer = { data: { session: unknown }; error: unknown };
let mockAnswer: (a: Answer) => void = () => {};
let mockOnAuth: (event: string, session: unknown) => Promise<void> = async () => {};
jest.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => new Promise((r) => { mockAnswer = r as typeof mockAnswer; }),
      startAutoRefresh: jest.fn(async () => {}),
      onAuthStateChange: (cb: typeof mockOnAuth) => { mockOnAuth = cb; return { data: { subscription: { unsubscribe: () => {} } } }; },
    },
  },
}));
let mockGate = false;
let mockPhase: unknown = null;
jest.mock('../store/authStore', () => ({
  ...jest.requireActual('../store/authStore'),
  loadPersistedRecoveryGate: async () => mockGate,
  releaseRecoveryGate: jest.fn(async () => {}),
}));
const mockHandleRecovery = jest.fn(async (_url: string) => {});
jest.mock('../lib/recoveryDeepLink', () => ({
  handleRecoveryDeepLink: (url: string) => mockHandleRecovery(url),
  abandonRecovery: jest.fn(async () => {}),
  loadRecoveryPhase: async () => mockPhase,
  clearRecoveryPhase: jest.fn(async () => {}),
  discardInterruptedRecovery: async () => true,
}));
const mockNoSessionShare = jest.fn();
jest.mock('../lib/sharedLink', () => ({
  clearSharedLinkOnReturn: jest.fn(), clearSharedLinkWithoutSession: () => mockNoSessionShare(), ensureShareBinding: jest.fn(),
}));
const mockPurge = jest.fn(async () => 'none');
jest.mock('../lib/phoneClips', () => ({ purgeStaleClipHold: () => mockPurge() }));
jest.mock('../lib/session', () => ({
  // The real wipe's first act: every read in flight is of a session that has gone.
  wipeLocalSession: async () => { jest.requireActual('../lib/signOutEpoch').notifySignedOut(); },
  clipWipeForSignOut: () => ({ kind: 'purge' }), consumeClipLossConfirmation: () => false,
}));

// ─── The layout's other hosts, none of them this row's ──────────────────────────────────
jest.mock('expo-font', () => ({ useFonts: () => [true, null] }));
jest.mock('../lib/fonts', () => ({ fontMap: {} }));
jest.mock('../lib/db', () => ({ initDb: async () => {} }));
jest.mock('../lib/storage', () => ({}));
jest.mock('../lib/screenOrientation', () => ({ lockPortrait: async () => {} }));
jest.mock('../lib/retiredStorage', () => ({ purgeRetiredStorage: () => {} }));
jest.mock('../lib/reportKeep', () => ({ currentKeepUser: async () => null, noteSignedOutKeepLoss: async () => {}, pendingKeepCount: async () => 0 }));
jest.mock('../lib/examRoomCopy', () => ({ clearExamCopy: () => {} }));
jest.mock('../lib/betaFeatures', () => ({ hydrateBetaOptIns: async () => {} }));
jest.mock('../hooks/useSync', () => ({ useSync: () => {} }));
jest.mock('../hooks/useSyncTimezone', () => ({ useSyncTimezone: () => {} }));
const mockClaimHook = jest.fn();
jest.mock('../hooks/useClaimSignUpName', () => ({ useClaimSignUpName: () => mockClaimHook() }));
jest.mock('../hooks/useWidgetSnapshots', () => ({ useWidgetSnapshots: () => {} }));
jest.mock('../hooks/useNotificationScheduling', () => ({ useNotificationScheduling: () => {} }));
jest.mock('../hooks/useFollowUps', () => ({ useFollowUpNotificationSync: () => {} }));
jest.mock('../hooks/useVetReminders', () => ({ useVetReminderSync: () => {} }));
let mockRaw: Record<string, unknown> = {};
jest.mock('../hooks/useAppConfig', () => ({
  initAppConfig: async () => {}, refreshAppConfig: async () => {}, useAllowlistFlagsRaw: () => mockRaw,
}));
jest.mock('../components/ui/MealCompletionCard', () => ({ MealCompletionCard: () => null }));
jest.mock('../components/ui/MedicationCompletionCard', () => ({ MedicationCompletionCard: () => null }));
jest.mock('../components/ui/NamedCompletionCard', () => ({ NamedCompletionCard: () => null }));
jest.mock('../components/ui/Snackbar', () => ({ Snackbar: () => null }));
jest.mock('../components/log/IntakeDoorHost', () => ({ IntakeDoorHost: () => null }));
jest.mock('../components/log/LogSheetHost', () => ({ LogSheetHost: () => null }));
jest.mock('../components/reportV2/PendingReportKeepsHost', () => ({ PendingReportKeepsHost: () => null }));
jest.mock('../components/ColdStartOverlay', () => ({ ColdStartOverlay: () => null }));
jest.mock('../components/motion/FlightHost', () => ({ FlightHost: () => null }));
let mockActive = true;
const mockActiveListeners = new Set<() => void>();
jest.mock('../hooks/useAppActive', () => {
  const React = jest.requireActual('react');
  return {
    useAppActive: () =>
      React.useSyncExternalStore((l: () => void) => { mockActiveListeners.add(l); return () => mockActiveListeners.delete(l); }, () => mockActive),
  };
});
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(async () => true), setOptions: jest.fn(), hideAsync: jest.fn(async () => {}),
}));
jest.mock('react-native-safe-area-context', () => {
  const { View: V } = jest.requireActual('react-native');
  return { SafeAreaView: V, useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) };
});
let mockFontScale = 1;
/** Every render of the welcome screen's own drawing, counted at the render: its ground is the
 *  first thing it draws whenever it draws itself. */
let mockWelcomeDrawn = 0;
jest.mock('../components/onboarding/NightHeroGround', () => ({ NightHeroGround: () => { mockWelcomeDrawn += 1; return null; } }));
const mockBar = jest.fn();
jest.mock('expo-status-bar', () => ({ StatusBar: ({ style }: { style: string }) => { mockBar(style); return null; }, useVerticalBarEdgeIOS: () => null }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true, default: () => ({ width: 393, height: 852, scale: 3, fontScale: mockFontScale }),
}));

const HIDDEN = { includeHiddenElements: true } as const;

/** React Native's own door to the native animations. It ships no types. */
const NATIVE = (jest.requireActual('react-native/src/private/animated/NativeAnimatedHelper') as {
  default: { API: { startAnimatingNode: (...args: unknown[]) => void } };
}).default.API;
const SESSION = { user: { id: 'owner-1' } };
const hide = SplashScreen.hideAsync as jest.Mock;
const options = SplashScreen.setOptions as jest.Mock;
const film = () => screen.queryByTestId('opening-film', HIDDEN);
const cover = () => screen.queryByTestId('opening', HIDDEN);
const plus = () => (openingHandover.plus as unknown as { __getValue: () => number }).__getValue();
/** In short steps, since React draws nothing until an `act` ends. */
async function wait(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 20) await act(async () => { await jest.advanceTimersByTimeAsync(Math.min(20, left)); });
}


async function launch(memory: Partial<ReturnType<typeof useOpeningStore.getState>> = {}): Promise<void> {
  const on = { read: true, enabled: true, wanted: true, lastLongDay: null, stage: 'covering' as const, ...memory };
  __resetOpeningForTest(on.enabled ? on : { ...on, stage: 'over' });
  render(<RootLayout />);
  await act(async () => {});
}
async function sessionReads(session: unknown, error: unknown = null): Promise<void> {
  await act(async () => { mockAnswer({ data: { session }, error }); });
}
/** The first frame is laid out, so the launch picture may go. */
async function firstFrame(): Promise<void> {
  await act(async () => { fireEvent(screen.getByTestId('opening', HIDDEN), 'layout', { nativeEvent: { layout: {} } }); });
  await wait(20);
}
function homeDraws(): void {
  usePetStore.setState({ activePet: { id: 'p1', name: 'Nyx' } as never, isOnboarded: true, petsLoaded: true });
  notePhotoSettled('p1');
  noteSignalAnswered('p1');
}
/** What the film says once its night has left the clock. The film's own timing of it is pinned
 *  in `OpeningFilm.test.tsx`; here one frame would pass it by. */
function clockOutOfTheNight(): void {
  const [film] = screen.UNSAFE_root.findAll((n: { props: Record<string, unknown> }) => typeof n.props.onClockDark === 'function');
  act(() => { film.props.onClockDark(); });
}
/** The welcome screen has drawn itself under the cover, and its logo reports its place. The
 *  test renderer lays nothing out, so the report is made here; `(auth)/index.test.tsx` holds
 *  the screen to making it. */
async function logoLaidOut(): Promise<void> {
  expect(screen.getByText('Culprit', HIDDEN)).toBeTruthy();
  await act(async () => { noteWelcomeMark({ x: 110, y: 180, size: 173 }); });
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 2, 14, 9, 0) });
  jest.clearAllMocks();
  mockRoute = '/(auth)';
  mockMoves.length = 0;
  mockStill = {};
  mockLink = null;
  mockResponse = null;
  mockGate = false;
  mockPhase = null;
  mockActive = true;
  mockFontScale = 1;
  mockRaw = {};
  mockWelcomeDrawn = 0;
  resetCrashHandlersForTest();
  useCrashStore.setState({ crashed: false, retriedAt: null });
  useReducedMotionStore.setState({ reduceMotion: false, gateOpen: true });
  usePetStore.getState().reset();
  useAuthStore.setState({
    session: null, user: null, isLoading: true, recoveryInProgress: false, recoveryExchangePending: false,
    recoveryScreen: null, recoveryUserId: null, deliberateSignOut: false, justDeletedAccount: false,
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('signed in', () => {
  it('goes from the launch picture to Home: the welcome screen never draws and nothing slides', async () => {
    await launch();
    // CUL-3440: the only thing that moves a sign up name to the profile runs from here.
    expect(mockClaimHook).toHaveBeenCalled();
    expect(hide).not.toHaveBeenCalled();
    await sessionReads(SESSION);
    expect(mockMoves).toEqual([{ to: '/(tabs)', slides: false }]);
    expect(film()).toBeTruthy();
    // The picture stays until the film's first frame is laid out under it.
    expect(hide).not.toHaveBeenCalled();
    await firstFrame();
    expect(options).toHaveBeenLastCalledWith(expect.objectContaining({ fade: false }));
    expect(hide).toHaveBeenCalledTimes(1);
    expect(plus()).toBe(0);
    act(homeDraws);
    for (let i = 0; i < 80; i += 1) { await wait(50); }
    expect(film()).toBeNull();
    expect(cover()).toBeNull();
    expect(plus()).toBe(1);
    expect(mockWelcomeDrawn).toBe(0);
    expect(useOpeningStore.getState().lastLongDay).toBe('2027-03-14');
  });

  it('a slow session: the film starts without it, and the welcome screen still never draws', async () => {
    await launch();
    await wait(299);
    expect(film()).toBeNull();
    await wait(1);
    expect(film()).toBeTruthy();
    await firstFrame();
    await wait(2500);
    await sessionReads(SESSION);
    act(homeDraws);
    for (let i = 0; i < 60; i += 1) { await wait(50); }
    expect(cover()).toBeNull();
    expect(mockMoves).toEqual([{ to: '/(tabs)', slides: false }]);
    expect(mockWelcomeDrawn).toBe(0);
  });

  it('waits on the finished logo for Home, and no longer than the ceiling', async () => {
    await launch({ lastLongDay: '2027-03-14' });
    await sessionReads(SESSION);
    await firstFrame();
    await wait(HOLD_CEILING_MS - 100);
    expect(plus()).toBe(0);
    expect(film()).toBeTruthy();
    await wait(300);
    expect(cover()).toBeNull();
    expect(plus()).toBe(1);
  });

  it.each(['pet', 'signal'] as const)('does not fold while the %s has not answered', async (missing) => {
    await launch({ lastLongDay: '2027-03-14' });
    await sessionReads(SESSION);
    await firstFrame();
    act(() => {
      if (missing !== 'pet') usePetStore.setState({ activePet: { id: 'p1', name: 'Nyx' } as never });
      notePhotoSettled('p1');
      if (missing !== 'signal') noteSignalAnswered('p1');
    });
    await wait(2500);
    expect(film()).toBeTruthy();
    act(homeDraws);
    await wait(1400);
    expect(cover()).toBeNull();
  });

  it('waits for the photo once the Signal has answered, and only a moment (CUL-3389)', async () => {
    await launch({ lastLongDay: '2027-03-14' });
    await sessionReads(SESSION);
    await firstFrame();
    await wait(300);
    act(() => {
      usePetStore.setState({ activePet: { id: 'p1', name: 'Nyx' } as never });
      noteSignalAnswered('p1');
    });
    await wait(PHOTO_WAIT_MS - 100);
    expect(film()).toBeTruthy();
    // Past it, the fold: a frame of it in this renderer.
    await wait(200);
    expect(cover()).toBeNull();
  });

  it('a tap goes straight to the end, with the + in place, and a long one still counts', async () => {
    await launch();
    await sessionReads(SESSION);
    await firstFrame();
    await wait(600);
    act(() => { fireEvent(screen.getByTestId('opening-skip', HIDDEN), 'pressIn'); });
    expect(cover()).toBeNull();
    expect(plus()).toBe(1);
    expect(useOpeningStore.getState().lastLongDay).toBe('2027-03-14');
  });

  it('a tap before there is a Home keeps the logo up, then goes at once, never on the welcome screen', async () => {
    await launch();
    await wait(300);
    await firstFrame();
    act(() => { fireEvent(screen.getByTestId('opening-skip', HIDDEN), 'pressIn'); });
    await wait(1000);
    expect(film()).toBeTruthy();
    await sessionReads(SESSION);
    expect(cover()).toBeNull();
    expect(mockWelcomeDrawn).toBe(0);
  });

  it('the clock turns dark over Home when the film says so', async () => {
    await launch();
    await sessionReads(SESSION);
    await firstFrame();
    clockOutOfTheNight();
    expect(mockBar).toHaveBeenLastCalledWith('dark');
  });

  it('a safety finding never waits behind the opening for a photo', async () => {
    await launch({ lastLongDay: '2027-03-14' });
    await sessionReads(SESSION);
    await firstFrame();
    act(() => {
      usePetStore.setState({ activePet: { id: 'p1', name: 'Nyx' } as never });
      noteSignalAnswered('p1', true);
    });
    await wait(300);
    expect(cover()).toBeNull();
  });

  it('leaving the app before there is a Home waits behind plain night', async () => {
    await launch();
    await wait(300);
    await firstFrame();
    act(() => { mockActive = false; mockActiveListeners.forEach((l) => l()); });
    expect(film()).toBeNull();
    expect(cover()).toBeTruthy();
    await sessionReads(SESSION);
    expect(cover()).toBeNull();
    expect(mockWelcomeDrawn).toBe(0);
  });

  it('leaving the app ends it, and coming back plays nothing', async () => {
    await launch();
    await sessionReads(SESSION);
    await firstFrame();
    const setActive = (on: boolean) => act(() => { mockActive = on; mockActiveListeners.forEach((l) => l()); });
    setActive(false);
    expect(cover()).toBeNull();
    setActive(true);
    await wait(500);
    expect(cover()).toBeNull();
  });

  it('iOS says inactive first: it waits behind the launch picture until the app is in front', async () => {
    mockActive = false;
    await launch();
    await sessionReads(SESSION);
    await wait(2000);
    expect(film()).toBeNull();
    expect(hide).not.toHaveBeenCalled();
    act(() => { mockActive = true; mockActiveListeners.forEach((l) => l()); });
    expect(film()).toBeTruthy();
  });

  it('has not finished onboarding: the night closes and lifts off that screen, which did not slide', async () => {
    await launch();
    await sessionReads(SESSION);
    await firstFrame();
    act(() => mockGo('/onboarding/disclaimer'));
    expect(mockMoves[1]).toEqual({ to: '/onboarding/disclaimer', slides: false });
    await wait(1500 + 48 + 900 + 150);
    expect(cover()).toBeNull();
    expect(mockWelcomeDrawn).toBe(0);
  });

  it('Reduce Motion: the still one, and today\'s long one is not spent', async () => {
    useReducedMotionStore.setState({ reduceMotion: true });
    await launch();
    await sessionReads(SESSION);
    await firstFrame();
    act(homeDraws);
    await wait(1150 + 48 + 150);
    expect(cover()).toBeNull();
    expect(useOpeningStore.getState().lastLongDay).toBeNull();
  });

  it('keeps the account\'s answer for the next launch, and an unread one changes nothing', async () => {
    await launch();
    await sessionReads(SESSION);
    expect(useOpeningStore.getState().enabled).toBe(true);
    screen.unmount();
    mockRaw = { opening_film: { enabled: false, allowlist: ['someone-else'] } };
    await launch();
    await sessionReads(SESSION);
    expect(useOpeningStore.getState().enabled).toBe(false);
  });
});

it('no signal, then the session lands as the night lifts off the welcome screen: the film still ends, on Home (CUL-3389)', async () => {
  // Every native animation runs its real length here, so the session can land inside one.
  jest.spyOn(NATIVE, 'startAnimatingNode').mockImplementation((...[, , config, done]: unknown[]) => {
    setTimeout(() => (done as (r: { finished: boolean }) => void)({ finished: true }), ((config as { frames: number[] }).frames.length * 1000) / 60);
  });
  mockFontScale = 2;
  await launch({ lastLongDay: '2027-03-14' });
  await sessionReads(null, { message: 'offline' });
  await wait(300);
  await firstFrame();
  await wait(HOLD_CEILING_MS + 500);
  expect(screen.getByTestId('landing-log-in', HIDDEN)).toBeTruthy();
  expect(film()).toBeTruthy();
  // The welcome screen, its words and its buttons go, and Home is under the film.
  await act(async () => { await mockOnAuth('TOKEN_REFRESHED', SESSION); });
  expect(mockMoves).toEqual([{ to: '/(tabs)', slides: false }]);
  await wait(3000);
  expect(cover()).toBeNull();
  expect(plus()).toBe(1);
});

describe('nothing plays', () => {
  it.each<[string, () => void, Parameters<typeof launch>[0]]>([
    ['from a notification', () => { mockResponse = { notification: {} }; }, {}],
    ['from a widget', () => { mockLink = 'nyx:///'; }, {}],
    ['when the phone cannot say what opened it', () => {
      mockResponse = new Error('unavailable');
      jest.spyOn(console, 'warn').mockImplementationOnce(() => {});
    }, {}],
    ['with the setting off', () => {}, { wanted: false }],
  ])('%s: the picture stays up to Home, then fades', async (_name, stage, memory) => {
    stage();
    await launch(memory);
    await wait(500);
    expect(hide).not.toHaveBeenCalled();
    await sessionReads(SESSION);
    await wait(50);
    expect(film()).toBeNull();
    expect(options).toHaveBeenLastCalledWith(expect.objectContaining({ fade: true }));
    expect(hide).toHaveBeenCalledTimes(1);
    expect(mockMoves).toEqual([{ to: '/(tabs)', slides: false }]);
    expect(mockWelcomeDrawn).toBe(0);
  });

  it.each<[string, () => void, Parameters<typeof launch>[0]]>([
    ['from a notification', () => { mockResponse = { notification: {} }; }, {}],
    ['with the setting off', () => {}, { wanted: false }],
  ])('%s, with no signal: the picture never outwaits the launch it had before (CUL-3389)', async (_name, stage, memory) => {
    stage();
    await launch(memory);
    await sessionReads(null, { message: 'offline' });
    await wait(400);
    expect(hide).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('landing-log-in')).toBeTruthy();
  });

  it('from a password reset link: the handler owns it, and the reset screen is up at once', async () => {
    mockLink = 'nyx:///reset-password?code=abc';
    mockRoute = '/(auth)/reset-password';
    await launch();
    await wait(400);
    expect(mockHandleRecovery).toHaveBeenCalledWith(mockLink);
    expect(film()).toBeNull();
    expect(hide).toHaveBeenCalled();
    expect(screen.getByText('/(auth)/reset-password')).toBeTruthy();
    expect(mockMoves).toEqual([]);
  });

  it('from an email confirm link: it stays on the confirm screen', async () => {
    mockLink = 'nyx:///confirm?code=abc';
    mockRoute = '/(auth)/confirm';
    await launch();
    await sessionReads(null);
    await wait(50);
    expect(mockMoves).toEqual([]);
    expect(film()).toBeNull();
    expect(hide).toHaveBeenCalled();
  });

  it('an interrupted reset resumes on its form', async () => {
    mockGate = true;
    mockPhase = { phase: 'adopted', userId: 'owner-1' };
    await launch();
    await sessionReads(SESSION);
    await wait(50);
    expect(mockMoves.map((m) => m.to)).toContain('/(auth)/reset-password');
    expect(useAuthStore.getState().recoveryInProgress).toBe(true);
    expect(film()).toBeNull();
    expect(hide).toHaveBeenCalled();
  });

  it('a reset learned of after the film began ends it there', async () => {
    mockGate = true;
    mockPhase = { phase: 'adopted', userId: 'owner-1' };
    await launch();
    await wait(300);
    expect(film()).toBeTruthy();
    await sessionReads(SESSION);
    expect(cover()).toBeNull();
    expect(screen.getByText('/(auth)/reset-password')).toBeTruthy();
  });
});

describe('signed out', () => {
  it('waits for the logo\'s place, rises to it, and leaves the welcome screen as it is', async () => {
    await launch();
    await sessionReads(null);
    expect(mockPurge).toHaveBeenCalledTimes(1);
    expect(mockNoSessionShare).toHaveBeenCalledTimes(1);
    expect(film()).toBeNull();
    await logoLaidOut();
    expect(film()).toBeTruthy();
    await firstFrame();
    await wait(2300 + 48 + 100);
    expect(cover()).toBeNull();
    expect(screen.getByTestId('landing-log-in')).toBeTruthy();
    // Its own length: the day's long one is still to come.
    expect(useOpeningStore.getState().lastLongDay).toBeNull();
  });

  it('with no place for the logo, or the largest text, it is the fade', async () => {
    await launch();
    await sessionReads(null);
    await wait(MEASURE_WITHIN_MS - 100);
    expect(film()).toBeNull();
    await wait(100);
    expect(film()).toBeTruthy();
    await wait(1150 + 48 + 100);
    expect(cover()).toBeNull();
    screen.unmount();
    useAuthStore.setState({ isLoading: true });
    mockFontScale = 2;
    await launch();
    await sessionReads(null);
    expect(film()).toBeTruthy();
  });

  it.each([['Reduce Motion', true], ['no place for the logo', false]])('%s: the clock stays light, since that screen is night too', async (_why, reduceMotion) => {
    useReducedMotionStore.setState({ reduceMotion });
    await launch();
    await sessionReads(null);
    await wait(reduceMotion ? 20 : MEASURE_WITHIN_MS);
    expect(film()).toBeTruthy();
    mockBar.mockClear();
    // The moment the film says the clock has come out of the night.
    clockOutOfTheNight();
    expect(cover()).toBeTruthy();
    expect(mockBar).toHaveBeenLastCalledWith('light');
    await wait(1300);
    expect(cover()).toBeNull();
  });

  it('a session read still out at the ceiling fades to that screen, whose buttons are yet to move its logo', async () => {
    await launch({ lastLongDay: '2027-03-14' });
    await wait(300);
    await firstFrame();
    // It never asks where the logo is: nothing has answered, and it does not wait to hear.
    await wait(HOLD_CEILING_MS + 200);
    expect(cover()).toBeNull();
    expect(useAuthStore.getState().isLoading).toBe(true);
    await sessionReads(null);
    expect(screen.getByTestId('landing-log-in')).toBeTruthy();
  });

  it('a sign out that lands mid launch adopts nothing, and the film gives way to where it routed', async () => {
    await launch();
    await wait(300);
    await firstFrame();
    await act(async () => { await mockOnAuth('SIGNED_OUT', null); });
    await sessionReads(SESSION);
    expect(useAuthStore.getState().session).toBeNull();
    await wait(HOLD_CEILING_MS + 3000);
    expect(cover()).toBeNull();
    expect(mockMoves.every((m) => m.to !== '/(tabs)')).toBe(true);
  });

  it('a session it could not refresh is not signed out: it waits to the ceiling, then the welcome screen', async () => {
    await launch({ lastLongDay: '2027-03-14' });
    await sessionReads(null, { message: 'offline' });
    expect(film()).toBeNull();
    await wait(300);
    await firstFrame();
    await wait(HOLD_CEILING_MS - 200);
    expect(mockWelcomeDrawn).toBe(0);
    expect(film()).toBeTruthy();
    await wait(500);
    await logoLaidOut();
    await wait(1320 + 200);
    expect(cover()).toBeNull();
    expect(screen.getByTestId('landing-log-in')).toBeTruthy();
    // The backstop: the session arrives late and the welcome screen's own guard takes it Home.
    await act(async () => { await mockOnAuth('TOKEN_REFRESHED', SESSION); });
    expect(mockMoves).toEqual([{ to: '/(tabs)', slides: true }]);
  });
});

it('the switch off: the picture goes as the fonts are ready, and the welcome screen is as it was', async () => {
  await launch({ enabled: false });
  expect(hide).toHaveBeenCalledTimes(1);
  expect(options).not.toHaveBeenCalled();
  expect(cover()).toBeNull();
  expect(screen.getByText('Culprit')).toBeTruthy();
  await sessionReads(SESSION);
  expect(mockMoves).toEqual([{ to: '/(tabs)', slides: true }]);
  await wait(500);
  expect(cover()).toBeNull();
});

it('a crash during the film shows the crash screen, uncovered, and trying again plays nothing', async () => {
  await launch();
  await sessionReads(SESSION);
  await firstFrame();
  hide.mockClear();
  act(() => { useCrashStore.setState({ crashed: true }); });
  expect(screen.getByText(CRASH_COPY.title)).toBeTruthy();
  expect(cover()).toBeNull();
  expect(hide).toHaveBeenCalled();
  expect(plus()).toBe(1);
  await act(async () => { fireEvent.press(screen.getByTestId('crash-screen-retry')); });
  await wait(500);
  expect(screen.queryByText(CRASH_COPY.title)).toBeNull();
  expect(film()).toBeNull();
});

it('VoiceOver never lands on the film: everything it draws is hidden, the tap layer too', async () => {
  await launch();
  await sessionReads(SESSION);
  await firstFrame();
  expect(cover()?.props).toMatchObject({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' });
  expect(screen.queryByTestId('opening-film')).toBeNull();
  expect(screen.getByTestId('opening-skip', HIDDEN).props.accessible).toBe(false);
});

// The harness's own floor: the text it reads for is the welcome screen's.
it('the count sees the welcome screen when it is there', async () => {
  await launch({ enabled: false });
  expect(mockWelcomeDrawn).toBeGreaterThan(0);
});
