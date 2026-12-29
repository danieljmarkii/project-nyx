// Around it as drawn (CUL-3332; criterion 10). What is on the list and its words are
// `lib/recordNeighbours.test.ts`'s; this holds the drawing, the three read states and the scope
// line that says how far the list reaches.

jest.mock('expo-router', () => {
  const react = require('react');
  return { useFocusEffect: (cb: () => void | (() => void)) => react.useEffect(() => cb(), [cb]) };
});
const mockRead = jest.fn();
jest.mock('../../lib/recordNeighbours', () => ({ AROUND_HOURS: 4, readAroundIt: (...a: unknown[]) => mockRead(...a) }));

import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { AroundIt } from './AroundIt';

const props = { eventId: 'v', petId: 'p1', eventType: 'vomit', occurredAt: '2026-06-10T12:00:00.000Z', species: 'cat', sex: 'female' as const, revision: 0 };
const AROUND = {
  before: [{ id: 'm', category: 'meal', title: 'Meal', detail: 'Acme · Rabbit · refused', when: '40 min before' }],
  self: { category: 'symptom', title: 'This vomit', when: null },
  after: [{ id: 'k', category: 'look', title: 'Noticed', detail: 'off', when: '1 h after' }],
  orderMayDiffer: false,
  leftOut: { eveningBefore: false, afterMidnight: false },
};

beforeEach(() => mockRead.mockReset().mockResolvedValue(AROUND));

it('draws morning to night with the entry in its place, each row one sentence', async () => {
  const { findByTestId, getAllByTestId, getByTestId, getByText, queryByText } = render(<AroundIt {...props} />);
  await findByTestId('around-it');
  expect(getAllByTestId(/^around-it-(row|self)$/).map((r) => r.props.accessibilityLabel)).toEqual([
    'Meal, Acme, Rabbit, refused, 40 min before',
    'This vomit',
    'Noticed, off, 1 h after',
  ]);
  expect(getByTestId('around-it-self')).toBeTruthy();
  expect(getByText('Logged up to 4 hours before or after, the same day.')).toBeTruthy();
  expect(queryByText(/order may differ/)).toBeNull();
  expect(mockRead).toHaveBeenCalledWith(
    { id: 'v', petId: 'p1', eventType: 'vomit', occurredAt: props.occurredAt },
    { species: 'cat', sex: 'female' },
  );
});

it('says the order may differ once an inexact time is on the list', async () => {
  mockRead.mockResolvedValue({ ...AROUND, orderMayDiffer: true });
  const { findByText } = render(<AroundIt {...props} />);
  await findByText('A found or estimated time isn’t exact, so the order may differ.');
});

it('says which side of midnight is not shown when the reach passes it', async () => {
  mockRead.mockResolvedValue({ ...AROUND, leftOut: { eveningBefore: true, afterMidnight: false } });
  const early = render(<AroundIt {...props} />);
  await early.findByText('Logged up to 4 hours before or after, the same day. The evening before isn’t shown.');
  early.unmount();
  mockRead.mockResolvedValue({ ...AROUND, leftOut: { eveningBefore: false, afterMidnight: true } });
  const late = render(<AroundIt {...props} />);
  await late.findByText('Logged up to 4 hours before or after, the same day. Anything after midnight isn’t shown.');
});

it('reads again when a rating is saved on this screen, and when the entry is moved in time', async () => {
  const { findByTestId, rerender } = render(<AroundIt {...props} />);
  await findByTestId('around-it');
  rerender(<AroundIt {...props} revision={1} />);
  await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(2));
  rerender(<AroundIt {...props} revision={1} occurredAt="2026-06-10T13:00:00.000Z" />);
  await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(3));
});

it('is absent while reading and when nothing else was that close', async () => {
  mockRead.mockResolvedValue(null);
  const { queryByTestId } = render(<AroundIt {...props} />);
  expect(queryByTestId('around-it')).toBeNull();
  await waitFor(() => expect(mockRead).toHaveBeenCalled());
  expect(queryByTestId('around-it')).toBeNull();
});

it('a failed read is said, never shown as nothing logged, and Try again reads again', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockRead.mockRejectedValueOnce(new Error('disk'));
  const { findByTestId, findByText, getByTestId, queryByText } = render(<AroundIt {...props} />);
  await findByText('Couldn’t load what was logged around this.');
  fireEvent.press(getByTestId('around-it-retry'));
  await findByTestId('around-it-self');
  expect(queryByText(/Couldn’t load/)).toBeNull();
  warn.mockRestore();
});
