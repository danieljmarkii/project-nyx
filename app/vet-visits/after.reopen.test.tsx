import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AfterVisitScreen from './after';
import { clearHeldSwitches, readHeldSwitch } from '../../lib/visitHeldSwitch';
import { router } from 'expo-router';
import { AddMedicationModal } from '../../components/profile/AddMedicationModal';
import { formatVisitDate } from '../../lib/vetVisits';
import type { ActiveCourse, AppointmentDetail, KeepLink, LocalVetVisit, VisitConsequence, VisitLinkedCourse, VisitLinkedTrial } from '../../lib/vetVisits';
import { pinSuiteClock } from '../../testUtils/pinnedClock';

// Fixtures here are 2026 dates, shown without a year only inside 2026: pin the year (CUL-3259).
pinSuiteClock();

// CUL-2754 (After the visit PR-02, §4.4 R1/R3/R5, ACs 14 to 16 and 21): a SAVED visit
// reopens on How did it go? by its id.
//
// What is pinned here, each a way the reopen could quietly damage a record:
//   • It never writes a second `vet_visits` row (both create paths are spied, and neither
//     may run), with a booking behind the visit and without one.
//   • An old visit offers no chip on a course it did not start: *Keep* links first-wins, so
//     a chip there would let September's visit claim October's prescription (AC 15).
//   • A *Done* with nothing changed writes nothing, so `updated_at` cannot move and win an
//     LWW race over a real edit on another phone (AC 16). Leaving keeps what was typed.
//   • Every write is under the VISIT's pet, whatever the store's active pet is (AC 21).
//   • The report-window note asks the record about the date in the picker (moved here from
//     the retired edit screen's suite, which pinned the same four claims).

let mockParams: Record<string, string> = { visit: 'v-sep' };
const mockRedirect = jest.fn();
jest.mock('expo-router', () => ({
  Redirect: (props: { href: unknown }) => {
    mockRedirect(props.href);
    return null;
  },
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) },
  useFocusEffect: (cb: () => void | (() => void)) => {
    const { useEffect } = require('react');
    useEffect(() => cb(), []);
  },
  useLocalSearchParams: () => mockParams,
}));

// Vet contacts (CUL-2767): the flag is OFF unless a test turns it on, so every shipped case
// below is the flag-off screen. The Signal cache is the saved moment's live-warning read.
let mockContactsOn = false;
// CUL-2835's chips are switched on in the build since PR-10 (lib/vetContactAfter
// VISIT_CHANNEL_CHIPS_ON); the suite drives both states through this switch.
let mockChipsOn = false;
jest.mock('../../lib/vetContactAfter', () => {
  const actual = jest.requireActual('../../lib/vetContactAfter');
  return Object.defineProperty({ ...actual }, 'VISIT_CHANNEL_CHIPS_ON', { get: () => mockChipsOn, enumerable: true });
});
jest.mock('../../hooks/useVetContacts', () => ({ useVetContactsOn: () => mockContactsOn }));
// The moment's "anything open?" read is its own module (lib/vetContactMoment, unit-tested there);
// here it answers what each test sets, and records which pets it was asked about.
let mockOpenWarning = true;
const mockContactOpen = jest.fn(async (_petIds: readonly string[]) => mockOpenWarning);
jest.mock('../../lib/vetContactMoment', () => ({
  contactHasOpenWarning: (petIds: readonly string[]) => mockContactOpen(petIds),
}));

jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

jest.mock('../../lib/sync', () => ({
  syncPendingMedications: jest.fn(async () => undefined),
  syncPendingVetAppointments: jest.fn(async () => undefined),
  syncPendingVetVisits: jest.fn(async () => undefined),
  syncPendingVetDocuments: jest.fn(async () => undefined),
}));
jest.mock('../../lib/storage', () => ({ getSignedUrls: jest.fn(async () => new Map()) }));
jest.mock('../../lib/haptics', () => ({ commitVisit: jest.fn(), destructiveConfirm: jest.fn() }));
jest.mock('../../lib/visitPaperwork', () => ({
  captureVisitPaperwork: jest.fn(async () => ({ groupId: null, skipped: null })),
  captureContactDocuments: (...args: unknown[]) => mockCaptureContact(...args),
  forgetPaperwork: jest.fn(async () => undefined),
  readPaperworkFor: jest.fn(async () => []),
}));
jest.mock('../../lib/vetDocumentLibrary', () => ({ linkVetDocumentVisit: jest.fn(async () => undefined) }));
jest.mock('../../lib/medicationSetup', () => ({ endRegimen: jest.fn(async () => undefined) }));
// The two setup sheets are stood in for: what is asserted is the props the screen hands
// them (the pet, the visit), and their own suites cover what they render.
jest.mock('../../components/profile/AddMedicationModal', () => ({ AddMedicationModal: () => null }));
let mockTrialSheet: Record<string, unknown> | null = null;
jest.mock('../../components/profile/StartTrialModal', () => ({
  StartTrialModal: (props: Record<string, unknown>) => {
    mockTrialSheet = props;
    return null;
  },
}));

let mockActiveTrial: { id: string; startedAt: string; targetDurationDays: number; foodLabel: string | null } | null = null;
jest.mock('../../lib/dietTrialSetup', () => {
  const actual = jest.requireActual('../../lib/dietTrialSetup');
  return {
    ...actual,
    getActiveTrialForPet: jest.fn(async () => mockActiveTrial),
    endActiveTrial: jest.fn(async () => undefined),
    extendTrial: (input: unknown) => mockExtendTrial(input),
  };
});

let mockVisit: LocalVetVisit | null = null;
let mockDocs: Array<{ groupId: string; title: string | null; kind: string; documentDate: string | null }> = [];
let mockTicks = new Set<string>();
const mockExtendTrial = jest.fn(async (_input: unknown) => undefined);
const mockCaptureContact = jest.fn(async (..._args: unknown[]) => ({ groupId: null as string | null, skipped: null }));
let mockBooking: AppointmentDetail | null = null;
let mockCourses: ActiveCourse[] = [];
let mockPlan: { courses: VisitLinkedCourse[]; trials: VisitLinkedTrial[] } = { courses: [], trials: [] };
let mockTrialLink: string | null = null;
let mockRecheckBooking: { id: string; scheduledAt: string; when: string; where: string } | null = null;
const mockReadRecheckBooking = jest.fn(async (_visit: unknown) => mockRecheckBooking);
let mockNamedBookings: Array<{ id: string; day: string; where: string }> | 'throws' = [];
const mockReadNamedBookings = jest.fn(async (_visit: unknown) => {
  if (mockNamedBookings === 'throws') throw new Error('db down');
  return mockNamedBookings;
});
const mockClearRecheck = jest.fn(async (_id: string) => {
  const was = mockVisit?.next_visit_at ?? null;
  if (mockVisit) mockVisit = { ...mockVisit, next_visit_at: null };
  return was;
});
const mockRestoreRecheck = jest.fn(async (_id: string, day: string) => {
  if (!mockVisit || mockVisit.next_visit_at) return false;
  mockVisit = { ...mockVisit, next_visit_at: day };
  return true;
});
let mockConsequence: VisitConsequence = { isLatest: false, dayRelation: 'before_today' };
let mockConsequenceThrows = false;
let mockDeferred: { promise: Promise<VisitConsequence>; settle: (c: VisitConsequence) => void } | null = null;
const mockReadConsequence = jest.fn();
const mockUpdateVisit = jest.fn(async (_id: string, _patch: Record<string, unknown>) => undefined);
const mockLinkCourse = jest.fn(async (_id: string, _visit: string): Promise<KeepLink> => ({ linked: false, refused: null }));
const mockLogVetVisit = jest.fn(async () => 'second-visit');
const mockLogFromAppointment = jest.fn(async () => 'second-visit');

jest.mock('../../lib/vetVisits', () => {
  // Pure helpers stay REAL (`visitFieldsPatch`, the formatters, `clampVisitDate`): they
  // decide what the screen writes, and stubbing them would test the stub (C-34).
  const actual = jest.requireActual('../../lib/vetVisits');
  return {
    ...actual,
    readVetVisitDetail: jest.fn(async () =>
      mockVisit
        ? {
            visit: mockVisit,
            links: { medicationNames: [], trialCount: 0, documentCount: 1, hasNextVisit: false },
            questions: [],
            medications: [],
            trials: [],
            documents: mockDocs,
          }
        : null,
    ),
    readAppointmentForVisit: jest.fn(async () => mockBooking),
    readAppointmentById: jest.fn(async () => null),
    readActiveCourses: jest.fn(async () => mockCourses),
    readVisitPlanRecord: jest.fn(async () => mockPlan),
    readTrialVisitLink: jest.fn(async () => mockTrialLink),
    readVisitPrefill: jest.fn(async () => ({ clinicName: null, vetName: null, suggestedDate: null })),
    readVisitConsequence: (...args: unknown[]) => {
      mockReadConsequence(...args);
      if (mockDeferred) return mockDeferred.promise;
      if (mockConsequenceThrows) return Promise.reject(new Error('db down'));
      return Promise.resolve(mockConsequence);
    },
    repairRefusedVisitLinks: jest.fn(async () => 0),
    logVetVisit: () => mockLogVetVisit(),
    logVisitFromAppointment: () => mockLogFromAppointment(),
    linkCourseToVisit: (id: string, visit: string) => mockLinkCourse(id, visit),
    linkTrialToVisit: jest.fn(async () => ({ linked: false, refused: null })),
    updateVisitDetails: (id: string, patch: Record<string, unknown>) => mockUpdateVisit(id, patch),
    bookVetAppointment: jest.fn(async () => 'appt-new'),
    readRecheckBooking: (visit: unknown) => mockReadRecheckBooking(visit),
    // CUL-2822: the recheck sheet's read and its two writers, over the one mutable record.
    readRecheckBookingsToName: (visit: unknown) => mockReadNamedBookings(visit),
    clearVisitRecheck: (id: string) => mockClearRecheck(id),
    restoreVisitRecheck: (id: string, day: string) => mockRestoreRecheck(id, day),
  };
});

let mockConcerns: Array<{ sign: string; title: string; state: string; answerableFrom: string | null }> = [];
let mockAnswered = new Set<string>();
const mockRecordCareAnswer = jest.fn(async (_input: Record<string, unknown>) => 'answer-1');
jest.mock('../../lib/careVisitConcerns', () => ({
  readHomeConcerns: jest.fn(async () => mockConcerns),
  readCareVisitTicks: jest.fn(async () => mockTicks),
  clearCareVisitTicksFor: jest.fn(async () => undefined),
}));
let mockRetracted: string[] = [];
const mockRetractVisit = jest.fn(async (_id: string) => mockRetracted);
jest.mock('../../lib/careAnswers', () => ({
  // The refusal class the screen catches (CUL-2829), and the retraction a channel flip runs.
  CareAnswerRefused: class CareAnswerRefused extends Error {},
  retractVisitCareAnswers: (id: string) => mockRetractVisit(id),
  recordCareAnswer: (input: Record<string, unknown>) => mockRecordCareAnswer(input),
  readVisitCareAnswers: jest.fn(async () => mockAnswered),
  pushCareAnswers: jest.fn(async () => undefined),
}));

jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ onChange }: { onChange: (e: unknown, d?: Date) => void }) => <View testID="picker" pickerPick={onChange} />,
  };
});

const PET_A = { id: 'pet-a', name: 'Nyx', species: 'cat' };
const PET_B = { id: 'pet-b', name: 'Juniper', species: 'cat' };
let mockStoreState: { pets: typeof PET_A[]; activePet: typeof PET_A | null };
jest.mock('../../store/petStore', () => ({
  usePetStore: (sel: (s: unknown) => unknown) => sel(mockStoreState),
  resolveRecordPetName: (pets: Array<{ id: string; name: string }>, id: string | null) =>
    (id ? pets.find((p) => p.id === id)?.name : null) || 'your pet',
}));

/** A day `n` days back, as the DATE key the column holds, anchored to now (C-29). */
function dayKeyBack(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function dayBack(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(12, 0, 0, 0);
  return d;
}

function savedVisit(over: Partial<LocalVetVisit> = {}): LocalVetVisit {
  return {
    id: 'v-sep',
    pet_id: 'pet-a',
    visited_at: dayKeyBack(60),
    clinic_name: 'Completely Cat Clinic',
    vet_name: 'Dr Miller',
    reason: null,
    notes: 'Left ear has dirt in it.',
    next_visit_at: null,
    deleted_at: null,
    // Every writer names the channel (PR-03); NULL is an older build's row, pinned on its own.
    channel: 'in_clinic',
    ...over,
  };
}

/** The same record as a phone call: the one kind this screen still opens for (CUL-2825). */
function savedCall(over: Partial<LocalVetVisit> = {}): LocalVetVisit {
  return savedVisit({ channel: 'phone', ...over });
}

function course(over: Partial<ActiveCourse> = {}): ActiveCourse {
  return {
    id: 'motozol', petId: 'pet-a', medicationItemId: null, drugName: 'Motozol', doseAmount: 'left ear',
    route: null, dosesPerDay: 1, scheduleNotes: null, indication: null, prescribedBy: null,
    startedAt: dayKeyBack(60), targetDurationDays: null, targetDurationDoses: null, vetVisitId: 'v-sep',
    ...over,
  };
}

const NOTE = /Moving this date moves where/;

async function openReopen() {
  render(<AfterVisitScreen />);
  await screen.findByText('Done');
}

async function moveDateTo(day: Date) {
  fireEvent.press(screen.getByLabelText(/^Visit date,/));
  await act(async () => {
    fireEvent(screen.getByTestId('picker'), 'pickerPick', {}, day);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { visit: 'v-sep' };
  mockVisit = savedVisit();
  mockBooking = null;
  mockCourses = [];
  mockPlan = { courses: [], trials: [] };
  mockActiveTrial = null;
  mockTrialLink = null;
  mockRecheckBooking = null;
  mockNamedBookings = [];
  mockConsequence = { isLatest: false, dayRelation: 'before_today' };
  mockConsequenceThrows = false;
  mockDeferred = null;
  mockConcerns = [];
  mockAnswered = new Set();
  mockStoreState = { pets: [PET_A, PET_B], activePet: PET_A };
  mockDocs = [{ groupId: 'doc-1', title: null, kind: 'other', documentDate: null }];
  mockTicks = new Set();
  mockContactsOn = false;
  mockOpenWarning = true;
  mockRetracted = [];
  mockChipsOn = false;
});

// ── §4.4 R5: nothing typed is lost (AC 16) ──────────────────────────────────────
// The app's lifecycle, captured: `AppState` is the one exit no focus cleanup sees (R5).
let mockAppStateListeners: Array<(s: string) => void> = [];
beforeEach(() => {
  mockAppStateListeners = [];
  const { AppState } = require('react-native');
  jest.spyOn(AppState, 'addEventListener').mockImplementation((...args: unknown[]) => {
    mockAppStateListeners.push(args[1] as (s: string) => void);
    return { remove: jest.fn() };
  });
});

// ── §4.4 R2: the recheck is a date until the owner books it (AC 17, CUL-1150) ───
// Row 13 (CUL-2825; CV-13.2): How did it go? retired. The route lets in a call, text or
// email and nothing else; every other request is the one page's.
describe('CV-13.2: the route opens for a contact and sends everything else to the one page', () => {
  async function settle() {
    render(<AfterVisitScreen />);
    await act(async () => {});
  }

  it('an exam goes to its page, and none of this screen is drawn', async () => {
    mockVisit = savedVisit();
    await settle();
    expect(mockRedirect).toHaveBeenCalledWith('/vet-visits/v-sep');
    expect(screen.queryByText('How did it go?')).toBeNull();
    expect(screen.queryByText('Done')).toBeNull();
  });

  it('a record whose channel this phone never learned goes to the page (never read as a contact)', async () => {
    mockVisit = savedVisit({ channel: null });
    await settle();
    expect(mockRedirect).toHaveBeenCalledWith('/vet-visits/v-sep');
    expect(screen.queryByText('What did the vet say?')).toBeNull();
  });

  it('a read that fails goes to the page, which has its own retry', async () => {
    const { readVetVisitDetail } = require('../../lib/vetVisits');
    readVetVisitDetail.mockImplementationOnce(async () => { throw new Error('db down'); });
    await settle();
    expect(mockRedirect).toHaveBeenCalledWith('/vet-visits/v-sep');
  });

  it('a booking goes to its page without a read: the old Take notes handoff lands on the Today face', async () => {
    mockParams = { appointment: 'appt-1' };
    const { readVetVisitDetail } = require('../../lib/vetVisits');
    await settle();
    expect(mockRedirect).toHaveBeenCalledWith('/vet-visits/appt-1');
    expect(readVetVisitDetail).not.toHaveBeenCalled();
  });

  it('no id at all goes to the vet page', async () => {
    mockParams = {};
    await settle();
    expect(mockRedirect).toHaveBeenCalledWith('/vet-visits');
  });

  it('a call opens here, with no redirect', async () => {
    mockVisit = savedCall();
    await openReopen();
    expect(screen.getByText('What did the vet say?')).toBeTruthy();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('writes no care answer from this file, whatever the record', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, 'after.tsx'), 'utf8') as string;
    expect(source).not.toMatch(/recordCareAnswer|answerVisitConcern|answerConcernAtVisit/);
  });
});

describe('R2 — the recheck row', () => {
  // A call: the one record this screen still opens for (CUL-2825).
  beforeEach(() => {
    mockVisit = savedCall();
  });

  it('offers the three choices and writes nothing until Set', async () => {
    await openReopen();
    expect(screen.getByText('When does the vet want to see Nyx?')).toBeTruthy();
    fireEvent.press(screen.getByText('6 weeks'));
    fireEvent.press(screen.getByText('2 weeks'));
    expect(mockUpdateVisit).not.toHaveBeenCalled();
    const d = new Date();
    d.setDate(d.getDate() + 14);
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    expect(screen.getByText(new RegExp(`^Around .*${label.split(' ')[1]}`))).toBeTruthy();
  });

  it('the wheel only moves the candidate; its first stop books nothing (CUL-1150)', async () => {
    await openReopen();
    fireEvent.press(screen.getByText('Pick a date'));
    const target = new Date();
    target.setDate(target.getDate() + 40);
    await act(async () => {
      fireEvent(screen.getByTestId('picker'), 'pickerPick', {}, target);
    });
    // Still open, nothing written, and the candidate is the wheel's.
    expect(screen.getByTestId('picker')).toBeTruthy();
    expect(mockUpdateVisit).not.toHaveBeenCalled();
    const key = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
    fireEvent.press(screen.getByText('Set'));
    await waitFor(() => expect(mockUpdateVisit).toHaveBeenCalledWith('v-sep', { nextVisitAt: key }));
  });

  it('Set writes next_visit_at only, and never books an appointment', async () => {
    const { bookVetAppointment } = require('../../lib/vetVisits');
    await openReopen();
    fireEvent.press(screen.getByText('6 weeks'));
    fireEvent.press(screen.getByText('Set'));
    await waitFor(() => expect(screen.getByText('Not booked yet')).toBeTruthy());
    expect(mockUpdateVisit).toHaveBeenCalledTimes(1);
    expect(Object.keys(mockUpdateVisit.mock.calls[0][1] as object)).toEqual(['nextVisitAt']);
    expect(bookVetAppointment).not.toHaveBeenCalled();
    expect(screen.getByText(/^Recheck around /)).toBeTruthy();
  });

  it('Book it opens the booking sheet for this pet, seeded with the date', async () => {
    mockVisit = savedCall({ next_visit_at: '2026-10-28' });
    await openReopen();
    fireEvent.press(screen.getByLabelText('Book it — Recheck around Oct 28'));
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith({
        pathname: '/vet-visits',
        params: { pet: 'pet-a', add: 'booked', reason: 'recheck', on: '2026-10-28' },
      }),
    );
  });

  it('once a booking answers it, the row reads the booking, never "not booked"', async () => {
    mockVisit = savedCall({ next_visit_at: '2026-10-28' });
    mockRecheckBooking = { id: 'appt-2', scheduledAt: '2026-10-29T13:30:00.000Z', when: 'Thu, Oct 29 · 9:30 am', where: 'Completely Cat Clinic' };
    await openReopen();
    await waitFor(() => expect(screen.getByLabelText('Next visit, Thu, Oct 29 · 9:30 am · Booked · Completely Cat Clinic')).toBeTruthy());
    expect(screen.queryByText('Not booked yet')).toBeNull();
    expect(screen.queryByText('Book it')).toBeNull();
    expect(mockReadRecheckBooking).toHaveBeenCalledWith(expect.objectContaining({ id: 'v-sep', pet_id: 'pet-a' }));
  });

  it('a later booking never stands in for a recheck the visit does not name (adversarial, QUIET)', async () => {
    // The vet said "recheck in two weeks"; the pet already has an annual booked for later.
    mockVisit = savedCall({ next_visit_at: null });
    mockRecheckBooking = { id: 'appt-annual', scheduledAt: '2027-02-15T14:00:00.000Z', when: 'Mon, Feb 15 · 9:00 am', where: 'Completely Cat Clinic' };
    await openReopen();
    expect(screen.getByText('2 weeks')).toBeTruthy();
    expect(screen.queryByText(/· Booked/)).toBeNull();
    expect(mockReadRecheckBooking).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('2 weeks'));
    fireEvent.press(screen.getByText('Set'));
    await waitFor(() => expect(mockUpdateVisit).toHaveBeenCalledWith('v-sep', { nextVisitAt: expect.any(String) }));
  });

  it('Book it pushes one booking screen however fast it is tapped', async () => {
    mockVisit = savedCall({ next_visit_at: '2026-10-28' });
    await openReopen();
    const book = screen.getByLabelText('Book it — Recheck around Oct 28');
    fireEvent.press(book);
    fireEvent.press(book);
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it('a recheck with no booking found never says booked', async () => {
    mockVisit = savedCall({ next_visit_at: '2026-10-28' });
    await openReopen();
    await waitFor(() => expect(mockReadRecheckBooking).toHaveBeenCalled());
    expect(screen.queryByText(/· Booked/)).toBeNull();
  });
});


// ── Vet contacts PR-05 (CUL-2767): "What did the vet say?" and the saved moment ────────────────
//
// Spec §4.3–4.4, AC 8 and 11 to 14; mock §C. A call, text or email, reopened by its id. The
// shipped cases above are all flag-off; these turn it on unless they say otherwise.


function dayKeyAhead(n: number): string {
  return dayKeyBack(-n);
}

describe('C1 — a call opens as What did the vet say?', () => {
  beforeEach(() => {
    mockContactsOn = true;
    mockParams = { visit: 'c-nov9', fresh: '1' };
    mockVisit = savedVisit({ id: 'c-nov9', channel: 'phone', reason: 'Ear', notes: null, visited_at: dayKeyBack(3) });
    mockDocs = [
      { groupId: 'texts', title: 'Texts', kind: 'other', documentDate: dayKeyBack(3) },
      { groupId: 'drug', title: 'Text with the drug name', kind: 'other', documentDate: dayKeyBack(2) },
    ];
  });

  it('titles the screen, leads with what the vet sent, and drops the visit’s own fields', async () => {
    await openReopen();
    expect(screen.getByText('What did the vet say?')).toBeTruthy();
    expect(screen.queryByText('How did it go?')).toBeNull();
    expect(screen.getByText(/^Phone · \w{3}, \w{3} \d{1,2} · Ear$/)).toBeTruthy();
    // The sheet's Edit owns the day and the place (R12).
    expect(screen.queryByText('When')).toBeNull();
    expect(screen.queryByLabelText('Clinic')).toBeNull();
    // One row per document, each with its own date, then Add more.
    expect(screen.getByLabelText(new RegExp(`^Texts, `))).toBeTruthy();
    expect(screen.getByText('Text with the drug name')).toBeTruthy();
    expect(screen.getByText('Add more')).toBeTruthy();
    expect(screen.queryByText('Paperwork')).toBeNull();
    // What the vet sent comes before The plan, and the notes box after it.
    const tree = JSON.stringify(screen.toJSON());
    expect(tree.indexOf('What the vet sent')).toBeLessThan(tree.indexOf('The plan'));
    expect(tree.indexOf('The plan')).toBeLessThan(tree.indexOf('Your notes'));
    expect(tree.indexOf('What the vet said')).toBe(-1);
    expect(screen.getByText('Start a medicine or supplement')).toBeTruthy();
    expect(screen.getByText('Leave any time. What you typed stays on this call.')).toBeTruthy();
  });

  it('a document opens Vet Files’ own page', async () => {
    await openReopen();
    fireEvent.press(screen.getByText('Texts'));
    expect(router.push).toHaveBeenCalledWith('/vet-document/texts');
  });

  it('a document added here is filed under the contact (AC 8)', async () => {
    mockCaptureContact.mockResolvedValueOnce({ groupId: 'shot', skipped: null });
    const alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(
      (...args: unknown[]) =>
        (args[2] as Array<{ text: string; onPress?: () => void }> | undefined)
          ?.find((b) => b.text === 'Screenshots from Photos')
          ?.onPress?.(),
    );
    await openReopen();
    fireEvent.press(screen.getByLabelText('Add — Add more'));
    await waitFor(() => expect(mockCaptureContact).toHaveBeenCalledWith('pet-a', 'c-nov9', 'photo_library'));
    expect(mockLogVetVisit).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it('prints the drug name as stored, whole, at any length', async () => {
    const LONGEST = 'Mometasone furoate / gentamicin / clotrimazole otic suspension (Mometamax) 15 g';
    mockCourses = [course({ drugName: LONGEST, vetVisitId: null, startedAt: dayKeyBack(3) })];
    await openReopen();
    expect(screen.getByText(LONGEST)).toBeTruthy();
  });

  it('asks nothing about what Home was raising: a contact answers no warning (R5)', async () => {
    mockConcerns = [{ sign: 'vomit', title: 'Vomiting', state: 'raised', answerableFrom: null }];
    await openReopen();
    expect(screen.queryByTestId('after-visit-home-concerns')).toBeNull();
  });
});

// CUL-3061: *Keep* on a course the call may not claim (it began after a later visit) leaves
// it untied, and the saved row says why in the claim line's words, as *Add to this visit*
// does. First wins (another visit already holds it) is not a refusal and reads as it did.
describe('CUL-3061 — a Keep the claim rule refused says why', () => {
  beforeEach(() => {
    mockContactsOn = true;
    mockParams = { visit: 'c-nov9', fresh: '1' };
    mockVisit = savedVisit({ id: 'c-nov9', channel: 'phone', reason: 'Ear', notes: null, visited_at: dayKeyBack(30) });
    mockCourses = [course({ id: 'probiotic', drugName: 'Probiotic', vetVisitId: null, startedAt: dayKeyBack(3) })];
  });

  async function keepThenDone() {
    await openReopen();
    fireEvent.press(screen.getByText('Keep'));
    await waitFor(() => expect(mockLinkCourse).toHaveBeenCalledWith('probiotic', 'c-nov9'));
    await act(async () => {
      fireEvent.press(screen.getByText('Done'));
    });
    await screen.findByText('Probiotic kept');
  }

  it('the row names the claim rule’s reason, not "still on it"', async () => {
    mockLinkCourse.mockResolvedValueOnce({
      linked: false,
      refused: {
        verdict: { allowed: false, reason: 'started_after_visit', startedOn: dayKeyBack(3), afterDay: dayKeyBack(10) },
        visitDay: dayKeyBack(30),
      },
    });
    await keepThenDone();
    expect(
      screen.getByText(`Started ${formatVisitDate(dayKeyBack(3))}, after the ${formatVisitDate(dayKeyBack(10))} visit`),
    ).toBeTruthy();
    expect(screen.queryByText('still on it')).toBeNull();
    expect(screen.queryByText('linked to this visit')).toBeNull();
  });

  it('a course another visit already holds reads as today', async () => {
    mockLinkCourse.mockResolvedValueOnce({ linked: false, refused: null });
    await keepThenDone();
    expect(screen.getByText('still on it')).toBeTruthy();
    expect(screen.queryByText(/^Started /)).toBeNull();
  });
});

describe('C2, C3 — the running trial leads, and Keep going until moves its end (AC 13)', () => {
  beforeEach(() => {
    mockContactsOn = true;
    mockParams = { visit: 'c-nov4', fresh: '1' };
    mockVisit = savedVisit({ id: 'c-nov4', channel: 'phone', reason: 'Trial check in', visited_at: dayKeyBack(1) });
    mockCourses = [course({ id: 'probiotic', drugName: 'Probiotic', vetVisitId: null, startedAt: dayKeyBack(1) })];
  });

  it('puts the trial first, seeds the line from its current end, and writes only a changed day', async () => {
    const start = dayBack(22);
    mockActiveTrial = { id: 't1', startedAt: start.toISOString(), targetDurationDays: 42, foodLabel: 'Hydrolyzed salmon' };
    await openReopen();
    const tree = JSON.stringify(screen.toJSON());
    expect(tree.indexOf('Hydrolyzed salmon')).toBeLessThan(tree.indexOf('Probiotic'));
    // On a contact Keep going until IS the extend door; no Extended chip beside it.
    expect(screen.queryByText('Extended')).toBeNull();
    const endKey = dayKeyAhead(42 - 23);
    const line = screen.getByText(/^Keep going until /);
    expect(mockExtendTrial).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText(`Change — ${line.props.children}`));
    const later = dayBack(-(42 - 23 + 7));
    await act(async () => {
      fireEvent(screen.getByTestId('picker'), 'pickerPick', { type: 'set' }, later);
    });
    // A pick STAGES the day: nothing is written until the explicit press (R6's shape).
    expect(mockExtendTrial).not.toHaveBeenCalled();
    expect(screen.getByText(/Keep going until .* · was /)).toBeTruthy();
    fireEvent.press(screen.getByText('Extend the trial'));
    await waitFor(() =>
      expect(mockExtendTrial).toHaveBeenCalledWith({ trialId: 't1', targetDurationDays: 49, vetDirected: true }),
    );
    expect(endKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // The row settles to the new end and names the old one.
    await waitFor(() => expect(screen.getByText(/Keep going until .* · was /)).toBeTruthy());
  });

  it('an extend the claim rule refused says why on the saved row (CUL-3061)', async () => {
    const { linkTrialToVisit } = jest.requireMock('../../lib/vetVisits') as { linkTrialToVisit: jest.Mock };
    linkTrialToVisit.mockResolvedValueOnce({
      linked: false,
      refused: {
        verdict: { allowed: false, reason: 'started_after_visit', startedOn: dayKeyBack(22), afterDay: dayKeyBack(25) },
        visitDay: dayKeyBack(1),
      },
    });
    mockActiveTrial = { id: 't1', startedAt: dayBack(22).toISOString(), targetDurationDays: 42, foodLabel: 'Hydrolyzed salmon' };
    await openReopen();
    const line = screen.getByText(/^Keep going until /);
    fireEvent.press(screen.getByLabelText(`Change — ${line.props.children}`));
    await act(async () => {
      fireEvent(screen.getByTestId('picker'), 'pickerPick', { type: 'set' }, dayBack(-(42 - 23 + 7)));
    });
    fireEvent.press(screen.getByText('Extend the trial'));
    await waitFor(() => expect(mockExtendTrial).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText(/Keep going until .* · was /)).toBeTruthy());
    await act(async () => {
      fireEvent.press(screen.getByText('Done'));
    });
    expect(
      await screen.findByText(`Started ${formatVisitDate(dayKeyBack(22))}, after the ${formatVisitDate(dayKeyBack(25))} visit`),
    ).toBeTruthy();
    expect(screen.queryByText('still running')).toBeNull();
  });

  it('a refused end is said, never silent (code review: no panel on a contact)', async () => {
    const { TrialWindowRefused } = jest.requireActual('../../lib/dietTrialSetup');
    mockActiveTrial = { id: 't1', startedAt: dayBack(22).toISOString(), targetDurationDays: 42, foodLabel: 'Hydrolyzed salmon' };
    mockExtendTrial.mockRejectedValueOnce(
      new TrialWindowRefused({ reason: 'not_forward', requestedDays: 49, floorDays: 56, currentTargetDays: 56, dayCounter: 23 }),
    );
    const alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => undefined);
    await openReopen();
    const line = screen.getByText(/^Keep going until /);
    fireEvent.press(screen.getByLabelText(`Change — ${line.props.children}`));
    await act(async () => {
      fireEvent(screen.getByTestId('picker'), 'pickerPick', { type: 'set' }, dayBack(-(42 - 23 + 7)));
    });
    fireEvent.press(screen.getByText('Extend the trial'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('The trial didn’t change', expect.any(String)));
    alert.mockRestore();
  });

  it('a trial whose end has passed says so rather than "keep going until" a past day', async () => {
    mockActiveTrial = { id: 't1', startedAt: dayBack(50).toISOString(), targetDurationDays: 42, foodLabel: 'Hydrolyzed salmon' };
    await openReopen();
    expect(screen.getByText(/^The trial’s window ended /)).toBeTruthy();
    expect(screen.queryByText(/^Keep going until /)).toBeNull();
  });

  it('a trial with no readable window offers no Keep going until (C3)', async () => {
    mockActiveTrial = { id: 't1', startedAt: 'not a date', targetDurationDays: 42, foodLabel: 'Hydrolyzed salmon' };
    await openReopen();
    expect(screen.getByText('Hydrolyzed salmon')).toBeTruthy();
    expect(screen.queryByText(/^Keep going until /)).toBeNull();
  });
});

// CUL-2951: *Switched* on a contact opens the same setup. Held for the visit until a trial
// starts, so a kill in the setup is named on the visit page's next open.
describe('CUL-2951 — Switched on a contact is held until a trial starts', () => {
  beforeEach(async () => {
    mockContactsOn = true;
    mockTrialSheet = null;
    mockParams = { visit: 'c-nov4', fresh: '1' };
    mockVisit = savedVisit({ id: 'c-nov4', channel: 'phone', reason: 'Trial check in', visited_at: dayKeyBack(1) });
    mockActiveTrial = { id: 't1', startedAt: dayBack(22).toISOString(), targetDurationDays: 42, foodLabel: 'Hydrolyzed salmon' };
    await clearHeldSwitches();
  });

  it('opening the setup holds the switch for the visit, and a start drops it', async () => {
    await openReopen();
    fireEvent.press(screen.getByText('Switched'));
    await waitFor(() => expect(mockTrialSheet).not.toBeNull());
    expect(await readHeldSwitch('c-nov4')).toEqual({ trialId: 't1' });

    await act(async () => {
      await (mockTrialSheet?.onStarted as (id: string) => Promise<void>)('t2');
    });
    await waitFor(async () => expect(await readHeldSwitch('c-nov4')).toBeNull());
  });
});

describe('C4, C5 — the saved moment never closes what is open (AC 12)', () => {
  beforeEach(() => {
    mockContactsOn = true;
    mockParams = { visit: 'c-1', fresh: '1' };
    mockVisit = savedVisit({ id: 'c-1', channel: 'email', pet_id: 'pet-a', notes: null });
  });

  const BANNED = /handled|\bdone\b|all set/i;

  async function finish() {
    await openReopen();
    fireEvent.press(screen.getByText('Done'));
    await screen.findByText('Nyx’s email is saved');
  }

  it('a live warning: no check, Home unchanged, the safety line', async () => {
    mockOpenWarning = true;
    await finish();
    expect(screen.getByTestId('saved-mark-neutral', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('saved-mark-check')).toBeNull();
    expect(screen.getByText('Nothing on Home changes because you emailed.')).toBeTruthy();
    expect(screen.getByLabelText('If Nyx is worse, don’t wait. Call your vet today.')).toBeTruthy();
    const words = JSON.stringify(screen.toJSON()).replace(/"Done"/g, '');
    expect(words).not.toMatch(BANNED);
    expect(router.back).not.toHaveBeenCalled();
  });

  it('asks about every pet the contact was about (Also about, B3), and names them in the safety line', async () => {
    mockParams = { visit: 'c-1', fresh: '1', also: 'pet-b' };
    await finish();
    expect(mockContactOpen).toHaveBeenCalledWith(['pet-a', 'pet-b']);
    expect(screen.getByLabelText('If Nyx or Juniper is worse, don’t wait. Call your vet today.')).toBeTruthy();
  });

  it('nothing open keeps the shipped check and the no-exam line (C5)', async () => {
    mockOpenWarning = false;
    await finish();
    expect(screen.getByTestId('saved-mark-check')).toBeTruthy();
    expect(screen.getByText('It goes on Nyx’s vet report as an email. No exam.')).toBeTruthy();
    expect(screen.getByText('On this phone now — backs up when you’re online')).toBeTruthy();
  });

  it('an older contact reopened without fresh goes back, with no moment', async () => {
    mockParams = { visit: 'c-1' };
    await openReopen();
    fireEvent.press(screen.getByText('Done'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(screen.queryByText('Nyx’s email is saved')).toBeNull();
  });
});

describe('CUL-2829 instance 1 — a care answer never names a call, text or email', () => {
  it('writes no answer against a phone record, even flag-off with a tick waiting', async () => {
    mockContactsOn = false;
    mockVisit = savedVisit({ channel: 'phone' });
    mockBooking = {
      id: 'appt-1', pet_id: 'pet-a', scheduled_at: new Date(2026, 8, 16, 10, 30).toISOString(),
      clinic_name: null, vet_name: null, reason: null, notes_draft: null,
      questions: null, vet_visit_id: 'v-sep', cancelled_at: null, deleted_at: null,
    };
    mockTicks = new Set(['vomit']);
    mockConcerns = [{ sign: 'vomit', title: 'Vomiting', state: 'raised', answerableFrom: null }];
    await openReopen();
    expect(screen.queryByTestId('after-visit-home-concerns')).toBeNull();
    fireEvent.press(screen.getByText('Done'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(mockRecordCareAnswer).not.toHaveBeenCalled();
  });
});

describe('CUL-2835 — a visit can say it was a call (AC 19’s in-app return trip)', () => {
  beforeEach(() => {
    mockChipsOn = true;
  });

  it('the build ships them on (PR-10, CUL-2842 landed with them)', () => {
    expect(jest.requireActual('../../lib/vetContactAfter').VISIT_CHANNEL_CHIPS_ON).toBe(true);
  });

  // CUL-2830 (PM ruling 2026-11-20): the switch gates the chips; the RECORD decides the words.
  it('flag off: no chips, and a phone record still reads as the call it is', async () => {
    mockVisit = savedVisit({ channel: 'phone' });
    await openReopen();
    expect(screen.queryByText('How did you hear from the vet?')).toBeNull();
    expect(screen.getByText('What did the vet say?')).toBeTruthy();
    expect(screen.queryByText('How did it go?')).toBeNull();
  });

  it('flag on, a contact shows no chips (its own Edit owns the channel)', async () => {
    mockContactsOn = true;
    mockVisit = savedVisit({ channel: 'text' });
    await openReopen();
    expect(screen.queryByText('How did you hear from the vet?')).toBeNull();
  });
});

// ── CUL-2822 (CV-06.1, CV-06.2): the recheck can be changed or cleared ───────────────────────
describe('the recheck’s sheet on How did it go?', () => {
  // A call: the one record this screen still opens for (CUL-2825).
  beforeEach(() => {
    mockVisit = savedCall();
  });

  const { useSnackbarStore } = require('../../store/snackbarStore');
  const { Modal } = require('react-native');
  afterEach(() => useSnackbarStore.getState().hide());

  async function openSheet() {
    mockVisit = savedCall({ next_visit_at: '2026-10-28' });
    await openReopen();
    fireEvent.press(screen.getByTestId('recheck-row-open'));
    await screen.findByTestId('recheck-sheet');
  }

  it('the row opens the sheet over the record’s bookings, and it is the only Modal', async () => {
    mockNamedBookings = [{ id: 'appt-7', day: 'Oct 28', where: 'Completely Cat Clinic' }];
    await openSheet();
    expect(mockReadNamedBookings).toHaveBeenCalledWith(expect.objectContaining({ id: 'v-sep', pet_id: 'pet-a' }));
    expect(screen.getByText('There is a booking on Oct 28')).toBeTruthy();
    expect(screen.UNSAFE_getAllByType(Modal)).toHaveLength(1);
  });

  it('a bookings read that fails still opens the sheet, and never reads as "none"', async () => {
    mockNamedBookings = 'throws';
    await openSheet();
    expect(screen.getByTestId('recheck-sheet-bookings-unread')).toBeTruthy();
  });

  it('Clear writes null through the one clear, books and cancels nothing, and the row goes back to asking', async () => {
    await openSheet();
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
    });
    expect(mockClearRecheck).toHaveBeenCalledWith('v-sep');
    await waitFor(() => expect(screen.queryByText('Recheck around Oct 28')).toBeNull());
    expect(screen.getByText('2 weeks')).toBeTruthy();
    expect(screen.queryByTestId('recheck-sheet')).toBeNull();
    // Never through the generic field writer with a date, and never a booking.
    expect(mockUpdateVisit.mock.calls.filter((c) => 'nextVisitAt' in c[1])).toEqual([]);
    expect(mockReadRecheckBooking).toHaveBeenCalledTimes(1);
  });

  it('Undo puts the date back on the row', async () => {
    // A bare call would drop the pinned year (CUL-3666).
    jest.useFakeTimers({ now: Date.now() });
    try {
      await openSheet();
      await act(async () => {
        fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
      });
      await act(async () => {
        jest.advanceTimersByTime(400);
      });
      const payload = useSnackbarStore.getState().payload;
      expect(payload.message).toBe('Recheck cleared · Oct 28');
      await act(async () => {
        await payload.onAction();
      });
      expect(mockRestoreRecheck).toHaveBeenCalledWith('v-sep', '2026-10-28');
      await waitFor(() => expect(screen.getByText('Recheck around Oct 28')).toBeTruthy());
    } finally {
      jest.useRealTimers();
    }
  });

  it('leaving the screen takes the Undo with it, so it cannot fire over a page that would not show it', async () => {
    // A bare call would drop the pinned year (CUL-3666).
    jest.useFakeTimers({ now: Date.now() });
    try {
      mockVisit = savedCall({ next_visit_at: '2026-10-28' });
      const view = render(<AfterVisitScreen />);
      await screen.findByText('Done');
      fireEvent.press(screen.getByTestId('recheck-row-open'));
      await screen.findByTestId('recheck-sheet');
      await act(async () => {
        fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
      });
      await act(async () => {
        jest.advanceTimersByTime(400);
      });
      expect(useSnackbarStore.getState().visible).toBe(true);
      view.unmount();
      expect(useSnackbarStore.getState().visible).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  // Adversarial pass 2 (mutants M8, M13): the two halves of the re-sync nothing pinned.
  it('a refused clear whose re-read fails changes nothing on screen: the date the record holds stays', async () => {
    await openSheet();
    mockClearRecheck.mockImplementationOnce(async () => null);
    const { readVetVisitDetail } = require('../../lib/vetVisits');
    readVetVisitDetail.mockImplementationOnce(async () => { throw new Error('db down'); });
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
    });
    await waitFor(() => expect(screen.queryByTestId('recheck-sheet')).toBeNull());
    expect(screen.getByText('Recheck around Oct 28')).toBeTruthy();
    expect(screen.queryByText('2 weeks')).toBeNull();
  });

  it('after an Undo over a booked recheck, the screen re-reads the one booked predicate', async () => {
    // A bare call would drop the pinned year (CUL-3666).
    jest.useFakeTimers({ now: Date.now() });
    try {
      mockRecheckBooking = { id: 'appt-2', scheduledAt: '2026-10-29T13:30:00.000Z', when: 'Thu, Oct 29 · 9:30 am', where: 'Completely Cat Clinic' };
      await openSheet();
      await act(async () => {
        fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
      });
      await act(async () => {
        jest.advanceTimersByTime(400);
      });
      const reads = mockReadRecheckBooking.mock.calls.length;
      await act(async () => {
        await useSnackbarStore.getState().payload.onAction();
      });
      await waitFor(() => expect(screen.getByLabelText('Next visit, Thu, Oct 29 · 9:30 am · Booked · Completely Cat Clinic')).toBeTruthy());
      expect(mockReadRecheckBooking.mock.calls.length).toBeGreaterThan(reads);
    } finally {
      jest.useRealTimers();
    }
  });

  it('Set from the sheet moves the date and books nothing', async () => {
    await openSheet();
    fireEvent.press(screen.getByText('6 weeks'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-set'));
    });
    const sets = mockUpdateVisit.mock.calls.filter((c) => 'nextVisitAt' in c[1]);
    expect(sets).toHaveLength(1);
    expect(sets[0][1].nextVisitAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(sets[0][1].nextVisitAt).not.toBe('2026-10-28');
    await waitFor(() => expect(screen.queryByTestId('recheck-sheet')).toBeNull());
  });

  it('a named booking’s door closes the sheet, then opens that booking', async () => {
    mockNamedBookings = [{ id: 'appt-7', day: 'Oct 28', where: 'Completely Cat Clinic' }];
    await openSheet();
    fireEvent.press(screen.getByTestId('recheck-sheet-booking-appt-7'));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/vet-visits/edit-appointment?appointment=appt-7'));
    expect(screen.queryByTestId('recheck-sheet')).toBeNull();
  });

  it('Book it from the sheet closes it and opens the one booking flow, seeded', async () => {
    await openSheet();
    fireEvent.press(screen.getByTestId('recheck-sheet-book'));
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith({
        pathname: '/vet-visits',
        params: { pet: 'pet-a', add: 'booked', reason: 'recheck', on: '2026-10-28' },
      }),
    );
    expect(screen.queryByTestId('recheck-sheet')).toBeNull();
  });
});
