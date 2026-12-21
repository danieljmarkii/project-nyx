import { Modal } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { VetVisitDetail } from '../../lib/vetVisits';
import { SEP_16_TRIAL_ID, SEP_16_VISIT_ID, sep16Visit } from '../../components/vetvisits/visitPageFixture';
import { clearHeldSwitches, holdSwitch } from '../../lib/visitHeldSwitch';

// Correct the visit row 05 (CUL-2821; spec §4.5 CV-05, CV-02.6): the visit page hosts the
// three link sheets. The sheets' own behaviour is their component tests, and the rule and
// the writers are `lib/visitClaim.test.ts` and `lib/visitLinkWrites.test.ts`. What is
// pinned here is the WIRING: which row opens which sheet, that the page never presents
// two Modals, that a door out of a sheet dismisses it first, that a write re-reads the
// page, and that focus goes back to the row a sheet opened from.

// The trial setup opens here only after *Switched* on the day (row 11); its picker pulls in storage.
jest.mock('../../components/profile/StartTrialModal', () => ({ StartTrialModal: () => null }));
// Read only when a switch is held for the visit (CUL-2951): the trial the visit linked runs on.
jest.mock('../../lib/dietTrialSetup', () => ({
  ...jest.requireActual('../../lib/dietTrialSetup'),
  getActiveTrialForPet: jest.fn(async () => ({ id: 'sep16-held-trial' })),
}));
jest.mock('../../components/profile/AddMedicationModal', () => ({ AddMedicationModal: () => null }));
jest.mock('../../lib/visitConcernAnswer', () => ({
  readConcernsToOffer: jest.fn(async () => []),
  answerConcernAtVisit: jest.fn(),
}));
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
jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: () => null }));

// The record's pet is Nyx; the ACTIVE pet is Miso, so anything taken off the active pet shows.
const PETS = [
  { id: 'pet-nyx', name: 'Nyx', species: 'cat' },
  { id: 'pet-miso', name: 'Miso', species: 'cat' },
];
jest.mock('../../store/petStore', () => ({
  usePetStore: (sel: (s: unknown) => unknown) => sel({ pets: PETS, activePet: PETS[1] }),
  resolveRecordPetName: (pets: Array<{ id: string; name: string }>, id: string | null | undefined) =>
    (id ? pets.find((p) => p.id === id)?.name : null) || 'your pet',
}));

let mockContactsOn = false;
jest.mock('../../hooks/useVetContacts', () => ({ useVetContactsOn: () => mockContactsOn }));
const mockTurn = jest.fn(async (_id: string, _channel: string): Promise<string[]> => []);
jest.mock('../../lib/visitChannel', () => ({
  HOME_KEEPS_ASKING: { title: 'Home will keep asking', body: 'body' },
  turnVisitIntoContact: (id: string, channel: string) => mockTurn(id, channel),
}));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/sync', () => ({
  syncPendingVetVisits: jest.fn(() => Promise.resolve()),
  syncPendingMedications: jest.fn(() => Promise.resolve()),
  syncPendingDietTrials: jest.fn(() => Promise.resolve()),
  syncPendingVetDocuments: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../components/vetvisits/VisitReports', () => ({ VisitReports: () => null }));
jest.mock('../../lib/visitPaperwork', () => ({ captureVisitResults: jest.fn() }));
jest.mock('../../lib/vetDocumentCapture', () => ({ isDocumentPickerAvailable: () => true }));
jest.mock('../../lib/dietTrialFacts', () => ({ readTrialScreenTrialId: jest.fn(async () => null) }));
jest.mock('../../lib/careAnswers', () => ({
  ...jest.requireActual('../../lib/careAnswers'),
  readVisitCareAnswerRows: jest.fn(async () => []),
  pushCareAnswers: jest.fn(async () => undefined),
}));
const mockFocus = jest.fn((_node: unknown) => true);
jest.mock('../../lib/a11yFocus', () => ({ focusAccessibility: (node: unknown) => mockFocus(node), focusAccessibilityOnTap: (node: unknown) => mockFocus(node) }));

let mockDetail: VetVisitDetail | null = null;
const mockReadDetail = jest.fn(async () => mockDetail);
const mockCandidates = jest.fn();
const mockAttach = jest.fn();
const mockTakeOff = jest.fn();
jest.mock('../../lib/vetVisits', () => {
  const actual = jest.requireActual('../../lib/vetVisits');
  return {
    ...actual,
    readVetVisitDetail: () => mockReadDetail(),
    readAppointmentForVisit: jest.fn(async () => null),
    readRecheckBooking: jest.fn(async () => null),
    readVisitConsequence: jest.fn(async () => ({ isLatest: false, dayRelation: 'before_today' })),
    readAttachCandidates: (...a: unknown[]) => mockCandidates(...a),
    attachToVisit: (...a: unknown[]) => mockAttach(...a),
    takeOffVisit: (...a: unknown[]) => mockTakeOff(...a),
    // CUL-3089: the take off and its origin read are one compare-and-set; these suites drive
    // only whether it took (the origin cases are lib/visitLinkActions.test.ts).
    takeOffVisitKeepingOrigin: async (...a: unknown[]) => ((await mockTakeOff(...a)) ? { status: 'took', origin: null } : { status: 'gone' }),
    readMoveTargets: jest.fn(async () => []),
  };
});
jest.mock('../../lib/vetDocumentDetail', () => ({ readVetVisitOptions: jest.fn(async () => []) }));
jest.mock('../../lib/vetDocumentLibrary', () => ({
  linkVetDocumentVisit: jest.fn(),
  takeVetDocumentOffVisit: jest.fn(async () => true),
  refileVetDocumentUnderVisit: jest.fn(async () => true),
}));

import VetVisitScreen from './[id]';
import { AddMedicationModal } from '../../components/profile/AddMedicationModal';
import { StartTrialModal } from '../../components/profile/StartTrialModal';
import { useSnackbarStore } from '../../store/snackbarStore';

const COURSE = { id: 'm-zyrtec', drugName: 'Zyrtec', doseAmount: '5 mg', status: 'active', medicationItemId: null, startedAt: '2026-08-30' };
const INVOICE = { groupId: 'g-invoice', title: 'Nyx - Invoice', kind: 'invoice', documentDate: '2026-09-16' };

/** The Sep 16 fixture with one course and one document on the visit, beside its trial. */
function withLinks(): VetVisitDetail {
  const d = sep16Visit();
  return { ...d, medications: [COURSE], documents: [INVOICE] };
}

const SUITE_NOW = new Date(2026, 10, 29, 12, 0, 0);
const REAL_TIMERS = [
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick',
  'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback',
  'performance', 'hrtime',
] as const;

beforeEach(() => {
  jest.useFakeTimers({ now: SUITE_NOW, doNotFake: [...REAL_TIMERS] });
  jest.clearAllMocks();
  mockContactsOn = false;
  mockDetail = withLinks();
  mockCandidates.mockResolvedValue({ petId: 'pet-nyx', visitDay: '2026-09-16', candidates: [
    { kind: 'course', id: 'm-pred', title: 'Prednisolone', line: 'Started Sep 16, the day of this visit',
      verdict: { allowed: true, how: 'started_on_or_after', startedOn: '2026-09-16' } },
  ] });
  mockAttach.mockResolvedValue(undefined);
  mockTakeOff.mockResolvedValue(true);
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
const modals = (view: ReturnType<typeof render>) => view.UNSAFE_queryAllByType(Modal);
const press = async (testIDOrLabel: { testID?: string; label?: string }) =>
  act(async () => {
    fireEvent.press(testIDOrLabel.testID ? screen.getByTestId(testIDOrLabel.testID) : screen.getByLabelText(testIDOrLabel.label as string));
  });

describe('Add to this visit (CV-05.1, CV-02.6)', () => {
  it('opens the page’s own sheet for THIS visit and the record’s pet, and never How did it go?', async () => {
    const view = await renderLoaded();
    expect(modals(view)).toHaveLength(0);
    await press({ label: 'Add — Add to this visit' });
    expect(modals(view)).toHaveLength(1);
    expect(mockCandidates).toHaveBeenCalledWith(SEP_16_VISIT_ID);
    // Nyx, the visit's pet, with Miso active.
    expect(await screen.findByText('Already on Nyx’s record')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('an attach re-reads the page, so the plan shows the item', async () => {
    await renderLoaded();
    await press({ label: 'Add — Add to this visit' });
    await screen.findByTestId('attach-row-m-pred-attach');
    const readsBefore = mockReadDetail.mock.calls.length;
    await press({ testID: 'attach-row-m-pred-attach' });
    await waitFor(() => expect(mockReadDetail.mock.calls.length).toBeGreaterThan(readsBefore));
    expect(mockAttach).toHaveBeenCalledWith('course', 'm-pred', SEP_16_VISIT_ID);
  });

  it('Something new starts a medication HERE, in the page’s one Modal, with this visit as origin (CV-13.2)', async () => {
    const view = await renderLoaded();
    await press({ label: 'Add — Add to this visit' });
    await press({ testID: 'add-to-visit-new-medication' });
    // The sheet came down before the setup went up (C-14): its Modal is gone, and the setup
    // (stubbed here, so it draws none) is the only layer the page presents (CUL-662).
    expect(screen.queryByTestId('add-to-visit-new-medication')).toBeNull();
    expect(modals(view)).toHaveLength(0);
    const setup = view.UNSAFE_getByType(AddMedicationModal);
    expect(setup.props.petId).toBe(sep16Visit().visit.pet_id);
    expect(setup.props.vetVisitId).toBe(SEP_16_VISIT_ID);
    // No door to the retired screen.
    expect(router.push).not.toHaveBeenCalled();
  });

  it('Something new starts a trial HERE too', async () => {
    const view = await renderLoaded();
    await press({ label: 'Add — Add to this visit' });
    await press({ testID: 'add-to-visit-new-trial' });
    const setup = view.UNSAFE_getByType(StartTrialModal);
    expect(setup.props.vetVisitId).toBe(SEP_16_VISIT_ID);
    expect(router.push).not.toHaveBeenCalled();
  });
});

// CUL-2951: a held *Switched* is named once per open, never once per re-read, and never over
// the setup that is finishing it.
describe('a held switch on the Visited face (CUL-2951, code review)', () => {
  const NOT_SET_UP = 'The new trial isn’t set up';
  const notices = (alert: jest.SpyInstance) => alert.mock.calls.filter((c) => c[0] === NOT_SET_UP).length;
  beforeEach(async () => {
    await clearHeldSwitches();
    await holdSwitch(SEP_16_VISIT_ID, { trialId: 'sep16-held-trial' });
  });
  afterEach(async () => {
    await clearHeldSwitches();
  });

  it('is named once on open; a re-read after *Later* (an attach) says nothing more', async () => {
    const { Alert } = require('react-native');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderLoaded();
    await waitFor(() => expect(notices(alert)).toBe(1));
    await press({ label: 'Add — Add to this visit' });
    await screen.findByTestId('attach-row-m-pred-attach');
    const readsBefore = mockReadDetail.mock.calls.length;
    await press({ testID: 'attach-row-m-pred-attach' });
    await waitFor(() => expect(mockReadDetail.mock.calls.length).toBeGreaterThan(readsBefore));
    await act(async () => undefined);
    expect(notices(alert)).toBe(1);
  });

  it('on a call, *Set it up* goes to the contact screen’s plan, which owns the setup there', async () => {
    const { Alert } = require('react-native');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockContactsOn = true;
    const base = withLinks();
    mockDetail = { ...base, visit: { ...base.visit, channel: 'phone' } };
    // A call draws the contact body, not the visit page's testID.
    render(<VetVisitScreen />);
    await waitFor(() => expect(notices(alert)).toBe(1));
    const call = alert.mock.calls.find((c) => c[0] === NOT_SET_UP)!;
    const setUp = (call[2] as Array<{ text: string; onPress?: () => void }>).find((b) => b.text === 'Set it up')!;
    act(() => setUp.onPress!());
    expect(router.push).toHaveBeenCalledWith(`/vet-visits/after?visit=${SEP_16_VISIT_ID}&at=plan`);
  });

  it('*Something new* → a trial: the setup closed early names the held switch again', async () => {
    const { Alert } = require('react-native');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const view = await renderLoaded();
    await waitFor(() => expect(notices(alert)).toBe(1));
    alert.mockClear();
    await press({ label: 'Add — Add to this visit' });
    await press({ testID: 'add-to-visit-new-trial' });
    const setup = view.UNSAFE_getByType(StartTrialModal);
    // Closed early from that door, it is named again: the owner just left it.
    await act(async () => {
      (setup.props.onClose as () => void)();
    });
    await waitFor(() => expect(notices(alert)).toBe(1));
  });
});

describe('a plan row opens its sheet (CV-05.2, CV-05.3)', () => {
  it('a course row opens the linked item sheet for that course', async () => {
    const view = await renderLoaded();
    await press({ testID: 'visit-plan-course-m-zyrtec' });
    expect(modals(view)).toHaveLength(1);
    expect(screen.getByTestId('linked-item-sheet')).toBeTruthy();
    expect(screen.getByText('Tied to this visit. Changing that leaves the medication itself as it is.')).toBeTruthy();
  });

  it('Take off writes for THIS visit, closes the sheet and re-reads the page', async () => {
    const view = await renderLoaded();
    await press({ testID: `visit-plan-trial-${SEP_16_TRIAL_ID}` });
    const readsBefore = mockReadDetail.mock.calls.length;
    await press({ testID: 'linked-item-take-off' });
    await waitFor(() => expect(modals(view)).toHaveLength(0));
    expect(mockTakeOff).toHaveBeenCalledWith('trial', SEP_16_TRIAL_ID, SEP_16_VISIT_ID);
    expect(mockReadDetail.mock.calls.length).toBeGreaterThan(readsBefore);
  });

  it('closing returns VoiceOver’s focus to the row that opened the sheet', async () => {
    await renderLoaded();
    const row = screen.getByTestId('visit-plan-course-m-zyrtec');
    await press({ testID: 'visit-plan-course-m-zyrtec' });
    mockFocus.mockClear();
    await press({ testID: 'linked-item-sheet-done' });
    await act(async () => {
      jest.advanceTimersByTime(0);
      await new Promise((r) => setTimeout(r, 5));
    });
    // The node handed to the focus helper is the row's own host node.
    const focused = mockFocus.mock.calls.map((c) => c[0] as { props?: { testID?: string } });
    expect(focused.some((n) => n?.props?.testID === row.props.testID)).toBe(true);
  });
});

describe('a paperwork row opens its sheet (CV-05.4)', () => {
  it('opens the paperwork sheet, and Open it dismisses the sheet before the route', async () => {
    const view = await renderLoaded();
    await press({ testID: 'visit-paperwork-g-invoice' });
    expect(modals(view)).toHaveLength(1);
    expect(screen.getByTestId('paperwork-sheet')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    await press({ testID: 'paperwork-open' });
    expect(modals(view)).toHaveLength(0);
    expect((router.push as jest.Mock).mock.calls).toEqual([['/vet-document/g-invoice']]);
  });

  it('Take off un-files it from THIS visit and re-reads the page', async () => {
    const view = await renderLoaded();
    await press({ testID: 'visit-paperwork-g-invoice' });
    await press({ testID: 'paperwork-take-off' });
    await waitFor(() => expect(modals(view)).toHaveLength(0));
    const lib = require('../../lib/vetDocumentLibrary');
    expect(lib.takeVetDocumentOffVisit).toHaveBeenCalledWith('g-invoice', SEP_16_VISIT_ID);
  });
});

describe('the page presents ONE Modal at a time (CUL-662)', () => {
  it('a fact sheet and a link sheet never stand together, whichever opens second', async () => {
    const view = await renderLoaded();
    await press({ testID: 'visit-fact-reason' });
    expect(modals(view)).toHaveLength(1);
    expect(screen.getByTestId('visit-sheet-reason')).toBeTruthy();
    await press({ testID: 'visit-plan-course-m-zyrtec' });
    expect(modals(view)).toHaveLength(1);
    expect(screen.queryByTestId('visit-sheet-reason')).toBeNull();
    expect(screen.getByTestId('linked-item-sheet')).toBeTruthy();
    await press({ testID: 'visit-fact-reason' });
    expect(modals(view)).toHaveLength(1);
    expect(screen.queryByTestId('linked-item-sheet')).toBeNull();
  });
});

// CUL-2835, carried onto the page by row 13 (CUL-2825) when its old screen retired: with the
// vet contacts switch on, the ⋯ menu can say a saved visit was a call, text or email.
describe('⋯ → this visit was a call, text or email (the vet contacts switch)', () => {
  it('switch off: the menu holds Share and no channel row', async () => {
    await renderLoaded();
    await press({ testID: 'visit-more' });
    expect(screen.getByTestId('visit-menu-share')).toBeTruthy();
    expect(screen.queryByTestId('visit-menu-channel')).toBeNull();
  });

  it('switch on: Phone goes through the one writer, for THIS visit, then the page re-reads', async () => {
    mockContactsOn = true;
    await renderLoaded();
    await press({ testID: 'visit-more' });
    const readsBefore = mockReadDetail.mock.calls.length;
    await act(async () => {
      fireEvent.press(screen.getByText('Phone'));
    });
    expect(mockTurn).toHaveBeenCalledTimes(1);
    expect(mockTurn).toHaveBeenCalledWith(SEP_16_VISIT_ID, 'phone');
    await waitFor(() => expect(mockReadDetail.mock.calls.length).toBeGreaterThan(readsBefore));
  });

  it('says so when the change took an answer back', async () => {
    mockContactsOn = true;
    mockTurn.mockResolvedValueOnce(['vomit']);
    const { Alert } = require('react-native');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderLoaded();
    await press({ testID: 'visit-more' });
    await act(async () => {
      fireEvent.press(screen.getByText('Phone'));
    });
    expect(alert).toHaveBeenCalledWith('Home will keep asking', 'body');
  });

  it('a failed change is said, and the page reads what stands', async () => {
    mockContactsOn = true;
    mockTurn.mockRejectedValueOnce(new Error('refused'));
    const { Alert } = require('react-native');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderLoaded();
    await press({ testID: 'visit-more' });
    const readsBefore = mockReadDetail.mock.calls.length;
    await act(async () => {
      fireEvent.press(screen.getByText('Phone'));
    });
    expect(alert).toHaveBeenCalledWith('That didn’t save', 'Try that again in a moment.');
    await waitFor(() => expect(mockReadDetail.mock.calls.length).toBeGreaterThan(readsBefore));
  });
});
