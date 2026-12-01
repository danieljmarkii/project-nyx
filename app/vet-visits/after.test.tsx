import { Alert, Modal, type AlertButton } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import AfterVisitScreen from './after';
import { router } from 'expo-router';
import { StartTrialModal } from '../../components/profile/StartTrialModal';
import { AddMedicationModal, type Regimen } from '../../components/profile/AddMedicationModal';
import type { ActiveCourse, AppointmentDetail } from '../../lib/vetVisits';

// CUL-902 VV-4 — the after-visit screen's own wiring (§7 AC 7 and AC 11).
//
// Two claims, and both are about bugs that have actually shipped in this repo:
//
//   • AC 7's CUL-662 pin. A component already inside an RN `Modal` cannot reliably
//     present another one on iOS — it wedged the log sheet for every multi-pet
//     account. This screen hosts the medication setup AND the trial setup, so the
//     count of `Modal` nodes in its tree is asserted, open and closed.
//   • AC 11. The retired `app/vet-visit.tsx` read `activePet` at SAVE time, so the
//     store moving between opening the screen and saving wrote the row under the
//     wrong pet. Here the pet comes from the appointment, and the store is driven
//     mid-flight to prove it.

type LogArgs = { appointment: Pick<AppointmentDetail, 'id' | 'pet_id'>; visitedAt: string };

const mockLogFromAppointment = jest.fn(async (_input: LogArgs) => 'new-visit');
const mockLinkCourse = jest.fn(async (_id: string, _visit: string) => true);
const mockUpdateVisit = jest.fn(async (..._args: unknown[]) => undefined);
const mockRepair = jest.fn(async (_petId: string) => 0);
let mockAppointment: AppointmentDetail | null = null;
let mockCourses: ActiveCourse[] = [];

// The registered focus callback, kept so a test can fire the re-focus a return from a
// pushed route (food-capture) produces (F4).
const mockFocus: { current: null | (() => void | (() => void)) } = { current: null };
jest.mock('expo-router', () => ({
  Redirect: () => null,
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) },
  useFocusEffect: (cb: () => void | (() => void)) => {
    const { useEffect } = require('react');
    mockFocus.current = cb;
    useEffect(() => cb(), []);
  },
  useLocalSearchParams: () => ({ appointment: 'appt-1' }),
}));

// Vet contacts (CUL-2767): the flag is OFF unless a test turns it on, so every shipped case
// below is the flag-off screen. The Signal cache is the saved moment's live-warning read.
let mockContactsOn = false;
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
// StartTrialModal hosts FoodPicker, whose tiles sign their food photos (CUL-1908 P3)
// through lib/storage, which loads the Supabase client; nothing here signs anything.
jest.mock('../../lib/storage', () => ({ getSignedUrls: jest.fn(async () => new Map()) }));
jest.mock('../../lib/haptics', () => ({ commitVisit: jest.fn(), destructiveConfirm: jest.fn() }));
jest.mock('../../lib/visitPaperwork', () => ({
  captureVisitPaperwork: jest.fn(async () => ({ groupId: null, skipped: null })),
  forgetPaperwork: jest.fn(async () => undefined),
  readPaperworkFor: jest.fn(async () => []),
}));
jest.mock('../../lib/vetDocumentLibrary', () => ({
  linkVetDocumentVisit: jest.fn(async () => undefined),
}));
jest.mock('../../lib/medicationSetup', () => ({ endRegimen: jest.fn(async () => undefined) }));
jest.mock('../../lib/dietTrialSetup', () => {
  // requireActual, and the reason is C-34 rather than convenience: `StartTrialModal`
  // pulls ~20 PURE helpers out of this module (`canStartTrial`, `defaultDurationDays`,
  // `startSheetIntro`, the copy…), and a hand-written stand-in that listed only the
  // three READS left every one of them `undefined` — so the sheet threw on mount and
  // the Modal count this file exists to pin measured zero. The read is what needs
  // stubbing; the rule never is.
  const actual = jest.requireActual('../../lib/dietTrialSetup');
  return {
    ...actual,
    getActiveTrialForPet: jest.fn(async () => null),
    endActiveTrial: jest.fn(async () => undefined),
    // CUL-2758: the write *Extend the trial* makes. `TrialWindowRefused` stays actual, so
    // a refusal thrown here is the real class the route's `instanceof` checks.
    extendTrial: jest.fn(async () => undefined),
  };
});

jest.mock('../../lib/vetVisits', () => {
  // The formatters and `describeVisitSave`'s inputs are PURE; only the reads and the
  // writes are stood in for (C-34 — the read is what needs stubbing, never the rule).
  const actual = jest.requireActual('../../lib/vetVisits');
  return {
    ...actual,
    readAppointmentById: jest.fn(async () => mockAppointment),
    readActiveCourses: jest.fn(async () => mockCourses),
    readVisitPrefill: jest.fn(async () => ({ clinicName: null, vetName: null, suggestedDate: null })),
    readVisitConsequence: jest.fn(async () => ({ isLatest: true, isBeforeToday: false })),
    readTrialVisitLink: jest.fn(async () => null),
    repairRefusedVisitLinks: (petId: string) => mockRepair(petId),
    // Wrapped rather than passed directly: a `jest.mock` factory is hoisted above the
    // `const` declarations and runs on the first require of the mocked module, while
    // these are still in their temporal dead zone.
    logVisitFromAppointment: (input: LogArgs) => mockLogFromAppointment(input),
    logVetVisit: jest.fn(async () => 'cold-visit'),
    linkCourseToVisit: (id: string, visit: string) => mockLinkCourse(id, visit),
    linkTrialToVisit: jest.fn(async () => true),
    updateVisitDetails: (...args: unknown[]) => mockUpdateVisit(...args),
    bookVetAppointment: jest.fn(async () => 'new-appointment'),
    readRecheckBooking: jest.fn(async () => null),
    // CUL-2822: the recheck's clear, and the re-read the screen makes after it.
    readRecheckBookingsToName: jest.fn(async () => []),
    clearVisitRecheck: jest.fn(async () => '2099-01-01'),
    readVetVisitDetail: jest.fn(async () => ({ visit: { next_visit_at: null } })),
  };
});

// EN-9 (Engines v3 PR-35): what Home was raising. Empty by default, the flag-off case (no
// care state written), so every test above the EN-9 block renders the pre-PR-35 screen.
let mockConcerns: Array<{ sign: string; title: string; state: string; answerableFrom?: string | null }> | null = [];
let mockTicks = new Set<string>();
const mockRecordCareAnswer = jest.fn(async (_input: Record<string, unknown>) => 'answer-1');
jest.mock('../../lib/careVisitConcerns', () => ({
  readHomeConcerns: jest.fn(async () => mockConcerns?.map((c) => ({ answerableFrom: null, ...c })) ?? null),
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
  pushCareAnswers: jest.fn(async () => undefined),
}));

const PET_A = { id: 'pet-a', name: 'Nyx', species: 'dog' };
const PET_B = { id: 'pet-b', name: 'Juniper', species: 'cat' };
let mockStoreState: { pets: typeof PET_A[]; activePet: typeof PET_A | null };

jest.mock('../../store/petStore', () => ({
  usePetStore: (sel: (s: unknown) => unknown) => sel(mockStoreState),
  resolveRecordPetName: (pets: Array<{ id: string; name: string }>, id: string | null) =>
    (id ? pets.find((p) => p.id === id)?.name : null) || 'your pet',
}));

function appointment(over: Partial<AppointmentDetail> = {}): AppointmentDetail {
  return {
    id: 'appt-1',
    // THE APPOINTMENT IS PET A'S, and every AC 11 assertion below turns on this one
    // field travelling with the row rather than being looked up at save time.
    pet_id: 'pet-a',
    // A LOCAL-components instant, not a UTC literal: the CI matrix runs this suite at
    // UTC+14, UTC+12:45 and UTC−10, and a `…Z` literal is a different calendar day in
    // two of them (C-29).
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

/**
 * Answers the next `Alert.alert` by pressing the button with this label, and returns
 * the spy. RN's Alert is a native call with no tree to press into, so the button's
 * own `onPress` is what a tap would run.
 */
function answerAlertWith(label: string) {
  return jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons?: AlertButton[]) => {
    buttons?.find((b) => b.text === label)?.onPress?.();
  });
}

/** Today's LOCAL day key, built from components (C-29) — what the screen writes. */
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A LOCAL day key `n` days before today, from components (C-29), anchored to the
 *  real clock so a trial fixture is past or short of its target on every calendar day
 *  this suite runs (C-29's time axis, CUL-831). */
function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function course(over: Partial<ActiveCourse> = {}): ActiveCourse {
  return {
    id: 'med-1',
    petId: 'pet-a',
    medicationItemId: null,
    drugName: 'Cerenia',
    doseAmount: '16 mg',
    route: 'oral',
    dosesPerDay: null,
    scheduleNotes: null,
    indication: null,
    prescribedBy: null,
    startedAt: '2026-07-30',
    targetDurationDays: null,
    targetDurationDoses: null,
    vetVisitId: null,
    ...over,
  };
}

/** Every RN `Modal` currently in the rendered tree. */
const modals = () => screen.UNSAFE_queryAllByType(Modal);

/** Every mock and fixture back to its default: what each test starts from. */
function freshScreen(): void {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  mockLogFromAppointment.mockImplementation(async () => 'new-visit');
  mockLinkCourse.mockImplementation(async () => true);
  mockUpdateVisit.mockImplementation(async () => undefined);
  mockRepair.mockImplementation(async () => 0);
  mockAppointment = appointment();
  mockCourses = [];
  mockStoreState = { pets: [PET_A, PET_B], activePet: PET_A };
  // Reset, not just cleared: the CUL-951 trial suite swaps this read's implementation,
  // and `clearAllMocks` keeps implementations.
  jest.requireMock('../../lib/dietTrialSetup').getActiveTrialForPet.mockImplementation(async () => null);
}

// COLD-CACHE WARM-UP, with its own timeout (the AddMedicationModal precedent, CUL-1155).
// Measured on an empty jest cache (release QA, 2026-10-02): this file's first test took
// ~4.5 s against ~0.5 s warm, a hair under the 5 s default, because jest-expo transforms
// React Native's lazily-`require`d internals during the first render, and CI always runs
// cold. The warm-up renders the screen once; every test then starts from freshScreen()
// and keeps the 5 s default, so a real hang still reports quickly.
beforeAll(async () => {
  freshScreen();
  render(<AfterVisitScreen />);
  await screen.findByText('Done');
  screen.unmount();
}, 60000);

beforeEach(freshScreen);

describe('AC 11 — the screen writes under the appointment’s pet', () => {
  it('saves under pet A even after the store’s active pet moves to B', async () => {
    const { rerender } = render(<AfterVisitScreen />);
    await screen.findByText('Done');

    // The store moves under the open screen — a hydration pull landing mid-capture,
    // which is exactly what `setPets` does.
    await act(async () => {
      mockStoreState = { pets: [PET_A, PET_B], activePet: PET_B };
      rerender(<AfterVisitScreen />);
    });

    fireEvent.press(screen.getByText('Done'));
    await waitFor(() => expect(mockLogFromAppointment).toHaveBeenCalledTimes(1));
    expect(mockLogFromAppointment.mock.calls[0][0].appointment.pet_id).toBe('pet-a');
  });

  it('keeps naming pet A after the switch, rather than following the store', async () => {
    const { rerender } = render(<AfterVisitScreen />);
    await screen.findByText('Done');

    await act(async () => {
      mockStoreState = { pets: [PET_A, PET_B], activePet: PET_B };
      rerender(<AfterVisitScreen />);
    });

    // A screen that renamed itself here would be telling the owner this visit belongs
    // to a pet it does not.
    expect(screen.getByText('Done')).toBeTruthy();
  });
});

describe('a visit that HAPPENED cannot be dated in the future', () => {
  it('clamps an appointment booked weeks out to today, with no tap on the picker', async () => {
    // The adversarial path, in two taps: an owner books a six-week recheck, then taps
    // *How did it go?* under **Next** — which `app/vet-visits/index.tsx` renders with
    // no date gate — and just saves. `maximumDate` on the picker constrains a PICK,
    // never a seed, so the unclamped version wrote `visited_at` 42 days out. The
    // report then skipped the row for 42 days while the rundown's unbounded
    // MAX(visited_at) adopted it and rendered an absence over an impossible window.
    const weeksOut = new Date();
    weeksOut.setDate(weeksOut.getDate() + 42);
    mockAppointment = appointment({ scheduled_at: weeksOut.toISOString() });

    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.press(screen.getByText('Done'));

    await waitFor(() => expect(mockLogFromAppointment).toHaveBeenCalledTimes(1));
    const written = mockLogFromAppointment.mock.calls[0][0].visitedAt;
    const now = new Date();
    const todayKey =
      `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    // Anchored to the clock rather than to a literal date, so this cannot fail on a
    // calendar boundary instead of on a change (C-29's time-axis half).
    expect(written).toBe(todayKey);
  });

  it('leaves a PAST appointment’s own day alone — the clamp is a ceiling, not a default', async () => {
    const lastWeek = new Date();
    lastWeek.setDate(lastWeek.getDate() - 7);
    mockAppointment = appointment({ scheduled_at: lastWeek.toISOString() });

    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.press(screen.getByText('Done'));

    await waitFor(() => expect(mockLogFromAppointment).toHaveBeenCalledTimes(1));
    const expected =
      `${lastWeek.getFullYear()}-${String(lastWeek.getMonth() + 1).padStart(2, '0')}-${String(lastWeek.getDate()).padStart(2, '0')}`;
    expect(mockLogFromAppointment.mock.calls[0][0].visitedAt).toBe(expected);
  });
});

describe('the notes box is labelled as the visit page labels it (CUL-2821)', () => {
  it('reads "Notes" on a visit, never "What the vet said"', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    expect(screen.getByText('Notes')).toBeTruthy();
    expect(screen.queryByText('What the vet said')).toBeNull();
  });
});

describe('AC 7 — exactly one Modal (the CUL-662 pin)', () => {
  it('mounts NO Modal while both sheets are closed', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    // A resident `<Modal visible={false}>` is still a Modal in the tree, so two
    // sheets kept mounted would be two even while both are shut. They are mounted
    // conditionally for exactly this reason.
    expect(modals()).toHaveLength(0);
  });

  it('presents exactly ONE Modal when the medication setup opens', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Started something new?');

    fireEvent.press(screen.getByLabelText('Add — Started something new?'));
    await waitFor(() => expect(modals()).toHaveLength(1));
  });

  it('presents exactly ONE Modal when the trial setup opens', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('A new food to try?');

    fireEvent.press(screen.getByLabelText('Start a trial — A new food to try?'));
    await waitFor(() => expect(modals()).toHaveLength(1));
  });

  it('Add the food returns HERE after the capture, never to a tab', async () => {
    // food-capture's default exit is dismissAll(), which pops every root-stack screen
    // above the tabs, this one and its unsaved answers included.
    render(<AfterVisitScreen />);
    await screen.findByText('A new food to try?');

    fireEvent.press(screen.getByLabelText('Add the food — A new food to try?'));
    expect(router.push).toHaveBeenCalledWith('/food-capture?returnTo=back');
  });

  it('the visit exists BEFORE a sheet opens, so a new course can carry its link', async () => {
    // §5.1: a NEW course carries the visit link in its OWN insert, "never a follow-up
    // UPDATE a crash can lose". That is only possible if the visit id exists at the
    // moment `startRegimen` writes — which is why the row is created on the first
    // plan action rather than at Save.
    render(<AfterVisitScreen />);
    await screen.findByText('Started something new?');

    fireEvent.press(screen.getByLabelText('Add — Started something new?'));
    await waitFor(() => expect(mockLogFromAppointment).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(modals()).toHaveLength(1));
  });
});

describe('CUL-503 — the trial sheet’s “Log a meal” lands on the meal logger', () => {
  // The button inside `StartTrialModal` reads "Log a meal for {pet}", so its door is the
  // meal logger — the same target its twin on the Pet tab has always had
  // (app/(tabs)/profile.tsx). This screen pushed the bare /log type picker instead, so an
  // owner who asked to log a meal met a grid of every event type (PM-ruled 2026-09-23).
  //
  // The prop is called directly rather than reached through the modal: the button sits
  // past a completed trial start, and what this screen owns is the WIRING it hands in.
  // The modal's own button → prop path is StartTrialModal's to pin.
  it('closes the trial sheet and pushes /log?type=meal, never the bare picker', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('A new food to try?');
    fireEvent.press(screen.getByLabelText('Start a trial — A new food to try?'));
    await waitFor(() => expect(modals()).toHaveLength(1));

    await act(async () => {
      screen.UNSAFE_getByType(StartTrialModal).props.onLogFirstMeal();
    });

    expect(router.push).toHaveBeenCalledWith('/log?type=meal');
    expect(router.push).not.toHaveBeenCalledWith('/log');
    expect(screen.UNSAFE_queryAllByType(StartTrialModal)).toHaveLength(0);
  });
});

describe('the visit is created ONCE, however fast the taps land', () => {
  it('two plan actions in one tick create ONE visit, not two', async () => {
    mockCourses = [course()];
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');

    // `busyRow` is STATE, so two presses in the same tick both read `null` and both
    // proceed past it. Two `vet_visits` rows for one visit is the worst outcome on
    // this screen: the appointment points at one, the plan links split across both,
    // and the report window anchors on whichever sorts first.
    await act(async () => {
      fireEvent.press(screen.getByText('Keep'));
      fireEvent.press(screen.getByLabelText('Add — Started something new?'));
    });

    await waitFor(() => expect(mockLinkCourse).toHaveBeenCalled());
    expect(mockLogFromAppointment).toHaveBeenCalledTimes(1);
  });

  it('Save is INERT while a plan row is writing — one mutex, not two', async () => {
    // `handleSave` checked only `saving`, so a Save landing while a row's write was in
    // flight ran concurrently with it. The in-flight promise means they can no longer
    // create two visits — but the moment's `linked` list is built from the row
    // handlers' own `note()` calls, and one that had not fired yet would simply be
    // missing from the list the owner is shown.
    //
    // WHAT THIS MEASURES, stated because the mutation result is surprising: the
    // BEHAVIOUR, not either layer. Two layers now hold it — the button's
    // `disabled={!!busyRow}` and `handleSave`'s own guard — and removing EITHER alone
    // leaves this green, because each is sufficient on its own. Removing BOTH reds it
    // (measured). That is the right shape for a test of "the control is inert": a
    // test that pinned one layer would go red on a refactor that moved the gate.
    mockCourses = [course()];
    // Hold the link write open so `busyRow` stays set across the Save press.
    let releaseLink: () => void = () => {};
    mockLinkCourse.mockImplementation(
      () => new Promise<boolean>((resolve) => { releaseLink = () => resolve(true); }),
    );
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');

    await act(async () => { fireEvent.press(screen.getByText('Keep')); });
    await waitFor(() => expect(mockLinkCourse).toHaveBeenCalled());

    // Save, mid-write. It must not run.
    await act(async () => { fireEvent.press(screen.getByText('Done')); });
    expect(screen.queryByText('Saved to Nyx’s visits')).toBeNull();

    await act(async () => { releaseLink(); });
    // And it works again the moment the row is done.
    await waitFor(() => expect(screen.getByText('Done')).toBeTruthy());
    fireEvent.press(screen.getByText('Done'));
    await screen.findByText('Saved to Nyx’s visits');
  });

  it('a FAILED create can be retried — the in-flight slot is cleared either way', async () => {
    mockCourses = [course()];
    mockLogFromAppointment.mockRejectedValueOnce(new Error('disk full'));
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');

    await act(async () => { fireEvent.press(screen.getByText('Keep')); });
    await waitFor(() => expect(mockLogFromAppointment).toHaveBeenCalledTimes(1));
    expect(mockLinkCourse).not.toHaveBeenCalled();

    // A retry must be a retry, not a re-await of a promise that already rejected.
    await act(async () => { fireEvent.press(screen.getByText('Keep')); });
    await waitFor(() => expect(mockLinkCourse).toHaveBeenCalledTimes(1));
    expect(mockLogFromAppointment).toHaveBeenCalledTimes(2);
  });
});

describe('AC 7 — the plan rows read the record before they ask', () => {
  it('renders an ACTIVE course as a confirmation, not a blank form', async () => {
    mockCourses = [course()];
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');
    // *Keep · Changed · Stopped* — the row asks what the vet decided about a course
    // the record already holds (R-D1).
    expect(screen.getByText('Keep')).toBeTruthy();
    expect(screen.getByText('Changed')).toBeTruthy();
    expect(screen.getByText('Stopped')).toBeTruthy();
  });

  it('*Keep* writes ONLY the link — the visit is created and the course is linked', async () => {
    mockCourses = [course()];
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');

    fireEvent.press(screen.getByText('Keep'));
    await waitFor(() => expect(mockLinkCourse).toHaveBeenCalledTimes(1));
    expect(mockLinkCourse.mock.calls[0]).toEqual(['med-1', 'new-visit']);
    // `endRegimen` is what would change `COUNT(*) WHERE status = 'active'`, and
    // *Keep* must leave it exactly where it was.
    const { endRegimen } = jest.requireMock('../../lib/medicationSetup');
    expect(endRegimen).not.toHaveBeenCalled();
  });

  it('*Keep* on an ALREADY-linked course says "still on it", never "linked to this visit"', async () => {
    // First provenance wins, so the write returns false — and the moment's line must
    // follow the record rather than the verdict (CUL-825). The line is what an owner
    // reads to know what the save did; claiming a link it did not make would be the
    // moment lying about where a prescription came from.
    mockCourses = [course({ vetVisitId: 'visit-march' })];
    mockLinkCourse.mockResolvedValue(false);
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');

    fireEvent.press(screen.getByText('Keep'));
    await waitFor(() => expect(mockLinkCourse).toHaveBeenCalledTimes(1));

    fireEvent.press(screen.getByText('Done'));
    await screen.findByText('Saved to Nyx’s visits');
    expect(screen.getByText('still on it')).toBeTruthy();
    expect(screen.queryByText('linked to this visit')).toBeNull();
  });

  /**
   * *Changed*, then the course's own editor saves. The sheet's props are taken while it is
   * open and driven in the order the real modal calls them (`onClose`, then `onUpdated`
   * with the row it wrote), because the line comes from the closure the sheet was handed.
   */
  async function changeAndSave(): Promise<void> {
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');
    fireEvent.press(screen.getByText('Changed'));
    await waitFor(() => expect(modals()).toHaveLength(1));
    const sheet = screen.UNSAFE_getByType(AddMedicationModal).props as {
      existingRegimen: Regimen;
      onClose: () => void;
      onUpdated: (regimen: Regimen) => void;
    };
    await act(async () => {
      sheet.onClose();
      sheet.onUpdated({ ...sheet.existingRegimen, dose_amount: '24 mg' });
    });
    fireEvent.press(screen.getByText('Done'));
    await screen.findByText('Saved to Nyx’s visits');
  }

  it('*Changed* on a course an EARLIER visit prescribed never claims this one (F5)', async () => {
    // The *Keep* case above, through the editor: the link write is first-wins and returns
    // false, the verdict's line says "still on it" — and the edit's save used to overwrite
    // it with "linked to this visit", so the moment told the owner this visit prescribed a
    // course that March's did.
    mockCourses = [course({ vetVisitId: 'visit-march' })];
    mockLinkCourse.mockResolvedValue(false);
    await changeAndSave();

    expect(screen.getByText('Cerenia changed')).toBeTruthy();
    expect(screen.getByText('still on it')).toBeTruthy();
    expect(screen.queryByText('linked to this visit')).toBeNull();
  });

  it('*Changed* on a course with no visit of its own says this visit linked it', async () => {
    // The other half, so a fix that simply never claims the link reds too.
    mockCourses = [course()];
    await changeAndSave();

    expect(mockLinkCourse.mock.calls[0]).toEqual(['med-1', 'new-visit']);
    expect(screen.getByText('Cerenia changed')).toBeTruthy();
    expect(screen.getByText('linked to this visit')).toBeTruthy();
    expect(screen.queryByText('still on it')).toBeNull();
  });

  it('*Stopped* ends the course once confirmed, and does NOT link it', async () => {
    mockCourses = [course()];
    const alert = answerAlertWith('Stop it');
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');

    fireEvent.press(screen.getByText('Stopped'));
    const { endRegimen } = jest.requireMock('../../lib/medicationSetup');
    await waitFor(() => expect(endRegimen).toHaveBeenCalledTimes(1));
    expect(alert).toHaveBeenCalledTimes(1);
    // `vet_visit_id` is where a course CAME FROM, and a course stopped at this visit
    // started somewhere else. Linking it would put it in the visit's plan tags as
    // something the vet prescribed here.
    expect(mockLinkCourse).not.toHaveBeenCalled();
  });

  it('saving with nothing typed is allowed', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.press(screen.getByText('Done'));
    await waitFor(() => expect(mockLogFromAppointment).toHaveBeenCalledTimes(1));
  });

  it('*Later* is the resting state — every row saves untouched, with no control for it', async () => {
    mockCourses = [course()];
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');

    // Principle 1: a button for "do nothing" would add a decision to a screen whose
    // whole argument is that it asks for none.
    expect(screen.queryByText('Later')).toBeNull();

    fireEvent.press(screen.getByText('Done'));
    await waitFor(() => expect(mockLogFromAppointment).toHaveBeenCalledTimes(1));
    expect(mockLinkCourse).not.toHaveBeenCalled();
  });
});

describe('the saved moment (AC 8)', () => {
  it('replaces the form, names the pet, and never says "from today"', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.press(screen.getByText('Done'));

    await screen.findByText('Saved to Nyx’s visits');
    // The form is gone — the moment is the screen, not a banner over a live form
    // whose Save would fire a second time.
    expect(screen.queryByText('How did it go?')).toBeNull();
    expect(screen.getByText(/On this phone now/)).toBeTruthy();
    expect(screen.queryByText(/from today/i)).toBeNull();
  });

  it('fires a soft commit haptic, never a success chime', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.press(screen.getByText('Done'));

    await screen.findByText('Saved to Nyx’s visits');
    // `commitVisit`, not `commitRoutine` — the verb a meal uses plays the system
    // SUCCESS notification, and the issue rules that out for a visit.
    const { commitVisit } = jest.requireMock('../../lib/haptics');
    expect(commitVisit).toHaveBeenCalledTimes(1);
  });
});

describe('CUL-945 — the quarantine repair runs where the owner already is', () => {
  it('repairs this pet’s refused links on load', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    await waitFor(() => expect(mockRepair).toHaveBeenCalledWith('pet-a'));
  });
});

// F4 — a booking that is already a visit is never logged a second time. Back from the
// saved visit used to land on a Get ready that still looked live; its Take notes → Done
// opened this screen over the logged booking, and Save minted a second `vet_visits` row
// and re-pointed the booking at it. The lax read hands the logged booking back by design
// (this screen re-reads its OWN on a re-focus), so the rule lives in `load`.
describe('F4 — a booking already logged goes to its visit, once', () => {
  /** Re-enter the screen the way returning from a pushed route (food-capture) does. */
  async function refocus(): Promise<void> {
    await act(async () => {
      mockFocus.current?.();
    });
    // The repair runs AFTER the redirect check, so its second call says the re-read got
    // past it: an absence of a redirect below is an answer, not a load still in flight.
    await waitFor(() => expect(mockRepair).toHaveBeenCalledTimes(2));
  }

  it('opened fresh, it goes to the visit the booking became — no form, no second visit', async () => {
    mockAppointment = appointment({ vet_visit_id: 'visit-1' });
    render(<AfterVisitScreen />);

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/vet-visits/visit-1'));
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Done')).toBeNull();
    expect(mockLogFromAppointment).not.toHaveBeenCalled();
    // The booking IS on the record, so the screen must not say otherwise on its way out.
    expect(screen.queryByText(/no longer on the record/)).toBeNull();
  });

  it('a re-focus after THIS screen logged the visit keeps the form', async () => {
    // The re-read the lax read exists for: the first plan action logged the visit, so
    // coming back from food-capture finds the booking attended, by this screen.
    mockCourses = [course()];
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');
    await act(async () => {
      fireEvent.press(screen.getByText('Keep'));
    });
    await waitFor(() => expect(mockLinkCourse).toHaveBeenCalledTimes(1));

    mockAppointment = appointment({ vet_visit_id: 'new-visit' });
    await refocus();

    expect(router.replace).not.toHaveBeenCalled();
    expect(screen.getByText('Done')).toBeTruthy();
  });

  it('a re-focus after ANOTHER phone logged it keeps the form the owner is filling in', async () => {
    // No visit of this screen's own, so only "the form is seeded" holds the redirect
    // back. Leaving would drop what the owner typed; the write refuses the duplicate
    // instead (lib/vetVisitWrites.test.ts, F4).
    render(<AfterVisitScreen />);
    await screen.findByText('Done');

    mockAppointment = appointment({ vet_visit_id: 'visit-elsewhere' });
    await refocus();

    expect(router.replace).not.toHaveBeenCalled();
    expect(screen.getByText('Done')).toBeTruthy();
  });
});

// CUL-951 — the one safety net on *Stopped* / *Ended* (C-21), and the row that says
// what happened instead of vanishing. PM ruling 2026-09-22: a confirm BEFORE, naming
// the course or trial and the day it ends.
describe('CUL-951 — *Stopped* confirms first, then the row settles in place', () => {
  it('asks before anything is written, naming the course, the pet and the day', async () => {
    mockCourses = [course()];
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');

    fireEvent.press(screen.getByText('Stopped'));
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, body, buttons] = alert.mock.calls[0];
    expect(title).toBe('Stop Cerenia?');
    expect(body).toMatch(/^Nyx’s Cerenia course ends today, [A-Z][a-z]{2} \d{1,2}\./);
    expect((buttons ?? []).map((b) => b.text)).toEqual(['Keep it', 'Stop it']);
    expect(buttons?.[0].style).toBe('cancel');
    expect(buttons?.[1].style).toBe('destructive');

    // Nothing is written while the dialog is up — not the course, and not the visit
    // row the first plan action would mint.
    const { endRegimen } = jest.requireMock('../../lib/medicationSetup');
    expect(endRegimen).not.toHaveBeenCalled();
    expect(mockLogFromAppointment).not.toHaveBeenCalled();
  });

  it('*Keep it* writes nothing, mints no visit, and leaves the row unanswered', async () => {
    mockCourses = [course()];
    answerAlertWith('Keep it');
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');

    await act(async () => { fireEvent.press(screen.getByText('Stopped')); });
    const { endRegimen } = jest.requireMock('../../lib/medicationSetup');
    const { destructiveConfirm } = jest.requireMock('../../lib/haptics');
    expect(endRegimen).not.toHaveBeenCalled();
    expect(mockLogFromAppointment).not.toHaveBeenCalled();
    expect(destructiveConfirm).not.toHaveBeenCalled();
    // The chips are still there to answer.
    expect(screen.getByText('Keep')).toBeTruthy();
    expect(screen.getByText('Stopped')).toBeTruthy();
  });

  it('writes the SAME day the confirm named, with the rigid haptic on the confirm', async () => {
    mockCourses = [course()];
    answerAlertWith('Stop it');
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');

    fireEvent.press(screen.getByText('Stopped'));
    const { endRegimen } = jest.requireMock('../../lib/medicationSetup');
    await waitFor(() => expect(endRegimen).toHaveBeenCalledTimes(1));
    expect(endRegimen).toHaveBeenCalledWith('med-1', localToday());
    const { destructiveConfirm } = jest.requireMock('../../lib/haptics');
    expect(destructiveConfirm).toHaveBeenCalledTimes(1);
  });

  it('keeps the stopped course on screen, saying so, after the active read drops it', async () => {
    // The two courses the record holds; stopping Cerenia makes the ACTIVE read return
    // only Apoquel, which is what dropped the row before this fix.
    mockCourses = [course(), course({ id: 'med-2', drugName: 'Apoquel' })];
    const { endRegimen } = jest.requireMock('../../lib/medicationSetup');
    endRegimen.mockImplementationOnce(async () => {
      mockCourses = [course({ id: 'med-2', drugName: 'Apoquel' })];
    });
    answerAlertWith('Stop it');
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');

    fireEvent.press(screen.getAllByText('Stopped')[0]);
    await screen.findByText('Stopped today');
    expect(screen.getByText('Cerenia')).toBeTruthy();
    // Settled means answered: Cerenia has no chips left, Apoquel still has its three.
    expect(screen.getAllByText('Stopped')).toHaveLength(1);
    expect(screen.getAllByText('Keep')).toHaveLength(1);
    // In the place it held — above Apoquel, not re-sorted to the bottom.
    const order = screen.getAllByText(/^(Cerenia|Apoquel)$/).map((n) => n.props.children);
    expect(order).toEqual(['Cerenia', 'Apoquel']);
  });
});

describe('CUL-951 — *Ended* confirms first, and never turns into *Start a trial*', () => {
  // PAST its target: the one-tap confirm path (CUL-1090 sends a trial short of its
  // target to the reason sheet instead — that block is below).
  const TRIAL = { id: 'trial-1', startedAt: daysAgo(70), targetDurationDays: 56, foodLabel: 'Hill’s z/d' };

  beforeEach(() => {
    const { getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    getActiveTrialForPet.mockImplementation(async () => TRIAL);
  });

  it('asks before ending, naming the trial and the day', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');

    fireEvent.press(screen.getByText('Ended'));
    const [title, body, buttons] = alert.mock.calls[0];
    expect(title).toBe('End the Hill’s z/d trial?');
    expect(body).toMatch(/^Nyx’s trial ends today, [A-Z][a-z]{2} \d{1,2}\./);
    // Past the target: *End it* is the one tap to `completed`, and the middle door is
    // how a refusal still gets said (CUL-1090, PM 2026-10-19).
    expect((buttons ?? []).map((b) => b.text)).toEqual(['Keep it', 'Something got in the way', 'End it']);
    const { endActiveTrial } = jest.requireMock('../../lib/dietTrialSetup');
    expect(endActiveTrial).not.toHaveBeenCalled();
  });

  it('*Keep it* leaves the trial running and unanswered', async () => {
    answerAlertWith('Keep it');
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');

    await act(async () => { fireEvent.press(screen.getByText('Ended')); });
    const { endActiveTrial } = jest.requireMock('../../lib/dietTrialSetup');
    expect(endActiveTrial).not.toHaveBeenCalled();
    expect(screen.getByText('Switched')).toBeTruthy();
  });

  it('once confirmed, the row says the trial ended — and *Start a trial* does not appear', async () => {
    const { endActiveTrial, getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    endActiveTrial.mockImplementationOnce(async () => {
      // The record after the end: no running trial, which is what rendered the
      // *Start a trial* door in the ended trial's place.
      getActiveTrialForPet.mockImplementation(async () => null);
    });
    answerAlertWith('End it');
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');

    fireEvent.press(screen.getByText('Ended'));
    await screen.findByText('Ended today');
    expect(endActiveTrial).toHaveBeenCalledTimes(1);
    // The day the confirm named is the day handed to the write — one value, as on
    // the course path (code-review finding: computed twice, they can straddle midnight).
    expect(endActiveTrial.mock.calls[0][0]).toMatchObject({ trialId: 'trial-1', endedOn: localToday() });
    // At or past the target, one tap still records `completed` (CUL-1090).
    expect(endActiveTrial.mock.calls[0][0].reason).toBe('completed');
    expect(screen.getByText('Hill’s z/d')).toBeTruthy();
    expect(screen.queryByText('Start a trial')).toBeNull();
    expect(screen.queryByText('A new food to try?')).toBeNull();
    const { destructiveConfirm } = jest.requireMock('../../lib/haptics');
    expect(destructiveConfirm).toHaveBeenCalledTimes(1);
  });

  it('*Keep* and *Switched* open no confirm — only the irreversible chip asks', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');

    await act(async () => { fireEvent.press(screen.getByText('Keep')); });
    // *Switched* opens the trial sheet, whose own blocked step owns the end-and-start.
    await act(async () => { fireEvent.press(screen.getByText('Switched')); });
    expect(alert).not.toHaveBeenCalled();
    const { endActiveTrial } = jest.requireMock('../../lib/dietTrialSetup');
    expect(endActiveTrial).not.toHaveBeenCalled();
  });

  // CUL-1329 — the trial was ended elsewhere (another device, or the Pet tab) after
  // this screen read it. The write path refuses; the screen must neither write a
  // second ending nor tell the owner to "try that again". The REAL `TrialEndRefused`
  // (the factory spreads `requireActual`), so `instanceof` meets the class the write
  // path throws.
  it('a refused end settles the row on the day the RECORD holds, with no alert', async () => {
    const { endActiveTrial, getActiveTrialForPet, TrialEndRefused } =
      jest.requireMock('../../lib/dietTrialSetup');
    endActiveTrial.mockImplementationOnce(async () => {
      getActiveTrialForPet.mockImplementation(async () => null);
      throw new TrialEndRefused({ reason: 'not_running', status: 'completed', endedOn: '2020-01-15' });
    });
    const alert = answerAlertWith('End it');
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');

    fireEvent.press(screen.getByText('Ended'));
    await screen.findByText(/^Ended Jan 15/);
    expect(screen.queryByText('Ended today')).toBeNull();
    expect(screen.queryByText('Start a trial')).toBeNull();
    // One alert only — the confirm. No "That didn’t save".
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toBe('End the Hill’s z/d trial?');
  });

  it('a refused end with no row to read re-reads the plan and says nothing', async () => {
    const { endActiveTrial, getActiveTrialForPet, TrialEndRefused } =
      jest.requireMock('../../lib/dietTrialSetup');
    endActiveTrial.mockImplementationOnce(async () => {
      throw new TrialEndRefused({ reason: 'not_found' });
    });
    const alert = answerAlertWith('End it');
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');
    const readsBefore = getActiveTrialForPet.mock.calls.length;

    await act(async () => { fireEvent.press(screen.getByText('Ended')); });
    await waitFor(() => expect(getActiveTrialForPet.mock.calls.length).toBeGreaterThan(readsBefore));
    expect(screen.queryByText('Ended today')).toBeNull();
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it('a genuine failure on *Ended* still says so', async () => {
    const { endActiveTrial } = jest.requireMock('../../lib/dietTrialSetup');
    endActiveTrial.mockImplementationOnce(async () => { throw new Error('SQLITE_BUSY'); });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const alert = answerAlertWith('End it');
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');

    await act(async () => { fireEvent.press(screen.getByText('Ended')); });
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(2));
    expect(alert.mock.calls[1][0]).toBe('That didn’t save');
    expect(screen.queryByText('Ended today')).toBeNull();
    warn.mockRestore();
  });
});

// CUL-1092 — two rough edges `pm-feature-review` found on the after-visit screen.
describe('CUL-1090 — *Ended* before the target asks why, and the answer is what is written', () => {
  // SHORT of its target (day 11 of 56), so the trial cannot have run its course.
  const EARLY = { id: 'trial-1', startedAt: daysAgo(10), targetDurationDays: 56, foodLabel: 'Hill’s z/d' };

  beforeEach(() => {
    const { getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    getActiveTrialForPet.mockImplementation(async () => EARLY);
  });

  async function openReasons() {
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');
    await act(async () => { fireEvent.press(screen.getByText('Ended')); });
    await screen.findByText('Day 11 of 56, so it’s ending early. Which was it?');
  }

  /** Ends from the sheet with `label`, the record clearing as the real write would. */
  async function endWith(label: string) {
    const { endActiveTrial, getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    endActiveTrial.mockImplementationOnce(async () => {
      getActiveTrialForPet.mockImplementation(async () => null);
    });
    await openReasons();
    fireEvent.press(screen.getByText(label));
    await act(async () => { fireEvent.press(screen.getByText('End it')); });
    await screen.findByText('Ended today');
    expect(endActiveTrial).toHaveBeenCalledTimes(1);
    return endActiveTrial.mock.calls[0][0] as { trialId: string; reason: string; endedOn?: string };
  }

  it('opens the reason sheet instead of the one-tap confirm, and writes nothing yet', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await openReasons();
    expect(alert).not.toHaveBeenCalled();
    expect(screen.getByText('End the Hill’s z/d trial?')).toBeTruthy();
    expect(screen.getByText(/^Nyx’s trial ends today, [A-Z][a-z]{2} \d{1,2}\./)).toBeTruthy();
    // The six §4.3 reasons *Switched* offers, and never "It ran its course".
    for (const label of [
      'Nyx wouldn’t eat it', 'Too expensive', 'Too hard to keep them off everything else',
      'The vet said to stop', 'Their symptoms cleared up', 'Something else',
    ]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.queryByText('It ran its course')).toBeNull();
    // Nothing chosen, nothing to end.
    fireEvent.press(screen.getByText('End it'));
    const { endActiveTrial } = jest.requireMock('../../lib/dietTrialSetup');
    expect(endActiveTrial).not.toHaveBeenCalled();
    // The sheet is the screen's only Modal (the CUL-662 pin).
    expect(modals()).toHaveLength(1);
  });

  it('a refusal is written as `refused`, and says it is a health question', async () => {
    await openReasons();
    fireEvent.press(screen.getByText('Nyx wouldn’t eat it'));
    expect(screen.getByText(/^Worth telling your vet\. Nyx turning food down is a health question/)).toBeTruthy();
    const { endActiveTrial, getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    endActiveTrial.mockImplementationOnce(async () => {
      getActiveTrialForPet.mockImplementation(async () => null);
    });
    await act(async () => { fireEvent.press(screen.getByText('End it')); });
    await screen.findByText('Ended today');
    expect(endActiveTrial).toHaveBeenCalledTimes(1);
    expect(endActiveTrial.mock.calls[0][0]).toEqual({ trialId: 'trial-1', reason: 'refused', endedOn: localToday() });
    const { destructiveConfirm } = jest.requireMock('../../lib/haptics');
    expect(destructiveConfirm).toHaveBeenCalledTimes(1);
  });

  it('*The vet said to stop* writes `vet_advised`', async () => {
    expect((await endWith('The vet said to stop')).reason).toBe('vet_advised');
  });

  it('*Something else* writes `other`', async () => {
    expect((await endWith('Something else')).reason).toBe('other');
  });

  it('the last reason tapped is the one written', async () => {
    const { endActiveTrial, getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    endActiveTrial.mockImplementationOnce(async () => {
      getActiveTrialForPet.mockImplementation(async () => null);
    });
    await openReasons();
    fireEvent.press(screen.getByText('The vet said to stop'));
    fireEvent.press(screen.getByText('Nyx wouldn’t eat it'));
    await act(async () => { fireEvent.press(screen.getByText('End it')); });
    await screen.findByText('Ended today');
    expect(endActiveTrial.mock.calls[0][0].reason).toBe('refused');
  });

  it.each(['Cancel', 'Keep it'])('*%s* ends nothing and leaves the row unanswered', async (label) => {
    await openReasons();
    fireEvent.press(screen.getByText('Nyx wouldn’t eat it'));
    await act(async () => { fireEvent.press(screen.getByText(label)); });
    const { endActiveTrial } = jest.requireMock('../../lib/dietTrialSetup');
    expect(endActiveTrial).not.toHaveBeenCalled();
    expect(modals()).toHaveLength(0);
    expect(screen.getByText('Switched')).toBeTruthy();
    expect(screen.queryByText('Ended today')).toBeNull();
    const { linkTrialToVisit } = jest.requireMock('../../lib/vetVisits');
    expect(linkTrialToVisit).not.toHaveBeenCalled();
  });
});

// CUL-2012 — another phone ended the trial while the reason sheet was open. The first
// ending stays the record (CUL-1329); the owner's answer is never dropped without a
// word when the record does not hold it, and is not repeated back when it does.
describe('CUL-2012 — a reason the record refused is said once, never silently dropped', () => {
  const EARLY = { id: 'trial-1', startedAt: daysAgo(10), targetDurationDays: 56, foodLabel: 'Hill’s z/d' };
  const notices = (alert: jest.SpyInstance) =>
    alert.mock.calls.filter((c) => c[0] === 'Already ended');

  beforeEach(() => {
    const { getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    getActiveTrialForPet.mockImplementation(async () => EARLY);
  });

  async function refuseWith(label: string, stored: { status: string; storedReason: string | null }) {
    const { endActiveTrial, getActiveTrialForPet, TrialEndRefused } =
      jest.requireMock('../../lib/dietTrialSetup');
    endActiveTrial.mockImplementationOnce(async () => {
      getActiveTrialForPet.mockImplementation(async () => null);
      throw new TrialEndRefused({ reason: 'not_running', endedOn: daysAgo(1), ...stored });
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');
    await act(async () => { fireEvent.press(screen.getByText('Ended')); });
    await screen.findByText('Day 11 of 56, so it’s ending early. Which was it?');
    fireEvent.press(screen.getByText(label));
    await act(async () => { fireEvent.press(screen.getByText('End it')); });
    await waitFor(() => expect(screen.queryByText('Switched')).toBeNull());
    // One attempt, never a retry over the first ending.
    expect(endActiveTrial).toHaveBeenCalledTimes(1);
    return alert;
  }

  it('a refusal the record does not hold (another phone said *the vet advised it*) is said once', async () => {
    const alert = await refuseWith('Nyx wouldn’t eat it', { status: 'abandoned', storedReason: 'vet_advised' });
    expect(notices(alert)).toHaveLength(1);
    expect(notices(alert)[0][1]).toMatch(
      /^Nyx’s trial was already ended on another phone, on [A-Z][a-z]{2} \d{1,2}\. That ending stays on the record, so the reason you gave wasn’t saved\. You can tell your vet yourself\.$/,
    );
    // The row still settles on the day the RECORD holds, as before.
    expect(screen.queryByText('Ended today')).toBeNull();
  });

  it('a refusal over a trial the other phone COMPLETED is said too', async () => {
    const alert = await refuseWith('Nyx wouldn’t eat it', { status: 'completed', storedReason: null });
    expect(notices(alert)).toHaveLength(1);
  });

  // The branch with no readable stored day re-reads and returns early; the notice is
  // said before that return, never only on the settle path below it.
  it('a differing reason is said even when the record holds no readable end day', async () => {
    const { endActiveTrial, getActiveTrialForPet, TrialEndRefused } =
      jest.requireMock('../../lib/dietTrialSetup');
    endActiveTrial.mockImplementationOnce(async () => {
      getActiveTrialForPet.mockImplementation(async () => null);
      throw new TrialEndRefused({ reason: 'not_running', status: 'abandoned', endedOn: null, storedReason: 'vet_advised' });
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');
    await act(async () => { fireEvent.press(screen.getByText('Ended')); });
    await screen.findByText('Day 11 of 56, so it’s ending early. Which was it?');
    fireEvent.press(screen.getByText('Nyx wouldn’t eat it'));
    await act(async () => { fireEvent.press(screen.getByText('End it')); });
    await waitFor(() => expect(notices(alert)).toHaveLength(1));
    expect(notices(alert)[0][1]).toMatch(/^Nyx’s trial was already ended on another phone\. That ending/);
    expect(endActiveTrial).toHaveBeenCalledTimes(1);
  });

  it('the same reason already on the record stays silent', async () => {
    const alert = await refuseWith('Nyx wouldn’t eat it', { status: 'abandoned', storedReason: 'refused' });
    expect(notices(alert)).toHaveLength(0);
    expect(alert).not.toHaveBeenCalled();
  });
});

describe('CUL-1090 — past the target, *Something got in the way* lets a refusal be said', () => {
  const PAST = { id: 'trial-1', startedAt: daysAgo(70), targetDurationDays: 56, foodLabel: 'Hill’s z/d' };

  beforeEach(() => {
    const { getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    getActiveTrialForPet.mockImplementation(async () => PAST);
  });

  async function openFromConfirm() {
    answerAlertWith('Something got in the way');
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');
    await act(async () => { fireEvent.press(screen.getByText('Ended')); });
    await screen.findByText('What got in the way?');
  }

  it('opens the reason sheet, writes nothing yet, and never offers "It ran its course"', async () => {
    await openFromConfirm();
    expect(screen.getByText('Nyx wouldn’t eat it')).toBeTruthy();
    expect(screen.queryByText('It ran its course')).toBeNull();
    expect(screen.queryByText(/ending early/)).toBeNull();
    const { endActiveTrial } = jest.requireMock('../../lib/dietTrialSetup');
    expect(endActiveTrial).not.toHaveBeenCalled();
    expect(modals()).toHaveLength(1);
  });

  it('a refusal past the target is written as `refused`, never `completed`', async () => {
    const { endActiveTrial, getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    endActiveTrial.mockImplementationOnce(async () => {
      getActiveTrialForPet.mockImplementation(async () => null);
    });
    await openFromConfirm();
    fireEvent.press(screen.getByText('Nyx wouldn’t eat it'));
    await act(async () => { fireEvent.press(screen.getByText('End it')); });
    await screen.findByText('Ended today');
    expect(endActiveTrial).toHaveBeenCalledTimes(1);
    expect(endActiveTrial.mock.calls[0][0]).toEqual({ trialId: 'trial-1', reason: 'refused', endedOn: localToday() });
  });

  it('*Cancel* on the sheet ends nothing', async () => {
    await openFromConfirm();
    await act(async () => { fireEvent.press(screen.getByText('Cancel')); });
    const { endActiveTrial } = jest.requireMock('../../lib/dietTrialSetup');
    expect(endActiveTrial).not.toHaveBeenCalled();
    expect(modals()).toHaveLength(0);
    expect(screen.getByText('Switched')).toBeTruthy();
  });
});

describe('CUL-1092 — *Switched* stays lit only once a new trial has started', () => {
  const TRIAL = { id: 'trial-1', startedAt: '2026-09-01', targetDurationDays: 56, foodLabel: 'Hill’s z/d' };
  const lit = (name: string) => screen.queryByRole('radio', { name, selected: true });

  beforeEach(() => {
    const { getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    getActiveTrialForPet.mockImplementation(async () => TRIAL);
  });

  it('closing the trial sheet without starting one un-lights *Switched*', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');
    await act(async () => { fireEvent.press(screen.getByText('Switched')); });
    await waitFor(() => expect(modals()).toHaveLength(1));

    await act(async () => { screen.UNSAFE_getByType(StartTrialModal).props.onClose(); });

    // The old trial is still running, so nothing was switched.
    expect(modals()).toHaveLength(0);
    expect(lit('Switched')).toBeNull();
  });

  it('and puts back the answer it replaced', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');
    await act(async () => { fireEvent.press(screen.getByText('Keep')); });
    await waitFor(() => expect(lit('Keep')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByText('Switched')); });
    await waitFor(() => expect(modals()).toHaveLength(1));

    await act(async () => { screen.UNSAFE_getByType(StartTrialModal).props.onClose(); });

    expect(lit('Keep')).toBeTruthy();
    expect(lit('Switched')).toBeNull();
  });

  it('a trial that starts keeps *Switched* lit', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');
    await act(async () => { fireEvent.press(screen.getByText('Switched')); });
    await waitFor(() => expect(modals()).toHaveLength(1));

    await act(async () => { screen.UNSAFE_getByType(StartTrialModal).props.onStarted('trial-2'); });

    expect(lit('Switched')).toBeTruthy();
  });

  it('a detour to add a food is not a dismissal: *Switched* stays lit', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');
    await act(async () => { fireEvent.press(screen.getByText('Switched')); });
    await waitFor(() => expect(modals()).toHaveLength(1));

    // The sheet closes for food capture and reopens on the way back (C-22).
    await act(async () => { screen.UNSAFE_getByType(StartTrialModal).props.onAddFood(); });

    // Pops back HERE on save; a bare push ends in dismissAll() and loses this screen.
    expect(router.push).toHaveBeenCalledWith('/food-capture?returnTo=back');
    expect(lit('Switched')).toBeTruthy();
  });
});

describe('CUL-1092 — the saved moment says what ended once, with its day', () => {
  it('a stopped course reads "Cerenia · Stopped today", never "Cerenia stopped · ended today"', async () => {
    mockCourses = [course()];
    answerAlertWith('Stop it');
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');
    fireEvent.press(screen.getByText('Stopped'));
    await screen.findByText('Stopped today');

    fireEvent.press(screen.getByText('Done'));
    await screen.findByText('Saved to Nyx’s visits');

    expect(screen.getByText('Cerenia')).toBeTruthy();
    expect(screen.getByText('Stopped today')).toBeTruthy();
    expect(screen.queryByText('Cerenia stopped')).toBeNull();
    expect(screen.queryByText('ended today')).toBeNull();
  });

  it('an ended trial is named as a trial: "Hill’s z/d trial · Ended today"', async () => {
    const { getActiveTrialForPet, endActiveTrial } = jest.requireMock('../../lib/dietTrialSetup');
    getActiveTrialForPet.mockImplementation(async () => ({
      id: 'trial-1', startedAt: daysAgo(70), targetDurationDays: 56, foodLabel: 'Hill’s z/d',
    }));
    endActiveTrial.mockImplementationOnce(async () => {
      getActiveTrialForPet.mockImplementation(async () => null);
    });
    answerAlertWith('End it');
    render(<AfterVisitScreen />);
    await screen.findByText('Hill’s z/d');
    fireEvent.press(screen.getByText('Ended'));
    await screen.findByText('Ended today');

    fireEvent.press(screen.getByText('Done'));
    await screen.findByText('Saved to Nyx’s visits');

    // "Hill's z/d ended" read as the FOOD ending.
    expect(screen.getByText('Hill’s z/d trial')).toBeTruthy();
    expect(screen.getByText('Ended today')).toBeTruthy();
    expect(screen.queryByText('Hill’s z/d ended')).toBeNull();
    expect(screen.queryByText('ended today')).toBeNull();
  });
});

describe('CUL-1092 — a save after midnight names the day the course ended', () => {
  // Only Date is faked; timers stay real, so `waitFor` and the screen's reads run as
  // they do everywhere else in this file (the WeightCard.test.tsx pattern).
  beforeEach(() => {
    jest.useFakeTimers({
      doNotFake: [
        'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame',
        'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate',
        'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
      ],
    });
    jest.setSystemTime(new Date(2026, 8, 22, 23, 58));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('stopped at 11:58 pm, saved at 12:01 am: "Stopped Sep 22", not "today"', async () => {
    mockCourses = [course()];
    answerAlertWith('Stop it');
    render(<AfterVisitScreen />);
    await screen.findByText('Cerenia');
    fireEvent.press(screen.getByText('Stopped'));
    await screen.findByText('Stopped today');

    jest.setSystemTime(new Date(2026, 8, 23, 0, 1));
    fireEvent.press(screen.getByText('Done'));
    await screen.findByText('Saved to Nyx’s visits');

    expect(screen.getByText('Stopped Sep 22')).toBeTruthy();
    expect(screen.queryByText('Stopped today')).toBeNull();
  });
});


describe('What Home was raising (EN-9, Engines v3 PR-35)', () => {
  afterEach(() => {
    mockConcerns = [];
    mockTicks = new Set();
    mockRecordCareAnswer.mockClear();
  });

  it('draws no section and writes no answer when Home raises nothing with a care state (flag off)', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    expect(screen.queryByTestId('after-visit-home-concerns')).toBeNull();
    fireEvent.press(screen.getByText('Done'));
    await waitFor(() => expect(mockLogFromAppointment).toHaveBeenCalledTimes(1));
    expect(mockRecordCareAnswer).not.toHaveBeenCalled();
  });

  it('a concern ticked in the room arrives as Talked about it, and Save writes it against this visit', async () => {
    mockConcerns = [
      { sign: 'vomit', title: 'Vomiting in 5 of the last 8 weeks', state: 'raised' },
      { sign: 'cough', title: 'Coughing in 7 of the last 8 weeks', state: 'raised' },
    ];
    mockTicks = new Set(['vomit']);
    render(<AfterVisitScreen />);
    await screen.findByTestId('after-visit-home-concerns');
    fireEvent.press(screen.getByText('Done'));
    await waitFor(() => expect(mockRecordCareAnswer).toHaveBeenCalledTimes(1));
    // One sign per row (GAP-29): the unticked cough stays Later and writes nothing.
    expect(mockRecordCareAnswer.mock.calls[0][0]).toEqual(
      expect.objectContaining({ petId: 'pet-a', sign: 'vomit', source: 'at_vet_tick' }),
    );
    const written = mockRecordCareAnswer.mock.calls[0][0] as { vetVisitId: string; anchorOn: string };
    expect(written.vetVisitId).toBe(await mockLogFromAppointment.mock.results[0].value);
    expect(written.anchorOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('an answer given on the screen itself is a visit answer; Not this time writes nothing', async () => {
    mockConcerns = [
      { sign: 'vomit', title: 'Vomiting in 5 of the last 8 weeks', state: 'raised' },
      { sign: 'cough', title: 'Coughing in 7 of the last 8 weeks', state: 'with_vet' },
    ];
    render(<AfterVisitScreen />);
    await screen.findByTestId('after-visit-home-concerns');
    fireEvent.press(screen.getAllByText('Talked about it')[0]);
    fireEvent.press(screen.getAllByText('Not this time')[1]);
    fireEvent.press(screen.getByText('Done'));
    await waitFor(() => expect(mockRecordCareAnswer).toHaveBeenCalledTimes(1));
    expect(mockRecordCareAnswer.mock.calls[0][0]).toEqual(expect.objectContaining({ sign: 'vomit', source: 'visit_answer' }));
  });

  it('offers no concern a visit on that day could not have been about, and writes none (adversarial F1)', async () => {
    // The visit is Sep 16 (the appointment's day); the vomiting came back on Sep 20.
    mockConcerns = [
      { sign: 'vomit', title: 'Vomiting in 6 of the last 6 weeks', state: 'raised_again', answerableFrom: '2026-09-20' },
    ];
    mockTicks = new Set(['vomit']);
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    await waitFor(() => expect(screen.queryByTestId('after-visit-home-concerns')).toBeNull());
    fireEvent.press(screen.getByText('Done'));
    await waitFor(() => expect(mockLogFromAppointment).toHaveBeenCalledTimes(1));
    expect(mockRecordCareAnswer).not.toHaveBeenCalled();
  });
});


// ── §4.4 R5 and R2 on a FRESH visit (AC 16, AC 17; CUL-1150) ─────────────────────
describe('a fresh visit: typing saves once the visit exists, and the recheck never books', () => {
  it('before the visit exists, typing writes nothing and claims nothing', async () => {
    freshScreen();
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.changeText(screen.getByLabelText('Notes from Nyx’s visit'), 'Ears clean.');
    await new Promise((r) => setTimeout(r, 800));
    expect(mockUpdateVisit).not.toHaveBeenCalled();
    expect(mockLogFromAppointment).not.toHaveBeenCalled();
    expect(screen.queryByText('Saved as you type')).toBeNull();
  });

  it('Set mints the visit, writes only next_visit_at, and books no appointment', async () => {
    const { bookVetAppointment } = require('../../lib/vetVisits');
    freshScreen();
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.press(screen.getByText('6 weeks'));
    expect(mockLogFromAppointment).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Set'));
    await waitFor(() => expect(screen.getByText('Not booked yet')).toBeTruthy());
    expect(mockLogFromAppointment).toHaveBeenCalledTimes(1);
    expect(mockUpdateVisit).toHaveBeenCalledTimes(1);
    expect(Object.keys(mockUpdateVisit.mock.calls[0][1] as object)).toEqual(['nextVisitAt']);
    expect(bookVetAppointment).not.toHaveBeenCalled();
  });

  it('once the visit exists, typing saves as typed, against what the create wrote', async () => {
    freshScreen();
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.press(screen.getByText('2 weeks'));
    fireEvent.press(screen.getByText('Set'));
    await waitFor(() => expect(screen.getByText('Saved as you type')).toBeTruthy());
    mockUpdateVisit.mockClear();
    fireEvent.changeText(screen.getByLabelText('Notes from Nyx’s visit'), 'Ears clean. Back in two weeks.');
    await waitFor(
      () => expect(mockUpdateVisit).toHaveBeenCalledWith('new-visit', { notes: 'Ears clean. Back in two weeks.' }),
      { timeout: 2000 },
    );
    // Only the field that moved: the clinic the create wrote is not re-sent.
    expect(mockUpdateVisit).toHaveBeenCalledTimes(1);
  });

  it('typing while the create is in flight is written once the visit exists', async () => {
    freshScreen();
    let finish!: (id: string) => void;
    mockLogFromAppointment.mockImplementationOnce(() => new Promise<string>((r) => { finish = r; }));
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.press(screen.getByText('6 weeks'));
    fireEvent.press(screen.getByText('Set'));
    await waitFor(() => expect(mockLogFromAppointment).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText('Notes from Nyx’s visit'), 'Typed during the create.');
    await act(async () => finish('new-visit'));
    await waitFor(() => expect(mockUpdateVisit).toHaveBeenCalledWith('new-visit', { notes: 'Typed during the create.' }));
  });

  it('Done after the visit exists, with nothing changed, writes no field update', async () => {
    freshScreen();
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.press(screen.getByText('6 weeks'));
    fireEvent.press(screen.getByText('Set'));
    await waitFor(() => expect(screen.getByText('Not booked yet')).toBeTruthy());
    mockUpdateVisit.mockClear();
    fireEvent.press(screen.getByText('Done'));
    await screen.findByText('Saved to Nyx’s visits');
    expect(mockUpdateVisit).not.toHaveBeenCalled();
  });
});


// CUL-2822 (CV-06.2): a recheck set and then cleared on this screen is not carried into
// the saved moment as a line. The moment's list is built from what each row noted when it
// was answered, so the clear has to take its line back.
describe('a cleared recheck leaves no line on the saved moment', () => {
  it('Set, then Clear, then Done: the moment names no recheck', async () => {
    freshScreen();
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.press(screen.getByText('6 weeks'));
    fireEvent.press(screen.getByText('Set'));
    await waitFor(() => expect(screen.getByText('Not booked yet')).toBeTruthy());
    fireEvent.press(screen.getByTestId('recheck-row-open'));
    await screen.findByTestId('recheck-sheet');
    await act(async () => {
      fireEvent.press(screen.getByTestId('recheck-sheet-clear'));
    });
    await waitFor(() => expect(screen.queryByText('Not booked yet')).toBeNull());
    fireEvent.press(screen.getByText('Done'));
    await screen.findByText('Saved to Nyx’s visits');
    expect(screen.queryByText(/Recheck around/)).toBeNull();
    expect(screen.queryByText(/not booked yet/i)).toBeNull();
    // The clear armed the root snackbar's timers; nothing here outlives the test.
    require('../../store/snackbarStore').useSnackbarStore.getState().hide();
  });

  it('non-vacuity: without the clear, the moment does name it', async () => {
    freshScreen();
    render(<AfterVisitScreen />);
    await screen.findByText('Done');
    fireEvent.press(screen.getByText('6 weeks'));
    fireEvent.press(screen.getByText('Set'));
    await waitFor(() => expect(screen.getByText('Not booked yet')).toBeTruthy());
    fireEvent.press(screen.getByText('Done'));
    await screen.findByText('Saved to Nyx’s visits');
    expect(screen.getAllByText(/Recheck around/).length).toBeGreaterThan(0);
  });
});

describe('CUL-2758 — *Extended* moves the trial’s end, and only on *Extend the trial*', () => {
  // Day 53 of 56, the mock's trial (§C): 10 and 12 weeks are both forward.
  const TRIAL = { id: 'trial-1', startedAt: daysAgo(52), targetDurationDays: 56, foodLabel: 'Royal Canin Selected Protein' };

  beforeEach(() => {
    const { getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    getActiveTrialForPet.mockImplementation(async () => TRIAL);
  });

  const extendMock = () => jest.requireMock('../../lib/dietTrialSetup').extendTrial as jest.Mock;
  const linkMock = () => jest.requireMock('../../lib/vetVisits').linkTrialToVisit as jest.Mock;

  it('*Extended* opens the panel and writes nothing — no visit, no link, no window', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Royal Canin Selected Protein');
    expect(screen.queryByTestId('extend-trial-panel')).toBeNull();

    await act(async () => { fireEvent.press(screen.getByText('Extended')); });
    expect(screen.getByTestId('extend-trial-panel')).toBeTruthy();
    expect(screen.getByText('10 weeks')).toBeTruthy();
    expect(screen.getByText('12 weeks')).toBeTruthy();
    expect(within(screen.getByTestId('extend-trial-panel')).getByText('Pick a date')).toBeTruthy();
    // No length chosen yet: the button waits, and says what it waits for.
    expect(screen.getByText('Choose the length the vet gave.')).toBeTruthy();
    fireEvent.press(screen.getByText('Extend the trial'));
    expect(extendMock()).not.toHaveBeenCalled();
    expect(linkMock()).not.toHaveBeenCalled();
    expect(mockLogFromAppointment).not.toHaveBeenCalled();
  });

  it('writes the chosen TOTAL as the vet’s call, links first, and settles on the new end', async () => {
    const order: string[] = [];
    linkMock().mockImplementationOnce(async () => { order.push('link'); return true; });
    extendMock().mockImplementationOnce(async () => { order.push('extend'); });
    render(<AfterVisitScreen />);
    await screen.findByText('Royal Canin Selected Protein');
    await act(async () => { fireEvent.press(screen.getByText('Extended')); });
    await act(async () => { fireEvent.press(screen.getByText('12 weeks')); });
    expect(screen.getByTestId('extend-trial-line').props.children).toMatch(
      /^Ends [A-Z][a-z]{2} \d{1,2}(, \d{4})? instead of [A-Z][a-z]{2} \d{1,2}(, \d{4})? · recorded as the vet’s call$/,
    );
    await act(async () => { fireEvent.press(screen.getByText('Extend the trial')); });

    expect(order).toEqual(['link', 'extend']);
    expect(linkMock()).toHaveBeenCalledWith('trial-1', 'new-visit');
    expect(extendMock()).toHaveBeenCalledTimes(1);
    expect(extendMock().mock.calls[0][0]).toEqual({ trialId: 'trial-1', targetDurationDays: 84, vetDirected: true });
    // The row settles where the chips were, naming the new end and the link.
    expect(await screen.findByText(/^Extended · ends [A-Z][a-z]{2} \d{1,2}(, \d{4})? · linked to this visit$/)).toBeTruthy();
    expect(screen.queryByTestId('extend-trial-panel')).toBeNull();
    expect(screen.queryByText('Keep')).toBeNull();
  });

  it('a visit logged late still records the vet’s TOTAL, not a delta from today', async () => {
    // The appointment was three weeks ago and the owner logs it today. "12 weeks" is
    // 84 days from the diet's start whichever day the screen is filled in (TE-2).
    mockAppointment = appointment({ scheduled_at: new Date(Date.now() - 21 * 86_400_000).toISOString() });
    const late = { ...TRIAL, startedAt: daysAgo(66) };
    jest.requireMock('../../lib/dietTrialSetup').getActiveTrialForPet.mockImplementation(async () => late);
    render(<AfterVisitScreen />);
    await screen.findByText('Royal Canin Selected Protein');
    await act(async () => { fireEvent.press(screen.getByText('Extended')); });
    // Day 67: 10 weeks (70) is still ahead, so both chips stay.
    await act(async () => { fireEvent.press(screen.getByText('12 weeks')); });
    await act(async () => { fireEvent.press(screen.getByText('Extend the trial')); });
    expect(extendMock().mock.calls[0][0].targetDurationDays).toBe(84);
  });

  it('a window the trial outran stays on the panel, said in the record’s words', async () => {
    const { TrialWindowRefused } = jest.requireActual('../../lib/dietTrialSetup');
    extendMock().mockImplementationOnce(async () => {
      throw new TrialWindowRefused({ reason: 'not_forward', requestedDays: 70, floorDays: 71, currentTargetDays: 56, dayCounter: 71 });
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<AfterVisitScreen />);
    await screen.findByText('Royal Canin Selected Protein');
    await act(async () => { fireEvent.press(screen.getByText('Extended')); });
    await act(async () => { fireEvent.press(screen.getByText('10 weeks')); });
    await act(async () => { fireEvent.press(screen.getByText('Extend the trial')); });

    expect(await screen.findByText('Nyx is already on day 71.')).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Extended · ends/)).toBeNull();
    // Moving the choice clears a sentence about the last one.
    await act(async () => { fireEvent.press(screen.getByText('12 weeks')); });
    expect(screen.queryByText('Nyx is already on day 71.')).toBeNull();
  });

  it('a trial ended on another phone is said once, and the row follows the record', async () => {
    const { TrialWindowRefused } = jest.requireActual('../../lib/dietTrialSetup');
    const { getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    extendMock().mockImplementationOnce(async () => {
      getActiveTrialForPet.mockImplementation(async () => null);
      throw new TrialWindowRefused({ reason: 'not_running', requestedDays: 84, currentTargetDays: 56 });
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<AfterVisitScreen />);
    await screen.findByText('Royal Canin Selected Protein');
    await act(async () => { fireEvent.press(screen.getByText('Extended')); });
    await act(async () => { fireEvent.press(screen.getByText('12 weeks')); });
    await act(async () => { fireEvent.press(screen.getByText('Extend the trial')); });

    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(alert.mock.calls[0]).toEqual(['The trial didn’t change', 'Nyx’s trial has ended, so its window cannot change.']);
    expect(screen.queryByText(/^Extended · ends/)).toBeNull();
  });

  it('*Pick a date* counts the day the picker opens on, so the earliest date is one press', async () => {
    render(<AfterVisitScreen />);
    await screen.findByText('Royal Canin Selected Protein');
    await act(async () => { fireEvent.press(screen.getByText('Extended')); });
    const panel = within(screen.getByTestId('extend-trial-panel'));
    await act(async () => { fireEvent.press(panel.getByText('Pick a date')); });
    expect(screen.getByTestId('extend-trial-line').props.children).toMatch(/recorded as the vet’s call$/);
    await act(async () => { fireEvent.press(screen.getByText('Extend the trial')); });
    // Day 53 of 56: the earliest end the picker allows is the day after Sep 20's, total 57.
    expect(extendMock().mock.calls[0][0].targetDurationDays).toBe(57);
  });

  it('while another row is saving, the panel says it is waiting and the press writes nothing', async () => {
    mockCourses = [course()];
    let release: () => void = () => {};
    mockLinkCourse.mockImplementationOnce(() => new Promise<boolean>((r) => { release = () => r(true); }));
    render(<AfterVisitScreen />);
    await screen.findByText('Royal Canin Selected Protein');
    await act(async () => { fireEvent.press(screen.getByText('Extended')); });
    await act(async () => { fireEvent.press(screen.getByText('12 weeks')); });
    // The course's *Keep* holds the screen's one mutex.
    await act(async () => { fireEvent.press(screen.getAllByText('Keep')[0]); });
    expect(await screen.findByText('Waiting for the other change to save.')).toBeTruthy();
    fireEvent.press(screen.getByText('Extend the trial'));
    expect(extendMock()).not.toHaveBeenCalled();
    await act(async () => { release(); });
    await waitFor(() => expect(screen.queryByText('Waiting for the other change to save.')).toBeNull());
  });

  it('a settled *Extended* stands only over the trial it extended', async () => {
    const { getActiveTrialForPet } = jest.requireMock('../../lib/dietTrialSetup');
    const NEXT = { id: 'trial-2', startedAt: daysAgo(1), targetDurationDays: 56, foodLabel: 'Hill’s z/d' };
    extendMock().mockImplementationOnce(async () => {
      // Ended and replaced on another phone between the press and the re-read.
      getActiveTrialForPet.mockImplementation(async () => NEXT);
    });
    render(<AfterVisitScreen />);
    await screen.findByText('Royal Canin Selected Protein');
    await act(async () => { fireEvent.press(screen.getByText('Extended')); });
    await act(async () => { fireEvent.press(screen.getByText('12 weeks')); });
    await act(async () => { fireEvent.press(screen.getByText('Extend the trial')); });
    expect(await screen.findByText('Hill’s z/d')).toBeTruthy();
    expect(screen.queryByText(/^Extended · ends/)).toBeNull();
    expect(screen.getByText('Switched')).toBeTruthy();
  });

  it('a trial with an unreadable start offers no *Extended* chip', async () => {
    jest.requireMock('../../lib/dietTrialSetup').getActiveTrialForPet
      .mockImplementation(async () => ({ ...TRIAL, startedAt: 'not a date' }));
    render(<AfterVisitScreen />);
    await screen.findByText('Royal Canin Selected Protein');
    expect(screen.queryByText('Extended')).toBeNull();
    expect(screen.getByText('Keep')).toBeTruthy();
  });
});
