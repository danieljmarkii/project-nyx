import { Modal } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { BookingMenuSheet } from './BookingMenuSheet';

// Correct the visit row 11 (CUL-2929, CV-11.0): ⋯ on a booking that is not a visit yet.

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null }));

function open() {
  const handlers = { onChange: jest.fn(), onDidntHappen: jest.fn(), onClose: jest.fn() };
  render(<BookingMenuSheet petName="Nyx" {...handlers} />);
  return handlers;
}

describe('BookingMenuSheet', () => {
  it('holds *Change this appointment* and *It didn’t happen*, under the record’s pet', () => {
    const h = open();
    expect(screen.getByText('Nyx’s vet visit')).toBeTruthy();
    fireEvent.press(screen.getByText('Change this appointment'));
    expect(h.onChange).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByText('It didn’t happen'));
    expect(h.onDidntHappen).toHaveBeenCalledTimes(1);
    // No *Share* and no *Delete*: there is no visit yet to share or delete.
    expect(screen.queryByText('Share')).toBeNull();
    expect(screen.queryByText(/Delete/)).toBeNull();
  });

  // The scrim sits behind a modal layer, so a screen reader skips it; *Done* is its way out.
  it('is one modal layer with three ways out, and says where *It didn’t happen* leads', () => {
    const h = open();
    expect(screen.UNSAFE_getAllByType(Modal)).toHaveLength(1);
    expect(screen.getByTestId('booking-menu').props.accessibilityViewIsModal).toBe(true);
    fireEvent.press(screen.getByTestId('booking-menu-done'));
    fireEvent.press(screen.getByTestId('booking-menu-scrim', { includeHiddenElements: true }));
    fireEvent(screen.UNSAFE_getByType(Modal), 'requestClose');
    expect(h.onClose).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('booking-menu-didnt').props.accessibilityHint).toBe(
      'Moves it to Didn’t happen on the vet page. You can put it back.',
    );
  });

  it('the two rows are flush 44pt boxes with no hitSlop, so neither reaches into the other (C-5)', () => {
    open();
    for (const id of ['booking-menu-change', 'booking-menu-didnt']) {
      const row = screen.getByTestId(id);
      expect(row.props.hitSlop).toBeUndefined();
      expect(row.props.style.minHeight).toBeGreaterThanOrEqual(44);
    }
  });

  // Row 12 (CUL-2930, CV-12.1): the Booked face's third row.
  it('*Copy as text* is drawn only when the host hands it over, and says who it is for', () => {
    open();
    expect(screen.queryByText('Copy as text')).toBeNull();
    screen.unmount();

    const onCopyAsText = jest.fn();
    render(
      <BookingMenuSheet petName="Nyx" onChange={jest.fn()} onDidntHappen={jest.fn()} onCopyAsText={onCopyAsText} onClose={jest.fn()} />,
    );
    expect(screen.getByText('for whoever’s taking Nyx in')).toBeTruthy();
    const row = screen.getByTestId('booking-menu-copy');
    expect(row.props.hitSlop).toBeUndefined();
    fireEvent.press(row);
    expect(onCopyAsText).toHaveBeenCalledTimes(1);
  });
});
