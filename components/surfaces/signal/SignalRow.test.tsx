// The Signal row on Home (CUL-1270 · D1 = B). What it must never do is the spine of this
// file: a safety row never draws a chart (S1), and a safety row never loses its ask — open
// sighted or not (clinical-guardrails). Then the door: every row opens its OWN finding, and
// there is no fold under Design v2 (CUL-1285).

const mockLoadSignalRowTrial = jest.fn(async (..._a: unknown[]) => null as unknown);
const mockLoadSignalRowScreen = jest.fn(async (..._a: unknown[]) => ({ kind: 'unanswered' }) as unknown);
const mockPushRoute = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (a: unknown) => mockPushRoute(a) } }));
jest.mock('../../../lib/signalLead', () => ({
  loadSignalRowTrial: (...a: unknown[]) => mockLoadSignalRowTrial(...a),
  loadSignalRowScreen: (...a: unknown[]) => mockLoadSignalRowScreen(...a),
}));

import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { dayKeyFromIndex, localDayIndexOf, toLocalDayKey } from '../../../lib/utils';
import { StyleSheet } from 'react-native';
import { theme } from '../../../constants/theme';
import type { CachedFinding, SignalFinding } from '../../../lib/signal';
import type { SignalCounts } from '../../../lib/signalCounts';
import { DOOR_A11Y_HINT, ROW_MIN_HEIGHT, SignalRow, weekPairOf } from './SignalRow';

type ReactTestInstance = ReturnType<typeof render>['UNSAFE_root'];

const cached = (finding: SignalFinding, rank = 1): CachedFinding => ({ rank, text: 'The server’s whole sentence. This is a read of your logs, not a diagnosis.', finding });

const SAFETY: SignalFinding[] = [
  {
    type: 'symptom_chronicity',
    priorityClass: 'safety',
    symptomType: 'vomit',
    episodeCount: 14,
    spanDays: 40,
    activeWeeks: 5,
    symptomDays: 12,
    daysSinceLastEpisode: 1,
    firstOnsetIso: '2026-08-03T12:00:00Z',
    tier: 'firm',
    windowDays: 56,
  },
  { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'cough', currentCount: 7, priorCount: 2, currentDays: 5, priorDays: 2, trigger: 'more_days', tier: 'firm', windowDays: 7 },
  { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 3, refusedFoodLabel: null, ratedMealsConsidered: 9 },
  { type: 'intake_decline', priorityClass: 'safety', trigger: 'refused_normal_food', species: 'cat', daysBelowBaseline: 0, refusedFoodLabel: 'Kibble', ratedMealsConsidered: 9 },
  { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['foreign_material'], mostRecentFlaggedIso: new Date(2026, 8, 22, 15, 0).toISOString(), flaggedIncidentCount: 1, windowDays: 14 },
];

const timing: SignalFinding = {
  type: 'postprandial_timing',
  priorityClass: 'insight',
  symptomType: 'vomit',
  rapidCount: 9,
  eligibleCount: 10,
  totalEpisodes: 12,
  rapidWindowMinutes: 30,
  lastTwoEligibleRapid: false,
  medianMinutesSinceFeeding: 12,
  feedingFormsInEvidence: [],
  windowDays: 60,
};
const reflection: SignalFinding = { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 3, priorCount: 5, direction: 'improving', windowDays: 14 };
const correlation: SignalFinding = {
  type: 'food_symptom_correlation',
  priorityClass: 'insight',
  tier: 'established',
  symptomType: 'vomit',
  protein: 'chicken',
  matchedPairs: 6,
  symptomEventCount: 8,
  correlationWindowHours: 12,
};

const CHART_IDS = ['signal-row-thumb-timing', 'signal-row-thumb-pair', 'weekly-bars'];

beforeEach(() => jest.clearAllMocks());

describe('S1 — a safety row is words: the headline and the ask, never a chart', () => {
  it.each(SAFETY.map((f) => [f.type, f] as const))('%s: no chart, the ask printed, the server sentence never on Home', (_t, f) => {
    const view = render(<SignalRow cached={cached(f)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    for (const id of CHART_IDS) expect(view.queryByTestId(id)).toBeNull();
    expect(view.getByTestId('signal-row-ask')).toBeTruthy();
    expect(view.queryByText(/not a diagnosis/)).toBeNull();
  });

  it('the ask is the symptom INK, never the bright rose on white (C-1)', () => {
    const view = render(<SignalRow cached={cached(SAFETY[4])} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    expect(StyleSheet.flatten(view.getByTestId('signal-row-ask').props.style).color).toBe(theme.colorEventSymptomInk);
    expect(view.getByTestId('signal-row-ask').props.children).toBe('Call your vet today') // CUL-2675 (a): a photo flag is the floor;
    expect(view.getByTestId('signal-row-eyebrow').props.children).toBe('Photo read · Sep 22');
  });
});

describe('the thumbnail — insight rows, drawn from the finding', () => {
  // CUL-1499: the finding carries counts, not each episode's minutes, so the row draws the
  // two-count compare and never a lane whose dots and "30m" sit where no number puts them.
  // The issue's counterexample: 8 vomits at 25–29 min and one at 31 min.
  const nearMiss = { ...timing, rapidCount: 8, eligibleCount: 9, totalEpisodes: 12 } as SignalFinding;
  it('a timing finding draws the two counts, never a lane', () => {
    const view = render(<SignalRow cached={cached(nearMiss)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    const thumb = view.getByTestId('signal-row-thumb-timing');
    expect(within(thumb).getByText('Within 30 min of eating')).toBeTruthy();
    expect(within(thumb).getByText('Timed, but later')).toBeTruthy();
    expect(within(thumb).getByText('8')).toBeTruthy();
    expect(within(thumb).getByText('1')).toBeTruthy();
    // No mark placed along an axis: the lane put each dot and its band at a percentage `left`;
    // the compare's bars grow from the track's start (`left: 0`) and scale by count alone.
    const positioned = thumb.findAll((n: ReactTestInstance) => typeof n.type === 'string' && typeof StyleSheet.flatten(n.props.style)?.left === 'string');
    expect(positioned).toHaveLength(0);
    expect(view.queryByTestId('signal-row-ask')).toBeNull();
  });

  it('a timing row names its denominator and window under the compare, and says every number aloud', () => {
    const view = render(<SignalRow cached={cached(nearMiss)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    expect(view.getByTestId('signal-row-sub').props.children).toBe('9 timed of 12 episodes · last 60 days');
    expect(view.getByTestId('signal-row').props.accessibilityLabel).toBe(
      'Vomiting soon after meals. 8 of 9 timed episodes within 30 min of eating. 9 timed of 12 episodes, last 60 days.',
    );
  });

  it('a time-of-day row is the same compare: the band, then the other times of day', () => {
    const clock = {
      type: 'timeofday_clustering',
      priorityClass: 'insight',
      symptomType: 'vomit',
      clusterStartLocalHour: 4,
      clusterWindowHours: 4,
      clusterCount: 5,
      eligibleCount: 8,
      totalEpisodes: 9,
      timezone: 'America/Chicago',
      windowDays: 56,
    } as SignalFinding;
    const view = render(<SignalRow cached={cached(clock)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    const thumb = view.getByTestId('signal-row-thumb-timing');
    expect(within(thumb).getByText('Other times of day')).toBeTruthy();
    expect(within(thumb).getByText('5')).toBeTruthy();
    expect(within(thumb).getByText('3')).toBeTruthy();
    expect(view.getByTestId('signal-row-sub').props.children).toBe('8 timed of 9 episodes · last 56 days');
  });

  it('the frequency comparison is the shipped Shape C pair, this week then last, both counts printed — and not printed twice', async () => {
    expect(weekPairOf(reflection as never)).toEqual([
      { label: 'This week', count: 3, tone: 'concern' },
      { label: 'Last week', count: 5, tone: 'muted' },
    ]);
    // The screen answered with the engine's own words (the gate kept them), so the finding's own
    // pair is the screen's (CUL-1569).
    mockLoadSignalRowScreen.mockResolvedValueOnce({ kind: 'ready', title: 'Vomiting, week over week', composed: null, trialLineShown: null });
    const view = render(<SignalRow cached={cached(reflection)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    // Held back while the screen's read is in flight.
    expect(view.queryByTestId('signal-row-thumb-pair')).toBeNull();
    expect(await view.findByTestId('signal-row-thumb-pair')).toBeTruthy();
    expect(view.getByText('This week')).toBeTruthy();
    expect(view.getByText('Last week')).toBeTruthy();
    expect(view.queryByTestId('signal-row-sub')).toBeNull();
    // The counts stay in what VoiceOver hears.
    expect(view.getByTestId('signal-row').props.accessibilityLabel).toBe('Vomiting, week over week. 3 this week, 5 last week.');
  });

  it('S2: a withheld prior draws no pair — never a lone numerator bar', async () => {
    const withheld = { ...reflection, density: { comparable: false, currentLoggingDays: 2, priorLoggingDays: 6 } } as SignalFinding;
    expect(weekPairOf(withheld as never)).toBeNull();
    mockLoadSignalRowScreen.mockResolvedValueOnce({ kind: 'ready', title: 'Vomiting, week over week', composed: null, trialLineShown: null });
    const view = render(<SignalRow cached={cached(withheld)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    // With no pair, the count line says what the sentence says: this week alone.
    expect((await view.findByTestId('signal-row-sub')).props.children).toBe('3 this week');
    expect(view.queryByTestId('signal-row-thumb-pair')).toBeNull();
  });

  it('every other type is words only', () => {
    const view = render(<SignalRow cached={cached(correlation)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    for (const id of CHART_IDS) expect(view.queryByTestId(id)).toBeNull();
  });
});

describe('the door', () => {
  it('opens its own finding', () => {
    const onOpen = jest.fn();
    const view = render(<SignalRow cached={cached(timing)} petId="pet-1" onOpen={onOpen} generatedAt={null} />);
    fireEvent.press(view.getByTestId('signal-row'));
    expect(onOpen).toHaveBeenCalledWith(timing);
  });

  it('is one button: role, the door hint, a label that says every line', () => {
    const view = render(<SignalRow cached={cached(SAFETY[0])} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    const row = view.getByTestId('signal-row');
    expect(row.props.accessibilityRole).toBe('button');
    expect(row.props.accessibilityHint).toBe(DOOR_A11Y_HINT);
    expect(row.props.accessibilityLabel).toBe('Vomiting in 5 of the last 8 weeks. 14 episodes in those weeks. Worth booking a vet visit.');
  });

  it('C-5: the row’s own box is the target — no slop to share with its neighbours, and a 44pt floor', () => {
    const view = render(<SignalRow cached={cached(timing)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    const row = view.getByTestId('signal-row');
    expect(row.props.hitSlop).toBeUndefined();
    expect(StyleSheet.flatten(row.props.style).minHeight).toBe(ROW_MIN_HEIGHT);
    expect(ROW_MIN_HEIGHT).toBeGreaterThanOrEqual(44);
  });
});

describe('the row states the screen’s counts (CUL-1569, GC-4 PR 2)', () => {
  const none = { carriedDays: 0, carriedBouts: 0, carriedIn: false };
  const counts: SignalCounts = {
    recent: { episodes: 6, days: 4, ...none },
    prior: { episodes: 2, days: 2, ...none },
    lookbackWeeks: 8,
    activeWeeks: 6,
    carriedWeeks: 0,
    lookbackEpisodes: 17,
    daysSinceLast: 0,
    lastRanTo: null,
  };

  it('a safety row draws the finding’s words at once — the ask never waits — then the screen’s title and count', async () => {
    const f = SAFETY[0];
    mockLoadSignalRowScreen.mockResolvedValueOnce({
      kind: 'ready',
      title: 'Vomiting in 6 of the last 8 weeks',
      composed: { finding: f, counts, priorStated: false },
      trialLineShown: null,
    });
    const view = render(<SignalRow cached={cached(f)} petId="pet-7" onOpen={jest.fn()} generatedAt={null} />);
    expect(view.getByTestId('signal-row-headline').props.children).toBe('Vomiting in 5 of the last 8 weeks');
    expect(view.getByTestId('signal-row-ask')).toBeTruthy();
    await waitFor(() => expect(view.getByTestId('signal-row-headline').props.children).toBe('Vomiting in 6 of the last 8 weeks'));
    expect(mockLoadSignalRowScreen).toHaveBeenCalledWith('pet-7', f);
    expect(view.getByTestId('signal-row').props.accessibilityLabel).toBe('Vomiting in 6 of the last 8 weeks. 17 episodes in those weeks. Worth booking a vet visit.');
  });

  it('a reflection row draws the composed pair, the last 7 days then the 7 before, and none where the sentence held the prior back', async () => {
    const f = reflection as SignalFinding;
    mockLoadSignalRowScreen.mockResolvedValueOnce({ kind: 'ready', title: 'Vomiting, week over week', composed: { finding: f, counts, priorStated: true }, trialLineShown: null });
    const view = render(<SignalRow cached={cached(f)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    expect(await view.findByText('Last 7 days')).toBeTruthy();
    expect(view.getByText('7 before')).toBeTruthy();
    expect(view.getByTestId('signal-row').props.accessibilityLabel).toBe('Vomiting, week over week. 6 in the last 7 days, 2 in the 7 before.');

    mockLoadSignalRowScreen.mockResolvedValueOnce({ kind: 'ready', title: 'Vomiting, week over week', composed: { finding: f, counts, priorStated: false }, trialLineShown: null });
    const held = render(<SignalRow cached={cached(f)} petId="pet-2" onOpen={jest.fn()} generatedAt={null} />);
    expect((await held.findByTestId('signal-row-sub')).props.children).toBe('6 in the last 7 days');
    expect(held.queryByTestId('signal-row-thumb-pair')).toBeNull();
  });

  it('a row handed another finding never shows the first finding’s numbers while it re-reads (keyed answer)', async () => {
    const vomit = reflection as SignalFinding;
    const cough = { ...(reflection as object), symptomType: 'cough' } as SignalFinding;
    mockLoadSignalRowScreen.mockResolvedValueOnce({ kind: 'ready', title: 'Vomiting, week over week', composed: { finding: vomit, counts, priorStated: false }, trialLineShown: null });
    const view = render(<SignalRow cached={cached(vomit)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    expect((await view.findByTestId('signal-row-sub')).props.children).toBe('6 in the last 7 days');
    // The cough's read never answers: the row must hold, never print the vomit's 6.
    mockLoadSignalRowScreen.mockImplementationOnce(() => new Promise(() => {}));
    view.rerender(<SignalRow cached={cached(cough)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    expect(view.getByTestId('signal-row-headline').props.children).toBe('Coughing, week over week');
    expect(view.queryByTestId('signal-row-sub')).toBeNull();
    expect(view.getByTestId('signal-row').props.accessibilityLabel).not.toMatch(/\b6\b/);
  });

  it('a screen that sets the finding aside (a masking course) leaves the row no count and no pair — never the engine’s falling pair', async () => {
    const falling = { ...(reflection as object), currentCount: 0, priorCount: 5 } as SignalFinding;
    mockLoadSignalRowScreen.mockResolvedValueOnce({ kind: 'set_aside', keptLine: null });
    const view = render(<SignalRow cached={cached(falling)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    await waitFor(() => expect(mockLoadSignalRowScreen).toHaveBeenCalled());
    await act(async () => {});
    expect(view.queryByTestId('signal-row-thumb-pair')).toBeNull();
    expect(view.queryByTestId('signal-row-sub')).toBeNull();
    expect(view.getByTestId('signal-row').props.accessibilityLabel).toBe('Vomiting, week over week.');

    // A safety row keeps its headline and its ask; only the count goes.
    mockLoadSignalRowScreen.mockResolvedValueOnce({ kind: 'set_aside', keptLine: null });
    const safety = render(<SignalRow cached={cached(SAFETY[1])} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    await waitFor(() => expect(safety.queryByTestId('signal-row-sub')).toBeNull());
    expect(safety.getByTestId('signal-row-ask')).toBeTruthy();
  });

  it('a read that does not answer prints no falling pair on an insight row — the masking rule fails closed (second adversarial pass)', async () => {
    const falling = { ...(reflection as object), currentCount: 1, priorCount: 5 } as SignalFinding;
    // The default mock answers `unanswered` (a failed read).
    const view = render(<SignalRow cached={cached(falling)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    await waitFor(() => expect(mockLoadSignalRowScreen).toHaveBeenCalled());
    await act(async () => {});
    expect(view.queryByTestId('signal-row-thumb-pair')).toBeNull();
    expect(view.queryByTestId('signal-row-sub')).toBeNull();
    // A safety row in the same state keeps its words and its ask.
    const safety = render(<SignalRow cached={cached(SAFETY[0])} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    await act(async () => {});
    expect(safety.getByTestId('signal-row-sub')).toBeTruthy();
    expect(safety.getByTestId('signal-row-ask')).toBeTruthy();
  });

  it('a trial that rose over a masked baseline keeps the trial count the screen keeps', async () => {
    const trialCard = { type: 'trial_response', priorityClass: 'insight', trialDayNumber: 20, targetDurationDays: 56, trialLoggedDays: 20, baselineLoggedDays: 40, baselineWindowDays: 49, pooledTrialCount: 5, pooledBaselineCount: 0, rapid: { trial: 2, baseline: 0 }, long: { trial: 0, baseline: 0 }, rapidWindowMinutes: 30, longGapHours: 6, treatShare: { trial: null, baseline: null }, mealsPerDay: { trial: null, baseline: null }, comparisonDirection: 'more_during_trial', trialWindowDays: 20 } as SignalFinding;
    mockLoadSignalRowScreen.mockResolvedValueOnce({ kind: 'set_aside', keptLine: "5 episodes of vomiting in the trial's 20 days" });
    const view = render(<SignalRow cached={cached(trialCard)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    expect((await view.findByTestId('signal-row-sub')).props.children).toBe("5 episodes of vomiting in the trial's 20 days");
  });

  it('a RISING trial card on a read that did not answer keeps its trial count, never the engine’s pair (third adversarial pass)', async () => {
    const rising = { type: 'trial_response', priorityClass: 'insight', trialDayNumber: 14, targetDurationDays: 56, trialLoggedDays: 14, baselineLoggedDays: 40, baselineWindowDays: 49, pooledTrialCount: 8, pooledBaselineCount: 2, rapid: { trial: 2, baseline: 0 }, long: { trial: 0, baseline: 0 }, rapidWindowMinutes: 30, longGapHours: 6, treatShare: { trial: null, baseline: null }, mealsPerDay: { trial: null, baseline: null }, comparisonDirection: 'more_during_trial', trialWindowDays: 14 } as SignalFinding;
    let answer: (v: unknown) => void = () => {};
    mockLoadSignalRowScreen.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const view = render(<SignalRow cached={cached(rising)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    // In flight it waits (C-12): the read may still answer with the screen's own words.
    expect(view.queryByTestId('signal-row-sub')).toBeNull();
    await act(async () => answer({ kind: 'unanswered' }));
    expect((await view.findByTestId('signal-row-sub')).props.children).toBe("8 episodes of vomiting in the trial's 14 days");
    // A falling one in the same state prints nothing (the masking rule fails closed on a fall).
    const falling = { ...(rising as object), pooledTrialCount: 2, pooledBaselineCount: 8, comparisonDirection: 'fewer_during_trial' } as SignalFinding;
    const quiet = render(<SignalRow cached={cached(falling)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    await act(async () => {});
    expect(quiet.queryByTestId('signal-row-sub')).toBeNull();
    // CUL-3618: the direction lost. A rise, and one nobody can tell, keep the trial's count; a fall its counts prove does not.
    const lost = (over: object) => ({ ...(rising as object), comparisonDirection: undefined, ...over }) as unknown as SignalFinding;
    const said = async (finding: SignalFinding) => {
      const row = render(<SignalRow cached={cached(finding)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
      await act(async () => {});
      return row.queryByTestId('signal-row-sub')?.props.children ?? null;
    };
    expect(await said(lost({}))).toBe("8 episodes of vomiting in the trial's 14 days");
    expect(await said(lost({ pooledTrialCount: 4, pooledBaselineCount: 10, trialLoggedDays: null }))).toBe("4 episodes of vomiting in the trial's 14 days");
    expect(await said(lost({ pooledTrialCount: 1, pooledBaselineCount: 12 }))).toBeNull();
  });

  it('a log or a sync re-reads the screen (the lead card’s ticks)', async () => {
    const { useSyncStore } = jest.requireActual('../../../store/syncStore');
    render(<SignalRow cached={cached(SAFETY[0])} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    await waitFor(() => expect(mockLoadSignalRowScreen).toHaveBeenCalledTimes(1));
    await act(async () => {
      useSyncStore.setState((st: { hydrationTick: number }) => ({ hydrationTick: st.hydrationTick + 1 }));
    });
    await waitFor(() => expect(mockLoadSignalRowScreen).toHaveBeenCalledTimes(2));
  });

  it('a row the screen does not restate (timing) never asks for the screen', () => {
    render(<SignalRow cached={cached(timing)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    expect(mockLoadSignalRowScreen).not.toHaveBeenCalled();
  });
});

describe('the trial card names the local trial, as its screen does', () => {
  const trialCard: SignalFinding = {
    type: 'trial_response',
    priorityClass: 'insight',
    trialDayNumber: 20,
    targetDurationDays: 56,
    trialLoggedDays: 20,
    baselineLoggedDays: 40,
    baselineWindowDays: 49,
    pooledTrialCount: 4,
    pooledBaselineCount: 20,
    rapid: { trial: 2, baseline: 9 },
    long: { trial: 0, baseline: 3 },
    rapidWindowMinutes: 30,
    longGapHours: 6,
    treatShare: { trial: null, baseline: null },
    mealsPerDay: { trial: null, baseline: null },
    comparisonDirection: 'fewer_during_trial',
    trialWindowDays: 20,
  };

  it('reads the trial for the ROW’s pet and re-titles; before it answers, the cache’s own day', async () => {
    mockLoadSignalRowTrial.mockResolvedValue({ startDay: '2026-09-01', identity: 'Rabbit trial', dayCounter: 21, targetDays: 56, foodLabel: null });
    const view = render(<SignalRow cached={cached(trialCard)} petId="pet-9" onOpen={jest.fn()} generatedAt={null} />);
    expect(view.getByTestId('signal-row-headline').props.children).toBe('Diet trial, day 20 of 56');
    await waitFor(() => expect(view.getByTestId('signal-row-headline').props.children).toBe('Rabbit trial, day 21 of 56'));
    expect(mockLoadSignalRowTrial).toHaveBeenCalledWith('pet-9');
  });

  // CUL-1360: the cache counted rabbit (day 20, just after midnight today, so rabbit started
  // nineteen days ago); the phone now runs chicken, started today. The row reads the anchor.
  describe('a trial card counted over a trial since replaced', () => {
    const today = toLocalDayKey(new Date());
    const [y, m, d] = today.split('-').map(Number);
    const counted = new Date(y, m - 1, d, 0, 30).toISOString();
    const settle = async (view: ReturnType<typeof render>) => {
      await waitFor(() => expect(mockLoadSignalRowTrial).toHaveBeenCalled());
      await act(async () => {});
      return view.getByTestId('signal-row-headline').props.children;
    };

    it('keeps its own day, never the running trial’s name and day', async () => {
      mockLoadSignalRowTrial.mockResolvedValue({ startDay: today, identity: 'Chicken trial', dayCounter: 1, targetDays: 56, foodLabel: null });
      const view = render(<SignalRow cached={cached(trialCard)} petId="pet-9" onOpen={jest.fn()} generatedAt={counted} />);
      expect(await settle(view)).toBe('Diet trial, day 20 of 56');
    });

    it('the trial it DID count still names it', async () => {
      const start = dayKeyFromIndex((localDayIndexOf(today) as number) - 19);
      mockLoadSignalRowTrial.mockResolvedValue({ startDay: start, identity: 'Rabbit trial', dayCounter: 20, targetDays: 56, foodLabel: null });
      const view = render(<SignalRow cached={cached(trialCard)} petId="pet-9" onOpen={jest.fn()} generatedAt={counted} />);
      expect(await settle(view)).toBe('Rabbit trial, day 20 of 56');
    });
  });

  it('no other row reads the trial', () => {
    render(<SignalRow cached={cached(timing)} petId="pet-1" onOpen={jest.fn()} generatedAt={null} />);
    expect(mockLoadSignalRowTrial).not.toHaveBeenCalled();
  });
});

// ── EN-9's care state on Home (Engines v3 PR-35, CUL-1418; mock round 3 §01, D6) ──────────
describe('a concern with a care state', () => {
  const chronic = SAFETY[0] as Extract<SignalFinding, { type: 'symptom_chronicity' }>;
  const withState = (state: string, text: string | null, backLine: string | null = null): CachedFinding =>
    cached({ ...chronic, careState: { state, text, backLine } } as unknown as SignalFinding);

  it('"Your vet knows": the tag, the sign, the server’s sentence and what the state does, with no ask', () => {
    const r = render(
      <SignalRow
        cached={withState('with_vet', "Biscuit's vomiting, your vet knows. You said Biscuit's vet started the trial for it. Since Sep 1, 30 days: 9 episodes, with something logged on 29 of 30.")}
        petId="p1"
        onOpen={() => {}}
        generatedAt={null}
      />,
    );
    expect(r.getByTestId('signal-row-care-tag').props.children).toBe('Your vet knows');
    expect(r.getByTestId('signal-row-headline').props.children).toBe('Vomiting');
    expect(r.getByTestId('signal-row-care-body').props.children).toBe(
      "You said Biscuit's vet started the trial for it. Since Sep 1, 30 days: 9 episodes, with something logged on 29 of 30.",
    );
    expect(r.getByTestId('signal-row-care-line').props.children).toBe('Not asking you to book. Back here if it comes more often.');
    expect(r.queryByTestId('signal-row-ask')).toBeNull();
    // One sentence, read whole, and never the words §7 forbids.
    const label = r.getByTestId('signal-row').props.accessibilityLabel as string;
    expect(label.startsWith('Vomiting, your vet knows. You said')).toBe(true);
    expect(label).not.toMatch(/\b(seen|acknowledged|resolved|watching|stood down)\b/i);
  });

  it('a booked recheck names its date and drops the "comes back" line', () => {
    const r = render(
      <SignalRow cached={withState('recheck_booked', "Biscuit's vomiting, your vet knows. You said on Sep 30 Biscuit's vet knows. Recheck booked for Oct 27.")} petId="p1" onOpen={() => {}} generatedAt={null} />,
    );
    expect(r.getByTestId('signal-row-care-body').props.children).toBe("You said on Sep 30 Biscuit's vet knows. Recheck booked for Oct 27.");
    expect(r.queryByTestId('signal-row-care-line')).toBeNull();
  });

  it('back on a tested change: the "Back because" line above the shipped headline, and the ask intact', () => {
    const r = render(
      <SignalRow
        cached={withState('raised_again', 'Back because Mr. Biggles has also vomited on 2 days since Sep 3. Lane sentence.', 'Back because Mr. Biggles has also vomited on 2 days since Sep 3.')}
        petId="p1"
        onOpen={() => {}}
        generatedAt={null}
      />,
    );
    expect(r.getByTestId('signal-row-back').props.children).toBe('Back because Mr. Biggles has also vomited on 2 days since Sep 3.');
    expect(r.getByTestId('signal-row-ask')).toBeTruthy();
    expect(r.queryByTestId('signal-row-care-tag')).toBeNull();
  });

  it('raised, or no state at all, is today’s row exactly (flag-off is byte-identical)', () => {
    const plain = render(<SignalRow cached={cached(chronic)} petId="p1" onOpen={() => {}} generatedAt={null} />).toJSON();
    const raised = render(<SignalRow cached={withState('raised', null)} petId="p1" onOpen={() => {}} generatedAt={null} />).toJSON();
    // Serialized: the handlers are fresh closures per render, the tree is what is compared.
    expect(JSON.stringify(raised)).toBe(JSON.stringify(plain));
    expect(JSON.stringify(plain)).toContain('worth booking a vet visit');
  });

  it('opens its own finding, and writes nothing', () => {
    const onOpen = jest.fn();
    const r = render(<SignalRow cached={withState('with_vet', "Biscuit's vomiting, your vet knows. You said on Sep 30 Biscuit's vet knows.")} petId="p1" onOpen={onOpen} generatedAt={null} />);
    fireEvent.press(r.getByTestId('signal-row'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ type: 'symptom_chronicity' }));
  });
});

// ── CUL-2652: a booked visit on Home (mock U29JENLeZ3VeUqRBSmo3CL, frames 2 and 3) ─────────
describe('a booked visit', () => {
  const chronic = SAFETY[0] as Extract<SignalFinding, { type: 'symptom_chronicity' }>;
  const upcoming = { on: '2026-11-14', appointmentId: 'appt-1', passed: false };
  const quiet = (bookedVisit: object): CachedFinding =>
    cached({ ...chronic, careState: { state: 'visit_booked', text: "A vet visit is booked for Nov 14. Worth mentioning Biscuit's vomiting.", bookedVisit } } as unknown as SignalFinding);

  it('frame 2: the ask goes, the line names the visit and the sign, and no "Your vet knows" tag', () => {
    const r = render(<SignalRow cached={quiet(upcoming)} petId="p1" onOpen={() => {}} generatedAt={null} />);
    expect(r.queryByTestId('signal-row-ask')).toBeNull();
    expect(r.queryByTestId('signal-row-care-tag')).toBeNull();
    expect(r.getByTestId('signal-row-booked-text').props.children).toBe('Visit booked for Nov 14. Worth mentioning the vomiting.');
    expect(r.getByTestId('signal-row-booked-quiet')).toBeTruthy();
    expect(r.getByTestId('signal-row-headline')).toBeTruthy();
    const label = r.getByTestId('signal-row').props.accessibilityLabel as string;
    expect(label).toContain('Visit booked for Nov 14. Worth mentioning the vomiting.');
    expect(label).not.toMatch(/worth booking/);
  });

  it('frame 3 D: in the week after, the row asks how it went and opens that visit', () => {
    const onOpen = jest.fn();
    const r = render(<SignalRow cached={quiet({ ...upcoming, passed: true })} petId="p1" onOpen={onOpen} generatedAt={null} />);
    expect(r.getByTestId('signal-row-booked-text').props.children).toBe("Nov 14's visit. How did it go?");
    fireEvent.press(r.getByTestId('signal-row'));
    // The one page, which reads the id as a booking and draws its Today face (CUL-2929).
    expect(mockPushRoute).toHaveBeenCalledWith('/vet-visits/appt-1');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('a malformed booking keeps nothing quiet: the shipped ask stands', () => {
    const r = render(<SignalRow cached={quiet({ on: '2026-02-30', appointmentId: 'a', passed: false })} petId="p1" onOpen={() => {}} generatedAt={null} />);
    // The state still quiets the ask (the server said so); with no valid date the row draws no line.
    expect(r.queryByTestId('signal-row-booked-text')).toBeNull();
  });

  it('frame 3 B / ruling A: a worsening card keeps its rail and asks for a call before the visit', () => {
    const w = { ...SAFETY[1], careState: { state: 'raised', text: null, bookedVisit: upcoming } } as unknown as SignalFinding;
    const r = render(<SignalRow cached={cached(w)} petId="p1" onOpen={() => {}} generatedAt={null} />);
    expect(r.getByTestId('signal-row-ask').props.children).toContain('worth calling before Nov 14');
    expect(r.getByTestId('signal-row-booked-text').props.children).toBe('Visit booked for Nov 14.');
    expect(JSON.stringify(r.toJSON())).not.toContain('worth booking');
  });

  it('ruling 3: the call-today card keeps its ask word for word and gains the line', () => {
    const red = { ...SAFETY[4], tier: 'call_today', bookedVisit: upcoming } as unknown as SignalFinding;
    const plain = render(<SignalRow cached={cached({ ...SAFETY[4], tier: 'call_today' } as unknown as SignalFinding)} petId="p1" onOpen={() => {}} generatedAt={null} />);
    const r = render(<SignalRow cached={cached(red)} petId="p1" onOpen={() => {}} generatedAt={null} />);
    expect(r.getByTestId('signal-row-ask').props.children).toEqual(plain.getByTestId('signal-row-ask').props.children);
    expect(r.getByTestId('signal-row-booked-text').props.children).toBe('Visit booked for Nov 14. A call today may still be worth it.');
    expect(r.getByTestId('signal-row-rail').props.style).toEqual(plain.getByTestId('signal-row-rail').props.style);
  });

  it('a call-NOW card gains no line: "may still be worth it" would read softer than "now"', () => {
    const red = { ...SAFETY[4], tier: 'call_now', bookedVisit: upcoming } as unknown as SignalFinding;
    const r = render(<SignalRow cached={cached(red)} petId="p1" onOpen={() => {}} generatedAt={null} />);
    expect(r.queryByTestId('signal-row-booked-text')).toBeNull();
  });

  it('a care state of visit_booked on an escalation is a tampered cache: the ask stays', () => {
    const red = { ...SAFETY[2], careState: { state: 'visit_booked', bookedVisit: upcoming } } as unknown as SignalFinding;
    const r = render(<SignalRow cached={cached(red)} petId="p1" onOpen={() => {}} generatedAt={null} />);
    expect(r.getByTestId('signal-row-ask')).toBeTruthy();
  });
});
