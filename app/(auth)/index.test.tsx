import { render, fireEvent, act } from '@testing-library/react-native';
import { router } from 'expo-router';
import LandingScreen from './index';
import { useAuthStore } from '../../store/authStore';
import { __resetOpeningForTest, showWelcome, useOpeningStore } from '../../store/openingStore';
import { theme } from '../../constants/theme';
import type { Session } from '@supabase/supabase-js';

// Landing tests (B-284 PR N2b hero + the cold-start session guard). The hero
// chrome renders for a DECIDED signed-out owner; a live session on the focused
// Landing must redirect to the tabs — the missing route behind the TestFlight
// login-every-launch bug ("/" resolves to this screen for everyone, so without
// the guard a restored session still saw the login wall).

// Focus is controllable per-test: signup mints a session while the Landing sits
// unfocused beneath it, and the guard must not hijack that flow.
let mockFocused = true;
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
  useFocusEffect: (cb: () => void | (() => void)) => {
    const { useEffect } = require('react');
    useEffect(() => {
      if (mockFocused) return cb();
    }, [cb]);
  },
}));
// SafeAreaView needs a provider/context in a real tree; pass it through as a View
// so the screen renders headless.
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) };
});

// CUL-3231 instance 5: the Landing is where a no-session launch asks for a stale clip hold's
// purge (the rule itself is lib/phoneClips.test.ts's).
const mockPurgeStaleClipHold = jest.fn(async () => 'none');
jest.mock('../../lib/phoneClips', () => ({ purgeStaleClipHold: () => mockPurgeStaleClipHold() }));

const mockedPush = router.push as jest.Mock;
const mockedReplace = router.replace as jest.Mock;

// Only the truthiness + user shape matter to the guard.
const liveSession = { user: { id: 'owner-1' } } as unknown as Session;

describe('LandingScreen', () => {
  beforeEach(() => {
    mockedPush.mockClear();
    mockedReplace.mockClear();
    mockPurgeStaleClipHold.mockClear();
    mockFocused = true;
    // The decided signed-out state — what the pre-guard tests always implied.
    useAuthStore.setState({
      session: null,
      user: null,
      isLoading: false,
      recoveryInProgress: false,
    });
  });

  it('anchors the Culprit lockup and the persistent auth CTAs', () => {
    const { getByText, getByTestId, getByLabelText } = render(<LandingScreen />);
    expect(getByText('Culprit')).toBeTruthy();
    // The moon + wordmark are grouped as one "Culprit" a11y image.
    expect(getByLabelText('Culprit')).toBeTruthy();
    expect(getByTestId('landing-create-account')).toBeTruthy();
    expect(getByTestId('landing-log-in')).toBeTruthy();
  });

  it('a decided launch with no session asks for the stale clip hold check, once', () => {
    render(<LandingScreen />);
    expect(mockPurgeStaleClipHold).toHaveBeenCalledTimes(1);
  });

  it('never asks while the cold-start decision is pending, or with a session', () => {
    useAuthStore.setState({ isLoading: true });
    const { rerender } = render(<LandingScreen />);
    expect(mockPurgeStaleClipHold).not.toHaveBeenCalled();
    act(() => useAuthStore.setState({ isLoading: false, session: liveSession }));
    rerender(<LandingScreen />);
    expect(mockPurgeStaleClipHold).not.toHaveBeenCalled();
  });

  it('routes "Create account" to the signup path', () => {
    const { getByTestId } = render(<LandingScreen />);
    fireEvent.press(getByTestId('landing-create-account'));
    expect(mockedPush).toHaveBeenCalledWith('/(auth)/signup');
  });

  it('routes "Log in" to the login screen', () => {
    const { getByTestId } = render(<LandingScreen />);
    fireEvent.press(getByTestId('landing-log-in'));
    expect(mockedPush).toHaveBeenCalledWith('/(auth)/login');
  });

  // CUL-2265: at the largest text the hero and the buttons outgrow the screen; a fixed
  // column drew Log in over the sub. There the hero, the door and both buttons sit in one
  // scroll, so every one of them can be reached; below it the column stays fixed.
  describe('the scroll at large text', () => {
    const RN = require('react-native') as typeof import('react-native');
    afterEach(() => jest.restoreAllMocks());
    // The hero: the nearest ancestor of the door that lays out the column's free space.
    const heroOf = (door: { parent: unknown }) => {
      let n = door.parent as { props: { style?: unknown }; parent: unknown } | null;
      while (n) {
        const style = RN.StyleSheet.flatten(n.props.style as never) as Record<string, unknown> | undefined;
        if (style && ('flex' in style || 'flexGrow' in style)) return style;
        n = n.parent as typeof n;
      }
      throw new Error('no hero above the door');
    };
    const at = (fontScale: number) => {
      jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({ width: 320, height: 568, fontScale, scale: 2 });
      return render(<LandingScreen />);
    };

    it('holds the sub, the door and both buttons in one scroll at the accessibility sizes', () => {
      const { getByTestId, UNSAFE_getByType } = at(3.571);
      const scroll = UNSAFE_getByType(RN.ScrollView);
      for (const id of ['landing-how-it-works', 'landing-create-account', 'landing-log-in']) {
        let n = getByTestId(id).parent;
        while (n && n !== scroll) n = n.parent;
        expect(n).toBe(scroll);
      }
      // The hero grows from its own height in the scroll, never from a zero basis.
      const hero = heroOf(getByTestId('landing-how-it-works'));
      expect(hero.flexGrow).toBe(1);
      expect(hero.flex).toBeUndefined();
    });

    // CUL-2278: at AX5 the wordmark outgrew a 320 column and lost its first and last
    // letters. Newsreader sets "Culprit" 84.4pt wide at 28pt (measured in Chromium), so the
    // cap times that width must fit the 320 phone's column, and sit above every standard size.
    it('caps the wordmark where it still fits a 320 column', () => {
      const { getByText } = at(3.571);
      const wordmark = getByText('Culprit');
      const cap = wordmark.props.maxFontSizeMultiplier as number;
      const { fontSize } = RN.StyleSheet.flatten(wordmark.props.style) as { fontSize: number };
      const widthPerPt = 84.4 / 28;
      const column = 320 - theme.space3 * 2;
      expect(cap * fontSize * widthPerPt).toBeLessThanOrEqual(column);
      expect(cap).toBeGreaterThan(1.353);
    });

    it('keeps the fixed column, with no scroll, at the standard sizes', () => {
      const { getByTestId, UNSAFE_queryAllByType } = at(1.353);
      expect(UNSAFE_queryAllByType(RN.ScrollView)).toHaveLength(0);
      expect(getByTestId('landing-log-in')).toBeTruthy();
      expect(heroOf(getByTestId('landing-how-it-works')).flex).toBe(1);
    });
  });

  it('routes "See how it works" to the value-preview screen', () => {
    const { getByTestId } = render(<LandingScreen />);
    fireEvent.press(getByTestId('landing-how-it-works'));
    expect(mockedPush).toHaveBeenCalledWith('/(auth)/how-it-works');
  });

  it('renders the mark static — no ping rings on the Landing (PM 2026-07-26)', () => {
    // The ring-train ping is retired from this surface (Option B,
    // docs/culprit-landing-hero-mockups.html): CulpritMark gets no `live`, so its
    // pulse layers (the only stroked circles the hero would ever draw — the moon,
    // dot, and stars are all fills) must not render. A stroked circle appearing
    // here means someone re-added the pulse.
    const tree = render(<LandingScreen />).toJSON();
    const strokedCircles: any[] = [];
    const visit = (n: any) => {
      if (!n) return;
      if (Array.isArray(n)) return n.forEach(visit);
      if (n.type === 'RNSVGCircle' && n.props?.stroke != null) strokedCircles.push(n);
      (n.children ?? []).forEach(visit);
    };
    visit(tree);
    expect(strokedCircles).toHaveLength(0);
  });

  // ── The cold-start session guard ──────────────────────────────────────────

  it('routes a restored session straight past the Landing to the tabs', () => {
    useAuthStore.setState({ session: liveSession, user: liveSession.user });
    const { queryByTestId } = render(<LandingScreen />);
    expect(mockedReplace).toHaveBeenCalledWith('/(tabs)');
    // No login wall for a signed-in owner — the redirect frame shows the night
    // ground + lockup only.
    expect(queryByTestId('landing-log-in')).toBeNull();
    expect(queryByTestId('landing-create-account')).toBeNull();
  });

  it('routes in when the session arrives AFTER mount (the retain-then-refresh recovery)', () => {
    render(<LandingScreen />);
    expect(mockedReplace).not.toHaveBeenCalled();
    // TOKEN_REFRESHED lands while the owner is still sitting on the Landing.
    act(() => {
      useAuthStore.setState({ session: liveSession, user: liveSession.user });
    });
    expect(mockedReplace).toHaveBeenCalledWith('/(tabs)');
  });

  it('does NOT redirect while unfocused — an in-flight signup owns its own navigation', () => {
    mockFocused = false;
    useAuthStore.setState({ session: liveSession, user: liveSession.user });
    render(<LandingScreen />);
    expect(mockedReplace).not.toHaveBeenCalled();
  });

  it('does NOT redirect while the recovery gate is armed (B-280 Trap 1)', () => {
    useAuthStore.setState({
      session: liveSession,
      user: liveSession.user,
      recoveryInProgress: true,
    });
    render(<LandingScreen />);
    expect(mockedReplace).not.toHaveBeenCalled();
  });

  it('holds the auth CTAs until the cold-start session decision lands', () => {
    useAuthStore.setState({ isLoading: true });
    const { queryByTestId, getByLabelText } = render(<LandingScreen />);
    // Undecided: brand lockup only — never flash the login wall at an owner
    // whose session is about to restore.
    expect(getByLabelText('Culprit')).toBeTruthy();
    expect(queryByTestId('landing-create-account')).toBeNull();
    expect(queryByTestId('landing-log-in')).toBeNull();
    expect(queryByTestId('landing-how-it-works')).toBeNull();
    expect(mockedReplace).not.toHaveBeenCalled();
  });

  // CUL-3360: under the opening this screen is bare night until it is where the launch ends.
  describe('under the opening', () => {
    beforeEach(() => __resetOpeningForTest({ read: true, enabled: true, stage: 'covering' }));
    afterEach(() => __resetOpeningForTest());

    it('draws nothing of itself while covered, and still sends a session Home', () => {
      const { getByTestId, queryByText } = render(<LandingScreen />);
      expect(getByTestId('landing-covered')).toBeTruthy();
      expect(queryByText('Culprit')).toBeNull();
      act(() => useAuthStore.setState({ session: liveSession }));
      expect(mockedReplace.mock.calls).toEqual([['/(tabs)']]);
    });

    it('still asks for the stale clip hold check on a signed out launch', () => {
      render(<LandingScreen />);
      expect(mockPurgeStaleClipHold).toHaveBeenCalledTimes(1);
    });

    it('once it is the end it draws itself whole and says where its mark stands', () => {
      const RN = require('react-native') as typeof import('react-native');
      const view = render(<LandingScreen />);
      act(() => showWelcome());
      expect(view.getByTestId('landing-log-in')).toBeTruthy();
      // The test renderer has no native layout, so the measured node answers as the phone would.
      const host = view.UNSAFE_getAllByType(RN.Animated.View)[0].findByType(RN.View).instance as {
        measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void;
      };
      let y = 180;
      host.measureInWindow = (cb) => cb(110, y, 173, 173);
      // The hero reports, not the mark: a page that shifts moves the mark without its hearing.
      const heroes = view.UNSAFE_getAllByType(RN.View).filter((v) => typeof v.props.onLayout === 'function');
      expect(heroes).toHaveLength(1);
      act(() => heroes[0].props.onLayout({ nativeEvent: {} }));
      expect(useOpeningStore.getState().mark).toEqual({ x: 110, y: 180, size: 173 });
      y = 192;
      act(() => heroes[0].props.onLayout({ nativeEvent: {} }));
      expect(useOpeningStore.getState().mark?.y).toBe(192);
    });

    it('stands inside the insets from its first render, so the mark is measured where it stays', () => {
      const RN = require('react-native') as typeof import('react-native');
      act(() => showWelcome());
      const view = render(<LandingScreen />);
      const padded = view.UNSAFE_getAllByType(RN.View)
        .map((v) => RN.StyleSheet.flatten(v.props.style) as { paddingTop?: number; paddingBottom?: number } | undefined)
        .filter((s) => s?.paddingTop === 59 && s.paddingBottom === 34);
      expect(padded).toHaveLength(1);
    });
  });
});
