// The bar's own half of criterion 9 (CUL-3332): where a step goes, what it carries, and that an
// end has no button. The walk itself is `lib/recordNeighbours.test.ts`'s.

const mockReplace = jest.fn();
jest.mock('expo-router', () => {
  const react = require('react');
  return {
    router: { replace: (...a: unknown[]) => mockReplace(...a) },
    useFocusEffect: (cb: () => void | (() => void)) => react.useEffect(() => cb(), [cb]),
  };
});
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }) }));
const mockRead = jest.fn();
jest.mock('../../lib/recordNeighbours', () => ({ readEntryWalk: (...a: unknown[]) => mockRead(...a) }));

import { StyleSheet } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { EntryPager, pagerPins } from './EntryPager';
import { theme } from '../../constants/theme';
import { recordDay } from '../../lib/recordDates';
import { toLocalDayKey } from '../../lib/utils';

const props = { eventId: 'e2', petId: 'p1', eventType: 'vomit', occurredAt: '2026-06-02T12:00:00.000Z', view: 'vomit' as string | null };
const E1 = { id: 'e1', day: '2020-06-01' };
const E3 = { id: 'e3', day: '2020-06-03' };
const MIDDLE = { earlier: E1, later: E3, position: { at: 4, of: 70 }, view: 'vomit' };

beforeEach(() => {
  mockReplace.mockClear();
  mockRead.mockReset().mockResolvedValue(MIDDLE);
});

it('names where the entry sits and the day each way, and asks along the view it was given', async () => {
  const { findByText, getByText } = render(<EntryPager {...props} />);
  await findByText('4 of 70');
  const today = toLocalDayKey(new Date());
  expect(getByText(recordDay(E1.day, today)!)).toBeTruthy();
  expect(getByText(recordDay(E3.day, today)!)).toBeTruthy();
  expect(mockRead).toHaveBeenCalledWith({ id: 'e2', petId: 'p1', eventType: 'vomit' }, 'vomit', today);
});

it('a step replaces the screen, so Back still goes to the list, and carries the view on', async () => {
  const { findByTestId, getByTestId } = render(<EntryPager {...props} />);
  fireEvent.press(await findByTestId('entry-earlier'));
  expect(mockReplace).toHaveBeenLastCalledWith({ pathname: '/event/[id]', params: { id: 'e1', view: 'vomit' } });
  fireEvent.press(getByTestId('entry-later'));
  expect(mockReplace).toHaveBeenLastCalledWith({ pathname: '/event/[id]', params: { id: 'e3', view: 'vomit' } });
});

it('a walk along the entry’s own type carries no view', async () => {
  mockRead.mockResolvedValue({ ...MIDDLE, view: null });
  const { findByTestId } = render(<EntryPager {...props} view={null} />);
  fireEvent.press(await findByTestId('entry-later'));
  expect(mockReplace).toHaveBeenLastCalledWith({ pathname: '/event/[id]', params: { id: 'e3' } });
});

it('each end has no button at all, not a dimmed one', async () => {
  mockRead.mockResolvedValue({ ...MIDDLE, earlier: null, position: { at: 1, of: 70 } });
  const first = render(<EntryPager {...props} />);
  await first.findByTestId('entry-later');
  expect(first.queryByTestId('entry-earlier')).toBeNull();
  first.unmount();
  mockRead.mockResolvedValue({ ...MIDDLE, later: null, position: { at: 70, of: 70 } });
  const last = render(<EntryPager {...props} />);
  await last.findByTestId('entry-earlier');
  expect(last.queryByTestId('entry-later')).toBeNull();
});

it('along the looks it prints no number (criterion 6)', async () => {
  mockRead.mockResolvedValue({ earlier: E1, later: E3, position: null, view: 'noticed' });
  const { findByTestId, queryByText } = render(<EntryPager {...props} eventType="check_in" view="noticed" />);
  await findByTestId('entry-later');
  expect(queryByText(/\d+ of \d+/)).toBeNull();
});

it('keeps its place while it reads, and goes when there is nowhere to step or the read failed', async () => {
  mockRead.mockReturnValue(new Promise(() => {}));
  const reading = render(<EntryPager {...props} />);
  expect(reading.getByTestId('entry-pager')).toBeTruthy();
  expect(reading.queryByTestId('entry-earlier')).toBeNull();
  reading.unmount();
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  for (const answer of [() => Promise.resolve(null), () => Promise.resolve({ earlier: null, later: null, position: null, view: null }), () => Promise.reject(new Error('disk'))]) {
    mockRead.mockImplementation(answer);
    const { queryByTestId, unmount } = render(<EntryPager {...props} />);
    await waitFor(() => expect(queryByTestId('entry-pager')).toBeNull());
    unmount();
  }
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
});

it('a slow answer for the entry before never lands on this one', async () => {
  let answerFirst!: (w: unknown) => void;
  mockRead.mockReturnValueOnce(new Promise((r) => { answerFirst = r; }));
  const { rerender, findByText, queryByText } = render(<EntryPager {...props} />);
  rerender(<EntryPager {...props} eventId="e9" />);
  await findByText('4 of 70');
  await act(async () => answerFirst({ ...MIDDLE, position: { at: 9, of: 9 } }));
  expect(queryByText('9 of 9')).toBeNull();
});

it('reads its place again when the entry is moved in time', async () => {
  const { rerender, findByText } = render(<EntryPager {...props} />);
  await findByText('4 of 70');
  mockRead.mockResolvedValue({ ...MIDDLE, position: { at: 5, of: 70 } });
  rerender(<EntryPager {...props} occurredAt="2026-06-04T12:00:00.000Z" />);
  await findByText('5 of 70');
});

it('tells the record how tall it is, and 0 once there is no bar', async () => {
  const onHeight = jest.fn();
  const { findByTestId, rerender, queryByTestId } = render(<EntryPager {...props} onHeight={onHeight} />);
  fireEvent(await findByTestId('entry-pager'), 'layout', { nativeEvent: { layout: { height: 82 } } });
  expect(onHeight).toHaveBeenLastCalledWith(82);
  mockRead.mockResolvedValue(null);
  rerender(<EntryPager {...props} eventId="e9" onHeight={onHeight} />);
  await waitFor(() => expect(queryByTestId('entry-pager')).toBeNull());
  expect(onHeight).toHaveBeenLastCalledWith(0);
});

it('both steps are at least 44pt, and the bar clears the home indicator', async () => {
  const { findByTestId, getByTestId } = render(<EntryPager {...props} />);
  for (const id of ['entry-earlier', 'entry-later']) {
    const box = StyleSheet.flatten((await findByTestId(id)).props.style);
    expect(box.minHeight).toBeGreaterThanOrEqual(theme.hitTarget);
    expect(box.minWidth).toBeGreaterThanOrEqual(theme.hitTarget);
  }
  expect(StyleSheet.flatten(getByTestId('entry-pager').props.style).paddingBottom).toBe(34);
});

it('is pinned on a full height phone at the default text, and never on a short one or at enlarged text', () => {
  expect([pagerPins(844, 1), pagerPins(812, 1), pagerPins(812, 0.823)]).toEqual([true, true, true]);
  expect([pagerPins(736, 1), pagerPins(568, 1), pagerPins(812, 1.118), pagerPins(932, 1.353), pagerPins(844, 3.571)]).toEqual([false, false, false, false, false]);
});
