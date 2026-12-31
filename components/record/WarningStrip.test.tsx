// The warning on top (CUL-3333; docs/nyx-record-requirements.md §9 criteria 14 and 15).
//
// THE TEST THAT MATTERS draws Home's real Signal zone and the strip over ONE set of findings and
// compares what each says: Home and Record never disagree on the same fixture. The stored
// sentence is poisoned throughout, since a model may have phrased it and no model writes here.

let mockScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 320, height: 844, scale: 3, fontScale: mockScale }),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  // Focus, and a tab opened again: `mockOpened` re-runs every screen's focus effects.
  useFocusEffect: (cb: () => void | (() => void)) => {
    const React = require('react');
    const [n, again] = React.useState(0);
    React.useEffect(() => {
      const f = () => again((k: number) => k + 1);
      mockOpened.add(f);
      return () => mockOpened.delete(f);
    }, []);
    React.useEffect(cb, [cb, n]);
  },
}));
const mockOpened = new Set<() => void>();
/** What the server's `ai_signals` read answers. */
let mockServer: () => Promise<{ data: unknown; error: unknown }>;
jest.mock('../../lib/supabase', () => ({
  supabase: { from: (table: string) => {
    if (table !== 'ai_signals') throw new Error(`unexpected read of ${table}`);
    const q: Record<string, unknown> = { maybeSingle: () => mockServer() };
    for (const k of ['select', 'eq', 'order', 'limit']) q[k] = () => q;
    return q;
  }, functions: { invoke: jest.fn(async () => ({ data: null, error: new Error('offline') })) } },
}));
jest.mock('../../lib/db', () => ({ getDb: () => ({ getAllSync: () => [] }), countRecordGaps: async () => ({ unsent: 0, refused: 0 }) }));
jest.mock('../../lib/sync', () => ({ syncPendingEvents: jest.fn(async () => {}), syncPendingMeals: jest.fn(async () => {}) }));
jest.mock('../../lib/emergencyDoorRead', () => ({ loadEmergencyRead: () => new Promise<never>(() => {}) }));
jest.mock('../../hooks/useFloorOn', () => ({ useFloorOn: () => false }));
let mockGap: { text: string | null; answered: boolean; failed: boolean };
jest.mock('../../hooks/useGapWarning', () => ({ useGapWarning: () => ({ ...mockGap, retry: () => {}, reading: false }) }));
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => true }));
const mockHaptic = jest.fn();
jest.mock('expo-haptics', () => new Proxy({}, { get: (_t, k) => (k === '__esModule' ? true : /Async$/.test(String(k)) ? mockHaptic : {}) }));

const mockScreen = jest.fn(async (..._a: unknown[]) => ({ kind: 'unanswered' }) as unknown);
jest.mock('../../lib/signalLead', () => ({
  loadSignalLead: () => new Promise<never>(() => {}),
  loadSignalRowTrial: async () => null,
  loadSignalRowScreen: (...a: unknown[]) => mockScreen(...a),
}));
// Reads the phone's own reads, which no test here has.
jest.mock('../../lib/readCopy', () => ({ readNearBuild: async () => null }));
jest.mock('../../lib/vetVisits', () => ({ visitMovedNearBuild: async () => null }));

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ScrollView, StyleSheet } from 'react-native';
import { theme } from '../../constants/theme';
import { cancelPendingSignalRegens, regenerateSignal, type CachedFinding, type SignalFinding } from '../../lib/signal';
import type { SignalCounts } from '../../lib/signalCounts';
import { useHistoryScopeStore } from '../../store/historyScopeStore';
import { usePetStore, type Pet } from '../../store/petStore';
import { useRecordWarningStore } from '../../store/recordWarningStore';
import { useSyncStore } from '../../store/syncStore';
import { SignalZone } from '../home/SignalZone';
import { ThemedText } from '../ui/ThemedText';
import { BesideWarning, PinnedWarning, WarningStrip } from './WarningStrip';

const POISON = 'MODEL WORDS: she seems better, nothing to worry about.';
const PET = 'pet-1';
const NYX: Pet = {
  id: PET, name: 'Nyx', species: 'cat', breed: null, date_of_birth: null, date_of_birth_precision: 'exact',
  sex: 'female', weight_kg: null, photo_path: null,
};

const PHOTO_DAY = new Date(2026, 8, 22, 15, 0).toISOString();
const chronic = {
  type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', episodeCount: 14, spanDays: 40, activeWeeks: 5, symptomDays: 12,
  daysSinceLastEpisode: 1, firstOnsetIso: '2026-08-03T12:00:00Z', tier: 'firm', windowDays: 56,
} as const;
const worsening = { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'cough', currentCount: 7, priorCount: 2, currentDays: 5, priorDays: 2, trigger: 'more_days', tier: 'firm', windowDays: 7 } as const;
const burden = { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', count: 5, days: 4, runDays: 3, daysSinceRunEnd: 0, countArm: true, persistenceArm: true, tier: 'today', windowDays: 7 } as const;
const eatingLess = { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 3, refusedFoodLabel: null, ratedMealsConsidered: 9 } as const;
const redFlag = { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['foreign_material'], mostRecentFlaggedIso: PHOTO_DAY, flaggedIncidentCount: 1, windowDays: 14 } as const;
const weightLoss = {
  type: 'weight_loss', priorityClass: 'safety', tier: 'firm', latestDay: '2026-11-14', highBeforeDay: '2026-06-15', highBeforeEnteredDay: '2026-10-09',
  latest: { kg: 3.69, source: 'home_scale', confirmed: true }, highBefore: { kg: 4.4, source: 'home_scale', confirmed: false },
} as const;
const upcoming = { on: '2026-11-14', appointmentId: 'appt-1', passed: false };
const passed = { ...upcoming, passed: true };
const care = (state: string, more: object = {}) => ({ careState: { state, text: null, ...more } });

/** Every safety type and every care state Home draws, by name. */
const CASES: [string, object][] = [
  ['chronicity, firm', chronic],
  ['chronicity, standard', { ...chronic, tier: 'standard' }],
  ['worsening, firm', worsening],
  ['worsening, soft', { ...worsening, tier: 'soft', trigger: 'more_episodes' }],
  ['worsening, standard', { ...worsening, tier: 'standard' }],
  ['burden, today', burden],
  ['burden, soon', { ...burden, tier: 'soon', persistenceArm: false }],
  ['eating less', eatingLess],
  ['refused a usual food', { ...eatingLess, trigger: 'refused_normal_food', refusedFoodLabel: 'Kibble' }],
  ['refused every bowl', { ...eatingLess, allRefused: true }],
  ['sustained refusal', { ...eatingLess, trigger: 'sustained_refusal', sustainedRefusal: { meals: 4, refused: 4, picked: 0, days: 2, windowHours: 48, firstIso: PHOTO_DAY } }],
  ['a refusal this build has no name for', { ...eatingLess, trigger: 'someday' }],
  ['weight, firm', weightLoss],
  ['weight, soft', { ...weightLoss, tier: 'soft' }],
  ['weight, nothing but its type', { type: 'weight_loss' }],
  ['red flag', redFlag],
  ['red flag, call now', { ...redFlag, tier: 'call_now', tierIso: PHOTO_DAY, tierReadIso: new Date().toISOString() }],
  ['red flag, an old call now', { ...redFlag, tier: 'call_now', tierIso: PHOTO_DAY, tierReadIso: PHOTO_DAY }],
  ['a read that says to call', { ...redFlag, flags: [], callOnly: true, tier: 'call_today', tierIso: PHOTO_DAY }],
  ['red flag, visit booked', { ...redFlag, tier: 'call_today', bookedVisit: upcoming }],
  ['your vet knows', { ...chronic, ...care('with_vet', { text: "Nyx's vomiting, your vet knows. You said so on Nov 2. 3 since." }) }],
  ['recheck booked', { ...chronic, ...care('recheck_booked', { text: "Nyx's vomiting, your vet knows. Recheck on Nov 20." }) }],
  ['raised again', { ...chronic, ...care('raised_again', { backLine: 'Back because it came 4 times since Nov 2.' }) }],
  ['visit booked', { ...chronic, ...care('visit_booked', { bookedVisit: upcoming }) }],
  ['visit come', { ...chronic, ...care('visit_booked', { bookedVisit: passed }) }],
  ['worsening, visit booked', { ...worsening, ...care('raised', { bookedVisit: upcoming }) }],
  ['a care state on a finding that may not have one', { ...eatingLess, ...care('with_vet', { text: 'Quiet.' }) }],
];

const cached = (finding: object, rank = 0): CachedFinding => ({ rank, text: POISON, finding: finding as SignalFinding });
const HOUR = 3_600_000;
/** The server's row for this pet. */
function signal(findings: unknown, over: object = {}): void {
  const row = { signal_text: POISON, is_building: false, findings, coverage: [], generated_at: new Date().toISOString(), expires_at: new Date(Date.now() + HOUR).toISOString(), engine_flags: null, ...over };
  mockServer = async () => ({ data: row, error: null });
}
const noRow = () => void (mockServer = async () => ({ data: null, error: null }));
const offline = () => void (mockServer = async () => { throw new Error('offline'); });
const hangs = () => void (mockServer = () => new Promise(() => {}));
/** Every mounted screen is opened again, as a tab is. */
const reopen = () => act(async () => { [...mockOpened].forEach((f) => f()); for (let i = 0; i < 25; i++) await Promise.resolve(); });
const settle = () => act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); });
async function said(node: React.ReactElement, id: string): Promise<string | null> {
  const view = render(node);
  await settle();
  const label = (view.queryAllByTestId(id)[0]?.props.accessibilityLabel as string | undefined) ?? null;
  view.unmount();
  return label;
}
interface Drawn { children: (Drawn | string)[] }
const textOf = (n: Drawn | string): string => (typeof n === 'string' ? n : n.children.map(textOf).join(' '));

beforeEach(() => {
  jest.clearAllMocks();
  cancelPendingSignalRegens(); // forgets every row read, as sign-out does
  mockGap = { text: null, answered: true, failed: false };
  mockScreen.mockImplementation(async () => ({ kind: 'unanswered' }));
  usePetStore.setState({ pets: [NYX], activePet: NYX });
  useRecordWarningStore.setState({ knownFor: null });
});

describe('Home and Record say one thing (criterion 14)', () => {
  it.each(CASES)('%s', async (_name, finding) => {
    signal([cached(finding)]);
    const home = await said(<SignalZone />, 'signal-row');
    const record = await said(<WarningStrip petId={PET} />, 'record-warning');
    expect(home).toBeTruthy();
    expect(record?.replace(/^Warning\. /, '')).toBe(home);
    expect(`${home}${record}`).not.toContain('MODEL');
  });

  it.each(CASES)('%s: every word spoken is on the strip, and nothing a model wrote', async (_name, finding) => {
    signal([cached(finding)]);
    render(<WarningStrip petId={PET} />);
    await settle();
    const strip = screen.getByTestId('record-warning');
    const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const drawn = new Set(words(textOf(strip as unknown as Drawn)));
    expect(words((strip.props.accessibilityLabel as string).replace(/^Warning\. /, '')).filter((w) => !drawn.has(w))).toEqual([]);
    expect(textOf(strip as unknown as Drawn)).not.toContain('MODEL');
  });

  const counts: SignalCounts = {
    recent: { episodes: 6, days: 4, carriedDays: 0, carriedBouts: 0, carriedIn: false },
    prior: { episodes: 2, days: 2, carriedDays: 0, carriedBouts: 0, carriedIn: false },
    lookbackWeeks: 8, activeWeeks: 6, carriedWeeks: 0, lookbackEpisodes: 17, daysSinceLast: 0, lastRanTo: null,
  };
  it.each([
    ['answers', { kind: 'ready', title: 'Vomiting in 6 of the last 8 weeks', composed: { finding: chronic, counts, priorStated: false }, trialLineShown: null }, '17 episodes'],
    ['sets it aside', { kind: 'set_aside', keptLine: null }, 'Worth booking a vet visit.'],
  ])('when the screen %s, both take its count', async (_name, answer, holds) => {
    mockScreen.mockImplementation(async () => answer);
    signal([cached(chronic)]);
    const home = await said(<SignalZone />, 'signal-row');
    expect(home).toContain(holds);
    expect(home).not.toContain('14 episodes');
    expect(await said(<WarningStrip petId={PET} />, 'record-warning')).toBe(`Warning. ${home}`);
  });

  it('the ask is there before the screen answers', async () => {
    mockScreen.mockImplementation(() => new Promise(() => {}));
    signal([cached(chronic)]);
    render(<WarningStrip petId={PET} />);
    await settle();
    expect(textOf(screen.getByTestId('record-warning-text') as unknown as Drawn)).toContain('Worth booking a vet visit.');
  });

  it('a new finding is never said with the last one’s count', async () => {
    mockScreen.mockImplementationOnce(async () => ({ kind: 'ready', title: 'Vomiting in 6 of the last 8 weeks', composed: null, trialLineShown: null }));
    signal([cached(chronic)]);
    render(<WarningStrip petId={PET} />);
    await settle();
    expect(screen.getByTestId('record-warning').props.accessibilityLabel).toContain('6 of the last 8');
    mockScreen.mockImplementation(() => new Promise(() => {}));
    signal([cached(worsening)]);
    await reopen();
    expect(screen.getByTestId('record-warning').props.accessibilityLabel).toMatch(/^Warning\. Coughing on 5 of/);
  });

  it('a log re-reads the count, as Home’s row does', async () => {
    signal([cached(chronic)]);
    render(<WarningStrip petId={PET} />);
    await settle();
    expect(mockScreen).toHaveBeenCalledTimes(1);
    await act(async () => useSyncStore.setState((s) => ({ hydrationTick: s.hydrationTick + 1 })));
    expect(mockScreen).toHaveBeenCalledTimes(2);
  });

  /** Every warning drawn, in order, as VoiceOver says it. */
  const allSaid = () => screen.queryAllByTestId('record-warning').map((r) => (r.props.accessibilityLabel as string).replace(/^Warning\. /, ''));
  const refusesAll = { ...eatingLess, allRefused: true };

  it.each<[string, object[]]>([
    ['a vomit photo and a cat refusing every meal', [redFlag, refusesAll]],
    ['vomiting and weight loss', [chronic, weightLoss]],
    ['not eating and weight loss', [eatingLess, weightLoss]],
    ['four at once', [redFlag, refusesAll, chronic, weightLoss]],
    ['two about one thing', [worsening, { ...worsening, currentDays: 6 }]],
    ['two foods refused (CUL-3606)', ['Salmon', 'Chicken'].map((refusedFoodLabel) => ({ ...eatingLess, trigger: 'refused_normal_food', refusedFoodLabel }))],
  ])('%s: every one is said, in Home’s order and words (CUL-3473)', async (_name, findings) => {
    signal(findings.map((f, i) => cached(f, i)));
    const view = render(<SignalZone />);
    await settle();
    const home = view.getAllByTestId('signal-row').map((r) => r.props.accessibilityLabel as string);
    view.unmount();
    render(<WarningStrip petId={PET} />);
    await settle();
    expect(home).toHaveLength(findings.length);
    expect(allSaid()).toEqual(home);
  });

  it('two about one thing are never drawn under one key', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    signal([cached(worsening, 0), cached({ ...worsening, currentDays: 6 }, 1)]);
    render(<WarningStrip petId={PET} />);
    await settle();
    expect(errors.mock.calls.filter((c) => String(c[0]).includes('same key'))).toEqual([]);
    errors.mockRestore();
  });

  it('one the vet knows about stands below one that still asks', async () => {
    signal([cached({ ...chronic, ...care('with_vet', { text: 'Your vet knows.' }) }, 0), cached(eatingLess, 1)]);
    render(<WarningStrip petId={PET} />);
    await settle();
    expect(allSaid()).toHaveLength(2);
    expect(allSaid()[1]).toContain('your vet knows');
  });

  it('Home’s vomiting-gap warning is last, in Home’s words, and is said alone too', async () => {
    mockGap = { text: 'Gaps between vomiting episodes are getting shorter.', answered: true, failed: false };
    signal([cached(refusesAll)]);
    const view = render(<SignalZone />);
    await settle();
    const home = textOf(view.getByTestId('signal-gap-warning') as unknown as Drawn);
    view.unmount();
    render(<WarningStrip petId={PET} />);
    await settle();
    expect(allSaid()).toHaveLength(2);
    expect(allSaid()[1]).toBe(home);
    signal([]);
    await reopen();
    expect(allSaid()).toEqual([home]);
  });

  it('a finding that is not a safety one is not a warning', async () => {
    signal([cached({ type: 'stood_down', priorityClass: 'insight', symptomType: 'vomit', recencyDays: 14, tier: 'firm', lastEpisodeIso: PHOTO_DAY, stoodDownAt: new Date().toISOString(), formerRank: 0 })]);
    render(<WarningStrip petId={PET} />);
    await settle();
    expect(screen.queryByTestId('record-warning')).toBeNull();
  });
});

describe('the summary’s slot (criterion 15)', () => {
  const page = (petId = PET) => (
    <>
      <WarningStrip petId={petId} />
      <BesideWarning petId={petId}><ThemedText>the summary</ThemedText></BesideWarning>
    </>
  );
  const shows = () => ({ strip: screen.queryAllByTestId('record-warning').length > 0, summary: screen.queryByText('the summary') !== null });

  const open = async (node = page()) => {
    const view = render(node);
    await settle();
    return view;
  };

  it('a Signal that was read: the summary may show, with a warning or without', async () => {
    signal([cached(chronic)]);
    await open();
    expect(shows()).toEqual({ strip: true, summary: true });
    signal([]);
    await reopen();
    expect(shows()).toEqual({ strip: false, summary: true });
  });

  it.each<[string, () => void]>([
    ['not answered yet', hangs],
    ['the server cannot be reached', offline],
    ['no Signal was ever built', noRow],
    ['a row that was never dated', () => signal([], { generated_at: null })],
    ['findings that are not a list', () => signal('nope')],
  ])('%s: neither shows', async (_name, given) => {
    given();
    await open();
    expect(shows()).toEqual({ strip: false, summary: false });
  });

  it('a switch to a pet whose read is out shows nothing of the last one', async () => {
    signal([cached(chronic)]);
    const view = await open();
    hangs();
    await act(async () => usePetStore.setState({ activePet: { ...NYX, id: 'pet-2' } }));
    view.rerender(page('pet-2'));
    await settle();
    expect(shows()).toEqual({ strip: false, summary: false });
  });

  it('a calm Signal the server then has no row for: a newer warning may be unread, so no summary, with a connection or without (CUL-3528)', async () => {
    signal([]);
    await open();
    expect(shows().summary).toBe(true);
    for (const then of [noRow, offline]) {
      then();
      await reopen();
      expect(shows()).toEqual({ strip: false, summary: false });
    }
    signal([]);
    await reopen();
    expect(shows().summary).toBe(true);
  });

  it('no connection alone leaves both as they were last read (the spec’s "No connection")', async () => {
    signal([cached(chronic)]);
    await open();
    offline();
    await reopen();
    expect(shows()).toEqual({ strip: true, summary: true });
  });

  it('and a warning in hand stays, with no summary beside it', async () => {
    signal([cached(chronic)]);
    await open();
    noRow();
    await reopen();
    expect(shows()).toEqual({ strip: true, summary: false });
  });

  // An expired row may be hiding a call that has since fallen due (the engine ends one early for
  // a cat not eating); the warning already in hand stays, as on Home.
  it('a Signal that has run out keeps its warning and keeps the summary away', async () => {
    signal([cached(chronic)], { expires_at: new Date(Date.now() - HOUR).toISOString() });
    await open();
    expect(shows()).toEqual({ strip: true, summary: false });
  });

  it('two warnings, both named: the summary may show; one with no words among them: it may not (CUL-3473)', async () => {
    signal([cached(redFlag, 0), cached({ ...eatingLess, allRefused: true }, 1)]);
    await open();
    expect(screen.getAllByTestId('record-warning')).toHaveLength(2);
    expect(shows()).toEqual({ strip: true, summary: true });
    signal([cached(redFlag, 0), cached({ type: 'someday_loss', priorityClass: 'safety' }, 1), cached(eatingLess, 2)]);
    await reopen();
    // Not read in full (CUL-3651), so the refusal said before stays beside the new two.
    expect(screen.getAllByTestId('record-warning')).toHaveLength(3);
    expect(shows()).toEqual({ strip: true, summary: false });
  });

  it('a request for a second weigh-in is no warning: it is not said, holds no summary back and hides no warning (CUL-3463)', async () => {
    const recheck = { type: 'weight_recheck', priorityClass: 'insight', latestDay: '2026-11-14' };
    signal([cached(recheck, 0), cached(chronic, 1)]);
    await open();
    expect(shows()).toEqual({ strip: true, summary: true });
    expect(screen.getByTestId('record-warning').props.accessibilityLabel).toMatch(/vomit/i);
    signal([cached(recheck, 0), cached(chronic, 1), cached(weightLoss, 2)]);
    await reopen();
    expect(screen.getAllByTestId('record-warning')).toHaveLength(2);
    expect(shows()).toEqual({ strip: true, summary: true });
  });

  // A type a later server sends: Home has no words for it, so neither has the strip.
  const unknown = { type: 'someday_loss', priorityClass: 'safety', tier: 'firm' };
  it.each<[string, unknown, boolean]>([
    ['a safety finding with no words', [cached(unknown)], false],
    ['the same beside one with words', [cached(unknown, 0), cached(chronic, 1)], true],
    ['the server’s vomiting-gap warning', [cached({ type: 'gap_shortening', priorityClass: 'insight', symptomType: 'vomit' })], true],
    ['a type and a class this build does not know', [cached({ type: 'someday_loss', tier: 'firm' })], false],
    ['an entry that is nothing', [null], false],
    ['an entry with no finding', [{ rank: 0, text: 'x' }, cached(chronic, 1)], true],
    ['a photo finding with no flags, said without naming one', [cached({ ...redFlag, flags: undefined })], true],
  ])('%s keeps the summary away, and never takes the page down', async (_name, findings, strip) => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    signal(findings);
    await open();
    expect(shows()).toEqual({ strip, summary: false });
  });

  it.each([['no class', undefined], ['the class of an insight', 'insight']])('a safety type stored with %s is said as the warning it is (CUL-3471)', async (_name, priorityClass) => {
    signal([cached({ ...chronic, priorityClass })]);
    await open();
    expect(screen.getByTestId('record-warning').props.accessibilityLabel).toMatch(/^Warning\. .*vomit/i);
    // The server skips one stored as an insight, so a summary could be written without knowing of it.
    if (priorityClass === 'insight') expect(shows()).toEqual({ strip: true, summary: false });
  });

  // Said or not: this phone read it, so the server wrote without knowing of it.
  it.each([
    ['is standing', { text: 'The gaps are getting shorter.', answered: true, failed: false }, true],
    ['stands from an earlier read, and the last one failed', { text: 'The gaps are getting shorter.', answered: true, failed: true }, true],
    ['could not be read', { text: null, answered: true, failed: true }, false],
    ['has not answered', { text: null, answered: false, failed: false }, false],
  ])('Home’s vomiting-gap warning %s: no summary', async (_name, gap, strip) => {
    mockGap = gap;
    signal([]);
    await open();
    expect(shows()).toEqual({ strip, summary: false });
  });

  it('sign-out’s wipe takes both, on the spot', async () => {
    signal([cached(chronic)]);
    await open();
    act(() => cancelPendingSignalRegens());
    expect(shows()).toEqual({ strip: false, summary: false });
    expect(useRecordWarningStore.getState().knownFor).toBeNull();
  });

  it('the strip leaving takes the yes with it', async () => {
    signal([]);
    const view = await open();
    expect(shows().summary).toBe(true);
    view.rerender(<BesideWarning petId={PET}><ThemedText>the summary</ThemedText></BesideWarning>);
    expect(shows().summary).toBe(false);
  });
});

// PM, 2026-12-30: A.
describe('part of the Signal could not be read (CUL-3610)', () => {
  const MOCHI: Pet = { ...NYX, id: 'pet-2', name: 'Mochi' };
  const line = () => {
    const at = screen.queryByTestId('record-signal-unread');
    return at === null ? null : textOf(at as unknown as Drawn).trim();
  };
  const summary = () => screen.queryByText('the summary') !== null;
  const page = (petId = PET) => (
    <>
      <WarningStrip petId={petId} />
      <BesideWarning petId={petId}><ThemedText>the summary</ThemedText></BesideWarning>
    </>
  );
  const open = async () => {
    const view = render(page());
    await settle();
    return view;
  };
  const NYXS = "Couldn't read everything in Nyx's Signal just now, so this isn't an all-clear.";
  beforeEach(() => { jest.spyOn(console, 'warn').mockImplementation(() => {}); });

  it.each<[string, unknown]>([
    ['the saved list is not a list', 'nope'],
    ['an entry is nothing', [null]],
    ['an entry has lost its finding', [{ rank: 0, text: 'x' }]],
  ])('%s: Record says Home’s sentence, word for word, and no summary', async (_name, findings) => {
    signal(findings);
    const view = render(<SignalZone />);
    await settle();
    expect(view.getByText(NYXS)).toBeTruthy();
    view.unmount();
    await open();
    expect(line()).toBe(NYXS);
    expect(screen.queryByTestId('record-warning')).toBeNull();
    expect(summary()).toBe(false);
  });

  it.each<[string, unknown[]]>([
    ['before', [null, cached(chronic, 1)]],
    ['after', [cached(chronic, 0), null]],
  ])('what was lost was stored %s a warning: the warning is what it was, and the line is under it', async (_name, findings) => {
    signal([cached(chronic)]);
    const whole = await said(<WarningStrip petId={PET} />, 'record-warning');
    cancelPendingSignalRegens();
    mockGap = { text: 'Gaps.', answered: true, failed: false };
    signal(findings);
    await open();
    expect(screen.getAllByTestId('record-warning').map((w) => w.props.accessibilityLabel)).toEqual([whole, 'Warning. Gaps.']);
    const drawn = JSON.stringify(screen.toJSON());
    expect(drawn.indexOf('record-signal-unread')).toBeGreaterThan(drawn.lastIndexOf('"record-warning"'));
    expect(drawn.lastIndexOf('"record-warning"')).toBeGreaterThan(0);
    expect(summary()).toBe(false);
  });

  it('it goes by itself once the Signal is read in full, and the summary comes back', async () => {
    signal([null]);
    await open();
    expect(line()).toBe(NYXS);
    signal([]);
    await reopen();
    expect(line()).toBeNull();
    expect(summary()).toBe(true);
  });

  it('no connection, and no row, leave it standing', async () => {
    signal([null]);
    await open();
    for (const then of [offline, noRow]) {
      then();
      await reopen();
      expect(line()).toBe(NYXS);
    }
  });

  it('a rebuild that failed can bring it, and the next whole read takes it away', async () => {
    signal([cached(chronic)]);
    await open();
    expect(line()).toBeNull();
    signal([null], { generated_at: new Date(Date.now() + 1000).toISOString() });
    await act(async () => { await regenerateSignal(PET, 'log'); });
    await settle();
    expect(line()).toBe(NYXS);
    expect(screen.getByTestId('record-warning')).toBeTruthy();
    signal([cached(chronic)], { generated_at: new Date(Date.now() + 2000).toISOString() });
    await reopen();
    expect(line()).toBeNull();
    expect(screen.getByTestId('record-warning')).toBeTruthy();
  });

  it('it never shows for another pet, and each pet’s is under its own name', async () => {
    usePetStore.setState({ pets: [NYX, MOCHI], activePet: NYX });
    signal([null]);
    const view = await open();
    expect(line()).toBe(NYXS);
    const to = async (pet: Pet) => {
      await act(async () => usePetStore.setState({ activePet: pet }));
      view.rerender(page(pet.id));
    };
    hangs();
    await to(MOCHI);
    expect(line()).toBeNull();
    await settle();
    expect(line()).toBeNull();
    signal([null]);
    await reopen();
    expect(line()).toBe(NYXS.replace('Nyx', 'Mochi'));
    hangs();
    await to(NYX);
    expect(line()).toBe(NYXS);
  });

  it.each<[string, () => void]>([
    ['a whole Signal with a warning', () => signal([cached(chronic)])],
    ['a whole Signal with none', () => signal([])],
    ['a Signal never read: offline', offline],
    ['a Signal never read: no row', noRow],
    ['a Signal still being read', hangs],
  ])('%s: no line', async (_name, given) => {
    given();
    await open();
    expect(line()).toBeNull();
  });

  it('with a Signal never read, Home does not say it either', async () => {
    offline();
    render(<SignalZone />);
    await settle();
    expect(screen.queryByText(NYXS)).toBeNull();
  });

  it('it is text, not a door, and wraps at any size', async () => {
    signal([null]);
    await open();
    const row = screen.getByTestId('record-signal-unread');
    expect(row.props.onClick ?? row.props.onPress).toBeUndefined();
    expect(screen.getByText(NYXS).props.numberOfLines).toBeUndefined();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
});

describe('the phone’s own vomiting check could not run (CUL-3642)', () => {
  const NYXS = "Couldn't check Nyx's vomiting pattern just now, so this isn't an all-clear.";
  const SIGNALS = "Couldn't read everything in Nyx's Signal just now, so this isn't an all-clear.";
  const FAILED = { text: null, answered: true, failed: true };
  const serverGap = (symptomType: string) => cached({ type: 'gap_shortening', priorityClass: 'insight', symptomType, recentGapsHours: [40, 20, 9] });
  const at = (id: string) => screen.queryAllByTestId(id).map((n) => textOf(n as unknown as Drawn).trim());
  const open = async () => {
    const view = render(<WarningStrip petId={PET} />);
    await settle();
    return view;
  };
  beforeEach(() => { jest.spyOn(console, 'warn').mockImplementation(() => {}); });

  // Every way Home's rule can go, with Home and Record drawn over the same reads.
  it.each<[string, () => void, typeof mockGap, boolean]>([
    ['nothing else to say', () => signal([]), FAILED, true],
    ['a Signal never read', offline, FAILED, true],
    ['a warning about vomiting that is not about its gaps', () => signal([cached(chronic)]), FAILED, true],
    ['the server’s gap warning, about another sign', () => signal([serverGap('diarrhea')]), FAILED, true],
    ['the server’s vomiting-gap warning in hand', () => signal([serverGap('vomit')]), FAILED, false],
    ['the phone’s own warning in hand from an earlier read', () => signal([]), { text: 'Gaps.', answered: true, failed: true }, false],
    ['the check answered: no warning', () => signal([]), { text: null, answered: true, failed: false }, false],
    ['the check still out', () => signal([]), { text: null, answered: false, failed: false }, false],
  ])('%s: Record says it exactly when Home does', async (_name, given, gap, says) => {
    given();
    mockGap = gap;
    const home = render(<SignalZone />);
    await settle();
    expect(home.queryAllByText(NYXS)).toHaveLength(says ? 1 : 0);
    home.unmount();
    await open();
    expect(at('record-gap-unread')).toEqual(says ? [NYXS] : []);
  });

  it('when both are due, both are said, under every warning and in Home’s order', async () => {
    mockGap = FAILED;
    signal([cached(chronic, 0), null]);
    await open();
    expect(at('record-gap-unread')).toEqual([NYXS]);
    expect(at('record-signal-unread')).toEqual([SIGNALS]);
    const drawn = JSON.stringify(screen.toJSON());
    const [warning, gap, whole] = ['"record-warning"', 'record-gap-unread', 'record-signal-unread'].map((id) => drawn.lastIndexOf(id));
    expect(warning).toBeGreaterThan(0);
    expect(gap).toBeGreaterThan(warning);
    expect(whole).toBeGreaterThan(gap);
  });

  it('it is text, not a door, and wraps at any size', async () => {
    mockGap = FAILED;
    signal([]);
    await open();
    expect(screen.getByText(NYXS).props.numberOfLines).toBeUndefined();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
});

// Both tabs stay mounted, each with its own copy of the hook, and only the open one reads.
describe('two screens, one answer', () => {
  const HOME = 'signal-row';
  const RECORD = 'record-warning';
  const label = (view: ReturnType<typeof render>, id: string) => (view.queryAllByTestId(id)[0]?.props.accessibilityLabel as string | undefined)?.replace(/^Warning\. /, '') ?? null;

  /** Opens one screen alone: only its focus effects run. */
  async function mount(node: React.ReactElement) {
    const before = new Set(mockOpened);
    const view = render(node);
    await settle();
    const mine = [...mockOpened].filter((f) => !before.has(f));
    return { view, reopen: () => act(async () => { mine.forEach((f) => f()); for (let i = 0; i < 25; i++) await Promise.resolve(); }) };
  }
  const record = () => (
    <>
      <WarningStrip petId={PET} />
      <BesideWarning petId={PET}><ThemedText testID="summary">the summary</ThemedText></BesideWarning>
    </>
  );

  it.each([['offline', offline], ['with the read still out', hangs]])('Record held an empty Signal, Home read a refusal, Record is opened %s', async (_name, then) => {
    signal([]);
    const rec = await mount(record());
    expect(label(rec.view, RECORD)).toBeNull();
    signal([cached({ ...eatingLess, allRefused: true })]);
    const home = await mount(<SignalZone />);
    then();
    await rec.reopen();
    expect(label(home.view, HOME)).toContain('Call your vet today');
    expect(label(rec.view, RECORD)).toBe(label(home.view, HOME));
  });

  it('Record opened for the first time offline says what Home read', async () => {
    signal([cached(redFlag)]);
    const home = await mount(<SignalZone />);
    offline();
    const rec = await mount(record());
    expect(label(rec.view, RECORD)).toBe(label(home.view, HOME));
    expect(label(rec.view, RECORD)).toBeTruthy();
  });

  it('a warning Home reads reaches a mounted Record at once', async () => {
    signal([]);
    const rec = await mount(record());
    signal([cached(redFlag)]);
    await mount(<SignalZone />);
    expect(label(rec.view, RECORD)).toBeTruthy();
  });

  it.each([['an empty Signal', { data: { findings: [], coverage: [], generated_at: '2026-12-01T00:00:00Z', expires_at: '2999-01-01T00:00:00Z' }, error: null }], ['no row', { data: null, error: null }]])('a slow read from before the warning, answering %s last, takes it from neither', async (_name, old) => {
    let answer: (v: { data: unknown; error: unknown }) => void = () => {};
    mockServer = () => new Promise((r) => (answer = r));
    const home = await mount(<SignalZone />);
    signal([cached({ ...eatingLess, allRefused: true })]);
    const rec = await mount(record());
    await home.reopen();
    await act(async () => answer(old));
    await settle();
    offline();
    await rec.reopen();
    await home.reopen();
    expect(label(rec.view, RECORD)).toContain('Call your vet today');
    expect(label(home.view, HOME)).toBe(label(rec.view, RECORD));
  });

  it('a stalled read that brings the NEWER row last is kept, though it was asked first', async () => {
    let answer: (v: { data: unknown; error: unknown }) => void = () => {};
    mockServer = () => new Promise((r) => (answer = r));
    const home = await mount(<SignalZone />);
    signal([], { generated_at: new Date(Date.now() - HOUR).toISOString() });
    const rec = await mount(record());
    expect(label(rec.view, RECORD)).toBeNull();
    await act(async () => answer({ data: { findings: [cached({ ...eatingLess, allRefused: true })], coverage: [], generated_at: new Date().toISOString(), expires_at: new Date(Date.now() + HOUR).toISOString() }, error: null }));
    await settle();
    expect(label(rec.view, RECORD)).toContain('Call your vet today');
    expect(label(home.view, HOME)).toBe(label(rec.view, RECORD));
    offline();
    await rec.reopen();
    await home.reopen();
    expect(label(rec.view, RECORD)).toContain('Call your vet today');
    expect(label(home.view, HOME)).toBe(label(rec.view, RECORD));
  });

  it('Record held a later stamped calm Signal, and the server ends up holding a warning: both say it (CUL-3465)', async () => {
    signal([], { generated_at: new Date().toISOString() });
    const rec = await mount(record());
    expect(label(rec.view, RECORD)).toBeNull();
    signal([cached({ ...eatingLess, allRefused: true })], { generated_at: new Date(Date.now() - HOUR).toISOString() });
    const home = await mount(<SignalZone />);
    expect(label(rec.view, RECORD)).toContain('Call your vet today');
    expect(label(home.view, HOME)).toBe(label(rec.view, RECORD));
  });

  it('Home’s own slow read, landing late, draws what superseded it', async () => {
    let answer: (v: { data: unknown; error: unknown }) => void = () => {};
    mockServer = () => new Promise((r) => (answer = r));
    const home = await mount(<SignalZone />);
    signal([cached({ ...eatingLess, allRefused: true })]);
    const rec = await mount(record());
    await act(async () => answer({ data: { findings: [], coverage: [], generated_at: '2026-12-01T00:00:00Z', expires_at: '2999-01-01T00:00:00Z' }, error: null }));
    await settle();
    expect(label(home.view, HOME)).toContain('Call your vet today');
    expect(label(home.view, HOME)).toBe(label(rec.view, RECORD));
  });

  it('a read between the server’s delete and its next row takes the warning from neither', async () => {
    signal([cached(redFlag)]);
    const home = await mount(<SignalZone />);
    const rec = await mount(record());
    noRow();
    await rec.reopen();
    await home.reopen();
    expect(label(rec.view, RECORD)).toBeTruthy();
    expect(label(home.view, HOME)).toBe(label(rec.view, RECORD));
  });

  it('and Home opened offline says what Record read', async () => {
    signal([]);
    const home = await mount(<SignalZone />);
    signal([cached(redFlag)]);
    const rec = await mount(record());
    offline();
    await home.reopen();
    expect(label(home.view, HOME)).toBe(label(rec.view, RECORD));
    expect(label(home.view, HOME)).toBeTruthy();
  });
});

describe('the door', () => {
  const press = async (finding: object) => {
    signal([cached(finding)]);
    render(<WarningStrip petId={PET} />);
    await settle();
    const tick = useHistoryScopeStore.getState().doorTick;
    fireEvent.press(screen.getByTestId('record-warning'));
    const s = useHistoryScopeStore.getState();
    expect(s.doorTick).toBe(tick + 1);
    return { filter: s.filter, day: s.landedDay, hint: screen.getByTestId('record-warning').props.accessibilityHint };
  };

  it('opens the entries behind the finding, fires no haptic, and is one 44pt button', async () => {
    expect(await press(chronic)).toEqual({ filter: { kind: 'type', type: 'vomit' }, day: null, hint: 'Opens the vomits' });
    const strip = screen.getByTestId('record-warning');
    expect(strip.props.accessibilityRole).toBe('button');
    expect(StyleSheet.flatten(strip.props.style).minHeight).toBeGreaterThanOrEqual(theme.hitTarget);
    expect(mockHaptic).not.toHaveBeenCalled();
  });
  it('a refusal opens the meals', async () => {
    expect(await press(eatingLess)).toEqual({ filter: { kind: 'type', type: 'meal' }, day: null, hint: 'Opens the meals' });
  });
  it('meals refused and then vomiting opens everything: it is about both', async () => {
    expect(await press({ ...eatingLess, trigger: 'refused_then_vomited', refusedThenVomited: { episodeCount: 2, dayCount: 2, firstIso: PHOTO_DAY, firstLocalDay: '2026-09-22', windowMinutes: 30 } })).toEqual({ filter: { kind: 'all' }, day: null, hint: 'Opens the entries' });
  });
  it('of several, each opens its own', async () => {
    mockGap = { text: 'Gaps.', answered: true, failed: false };
    signal([cached(redFlag, 0), cached(eatingLess, 1), cached(weightLoss, 2)]);
    render(<WarningStrip petId={PET} />);
    await settle();
    const opened = screen.getAllByTestId('record-warning').map((row) => {
      fireEvent.press(row);
      const { filter, landedDay } = useHistoryScopeStore.getState();
      return filter.kind === 'type' ? filter.type : landedDay;
    });
    expect(opened).toEqual(['2026-09-22', 'meal', 'weight_check', 'vomit']);
  });
  it('a photo opens the day of its entry', async () => {
    expect(await press(redFlag)).toEqual({ filter: { kind: 'all' }, day: '2026-09-22', hint: 'Opens that day' });
  });
});

describe('at the largest text (CUL-3328)', () => {
  beforeEach(() => { mockScale = 3.571; });
  afterEach(() => { mockScale = 1; });
  const box = () => screen.getByTestId('record-warning-box');
  const layOut = (view: number, content: number) => {
    fireEvent(box(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: view } } });
    fireEvent(box(), 'contentSizeChange', 320, content);
  };
  const scroll = (y: number) => fireEvent.scroll(box(), { nativeEvent: { contentOffset: { x: 0, y } } });
  const more = () => screen.queryByTestId('record-warning-more', { includeHiddenElements: true }) !== null;
  /** What the box itself was sent to. */
  const moves = () => {
    const instance = screen.UNSAFE_getByProps({ testID: 'record-warning-box', persistentScrollbar: true }).instance as { scrollTo: () => void } | null;
    return jest.spyOn(instance ?? (ScrollView.prototype as unknown as { scrollTo: () => void }), 'scrollTo').mockImplementation(() => undefined);
  };

  it('a long warning keeps to half the page, and says there is more until its end is reached', async () => {
    signal([cached(chronic)]);
    render(<PinnedWarning petId={PET} />);
    await settle();
    layOut(400, 700);
    expect(more()).toBe(true);
    scroll(150);
    expect(more()).toBe(true);
    scroll(300);
    expect(more()).toBe(false);
    layOut(400, 380);
    scroll(0);
    expect(more()).toBe(false);
  });

  it('another warning, and another pet\'s, is read from its first word', async () => {
    signal([cached(chronic)]);
    const view = render(<PinnedWarning petId={PET} />);
    await settle();
    const to = moves();
    layOut(400, 700);
    scroll(300);
    signal([cached(worsening)]);
    await reopen();
    expect(screen.getByTestId('record-warning').props.accessibilityLabel).toMatch(/cough/i);
    expect(to).toHaveBeenCalledWith({ y: 0, animated: false });
    to.mockClear();
    const MOCHI: Pet = { ...NYX, id: 'pet-2', name: 'Mochi' };
    usePetStore.setState({ pets: [NYX, MOCHI], activePet: MOCHI });
    view.rerender(<PinnedWarning petId="pet-2" />);
    await reopen();
    expect(screen.getByTestId('record-warning')).toBeTruthy();
    expect(to).toHaveBeenCalledWith({ y: 0, animated: false });
  });

  it('at ordinary text several can be taller than half a short phone, and the box says there is more', async () => {
    mockScale = 1;
    signal([cached(redFlag, 0), cached(eatingLess, 1), cached(weightLoss, 2)]);
    render(<PinnedWarning petId={PET} />);
    await settle();
    layOut(230, 310);
    expect(more()).toBe(true);
    scroll(80);
    expect(more()).toBe(false);
  });

  it('a second warning that arrives while the first is being read is not left below an end already seen', async () => {
    signal([cached(chronic)]);
    render(<PinnedWarning petId={PET} />);
    await settle();
    layOut(400, 400);
    expect(more()).toBe(false);
    signal([cached(chronic, 0), cached(weightLoss, 1)]);
    await reopen();
    expect(screen.getAllByTestId('record-warning')).toHaveLength(2);
    layOut(400, 800);
    expect(more()).toBe(true);
  });
});
