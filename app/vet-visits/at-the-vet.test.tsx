import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AtTheVetScreen from './at-the-vet';
import { NotesDraftRefused, type AppointmentDetail, type AppointmentQuestion } from '../../lib/vetVisits';
import { useSnackbarStore } from '../../store/snackbarStore';

// CUL-902 VV-4 — "At the vet" (mock C1), §7 AC 6's client half.
//
// The model half — that the draft and the tick are on DISK — is
// `lib/vetVisitWrites.test.ts`. What is left here is the wiring an owner in an exam
// room actually depends on: that typing reaches the write at all, that it does so
// without one round trip per keystroke, and that leaving the screen does not strand
// whatever the debounce is still holding.

const mockSaveDraft = jest.fn(async (_id: string, _draft: string) => undefined);
// The question writers (row 04, CUL-2818). Each returns the list the record now holds, built
// off `mockList`, as the real ones do; `lib/visitQuestionWrites.test.ts` drives the real ones
// against a database.
type Owner = { appointmentId: string } | { visitId: string };
let mockList: AppointmentQuestion[] = [];
const mockSetAsked = jest.fn(async (_o: Owner, id: string, asked: boolean): Promise<AppointmentQuestion[]> => {
  mockList = mockList.map((q) => (q.id === id ? { ...q, asked_at: asked ? 'T' : null } : q));
  return mockList;
});
const mockAnswer = jest.fn(async (_o: Owner, id: string, answer: string): Promise<AppointmentQuestion[]> => {
  mockList = mockList.map((q) => (q.id === id ? { ...q, answer } : q));
  return mockList;
});
const mockReword = jest.fn(async (_o: Owner, id: string, text: string): Promise<AppointmentQuestion[]> => {
  mockList = mockList.map((q) => (q.id === id ? { ...q, text } : q));
  return mockList;
});
const mockAdd = jest.fn(async (_o: Owner, text: string): Promise<AppointmentQuestion[]> => {
  mockList = [...mockList, { id: `new-${mockList.length}`, text, source: 'owner', source_ref: null, asked_at: null }];
  return mockList;
});
const mockRemove = jest.fn(async (_o: Owner, id: string) => {
  const index = mockList.findIndex((q) => q.id === id);
  const removed = { question: mockList[index], index };
  mockList = mockList.filter((q) => q.id !== id);
  return { questions: mockList, removed };
});
const mockRestore = jest.fn(async (_o: Owner, removed: { question: AppointmentQuestion; index: number }) => {
  mockList = [...mockList.slice(0, removed.index), removed.question, ...mockList.slice(removed.index)];
  return mockList;
});
jest.mock('../../lib/visitQuestionWrites', () => {
  const actual = jest.requireActual('../../lib/visitQuestionWrites');
  return {
    ...actual,
    setQuestionAskedAt: (o: Owner, id: string, asked: boolean) => mockSetAsked(o, id, asked),
    setQuestionAnswer: (o: Owner, id: string, answer: string) => mockAnswer(o, id, answer),
    rewordQuestion: (o: Owner, id: string, text: string) => mockReword(o, id, text),
    addQuestion: (o: Owner, text: string) => mockAdd(o, text),
    removeQuestion: (o: Owner, id: string) => mockRemove(o, id),
    restoreQuestion: (o: Owner, removed: { question: AppointmentQuestion; index: number }) => mockRestore(o, removed),
  };
});
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null }));
let mockAppointment: AppointmentDetail | null = null;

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
jest.mock('../../lib/visitPaperwork', () => ({
  captureVisitPaperwork: jest.fn(async () => ({ groupId: 'group-1', skipped: null })),
  readPaperworkFor: jest.fn(async () => []),
  rememberPaperwork: jest.fn(async () => undefined),
}));

jest.mock('../../lib/vetVisits', () => {
  const actual = jest.requireActual('../../lib/vetVisits');
  return {
    ...actual,
    readAppointmentById: jest.fn(async () => mockAppointment),
    saveNotesDraft: (id: string, draft: string) => mockSaveDraft(id, draft),
  };
});

// EN-9 (PR-35): Home's concerns. Empty by default, which is the flag-off case (no care state
// written), so every test above this block renders exactly the pre-PR-35 screen.
let mockConcerns: Array<{ sign: string; title: string; state: string }> | null = [];
const mockSetTick = jest.fn(async (_a: string, _s: string, _t: boolean) => new Set<string>());
jest.mock('../../lib/careVisitConcerns', () => ({
  readHomeConcerns: jest.fn(async () => mockConcerns),
  readCareVisitTicks: jest.fn(async () => new Set<string>()),
  setCareVisitTick: (a: string, s: string, t: boolean) => mockSetTick(a, s, t),
}));

const PET = { id: 'pet-a', name: 'Nyx', species: 'dog' };
jest.mock('../../store/petStore', () => ({
  usePetStore: (sel: (s: unknown) => unknown) => sel({ pets: [PET], activePet: PET }),
  resolveRecordPetName: (pets: Array<{ id: string; name: string }>, id: string | null) =>
    (id ? pets.find((p) => p.id === id)?.name : null) || 'your pet',
}));

function appointment(over: Partial<AppointmentDetail> = {}): AppointmentDetail {
  return {
    id: 'appt-1',
    pet_id: 'pet-a',
    // Built from LOCAL components, never a UTC literal — the CI matrix runs this at
    // UTC+14, UTC+12:45 and UTC−10 (C-29).
    scheduled_at: new Date(2026, 8, 16, 15, 0).toISOString(),
    clinic_name: 'Riverside Animal Hospital',
    vet_name: 'Dr. Chen',
    reason: 'recheck',
    notes_draft: null,
    questions: null,
    vet_visit_id: null,
    cancelled_at: null,
    deleted_at: null,
    ...over,
  };
}

const LIST: AppointmentQuestion[] = [
  { id: 'q1', text: 'The overnight pattern', source: 'record', source_ref: null, asked_at: null },
  { id: 'q2', text: 'Which ear was it last time?', source: 'owner', source_ref: null, asked_at: null },
];
const QUESTIONS = JSON.stringify(LIST);
const OWNER = { appointmentId: 'appt-1' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockSaveDraft.mockImplementation(async () => undefined);
  mockAppointment = appointment();
  mockList = LIST;
  useSnackbarStore.getState().hide();
});

afterEach(() => {
  jest.useRealTimers();
});

const field = () => screen.getByLabelText('Notes for Nyx’s visit');

describe('the draft autosave (AC 6)', () => {
  it('writes what was typed, once the keystrokes settle', async () => {
    render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });

    fireEvent.changeText(field(), 'Likely still the food.');
    // Nothing yet: a write per keystroke is forty writes for one sentence.
    expect(mockSaveDraft).not.toHaveBeenCalled();

    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(mockSaveDraft).toHaveBeenCalledWith('appt-1', 'Likely still the food.');
  });

  it('coalesces a burst into ONE write carrying the LATEST text', async () => {
    render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });

    fireEvent.changeText(field(), 'Like');
    fireEvent.changeText(field(), 'Likely');
    fireEvent.changeText(field(), 'Likely still the food.');
    await act(async () => { jest.advanceTimersByTime(1000); });

    // The timer must read the ref, not the text it closed over when it was
    // scheduled — otherwise the row ends up holding a prefix of the sentence.
    expect(mockSaveDraft).toHaveBeenCalledTimes(1);
    expect(mockSaveDraft).toHaveBeenCalledWith('appt-1', 'Likely still the food.');
  });

  it('FLUSHES on the way out, so backing out mid-sentence costs nothing', async () => {
    const { unmount } = render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });

    fireEvent.changeText(field(), 'half a sentence');
    // No timer advance — the debounce is still holding it.
    expect(mockSaveDraft).not.toHaveBeenCalled();

    await act(async () => { unmount(); });
    expect(mockSaveDraft).toHaveBeenCalledWith('appt-1', 'half a sentence');
  });

  it('seeds from the row, and a re-focus never overwrites what has been typed since', async () => {
    mockAppointment = appointment({ notes_draft: 'from the room' });
    const { rerender } = render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });
    expect(field().props.value).toBe('from the room');

    fireEvent.changeText(field(), 'from the room, plus more');
    await act(async () => {
      rerender(<AtTheVetScreen />);
      jest.advanceTimersByTime(0);
    });
    // The focus effect re-reads the row on every focus, and the row still holds the
    // pre-debounce text. Re-seeding from it would delete the owner's last sentence
    // in front of them.
    expect(field().props.value).toBe('from the room, plus more');
  });

  it('says plainly that the field is saving, rather than flashing a per-keystroke tick', async () => {
    render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });
    expect(screen.getByText(/Saved as you type/)).toBeTruthy();
  });
});

const tick = (text: string) => screen.getByRole('checkbox', { name: `Asked: ${text}` });

describe('the question ticks (AC 6; CV-04.1 on the Today face)', () => {
  it('ticks optimistically and reconciles from the write’s own return', async () => {
    mockAppointment = appointment({ questions: QUESTIONS });
    render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });

    expect(tick('The overnight pattern').props.accessibilityState.checked).toBe(false);

    await act(async () => { fireEvent.press(tick('The overnight pattern')); });
    await waitFor(() => expect(tick('The overnight pattern').props.accessibilityState.checked).toBe(true));
    // One write, keyed on the BOOKING.
    expect(mockSetAsked).toHaveBeenCalledTimes(1);
    expect(mockSetAsked).toHaveBeenCalledWith(OWNER, 'q1', true);
  });

  it('ROLLS BACK when the write fails — an optimistic paint over a failed write is a record that lies', async () => {
    mockAppointment = appointment({ questions: QUESTIONS });
    mockSetAsked.mockRejectedValueOnce(new Error('no row'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });

    await act(async () => { fireEvent.press(tick('The overnight pattern')); });
    await waitFor(() => expect(tick('The overnight pattern').props.accessibilityState.checked).toBe(false));
    expect(alert).toHaveBeenCalledWith('That didn’t save', 'Try that again in a moment.');
  });

  it('with none prepared there is no heading and no line saying so, only the way to add one', async () => {
    render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });
    // Not an empty list with a heading: a section that exists only to say it is empty
    // is chrome in a room where the owner is holding an animal.
    expect(screen.queryByText('Your questions')).toBeNull();
    expect(screen.getByLabelText('Add — Add a question')).toBeTruthy();
  });
});

describe('a question is corrected on the Today face (CV-04)', () => {
  async function open() {
    mockAppointment = appointment({ questions: QUESTIONS });
    render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });
    fireEvent.press(screen.getByTestId('at-the-vet-question-q2-open'));
  }

  it('the row opens the sheet with the answer and the asked switch, and the answer saves as typed', async () => {
    await open();
    expect(screen.getByTestId('question-sheet')).toBeTruthy();
    expect(screen.getByTestId('question-field-text').props.value).toBe('Which ear was it last time?');
    expect(screen.getByRole('switch', { name: 'Asked at the visit' })).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('question-field-answer'), 'The left one.');
    await act(async () => { jest.advanceTimersByTime(400); });
    expect(mockAnswer).toHaveBeenCalledWith(OWNER, 'q2', 'The left one.');
    // The list under the sheet is the list the write returned.
    await act(async () => { fireEvent.press(screen.getByTestId('question-done')); });
    expect(screen.queryByTestId('question-sheet')).toBeNull();
    expect(screen.getByTestId('at-the-vet-question-q2-sub').props.children).toBe('The left one.');
  });

  it('a row the record raised has a tick and no sheet', async () => {
    await open();
    expect(screen.queryByTestId('at-the-vet-question-q1-open', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('at-the-vet-question-q1-tick', { includeHiddenElements: true })).toBeTruthy();
  });

  it('Remove acts at once with no confirm, and the snackbar’s Undo puts it back (CV-04.2)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await open();
    await act(async () => { fireEvent.press(screen.getByTestId('question-remove')); });
    await act(async () => { jest.advanceTimersByTime(400); });

    expect(alert).not.toHaveBeenCalled();
    expect(mockRemove).toHaveBeenCalledWith(OWNER, 'q2');
    expect(screen.queryByTestId('question-sheet')).toBeNull();
    expect(screen.queryByTestId('at-the-vet-question-q2')).toBeNull();
    const { visible, payload } = useSnackbarStore.getState();
    expect(visible).toBe(true);
    expect(payload).toMatchObject({ message: 'That question is off the list.', actionLabel: 'Undo' });

    await act(async () => { useSnackbarStore.getState().runAction(); });
    expect(mockRestore).toHaveBeenCalledWith(OWNER, { question: LIST[1], index: 1 });
    await waitFor(() => expect(screen.getByTestId('at-the-vet-question-q2')).toBeTruthy());
  });

  it('Add a question is offered in the room and writes to the booking (CV-04.3, the audit’s B6)', async () => {
    mockAppointment = appointment({ questions: QUESTIONS });
    render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });
    fireEvent.press(screen.getByLabelText('Add — Add a question'));
    fireEvent.changeText(screen.getByTestId('add-question-field'), 'Is the cough related?');
    await act(async () => { fireEvent.press(screen.getByText('Save the question')); });
    expect(mockAdd).toHaveBeenCalledWith(OWNER, 'Is the cough related?');
    await waitFor(() => expect(screen.getByText('Is the cough related?')).toBeTruthy());
  });
});

describe('the draft on a booking that can no longer hold one (CV-04.4)', () => {
  it.each([
    ['logged', 'This visit is already saved'],
    ['cancelled', 'This appointment was marked as not happening'],
  ] as const)('a %s booking: the owner is told where the words belong, once', async (reason, title) => {
    mockSaveDraft.mockImplementation(async () => {
      throw new NotesDraftRefused(reason, reason === 'logged' ? 'v1' : null);
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });

    fireEvent.changeText(field(), 'typed on a stale screen');
    await act(async () => { jest.advanceTimersByTime(600); });
    fireEvent.changeText(field(), 'typed on a stale screen, twice');
    await act(async () => { jest.advanceTimersByTime(600); });

    expect(mockSaveDraft).toHaveBeenCalledTimes(2);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toBe(title);
    expect(alert.mock.calls[0][1]).toMatch(/isn’t saving/);
  });
});

describe('the paperwork door', () => {
  it('captures under the APPOINTMENT’s pet, and remembers the group for the save', async () => {
    render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Photograph the paperwork for Nyx'));
    });

    const { captureVisitPaperwork, rememberPaperwork } = jest.requireMock('../../lib/visitPaperwork');
    await waitFor(() => expect(captureVisitPaperwork).toHaveBeenCalledWith('pet-a'));
    // The pointer is what lets the D1 save link a photo taken before the visit row
    // existed. Losing it costs the link, never the document.
    await waitFor(() => expect(rememberPaperwork).toHaveBeenCalledWith('appt-1', 'group-1'));
  });
});

describe('the finish door is gated, and the notes are not (CUL-966)', () => {
  // ANCHORED TO `Date.now()`, NEVER AN ABSOLUTE DATE. The gate is judged against the
  // real clock, so a fixture pinned to a literal would pass or fail by calendar
  // drift rather than by a change to the code (C-29, the time axis).
  function daysFromNow(n: number): string {
    const d = new Date();
    d.setDate(d.getDate() + n);
    d.setHours(15, 0, 0, 0);
    return d.toISOString();
  }

  async function mount(scheduledAt: string) {
    mockAppointment = appointment({ scheduled_at: scheduledAt });
    render(<AtTheVetScreen />);
    await act(async () => { jest.advanceTimersByTime(0); });
  }

  it('offers no finish door on a visit that has not happened yet', async () => {
    // "Done" routes to "How did it go?", whose save marks the booking attended and
    // moves the vet report's window with no way back before VV-6's delete. Opening
    // the notes six weeks early must not put that one tap away. The control is
    // ABSENT rather than `disabled`: before the visit no finish control exists, and
    // `disabled` would claim one does (C-7).
    await mount(daysFromNow(42));
    expect(screen.queryByText('Finish Nyx’s visit')).toBeNull();
  });

  it('offers the finish door on the day', async () => {
    await mount(daysFromNow(0));
    expect(screen.getByText('Finish Nyx’s visit')).toBeTruthy();
  });

  it('still offers it once the day has passed — the visit is unlogged, not gone', async () => {
    // The list's *Waiting on you* bucket reaches the notes now too, and an owner
    // there has a visit to finish. `isToday` would have been the wrong predicate.
    await mount(daysFromNow(-3));
    expect(screen.getByText('Finish Nyx’s visit')).toBeTruthy();
  });

  it('is a labelled row in the body, not a header word (R8·7, CUL-2760)', async () => {
    await mount(daysFromNow(0));
    expect(screen.queryByText('Done')).toBeNull();
    // Announced by its visible words, as a button (C-7: never a label that differs).
    const row = screen.getByRole('button', { name: 'Finish Nyx’s visit' });
    expect(row).toBeTruthy();
  });

  it('flushes the draft, then opens How did it go? carrying the appointment', async () => {
    const { router } = jest.requireMock('expo-router');
    await mount(daysFromNow(0));
    fireEvent.changeText(field(), 'Ear still red');
    await act(async () => {
      fireEvent.press(screen.getByText('Finish Nyx’s visit'));
    });
    expect(mockSaveDraft).toHaveBeenCalledWith('appt-1', 'Ear still red');
    expect(router.replace).toHaveBeenCalledWith('/vet-visits/after?appointment=appt-1');
  });

  it('takes notes at any distance — the field is the point', async () => {
    await mount(daysFromNow(42));
    fireEvent.changeText(field(), 'Ask about the limp');
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(mockSaveDraft).toHaveBeenCalledWith('appt-1', 'Ask about the limp');
  });
});


describe('What Home is raising (EN-9, Engines v3 PR-35)', () => {
  afterEach(() => {
    mockConcerns = [];
    mockSetTick.mockClear();
  });

  it('draws no section when Home raises nothing with a care state (flag off)', async () => {
    mockAppointment = appointment();
    render(<AtTheVetScreen />);
    await waitFor(() => expect(screen.getByText('Photograph the paperwork')).toBeTruthy());
    expect(screen.queryByTestId('at-the-vet-concerns')).toBeNull();
  });

  it('ticks a concern in the room, which writes nothing to the record', async () => {
    mockAppointment = appointment();
    mockConcerns = [{ sign: 'vomit', title: 'Vomiting in 5 of the last 8 weeks', state: 'raised' }];
    render(<AtTheVetScreen />);
    const row = await screen.findByTestId('at-the-vet-concern-vomit');
    expect(row.props.accessibilityState).toEqual({ checked: false });
    fireEvent.press(row);
    expect(screen.getByTestId('at-the-vet-concern-vomit').props.accessibilityState).toEqual({ checked: true });
    expect(mockSetTick).toHaveBeenCalledWith('appt-1', 'vomit', true);
    expect(mockSetAsked).not.toHaveBeenCalled();
  });
});
