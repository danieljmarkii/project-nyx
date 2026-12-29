// The warning on top (CUL-3333; docs/nyx-record-requirements.md §9 criteria 14 and 15).
//
// THE TEST THAT MATTERS draws Home's real Signal zone and the strip over ONE set of findings and
// compares what each says: Home and Record never disagree on the same fixture. The stored
// sentence is poisoned throughout, since a model may have phrased it and no model writes here.

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: (cb: () => void | (() => void)) => require('react').useEffect(cb, [cb]),
}));
const mockSupabaseFrom = jest.fn();
jest.mock('../../lib/supabase', () => ({
  supabase: { from: (...a: unknown[]) => mockSupabaseFrom(...a), functions: { invoke: jest.fn(async () => ({ data: null, error: new Error('offline') })) } },
}));
jest.mock('../../lib/db', () => ({ getDb: () => ({ getAllSync: () => [] }), countRecordGaps: async () => ({ unsent: 0, refused: 0 }) }));
jest.mock('../../lib/sync', () => ({ syncPendingEvents: jest.fn(async () => {}), syncPendingMeals: jest.fn(async () => {}) }));
jest.mock('../../lib/emergencyDoorRead', () => ({ loadEmergencyRead: () => new Promise<never>(() => {}) }));
jest.mock('../../hooks/useFloorOn', () => ({ useFloorOn: () => false }));
jest.mock('../../hooks/useGapWarning', () => ({ useGapWarning: () => ({ text: null, answered: true, failed: false, retry: () => {}, reading: false }) }));
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => true }));
const mockHaptic = jest.fn();
jest.mock('expo-haptics', () => new Proxy({}, { get: (_t, k) => (k === '__esModule' ? true : /Async$/.test(String(k)) ? mockHaptic : {}) }));

const mockScreen = jest.fn(async (..._a: unknown[]) => ({ kind: 'unanswered' }) as unknown);
jest.mock('../../lib/signalLead', () => ({
  loadSignalLead: () => new Promise<never>(() => {}),
  loadSignalRowTrial: async () => null,
  loadSignalRowScreen: (...a: unknown[]) => mockScreen(...a),
}));
const mockUseSignal = jest.fn();
jest.mock('../../hooks/useSignal', () => ({ ...jest.requireActual('../../hooks/useSignal'), useSignal: () => mockUseSignal() }));

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { theme } from '../../constants/theme';
import type { SignalState } from '../../hooks/useSignal';
import type { CachedFinding, SignalFinding } from '../../lib/signal';
import type { SignalCounts } from '../../lib/signalCounts';
import { useHistoryScopeStore } from '../../store/historyScopeStore';
import { usePetStore, type Pet } from '../../store/petStore';
import { useRecordWarningStore } from '../../store/recordWarningStore';
import { useSyncStore } from '../../store/syncStore';
import { SignalZone } from '../home/SignalZone';
import { ThemedText } from '../ui/ThemedText';
import { BesideWarning, WarningStrip } from './WarningStrip';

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
function signal(findings: CachedFinding[], over: Partial<SignalState> = {}): void {
  mockUseSignal.mockReturnValue({
    petId: PET, findings, coverage: [], signalText: POISON, petName: 'Nyx', isLoading: false, eventCount: 11, lastLoggedAt: null,
    lookSinceLastLogged: false, hasRecentActivity: true, hasSubstantialHistory: true, acknowledging: false, generatedAt: new Date().toISOString(), answered: true, ...over,
  });
}
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); });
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

  it('the ask is there before the screen answers', () => {
    mockScreen.mockImplementation(() => new Promise(() => {}));
    signal([cached(chronic)]);
    render(<WarningStrip petId={PET} />);
    expect(textOf(screen.getByTestId('record-warning-text') as unknown as Drawn)).toContain('Worth booking a vet visit.');
  });

  it('a new finding is never said with the last one’s count', async () => {
    mockScreen.mockImplementationOnce(async () => ({ kind: 'ready', title: 'Vomiting in 6 of the last 8 weeks', composed: null, trialLineShown: null }));
    signal([cached(chronic)]);
    const view = render(<WarningStrip petId={PET} />);
    await settle();
    expect(screen.getByTestId('record-warning').props.accessibilityLabel).toContain('6 of the last 8');
    mockScreen.mockImplementation(() => new Promise(() => {}));
    signal([cached(worsening)]);
    view.rerender(<WarningStrip petId={PET} />);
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

  it('of several, it is Home’s first row', async () => {
    signal([cached(worsening, 2), cached(chronic, 1), cached({ type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 1, priorCount: 5, direction: 'improving', windowDays: 14 }, 0), cached(redFlag, 0.5)]);
    const record = await said(<WarningStrip petId={PET} />, 'record-warning');
    const view = render(<SignalZone />);
    await settle();
    const rows = view.getAllByTestId('signal-row').map((r) => r.props.accessibilityLabel as string);
    expect(record).toBe(`Warning. ${rows.find((r) => r.startsWith('Photo'))}`);
  });

  it('a finding that is not a safety one is not a warning', () => {
    signal([cached({ type: 'stood_down', priorityClass: 'insight', symptomType: 'vomit', recencyDays: 14, tier: 'firm', lastEpisodeIso: PHOTO_DAY, stoodDownAt: new Date().toISOString(), formerRank: 0 })]);
    render(<WarningStrip petId={PET} />);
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
  const shows = () => ({ strip: screen.queryByTestId('record-warning') !== null, summary: screen.queryByText('the summary') !== null });

  it('a Signal that was read: the summary may show, with a warning or without', async () => {
    signal([cached(chronic)]);
    const view = render(page());
    await settle();
    expect(shows()).toEqual({ strip: true, summary: true });
    signal([]);
    view.rerender(page());
    expect(shows()).toEqual({ strip: false, summary: true });
  });

  it.each<[string, Partial<SignalState>]>([
    ['not answered yet', { answered: false, generatedAt: null }],
    ['answered, and no Signal was ever built', { answered: true, generatedAt: null }],
    ['answered for another pet', { petId: 'pet-2' }],
  ])('%s: neither shows', (_name, over) => {
    signal(over.petId ? [cached(chronic)] : [], over);
    render(page());
    expect(shows()).toEqual({ strip: false, summary: false });
  });

  // `weight_loss` until CUL-1414: Home has no words for it, so neither has the strip.
  const weight = { type: 'weight_loss', priorityClass: 'safety', tier: 'firm' };
  it('a warning this build cannot say keeps the summary away, alone or beside one it can', async () => {
    signal([cached(weight)]);
    const view = render(page());
    expect(shows()).toEqual({ strip: false, summary: false });
    signal([cached(weight, 0), cached(chronic, 1)]);
    view.rerender(page());
    await settle();
    expect(shows()).toEqual({ strip: true, summary: false });
  });

  it('the strip leaving takes the yes with it', () => {
    signal([]);
    const view = render(page());
    expect(shows().summary).toBe(true);
    view.rerender(<BesideWarning petId={PET}><ThemedText>the summary</ThemedText></BesideWarning>);
    expect(shows().summary).toBe(false);
  });

  it('with Home’s real hook and a server that cannot be reached, neither shows', async () => {
    mockUseSignal.mockImplementation(jest.requireActual<typeof import('../../hooks/useSignal')>('../../hooks/useSignal').useSignal);
    mockSupabaseFrom.mockImplementation(() => {
      throw new Error('offline');
    });
    render(page());
    await settle();
    expect(mockSupabaseFrom).toHaveBeenCalledWith('ai_signals');
    expect(shows()).toEqual({ strip: false, summary: false });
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
  it('a photo opens the day of its entry', async () => {
    expect(await press(redFlag)).toEqual({ filter: { kind: 'all' }, day: '2026-09-22', hint: 'Opens that day' });
  });
});
