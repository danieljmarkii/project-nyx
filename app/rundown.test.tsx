// The rundown's tiles as DOORS — CUL-753.
//
// `lib/rundown.test.ts` owns what each tile says and which semantic tap it
// carries; `app/(tabs)/profile.focus.test.tsx` owns what the Pet tab does with a
// focus. The one thing that lived nowhere else — and so shipped wrong — is this
// screen's mapping from a tap to a route: the weight and meds tiles pushed the
// bare Pet tab and left the owner scrolling for the card in the consult room.
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
let mockParams: Record<string, string> = {};
const mockRedirect = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), setParams: jest.fn() },
  Redirect: (props: { href: unknown }) => {
    mockRedirect(props.href);
    return null;
  },
  useLocalSearchParams: () => mockParams,
  // The screen re-reads on FOCUS (CUL-952), so the mock has to provide the hook.
  // The registered callback is kept so a test can fire a re-focus explicitly —
  // without that, "it re-reads when you come back" is untestable and the stale-date
  // defect this replaced would be invisible again.
  useFocusEffect: (cb: () => void | (() => void)) => {
    const { useEffect } = require('react');
    focusCb.current = cb;
    useEffect(() => cb(), [cb]);
  },
}));
const focusCb: { current: null | (() => void | (() => void))} = { current: null };
jest.mock('../components/brand/WhorlSpinner', () => ({ WhorlSpinner: () => null }));
// The env boundary. `lib/supabase` throws at IMPORT when the anon key is unset; a bare
// stub is enough, since the plain rundown reads the local record only.
jest.mock('../lib/supabase', () => ({ supabase: {} }));
let mockRecordOn = false;
jest.mock('../hooks/useAppConfig', () => ({ useAllowlistFlag: (key: string) => key === 'record' && mockRecordOn }));
jest.mock('../store/petStore', () => {
  const state = { activePet: { id: 'p1', name: 'Mochi' } };
  Object.assign(state, { petsLoaded: true, pets: [{ id: 'p1', name: 'Mochi' }, { id: 'p2', name: 'Luna' }] });
  return {
    usePetStore: Object.assign(
      (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
      { getState: () => state },
    ),
    resolveRecordPetName: () => 'Mochi',
  };
});
jest.mock('../lib/rundown', () => ({
  buildRundown: jest.fn(),
  rundownToPlainText: () => '',
  rundownDateLine: () => 'Today',
  pastMedsSectionLabel: () => 'Medications — past 12 months',
}));

import { act, fireEvent, render } from '@testing-library/react-native';
import { router } from 'expo-router';
import { buildRundown, type RundownTap, type RundownTile } from '../lib/rundown';
import { PROFILE_ROUTE } from '../lib/profileFocus';
import RundownScreen from './rundown';

const tile = (key: RundownTile['key'], label: string, tap: RundownTap): RundownTile => ({
  key, label, value: 'on file', tap,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockRecordOn = false;
  (buildRundown as jest.Mock).mockResolvedValue({
    petName: 'Mochi',
    generatedAtMs: 0,
    pastMedications: [],
    facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [] },
    tiles: [
      tile('weight', 'Weight', { kind: 'weight' }),
      tile('meds', 'Current medications', { kind: 'meds' }),
    ],
  });
});

describe('the Pet-tab doors (CUL-753)', () => {
  it('the weight tile opens the Pet tab ON the weight card, not at its top', async () => {
    const { findByLabelText } = render(<RundownScreen />);
    fireEvent.press(await findByLabelText(/^Weight:/));
    expect(router.push).toHaveBeenCalledWith({
      pathname: PROFILE_ROUTE,
      params: { focus: 'weight', ts: expect.any(String) },
    });
  });

  it('the meds tile opens the medications section — it names no single med', async () => {
    const { findByLabelText } = render(<RundownScreen />);
    fireEvent.press(await findByLabelText(/^Current medications:/));
    expect(router.push).toHaveBeenCalledWith({
      pathname: PROFILE_ROUTE,
      params: { focus: 'medications', ts: expect.any(String) },
    });
  });
});

describe('the medication doors (CUL-1350)', () => {
  it('an active course lands on its own row of the medications card', async () => {
    (buildRundown as jest.Mock).mockResolvedValue({
      petName: 'Mochi',
      generatedAtMs: 0,
      pastMedications: [tile('meds_past', 'Metronidazole', { kind: 'medication', medicationItemId: 'item-metro' })],
      facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [] },
      tiles: [tile('meds', 'Amoxicillin', { kind: 'meds', medKey: 'item-amox' })],
    });
    const { findByLabelText } = render(<RundownScreen />);
    fireEvent.press(await findByLabelText(/^Amoxicillin:/));
    expect(router.push).toHaveBeenCalledWith({
      pathname: PROFILE_ROUTE,
      params: { focus: 'medications', med: 'item-amox', ts: expect.any(String) },
    });
    fireEvent.press(await findByLabelText(/^Metronidazole:/));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/medication/[id]', params: { id: 'item-metro' } });
  });
});

describe('the log-a-visit door (CUL-942, CUL-905)', () => {
  it('opens the booking sheet on its Already-happened arm, never the retired form', async () => {
    // One way to log a visit: the Pet tab's *Log a past visit* lands on this same
    // route. Until GA this pushed `/vet-visit`, the old write-only form, which was
    // deleted with the flag — a push to it now would land on no screen at all.
    (buildRundown as jest.Mock).mockResolvedValue({
      petName: 'Mochi',
      generatedAtMs: 0,
      pastMedications: [],
      facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [] },
      tiles: [
        { key: 'since_visit', label: 'Since the last vet visit', value: 'No prior visit logged', tap: { kind: 'log-visit' }, empty: true },
      ],
    });
    const { findByLabelText } = render(<RundownScreen />);
    fireEvent.press(await findByLabelText(/^Since the last vet visit:/));
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/vet-visits?add=happened');
  });
});

describe('the History doors (HV-11 / CUL-1168: registered in lib/historyDoors.ts)', () => {
  function withHistoryTiles(): void {
    (buildRundown as jest.Mock).mockResolvedValue({
      petName: 'Mochi',
      generatedAtMs: 0,
      facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [] },
      tiles: [
        tile('since_visit', 'Since the last vet visit', { kind: 'history', door: { scope: 'since-visit' } }),
        tile('symptoms', 'Symptoms', { kind: 'history', door: { scope: 'symptoms-30d' } }),
      ],
      pastMedications: [tile('meds_past', 'Zyrtec', { kind: 'history', door: { scope: 'course', courseKey: 'item:zyr' } })],
    });
  }

  it('each tile lands on the scope its claim is about', async () => {
    withHistoryTiles();
    const { findByLabelText } = render(<RundownScreen />);
    fireEvent.press(await findByLabelText(/^Since the last vet visit:/));
    fireEvent.press(await findByLabelText(/^Symptoms:/));
    fireEvent.press(await findByLabelText(/^Zyrtec:/));
    const history = (params: Record<string, string>) => ({
      pathname: '/(tabs)/history',
      params: { ...params, ts: expect.any(String) },
    });
    expect((router.push as jest.Mock).mock.calls).toEqual([
      [history({ window: 'visit' })],
      [history({ type: 'symptoms', window: '30d' })],
      [history({ course: 'item:zyr' })],
    ]);
  });
});

describe('the appetite tile, a door to Patterns (CUL-3335)', () => {
  const eating = { pathname: '/(tabs)/history', params: { type: 'meal', ts: expect.any(String) } };
  it.each([
    [false, '/insights'],
    [true, eating],
  ])('record open: %s', async (open, href) => {
    mockRecordOn = open;
    (buildRundown as jest.Mock).mockResolvedValue({
      petName: 'Mochi', generatedAtMs: 0, pastMedications: [],
      facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [] },
      tiles: [tile('appetite', 'Appetite', { kind: 'patterns' })],
    });
    const { findByLabelText } = render(<RundownScreen />);
    fireEvent.press(await findByLabelText(/^Appetite:/));
    expect((router.push as jest.Mock).mock.calls).toEqual([[href]]);
  });
});

describe('the weight tile (CUL-3354)', () => {
  afterEach(() => { mockParams = {}; });
  const card = { pathname: PROFILE_ROUTE, params: { focus: 'weight', ts: expect.any(String) } };
  const weightView = { pathname: '/(tabs)/history', params: { type: 'weight_check', ts: expect.any(String) } };
  it.each([
    ['closed', false, undefined, card],
    ['open: Record\'s Weight view', true, undefined, weightView],
    // A door that named no pet would show the pet on screen as the other one's weights, so it
    // asks for nothing (CUL-1252 is whether it may switch the pet).
    ['closed, a rundown about another pet', false, 'p2', card],
    ['open, a rundown about another pet', true, 'p2', '/(tabs)/history'],
  ])('record %s', async (_name, open, subject, href) => {
    mockRecordOn = open;
    if (subject) mockParams = { subject };
    const { findByLabelText } = render(<RundownScreen />);
    fireEvent.press(await findByLabelText(/^Weight:/));
    expect((router.push as jest.Mock).mock.calls).toEqual([[href]]);
  });
});

// Row 13 (CUL-2825; CV-13.2): Get ready was this route with an `appointmentId`. It retired
// as a screen, so the param redirects to the booking's own page and builds nothing here.
describe('CV-13.2: the Get ready route redirects to the one page', () => {
  afterEach(() => {
    mockParams = {};
  });

  it('an appointmentId goes to the page, the id a param of the fixed route', () => {
    mockParams = { appointmentId: 'appt-1' };
    render(<RundownScreen />);
    expect(mockRedirect).toHaveBeenCalledWith({ pathname: '/vet-visits/[id]', params: { id: 'appt-1' } });
    expect(buildRundown).not.toHaveBeenCalled();
  });

  it('carries a reminder’s pet and Home’s ask, and nothing else off the route', () => {
    mockParams = { appointmentId: 'appt-1', pet: 'pet-9', ask: '1', subject: 'pet-2', other: 'x' };
    render(<RundownScreen />);
    expect(mockRedirect).toHaveBeenCalledWith({
      pathname: '/vet-visits/[id]',
      params: { id: 'appt-1', pet: 'pet-9', ask: '1' },
    });
  });

  it('with no appointmentId it is the plain rundown, and never redirects', () => {
    (buildRundown as jest.Mock).mockResolvedValue({ petName: 'Mochi', generatedAtMs: 0, tiles: [], pastMeds: [] });
    render(<RundownScreen />);
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(buildRundown).toHaveBeenCalled();
  });
});

// CUL-2954: the rundown's windows and date line are the day's, so a rundown left open past
// midnight builds again, with no navigation.
describe('left open past midnight, the rundown is built again (CUL-2954)', () => {
  it('rebuilds once at local midnight while the app is in the foreground', async () => {
    const { AppState } = require('react-native');
    const before = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(2026, 11, 2, 23, 59, 30).getTime() });
    try {
      mockParams = {};
      render(<RundownScreen />);
      await act(async () => undefined);
      const builds = (buildRundown as jest.Mock).mock.calls.length;
      await act(async () => {
        jest.advanceTimersByTime(20_000);
      });
      expect((buildRundown as jest.Mock).mock.calls.length).toBe(builds);
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect((buildRundown as jest.Mock).mock.calls.length).toBe(builds + 1);
    } finally {
      jest.useRealTimers();
      AppState.currentState = before;
    }
  });
});
