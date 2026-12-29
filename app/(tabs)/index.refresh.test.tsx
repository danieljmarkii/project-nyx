// Home's pull to refresh says when it could not read the server (CUL-3437). `pullToRefresh` does not
// throw with no signal, it answers false, so the band used to close as if it had checked.
// Every zone is a marker (the `index.scroll.test.tsx` shape).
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
jest.mock('../../components/surfaces/home/TodayCard', () => ({ TodayCard: marker('today') }));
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
jest.mock('../../lib/sync', () => ({ pullToRefresh: jest.fn(async () => true) }));
jest.mock('../../lib/signal', () => ({ regenerateSignal: jest.fn(async () => undefined) }));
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

import { RefreshControl } from 'react-native';
import { act, render } from '@testing-library/react-native';
import HomeScreen from './index';
import { REFRESH_NOT_REACHED } from '../../constants/refreshCopy';
import { regenerateSignal } from '../../lib/signal';
import { pullToRefresh } from '../../lib/sync';
import { useSnackbarStore } from '../../store/snackbarStore';

const said = () => {
  const bar = useSnackbarStore.getState();
  return bar.visible ? (bar.payload?.message ?? null) : null;
};

async function pull() {
  const view = render(<HomeScreen />);
  let done: Promise<void> = Promise.resolve();
  await act(async () => {
    done = view.UNSAFE_getByType(RefreshControl).props.onRefresh();
    await jest.advanceTimersByTimeAsync(1000); // the band's floor
    await done;
  });
  return view;
}

describe('Home, pulled to refresh', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    jest.useFakeTimers();
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    useSnackbarStore.getState().hide();
  });
  afterEach(() => {
    useSnackbarStore.getState().hide();
    warn.mockRestore();
    jest.useRealTimers();
  });

  it('says nothing when the sync read everything', async () => {
    await pull();
    expect(pullToRefresh).toHaveBeenCalled();
    expect(said()).toBeNull();
  });

  it('says so when the sync could not read the server', async () => {
    jest.mocked(pullToRefresh).mockResolvedValueOnce(false);
    const view = await pull();
    expect(said()).toBe(REFRESH_NOT_REACHED);
    expect(view.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
  });

  it('says so when the sync threw', async () => {
    jest.mocked(pullToRefresh).mockRejectedValueOnce(new Error('Network request failed'));
    await pull();
    expect(said()).toBe(REFRESH_NOT_REACHED);
  });

  it('a failed Signal rebuild alone is not said as a server it could not reach', async () => {
    jest.mocked(regenerateSignal).mockRejectedValueOnce(new Error('boom'));
    await pull();
    expect(said()).toBeNull();
  });

  it('never takes down an Undo that is up', async () => {
    const undo = { message: 'Removed', actionLabel: 'Undo', onAction: () => undefined };
    useSnackbarStore.getState().show(undo, { durationMs: 60_000 });
    jest.mocked(pullToRefresh).mockResolvedValueOnce(false);
    await pull();
    expect(said()).toBe('Removed');
  });

  it('a sign-out during the pull drops the line', async () => {
    jest.mocked(pullToRefresh).mockImplementationOnce(async () => {
      useSnackbarStore.getState().hide(); // the sign-out teardown
      return false;
    });
    await pull();
    expect(said()).toBeNull();
  });
});
