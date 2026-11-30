import { Alert, Platform } from 'react-native';
import { useSnackbarStore } from '../../store/snackbarStore';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import EditAppointmentScreen from './edit-appointment';
import { composeScheduledAt, type AppointmentDetail } from '../../lib/vetVisits';

// CUL-952 — the screen the ⋯ item has been pointing at nothing for.
//
// The centrepiece is the NO-TIME SENTINEL. A booking with no time given is stored
// as local midnight, and the obvious way to seed this screen's time picker — from
// the raw instant — hands it a real Date at 00:00. Save without touching it and
// `composeScheduledAt` takes its one-minute nudge branch and writes 00:01, so an
// owner who changed the clinic name finds the app has invented a clock time on
// three other surfaces. `decomposeScheduledAt` is what stops that, and the test
// below is the one that would have caught it.

const mockUpdate = jest.fn(async (_id: string, _patch: unknown) => undefined);
const mockCancel = jest.fn(async (_id: string) => undefined);
const mockRestore = jest.fn(async (_id: string) => undefined);
const mockMove = jest.fn(async (_input: unknown) => ({ id: 'appt-2', movedQuestions: 0, stayedQuestions: 0 }));
let mockOnline = true;
jest.mock('../../hooks/useIsOnline', () => ({ useIsOnline: () => mockOnline }));
let mockRow: AppointmentDetail | null = null;
let mockReadThrows = false;

jest.mock('expo-router', () => ({
  Redirect: () => null,
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) },
  useFocusEffect: (cb: () => void | (() => void)) => {
    const { useEffect } = require('react');
    useEffect(() => cb(), []);
  },
  useLocalSearchParams: () => ({ appointment: 'appt-1' }),
}));

jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

jest.mock('../../lib/sync', () => ({
  syncPendingVetAppointments: jest.fn(async () => undefined),
}));

// The platform picker renders a native view with no text, so the min bound is read
// back off the node rather than through a spinner the test cannot see.
jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ onChange, minimumDate }: {
      onChange: (e: unknown, d?: Date) => void;
      minimumDate?: Date;
    }) => <View testID="picker" pickerMin={minimumDate?.toISOString()} pickerPick={onChange} />,
  };
});

jest.mock('../../lib/vetVisits', () => {
  // The real module for everything pure — `decomposeScheduledAt`,
  // `composeScheduledAt` and `removeAppointmentCopy` are the behaviour under test
  // here, and stubbing a pure function would make this suite green over the rule
  // instead of over the code (C-34). Only the READS and WRITES are stubbed.
  const actual = jest.requireActual('../../lib/vetVisits');
  return {
    ...actual,
    // The screen reads through the EDITABLE reader, whose SQL carries
    // LIVE_APPOINTMENT_SQL — so a row with `vet_visit_id` set resolves to null here
    // exactly as it would against the real database.
    readEditableAppointment: jest.fn(async () => {
      if (mockReadThrows) throw new Error('db down');
      return mockRow && mockRow.vet_visit_id === null ? mockRow : null;
    }),
    updateAppointmentDetails: (id: string, patch: unknown) => mockUpdate(id, patch),
    cancelVetAppointment: (id: string) => mockCancel(id),
    restoreVetAppointment: (id: string) => mockRestore(id),
    moveAppointmentToPet: (input: unknown) => mockMove(input),
  };
});

// Mutable so D3's multi-pet line can be driven both ways (CUL-987).
let mockPets: Array<{ id: string; name: string }> = [{ id: 'pet-a', name: 'Nyx' }];
jest.mock('../../store/petStore', () => ({
  usePetStore: (sel: (s: unknown) => unknown) => sel({ pets: mockPets }),
  resolveRecordPetName: (pets: Array<{ id: string; name: string }>, id: string | null) =>
    (id ? pets.find((p) => p.id === id)?.name : null) || 'your pet',
}));

/** A day `n` days out, at local midnight — anchored to now, never a literal (C-29). */
function dayOut(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(0, 0, 0, 0);
  return d;
}

function row(over: Partial<AppointmentDetail> = {}): AppointmentDetail {
  const day = dayOut(42);
  return {
    id: 'appt-1',
    pet_id: 'pet-a',
    scheduled_at: composeScheduledAt(day, new Date(day.getFullYear(), day.getMonth(), day.getDate(), 15, 0)),
    clinic_name: 'Riverside Animal Hospital',
    vet_name: 'Dr. Chen',
    reason: 'recheck',
    questions: null,
    notes_draft: null,
    vet_visit_id: null,
    cancelled_at: null,
    deleted_at: null,
    ...over,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUpdate.mockImplementation(async () => undefined);
  mockCancel.mockImplementation(async () => undefined);
  mockRestore.mockImplementation(async () => undefined);
  mockMove.mockImplementation(async () => ({ id: 'appt-2', movedQuestions: 0, stayedQuestions: 0 }));
  mockOnline = true;
  useSnackbarStore.getState().hide();
  useSnackbarStore.setState({ payload: null });
  mockReadThrows = false;
  mockRow = row();
  mockPets = [{ id: 'pet-a', name: 'Nyx' }];
});

describe('seeding from the record', () => {
  it('names the RECORD’s pet and fills every field from the row', async () => {
    render(<EditAppointmentScreen />);
    expect(await screen.findByText('Change this appointment')).toBeTruthy();
    // CUL-574: from `appt.pet_id`, never the store's active pet.
    expect(screen.getByText('Nyx')).toBeTruthy();
    expect(screen.getByDisplayValue('Riverside Animal Hospital')).toBeTruthy();
    expect(screen.getByDisplayValue('Dr. Chen')).toBeTruthy();
    expect(screen.getByDisplayValue('recheck')).toBeTruthy();
    expect(screen.getByText('3:00 pm')).toBeTruthy();
  });

  it('shows NO time for a booking that was given none', async () => {
    mockRow = row({ scheduled_at: composeScheduledAt(dayOut(42), null) });
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    expect(screen.getByText('Optional')).toBeTruthy();
    // No time means nothing to clear, so the control that undoes nothing is absent
    // rather than disabled (C-7).
    expect(screen.queryByText('Clear')).toBeNull();
  });
});

describe('the time picker’s 9:00 seed is a value on iOS (CUL-984)', () => {
  // iOS draws the time picker as an inline spinner, which fires `onChange` only when
  // its wheel MOVES. On a booking with no time it opened on 9:00 with nothing
  // committed, so opening it and saving kept "no time". Android's picker is a dialog
  // that answers on OK.
  const realOS = Platform.OS;
  afterEach(() => {
    Platform.OS = realOS;
  });

  const NO_TIME = () => composeScheduledAt(dayOut(42), null);
  function nineAm(): string {
    const d = dayOut(42);
    return composeScheduledAt(d, new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0));
  }

  async function saved(): Promise<string> {
    fireEvent.press(screen.getByText('Save changes'));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    return (mockUpdate.mock.calls[0] as [string, { scheduledAt: string }])[1].scheduledAt;
  }

  it('iOS: opening the wheel on a no-time booking and saving keeps the 9:00 it showed', async () => {
    Platform.OS = 'ios';
    mockRow = row({ scheduled_at: NO_TIME() });
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByLabelText('Time, not set'));
    expect(screen.getByText('9:00 am')).toBeTruthy();
    expect(await saved()).toBe(nineAm());
  });

  it('iOS: Clear takes the time AND closes the wheel, so no time is saved', async () => {
    Platform.OS = 'ios';
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByLabelText('Time, 3:00 pm'));
    fireEvent.press(screen.getByLabelText('Clear the time'));
    expect(screen.getByText('Optional')).toBeTruthy();
    expect(screen.queryAllByTestId('picker')).toHaveLength(0);
    expect(await saved()).toBe(NO_TIME());
  });

  it('Android: opening the dialog commits nothing until the dialog answers', async () => {
    Platform.OS = 'android';
    mockRow = row({ scheduled_at: NO_TIME() });
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByLabelText('Time, not set'));
    expect(screen.getByText('Optional')).toBeTruthy();
    expect(await saved()).toBe(NO_TIME());
  });
});

describe('what survives the change', () => {
  it('says nothing at all when the row holds no prep', async () => {
    // A first-time rescheduler has never opened Get ready. Naming questions and
    // notes to her sends her looking for artifacts that do not exist.
    mockRow = row({ questions: null, notes_draft: null });
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    expect(screen.queryByText(/stays? with it/)).toBeNull();
  });

  it('names what she actually prepared, above Save and away from Remove', async () => {
    mockRow = row({
      questions: JSON.stringify([
        { id: 'q1', text: 'The overnight pattern', source: 'owner' },
        { id: 'q2', text: 'The weight', source: 'owner' },
      ]),
      notes_draft: null,
    });
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    expect(screen.getByText('Your 2 questions for this visit stay with it.')).toBeTruthy();
  });
});

describe('saving', () => {
  it('writes the four columns it owns, through the composer', async () => {
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.changeText(screen.getByDisplayValue('Riverside Animal Hospital'), 'Bayside Veterinary');
    fireEvent.press(screen.getByText('Save changes'));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    const [id, patch] = mockUpdate.mock.calls[0] as [string, Record<string, unknown>];
    expect(id).toBe('appt-1');
    expect(patch.clinicName).toBe('Bayside Veterinary');
    expect(patch.vetName).toBe('Dr. Chen');
    expect(patch.reason).toBe('recheck');
    expect(patch.scheduledAt).toBe(mockRow!.scheduled_at);
  });

  it('does NOT invent a clock time on a no-time booking saved untouched', async () => {
    // THE REGRESSION THIS SCREEN COULD MOST EASILY HAVE SHIPPED. Seeding the time
    // picker from the raw instant would round-trip local midnight through
    // `composeScheduledAt`'s nudge branch and write 00:01 — an owner correcting a
    // typo in the clinic name would start seeing "12:01 am" on Home, the Pet-tab
    // card and Get ready, on an appointment they never gave a time for.
    const untouched = composeScheduledAt(dayOut(42), null);
    mockRow = row({ scheduled_at: untouched });
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.changeText(screen.getByDisplayValue('recheck'), 'rescheduled recheck');
    fireEvent.press(screen.getByText('Save changes'));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    const [, patch] = mockUpdate.mock.calls[0] as [string, Record<string, unknown>];
    expect(patch.scheduledAt).toBe(untouched);
  });

  it('says it plainly when the save fails, with no string off the exception', async () => {
    mockUpdate.mockRejectedValueOnce(new Error('PostgREST 42501 permission denied'));
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByText('Save changes'));

    await waitFor(() => expect(spy).toHaveBeenCalled());
    const [title, body] = spy.mock.calls[0];
    expect(title).toBe('That didn’t save');
    // The owner-facing copy guard: a display sink never reads a string off an error.
    expect(`${title} ${body}`).not.toMatch(/42501|PostgREST|permission/);
    spy.mockRestore();
  });
});

describe('the date bound', () => {
  it('floors a live booking at today, so it cannot move into the past', async () => {
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByText(/^\w+day,/));

    const min = new Date(screen.getByTestId('picker').props.pickerMin as string);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    expect(min.getTime()).toBe(today.getTime());
  });

  it('does not RATCHET the floor as the owner picks — the row’s day, not the last pick', async () => {
    // Derived from `fields.day`, the floor moves to whatever was just chosen: on a
    // booking from 7 days ago, picking 3 days ago makes the picker refuse 5 days
    // ago — a legitimate correction, blocked with no explanation, recoverable only
    // by leaving the screen. Found by `code-reviewer`, not by a failing test.
    const original = dayOut(-7);
    mockRow = row({ scheduled_at: composeScheduledAt(original, null) });
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByText(/^\w+day,/));

    // The owner picks a date that is still in the past, then reconsiders.
    const firstPick = dayOut(-3);
    fireEvent(screen.getByTestId('picker'), 'pickerPick', {}, firstPick);

    const min = new Date(screen.getByTestId('picker').props.pickerMin as string);
    // Still the ROW's day. Ratcheted, this would be `firstPick` and the earlier
    // correction would be unreachable.
    expect(min.getTime()).toBe(original.getTime());
  });

  it('floors a PASSED booking at its own day, so the row can still be corrected', async () => {
    // A floor of "today" would refuse to render this row's own current value — and
    // this is the row most likely to be edited, because it sits in *Waiting on you*
    // precisely when the visit moved and nobody told the app.
    const passed = dayOut(-7);
    mockRow = row({ scheduled_at: composeScheduledAt(passed, null) });
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByText(/^\w+day,/));

    const min = new Date(screen.getByTestId('picker').props.pickerMin as string);
    expect(min.getTime()).toBe(passed.getTime());
  });
});

describe('removing (CUL-2823 CV-07.1)', () => {
  it('acts at once: no confirm, one write, leaves, and offers Undo', async () => {
    jest.useFakeTimers();
    try {
      const { router } = require('expo-router');
      const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      render(<EditAppointmentScreen />);
      await screen.findByText('Change this appointment');
      fireEvent.press(screen.getByText('Remove this appointment'));

      await waitFor(() => expect(mockCancel).toHaveBeenCalledWith('appt-1'));
      // C-21: one safety net, the way back; never a confirm as well.
      expect(spy).not.toHaveBeenCalled();
      await waitFor(() => expect(router.back.mock.calls.length + router.replace.mock.calls.length).toBe(1));
      // The bar waits out the pop, then rides over the page underneath.
      expect(useSnackbarStore.getState().visible).toBe(false);
      act(() => {
        jest.advanceTimersByTime(400);
      });
      const { visible, payload } = useSnackbarStore.getState();
      expect(visible).toBe(true);
      // Still ahead of its day: Change's word, never "didn't happen" about a day not yet come.
      expect(payload?.message).toMatch(/^Removed · .+ recheck$/);
      expect(payload?.actionLabel).toBe('Undo');
      expect(mockRestore).not.toHaveBeenCalled();
      spy.mockRestore();
    } finally {
      jest.useRealTimers();
    }
  });

  it('Undo restores that booking', async () => {
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByText('Remove this appointment'));
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    await act(async () => {
      useSnackbarStore.getState().runAction();
    });
    await waitFor(() => expect(mockRestore.mock.calls).toEqual([['appt-1']]));
  });

  it('a double tap cancels once and arms one Undo', async () => {
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    const remove = screen.getByText('Remove this appointment');
    fireEvent.press(remove);
    fireEvent.press(remove);
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    expect(mockCancel).toHaveBeenCalledTimes(1);
  });

  it('a failed remove is said, stays on the screen and offers no Undo', async () => {
    const { router } = require('expo-router');
    mockCancel.mockRejectedValueOnce(new Error('offline'));
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByText('Remove this appointment'));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0][0]).toBe('Couldn’t remove it');
    expect(spy.mock.calls[0][1]).not.toMatch(/offline/);
    expect(router.back).not.toHaveBeenCalled();
    expect(useSnackbarStore.getState().visible).toBe(false);
    // And the control works again: the guard is released on failure.
    fireEvent.press(screen.getByText('Remove this appointment'));
    await waitFor(() => expect(mockCancel).toHaveBeenCalledTimes(2));
    spy.mockRestore();
  });

  it('an Undo that finds the booking already back says nothing', async () => {
    mockRestore.mockRejectedValueOnce(new Error('restore matched no cancelled row'));
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByText('Remove this appointment'));
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    // `mockRow` is still live on the record: *Put it back* got there first.
    await act(async () => {
      useSnackbarStore.getState().runAction();
    });
    await waitFor(() => expect(mockRestore).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('a failed Undo is said, and names where the booking still is', async () => {
    mockRestore.mockRejectedValueOnce(new Error('gone'));
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByText('Remove this appointment'));
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    // Still cancelled on the record, so the editable read finds no live row.
    mockRow = null;
    await act(async () => {
      useSnackbarStore.getState().runAction();
    });
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0]).toEqual(['Couldn’t put it back', 'It is under Didn’t happen on Nyx’s vet page.']);
    spy.mockRestore();
  });
});

describe('the three states below "has a row"', () => {
  it('refuses to edit a booking whose visit has already been logged', async () => {
    // `readAppointmentById` filters deleted and cancelled but NOT `vet_visit_id` —
    // "Take notes" needs a logged booking to keep working. `updateAppointmentDetails`
    // refuses it, so before this the screen rendered a normal editable form whose
    // every Save threw behind "That didn't save · Try that again in a moment": a dead
    // end that reads as transient and never resolves.
    mockRow = row({ vet_visit_id: 'v-logged' });
    render(<EditAppointmentScreen />);
    expect(await screen.findByText('This appointment is no longer on the record.')).toBeTruthy();
    expect(screen.queryByText('Save changes')).toBeNull();
    expect(screen.queryByText('Remove this appointment')).toBeNull();
  });

  it('says so when the row is gone, rather than showing an empty form', async () => {
    // G5 — a screen never shows a row that is no longer in the record.
    // `readAppointmentById` filters cancelled and deleted, so this is what an owner
    // lands in when the booking was resolved on another device.
    mockRow = null;
    render(<EditAppointmentScreen />);
    expect(await screen.findByText('This appointment is no longer on the record.')).toBeTruthy();
    expect(screen.queryByText('Save changes')).toBeNull();
  });

  it('offers a retry when the read FAILED, which is not the same as empty', async () => {
    mockReadThrows = true;
    render(<EditAppointmentScreen />);
    expect(await screen.findByText('This appointment could not be read just now.')).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
    // C-12: a read that has not answered is never an empty record, and a failed one
    // must never be dressed as "no longer on the record".
    expect(screen.queryByText('This appointment is no longer on the record.')).toBeNull();
  });
});

// ── CUL-987 — the edit names what stays, and its one pet ─────────────────────────

describe('the prep note (CUL-987 D2; one fate since CUL-2823)', () => {
  it('tells the SAVE that the prep stays', async () => {
    mockRow = row({ notes_draft: 'Ask about the limp' });
    render(<EditAppointmentScreen />);
    expect(await screen.findByText('Your notes for this visit stay with it.')).toBeTruthy();
  });
});

describe('the multi-pet scope line (CUL-987 D3)', () => {
  it('says it moves this pet’s appointment only, in a two-pet account', async () => {
    mockPets = [{ id: 'pet-a', name: 'Nyx' }, { id: 'pet-b', name: 'Moss' }];
    render(<EditAppointmentScreen />);
    // The RECORD's pet (pet-a), never the other one.
    expect(await screen.findByText('This changes Nyx’s appointment only.')).toBeTruthy();
  });

  it('says nothing in a one-pet account', async () => {
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    expect(screen.queryByText(/appointment only/)).toBeNull();
  });
});

// CUL-2824 (spec §4.5 D5, CV-08) — a booking moves to another of the account's pets.
describe('the Who row and the move (CV-08)', () => {
  const { router } = jest.requireMock('expo-router') as { router: { back: jest.Mock } };
  const QUESTIONS = JSON.stringify([
    { id: 'q1', text: 'Is the ear still inflamed?', source: 'owner' },
    { id: 'q2', text: 'Can we stop the drops?', source: 'owner' },
    { id: 'r1', text: 'Vomited 3 times since Nov 1', source: 'record', source_ref: 'finding:1' },
  ]);

  it('CV-08.1: a one-pet account has no Who row', async () => {
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    expect(screen.queryByText('Who')).toBeNull();
    expect(screen.queryByTestId('appointment-who')).toBeNull();
    expect(screen.queryByTestId('move-pet-sheet')).toBeNull();
  });

  it('CV-08.1: a logged booking never reaches the row (the screen shows it is gone)', async () => {
    mockPets = [{ id: 'pet-a', name: 'Nyx' }, { id: 'pet-b', name: 'Miso' }];
    mockRow = row({ vet_visit_id: 'visit-1' });
    render(<EditAppointmentScreen />);
    expect(await screen.findByText('This appointment is no longer on the record.')).toBeTruthy();
    expect(screen.queryByTestId('appointment-who')).toBeNull();
  });

  it('two pets: the row names the RECORD’s pet, and the sheet says what moves and what stays', async () => {
    mockPets = [{ id: 'pet-b', name: 'Miso' }, { id: 'pet-a', name: 'Nyx' }];
    mockRow = row({ questions: QUESTIONS, notes_draft: 'Left ear.' });
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    const who = screen.getByTestId('appointment-who');
    expect(who.props.accessibilityLabel).toBe('Nyx. Move this appointment to another pet');
    // Closed until asked for: one Modal at most, and none at rest (CUL-662).
    expect(screen.queryByTestId('move-pet-sheet')).toBeNull();

    const form = screen.getByTestId('appointment-edit-scroll');
    expect(form.props.importantForAccessibility).toBe('auto');
    fireEvent.press(who);
    // The form behind the open sheet is out of a screen reader's reach (C-14).
    expect(screen.getByTestId('appointment-edit-scroll', { includeHiddenElements: true }).props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screen.getByText('Move this appointment to Miso?')).toBeTruthy();
    expect(screen.getByText('Your 2 questions and your notes move with it.')).toBeTruthy();
    expect(screen.getByText('1 row that came from Nyx’s record stays behind, because it is about Nyx.')).toBeTruthy();
    expect(mockMove).not.toHaveBeenCalled();
  });

  it('confirming saves what is on screen, moves it under the account’s pets, leaves, and says where it went', async () => {
    mockPets = [{ id: 'pet-a', name: 'Nyx' }, { id: 'pet-b', name: 'Miso' }];
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.changeText(screen.getByDisplayValue('recheck'), 'ear recheck');
    fireEvent.press(screen.getByTestId('appointment-who'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('move-pet-confirm'));
    });
    await waitFor(() => expect(mockMove).toHaveBeenCalledTimes(1));
    // The typed reason rides the move itself; nothing is saved ahead of it, so a failed
    // move leaves the booking as it was last saved.
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockMove).toHaveBeenCalledWith({
      appointmentId: 'appt-1',
      targetPetId: 'pet-b',
      accountPetIds: ['pet-a', 'pet-b'],
      details: expect.objectContaining({
        reason: 'ear recheck',
        clinicName: 'Riverside Animal Hospital',
        scheduledAt: mockRow!.scheduled_at,
      }),
    });
    expect(router.back).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(useSnackbarStore.getState().payload).toMatchObject({ message: 'Moved to Miso’s vet page' }),
    );
    // The sheet was the one confirm: no Undo beside it (C-21).
    expect(useSnackbarStore.getState().payload?.actionLabel).toBeUndefined();
  });

  it('a failed move keeps the screen and the sheet, says where the booking still is, and offers the retry', async () => {
    mockPets = [{ id: 'pet-a', name: 'Nyx' }, { id: 'pet-b', name: 'Miso' }];
    mockMove.mockRejectedValueOnce(new Error('db down'));
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByTestId('appointment-who'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('move-pet-confirm'));
    });
    expect(await screen.findByText('That didn’t move. The appointment is still Nyx’s.')).toBeTruthy();
    expect(screen.queryByText(/db down/)).toBeNull();
    expect(router.back).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(useSnackbarStore.getState().payload).toBeNull();

    await act(async () => {
      fireEvent.press(screen.getByText('Try again'));
    });
    await waitFor(() => expect(mockMove).toHaveBeenCalledTimes(2));
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('offline: the sheet says the move saves on this phone', async () => {
    mockOnline = false;
    mockPets = [{ id: 'pet-a', name: 'Nyx' }, { id: 'pet-b', name: 'Miso' }];
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByTestId('appointment-who'));
    expect(screen.getByTestId('move-pet-offline')).toBeTruthy();
  });

  it('three pets: the sheet asks which, never offers the booking’s own pet, and moves to the one picked', async () => {
    mockPets = [{ id: 'pet-a', name: 'Nyx' }, { id: 'pet-b', name: 'Miso' }, { id: 'pet-c', name: 'Pip' }];
    render(<EditAppointmentScreen />);
    await screen.findByText('Change this appointment');
    fireEvent.press(screen.getByTestId('appointment-who'));
    expect(screen.getByText('Whose appointment is this?')).toBeTruthy();
    expect(screen.queryByTestId('move-pet-option-pet-a')).toBeNull();
    expect(screen.queryByTestId('move-pet-confirm')).toBeNull();
    fireEvent.press(screen.getByTestId('move-pet-option-pet-c'));
    expect(screen.getByText('Move this appointment to Pip?')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('move-pet-confirm'));
    });
    await waitFor(() => expect(mockMove).toHaveBeenCalledWith(expect.objectContaining({ targetPetId: 'pet-c' })));
  });
});
