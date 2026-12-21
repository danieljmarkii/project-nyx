import { Alert, Modal } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

// CUL-2822 (CV-06.1): the recheck's sheet. Change the date or clear it; nothing writes
// until *Set*; a clear never cancels a booking, and the sheet names any that stands.

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null, useSheetMaxHeight: () => null }));
jest.mock('../../lib/a11yFocus', () => { const f = jest.fn(() => true); return { focusAccessibility: f, focusAccessibilityOnTap: f, cancelDeferredFocus: jest.fn() }; });
// The real picker is a native view; the test drives its `onChange` as the wheel does.
jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: (props: Record<string, unknown>) => <View {...props} /> };
});

import { focusAccessibility } from '../../lib/a11yFocus';
import { localDateKey } from '../../lib/vetVisits';
import { RecheckSheet, type RecheckSheetProps } from './RecheckSheet';

// Nov 30 2026, looking at the Sep 16 visit: the chips must count from today.
const NOW = new Date(2026, 10, 30, 10, 0);

function renderSheet(over: Partial<RecheckSheetProps> = {}) {
  const props: RecheckSheetProps = {
    petName: 'Nyx',
    nextVisitAt: '2026-10-28',
    visitDay: '2026-09-16',
    booked: false,
    bookings: [],
    onSet: jest.fn(async () => undefined),
    onBook: jest.fn(),
    onClear: jest.fn(async () => undefined),
    onOpenBooking: jest.fn(),
    onClose: jest.fn(),
    now: NOW,
    ...over,
  };
  return { props, view: render(<RecheckSheet {...props} />) };
}

const setDisabled = () => screen.getByTestId('recheck-sheet-set').props.accessibilityState?.disabled;
let alert: jest.SpyInstance;

beforeEach(() => {
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  (focusAccessibility as jest.Mock).mockClear();
});
afterEach(() => alert.mockRestore());

describe('the sheet says what the record holds', () => {
  it('titles itself with the date, and offers Set, Book it and Clear', () => {
    renderSheet();
    expect(screen.getByText('Recheck around Oct 28')).toBeTruthy();
    expect(screen.getByText('2 weeks')).toBeTruthy();
    expect(screen.getByText('6 weeks')).toBeTruthy();
    expect(screen.getByText('Pick a date')).toBeTruthy();
    expect(screen.getByText('Set')).toBeTruthy();
    expect(screen.getByText('Book it')).toBeTruthy();
    expect(screen.getByText('Clear the recheck')).toBeTruthy();
  });

  it('is one Modal, and lands focus on its title', () => {
    jest.useFakeTimers();
    try {
      const { view } = renderSheet();
      expect(view.UNSAFE_getAllByType(Modal)).toHaveLength(1);
      act(() => jest.runOnlyPendingTimers());
      expect(focusAccessibility).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('with no recheck yet, it only sets: no Clear, no Book it', () => {
    renderSheet({ nextVisitAt: null });
    expect(screen.getByText('Next visit')).toBeTruthy();
    expect(screen.queryByText('Clear the recheck')).toBeNull();
    expect(screen.queryByText('Book it')).toBeNull();
  });

  it('a booked recheck can still be changed or cleared, and offers no second booking', () => {
    renderSheet({ booked: true, bookings: [{ id: 'a1', day: 'Oct 29', where: 'Riverside Animal Hospital' }] });
    expect(screen.queryByText('Book it')).toBeNull();
    expect(screen.getByText('Clear the recheck')).toBeTruthy();
  });

  it('the clear is neutral ink, never the destructive red', () => {
    renderSheet();
    const flat = (s: unknown): Record<string, unknown> =>
      Array.isArray(s) ? Object.assign({}, ...s.map(flat)) : ((s ?? {}) as Record<string, unknown>);
    const { theme } = require('../../constants/theme');
    const ink = flat(screen.getByText('Clear the recheck').props.style).color;
    expect(ink).toBe(theme.colorTextPrimary);
    expect(ink).not.toBe(theme.colorDestructiveInk);
  });
});

describe('nothing writes until Set', () => {
  it('a chip moves the candidate only', () => {
    const { props } = renderSheet();
    expect(setDisabled()).toBe(true);
    fireEvent.press(screen.getByText('2 weeks'));
    expect(props.onSet).not.toHaveBeenCalled();
    // From today (Nov 30), not from the Sep 16 visit, whose +2 weeks is long past.
    expect(screen.getByTestId('recheck-sheet-candidate').props.children).toBe('Around Dec 14');
    expect(setDisabled()).toBe(false);
  });

  it('the wheel moves the candidate only, however many times it settles', () => {
    const { props } = renderSheet();
    fireEvent.press(screen.getByText('Pick a date'));
    const wheel = screen.getByTestId('recheck-sheet-wheel');
    expect(localDateKey(wheel.props.minimumDate)).toBe('2026-11-30');
    act(() => wheel.props.onChange({}, new Date(2027, 0, 5, 12)));
    act(() => screen.getByTestId('recheck-sheet-wheel').props.onChange({}, new Date(2027, 1, 5, 12)));
    expect(props.onSet).not.toHaveBeenCalled();
    expect(screen.getByTestId('recheck-sheet-candidate').props.children).toBe('Around Feb 5, 2027');
  });

  it('Set writes the candidate as shown, then closes', async () => {
    const { props } = renderSheet();
    fireEvent.press(screen.getByText('6 weeks'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-set'));
    });
    expect(props.onSet).toHaveBeenCalledTimes(1);
    expect(localDateKey((props.onSet as jest.Mock).mock.calls[0][0])).toBe('2027-01-11');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('the date already set is not a change: Set stays off', () => {
    const { props } = renderSheet({ nextVisitAt: '2026-12-14' });
    fireEvent.press(screen.getByText('2 weeks'));
    expect(setDisabled()).toBe(true);
    fireEvent.press(screen.getByTestId('recheck-sheet-set'));
    expect(props.onSet).not.toHaveBeenCalled();
  });

  it('two taps on Set write once', async () => {
    let finish: () => void = () => undefined;
    const onSet = jest.fn(() => new Promise<void>((r) => { finish = r; }));
    renderSheet({ onSet });
    fireEvent.press(screen.getByText('2 weeks'));
    fireEvent.press(screen.getByTestId('recheck-sheet-set'));
    fireEvent.press(screen.getByTestId('recheck-sheet-set'));
    await act(async () => finish());
    expect(onSet).toHaveBeenCalledTimes(1);
  });

  it('the doors are inert while a write is in flight', async () => {
    let finish: () => void = () => undefined;
    const { props } = renderSheet({
      onSet: jest.fn(() => new Promise<void>((r) => { finish = r; })),
      bookings: [{ id: 'a1', day: 'Oct 28', where: '' }],
    });
    fireEvent.press(screen.getByText('2 weeks'));
    fireEvent.press(screen.getByTestId('recheck-sheet-set'));
    fireEvent.press(screen.getByTestId('recheck-sheet-book'));
    fireEvent.press(screen.getByTestId('recheck-sheet-booking-a1'));
    fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
    expect(props.onBook).not.toHaveBeenCalled();
    expect(props.onOpenBooking).not.toHaveBeenCalled();
    expect(props.onClear).not.toHaveBeenCalled();
    await act(async () => finish());
  });

  it('a Set that fails keeps the sheet and the candidate, and is said', async () => {
    const { props } = renderSheet({ onSet: jest.fn(async () => { throw new Error('disk'); }) });
    fireEvent.press(screen.getByText('2 weeks'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-set'));
    });
    expect(alert).toHaveBeenCalledWith('That didn’t save', 'Nothing changed. Try that again in a moment.');
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('recheck-sheet-candidate').props.children).toBe('Around Dec 14');
  });
});

describe('Clear the recheck', () => {
  it('clears at once with no confirm, then closes', async () => {
    const { props } = renderSheet();
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
    });
    expect(props.onClear).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onSet).not.toHaveBeenCalled();
  });

  it('a clear that fails keeps the sheet, and is said', async () => {
    const { props } = renderSheet({ onClear: jest.fn(async () => { throw new Error('disk'); }) });
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
    });
    expect(alert).toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });
});

describe('a booking a clear would leave standing is named (PM, 2026-12-01)', () => {
  it('names each booking by its day, with a door to it', () => {
    const { props } = renderSheet({ bookings: [{ id: 'a-book-it', day: 'Oct 28', where: 'Riverside Animal Hospital' }] });
    expect(screen.getByText('There is a booking on Oct 28')).toBeTruthy();
    expect(screen.getByText(/Clearing the recheck leaves it/)).toBeTruthy();
    fireEvent.press(screen.getByTestId('recheck-sheet-booking-a-book-it'));
    expect(props.onOpenBooking).toHaveBeenCalledWith('a-book-it');
  });

  it('a read that did not answer is never shown as "no booking"', () => {
    renderSheet({ bookings: null });
    expect(screen.getByTestId('recheck-sheet-bookings-unread')).toBeTruthy();
    expect(screen.getByText(/leaves any booking in place/)).toBeTruthy();
  });

  it('with none, it says nothing about bookings', () => {
    renderSheet();
    expect(screen.queryByText(/There is a booking/)).toBeNull();
    expect(screen.queryByTestId('recheck-sheet-bookings-unread')).toBeNull();
  });

  it('Book it is the host’s door', () => {
    const { props } = renderSheet();
    fireEvent.press(screen.getByTestId('recheck-sheet-book'));
    expect(props.onBook).toHaveBeenCalledTimes(1);
  });
});
