// Record's Weight view before the first weigh-in (CUL-3353;
// docs/nyx-weight-log-requirements.md §7 criteria 12 and 16).
//
// jest lays nothing out, so the narrow phone at the largest text is held as what lets it fit:
// every line may wrap, nothing has a set width or height, and the button keeps its floor.

let mockWindow = { width: 390, height: 844, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));

jest.mock('../../lib/recordWeightReads', () => ({ readProfileWeightIs: jest.fn() }));
jest.mock('../../store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u1' } }) }));
// The placeholder's own file draws the day rows, which need a router and a database.
jest.mock('./RecordStates', () => {
  const { View } = jest.requireActual('react-native');
  const { EmptyState } = jest.requireActual('../ui/EmptyState');
  return {
    EntriesWaiting: () => <View testID="record-entries-waiting" />,
    RecordFailed: ({ onRetry }: { onRetry: () => void }) => <EmptyState title="failed" action={{ label: 'Try again', onPress: onRetry }} testID="record-failed" />,
  };
});

import { StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { theme } from '../../constants/theme';
import { lbsToKg } from '../../lib/weightUnits';
import { readProfileWeightIs, type ProfileWeightIs } from '../../lib/recordWeightReads';
import { useUiStore } from '../../store/uiStore';
import { WeightView } from './WeightView';

beforeEach(() => {
  mockWindow = { width: 390, height: 844, scale: 3, fontScale: 1 };
  useUiStore.setState({ logSheet: null });
});

const isAnswer = readProfileWeightIs as jest.MockedFunction<typeof readProfileWeightIs>;
async function show(setupKg: number | null, is: ProfileWeightIs = 'typed', petName = 'Juniper'): Promise<void> {
  isAnswer.mockResolvedValue(is);
  render(<WeightView petId="p1" petName={petName} setupKg={setupKg} />);
  await act(async () => {});
}

const LONG = 'Bartholomew Fitzgerald the Third';

it('never weighed: the invitation', async () => {
  await show(null);
  expect(screen.getByText('No weigh-ins yet')).toBeTruthy();
  expect(screen.getByText('Log one and Juniper’s line starts here. The same scale each time works best.')).toBeTruthy();
  expect(screen.queryByText(/lb/)).toBeNull();
});

it('a weight typed at setup: the number, whose it is, and that it is not a weigh-in', async () => {
  await show(lbsToKg(12.5));
  expect(screen.getByText('From Juniper’s profile')).toBeTruthy();
  expect(screen.getByText('12.5 lb')).toBeTruthy();
  expect(screen.getByText('Typed when you set Juniper up. It isn’t a weigh-in, so it stays off the chart. Log one and the line starts here.')).toBeTruthy();
  expect(screen.queryByText('No weigh-ins yet')).toBeNull();
});

it('a stored 0 is no weight at all', async () => {
  await show(0);
  expect(screen.getByText('No weigh-ins yet')).toBeTruthy();
});

it.each([null, 5])('Log a weight opens the short sheet on the weight (setup %s)', async (setupKg) => {
  await show(setupKg);
  fireEvent.press(screen.getByRole('button', { name: 'Log a weight' }));
  expect(useUiStore.getState().logSheet).toMatchObject({ initialType: 'weight_check' });
});

it.each<[number | null, ProfileWeightIs]>([[null, 'typed'], [5, 'typed'], [5, 'unread']])('at 320pt and the largest text every line wraps and the button keeps its floor (setup %s, %s)', async (setupKg, is) => {
  mockWindow = { width: 320, height: 568, scale: 2, fontScale: 3.1 };
  await show(setupKg, is, LONG);
  const lines = screen.UNSAFE_getAllByType(Text);
  expect(lines.length).toBeGreaterThan(2);
  for (const line of lines) {
    expect(line.props.numberOfLines).toBeUndefined();
    expect(line.props.allowFontScaling).not.toBe(false);
    const style = StyleSheet.flatten(line.props.style) ?? {};
    expect([style.width, style.height, style.maxHeight, style.maxWidth]).toEqual([undefined, undefined, undefined, undefined]);
  }
  const button = StyleSheet.flatten(screen.getByTestId('record-log-weight').props.style);
  expect(button.minHeight).toBeGreaterThanOrEqual(theme.hitTarget);
  expect([button.height, button.width]).toEqual([undefined, undefined]);
});

it('says nothing about a number until it has been asked about, and nothing false when the asking fails', async () => {
  await show(5);
  isAnswer.mockReturnValue(new Promise(() => {}));
  screen.rerender(<WeightView petId="p1" petName="Juniper" setupKg={4} />);
  expect(screen.getByTestId('record-entries-waiting')).toBeTruthy();
  expect(screen.queryByText(/isn’t a weigh-in/)).toBeNull();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  isAnswer.mockRejectedValue(new Error('disk I/O error'));
  screen.rerender(<WeightView petId="p1" petName="Juniper" setupKg={3} />);
  await act(async () => {});
  expect(screen.getByTestId('record-failed')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Log a weight' })).toBeTruthy();
  expect(screen.queryByText(/lb|isn’t a weigh-in|No weigh-ins/)).toBeNull();
  isAnswer.mockResolvedValue('typed');
  fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  await act(async () => {});
  expect(screen.getByTestId('record-setup-weight')).toBeTruthy();
});
