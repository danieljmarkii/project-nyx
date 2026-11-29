import { fireEvent, render, screen } from '@testing-library/react-native';
import { CancelledRow } from './CancelledRow';
import type { CancelledAppointment } from '../../lib/vetVisits';

// CUL-2823 (spec §4.5 CV-07.2; mock D1) — one row of *Didn't happen*.

const row = (over: Partial<CancelledAppointment> = {}): CancelledAppointment => ({
  id: 'c1',
  petId: 'pet-a',
  scheduledAt: '2026-11-06T15:00:00.000Z',
  title: 'Recheck',
  date: 'Nov 6',
  kept: '2 questions and your notes kept',
  ...over,
});

describe('CancelledRow', () => {
  it('names the reason, then the date and what was kept', () => {
    render(<CancelledRow row={row()} busy={false} onPutBack={() => undefined} />);
    expect(screen.getByText('Recheck')).toBeTruthy();
    expect(screen.getByText('Nov 6 · 2 questions and your notes kept')).toBeTruthy();
  });

  it('shows the date alone when nothing was prepared, and never mentions notes', () => {
    render(<CancelledRow row={row({ kept: null })} busy={false} onPutBack={() => undefined} />);
    expect(screen.getByText('Nov 6')).toBeTruthy();
    expect(screen.queryByText(/notes|questions/)).toBeNull();
  });

  it('Put it back is a labelled button that names its booking and fires once', () => {
    const onPutBack = jest.fn();
    render(<CancelledRow row={row()} busy={false} onPutBack={onPutBack} />);
    const button = screen.getByLabelText('Put it back — Recheck');
    expect(button.props.accessibilityRole).toBe('button');
    fireEvent.press(button);
    expect(onPutBack).toHaveBeenCalledTimes(1);
  });

  it('is inert and says why while its restore is in flight (C-7)', () => {
    const onPutBack = jest.fn();
    render(<CancelledRow row={row()} busy onPutBack={onPutBack} />);
    const button = screen.getByLabelText('Saving — Recheck');
    expect(button.props.accessibilityState).toEqual({ disabled: true });
    fireEvent.press(button);
    expect(onPutBack).not.toHaveBeenCalled();
  });
});
