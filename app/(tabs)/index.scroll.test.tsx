// Home's scroll offset, and who pays for it (the Noticed grid's pinned exits, T-21).
//
// `LookExits` needs the feed's offset to decide which exit pins, and draws nothing at
// all unless the Noticed grid is open. Held in state and set on every scroll event,
// the offset re-rendered the whole feed about ten times a second for EVERY account,
// look or no look. So: with the grid closed a scroll re-renders nothing; with it open
// the exits follow the scroll exactly as before; and a grid opened after a scroll
// opens at the real offset, never the one state last held.
//
// Every zone is a marker (the `index.order.test.tsx` shape). The Today card's marker
// passes its `onLayout` and the look header's `onLookLayout` through, so both can be
// "measured" (the header's rect is composed in page coordinates, CUL-1220); `LookExits`
// records the props Home hands it, computed by the REAL `exitVisibility`.

jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
// The window (CUL-2239): jest's default is 750pt, which is regular, so each case names
// the width it means. A phone is the default; the regular cases set the unfolded Duo.
let mockWindowWidth = 390;
jest.mock('../../hooks/useLayoutClass', () => {
  const actual = jest.requireActual('../../hooks/useLayoutClass');
  return { ...actual, useCanvas: () => actual.canvasFor(mockWindowWidth) };
});
jest.mock('expo-router', () => ({
  useNavigation: () => ({ isFocused: () => true, addListener: () => () => {} }),
}));

const marker = (name: string) => {
  const { View } = require('react-native');
  const React = require('react');
  return () => React.createElement(View, { testID: `zone-${name}` });
};
jest.mock('../../components/home/HomeHeader', () => ({ HomeHeader: marker('header') }));
jest.mock('../../components/home/PullToRefreshSky', () => ({ PullToRefreshSky: marker('sky') }));
jest.mock('../../components/home/CrossPetSafetyBanner', () => ({
  CrossPetSafetyBanner: marker('cross-pet-safety'),
}));
// Engines v3 PR-36: the follow-up line is dark behind EN-14 and has its own suite.
// Links PR-15: the copied-link offer has its own suite (CopiedLinkOffer.test.tsx).
jest.mock('../../components/home/CopiedLinkOffer', () => ({ CopiedLinkOfferSlot: () => null }));
jest.mock('../../components/home/FollowUpLine', () => ({ FollowUpLine: () => null }));
jest.mock('../../components/home/SignalZone', () => ({ SignalZone: marker('signal') }));
jest.mock('../../components/vetvisits/AppointmentStrip', () => ({ AppointmentStrip: marker('appointment') }));
jest.mock('../../components/home/TrialStrip', () => ({ TrialStrip: marker('trial') }));
// Counts Home's renders: an unmemoized child re-renders every time its parent does.
let mockTodayRenders = 0;
jest.mock('../../components/surfaces/home/TodayCard', () => {
  const { View } = require('react-native');
  const React = require('react');
  return {
    TodayCard: ({ onLayout, onLookLayout }: { onLayout?: unknown; onLookLayout?: unknown }) => {
      mockTodayRenders += 1;
      return React.createElement(
        View,
        { testID: 'zone-today-v2', onLayout },
        React.createElement(View, { testID: 'zone-look', onLayout: onLookLayout }),
      );
    },
  };
});
// The real `exitVisibility` / `lookRectInPage`: the decision is the thing under test.
const mockExitProps: { backPinned: boolean; donePinned: boolean }[] = [];
jest.mock('../../components/home/LookExits', () => ({
  ...jest.requireActual('../../components/home/LookExits'),
  LookExits: (props: { backPinned: boolean; donePinned: boolean }) => {
    mockExitProps.push(props);
    return null;
  },
}));
jest.mock('../../components/surfaces/home/CoverageDoor', () => ({ CoverageDoor: marker('coverage-door') }));
jest.mock('../../hooks/useEvents', () => ({
  useEvents: () => ({ todayEvents: [], loadTodayEvents: mockLoadTodayEvents }),
}));
const mockLoadTodayEvents = jest.fn();
// CUL-1975: Home's own eating check, answered "no decline" so this suite keeps its subject
// and never touches SQLite. `index.intakeDecline.test.tsx` owns what the read does.
jest.mock('../../lib/dietTrialFacts', () => ({
  readIntakeDecline: jest.fn(async () => []),
  vomitLineMayReassure: jest.requireActual('../../lib/dietTrialFacts').vomitLineMayReassure,
}));
jest.mock('../../hooks/useDietTrial', () => ({
  useDietTrial: () => ({ input: null, inputIsForPet: true }),
}));
jest.mock('../../lib/sync', () => ({ syncNow: jest.fn() }));
jest.mock('../../lib/signal', () => ({ regenerateSignal: jest.fn() }));
jest.mock('../../store/syncStore', () => {
  const state = { hydrationTick: 0, bumpHydrationTick: jest.fn() };
  return {
    useSyncStore: Object.assign(
      (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
      { getState: () => state },
    ),
  };
});
jest.mock('../../store/petStore', () => {
  const pet = { id: 'p1', name: 'Mochi', species: 'cat' };
  const state = { activePet: pet, pets: [pet] };
  return {
    usePetStore: Object.assign(
      (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
      { getState: () => state },
    ),
  };
});

import { ScrollView, StyleSheet } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import HomeScreen from './index';
import { theme } from '../../constants/theme';
import { useUiStore, type CaptureOverlay } from '../../store/uiStore';

const OVERLAY: CaptureOverlay = {
  summary: 'Mochi · off',
  inViewport: true,
  busy: false,
  onBack: () => {},
  onDone: () => {},
  drawsDoneBar: true,
};

// The look header sits 300pt down the feed (the Today card at 260, the header 40pt into
// it) and is 900pt tall once its grid is open; the viewport is 700pt. So at offset 0 only the Done bar pins, at 400 both do, and at
// 600 only the way back does — three answers that each need the real offset.
const CARD = { y: 260, height: 1400 };
const HEADER = { y: 40, height: 900 };
const VIEWPORT = 700;

function renderHome() {
  const view = render(<HomeScreen />);
  // The body's onLayout is the nearest handler above the sky marker.
  fireEvent(view.getByTestId('zone-sky'), 'layout', { nativeEvent: { layout: { height: VIEWPORT } } });
  // The card leads the Today column, which stacks under the Signal's at compact (CUL-2239):
  // the split under the scroll's padding, the column 236pt into it, the card at its top.
  fireEvent(view.getByTestId('home-split'), 'layout', { nativeEvent: { layout: { x: 24, y: 24 } } });
  fireEvent(view.getByTestId('home-column-today'), 'layout', { nativeEvent: { layout: { x: 0, y: CARD.y - 24, width: 342 } } });
  fireEvent(view.getByTestId('zone-today-v2'), 'layout', { nativeEvent: { layout: { y: 0, height: CARD.height } } });
  fireEvent(view.getByTestId('zone-look'), 'layout', { nativeEvent: { layout: HEADER } });
  const scroll = (y: number) =>
    fireEvent.scroll(view.UNSAFE_getByType(ScrollView), { nativeEvent: { contentOffset: { y } } });
  return { ...view, scroll };
}

const lastExits = () => mockExitProps[mockExitProps.length - 1];

beforeEach(() => {
  mockTodayRenders = 0;
  mockExitProps.length = 0;
  act(() => useUiStore.setState({ captureOverlay: null }));
});

describe('Home — the scroll offset re-renders only what can draw it', () => {
  it('a scroll with the grid closed re-renders nothing', () => {
    const { scroll } = renderHome();
    const rendersBefore = mockTodayRenders;
    // Non-vacuity: Home did render, and the zones it draws are counted.
    expect(rendersBefore).toBeGreaterThan(0);

    for (const y of [40, 180, 420, 640, 900]) scroll(y);

    expect(mockTodayRenders).toBe(rendersBefore);
  });

  it('with the grid open, the exits follow the scroll as they always did', () => {
    const { scroll } = renderHome();
    act(() => useUiStore.setState({ captureOverlay: OVERLAY }));

    scroll(0);
    expect(lastExits()).toEqual({ backPinned: false, donePinned: true });
    scroll(400);
    expect(lastExits()).toEqual({ backPinned: true, donePinned: true });
    scroll(600);
    expect(lastExits()).toEqual({ backPinned: true, donePinned: false });
  });

  it('a grid opened after a scroll opens at the real offset, not the last one state held', () => {
    const { scroll } = renderHome();
    // Scrolled while closed: nothing re-rendered, so state still holds the first offset.
    scroll(600);
    act(() => useUiStore.setState({ captureOverlay: OVERLAY }));
    expect(lastExits()).toEqual({ backPinned: true, donePinned: false });
  });
});

// CUL-2239 — at regular Today sits in a column of its own, so the card's y is column-local
// and the look's page rect adds the column's y in the scroll content. Read the wrong way,
// the way back pins 24pt early, and the exits hold to the window rather than the card.
describe('Home at regular — the exits read the Today column', () => {
  const SPLIT = { x: 24, y: 24 };
  const COLUMN = { x: 433, y: 0, width: 409 };

  beforeEach(() => {
    mockWindowWidth = 890;
  });
  afterEach(() => {
    mockWindowWidth = 390;
  });

  function renderSplit({ measureColumn = true } = {}) {
    const view = render(<HomeScreen />);
    fireEvent(view.getByTestId('zone-sky'), 'layout', { nativeEvent: { layout: { height: VIEWPORT } } });
    fireEvent(view.getByTestId('home-split'), 'layout', { nativeEvent: { layout: SPLIT } });
    if (measureColumn) fireEvent(view.getByTestId('home-column-today'), 'layout', { nativeEvent: { layout: COLUMN } });
    // The card leads its column; the header sits 40pt into it, so its page top is 64.
    fireEvent(view.getByTestId('zone-today-v2'), 'layout', { nativeEvent: { layout: { y: 0, height: 1400 } } });
    fireEvent(view.getByTestId('zone-look'), 'layout', { nativeEvent: { layout: HEADER } });
    const scroll = (y: number) =>
      fireEvent.scroll(view.UNSAFE_getByType(ScrollView), { nativeEvent: { contentOffset: { y } } });
    return { ...view, scroll };
  }

  it('pins the way back at the header’s page top, column offset included', () => {
    const { scroll } = renderSplit();
    act(() => useUiStore.setState({ captureOverlay: OVERLAY }));
    scroll(64);
    expect(lastExits()).toEqual({ backPinned: false, donePinned: true });
    scroll(65);
    expect(lastExits()).toEqual({ backPinned: true, donePinned: true });
  });

  it('pins nothing while the column is unmeasured, never a column-local guess', () => {
    const { scroll } = renderSplit({ measureColumn: false });
    act(() => useUiStore.setState({ captureOverlay: OVERLAY }));
    scroll(400);
    expect(lastExits()).toEqual({ backPinned: false, donePinned: false });
  });

  it('holds the exits over the Today column, at the phone’s reach past its edges', () => {
    const view = renderSplit();
    const frame = StyleSheet.flatten(view.getByTestId('home-exits-frame').props.style);
    expect(frame).toMatchObject({ position: 'absolute', left: 24 + 433 - theme.space3, width: 409 + 2 * theme.space3 });
  });
});

