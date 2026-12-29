// The Signal zone's door to Patterns, in both states of `record` (CUL-3335). What the foot says
// is `components/home/SignalZone.designV2.test.tsx`'s.
let mockRecordOn = false;
jest.mock('../../../hooks/useAppConfig', () => ({ useAllowlistFlag: (key: string) => key === 'record' && mockRecordOn }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { SignalZoneFoot } from './SignalZoneFoot';

it.each([
  [false, '/insights'],
  [true, { pathname: '/(tabs)/history', params: { type: 'all', ts: expect.stringMatching(/^\d+$/) } }],
])('record open: %s', (open, href) => {
  mockRecordOn = open;
  (router.push as jest.Mock).mockClear();
  render(<SignalZoneFoot mode="live" petName="Nyx" />);
  fireEvent.press(screen.getByTestId('signal-zone-patterns'));
  expect((router.push as jest.Mock).mock.calls).toEqual([[href]]);
});
