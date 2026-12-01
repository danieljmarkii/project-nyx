import { Alert, Modal } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { AppointmentQuestion, VetVisitDetail } from '../../lib/vetVisits';
import { SEP_16_QUESTIONS, SEP_16_VISIT_ID, sep16Visit } from '../../components/vetvisits/visitPageFixture';
import { useSnackbarStore } from '../../store/snackbarStore';

// Correct the visit row 04 (CUL-2818; spec §4.5 CV-04): the Visited face's question wiring,
// on the Sep 16 fixture and on a visit with no booking. The row and the sheet are drawn by
// `QuestionRow.test.tsx` and `QuestionSheet.test.tsx`; the writes and which column they land
// in are `lib/visitQuestionWrites.test.ts`. What is left here is that the page asks for each
// write under the VISIT's id, paints the list the write returned, and hosts one Modal.

// The trial setup opens here only after *Switched* on the day (row 11); its picker pulls in storage.
jest.mock('../../components/profile/StartTrialModal', () => ({ StartTrialModal: () => null }));
// This suite's subject is a saved visit. An id no visit answers goes on to the booking read
// (row 11), stood in for here by the answer "no booking either"; `[id].today.test.tsx`
// drives the real one.
jest.mock('../../components/vetvisits/TodayVisit', () => ({
  TodayVisit: ({ renderState }: { renderState: (state: 'missing', retry: () => void) => unknown }) =>
    renderState('missing', () => undefined),
}));
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) },
  useFocusEffect: (cb: () => void | (() => void)) => {
    const { useEffect } = require('react');
    useEffect(() => cb(), []);
  },
  useLocalSearchParams: () => ({ id: 'visit-sep-16' }),
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null }));
jest.mock('../../hooks/useVetContacts', () => ({ useVetContactsOn: () => false }));
jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: () => null }));

// The record's pet is Nyx; the ACTIVE pet is Miso, so a write taken off the active pet shows.
const PETS = [
  { id: 'pet-nyx', name: 'Nyx', species: 'cat' },
  { id: 'pet-miso', name: 'Miso', species: 'cat' },
];
jest.mock('../../store/petStore', () => ({
  usePetStore: (sel: (s: unknown) => unknown) => sel({ pets: PETS, activePet: PETS[1] }),
  resolveRecordPetName: (pets: Array<{ id: string; name: string }>, id: string | null | undefined) =>
    (id ? pets.find((p) => p.id === id)?.name : null) || 'your pet',
}));

const mockSyncVisits = jest.fn(() => Promise.resolve());
const mockSyncAppointments = jest.fn(() => Promise.resolve());
// The page's link sheets (row 05) reach Vet Files' modules, which import the client.
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/sync', () => ({
  syncPendingVetVisits: () => mockSyncVisits(),
  syncPendingVetAppointments: () => mockSyncAppointments(),
  syncPendingMedications: jest.fn(() => Promise.resolve()),
  syncPendingDietTrials: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../components/vetvisits/VisitReports', () => ({ VisitReports: () => null }));
jest.mock('../../lib/visitPaperwork', () => ({ captureVisitResults: jest.fn() }));
jest.mock('../../lib/vetDocumentCapture', () => ({ isDocumentPickerAvailable: () => true }));
jest.mock('../../lib/dietTrialFacts', () => ({ readTrialScreenTrialId: jest.fn(async () => null) }));
jest.mock('../../lib/careAnswers', () => ({
  CareAnswerRefused: class CareAnswerRefused extends Error {},
  pushCareAnswers: jest.fn(async () => undefined),
  readVisitCareAnswerRows: jest.fn(async () => []),
  restoreCareAnswer: jest.fn(),
  retractVisitSignAnswers: jest.fn(async () => 0),
}));

let mockDetail: VetVisitDetail | null = null;
jest.mock('../../lib/vetVisits', () => {
  const actual = jest.requireActual('../../lib/vetVisits');
  return {
    ...actual,
    readVetVisitDetail: jest.fn(async () => mockDetail),
    readAppointmentForVisit: jest.fn(async () => null),
    readRecheckBooking: jest.fn(async () => null),
    readVisitConsequence: jest.fn(async () => ({ isLatest: false, dayRelation: 'before_today' })),
  };
});

// The writers, standing in over one list as the real ones stand over one column.
type Owner = { appointmentId: string } | { visitId: string };
type Removed = { question: AppointmentQuestion; index: number };
let mockList: AppointmentQuestion[] = [];
const mockPatch = (id: string, patch: Partial<AppointmentQuestion>) => {
  mockList = mockList.map((q) => (q.id === id ? { ...q, ...patch } : q));
  return mockList;
};
const mockSetAsked = jest.fn(async (_o: Owner, id: string, asked: boolean) => mockPatch(id, { asked_at: asked ? 'T' : null }));
const mockAnswer = jest.fn(async (_o: Owner, id: string, answer: string) => mockPatch(id, { answer }));
const mockReword = jest.fn(async (_o: Owner, id: string, text: string) => mockPatch(id, { text }));
const mockAdd = jest.fn(async (_o: Owner, text: string) => {
  mockList = [...mockList, { id: `new-${mockList.length}`, text, source: 'owner', source_ref: null, asked_at: null }];
  return mockList;
});
const mockRemove = jest.fn(async (_o: Owner, id: string) => {
  const index = mockList.findIndex((q) => q.id === id);
  const removed = { question: mockList[index], index };
  mockList = mockList.filter((q) => q.id !== id);
  return { questions: mockList, removed };
});
const mockRestore = jest.fn(async (_o: Owner, removed: Removed) => {
  mockList = [...mockList.slice(0, removed.index), removed.question, ...mockList.slice(removed.index)];
  return mockList;
});
const mockReadQuestions = jest.fn(async (_o: Owner) => mockList);
jest.mock('../../lib/visitQuestionWrites', () => {
  const actual = jest.requireActual('../../lib/visitQuestionWrites');
  return {
    ...actual,
    readQuestions: (o: Owner) => mockReadQuestions(o),
    setQuestionAskedAt: (o: Owner, id: string, asked: boolean) => mockSetAsked(o, id, asked),
    setQuestionAnswer: (o: Owner, id: string, answer: string) => mockAnswer(o, id, answer),
    rewordQuestion: (o: Owner, id: string, text: string) => mockReword(o, id, text),
    addQuestion: (o: Owner, text: string) => mockAdd(o, text),
    removeQuestion: (o: Owner, id: string) => mockRemove(o, id),
    restoreQuestion: (o: Owner, removed: Removed) => mockRestore(o, removed),
  };
});

import VetVisitScreen from './[id]';

const OWNER = { visitId: SEP_16_VISIT_ID };

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockDetail = sep16Visit();
  mockList = mockDetail.questions;
  useSnackbarStore.getState().hide();
});
afterEach(() => jest.useRealTimers());

async function renderVisit() {
  const view = render(<VetVisitScreen />);
  await act(async () => { jest.advanceTimersByTime(0); });
  await waitFor(() => expect(screen.getByTestId('visit-page')).toBeTruthy());
  return view;
}

describe('the tick (CV-04.1)', () => {
  it('un-ticks in one write under the visit’s id, and the label recounts from the write’s return', async () => {
    await renderVisit();
    expect(screen.getByText('Raised · 2 of 2')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('checkbox', { name: `Asked: ${SEP_16_QUESTIONS[1]}` }));
    });
    expect(mockSetAsked).toHaveBeenCalledTimes(1);
    expect(mockSetAsked).toHaveBeenCalledWith(OWNER, 'q2', false);
    await waitFor(() => expect(screen.getByText('Raised · 1 of 2')).toBeTruthy());
    // Either column may be the home, so both queues are kicked.
    expect(mockSyncVisits).toHaveBeenCalled();
    expect(mockSyncAppointments).toHaveBeenCalled();
  });

  it('a failed tick goes back to what the record holds, and is said', async () => {
    mockSetAsked.mockRejectedValueOnce(new Error('disk'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderVisit();
    await act(async () => {
      fireEvent.press(screen.getByRole('checkbox', { name: `Asked: ${SEP_16_QUESTIONS[0]}` }));
    });
    await waitFor(() => expect(screen.getByText('Raised · 2 of 2')).toBeTruthy());
    expect(alert).toHaveBeenCalledWith('That didn’t save', 'Try that again in a moment.');
  });
});

describe('two ticks in a row, the first failing (code review, 2026-11-30)', () => {
  it('the roll back is the RECORD, so the second tick that landed stays', async () => {
    // Tap q1 (its write will fail, slowly), then q2 (lands at once).
    let failFirst: (e: Error) => void = () => undefined;
    mockSetAsked.mockImplementationOnce(() => new Promise((_res, rej) => { failFirst = rej; }));
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderVisit();

    fireEvent.press(screen.getByRole('checkbox', { name: `Asked: ${SEP_16_QUESTIONS[0]}` }));
    await act(async () => {
      fireEvent.press(screen.getByRole('checkbox', { name: `Asked: ${SEP_16_QUESTIONS[1]}` }));
    });
    // The second write has landed and painted the list it returned.
    expect(mockSetAsked).toHaveBeenCalledTimes(2);

    await act(async () => { failFirst(new Error('disk')); });
    // The record: q1 still asked (its un-tick never landed), q2 un-ticked (it did).
    await waitFor(() => expect(screen.getByText('Raised · 1 of 2')).toBeTruthy());
    expect(screen.getByRole('checkbox', { name: `Asked: ${SEP_16_QUESTIONS[0]}` }).props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole('checkbox', { name: `Asked: ${SEP_16_QUESTIONS[1]}` }).props.accessibilityState.checked).toBe(false);
    expect(mockReadQuestions).toHaveBeenCalledWith(OWNER);
  });
});

describe('the question’s sheet (CV-04.1, CV-04.7)', () => {
  it('opens in the page’s ONE Modal, on the question tapped, with all four corrections', async () => {
    const view = await renderVisit();
    fireEvent.press(screen.getByTestId('visit-question-q1-open'));
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    expect(screen.getByTestId('visit-sheet-question').props.accessibilityViewIsModal).toBe(true);
    expect(screen.getByTestId('question-field-text').props.value).toBe(SEP_16_QUESTIONS[0]);
    expect(screen.getByTestId('question-field-answer')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Asked at the visit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove this question' })).toBeTruthy();
  });

  it('the vet answered by phone the next day: the answer saves as typed and shows under the question', async () => {
    await renderVisit();
    fireEvent.press(screen.getByTestId('visit-question-q2-open'));
    fireEvent.changeText(screen.getByTestId('question-field-answer'), 'The left one, twice.');
    await act(async () => { jest.advanceTimersByTime(400); });
    expect(mockAnswer).toHaveBeenCalledWith(OWNER, 'q2', 'The left one, twice.');

    await act(async () => { fireEvent.press(screen.getByTestId('question-done')); });
    expect(screen.queryByTestId('visit-sheet-question')).toBeNull();
    expect(screen.getByTestId('visit-question-q2-sub').props.children).toBe('The left one, twice.');
  });

  it('rewording writes under the visit’s id and the row shows the new words', async () => {
    await renderVisit();
    fireEvent.press(screen.getByTestId('visit-question-q1-open'));
    fireEvent.changeText(screen.getByTestId('question-field-text'), 'Is the trial worth continuing?');
    await act(async () => { fireEvent.press(screen.getByTestId('question-done')); });
    expect(mockReword).toHaveBeenCalledWith(OWNER, 'q1', 'Is the trial worth continuing?');
    expect(screen.getByText('Is the trial worth continuing?')).toBeTruthy();
  });

  it('Remove takes it off at once, with no confirm, and Undo puts it back (CV-04.2)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderVisit();
    fireEvent.press(screen.getByTestId('visit-question-q1-open'));
    await act(async () => { fireEvent.press(screen.getByTestId('question-remove')); });
    await act(async () => { jest.advanceTimersByTime(400); });

    expect(alert).not.toHaveBeenCalled();
    expect(mockRemove).toHaveBeenCalledWith(OWNER, 'q1');
    expect(screen.queryByTestId('visit-sheet-question')).toBeNull();
    expect(screen.getByText('Raised · 1 of 1')).toBeTruthy();
    expect(useSnackbarStore.getState().payload).toMatchObject({
      message: 'That question is off the list.', actionLabel: 'Undo',
    });

    await act(async () => { useSnackbarStore.getState().runAction(); });
    expect(mockRestore).toHaveBeenCalledWith(OWNER, expect.objectContaining({ index: 0 }));
    await waitFor(() => expect(screen.getByText('Raised · 2 of 2')).toBeTruthy());
  });
});

describe('a visit with no booking (CV-04.3, mock B2)', () => {
  beforeEach(() => {
    mockDetail = sep16Visit({ questions: [] });
    mockList = [];
  });

  it('offers Add a question, writes it under the visit’s id, and the Raised section appears', async () => {
    const view = await renderVisit();
    expect(screen.queryByText(/^Raised/)).toBeNull();
    fireEvent.press(screen.getByLabelText('Add — Add a question'));
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    // A visit that has happened is not told it will "see it at the visit".
    expect(screen.queryByText(/You’ll see it at the visit/)).toBeNull();

    fireEvent.changeText(screen.getByTestId('add-question-field'), 'Is the congestion linked to the vomiting?');
    await act(async () => { fireEvent.press(screen.getByText('Save the question')); });
    expect(mockAdd).toHaveBeenCalledWith(OWNER, 'Is the congestion linked to the vomiting?');
    await waitFor(() => expect(screen.getByText('Raised · 0 of 1')).toBeTruthy());
    expect(screen.queryByTestId('visit-sheet-addQuestion')).toBeNull();
    expect(screen.getByText('Is the congestion linked to the vomiting?')).toBeTruthy();
  });

  it('a refused add is said and the sheet stays open over the typing', async () => {
    const { QuestionRefused } = jest.requireActual('../../lib/visitQuestionWrites');
    mockAdd.mockRejectedValueOnce(new QuestionRefused('gone'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderVisit();
    fireEvent.press(screen.getByLabelText('Add — Add a question'));
    fireEvent.changeText(screen.getByTestId('add-question-field'), 'Words');
    await act(async () => { fireEvent.press(screen.getByText('Save the question')); });
    expect(alert).toHaveBeenCalledWith('That didn’t save', 'This visit is no longer on the record.');
    expect(screen.getByTestId('add-question-field').props.value).toBe('Words');
  });
});
