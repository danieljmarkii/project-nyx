// Patterns reads its record ONCE per focus.
//
// `load` is a useCallback keyed on `trialNotEating`, and the focus effect is keyed on
// `load` — and expo-router's real `useFocusEffect` invokes a changed callback at once
// while the screen is focused (the note in `app/(tabs)/history.test.tsx`). The trial
// loader used to read on every open and every pet switch whatever the flags, and its
// answer flipped `trialNotEating` null → false a beat after the first load, re-running
// every local read for EVERY account. Its readers are Noticed's withheld predicate (live
// for a cat or a dog since CUL-876) and the month's trial mark (Design v2, GA by
// CUL-1071 — so the loader now reads on every open).
//
// So this suite runs the REAL `useDietTrial` — only its read, `loadDietTrialFacts`, is
// stubbed, and it answers a beat late as the real one does — under a focus mock that
// re-fires on the callback's identity, and counts loads by the one read every load makes.
// Its siblings mock `useDietTrial` to a constant and fire the focus effect once on mount,
// which is why neither could see a second load.

jest.mock('../../hooks/useAppConfig', () => ({ useAllowlistFlag: () => false }));
jest.mock('react-native-gifted-charts', () => ({ LineChart: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('../../lib/db', () => ({ getDb: () => ({}) }));
jest.mock('../../lib/monthReads', () => ({ readMonthFacts: jest.fn(), readDayRows: jest.fn() }));
jest.mock('../../lib/feedingArrangements', () => ({ getActiveArrangementsForPet: jest.fn() }));

// Noticed is GA (CUL-876), so it is live exactly when the active pet is a cat or a dog:
// the default pet below is a cat, `OTHER` is not.
// Design v2's month is drawn by its own suites; here it only reports the trial mark it
// was handed, which is the one thing it reads from the trial loader.
const mockTrialMarks: unknown[] = [];
jest.mock('../../components/surfaces/patterns/MonthInstrument', () => ({
  MonthInstrument: ({ trialMark }: { trialMark: unknown }) => {
    mockTrialMarks.push(trialMark);
    return null;
  },
}));
jest.mock('../../components/surfaces/patterns/WeightCard', () => ({ WeightCard: () => null }));

// The trial loader's READ. The hook around it is the real one.
const mockLoadTrialFacts = jest.fn();
jest.mock('../../lib/dietTrialFacts', () => ({
  ...jest.requireActual('../../lib/dietTrialFacts'),
  loadDietTrialFacts: (...a: unknown[]) => mockLoadTrialFacts(...a),
}));

jest.mock('../../lib/looks', () => ({
  loadLookDays: jest.fn(async () => []),
  loadVomitLocalDays: jest.fn(async () => []),
}));
const mockLoadWithheldFacts = jest.fn();
jest.mock('../../lib/lookWithheld', () => ({
  ...jest.requireActual('../../lib/lookWithheld'),
  loadLookWithheldFacts: (...a: unknown[]) => mockLoadWithheldFacts(...a),
}));
jest.mock('../../lib/patternsTiming', () => ({
  ...jest.requireActual('../../lib/patternsTiming'),
  getTimingPanel: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../lib/patternsTrial', () => ({
  ...jest.requireActual('../../lib/patternsTrial'),
  getTrialPanel: jest.fn().mockResolvedValue(null),
}));
jest.mock('expo-router', () => {
  const React = require('react');
  return {
    Stack: { Screen: () => null },
    router: { push: jest.fn() },
    // `[cb]`, NOT `[]`: the real hook re-runs the focus body when the memoized
    // callback's identity changes while focused, and that is the defect's whole path.
    useFocusEffect: (cb: () => void | (() => void)) => {
      React.useEffect(() => cb(), [cb]);
    },
  };
});
jest.mock('../../lib/analytics', () => ({
  ...jest.requireActual('../../lib/analytics'),
  getSymptomCounts: jest.fn(),
  getTopFoods: jest.fn(),
  getTopProteins: jest.fn(),
  getMealTreatComposition: jest.fn(),
}));
jest.mock('../../lib/weight', () => ({
  getWeightHistory: jest.fn().mockResolvedValue([]),
  getWeightReadingCount: jest.fn().mockResolvedValue(0),
  computeWeightTrend: () => ({
    readingCount: 0, seriesLbs: [], latestLbs: null,
    latestOccurredAt: null, earliestOccurredAt: null, deltaLbs: null, direction: null,
  }),
}));

import { act, render } from '@testing-library/react-native';
import PatternsScreen from './index';
import { usePetStore } from '../../store/petStore';
import { useRecordChangeStore } from '../../store/recordChangeStore';
import * as analytics from '../../lib/analytics';
import { notEnoughData } from '../../lib/analytics';

const A = analytics as jest.Mocked<typeof analytics>;

const PET = {
  id: 'p1', name: 'Mochi', species: 'cat' as const, breed: null, date_of_birth: null,
  date_of_birth_precision: 'exact' as const, sex: 'female' as const, weight_kg: null, photo_path: null,
};
const OTHER = { ...PET, species: 'other' as const };

/** A pet on a trial that is eating — `isAnimalNotEating` reads false once it answers. */
const TRIAL_INPUT = {
  trial: { status: 'active', startedAt: '2026-07-25', targetDurationDays: 56 },
  nowMs: 0,
  petName: 'Mochi',
};

/** Every timer, promise and effect the screen has queued, settled. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  mockTrialMarks.length = 0;
  usePetStore.setState({ pets: [PET], activePet: PET, isOnboarded: true });
  // The loader answers a beat after it is asked, as the real local read does: after
  // the first load has already started.
  mockLoadTrialFacts.mockImplementation(
    () => new Promise((resolve) => setTimeout(() => resolve(TRIAL_INPUT), 0)),
  );
  mockLoadWithheldFacts.mockResolvedValue(null);
  A.getSymptomCounts.mockResolvedValue([]);
  A.getTopFoods.mockResolvedValue(notEnoughData(0, 4));
  A.getTopProteins.mockResolvedValue(notEnoughData(0, 4));
  A.getMealTreatComposition.mockResolvedValue({ meal: 0, treat: 0, other: 0, unclassified: 0, total: 0 });
});

describe('Patterns — one load per focus', () => {
  it('with Noticed not live (a pet with no look): the trial still reaches the month, and still one load', async () => {
    // The month's trial mark is the loader's other reader, so the read must survive
    // here — and its answer must not re-key the dashboard's load on the way.
    usePetStore.setState({ pets: [OTHER], activePet: OTHER });
    render(<PatternsScreen />);
    await settle();
    expect(mockLoadTrialFacts).toHaveBeenCalled();
    expect(mockTrialMarks[mockTrialMarks.length - 1]).toEqual(
      expect.objectContaining({ day: '2026-07-25' }),
    );
    expect(A.getSymptomCounts).toHaveBeenCalledTimes(1);
    expect(A.getTopFoods).toHaveBeenCalledTimes(1);
  });

  it('with Noticed live, the withheld predicate is re-read once the trial answers', async () => {
    // The one reader of `trialNotEating`: until the trial answers it is ignorance and
    // the card fails closed, so the answer must reach it on this visit, not the next.
    render(<PatternsScreen />);
    await settle();
    expect(mockLoadTrialFacts).toHaveBeenCalled();
    expect(mockLoadWithheldFacts).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'p1' }),
      false,
      expect.any(Number),
    );
  });

  // CUL-3352: the weight sheet saves OVER this page, so focus never changes for it.
  it('a weight saved or undone from the sheet is one more load, without leaving the page', async () => {
    usePetStore.setState({ pets: [OTHER], activePet: OTHER });
    render(<PatternsScreen />);
    await settle();
    expect(A.getSymptomCounts).toHaveBeenCalledTimes(1);
    act(() => useRecordChangeStore.getState().notifyChanged());
    await settle();
    expect(A.getSymptomCounts).toHaveBeenCalledTimes(2);
  });
});
