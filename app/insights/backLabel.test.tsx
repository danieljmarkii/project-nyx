// The back button on Patterns' three deep screens (CUL-3611). With `record` open there is no
// Patterns to go back to, and these open from Record, Ask and the visit rundown, so none names a
// screen. Closed, each says *Patterns*, exactly as it did.
jest.mock('react-native-gifted-charts', () => ({ LineChart: () => null }));
jest.mock('../../lib/db', () => ({ getDb: () => ({}) }));
jest.mock('../../lib/feedingArrangements', () => ({ getActiveArrangementsForPet: jest.fn() }));
let mockRecordOn = false;
jest.mock('../../hooks/useAppConfig', () => ({ useAllowlistFlag: (key: string) => key === 'record' && mockRecordOn }));
const mockOptions = jest.fn();
jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: object }) => {
      mockOptions(options);
      return null;
    },
  },
  router: { push: jest.fn() },
  useLocalSearchParams: () => ({ metric: 'vomit' }),
  useFocusEffect: () => {},
}));

import { render } from '@testing-library/react-native';
import MetricDetailRoute from './[metric]';
import TimingDetailRoute from './timing';
import TrialDetailRoute from './trial';
import { usePetStore } from '../../store/petStore';

beforeEach(() => {
  mockOptions.mockClear();
  usePetStore.setState({ pets: [], activePet: null });
});

describe.each([
  ['one symptom', MetricDetailRoute],
  ['the trial so far', TrialDetailRoute],
  ['timing', TimingDetailRoute],
])('%s', (_name, Route) => {
  it('names no screen with Record open', () => {
    mockRecordOn = true;
    render(<Route />);
    expect(mockOptions).toHaveBeenLastCalledWith({ headerShown: true, headerTitle: '', headerBackButtonDisplayMode: 'minimal' });
  });

  it('says Patterns with Record closed', () => {
    mockRecordOn = false;
    render(<Route />);
    expect(mockOptions).toHaveBeenLastCalledWith({ headerShown: true, headerTitle: '', headerBackTitle: 'Patterns' });
  });
});
