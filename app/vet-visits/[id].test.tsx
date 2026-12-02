import { Alert, Modal } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { VetVisitDetail } from '../../lib/vetVisits';
import type { VisitCareAnswer } from '../../lib/careAnswers';
import { SEP_16_TRIAL_ID, SEP_16_VISIT_ID, sep16Visit } from '../../components/vetvisits/visitPageFixture';

// Correct the visit row 02 (CUL-2817; spec §4.5 CV-02.4 to CV-02.8): the host's reads and
// writes behind the Visited face. The page's own drawing is `VisitPage.test.tsx`; the lib
// rules are `lib/careAnswers.test.ts`, `lib/vetVisitWrites.test.ts` and
// `lib/visitPlanDoors.test.ts`. What is left here is the wiring, on the Sep 16 fixture.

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
    useEffect(() => cb(), [cb]);
  },
  useLocalSearchParams: () => ({ id: 'visit-sep-16' }),
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null, useSheetMaxHeight: () => null }));
// The contact sheet's switch, never reached by a clinic visit.
jest.mock('../../hooks/useVetContacts', () => ({ useVetContactsOn: () => false }));

let mockPickerProps: Record<string, unknown> | null = null;
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    mockPickerProps = props;
    return null;
  },
}));

// The record's pet is Nyx; the ACTIVE pet is Miso (frame F7), so a name or a write taken
// off the active pet shows.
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
const mockSyncMeds = jest.fn(() => Promise.resolve());
const mockSyncTrials = jest.fn(() => Promise.resolve());
// The page's link sheets (row 05) reach Vet Files' modules, which import the client.
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/sync', () => ({
  syncPendingVetVisits: () => mockSyncVisits(),
  syncPendingMedications: () => mockSyncMeds(),
  syncPendingDietTrials: () => mockSyncTrials(),
}));
jest.mock('../../components/vetvisits/VisitReports', () => ({ VisitReports: () => null }));
const mockCapture = jest.fn(async (_petId: string, _visitId: string, _source: string) => ({ groupId: null, skipped: null }));
jest.mock('../../lib/visitPaperwork', () => ({
  captureVisitResults: (petId: string, visitId: string, source: string) => mockCapture(petId, visitId, source),
}));
jest.mock('../../lib/vetDocumentCapture', () => ({ isDocumentPickerAvailable: () => true }));

let mockScreenTrialId: string | null = null;
jest.mock('../../lib/dietTrialFacts', () => ({
  readTrialScreenTrialId: jest.fn(async () => mockScreenTrialId),
}));

let mockAnswers: VisitCareAnswer[] = [];
const mockRetract = jest.fn(async (_visitId: string, sign: string) => {
  const before = mockAnswers.length;
  mockAnswers = mockAnswers.filter((a) => a.sign !== sign);
  return before - mockAnswers.length;
});
const mockRestore = jest.fn(async (answer: VisitCareAnswer) => {
  mockAnswers = [...mockAnswers, { ...answer, id: 'restored-1' }];
  return 'restored-1';
});
const mockPush = jest.fn(async () => undefined);
// CV-13.4: what the page may offer *Talked about it* for, and the press. The real predicate
// and writer are driven against a database in `lib/visitConcernAnswer.test.ts`; here they
// are the page's two calls. `null` is Home's concerns unread.
let mockOffer: Array<{ sign: string; title: string; state: string; answerableFrom: string | null }> | null = [];
let mockAnswerRefusal: 'not_offered' | 'throws' | null = null;
const mockAnswerConcern = jest.fn(async (visitId: string, sign: string) => {
  if (mockAnswerRefusal === 'throws') throw new Error('db down');
  if (mockAnswerRefusal) {
    const { VisitAnswerNotWritten } = require('../../lib/careAnswers');
    throw new VisitAnswerNotWritten(mockAnswerRefusal);
  }
  mockOffer = (mockOffer ?? []).filter((c) => c.sign !== sign);
  mockAnswers = [...mockAnswers, { id: `given-${sign}`, petId: 'pet-nyx', sign, source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: visitId }];
  return `given-${sign}`;
});
jest.mock('../../lib/visitConcernAnswer', () => ({
  readConcernsToOffer: jest.fn(async () => mockOffer),
  answerConcernAtVisit: (visitId: string, sign: string) => mockAnswerConcern(visitId, sign),
}));
jest.mock('../../components/profile/AddMedicationModal', () => ({ AddMedicationModal: () => null }));
jest.mock('../../lib/careAnswers', () => {
  class CareAnswerRefused extends Error {}
  class VisitAnswerNotWritten extends Error {}
  return {
    CareAnswerRefused,
    VisitAnswerNotWritten,
    VISIT_ANSWER_SOURCE: 'visit_answer',
    pushCareAnswers: () => mockPush(),
    readVisitCareAnswerRows: jest.fn(async () => mockAnswers),
    restoreCareAnswer: (answer: VisitCareAnswer) => mockRestore(answer),
    retractVisitSignAnswers: (visitId: string, sign: string) => mockRetract(visitId, sign),
  };
});

let mockDetail: VetVisitDetail | null = null;
let mockReadFails = false;
let mockRecheck: { id: string; scheduledAt: string; when: string; where: string } | null = null;
let mockIsLatest = false;
let mockNamedBookings: Array<{ id: string; day: string; where: string }> | 'throws' = [];
const setRecheck = (day: string | null) => {
  if (mockDetail) mockDetail = { ...mockDetail, visit: { ...mockDetail.visit, next_visit_at: day } };
};
const mockClearRecheck = jest.fn(async (_id: string) => {
  const was = mockDetail?.visit.next_visit_at ?? null;
  setRecheck(null);
  return was;
});
const mockRestoreRecheck = jest.fn(async (_id: string, day: string) => {
  if (!mockDetail || mockDetail.visit.next_visit_at) return false;
  setRecheck(day);
  return true;
});
const mockUpdate = jest.fn(async (_id: string, patch: Record<string, unknown>) => {
  if (!mockDetail) return;
  mockDetail = {
    ...mockDetail,
    visit: {
      ...mockDetail.visit,
      ...(patch.reason !== undefined ? { reason: patch.reason as string } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes as string } : {}),
      ...(patch.nextVisitAt !== undefined ? { next_visit_at: patch.nextVisitAt as string | null } : {}),
    },
  };
});
// The real writer takes back, in its transaction, every standing answer not dated the new
// day (`lib/vetVisitWrites.test.ts` drives that against a database); this stand-in does the same.
const mockMove = jest.fn(async (_id: string, newDay: string, _takeOff: unknown[]): Promise<string[]> => {
  if (mockDetail) mockDetail = { ...mockDetail, visit: { ...mockDetail.visit, visited_at: newDay } };
  const taken = mockAnswers.filter((a) => a.anchorOn !== newDay);
  mockAnswers = mockAnswers.filter((a) => a.anchorOn === newDay);
  return [...new Set(taken.map((a) => a.sign))];
});
jest.mock('../../lib/vetVisits', () => {
  const actual = jest.requireActual('../../lib/vetVisits');
  return {
    ...actual,
    readVetVisitDetail: jest.fn(async () => {
      if (mockReadFails) throw new Error('disk');
      return mockDetail;
    }),
    readAppointmentForVisit: jest.fn(async () => null),
    readRecheckBooking: jest.fn(async () => mockRecheck),
    readVisitConsequence: jest.fn(async () => ({ isLatest: mockIsLatest, dayRelation: 'before_today' })),
    updateVisitDetails: (id: string, patch: Record<string, unknown>) => mockUpdate(id, patch),
    moveVisitDateTakingOff: (id: string, newDay: string, takeOff: unknown[]) => mockMove(id, newDay, takeOff),
    // Row 06 (CUL-2822): the recheck sheet's read and its two writers, over the one record.
    readRecheckBookingsToName: jest.fn(async () => {
      if (mockNamedBookings === 'throws') throw new Error('disk');
      return mockNamedBookings;
    }),
    clearVisitRecheck: (id: string) => mockClearRecheck(id),
    restoreVisitRecheck: (id: string, day: string) => mockRestoreRecheck(id, day),
  };
});

import VetVisitScreen from './[id]';
import { useSnackbarStore } from '../../store/snackbarStore';
import { VISIT_FIELD_DEBOUNCE_MS } from '../../components/vetvisits/VisitSheet';

const answer = (over: Partial<VisitCareAnswer> = {}): VisitCareAnswer => ({
  id: 'a1', petId: 'pet-nyx', sign: 'vomit', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: SEP_16_VISIT_ID, ...over,
});

// The fixture's dates are 2026's and the page prints a year once a visit is from another
// one, so the suite's clock is pinned (C-29, the time axis): only `Date` is faked.
const SUITE_NOW = new Date(2026, 10, 29, 12, 0, 0);
const REAL_TIMERS = [
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick',
  'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback',
  'performance', 'hrtime',
] as const;
const pinClock = () => jest.useFakeTimers({ now: SUITE_NOW, doNotFake: [...REAL_TIMERS] });

beforeEach(() => {
  pinClock();
  jest.clearAllMocks();
  mockDetail = sep16Visit();
  mockReadFails = false;
  mockRecheck = null;
  mockIsLatest = false;
  mockNamedBookings = [];
  mockScreenTrialId = null;
  mockAnswers = [];
  mockOffer = [];
  mockAnswerRefusal = null;
  mockPickerProps = null;
  useSnackbarStore.getState().hide();
  useSnackbarStore.setState({ payload: null });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function renderLoaded() {
  const view = render(<VetVisitScreen />);
  await screen.findByTestId('visit-page');
  return view;
}

describe('CV-02.8 — the three states under "has a visit"', () => {
  it('a failed read says so, offers Try again, and Try again re-reads', async () => {
    mockReadFails = true;
    render(<VetVisitScreen />);
    expect(await screen.findByText('This visit could not be opened just now.')).toBeTruthy();
    expect(screen.queryByText('This visit is no longer on the record.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
    mockReadFails = false;
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('visit-page')).toBeTruthy();
  });

  it('a soft-deleted visit opened from an old link says it is no longer on the record, with no retry', async () => {
    mockDetail = null;
    render(<VetVisitScreen />);
    expect(await screen.findByText('This visit is no longer on the record.')).toBeTruthy();
    expect(screen.queryByText('Try again')).toBeNull();
    expect(screen.queryByTestId('visit-page')).toBeNull();
  });

  it('draws nothing of the visit before the read answers (C-12)', () => {
    render(<VetVisitScreen />);
    expect(screen.queryByTestId('visit-page')).toBeNull();
    expect(screen.queryByText(/could not be opened|no longer on the record/)).toBeNull();
  });

  it('a failed optional read never blanks the visit', async () => {
    const vetVisits = require('../../lib/vetVisits');
    (vetVisits.readVisitConsequence as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    const care = require('../../lib/careAnswers');
    (care.readVisitCareAnswerRows as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await renderLoaded();
    expect(screen.getByText('Nyx’s vet visit')).toBeTruthy();
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
  });
});

describe('CV-02.4 — Talked about reads by visit, and Show on Home again retracts', () => {
  it('reads the answers by this visit’s id and lists them in the record’s words', async () => {
    mockAnswers = [answer()];
    await renderLoaded();
    const care = require('../../lib/careAnswers');
    expect(care.readVisitCareAnswerRows).toHaveBeenCalledWith(SEP_16_VISIT_ID);
    expect(screen.getByText('Talked about at this visit')).toBeTruthy();
    expect(screen.getByLabelText('Vomit, Marked talked about on Sep 16. Home counts it as discussed with your vet.')).toBeTruthy();
  });

  it('Show on Home again writes a retraction, pushes it, drops the row and offers Undo', async () => {
    mockAnswers = [answer()];
    await renderLoaded();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Show on Home again, Vomit' }));
    });
    expect(mockRetract).toHaveBeenCalledTimes(1);
    expect(mockRetract).toHaveBeenCalledWith(SEP_16_VISIT_ID, 'vomit');
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
    const snack = useSnackbarStore.getState();
    expect(snack.visible).toBe(true);
    expect(snack.payload).toMatchObject({ message: 'Home can raise Vomit for Nyx again.', actionLabel: 'Undo' });
    // Louder only: nothing was restored by the tap itself.
    expect(mockRestore).not.toHaveBeenCalled();
  });

  it('two taps in one frame write ONE retraction (the table is append-only)', async () => {
    mockAnswers = [answer()];
    await renderLoaded();
    const action = screen.getByRole('button', { name: 'Show on Home again, Vomit' });
    await act(async () => {
      fireEvent.press(action);
      fireEvent.press(action);
    });
    expect(mockRetract).toHaveBeenCalledTimes(1);
  });

  it('Undo writes the SAME answer again, once, and the row comes back', async () => {
    const original = answer();
    mockAnswers = [original];
    await renderLoaded();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Show on Home again, Vomit' }));
    });
    await act(async () => {
      useSnackbarStore.getState().runAction();
    });
    expect(mockRestore).toHaveBeenCalledTimes(1);
    expect(mockRestore).toHaveBeenCalledWith(original);
    expect(mockPush).toHaveBeenCalledTimes(2);
    expect(await screen.findByLabelText('Vomit, Marked talked about on Sep 16. Home counts it as discussed with your vet.')).toBeTruthy();
  });

  it('two presses of Undo restore once', async () => {
    mockAnswers = [answer()];
    await renderLoaded();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Show on Home again, Vomit' }));
    });
    await act(async () => {
      useSnackbarStore.getState().runAction();
      useSnackbarStore.getState().runAction();
    });
    expect(mockRestore).toHaveBeenCalledTimes(1);
  });

  it('two answers for one sign show as one row, and one tap takes the sign back', async () => {
    mockAnswers = [answer(), answer({ id: 'a-twin', source: 'at_vet_tick' })];
    await renderLoaded();
    expect(screen.getAllByText('Vomit')).toHaveLength(1);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Show on Home again, Vomit' }));
    });
    expect(mockRetract).toHaveBeenCalledWith(SEP_16_VISIT_ID, 'vomit');
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
  });

  it('a failed retraction is said, changes nothing and offers no Undo', async () => {
    mockAnswers = [answer()];
    mockRetract.mockRejectedValueOnce(new Error('disk'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderLoaded();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Show on Home again, Vomit' }));
    });
    expect(alert).toHaveBeenCalledWith('That didn’t save', 'Nothing changed. Try that again in a moment.');
    expect(useSnackbarStore.getState().visible).toBe(false);
    expect(screen.getByLabelText('Vomit, Marked talked about on Sep 16. Home counts it as discussed with your vet.')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('a re-read that fails AFTER the retraction still drops the row and offers Undo, and claims no failure', async () => {
    mockAnswers = [answer()];
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderLoaded();
    const care = require('../../lib/careAnswers');
    (care.readVisitCareAnswerRows as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Show on Home again, Vomit' }));
    });
    expect(mockRetract).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
    expect(useSnackbarStore.getState().payload).toMatchObject({ actionLabel: 'Undo' });
  });

  it('an Undo that is refused says the concern stays on Home, and claims nothing was restored', async () => {
    mockAnswers = [answer()];
    mockRestore.mockRejectedValueOnce(new Error('refused'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderLoaded();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Show on Home again, Vomit' }));
    });
    await act(async () => {
      useSnackbarStore.getState().runAction();
    });
    expect(alert).toHaveBeenCalledWith('That didn’t undo', 'It stays on Home for now. You can answer it there.');
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
  });
});

// Row 13 (CUL-2825; the PM's ruling on CUL-2941, option 1): the one place *Talked about it*
// is given once How did it go? retired.
describe('CV-13.4 — Talked about it, per concern Home is still raising', () => {
  const vomit = { sign: 'vomit', title: 'Vomiting 3 times this week', state: 'raised', answerableFrom: null };
  const OFFER_LABEL = 'Vomit, Home is raising this. Mark it if it came up, and Home counts it as discussed with your vet.';

  it('draws one row per open concern, in the sign’s own name and never today’s count (C-3)', async () => {
    mockOffer = [vomit];
    await renderLoaded();
    const { readConcernsToOffer } = require('../../lib/visitConcernAnswer');
    expect(readConcernsToOffer).toHaveBeenCalledWith(SEP_16_VISIT_ID);
    // Its own heading, a question: nothing here has been talked about yet.
    expect(screen.getByText('Did this come up at the visit?')).toBeTruthy();
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
    expect(screen.getByLabelText(OFFER_LABEL)).toBeTruthy();
    expect(screen.queryByText(/3 times this week/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Talked about it, Vomit' })).toBeTruthy();
  });

  it('the press hands over the visit and the sign, nothing else; the row becomes the answer with its way back', async () => {
    mockOffer = [vomit];
    await renderLoaded();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Talked about it, Vomit' }));
    });
    expect(mockAnswerConcern).toHaveBeenCalledTimes(1);
    expect(mockAnswerConcern).toHaveBeenCalledWith(SEP_16_VISIT_ID, 'vomit');
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Talked about it, Vomit' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show on Home again, Vomit' })).toBeTruthy();
    // Says what was recorded, never that Home went quiet, and offers no second net (C-21).
    const snack = useSnackbarStore.getState();
    expect(snack.payload).toMatchObject({ message: 'Vomit is marked as talked about at this visit.' });
    expect(snack.payload?.actionLabel).toBeUndefined();
  });

  it('two taps in one frame write ONE answer (the table is append-only)', async () => {
    mockOffer = [vomit];
    await renderLoaded();
    const action = screen.getByRole('button', { name: 'Talked about it, Vomit' });
    await act(async () => {
      fireEvent.press(action);
      fireEvent.press(action);
    });
    expect(mockAnswerConcern).toHaveBeenCalledTimes(1);
  });

  it('a refusal writes nothing, says the page was behind, and reads the record again', async () => {
    mockOffer = [vomit];
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderLoaded();
    const { readConcernsToOffer } = require('../../lib/visitConcernAnswer');
    const readsBefore = readConcernsToOffer.mock.calls.length;
    mockAnswerRefusal = 'not_offered';
    mockOffer = [];
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Talked about it, Vomit' }));
    });
    expect(mockPush).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith('That wasn’t marked', expect.stringContaining('Look at the rows again'));
    expect(readConcernsToOffer.mock.calls.length).toBeGreaterThan(readsBefore);
    expect(screen.queryByRole('button', { name: 'Talked about it, Vomit' })).toBeNull();
    expect(useSnackbarStore.getState().visible).toBe(false);
  });

  it('a write that fails says so and leaves the row to try again', async () => {
    mockOffer = [vomit];
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderLoaded();
    mockAnswerRefusal = 'throws';
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Talked about it, Vomit' }));
    });
    expect(alert).toHaveBeenCalledWith('That didn’t save', 'Nothing changed. Try that again in a moment.');
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Talked about it, Vomit' })).toBeTruthy();
  });

  it('Home’s concerns unread: no row, and no section claiming there is nothing (C-12)', async () => {
    mockOffer = null;
    await renderLoaded();
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
    expect(screen.queryByText(/come up at the visit/)).toBeNull();
    expect(screen.queryByText(/Home is raising/)).toBeNull();
  });

  it('answers unread: nothing is offered, since a sign answered here could be offered twice', async () => {
    mockOffer = [vomit];
    const care = require('../../lib/careAnswers');
    care.readVisitCareAnswerRows.mockImplementationOnce(async () => { throw new Error('db down'); });
    await renderLoaded();
    expect(screen.queryByRole('button', { name: 'Talked about it, Vomit' })).toBeNull();
  });

  // Adversarial pass, B1: each write had its own lock, so an answer could be written beside a
  // date move whose "take back the misdated answers" read had already run.
  it('a date move in flight holds the lock: a Talked about it press writes nothing until it ends', async () => {
    mockOffer = [vomit];
    await renderLoaded();
    let finishMove: (taken: string[]) => void = () => undefined;
    mockMove.mockImplementationOnce(() => new Promise<string[]>((resolve) => { finishMove = resolve; }));
    fireEvent.press(screen.getByTestId('visit-fact-date'));
    await act(async () => {
      (mockPickerProps!.onChange as (e: unknown, d?: Date) => void)({}, new Date(2026, 8, 10));
    });
    expect(mockMove).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Talked about it, Vomit' }));
    });
    expect(mockAnswerConcern).not.toHaveBeenCalled();
    await act(async () => {
      finishMove([]);
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Talked about it, Vomit' }));
    });
    expect(mockAnswerConcern).toHaveBeenCalledTimes(1);
  });

  it('an answer in flight holds the same lock: a date picked meanwhile is not written', async () => {
    mockOffer = [vomit];
    await renderLoaded();
    let finishAnswer: (id: string) => void = () => undefined;
    mockAnswerConcern.mockImplementationOnce(() => new Promise<string>((resolve) => { finishAnswer = resolve; }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Talked about it, Vomit' }));
    });
    fireEvent.press(screen.getByTestId('visit-fact-date'));
    await act(async () => {
      (mockPickerProps!.onChange as (e: unknown, d?: Date) => void)({}, new Date(2026, 8, 10));
    });
    expect(mockMove).not.toHaveBeenCalled();
    // And Show on Home again for another sign waits too.
    await act(async () => {
      finishAnswer('given-vomit');
    });
  });

  it('a read that fails after the write keeps the answer and its way back on the page', async () => {
    mockOffer = [vomit];
    await renderLoaded();
    const care = require('../../lib/careAnswers');
    mockAnswerConcern.mockImplementationOnce(async () => 'given-vomit');
    care.readVisitCareAnswerRows.mockImplementationOnce(async () => { throw new Error('db down'); });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Talked about it, Vomit' }));
    });
    expect(screen.getByRole('button', { name: 'Show on Home again, Vomit' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Talked about it, Vomit' })).toBeNull();
  });

  it('Show on Home again puts the concern back on offer, read from the record', async () => {
    mockAnswers = [answer()];
    await renderLoaded();
    mockOffer = [vomit];
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Show on Home again, Vomit' }));
    });
    expect(screen.getByRole('button', { name: 'Talked about it, Vomit' })).toBeTruthy();
  });
});

describe('CUL-2825 — Back with nothing to go back to lands on the RECORD’s pet', () => {
  it('replaces to that pet’s vet page, never the bare list the active pet would answer', async () => {
    (router.canGoBack as jest.Mock).mockReturnValueOnce(false);
    await renderLoaded();
    fireEvent.press(screen.getByLabelText('Back'));
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/vet-visits', params: { pet: sep16Visit().visit.pet_id } });
  });
});

describe('CV-02.5 — the recheck reads booked, and an ended trial’s door', () => {
  it('asks for the booking only when the visit names a recheck, and reads Booked when one answers it', async () => {
    const vetVisits = require('../../lib/vetVisits');
    await renderLoaded();
    expect(vetVisits.readRecheckBooking).not.toHaveBeenCalled();
    expect(screen.getByText('No recheck set')).toBeTruthy();
    screen.unmount();

    const d = sep16Visit();
    mockDetail = { ...d, visit: { ...d.visit, next_visit_at: '2026-10-28' } };
    mockRecheck = { id: 'b1', scheduledAt: '2026-10-30T16:30:00.000Z', when: 'Fri, Oct 30 · 9:30 am', where: 'Completely Cat Clinic' };
    await renderLoaded();
    expect(vetVisits.readRecheckBooking).toHaveBeenCalledWith(expect.objectContaining({ id: SEP_16_VISIT_ID, pet_id: 'pet-nyx' }));
    expect(screen.getByLabelText('Next visit, Fri, Oct 30 · 9:30 am · Booked · Completely Cat Clinic')).toBeTruthy();
  });

  // Since row 05 (CV-05.2) a plan row opens its sheet, and the trial's door is the sheet's
  // *Open the trial*. The door's rule is unchanged: it is there only when the trial screen
  // would show this very trial, and it is asked again at the tap.
  const openTrialSheet = async () => {
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: /^Royal Canin Selected Protein PR, Dry, Trial ended/ }));
    });
    expect(screen.getByTestId('linked-item-sheet')).toBeTruthy();
  };

  it('opens the trial when the trial screen would show THIS trial, on the visit’s pet', async () => {
    mockScreenTrialId = SEP_16_TRIAL_ID;
    await renderLoaded();
    const facts = require('../../lib/dietTrialFacts');
    expect(facts.readTrialScreenTrialId).toHaveBeenCalledWith('pet-nyx');
    await openTrialSheet();
    await act(async () => {
      fireEvent.press(screen.getByTestId('linked-item-open'));
    });
    expect(router.push).toHaveBeenCalledWith('/trial/pet-nyx');
    // The sheet was dismissed before the route (C-14).
    expect(screen.queryByTestId('linked-item-sheet')).toBeNull();
  });

  // Asked again at the tap: a trial started since the page read would land the door on it.
  it('opens nothing when the trial screen has moved on to another trial since the page read', async () => {
    mockScreenTrialId = SEP_16_TRIAL_ID;
    await renderLoaded();
    mockScreenTrialId = 'a-newer-trial';
    await openTrialSheet();
    await act(async () => {
      fireEvent.press(screen.getByTestId('linked-item-open'));
    });
    expect(router.push).not.toHaveBeenCalled();
    // The door is gone the next time the sheet opens.
    await openTrialSheet();
    await waitFor(() => expect(screen.queryByTestId('linked-item-open')).toBeNull());
  });

  it.each([
    ['the screen would show a different trial', 'some-other-trial'],
    ['the screen would show none (past the grace: the PM’s Sep 16 case today)', null],
  ])('the sheet offers no Open the trial when %s', async (_name, shown) => {
    mockScreenTrialId = shown;
    await renderLoaded();
    await openTrialSheet();
    expect(screen.queryByTestId('linked-item-open')).toBeNull();
    // The corrections are still there: the row is a button for them, not for the door.
    expect(screen.getByTestId('linked-item-move')).toBeTruthy();
    expect(screen.getByTestId('linked-item-take-off')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('a trial-screen read that fails opens no door on a guess', async () => {
    const facts = require('../../lib/dietTrialFacts');
    (facts.readTrialScreenTrialId as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await renderLoaded();
    await openTrialSheet();
    expect(screen.queryByTestId('linked-item-open')).toBeNull();
  });
});

describe('CV-02.6 — ⋯, the fact sheets and the doors that stay', () => {
  it('the header holds ⋯ and no Edit; no pet change anywhere', async () => {
    await renderLoaded();
    expect(screen.getByRole('button', { name: 'More options' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Edit Nyx’s/ })).toBeNull();
    expect(screen.queryByText(/Miso/)).toBeNull();
  });

  // Row 06 retired this door (CV-02.6, CV-06.1): *Set* opens the recheck's own sheet.
  it('Set opens the recheck’s sheet and routes nowhere (route test)', async () => {
    const view = await renderLoaded();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Set — No recheck set'));
    });
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByTestId('recheck-sheet')).toBeTruthy();
    expect(screen.queryByText('Clear the recheck')).toBeNull();
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
  });

  // Row 05 retired this door (CV-02.6, CV-05.1): *Add* opens the page's own sheet.
  it('Add to this visit opens the page’s sheet and routes nowhere (route test)', async () => {
    const view = await renderLoaded();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Add — Add to this visit'));
    });
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByTestId('add-to-visit-sheet')).toBeTruthy();
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
  });

  it('a fact row opens exactly one Modal, on that one field (C-14)', async () => {
    const view = await renderLoaded();
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
    fireEvent.press(screen.getByTestId('visit-fact-reason'));
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    expect(screen.getByTestId('visit-field-reason').props.value).toBe('Potential ear infection');
  });

  it('typing in a fact sheet saves as typed, to this visit, and the page shows it', async () => {
    jest.useFakeTimers({ now: SUITE_NOW });
    try {
      render(<VetVisitScreen />);
      await act(async () => {
        await Promise.resolve();
      });
      await waitFor(() => expect(screen.getByTestId('visit-page')).toBeTruthy());
      fireEvent.press(screen.getByTestId('visit-fact-reason'));
      fireEvent.changeText(screen.getByTestId('visit-field-reason'), 'Ear, both sides');
      await act(async () => {
        jest.advanceTimersByTime(VISIT_FIELD_DEBOUNCE_MS);
      });
      expect(mockUpdate).toHaveBeenCalledTimes(1);
      expect(mockUpdate).toHaveBeenCalledWith(SEP_16_VISIT_ID, { reason: 'Ear, both sides' });
      expect(mockSyncVisits).toHaveBeenCalledTimes(1);
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Reason, Ear, both sides. Change it' })).toBeTruthy(),
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('*Edit* on Notes opens the notes field, seeded with the notes', async () => {
    await renderLoaded();
    fireEvent.press(screen.getByRole('button', { name: 'Edit notes from Nyx’s visit' }));
    expect(String(screen.getByTestId('visit-field-notes').props.value)).toHaveLength(1817);
  });
});

describe('CV-02.6 — the date', () => {
  const pick = async (day: Date) => {
    fireEvent.press(screen.getByTestId('visit-fact-date'));
    await act(async () => {
      (mockPickerProps!.onChange as (e: unknown, d?: Date) => void)({}, day);
    });
  };
  const withCourse = (): VetVisitDetail => {
    const d = sep16Visit();
    return {
      ...d,
      medications: [{ id: 'm1', drugName: 'Prednisolone', doseAmount: null, status: 'active', startedAt: '2026-09-16' }],
    };
  };

  it('a day that crosses nothing saves at once, taking nothing off', async () => {
    await renderLoaded();
    await pick(new Date(2026, 8, 10));
    expect(mockMove).toHaveBeenCalledTimes(1);
    expect(mockMove).toHaveBeenCalledWith(SEP_16_VISIT_ID, '2026-09-10', []);
    expect(mockSyncVisits).toHaveBeenCalled();
    expect(mockSyncMeds).not.toHaveBeenCalled();
    expect(await screen.findByText('Visited · Thu, Sep 10')).toBeTruthy();
  });

  it('the same day writes nothing', async () => {
    await renderLoaded();
    await pick(new Date(2026, 8, 16));
    expect(mockMove).not.toHaveBeenCalled();
  });

  it('a day past today is clamped to today, never written as a future visit', async () => {
    await renderLoaded();
    const now = new Date();
    await pick(new Date(now.getFullYear() + 1, 0, 1));
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    expect(mockMove).toHaveBeenCalledTimes(1);
    expect(mockMove.mock.calls[0][1] <= today).toBe(true);
  });

  it('a day past a linked item’s start asks first and writes nothing until answered', async () => {
    mockDetail = withCourse();
    await renderLoaded();
    await pick(new Date(2026, 8, 19));
    expect(mockMove).not.toHaveBeenCalled();
    expect(screen.getByText('Move this visit to Sep 19?')).toBeTruthy();
    expect(screen.getByLabelText('Prednisolone, started Sep 16')).toBeTruthy();
  });

  it('Keep the old date writes nothing and goes back to the calendar', async () => {
    mockDetail = withCourse();
    await renderLoaded();
    await pick(new Date(2026, 8, 19));
    fireEvent.press(screen.getByText('Keep Sep 16'));
    expect(mockMove).not.toHaveBeenCalled();
    expect(screen.queryByText('Move this visit to Sep 19?')).toBeNull();
    expect(screen.getByTestId('visit-sheet-date')).toBeTruthy();
  });

  it('Take it off moves the date and the link in one write, and pushes both tables', async () => {
    mockDetail = withCourse();
    await renderLoaded();
    await pick(new Date(2026, 8, 19));
    await act(async () => {
      fireEvent.press(screen.getByText('Take it off and move the visit'));
    });
    expect(mockMove).toHaveBeenCalledTimes(1);
    expect(mockMove).toHaveBeenCalledWith(SEP_16_VISIT_ID, '2026-09-19', [
      { kind: 'course', id: 'm1', title: 'Prednisolone', startedOn: '2026-09-16' },
    ]);
    expect(mockSyncVisits).toHaveBeenCalled();
    expect(mockSyncMeds).toHaveBeenCalledTimes(1);
    expect(mockSyncTrials).not.toHaveBeenCalled();
    expect(screen.queryByTestId('visit-sheet-date')).toBeNull();
  });

  it('a failed date write is said, and the date is as it was', async () => {
    mockMove.mockRejectedValueOnce(new Error('disk'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderLoaded();
    await pick(new Date(2026, 8, 10));
    expect(alert).toHaveBeenCalledWith('That didn’t save', 'The date is as it was. Try that again in a moment.');
    expect(screen.getByText('Visited · Wed, Sep 16')).toBeTruthy();
  });

  it('says so under the calendar when this visit anchors the vet report', async () => {
    mockIsLatest = true;
    await renderLoaded();
    fireEvent.press(screen.getByTestId('visit-fact-date'));
    expect(screen.getByText('Moving this date moves where Nyx’s vet report starts.')).toBeTruthy();
  });

  // The louder stopgap (adversarial pass): the server judges an answer by the day it is
  // dated, so a date that moves in EITHER direction takes the visit's answers back, inside
  // the move's own transaction. The host says so before the tap and after it.
  it.each([
    ['earlier', new Date(2026, 8, 10)],
    ['later', new Date(2026, 8, 18)],
  ])('moving the visit %s puts what was talked about back on Home, and says so before and after', async (_dir, day) => {
    mockAnswers = [answer()];
    await renderLoaded();
    fireEvent.press(screen.getByTestId('visit-fact-date'));
    expect(screen.getByText(/Moving this date puts what you talked about at this visit back on Nyx’s Home\./)).toBeTruthy();
    await act(async () => {
      (mockPickerProps!.onChange as (e: unknown, d?: Date) => void)({}, day);
    });
    expect(mockMove).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(useSnackbarStore.getState().payload).toEqual({
      message: 'Home can raise what you talked about at this visit for Nyx again.',
    });
    await waitFor(() => expect(screen.queryByText('Talked about at this visit')).toBeNull());
    // Louder only: this path never restores, and offers no Undo that could.
    expect(mockRestore).not.toHaveBeenCalled();
  });

  // The page's list is empty when its read failed. Unknown is not "none": the note is
  // still said, and the writer asks the record, not the page.
  it('still says the note when the page could not read the answers', async () => {
    mockAnswers = [answer()];
    const care = require('../../lib/careAnswers');
    (care.readVisitCareAnswerRows as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await renderLoaded();
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
    fireEvent.press(screen.getByTestId('visit-fact-date'));
    expect(screen.getByText(/Moving this date puts what you talked about/)).toBeTruthy();
    await act(async () => {
      (mockPickerProps!.onChange as (e: unknown, d?: Date) => void)({}, new Date(2026, 8, 10));
    });
    expect(mockMove).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it('a move with nothing talked about pushes no answers and shows no snackbar', async () => {
    await renderLoaded();
    await pick(new Date(2026, 8, 10));
    expect(mockPush).not.toHaveBeenCalled();
    expect(useSnackbarStore.getState().visible).toBe(false);
  });
});

describe('CV-02.7 — two pets: the page names Nyx and every write lands under Nyx', () => {
  it('names the record’s pet while Miso is the active pet', async () => {
    await renderLoaded();
    expect(screen.getByText('Nyx’s vet visit')).toBeTruthy();
    expect(screen.getByText('From Nyx’s record only')).toBeTruthy();
    expect(screen.queryByText(/Miso/)).toBeNull();
  });

  it('results are filed under the visit’s pet and the visit, never the active pet', async () => {
    await renderLoaded();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Photograph — Results arrived?'));
    });
    expect(mockCapture).toHaveBeenCalledWith('pet-nyx', SEP_16_VISIT_ID, 'camera');
  });

  it('no write on this page is keyed on the active pet’s id', async () => {
    mockAnswers = [answer()];
    await renderLoaded();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Show on Home again, Vomit' }));
    });
    fireEvent.press(screen.getByTestId('visit-fact-date'));
    await act(async () => {
      (mockPickerProps!.onChange as (e: unknown, d?: Date) => void)({}, new Date(2026, 8, 18));
    });
    const args = JSON.stringify([
      mockRetract.mock.calls, mockMove.mock.calls, mockUpdate.mock.calls, mockCapture.mock.calls, (router.push as jest.Mock).mock.calls,
    ]);
    expect(args).not.toContain('pet-miso');
    expect(args).toContain(SEP_16_VISIT_ID);
  });
});

// ── Row 06 (CUL-2822; CV-06.1, CV-06.2): the recheck can be changed or cleared on the page ──
describe('CV-06 — the recheck’s sheet on the saved visit', () => {
  const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

  async function openSheet(day: string | null = '2026-12-28') {
    setRecheck(day);
    const view = await renderLoaded();
    await act(async () => {
      fireEvent.press(day ? screen.getByTestId('visit-recheck-open') : screen.getByLabelText('Set — No recheck set'));
    });
    await screen.findByTestId('recheck-sheet');
    return view;
  }

  it('the row opens the sheet over the record’s bookings; Book it stays one tap on the row', async () => {
    mockNamedBookings = [{ id: 'appt-7', day: 'Dec 28', where: 'Completely Cat Clinic' }];
    const view = await openSheet();
    expect(screen.getByText('There is a booking on Dec 28')).toBeTruthy();
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('Book it on the row opens the one booking flow for the RECORD’s pet, seeded with the date', async () => {
    setRecheck('2026-12-28');
    await renderLoaded();
    fireEvent.press(screen.getByLabelText('Book it — Recheck around Dec 28'));
    expect((router.push as jest.Mock).mock.calls).toEqual([[
      { pathname: '/vet-visits', params: { pet: mockDetail!.visit.pet_id, add: 'booked', reason: 'recheck', on: '2026-12-28' } },
    ]]);
    expect(screen.queryByTestId('recheck-sheet')).toBeNull();
  });

  it('Clear writes null, books and cancels nothing, and the page says "No recheck set"', async () => {
    await openSheet();
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
    });
    expect(mockClearRecheck).toHaveBeenCalledWith(SEP_16_VISIT_ID);
    await waitFor(() => expect(screen.getByText('No recheck set')).toBeTruthy());
    expect(screen.queryByText(/Recheck around/)).toBeNull();
    expect(screen.queryByTestId('recheck-sheet')).toBeNull();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockSyncVisits).toHaveBeenCalledTimes(1);
  });

  it('Undo puts the date back on the page', async () => {
    await openSheet();
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
    });
    await wait(400);
    const payload = useSnackbarStore.getState().payload!;
    expect(payload.message).toBe('Recheck cleared · Dec 28');
    await act(async () => {
      await payload.onAction!();
    });
    expect(mockRestoreRecheck).toHaveBeenCalledWith(SEP_16_VISIT_ID, '2026-12-28');
    await waitFor(() => expect(screen.getByText('Recheck around Dec 28')).toBeTruthy());
  });

  it('leaving the page takes the Undo with it', async () => {
    const view = await openSheet();
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
    });
    await wait(400);
    expect(useSnackbarStore.getState().visible).toBe(true);
    view.unmount();
    expect(useSnackbarStore.getState().visible).toBe(false);
  });

  it('Set from the sheet writes the date only, and the page shows it', async () => {
    await openSheet(null);
    fireEvent.press(screen.getByText('2 weeks'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-set'));
    });
    // Two weeks from the suite's Nov 29, not from the Sep 16 visit.
    expect(mockUpdate.mock.calls).toEqual([[SEP_16_VISIT_ID, { nextVisitAt: '2026-12-13' }]]);
    await waitFor(() => expect(screen.getByText('Recheck around Dec 13')).toBeTruthy());
    expect(screen.queryByTestId('recheck-sheet')).toBeNull();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('a booked recheck opens the same sheet, with no second Book it', async () => {
    mockRecheck = { id: 'appt-2', scheduledAt: '2026-12-29T14:30:00.000Z', when: 'Tue, Dec 29 · 9:30 am', where: 'Completely Cat Clinic' };
    await openSheet();
    expect(screen.queryByTestId('recheck-sheet-book')).toBeNull();
    expect(screen.getByText('Clear the recheck')).toBeTruthy();
  });

  it('a named booking’s door closes the sheet, then opens that booking', async () => {
    mockNamedBookings = [{ id: 'appt-7', day: 'Dec 28', where: '' }];
    await openSheet();
    fireEvent.press(screen.getByTestId('recheck-sheet-booking-appt-7'));
    expect(router.push).toHaveBeenCalledWith('/vet-visits/edit-appointment?appointment=appt-7');
    await waitFor(() => expect(screen.queryByTestId('recheck-sheet')).toBeNull());
  });

  it('a bookings read that fails still opens the sheet, and never reads as "none"', async () => {
    mockNamedBookings = 'throws';
    await openSheet();
    expect(screen.getByTestId('recheck-sheet-bookings-unread')).toBeTruthy();
  });
});
