import { fireEvent, render, screen } from '@testing-library/react-native';
import { RecheckRow } from './RecheckRow';
import { composeScheduledAt, readRecheckBooking } from '../../lib/vetVisits';
import { pinSuiteClock } from '../../testUtils/pinnedClock';

// Fixtures here are 2026 dates, shown without a year only inside 2026: pin the year (CUL-3259).
pinSuiteClock();

// CUL-2788 stopgap, driven through the real read: the old "Set a date" wheel booked a
// `vet_appointments` row the owner never made (reason 'recheck', local midnight), and
// installed builds keep writing them, so every reason-'recheck' booking is treated as one. The row must read "Not booked yet" with *Book it* over that row, never
// "Booked": an owner who sees Booked has no reason to call the clinic.

const rows: { appointments: Record<string, unknown>[] } = { appointments: [] };

jest.mock('../../lib/db', () => ({
  getDb: () => ({
    getAllAsync: async (sql: string) => {
      if (/FROM vet_appointments/.test(sql)) return rows.appointments;
      return [];
    },
  }),
}));

const NOW = new Date(2026, 8, 20, 9, 0);
const VISIT = { id: 'v1', pet_id: 'pet-a', visited_at: '2026-09-16' };

function booking(reason: string | null) {
  return {
    id: 'a1', pet_id: 'pet-a',
    scheduled_at: composeScheduledAt(new Date(2026, 9, 28), null),
    clinic_name: 'Riverside Animal Hospital', vet_name: null, reason,
    vet_visit_id: null, cancelled_at: null, deleted_at: null,
  };
}

async function renderRow() {
  const read = await readRecheckBooking(VISIT, NOW);
  return render(
    <RecheckRow petName="Biscuit" nextVisitAt="2026-10-28" booking={read} busy={false} onSet={jest.fn()} onBook={jest.fn()} />,
  );
}

beforeEach(() => {
  rows.appointments = [];
});

describe('RecheckRow over the old wheel’s phantom booking (CUL-2788)', () => {
  it('reads Not booked yet with Book it, never Booked', async () => {
    rows.appointments = [booking('recheck')];
    const { queryByText, getByText } = await renderRow();
    expect(getByText('Not booked yet')).toBeTruthy();
    expect(getByText('Book it')).toBeTruthy();
    expect(queryByText(/Booked/)).toBeNull();
  });

  it('the same booking with another reason reads Booked (non-vacuity)', async () => {
    rows.appointments = [booking('Dental cleaning')];
    const { getByText, queryByText } = await renderRow();
    expect(getByText(/Booked/)).toBeTruthy();
    expect(queryByText('Book it')).toBeNull();
  });
});

// CUL-2822 (CV-06.1): a set date opens the sheet that changes or clears it; *Book it*
// stays one tap, and the chips never offer a date already past.
describe('RecheckRow opens the recheck’s sheet (CUL-2822)', () => {

  function row(over: Record<string, unknown> = {}) {
    const props = {
      petName: 'Biscuit', nextVisitAt: '2026-10-28' as string | null, booking: null, busy: false,
      onSet: jest.fn(), onBook: jest.fn(), onOpen: jest.fn(), ...over,
    };
    render(<RecheckRow {...props} />);
    return props;
  }

  it('the head opens the sheet and Book it still books: two controls, two jobs', () => {
    const props = row();
    fireEvent.press(screen.getByTestId('recheck-row-open'));
    expect(props.onOpen).toHaveBeenCalledTimes(1);
    expect(props.onBook).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Book it'));
    expect(props.onBook).toHaveBeenCalledTimes(1);
    expect(props.onOpen).toHaveBeenCalledTimes(1);
  });

  it('the head says what its tap does, and sits at the 44pt floor', () => {
    row();
    const head = screen.getByTestId('recheck-row-open');
    expect(head.props.accessibilityLabel).toBe('Recheck around Oct 28, Not booked yet. Change or clear it');
    const flat = Object.assign({}, ...[head.props.style].flat(Infinity).filter(Boolean));
    expect(flat.minHeight).toBeGreaterThanOrEqual(44);
  });

  it('a booked recheck opens the same sheet', () => {
    const props = row({ booking: { id: 'a1', scheduledAt: '', when: 'Thu, Oct 29', where: 'Riverside' } });
    fireEvent.press(screen.getByTestId('recheck-row-open'));
    expect(props.onOpen).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Book it')).toBeNull();
  });

  it('without a host for the sheet it is the shipped row: no door', () => {
    row({ onOpen: undefined });
    expect(screen.queryByTestId('recheck-row-open')).toBeNull();
    expect(screen.getByText('Book it')).toBeTruthy();
  });

  it('with no date, the chips count from the later of the visit day and today', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 10, 30, 10, 0));
    try {
      const props = row({ nextVisitAt: null, visitDay: '2026-09-16' });
      fireEvent.press(screen.getByText('2 weeks'));
      expect(screen.getByText('Around Dec 14')).toBeTruthy();
      fireEvent.press(screen.getByText('Set'));
      const day = (props.onSet as jest.Mock).mock.calls[0][0] as Date;
      expect([day.getFullYear(), day.getMonth(), day.getDate()]).toEqual([2026, 11, 14]);
    } finally {
      jest.useRealTimers();
    }
  });
});
