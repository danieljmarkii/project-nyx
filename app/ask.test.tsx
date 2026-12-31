// Ask's empty-record door (CUL-503).
//
// The designed empty state (Principle 5) invites the owner to "Log something for
// {pet}". That door pushed the full-screen /log picker, so an owner arriving here met a
// different logging surface from the one the FAB opens. It now opens the app's one log
// sheet through `store/uiStore.ts`; the sheet is mounted at the root
// (components/log/LogSheetHost.tsx) precisely so it can present over a pushed screen
// like this one. Whether it DOES present over it on iOS is a device check, not a jest
// one: what this file pins is that the door asks for the sheet and pushes nothing.

// The screen is focused throughout, and expo-router's useFocusEffect re-runs a focused
// screen's effect whenever its callback changes, which is what the record re-read below
// rides on. Modelled here as an effect keyed on the callback.
// Its `focus` listeners run in the order they subscribed, and a changed callback goes to the back of the line.
let mockFocused = true;
const mockFocusListeners = new Set<() => void>();
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useFocusEffect: (cb: () => void | (() => void)) => {
    const { useEffect } = require('react');
    useEffect(() => {
      if (mockFocused) cb();
      const listener = () => { cb(); };
      mockFocusListeners.add(listener);
      return () => { mockFocusListeners.delete(listener); };
    }, [cb]);
  },
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
// The answer card's sparkline pulls in a native chart; the repo's other screen tests
// stub it the same way.
jest.mock('react-native-gifted-charts', () => ({ LineChart: () => null }));
jest.mock('../lib/supabase', () => ({ supabase: {} }));
jest.mock('../lib/db', () => ({ getDb: jest.fn() }));
jest.mock('../hooks/useIsOnline', () => ({ useIsOnline: () => true }));
let mockRecordOn = false;
jest.mock('../hooks/useAppConfig', () => ({
  ...jest.requireActual('../hooks/useAppConfig'),
  useAllowlistFlag: (key: string) => key === 'record' && mockRecordOn,
}));
// requireActual (C-34): the screen uses the module's pure helpers as they ship. Only the
// two functions that reach storage or the network are stubbed, and the suggestion read
// answers with an empty record, which is the state under test.
jest.mock('../lib/ask', () => ({
  ...jest.requireActual('../lib/ask'),
  loadAskSuggestions: jest.fn(() => ({ total: 0, chips: [], hasLooks: false })),
  askQuestion: jest.fn(),
}));

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, Platform, ScrollView, Text } from 'react-native';
import { router } from 'expo-router';
import AskScreen from './ask';
import { askQuestion, loadAskSuggestions } from '../lib/ask';
import { useAiConsentStore } from '../store/aiConsentStore';
import { useAuthStore } from '../store/authStore';
import { usePetStore } from '../store/petStore';
import { useUiStore } from '../store/uiStore';
import { useAskStore } from '../store/askStore';
import { useEventStore, type NyxEvent } from '../store/eventStore';
import { floorMaySpeak, markFloorSpoken, resetFloorSpeechForTests } from '../lib/floorSpeech';

const mockedSuggestions = loadAskSuggestions as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  usePetStore.setState({
    pets: [{ id: 'p1', name: 'Nyx' }] as never,
    activePet: { id: 'p1', name: 'Nyx' } as never,
  });
  useUiStore.setState({ logSheet: null });
  useEventStore.setState({ todayEvents: [] });
  useAskStore.setState({
    petId: null, messages: [], thinking: false, capped: null, disabled: false,
    lastQuestion: null, lastActivityMs: 0, unsaid: [],
  });
  mockedSuggestions.mockImplementation(() => ({ total: 0, chips: [], hasLooks: false }));
});

describe('Ask — the empty record’s door', () => {
  it('opens the log sheet at its grid and pushes nothing', () => {
    render(<AskScreen />);
    expect(useUiStore.getState().logSheet).toBeNull();

    fireEvent.press(screen.getByText('Log something for Nyx'));

    expect(useUiStore.getState().logSheet).toEqual({ initialType: null, veil: 'own' });
    expect(router.push).not.toHaveBeenCalled();
  });
});

// CUL-1475 — a record holding only daily looks is still empty to Ask (its tools are
// blind to looks), but the headline must not say nothing is logged over a record the
// owner has been answering (daily-look spec T-9).
describe('Ask — the empty record over a record of only looks', () => {
  it('names what the owner noticed, says Ask cannot read it, and keeps the door', () => {
    mockedSuggestions.mockImplementation(() => ({ total: 0, chips: [], hasLooks: true }));
    render(<AskScreen />);

    expect(screen.getByText("What you've noticed is on Nyx's record. Nothing else is logged yet.")).toBeTruthy();
    expect(
      screen.getByText(
        "Ask reads counts, trends, foods and meds, not the looks themselves. Log a meal or a symptom and I'll have something honest to say.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Once a few days are logged/)).toBeNull();
    expect(screen.getByText('Log something for Nyx')).toBeTruthy();
  });

  it('keeps the first form on a record with no looks', () => {
    render(<AskScreen />);
    expect(screen.getByText("Once a few days are logged, I'll have things to answer.")).toBeTruthy();
    expect(screen.queryByText(/What you've noticed/)).toBeNull();
  });
});

/** A row the sheet's save puts into Today. */
function loggedRow(id: string): NyxEvent {
  const now = new Date().toISOString();
  return {
    id, pet_id: 'p1', event_type: 'vomit', occurred_at: now, occurred_at_confidence: 'witnessed',
    severity: null, notes: null, source: 'manual', deleted_at: null, created_at: now, updated_at: now,
  };
}

// QA (1.2.0) — the door above opens the sheet OVER this screen, and a sheet is an overlay:
// the screen never loses focus, so its record read never re-ran and it went on saying the
// record was empty after the owner had logged. The read now also keys on the Today store,
// which the sheet's save prepends to.
describe('Ask — a log saved from the empty record’s door', () => {
  it('re-reads the record, so the empty state gives way to the chips', () => {
    render(<AskScreen />);
    expect(screen.getByText('Log something for Nyx')).toBeTruthy();

    mockedSuggestions.mockImplementation(() => ({ total: 1, chips: ['When did Nyx last vomit?'], hasLooks: false }));
    act(() => useEventStore.getState().prependEvent(loggedRow('ev-1')));

    expect(screen.queryByText('Log something for Nyx')).toBeNull();
    expect(screen.getByText('When did Nyx last vomit?')).toBeTruthy();
  });

  // The PM's words (CUL-3340, 2026-12-29). Ask reads notes only on a yes, so a line that says
  // answers include them would be untrue for everyone who has not given one.
  it('says notes are read only on a yes, under the box on a fresh conversation', () => {
    mockedSuggestions.mockImplementation(() => ({ total: 1, chips: ['When did Nyx last vomit?'], hasLooks: false }));
    render(<AskScreen />);
    expect(screen.getByText("Answers use what you've logged, and photos when your question needs them. Notes you type on entries are read only if you've said yes.")).toBeTruthy();
  });

  // The re-read rides its own focus callback, apart from the conversation's re-scope,
  // because re-running `focusPet` ends a conversation that has gone idle. A log saved
  // anywhere (another device's, landing on a sync) is not a visit to this screen, so it
  // must not end the conversation the owner left up.
  it('never ends a conversation left on screen, however idle, when Today moves', () => {
    jest.useFakeTimers();
    try {
      const start = new Date(2026, 9, 2, 9, 0).getTime();
      jest.setSystemTime(start);
      useAskStore.setState({
        petId: 'p1',
        messages: [{ id: 'm1', role: 'user', text: 'How is Nyx eating?' }],
        lastActivityMs: start,
      });
      render(<AskScreen />);
      expect(screen.getByText('How is Nyx eating?')).toBeTruthy();

      jest.setSystemTime(start + 24 * 60 * 60 * 1000);
      act(() => useEventStore.getState().prependEvent(loggedRow('ev-2')));

      expect(screen.getByText('How is Nyx eating?')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });
});

// CUL-3456: a no to AI reading notes ends the conversation, and so does ＋. An answer still being
// written then may quote a note, and its suggestions with it.
describe('Ask: an answer to a conversation that was ended', () => {
  const answer = { ok: true, answer: { headline: 'Late', detail: '', substantive: true } };
  it.each([
    ['ended', () => useAskStore.getState().startNew(), 0],
    ['about the pet switched away from', () => useAskStore.getState().focusPet('p2'), 0],
    ['left alone', () => {}, 2],
  ])('%s while it was out', async (_name, meanwhile, left) => {
    useAuthStore.setState({ user: { id: 'u' } } as never);
    useAiConsentStore.setState({ userId: 'u', row: { granted: true, copyVersion: '', source: 'settings', decidedAt: '' } } as never);
    mockedSuggestions.mockImplementation(() => ({ total: 1, chips: ['When did Nyx last vomit?'], hasLooks: false }));
    let land: (v: unknown) => void = () => {};
    (askQuestion as jest.Mock).mockImplementation(() => new Promise((r) => { land = r; }));
    const view = render(<AskScreen />);
    // The permission door answers from the yes in hand before anything can be sent.
    await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
    await act(async () => { fireEvent.press(screen.getByText('When did Nyx last vomit?')); });
    expect(askQuestion).toHaveBeenCalledTimes(1);
    view.unmount();
    act(meanwhile);
    await act(async () => { land(answer); });
    expect(useAskStore.getState().askTurns()).toHaveLength(left);
  });
});

// CUL-3456: from the tap to the wire. A suggestion AI wrote while it could read notes is marked, as
// the question and in the turns after it; a starter chip and a suggestion written without them are not.
describe('Ask: a tapped suggestion that may quote a note', () => {
  it.each([[true], [false], [undefined]])('notesReadable %s', async (notesReadable) => {
    useAuthStore.setState({ user: { id: 'u' } } as never);
    useAiConsentStore.setState({ userId: 'u', row: { granted: true, copyVersion: '', source: 'settings', decidedAt: '' } } as never);
    mockedSuggestions.mockImplementation(() => ({ total: 1, chips: ['When did Nyx last vomit?'], hasLooks: false }));
    (askQuestion as jest.Mock).mockResolvedValue({
      ok: true,
      answer: { outcome: 'answer', headline: 'Tuesday.', detail: '', substantive: true, component: null, provenance: null, safetyLead: null, readLine: null, followups: ['Was there blood?'], conversationCredited: true, generalMode: false, notesReadable },
    });
    render(<AskScreen />);
    await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
    await act(async () => { fireEvent.press(screen.getByText('When did Nyx last vomit?')); });
    await act(async () => { fireEvent.press(screen.getByText('Was there blood?')); });
    const marked = notesReadable === true;
    expect((askQuestion as jest.Mock).mock.calls.map(([p]) => p.mayQuoteNotes)).toEqual([false, marked]);
    const users = useAskStore.getState().askTurns().filter((t) => t.role === 'user');
    expect(users.map((t) => t.mayQuoteNotes === true)).toEqual([false, marked]);
  });
});

// CUL-3511: a long answer is shown whole, so landing at its end would put its warning off the screen.
describe('Ask: where the screen lands', () => {
  const body = { outcome: 'answer', headline: 'A long one.', detail: 'More.', substantive: true, component: null, provenance: null, safetyLead: 'Call your vet today.', readLine: null, followups: [], conversationCredited: true, generalMode: false };
  const layoutAt = (y: number) => ({ nativeEvent: { layout: { x: 0, y, width: 300, height: 2000 } } });

  it('meets an answer at its top, once, and a question at the end', () => {
    jest.useFakeTimers();
    try {
      mockedSuggestions.mockImplementation(() => ({ total: 1, chips: [], hasLooks: false }));
      render(<AskScreen />);
      const instance = screen.UNSAFE_getByType(ScrollView).instance ?? {};
      const scrollTo = jest.fn();
      const scrollToEnd = jest.fn();
      Object.assign(instance, { scrollTo, scrollToEnd });

      act(() => useAskStore.getState().pushQuestion('How is Nyx eating?'));
      act(() => { jest.advanceTimersByTime(100); });
      expect(scrollToEnd).toHaveBeenCalledTimes(1);

      act(() => useAskStore.getState().resolveAnswer(body as never));
      fireEvent(screen.getByText('Call your vet today.'), 'layout', layoutAt(240));
      fireEvent(screen.getByText('Call your vet today.'), 'layout', layoutAt(260));
      act(() => { jest.advanceTimersByTime(100); });
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 240 }));
      expect(scrollToEnd).toHaveBeenCalledTimes(1);

      act(() => useAskStore.getState().pushQuestion('And this week?'));
      act(() => { jest.advanceTimersByTime(100); });
      expect(scrollToEnd).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
});

// At its limit Ask points at what still opens. With Record open, Patterns and History are one page,
// so two chips under two old names would open the same place (CUL-3611).
describe('Ask at its limit: what still opens', () => {
  const chips = () => ['Patterns', 'History', 'Record'].filter((label) => screen.queryByText(label) !== null);
  const atLimit = (recordOn: boolean) => {
    mockRecordOn = recordOn;
    useAskStore.setState({ petId: 'p1', capped: { cap_reached: true, grain: 'message', cap: 'daily', resets_at: '2027-01-01T00:00:00Z', safetyLead: null } });
    render(<AskScreen />);
  };
  afterEach(() => { mockRecordOn = false; });

  it('one chip with Record open, in the tab\'s name, and it opens everything on Record', () => {
    atLimit(true);
    expect(chips()).toEqual(['Record']);
    fireEvent.press(screen.getByText('Record'));
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(tabs)/history', params: { type: 'all', ts: expect.any(String) } });
  });

  it('both chips with Record closed, each to its own screen', () => {
    atLimit(false);
    expect(chips()).toEqual(['Patterns', 'History']);
    fireEvent.press(screen.getByText('Patterns'));
    expect(router.push).toHaveBeenLastCalledWith('/insights');
    fireEvent.press(screen.getByText('History'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(tabs)/history', params: { date: 'today', ts: expect.any(String) } });
    expect(router.push).toHaveBeenCalledTimes(2);
  });
});

// CUL-3672: the limit note never stands alone while a warning is up.
describe('Ask at its limit: the saved warning', () => {
  const WARNING = 'The read of Nyx\u2019s stool says to call your vet now.';
  const limit = (safetyLead: string | null, grain: 'conversation' | 'message' = 'message') =>
    ({ cap_reached: true as const, grain, cap: grain === 'message' ? 'daily' as const : 'monthly' as const, resets_at: '2027-01-01T00:00:00Z', safetyLead });
  const words = () => screen.UNSAFE_getAllByType(Text).map((t) => [t.props.children].flat().join(''));

  it.each([['message'], ['conversation']] as const)('is drawn above the %s note, as it was saved', (grain) => {
    useAskStore.setState({ petId: 'p1', capped: limit(WARNING, grain), lastQuestion: 'What does Nyx eat?' });
    render(<AskScreen />);
    const said = words();
    const note = said.findIndex((w) => /^That's/.test(w));
    expect(said.indexOf(WARNING)).toBeGreaterThan(-1);
    expect(note).toBeGreaterThan(said.indexOf(WARNING));
    // No Premium line, and no line about what is free, beside a warning.
    expect(said.join(' ')).not.toMatch(/Premium|free, always/);
  });

  // An old suggestion still sends at the limit. Whatever comes back, or while it is out, the warning stays.
  it.each([
    ['still out', () => {}],
    ['a limit reply whose read failed', () => useAskStore.getState().resolveCapped(limit(null, 'conversation'))],
    ['no network', () => useAskStore.getState().resolveAnswer({ outcome: 'llm_unavailable', headline: 'Not now.', detail: '', substantive: false, component: null, provenance: null, safetyLead: null, readLine: null, followups: [], conversationCredited: false, generalMode: false })],
  ])('stays on screen, once, when the next question is %s', (_name, next) => {
    render(<AskScreen />);
    act(() => useAskStore.getState().pushQuestion('What does Nyx eat?'));
    act(() => useAskStore.getState().resolveCapped(limit(WARNING)));
    expect(screen.getAllByText(WARNING)).toHaveLength(1);
    act(() => useAskStore.getState().pushQuestion('And how often?'));
    act(next);
    expect(screen.getAllByText(WARNING)).toHaveLength(1);
    expect(words().join(' ')).not.toMatch(/Premium|free, always/);
    expect(useAskStore.getState().askTurns().some((t) => t.content.includes(WARNING))).toBe(false);
    act(() => useAskStore.getState().startNew());
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  // Left for the background and back with a question out, a second can be asked before the first is answered.
  // Leaving again takes both questions off the screen, and both replies still land.
  const OTHER = 'Nyx has had loose stool on 5 of the last 7 days.';
  const reply = { outcome: 'answer' as const, headline: 'Chicken.', detail: '', substantive: true, component: null, provenance: null, safetyLead: null, readLine: null, followups: [], conversationCredited: true, generalMode: false };
  const capped = (lead: string | null) => () => useAskStore.getState().resolveCapped(limit(lead));
  const answered = () => useAskStore.getState().resolveAnswer(reply);
  describe.each([[1], [2]])('two questions out, after %i trips to the background', (trips) => {
    it.each([
      ['a limit, then one with none', [capped(WARNING), capped(null)], [WARNING]],
      ['a limit, then one with another', [capped(WARNING), capped(OTHER)], [WARNING, OTHER]],
      ['a limit, then an answer', [capped(WARNING), answered], [WARNING]],
      ['an answer, then a limit', [answered, capped(WARNING)], [WARNING]],
    ])('%s: every warning stays, once, through the next question', (_name, land, kept) => {
      render(<AskScreen />);
      act(() => useAskStore.getState().pushQuestion('What does Nyx eat?'));
      act(() => useAskStore.getState().endOnBackground());
      act(() => useAskStore.getState().pushQuestion('And how often?'));
      if (trips === 2) act(() => useAskStore.getState().endOnBackground());
      land.forEach((l) => act(l));
      for (const w of kept) expect(screen.getAllByText(w)).toHaveLength(1);
      act(() => useAskStore.getState().pushQuestion('How much?'));
      for (const w of kept) expect(screen.getAllByText(w)).toHaveLength(1);
      expect(JSON.stringify(useAskStore.getState().askTurns())).not.toContain('loose stool');
    });
  });

  it('with none, the note is as it was', () => {
    useAskStore.setState({ petId: 'p1', capped: limit(null, 'conversation'), lastQuestion: 'What does Nyx eat?' });
    render(<AskScreen />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(words().join(' ')).toMatch(/Premium lifts the limit/);
  });

  it('meets the warning at its top, and a note without one at the end', () => {
    jest.useFakeTimers();
    try {
      mockedSuggestions.mockImplementation(() => ({ total: 1, chips: [], hasLooks: false }));
      for (const [lead, tops, ends] of [[WARNING, 1, 1], [null, 0, 2]] as const) {
        act(() => useAskStore.getState().startNew());
        const view = render(<AskScreen />);
        const instance = screen.UNSAFE_getByType(ScrollView).instance ?? {};
        const scrollTo = jest.fn();
        const scrollToEnd = jest.fn();
        Object.assign(instance, { scrollTo, scrollToEnd });
        act(() => useAskStore.getState().pushQuestion('How is Nyx?'));
        act(() => { jest.advanceTimersByTime(100); });
        act(() => useAskStore.getState().resolveCapped(limit(lead)));
        if (lead) fireEvent(screen.getByText(lead), 'layout', { nativeEvent: { layout: { x: 0, y: 180, width: 300, height: 900 } } });
        act(() => { jest.advanceTimersByTime(100); });
        expect(scrollTo).toHaveBeenCalledTimes(tops);
        expect(scrollToEnd).toHaveBeenCalledTimes(ends);
        view.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });
});

const VET_TODAY = 'Nyx has vomited 4 times this week. Call your vet today.';
const replied = (safetyLead: string | null, followups: string[] = []) =>
  ({ outcome: 'answer' as const, headline: 'Chicken.', detail: '', substantive: true, component: null, provenance: null, safetyLead, readLine: null, followups, conversationCredited: true, generalMode: false });
const limited = (safetyLead: string | null) =>
  ({ cap_reached: true as const, grain: 'message' as const, cap: 'daily' as const, resets_at: '2027-01-01T00:00:00Z', safetyLead });

// CUL-3682: Ask can be switched off for an account between two questions.
describe('Ask switched off mid conversation', () => {
  const OFF = "Ask isn't available on this account right now.";
  const drawn = () => screen.UNSAFE_getAllByType(Text).map((t) => [t.props.children].flat().join(''));

  it.each([
    ['an answer', () => useAskStore.getState().resolveAnswer(replied(VET_TODAY, ['And how often?']))],
    ['a limit reply', () => useAskStore.getState().resolveCapped(limited(VET_TODAY))],
  ])('keeps the warning drawn with %s, once, above its line', (_name, land) => {
    render(<AskScreen />);
    act(() => useAskStore.getState().pushQuestion('What does Nyx eat?'));
    act(land);
    act(() => useAskStore.getState().pushQuestion('And this week?'));
    act(() => useAskStore.getState().resolveDisabled());
    const said = drawn();
    expect(said.filter((w) => w === VET_TODAY)).toHaveLength(1);
    expect(said.indexOf(OFF)).toBeGreaterThan(said.indexOf(VET_TODAY));
    expect(said.indexOf(OFF)).toBe(said.length - 1);
    // Nothing on the screen sends.
    expect(screen.queryByPlaceholderText(/Ask about/)).toBeNull();
    expect(screen.queryByText('And how often?')).toBeNull();
  });

  it('keeps it above the line when the limit note is still up', () => {
    render(<AskScreen />);
    act(() => useAskStore.getState().resolveDisabled());
    act(() => useAskStore.getState().resolveCapped(limited(VET_TODAY)));
    const said = drawn();
    expect(said.filter((w) => w === VET_TODAY)).toHaveLength(1);
    expect(said.indexOf(OFF)).toBeGreaterThan(said.indexOf(VET_TODAY));
  });

  it('with no conversation, is its line alone', () => {
    render(<AskScreen />);
    act(() => useAskStore.getState().resolveDisabled());
    expect(drawn()).toEqual(['Ask', 'Nyx', OFF]);
  });
});

// CUL-3683: the alert role speaks on neither platform, so the screen does.
describe('Ask says a warning aloud when it lands', () => {
  const OTHER = 'Nyx has had loose stool on 5 of the last 7 days.';
  const os = Platform.OS;
  let plain: jest.SpyInstance;
  let queued: jest.SpyInstance;
  const land = (lead: string | null) => act(() => useAskStore.getState().resolveAnswer(replied(lead)));
  const comeBack = () => {
    mockFocused = true;
    act(() => [...mockFocusListeners].forEach((l) => l()));
  };
  const said = () => [...plain.mock.calls, ...queued.mock.calls].map(([m]) => m);

  beforeEach(() => {
    Platform.OS = 'ios';
    AppState.currentState = 'active';
    resetFloorSpeechForTests();
    plain = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    queued = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
    plain.mockClear();
    queued.mockClear();
  });
  afterEach(() => {
    plain.mockRestore();
    queued.mockRestore();
    Platform.OS = os;
    mockFocused = true;
    resetFloorSpeechForTests();
  });

  it.each([
    ['ios', 'an answer', () => useAskStore.getState().resolveAnswer(replied(VET_TODAY))],
    ['ios', 'a limit reply', () => useAskStore.getState().resolveCapped(limited(VET_TODAY))],
    ['android', 'an answer', () => useAskStore.getState().resolveAnswer(replied(VET_TODAY))],
  ] as const)('on %s, word for word, once, with %s', (platform, _name, reply) => {
    Platform.OS = platform;
    const view = render(<AskScreen />);
    act(reply);
    expect(plain.mock.calls).toEqual([[VET_TODAY]]);
    // The next question redraws a limit reply's card; leaving and coming back redraws every one.
    act(() => useAskStore.getState().pushQuestion('And how often?'));
    view.unmount();
    render(<AskScreen />);
    expect(screen.getByText(VET_TODAY)).toBeTruthy();
    expect(said()).toEqual([VET_TODAY]);
  });

  it('again with the next reply that carries it, and never for one that does not', () => {
    render(<AskScreen />);
    land(VET_TODAY);
    land(null);
    expect(said()).toEqual([VET_TODAY]);
    land(VET_TODAY);
    expect(said()).toEqual([VET_TODAY, VET_TODAY]);
  });

  it('holds the floor, and waits its turn behind another warning still being read', () => {
    markFloorSpoken(undefined, 'Biscuit: call your vet now.', 'another-read');
    render(<AskScreen />);
    land(VET_TODAY);
    expect(plain).not.toHaveBeenCalled();
    expect(queued.mock.calls).toEqual([[VET_TODAY, { queue: true }]]);
    resetFloorSpeechForTests();
    land(VET_TODAY);
    expect(floorMaySpeak()).toBe(true);
  });

  it('waits while Ask is behind another screen, then says both that landed', () => {
    mockFocused = false;
    useAskStore.setState({ petId: 'p1' });
    render(<AskScreen />);
    land(VET_TODAY);
    land(OTHER);
    expect(said()).toEqual([]);
    comeBack();
    expect(said()).toEqual([`${VET_TODAY} ${OTHER}`]);
  });

  it('waits while the app is not in front', () => {
    try {
      AppState.currentState = 'inactive';
      render(<AskScreen />);
      land(VET_TODAY);
      expect(said()).toEqual([]);
      AppState.currentState = 'active';
      const listeners = (AppState.addEventListener as jest.Mock).mock.calls.map(([, cb]) => cb as (s: string) => void);
      act(() => listeners.forEach((l) => l('active')));
      expect(said()).toEqual([VET_TODAY]);
    } finally {
      AppState.currentState = 'active';
    }
  });

  it('never says one pet\u2019s warning after a switch to another', () => {
    useAskStore.setState({ petId: 'p2' });
    land(VET_TODAY);
    render(<AskScreen />);
    expect(said()).toEqual([]);
    expect(screen.queryByText(VET_TODAY)).toBeNull();
  });

  it('nor when the switch was made while Ask was behind another screen', () => {
    render(<AskScreen />);
    mockFocused = false;
    land(VET_TODAY);
    act(() => usePetStore.setState({ activePet: { id: 'p2', name: 'Biscuit' } as never }));
    comeBack();
    expect(said()).toEqual([]);
    expect(screen.queryByText(VET_TODAY)).toBeNull();
    land(OTHER);
    expect(said()).toEqual([OTHER]);
  });
});
