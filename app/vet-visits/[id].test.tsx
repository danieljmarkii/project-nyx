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
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null }));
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
const mockRetract = jest.fn(async (id: string) => {
  mockAnswers = mockAnswers.filter((a) => a.id !== id);
  return 'retraction-1';
});
const mockRestore = jest.fn(async (answer: VisitCareAnswer) => {
  mockAnswers = [...mockAnswers, { ...answer, id: 'restored-1' }];
  return 'restored-1';
});
const mockRetractAll = jest.fn(async (_visitId: string) => {
  const signs = mockAnswers.map((a) => a.sign);
  mockAnswers = [];
  return signs;
});
const mockPush = jest.fn(async () => undefined);
jest.mock('../../lib/careAnswers', () => {
  class CareAnswerRefused extends Error {}
  return {
    CareAnswerRefused,
    pushCareAnswers: () => mockPush(),
    readVisitCareAnswerRows: jest.fn(async () => mockAnswers),
    restoreCareAnswer: (answer: VisitCareAnswer) => mockRestore(answer),
    retractCareAnswer: (id: string) => mockRetract(id),
    retractVisitCareAnswers: (visitId: string) => mockRetractAll(visitId),
  };
});

let mockDetail: VetVisitDetail | null = null;
let mockReadFails = false;
let mockRecheck: { id: string; scheduledAt: string; when: string; where: string } | null = null;
let mockIsLatest = false;
const mockUpdate = jest.fn(async (_id: string, patch: Record<string, unknown>) => {
  if (!mockDetail) return;
  mockDetail = {
    ...mockDetail,
    visit: {
      ...mockDetail.visit,
      ...(patch.reason !== undefined ? { reason: patch.reason as string } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes as string } : {}),
    },
  };
});
const mockMove = jest.fn(async (_id: string, newDay: string, _takeOff: unknown[]) => {
  if (mockDetail) mockDetail = { ...mockDetail, visit: { ...mockDetail.visit, visited_at: newDay } };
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
  };
});

import VetVisitScreen from './[id]';
import { useSnackbarStore } from '../../store/snackbarStore';
import { VISIT_FIELD_DEBOUNCE_MS } from '../../components/vetvisits/VisitSheet';

const answer = (over: Partial<VisitCareAnswer> = {}): VisitCareAnswer => ({
  id: 'a1', petId: 'pet-nyx', sign: 'vomit', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: SEP_16_VISIT_ID, ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockDetail = sep16Visit();
  mockReadFails = false;
  mockRecheck = null;
  mockIsLatest = false;
  mockScreenTrialId = null;
  mockAnswers = [];
  mockPickerProps = null;
  useSnackbarStore.getState().hide();
  useSnackbarStore.setState({ payload: null });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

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
    expect(screen.getByLabelText('Vomit, Talked about · Sep 16')).toBeTruthy();
  });

  it('Show on Home again writes a retraction, pushes it, drops the row and offers Undo', async () => {
    mockAnswers = [answer()];
    await renderLoaded();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Show on Home again, Vomit' }));
    });
    expect(mockRetract).toHaveBeenCalledTimes(1);
    expect(mockRetract).toHaveBeenCalledWith('a1');
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
    const snack = useSnackbarStore.getState();
    expect(snack.visible).toBe(true);
    expect(snack.payload).toMatchObject({ message: 'Vomit will show on Nyx’s Home again.', actionLabel: 'Undo' });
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
    expect(await screen.findByLabelText('Vomit, Talked about · Sep 16')).toBeTruthy();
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
    expect(screen.getByLabelText('Vomit, Talked about · Sep 16')).toBeTruthy();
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

  it('opens the trial when the trial screen would show THIS trial, on the visit’s pet', async () => {
    mockScreenTrialId = SEP_16_TRIAL_ID;
    await renderLoaded();
    const facts = require('../../lib/dietTrialFacts');
    expect(facts.readTrialScreenTrialId).toHaveBeenCalledWith('pet-nyx');
    fireEvent.press(screen.getByRole('button', { name: /^Royal Canin Selected Protein PR, Dry, Trial ended/ }));
    expect(router.push).toHaveBeenCalledWith('/trial/pet-nyx');
  });

  it.each([
    ['the screen would show a different trial', 'some-other-trial'],
    ['the screen would show none (past the grace: the PM’s Sep 16 case today)', null],
  ])('leaves the row as text when %s', async (_name, shown) => {
    mockScreenTrialId = shown;
    await renderLoaded();
    expect(screen.queryByRole('button', { name: /^Royal Canin Selected Protein PR, Dry/ })).toBeNull();
    expect(screen.getByLabelText('Royal Canin Selected Protein PR, Dry, Trial ended · linked to this visit')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('a trial-screen read that fails opens no door on a guess', async () => {
    const facts = require('../../lib/dietTrialFacts');
    (facts.readTrialScreenTrialId as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await renderLoaded();
    expect(screen.queryByRole('button', { name: /^Royal Canin Selected Protein PR, Dry/ })).toBeNull();
  });
});

describe('CV-02.6 — ⋯, the fact sheets and the doors that stay', () => {
  it('the header holds ⋯ and no Edit; no pet change anywhere', async () => {
    await renderLoaded();
    expect(screen.getByRole('button', { name: 'More options' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Edit Nyx’s/ })).toBeNull();
    expect(screen.queryByText(/Miso/)).toBeNull();
  });

  it('Set and Add to this visit open How did it go? for THIS visit, at the plan (route test)', async () => {
    await renderLoaded();
    fireEvent.press(screen.getByLabelText('Set — No recheck set'));
    fireEvent.press(screen.getByLabelText('Add — Add to this visit'));
    expect((router.push as jest.Mock).mock.calls).toEqual([
      [`/vet-visits/after?visit=${SEP_16_VISIT_ID}&at=plan`],
      [`/vet-visits/after?visit=${SEP_16_VISIT_ID}&at=plan`],
    ]);
  });

  it('a fact row opens exactly one Modal, on that one field (C-14)', async () => {
    const view = await renderLoaded();
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
    fireEvent.press(screen.getByTestId('visit-fact-reason'));
    expect(view.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    expect(screen.getByTestId('visit-field-reason').props.value).toBe('Potential ear infection');
  });

  it('typing in a fact sheet saves as typed, to this visit, and the page shows it', async () => {
    jest.useFakeTimers();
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

  // The louder stopgap: an answer is dated to the day the visit had. Moved EARLIER, that
  // date postdates the visit it names, so the answers are taken back and Home raises the
  // concerns again. Said under the calendar before the tap.
  it('moving the visit EARLIER takes back what was talked about, BEFORE the date moves, and says so', async () => {
    mockAnswers = [answer()];
    const order: string[] = [];
    mockRetractAll.mockImplementationOnce(async () => {
      order.push('retract');
      mockAnswers = [];
      return ['vomit'];
    });
    mockMove.mockImplementationOnce(async (_id: string, newDay: string) => {
      order.push('move');
      if (mockDetail) mockDetail = { ...mockDetail, visit: { ...mockDetail.visit, visited_at: newDay } };
    });
    await renderLoaded();
    fireEvent.press(screen.getByTestId('visit-fact-date'));
    expect(screen.getByText(/Moving it earlier puts what you talked about at this visit back on Nyx’s Home\./)).toBeTruthy();
    await act(async () => {
      (mockPickerProps!.onChange as (e: unknown, d?: Date) => void)({}, new Date(2026, 8, 10));
    });
    expect(mockRetractAll).toHaveBeenCalledWith(SEP_16_VISIT_ID);
    // Retract first: a stop between the two leaves a concern showing, never a stale answer.
    expect(order).toEqual(['retract', 'move']);
    expect(mockPush).toHaveBeenCalled();
    expect(useSnackbarStore.getState().payload?.message).toBe(
      'What you talked about at this visit will show on Nyx’s Home again.',
    );
    // Louder only: this path never restores.
    expect(mockRestore).not.toHaveBeenCalled();
  });

  // The page's list is empty when its read failed. The retraction asks the RECORD.
  it('an earlier move still takes the answers back when the page could not read them', async () => {
    mockAnswers = [answer()];
    const care = require('../../lib/careAnswers');
    (care.readVisitCareAnswerRows as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await renderLoaded();
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
    fireEvent.press(screen.getByTestId('visit-fact-date'));
    // Unknown is not "none": the note is still said.
    expect(screen.getByText(/Moving it earlier puts what you talked about/)).toBeTruthy();
    await act(async () => {
      (mockPickerProps!.onChange as (e: unknown, d?: Date) => void)({}, new Date(2026, 8, 10));
    });
    expect(mockRetractAll).toHaveBeenCalledWith(SEP_16_VISIT_ID);
    expect(mockMove).toHaveBeenCalledTimes(1);
  });

  it('a retraction that fails stops the move: the date is never earlier with a stale answer', async () => {
    mockAnswers = [answer()];
    mockRetractAll.mockRejectedValueOnce(new Error('disk'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderLoaded();
    await pick(new Date(2026, 8, 10));
    expect(mockMove).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith('That didn’t save', 'The date is as it was. Try that again in a moment.');
  });

  it('a move that fails after the answers were taken back says both, and the list re-reads', async () => {
    mockAnswers = [answer()];
    mockMove.mockRejectedValueOnce(new Error('disk'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderLoaded();
    await pick(new Date(2026, 8, 10));
    expect(alert).toHaveBeenCalledWith(
      'That didn’t save',
      'The date is as it was. What you talked about at this visit is showing on Nyx’s Home again.',
    );
    await waitFor(() => expect(screen.queryByText('Talked about at this visit')).toBeNull());
  });

  it('an earlier move with nothing talked about writes no retraction row and shows no snackbar', async () => {
    await renderLoaded();
    await pick(new Date(2026, 8, 10));
    expect(mockRetractAll).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
    expect(useSnackbarStore.getState().visible).toBe(false);
  });

  it('moving the visit LATER leaves the answers alone', async () => {
    mockAnswers = [answer()];
    await renderLoaded();
    await pick(new Date(2026, 8, 18));
    expect(mockMove).toHaveBeenCalledWith(SEP_16_VISIT_ID, '2026-09-18', []);
    expect(mockRetractAll).not.toHaveBeenCalled();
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
