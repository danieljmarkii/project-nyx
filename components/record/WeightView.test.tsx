// Record's Weight view before the first weigh-in (CUL-3353;
// docs/nyx-weight-log-requirements.md §7 criteria 12 and 16).
//
// jest lays nothing out, so the narrow phone at the largest text is held as what lets it fit:
// every line may wrap, nothing has a set width or height, and the button keeps its floor.

let mockWindow = { width: 390, height: 844, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));

import { StyleSheet, Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { theme } from '../../constants/theme';
import { lbsToKg } from '../../lib/weightUnits';
import { useUiStore } from '../../store/uiStore';
import { WeightView } from './WeightView';

beforeEach(() => {
  mockWindow = { width: 390, height: 844, scale: 3, fontScale: 1 };
  useUiStore.setState({ logSheet: null });
});

const LONG = 'Bartholomew Fitzgerald the Third';

it('never weighed: the invitation', () => {
  render(<WeightView petName="Juniper" setupKg={null} />);
  expect(screen.getByText('No weigh-ins yet')).toBeTruthy();
  expect(screen.getByText('Log one and Juniper’s line starts here. The same scale each time works best.')).toBeTruthy();
  expect(screen.queryByText(/lb/)).toBeNull();
});

it('a weight typed at setup: the number, whose it is, and that it is not a weigh-in', () => {
  render(<WeightView petName="Juniper" setupKg={lbsToKg(12.5)} />);
  expect(screen.getByText('From Juniper’s profile')).toBeTruthy();
  expect(screen.getByText('12.5 lb')).toBeTruthy();
  expect(screen.getByText('Typed when you set Juniper up. It isn’t a weigh-in, so it stays off the chart. Log one and the line starts here.')).toBeTruthy();
  expect(screen.queryByText('No weigh-ins yet')).toBeNull();
});

it('a stored 0 is no weight at all', () => {
  render(<WeightView petName="Juniper" setupKg={0} />);
  expect(screen.getByText('No weigh-ins yet')).toBeTruthy();
});

it.each([null, 5])('Log a weight opens the short sheet on the weight (setup %s)', (setupKg) => {
  render(<WeightView petName="Juniper" setupKg={setupKg} />);
  fireEvent.press(screen.getByRole('button', { name: 'Log a weight' }));
  expect(useUiStore.getState().logSheet).toMatchObject({ initialType: 'weight_check' });
});

it.each([null, 5])('at 320pt and the largest text every line wraps and the button keeps its floor (setup %s)', (setupKg) => {
  mockWindow = { width: 320, height: 568, scale: 2, fontScale: 3.1 };
  render(<WeightView petName={LONG} setupKg={setupKg} />);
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
