import { Alert, Share } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { VetVisitDetail } from '../../lib/vetVisits';

// Row 10 (CUL-2826, mock §E1): ⋯ → *Delete this visit* on a saved visit. The writer and the
// confirm's words are `lib/visitDelete.test.ts`; what is left here is the wiring: the confirm is
// read from the record at the tap, *Keep it* writes nothing, *Delete* writes once and leaves for
// the record's pet's vet page, and a failed delete is said with the visit still on screen.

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
  useLocalSearchParams: () => ({ id: 'v1' }),
}));

jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

// The record's pet is Nyx; the ACTIVE pet is someone else, so a name off the active pet shows.
const PETS = [
  { id: 'p1', name: 'Nyx', species: 'cat' },
  { id: 'p2', name: 'Mochi', species: 'dog' },
];
jest.mock('../../store/petStore', () => ({
  usePetStore: (sel: (s: unknown) => unknown) => sel({ pets: PETS, activePet: PETS[1] }),
  resolveRecordPetName: (pets: Array<{ id: string; name: string }>, id: string | null | undefined) =>
    (id ? pets.find((p) => p.id === id)?.name : null) || 'your pet',
}));

// Vet contacts (CUL-2766): the contact edit's sync, never reached here.
// The page's link sheets (row 05) reach Vet Files' modules, which import the client.
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/sync', () => ({
  syncPendingVetVisits: jest.fn(() => Promise.resolve()),
  syncPendingMedications: jest.fn(() => Promise.resolve()),
  syncPendingDietTrials: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../lib/careAnswers', () => ({
  CareAnswerRefused: class CareAnswerRefused extends Error {},
  pushCareAnswers: jest.fn(async () => undefined),
  readVisitCareAnswerRows: jest.fn(async () => []),
  restoreCareAnswer: jest.fn(),
  retractVisitSignAnswers: jest.fn(async () => 0),
}));
jest.mock('../../lib/dietTrialFacts', () => ({ readTrialScreenTrialId: jest.fn(async () => null) }));
jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: () => null }));
jest.mock('../../components/vetvisits/VisitReports', () => ({ VisitReports: () => null }));
jest.mock('../../lib/visitPaperwork', () => ({ captureVisitResults: jest.fn() }));
jest.mock('../../lib/vetDocumentCapture', () => ({ isDocumentPickerAvailable: () => true }));

let mockDetail: VetVisitDetail | null = null;
// Vet contacts (CUL-2749 PR-06): off here, so these suites run the shipped screen.
jest.mock('../../hooks/useVetContacts', () => ({ useVetContactsOn: () => false }));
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

const mockDelete = jest.fn<Promise<unknown>, [string]>(async () => ({ retracted: [], bookingId: 'b1' }));
const mockConsequence = jest.fn(async () => ({
  petId: 'p1', visitedAt: '2026-11-14', photoCount: 2, booking: { day: '2026-11-14', questionCount: 2 },
  hasNotes: true, visitQuestionCount: 0, stays: { courses: [], trials: [], documents: [] },
  answersStand: true, reportStart: null,
}));
jest.mock('../../lib/visitDelete', () => {
  const actual = jest.requireActual('../../lib/visitDelete');
  return {
    ...actual,
    deleteVetVisit: (id: string) => mockDelete(id),
    readVisitDeleteConsequence: () => mockConsequence(),
  };
});
jest.mock('../../lib/haptics', () => ({ ...jest.requireActual('../../lib/haptics'), destructiveConfirm: jest.fn() }));

import { router } from 'expo-router';
import { destructiveConfirm } from '../../lib/haptics';
import { syncPendingVetVisits } from '../../lib/sync';
import { VisitDeleteRefused } from '../../lib/visitDelete';
import VetVisitScreen from './[id]';
import { pinSuiteClock } from '../../testUtils/pinnedClock';

// Fixtures here are 2026 dates, shown without a year only inside 2026: pin the year (CUL-3259).
pinSuiteClock();

function visit(): VetVisitDetail {
  return {
    visit: {
      id: 'v1',
      pet_id: 'p1',
      visited_at: '2026-11-14',
      clinic_name: 'Completely Cat Clinic',
      vet_name: null,
      reason: null,
      notes: 'Keep cleaning the left ear.',
      next_visit_at: null,
      deleted_at: null,
    },
    links: {} as VetVisitDetail['links'],
    questions: [],
    medications: [],
    trials: [],
    documents: [],
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDetail = visit();
});

// Correct the visit row 02 (CUL-2817, mock A3): ⋯ holds *Share*, and there is no *Edit*.
async function openConfirm(): Promise<jest.SpyInstance> {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  fireEvent.press(await screen.findByRole('button', { name: 'More options' }));
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Delete Nyx’s visit' }));
  });
  return alert;
}

type AlertButton = { text: string; style?: string; onPress?: () => void };
const buttonsOf = (alert: jest.SpyInstance) => alert.mock.calls[0][2] as AlertButton[];


it('confirms once, from the record, with the loss first and Keep it as the cancel', async () => {
  render(<VetVisitScreen />);
  const alert = await openConfirm();
  expect(mockConsequence).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenCalledTimes(1);
  const [title, body] = alert.mock.calls[0] as [string, string];
  expect(title).toBe('Delete this visit?');
  expect(body).toBe(
    'Its 2 photos from the visit are lost for good, and the Nov 14 booking goes back to Waiting on you with its 2 questions and your notes. ' +
      'Anything you marked as talked about here shows on Home again.',
  );
  expect(buttonsOf(alert).map((b) => [b.text, b.style])).toEqual([['Keep it', 'cancel'], ['Delete', 'destructive']]);
  // The menu is down before the dialog: a dialog over a Modal is the CUL-662 shape.
  expect(screen.queryByRole('button', { name: 'Delete Nyx’s visit' })).toBeNull();
});

it('Keep it writes nothing', async () => {
  render(<VetVisitScreen />);
  const alert = await openConfirm();
  expect(buttonsOf(alert)[0].onPress).toBeUndefined();
  expect(mockDelete).not.toHaveBeenCalled();
});

it('Delete writes once, buzzes on the confirm, pushes the visit, and leaves for the pet\'s vet page', async () => {
  render(<VetVisitScreen />);
  const alert = await openConfirm();
  await act(async () => {
    buttonsOf(alert)[1].onPress!();
    buttonsOf(alert)[1].onPress!(); // a double tap on the dialog is one delete (the page's lock)
  });
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockDelete).toHaveBeenCalledWith('v1');
  expect(destructiveConfirm).toHaveBeenCalled();
  expect(syncPendingVetVisits).toHaveBeenCalled();
  expect(router.replace).toHaveBeenCalledWith({ pathname: '/vet-visits', params: { pet: 'p1' } });
});

it('a visit deleted on another phone meanwhile leaves quietly: what was asked is already true', async () => {
  mockDelete.mockRejectedValueOnce(new VisitDeleteRefused('v1'));
  render(<VetVisitScreen />);
  const alert = await openConfirm();
  await act(async () => {
    buttonsOf(alert)[1].onPress!();
  });
  expect(alert).toHaveBeenCalledTimes(1);
  expect(router.replace).toHaveBeenCalledWith({ pathname: '/vet-visits', params: { pet: 'p1' } });
});

it('a failed delete is said, and the visit stays on screen', async () => {
  mockDelete.mockRejectedValueOnce(new Error('disk I/O error'));
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  render(<VetVisitScreen />);
  const alert = await openConfirm();
  await act(async () => {
    buttonsOf(alert)[1].onPress!();
  });
  expect(alert).toHaveBeenLastCalledWith('That didn’t delete', 'The visit is still here. Try that again in a moment.');
  expect(router.replace).not.toHaveBeenCalled();
  expect(await screen.findByRole('button', { name: 'More options' })).toBeTruthy();
});

// CUL-2951: a *Switched* held for this visit has no page left to name it once the visit is
// deleted, so the delete drops it (the adversarial pass found this line unpinned).
it('a delete drops a switch held for the visit', async () => {
  const { holdSwitch, readHeldSwitch, clearHeldSwitches } = require('../../lib/visitHeldSwitch');
  await clearHeldSwitches();
  await holdSwitch('v1', { trialId: 't1' });
  await holdSwitch('v-other', { trialId: 't9' });
  render(<VetVisitScreen />);
  const alert = await openConfirm();
  const del = alert.mock.calls.find((c) => c[0] === 'Delete this visit?')![2] as AlertButton[];
  await act(async () => {
    del[1].onPress!();
  });
  expect(mockDelete).toHaveBeenCalledWith('v1');
  await waitFor(async () => expect(await readHeldSwitch('v1')).toBeNull());
  expect(await readHeldSwitch('v-other')).toEqual({ trialId: 't9' });
  await clearHeldSwitches();
});
