import type { ComponentProps } from 'react';
import { VISIT_REASON_CUE, VISIT_WHERE_CUE } from '../../constants/eventNoteCue';
import { Modal } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { VISIT_FIELD_DEBOUNCE_MS, VisitSheet } from './VisitSheet';
import { sep16Visit } from './visitPageFixture';

// Correct the visit row 02 (CUL-2817, CV-02.6): each fact corrects in the page's one sheet,
// one field at a time, saved as typed.

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null }));

let mockPickerProps: Record<string, unknown> | null = null;
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    mockPickerProps = props;
    return null;
  },
}));

type SheetProps = ComponentProps<typeof VisitSheet>;

function renderSheet(over: Partial<SheetProps> = {}) {
  const props: SheetProps = {
    kind: 'reason',
    visit: sep16Visit().visit,
    petName: 'Nyx',
    onClose: jest.fn(),
    onShare: jest.fn(),
    onSave: jest.fn(async () => undefined),
    onPickDate: jest.fn(),
    crossing: null,
    onKeepDate: jest.fn(),
    onTakeOff: jest.fn(),
    ...over,
  };
  const view = render(<VisitSheet {...props} />);
  return { props, view };
}

beforeEach(() => {
  // Pinned (C-29, the time axis): the sheet prints dates that gain a year in another one.
  jest.useFakeTimers({ now: new Date(2026, 10, 29, 12, 0, 0) });
  mockPickerProps = null;
});
afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

async function settle() {
  await act(async () => {
    jest.advanceTimersByTime(VISIT_FIELD_DEBOUNCE_MS);
  });
}

describe('VisitSheet — one sheet, one field', () => {
  it('renders nothing, and no Modal, while no field is open', () => {
    const { view } = renderSheet({ kind: null });
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
  });

  it.each(['menu', 'date', 'where', 'reason', 'notes'] as const)('%s is exactly one Modal that declares itself modal', (kind) => {
    const { view } = renderSheet({ kind });
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    expect(screen.getByTestId(`visit-sheet-${kind}`).props.accessibilityViewIsModal).toBe(true);
  });

  it('seeds the field from the record and shows only that field', () => {
    renderSheet({ kind: 'reason' });
    expect(screen.getByTestId('visit-field-reason').props.value).toBe('Potential ear infection');
    expect(screen.queryByTestId('visit-field-clinic')).toBeNull();
    expect(screen.queryByTestId('visit-field-notes')).toBeNull();
  });

  // CUL-3432: a reason, a clinic and a vet can print; a visit's notes never do.
  it.each([
    ['reason', [VISIT_REASON_CUE]],
    ['where', [VISIT_WHERE_CUE]],
    ['notes', []],
    ['date', []],
  ] as const)('%s says where its words go', (kind, lines) => {
    renderSheet({ kind });
    expect(screen.queryAllByText(/printed on the vet report/i).map((n) => n.props.children)).toEqual(lines);
  });

  it('where and who holds the clinic and the vet, and nothing else', () => {
    renderSheet({ kind: 'where' });
    expect(screen.getByTestId('visit-field-clinic').props.value).toBe('Completely Cat Clinic');
    expect(screen.getByTestId('visit-field-vet').props.value).toBe('Dr Miller');
    expect(screen.queryByTestId('visit-field-reason')).toBeNull();
  });
});

describe('VisitSheet — saves as typed', () => {
  it('writes the one field after the debounce, with only that key', async () => {
    const { props } = renderSheet({ kind: 'reason' });
    fireEvent.changeText(screen.getByTestId('visit-field-reason'), 'Ear, both sides');
    expect(props.onSave).not.toHaveBeenCalled();
    await settle();
    expect(props.onSave).toHaveBeenCalledTimes(1);
    expect(props.onSave).toHaveBeenCalledWith({ reason: 'Ear, both sides' });
  });

  it('several keystrokes inside the debounce are one write, of the last words', async () => {
    const { props } = renderSheet({ kind: 'notes' });
    fireEvent.changeText(screen.getByTestId('visit-field-notes'), 'a');
    fireEvent.changeText(screen.getByTestId('visit-field-notes'), 'ab');
    fireEvent.changeText(screen.getByTestId('visit-field-notes'), 'abc');
    await settle();
    expect((props.onSave as jest.Mock).mock.calls).toEqual([[{ notes: 'abc' }]]);
  });

  it('clinic and vet typed together go in one patch', async () => {
    const { props } = renderSheet({ kind: 'where' });
    fireEvent.changeText(screen.getByTestId('visit-field-clinic'), 'Riverside');
    fireEvent.changeText(screen.getByTestId('visit-field-vet'), 'Dr Chen');
    await settle();
    expect((props.onSave as jest.Mock).mock.calls).toEqual([[{ clinicName: 'Riverside', vetName: 'Dr Chen' }]]);
  });

  it('closing before the debounce writes first, then closes', async () => {
    const order: string[] = [];
    const { props } = renderSheet({
      kind: 'reason',
      onSave: jest.fn(async () => { order.push('save'); }),
      onClose: jest.fn(() => { order.push('close'); }),
    });
    fireEvent.changeText(screen.getByTestId('visit-field-reason'), 'Recheck');
    await act(async () => {
      fireEvent.press(screen.getByTestId('visit-sheet-scrim', { includeHiddenElements: true }));
    });
    expect(order).toEqual(['save', 'close']);
    expect(props.onSave).toHaveBeenCalledWith({ reason: 'Recheck' });
  });

  it('a failed write keeps the sheet open over the words, and the next close tries again', async () => {
    const onSave = jest.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined);
    const { props } = renderSheet({ kind: 'reason', onSave });
    fireEvent.changeText(screen.getByTestId('visit-field-reason'), 'Recheck');
    await act(async () => {
      fireEvent.press(screen.getByTestId('visit-sheet-scrim', { includeHiddenElements: true }));
    });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('visit-field-reason').props.value).toBe('Recheck');
    await act(async () => {
      fireEvent.press(screen.getByTestId('visit-sheet-scrim', { includeHiddenElements: true }));
    });
    expect(onSave).toHaveBeenLastCalledWith({ reason: 'Recheck' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('closing with nothing typed writes nothing', async () => {
    const { props } = renderSheet({ kind: 'reason' });
    await act(async () => {
      fireEvent.press(screen.getByTestId('visit-sheet-scrim', { includeHiddenElements: true }));
    });
    expect(props.onSave).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('words still queued when the page leaves are written on the way out', async () => {
    const { props, view } = renderSheet({ kind: 'notes' });
    fireEvent.changeText(screen.getByTestId('visit-field-notes'), 'Left ear only');
    await act(async () => {
      view.unmount();
    });
    expect(props.onSave).toHaveBeenCalledWith({ notes: 'Left ear only' });
  });
});

describe('VisitSheet — the date', () => {
  it('is an inline calendar on the visit’s own day, never past today, themed light', () => {
    renderSheet({ kind: 'date' });
    const value = mockPickerProps!.value as Date;
    expect([value.getFullYear(), value.getMonth(), value.getDate()]).toEqual([2026, 8, 16]);
    expect(mockPickerProps!.display).toBe('inline');
    expect(mockPickerProps!.themeVariant).toBe('light');
    expect((mockPickerProps!.maximumDate as Date).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('a tapped day is handed to the host, which decides what it crosses', () => {
    const { props } = renderSheet({ kind: 'date' });
    const day = new Date(2026, 8, 19);
    act(() => {
      (mockPickerProps!.onChange as (e: unknown, d?: Date) => void)({}, day);
    });
    expect(props.onPickDate).toHaveBeenCalledWith(day);
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it('says what moving the date moves, when the host has something to say', () => {
    renderSheet({ kind: 'date', dateNote: 'Moving this date moves where Nyx’s vet report starts.' });
    expect(screen.getByText('Moving this date moves where Nyx’s vet report starts.')).toBeTruthy();
  });

  // CV-02.6: a date that crosses a linked item's start lists those items and asks.
  it('a crossing lists the items with their start and offers the two answers, with no calendar', () => {
    const { props } = renderSheet({
      kind: 'date',
      crossing: {
        newDay: '2026-09-19',
        items: [
          { kind: 'course', id: 'm1', title: 'Prednisolone', startedOn: '2026-09-16' },
          { kind: 'trial', id: 't1', title: 'Royal Canin Selected Protein', startedOn: '2026-09-18' },
        ],
      },
    });
    expect(mockPickerProps).toBeNull();
    expect(screen.getByText('Move this visit to Sep 19?')).toBeTruthy();
    expect(screen.getByLabelText('Prednisolone, started Sep 16')).toBeTruthy();
    expect(screen.getByLabelText('Royal Canin Selected Protein, started Sep 18')).toBeTruthy();
    fireEvent.press(screen.getByText('Keep Sep 16'));
    expect(props.onKeepDate).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByText('Take them off and move the visit'));
    expect(props.onTakeOff).toHaveBeenCalledTimes(1);
    // Asking writes nothing.
    expect(props.onSave).not.toHaveBeenCalled();
    expect(props.onPickDate).not.toHaveBeenCalled();
  });

  it('one item reads in the singular, and says the item itself is left as it is', () => {
    renderSheet({
      kind: 'date',
      crossing: { newDay: '2026-09-19', items: [{ kind: 'course', id: 'm1', title: 'Prednisolone', startedOn: '2026-09-16' }] },
    });
    expect(screen.getByText('Take it off and move the visit')).toBeTruthy();
    expect(screen.getByText(/It stays on Nyx’s record as it is\./)).toBeTruthy();
  });

  it('both answers go quiet while the date write is in flight', () => {
    const { props } = renderSheet({
      kind: 'date',
      dateBusy: true,
      crossing: { newDay: '2026-09-19', items: [{ kind: 'course', id: 'm1', title: 'Prednisolone', startedOn: '2026-09-16' }] },
    });
    fireEvent.press(screen.getByTestId('visit-date-take-off'));
    expect(props.onTakeOff).not.toHaveBeenCalled();
  });
});

describe('VisitSheet — the way out', () => {
  it('Done writes what is typed, then closes', async () => {
    const order: string[] = [];
    renderSheet({
      kind: 'notes',
      onSave: jest.fn(async () => { order.push('save'); }),
      onClose: jest.fn(() => { order.push('close'); }),
    });
    fireEvent.changeText(screen.getByTestId('visit-field-notes'), 'Left ear only');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    });
    expect(order).toEqual(['save', 'close']);
  });

  it('every field and the menu has Done; the crossing question has only its two answers', () => {
    for (const kind of ['menu', 'date', 'where', 'reason', 'notes'] as const) {
      const { view } = renderSheet({ kind });
      expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
      view.unmount();
    }
    renderSheet({
      kind: 'date',
      crossing: { newDay: '2026-09-19', items: [{ kind: 'course', id: 'm1', title: 'Prednisolone', startedOn: '2026-09-16' }] },
    });
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });
});

describe('VisitSheet — ⋯', () => {
  it('holds Share, and no Edit, Delete or pet change (mock A3 before row 10)', () => {
    const { props } = renderSheet({ kind: 'menu' });
    fireEvent.press(screen.getByRole('button', { name: 'Share Nyx’s visit' }));
    expect(props.onShare).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Edit')).toBeNull();
    expect(screen.queryByText(/Delete/)).toBeNull();
    expect(screen.queryByText(/pet/i)).toBeNull();
  });
});
