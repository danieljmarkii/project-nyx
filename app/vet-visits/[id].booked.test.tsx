import { Alert, AppState, Linking, Modal, Share } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';

// Correct the visit row 12 (CUL-2930; spec §4.5, CV-12.1 to CV-12.4): the one page over a
// booking AHEAD of its day, driven through the ROUTE against a real database built from the
// app's own schema constants (C-35, C-39). The booking, its draft and its questions are
// read and written by the production code; the Worth raising builder is the production one
// (`lib/getReadyBuild.ts`), with only its leaf reads replaced (as Get ready's own suite did
// until that screen retired, CUL-2825), so AC 4 and AC 5 are asserted on what the builder
// really hands the face. The drawing alone is `components/vetvisits/BookedFace.test.tsx`.

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

interface RawDb {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint };
    all(...params: unknown[]): Record<string, unknown>[];
    get(...params: unknown[]): Record<string, unknown> | undefined;
  };
  close(): void;
}
let mockDb: RawDb;
jest.mock('../../lib/db', () => ({
  getDb: () => ({
    runAsync: async (sql: string, params: unknown[] = []) => {
      const r = mockDb.prepare(sql).run(...(params as never[]));
      return { changes: Number(r.changes) };
    },
    getAllAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...(params as never[])),
    getFirstAsync: async (sql: string, params: unknown[] = []) =>
      mockDb.prepare(sql).get(...(params as never[])) ?? null,
    withTransactionAsync: async (cb: () => Promise<void>) => {
      mockDb.exec('BEGIN');
      try {
        await cb();
        mockDb.exec('COMMIT');
      } catch (e) {
        mockDb.exec('ROLLBACK');
        throw e;
      }
    },
  }),
}));

let mockRouteId = 'b-1';
// Every focus callback now mounted, so a test can come BACK to the page: a re-focus is the
// only moment the rows are rebuilt and the draft re-read, and without it both are untestable.
const mockFocusCbs = new Set<() => void | (() => void)>();
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) },
  useFocusEffect: (cb: () => void | (() => void)) => {
    const { useEffect } = require('react');
    useEffect(() => {
      mockFocusCbs.add(cb);
      const cleanup = cb();
      return () => {
        mockFocusCbs.delete(cb);
        if (typeof cleanup === 'function') cleanup();
      };
    }, [cb]);
  },
  useLocalSearchParams: () => ({ id: mockRouteId }),
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null, useSheetMaxHeight: () => null }));
jest.mock('../../hooks/useVetContacts', () => ({ useVetContactsOn: () => false }));
jest.mock('../../hooks/useIsOnline', () => ({ useIsOnline: () => true }));
jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: () => null }));
jest.mock('../../components/brand/WhorlSpinner', () => ({ WhorlSpinner: () => null }));

// THE SPY (AC 4). `functions.invoke` is the door every Edge Function, and so every model
// call, goes through; `from(...)` is a plain read of findings the engine already computed.
jest.mock('../../lib/supabase', () => {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'order', 'limit']) chain[m] = jest.fn(() => chain);
  chain.maybeSingle = jest.fn(async () => ({ data: null, error: null }));
  return { supabase: { from: jest.fn(() => chain), functions: { invoke: jest.fn() } } };
});

// The record's pet is Nyx; the ACTIVE pet is Miso (frame F7), so a name, a read or a door
// taken off the active pet shows.
jest.mock('../../store/petStore', () => {
  const pets = [
    { id: 'pet-nyx', name: 'Nyx', species: 'cat', sex: 'female' },
    { id: 'pet-miso', name: 'Miso', species: 'cat', sex: 'male' },
  ];
  const state = { pets, activePet: pets[1], petsLoaded: true };
  return {
    usePetStore: Object.assign((sel?: (s: typeof state) => unknown) => (sel ? sel(state) : state), {
      getState: () => state,
    }),
    resolveRecordPetName: (list: Array<{ id: string; name: string }>, id: string | null | undefined) =>
      (id ? list.find((p) => p.id === id)?.name : null) || 'your pet',
  };
});

jest.mock('../../lib/sync', () => ({
  syncPendingVetVisits: jest.fn(async () => undefined),
  syncPendingVetAppointments: jest.fn(async () => undefined),
  syncPendingMedications: jest.fn(async () => undefined),
  syncPendingDietTrials: jest.fn(async () => undefined),
  syncPendingDietTrialFoods: jest.fn(async () => undefined),
}));
jest.mock('../../lib/dailyRecapOffer', () => ({ surfaceOfferForValueMoment: jest.fn(async () => undefined) }));
jest.mock('../../lib/haptics', () => ({ commitVisit: jest.fn(), destructiveConfirm: jest.fn() }));
jest.mock('../../components/profile/StartTrialModal', () => ({ StartTrialModal: () => null }));
// Held open by one test, so a write can land between the booking's read and the seed.
const mockPaperworkGate: { hold: boolean; release: null | (() => void) } = { hold: false, release: null };
jest.mock('../../lib/visitPaperwork', () => ({
  captureVisitPaperwork: jest.fn(async () => ({ groupId: null, skipped: null })),
  captureVisitResults: jest.fn(async () => ({ groupId: null, skipped: null })),
  readPaperworkFor: jest.fn(async () => {
    if (mockPaperworkGate.hold) await new Promise<void>((resolve) => { mockPaperworkGate.release = resolve; });
    return [];
  }),
  rememberPaperwork: jest.fn(async () => undefined),
  forgetPaperwork: jest.fn(async () => undefined),
}));
jest.mock('../../lib/vetDocumentCapture', () => ({ isDocumentPickerAvailable: () => true }));
const mockClearTicks = jest.fn(async (_appointmentId: string) => undefined);
const mockReadConcerns = jest.fn(async (_petId: string) => []);
jest.mock('../../lib/careVisitConcerns', () => ({
  clearCareVisitTicksFor: (appointmentId: string) => mockClearTicks(appointmentId),
  readHomeConcerns: (petId: string) => mockReadConcerns(petId),
}));
jest.mock('../../lib/careAnswers', () => {
  class CareAnswerRefused extends Error {}
  return {
    CareAnswerRefused,
    pushCareAnswers: jest.fn(async () => undefined),
    readVisitCareAnswerRows: jest.fn(async () => []),
    restoreCareAnswer: jest.fn(async () => 'x'),
    retractVisitSignAnswers: jest.fn(async () => 0),
  };
});

// The builder's leaf reads. The trial input and the pet's own eating check are set per test.
// Null is a pet on no trial, which the real loader answers with a trial-less input, never null;
// 'unreadable' is its rejection (CUL-3545).
const mockTrialInput: { current: unknown } = { current: null };
const mockPetDeclines: { current: unknown[] | null } = { current: [] };
jest.mock('../../lib/dietTrialFacts', () => ({
  readTrialScreenTrialId: jest.fn(async () => null),
  loadDietTrialFacts: jest.fn(async () => {
    if (mockTrialInput.current === 'unreadable') throw new Error('database is locked');
    return mockTrialInput.current ?? { trial: null, nowMs: Date.now(), petName: 'Nyx', species: 'cat', petObjectPronoun: 'her', otherPetNames: [] };
  }),
  loadTrialPredicateFacts: jest.fn(async () => null),
  readIntakeDecline: jest.fn(async () => mockPetDeclines.current),
  // The rule, never stubbed (C-34).
  vomitLineMayReassure: jest.requireActual('../../lib/dietTrialFacts').vomitLineMayReassure,
}));
// CUL-2965: the page reads the device's declines with their floor through its own reader.
jest.mock('../../lib/getReadyIntake', () => ({
  ...jest.requireActual('../../lib/getReadyIntake'),
  readVisitIntakeDecline: jest.fn(async () => mockPetDeclines.current),
}));
jest.mock('../../lib/signalScreen', () => {
  const actual = jest.requireActual('../../lib/signalScreen');
  return { ...actual, loadSignalScreen: jest.fn() };
});
jest.mock('../../lib/rundown', () => {
  const actual = jest.requireActual('../../lib/rundown');
  return { ...actual, buildRundown: jest.fn() };
});
const mockReminderStatus = jest.fn(async (): Promise<'on' | 'off' | 'denied'> => 'off');
jest.mock('../../hooks/useVetReminders', () => ({ readVetReminderStatus: () => mockReminderStatus() }));
const mockReadReports = jest.fn(async (..._a: unknown[]): Promise<unknown> => []);
jest.mock('../../lib/reportVisitLink', () => ({
  ...jest.requireActual('../../lib/reportVisitLink'),
  readReportsForVisit: (...a: unknown[]) => mockReadReports(...a),
}));

import VetVisitScreen from './[id]';
import { BASE_SCHEMA_SQL } from '../../lib/localSchema';
import { MEDICATION_SCHEMA_SQL } from '../../lib/medications';
import { DIET_TRIAL_SCHEMA_SQL } from '../../lib/dietTrialMirror';
import { buildAppointmentView, localDateKey } from '../../lib/vetVisits';
import { buildRundown } from '../../lib/rundown';
import { loadDietTrialFacts } from '../../lib/dietTrialFacts';
import { readVisitIntakeDecline } from '../../lib/getReadyIntake';
import { supabase } from '../../lib/supabase';
import * as getReadyBuild from '../../lib/getReadyBuild';
import { cancelPendingSignalRegens, readSignalCache } from '../../lib/signal';
import { useSnackbarStore } from '../../store/snackbarStore';
import { useSyncStore } from '../../store/syncStore';
import { REMINDERS_OFF_LINE } from '../../components/vetvisits/BookedFace';
import { REMIND_ME_DENIED } from '../../components/vetvisits/RemindMeRow';
import { recordFromBeforeLine, recordUnreadLine, signalFromBeforeLine } from '../../components/vetvisits/WorthRaisingList';
import { clearVisitDayPlans } from '../../lib/visitDayPlan';
import { NO_GOOD_MEAL_HOURS } from '../../lib/signalCopy';
import { RETRY_AFTER_FAILURE_MS } from '../../hooks/useBookedVisit';

/** The owner comes back to the page: every mounted focus callback runs again. */
async function refocus(): Promise<void> {
  await act(async () => {
    for (const cb of [...mockFocusCbs]) cb();
  });
}
const invoke = supabase.functions.invoke as unknown as jest.Mock;
const signalChain = () => (supabase.from as unknown as jest.Mock)('ai_signals') as { maybeSingle: jest.Mock };

const SEEDED_AT = '2026-09-01T00:00:00.000Z';
/** Local 3 pm, `days` from today: the day key holds in every CI timezone (C-29). */
function at3pm(days: number): Date {
  const d = new Date();
  d.setHours(15, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d;
}
const Q = [
  { id: 'q1', text: 'Is the trial worth continuing?', source: 'owner', source_ref: null, asked_at: null },
  { id: 'q2', text: 'Which ear was it last time?', source: 'owner', source_ref: null, asked_at: null },
];
const RUNDOWN = {
  petName: 'Nyx',
  generatedAtMs: 0,
  tiles: [
    { key: 'symptoms', label: 'Vomiting', value: '7 in 30 days · 3 this week', tap: { kind: 'patterns' } },
    { key: 'weight', label: 'Weight', value: '4.0–4.2 kg', detail: '3 weigh-ins', tap: { kind: 'weight' } },
  ],
  pastMedications: [],
  facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [{ recordedAt: new Date().toISOString() }] },
};
const SAFETY = 'Nyx has had vomiting on 4 of the last 7 days, up from 1 the week before — worth booking a vet visit soon.';
const SAFETY_FINDING = {
  type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'vomit', currentCount: 5, priorCount: 1,
  currentDays: 4, priorDays: 1, trigger: 'more_days', tier: 'firm', windowDays: 7,
};
/** The engine answered: `findings` as the cache holds them. */
function signalAnswers(findings: unknown[]): void {
  signalChain().maybeSingle.mockResolvedValue({
    data: {
      signal_text: null, is_building: false, coverage: [], findings,
      generated_at: new Date(Date.now() - 3_600_000).toISOString(),
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    },
    error: null,
  });
}

function insert(table: string, row: Record<string, unknown>): void {
  const cols = Object.keys(row);
  mockDb.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => row[c]));
}
function seedBooking(over: Record<string, unknown> = {}): void {
  insert('vet_appointments', {
    id: 'b-1', pet_id: 'pet-nyx', scheduled_at: at3pm(10).toISOString(), clinic_name: 'Completely Cat Clinic',
    vet_name: 'Dr Miller', reason: 'ear check', questions: JSON.stringify(Q), notes_draft: null, vet_visit_id: null,
    cancelled_at: null, deleted_at: null, created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1, ...over,
  });
}
const booking = () => mockDb.prepare('SELECT * FROM vet_appointments WHERE id = ?').get('b-1')!;
const visits = () => mockDb.prepare('SELECT * FROM vet_visits').all();
const modals = () => screen.UNSAFE_queryAllByType(Modal).filter((m) => m.props.visible !== false);

let alertSpy: jest.SpyInstance;
beforeEach(async () => {
  jest.clearAllMocks();
  mockRouteId = 'b-1';
  mockPaperworkGate.hold = false;
  mockPaperworkGate.release = null;
  mockTrialInput.current = null;
  mockPetDeclines.current = [];
  mockReminderStatus.mockResolvedValue('off');
  mockReadReports.mockResolvedValue([]);
  (buildRundown as jest.Mock).mockResolvedValue(RUNDOWN);
  signalAnswers([]);
  act(() => cancelPendingSignalRegens());
  mockDb = new DatabaseSync(':memory:') as RawDb;
  mockDb.exec(BASE_SCHEMA_SQL);
  mockDb.exec(MEDICATION_SCHEMA_SQL);
  mockDb.exec(DIET_TRIAL_SCHEMA_SQL);
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await clearVisitDayPlans();
  act(() => useSnackbarStore.getState().hide());
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  mockDb.close();
});

/** Mounted, with the record's rows answered. */
async function open() {
  const r = render(<VetVisitScreen />);
  await screen.findByTestId('booked-face');
  await waitFor(() => expect(screen.queryByTestId('worth-raising-loading', { includeHiddenElements: true })).toBeNull());
  return r;
}

describe('CV-12.1: from booking to the day, the page is the Booked face', () => {
  it('draws To raise, Notes, the reminder, the rundown link and the one primary, under the record’s pet', async () => {
    seedBooking();
    await open();

    const ids = ['booked-section-raise', 'booked-section-notes', 'booked-reminder', 'booked-rundown', 'booked-send-report'];
    const json = JSON.stringify(screen.toJSON());
    const at = ids.map((id) => json.indexOf(`"testID":"${id}"`));
    expect(at.every((i) => i > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);

    // Nyx's booking, with Miso active (CV-02.7, CV-12.4).
    expect(screen.getByText('Nyx’s vet visit')).toBeTruthy();
    expect(screen.queryByText(/Miso/)).toBeNull();
    // The strip's own `when` and `where`, through the same builder.
    const view = buildAppointmentView(booking() as never);
    expect(screen.getByText(view.when)).toBeTruthy();
    expect(screen.getByText('Completely Cat Clinic · Dr Miller · ear check')).toBeTruthy();
    expect(screen.getByTestId('visit-header').props.accessibilityLabel).toContain('Booked, ');
    // It stays on the page: the shipped notes screen is no longer where this id goes.
    expect(router.replace).not.toHaveBeenCalled();
    // Nothing of the Today face: no Save, no paperwork, no plan, no tick.
    expect(screen.queryByTestId('today-face')).toBeNull();
    expect(screen.queryByTestId('today-save')).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toEqual([]);
    expect(visits()).toHaveLength(0);
  });

  it('on its day the same id draws the Today face instead', async () => {
    seedBooking({ scheduled_at: at3pm(0).toISOString() });
    render(<VetVisitScreen />);
    await screen.findByTestId('today-face');
    expect(screen.queryByTestId('booked-face')).toBeNull();
    // The record is still read for what it raises, for the BOOKING's pet (CUL-2825, below).
    await waitFor(() => expect((buildRundown as jest.Mock).mock.calls[0]).toEqual(['pet-nyx', 'Nyx']));
  });

  // CUL-2954: left open across midnight, with no navigation, the booking's day arrives.
  it('left open past midnight, the Booked face becomes the Today face', async () => {
    // The app in the foreground: a backgrounded timer is never armed.
    const appState = AppState as unknown as { currentState: string };
    const before = appState.currentState;
    appState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(2026, 11, 2, 23, 59, 30).getTime() });
    seedBooking({ scheduled_at: at3pm(1).toISOString() });
    await open();
    expect(screen.queryByTestId('today-face')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(await screen.findByTestId('today-face')).toBeTruthy();
    expect(screen.queryByTestId('booked-face')).toBeNull();
    appState.currentState = before;
  });

  it('writes and reads no concern tick: nothing can quiet a concern from here (call B)', async () => {
    seedBooking();
    await open();
    expect(mockReadConcerns).not.toHaveBeenCalled();
    expect(mockClearTicks).not.toHaveBeenCalled();
    expect(mockDb.prepare('SELECT COUNT(*) AS n FROM care_acknowledgements').get()?.n ?? 0).toBe(0);
  });
});

// Row 13 (CUL-2825): every door that said *Get ready* opens the page, and on the visit's day
// that is the Today face. The retired Get ready screen led with what the record raises, so
// the face carried into the room draws those rows too (`pm-feature-review`, the louder side).
describe('CUL-2825: on the day, the Today face still carries what the record raises', () => {
  const openToday = async () => {
    seedBooking({ scheduled_at: at3pm(0).toISOString() });
    const r = render(<VetVisitScreen />);
    await screen.findByTestId('today-face');
    await waitFor(() => expect(screen.queryByTestId('worth-raising-loading', { includeHiddenElements: true })).toBeNull());
    return r;
  };

  it('quotes the Signal’s sentence word for word, above the owner’s questions, with no second add row', async () => {
    signalAnswers([{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }]);
    await openToday();
    expect(await screen.findByText(SAFETY)).toBeTruthy();
    const raised = screen.getByTestId('today-section-raised');
    expect(within(raised).getByText('Worth raising')).toBeTruthy();
    // The owner's questions stay in the face's own section, with their ticks: not repeated.
    expect(within(raised).queryByText(Q[0].text)).toBeNull();
    expect(within(raised).queryByLabelText('Add a question for the vet')).toBeNull();
    const json = JSON.stringify(screen.toJSON());
    expect(json.indexOf(SAFETY)).toBeLessThan(json.indexOf(Q[0].text));
    expect(json).not.toMatch(/fussy|picky|preference/i);
  });

  it('a quiet record whose reads all answered draws no card and no absence line', async () => {
    await openToday();
    expect(screen.queryByTestId('today-section-raised')).toBeNull();
    expect(screen.queryByText(/nothing to raise/i)).toBeNull();
  });

  // CUL-3545: the trial's read is the only one that failed, so its line is the whole card.
  it('a trial that could not be read draws the card with its gap, never the quiet record', async () => {
    mockTrialInput.current = 'unreadable';
    await openToday();
    expect(within(screen.getByTestId('today-section-raised')).getByText(/couldn’t check for a diet trial. If Nyx is on one/)).toBeTruthy();
  });

  it('a Signal that has not answered says so on the Today face too (C-12)', async () => {
    // Never generated: the same gap line as a read that failed, and not a quiet record.
    signalChain().maybeSingle.mockResolvedValue({ data: null, error: null });
    await openToday();
    expect(within(screen.getByTestId('today-section-raised')).getByText(/Signal couldn’t be read on this device/)).toBeTruthy();
  });
});

describe('CV-12.2 · AC 5: the quotes are Get ready’s, verbatim, with safety leading', () => {
  it('quotes the Signal’s sentence word for word, above the owner’s questions (call A)', async () => {
    seedBooking();
    signalAnswers([{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }]);
    await open();
    expect(await screen.findByText(SAFETY)).toBeTruthy();
    const json = JSON.stringify(screen.toJSON());
    const order = [SAFETY, Q[0].text, Q[1].text].map((t) => json.indexOf(t));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(screen.getByText('To raise')).toBeTruthy();
    expect(json).not.toMatch(/fussy|picky|preference/i);
  });

  it('every read is for the BOOKING’s pet, never the active one (C-9)', async () => {
    seedBooking();
    await open();
    expect((buildRundown as jest.Mock).mock.calls[0]).toEqual(['pet-nyx', 'Nyx']);
    expect((readVisitIntakeDecline as jest.Mock).mock.calls[0][0]).toMatchObject({ id: 'pet-nyx', name: 'Nyx' });
    expect((loadDietTrialFacts as jest.Mock).mock.calls[0][0]).toMatchObject({ pet: { id: 'pet-nyx' }, otherPetNames: ['Miso'] });
    const eqCalls = (signalChain() as unknown as { eq: jest.Mock }).eq.mock.calls;
    expect(eqCalls.some(([, v]) => v === 'pet-nyx')).toBe(true);
    expect(eqCalls.some(([, v]) => v === 'pet-miso')).toBe(false);
  });

  it('a quiet record draws no row and no absence line: the list is the owner’s questions', async () => {
    seedBooking();
    await open();
    expect(screen.getByText('To raise')).toBeTruthy();
    expect(screen.queryByText(/nothing to raise/i)).toBeNull();
    expect(screen.queryByText(/Signal couldn’t be read/)).toBeNull();
    expect(screen.getByText(Q[0].text)).toBeTruthy();
  });

  it('a Signal that has never been generated is named, never read as nothing standing', async () => {
    seedBooking();
    signalChain().maybeSingle.mockResolvedValue({ data: null, error: null });
    await open();
    expect(await screen.findByText(/Nyx’s Signal couldn’t be read on this device/)).toBeTruthy();
  });

  it('an eating check that did not answer is named, never the quiet record', async () => {
    seedBooking();
    mockPetDeclines.current = null;
    await open();
    expect(await screen.findByText(/couldn’t check how Nyx has been eating/)).toBeTruthy();
  });

  it('the device’s intake decline is stated even when the Signal answered empty', async () => {
    seedBooking();
    const low = 'Nyx has eaten less than usual today.';
    // `floor: null`: the reader checked and the floor is not met (CUL-2965), as it returns in production.
    mockPetDeclines.current = [{ trigger: 'consecutive_low', refusedFoodLabel: null, headline: low, floor: null }];
    await open();
    expect(await screen.findByText(low)).toBeTruthy();
  });

  it('CUL-2965: a device decline that meets the floor asks for the call on the page', async () => {
    seedBooking();
    const floored = "Nyx has eaten less than usual today, and hasn't eaten most of any meal you rated in the last 24 hours — call your vet today.";
    mockPetDeclines.current = [
      {
        trigger: 'consecutive_low',
        refusedFoodLabel: null,
        headline: 'Nyx has eaten less than usual today.',
        floor: { sentence: floored, signalTail: ' unused' },
      },
    ];
    await open();
    expect(await screen.findByText(floored)).toBeTruthy();
  });

  it('a record that could not be read says so with a way to try again, and the retry rebuilds', async () => {
    seedBooking();
    (buildRundown as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<VetVisitScreen />);
    expect(await screen.findByTestId('worth-raising-failed')).toBeTruthy();
    // The owner's questions and the notes field are local and still there.
    expect(screen.getByText(Q[0].text)).toBeTruthy();
    expect(screen.getByTestId('booked-notes')).toBeTruthy();

    signalAnswers([{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }]);
    fireEvent.press(screen.getByTestId('worth-raising-retry'));
    expect(await screen.findByText(SAFETY)).toBeTruthy();
    expect(screen.queryByTestId('worth-raising-failed')).toBeNull();
  });
});

describe('CV-12.2 · AC 4: zero model calls, through mount and every tap', () => {
  it('invokes no Edge Function on mount, and reads the Signal’s cache', async () => {
    seedBooking();
    await open();
    expect(supabase.from as unknown as jest.Mock).toHaveBeenCalledWith('ai_signals');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('invokes no Edge Function when every control on the page is pressed', async () => {
    seedBooking();
    signalAnswers([{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }]);
    jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    await open();
    const pressables = screen.UNSAFE_root.findAll(
      (n: { type: unknown; props: Record<string, unknown> }) => typeof n.type !== 'string' && !!n.props?.onPress,
    );
    expect(pressables.length).toBeGreaterThan(5);
    for (const node of pressables) {
      await act(async () => {
        fireEvent.press(node);
      });
    }
    await waitFor(() => expect(invoke).not.toHaveBeenCalled());
  });

  it('the rundown link opens the shipped rundown for the BOOKING’s pet', async () => {
    seedBooking();
    await open();
    fireEvent.press(screen.getByTestId('booked-rundown'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/rundown', params: { subject: 'pet-nyx' } });
  });
});

describe('notes are a field that saves as typed to the booking', () => {
  it('a keystroke lands on the booking after the debounce, and a relaunch shows it', async () => {
    seedBooking();
    const first = await open();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    fireEvent.changeText(screen.getByTestId('booked-notes'), 'Ear: tipping it down since Saturday.');
    expect(booking().notes_draft).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(650);
    });
    await waitFor(() => expect(booking().notes_draft).toBe('Ear: tipping it down since Saturday.'));
    expect(booking().synced).toBe(0);
    expect(visits()).toHaveLength(0);
    jest.useRealTimers();

    first.unmount();
    await open();
    expect(screen.getByTestId('booked-notes').props.value).toBe('Ear: tipping it down since Saturday.');
  });
});

describe('the reminder’s state and its door (CV-12.1)', () => {
  it('off: says so, and the row opens Settings › Notifications', async () => {
    seedBooking();
    await open();
    await waitFor(() => expect(screen.getByTestId('booked-reminder-state').props.children).toBe(REMINDERS_OFF_LINE));
    fireEvent.press(screen.getByTestId('booked-reminder'));
    expect(router.push).toHaveBeenLastCalledWith('/settings/notifications');
  });

  it('on: names the planner’s own times for THIS booking', async () => {
    seedBooking();
    mockReminderStatus.mockResolvedValue('on');
    await open();
    await waitFor(() =>
      expect(String(screen.getByTestId('booked-reminder-state').props.children)).toMatch(
        /^You’ll get reminders .+ at 6:00 pm and .+ at 8:00 am\.$/,
      ),
    );
  });

  it('on, booked for tomorrow afternoon: one reminder is left, and the line says one', async () => {
    seedBooking({ scheduled_at: at3pm(1).toISOString() });
    mockReminderStatus.mockResolvedValue('on');
    await open();
    await waitFor(() =>
      expect(String(screen.getByTestId('booked-reminder-state').props.children)).toMatch(/^You’ll get a reminder tomorrow at /),
    );
  });

  it('denied: the shipped line, and its door is the system’s Settings', async () => {
    seedBooking();
    mockReminderStatus.mockResolvedValue('denied');
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    await open();
    expect(await screen.findByText(REMIND_ME_DENIED)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Open Settings' }));
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it('a status read that throws claims no state', async () => {
    seedBooking();
    mockReminderStatus.mockRejectedValue(new Error('no permissions module'));
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await open();
    expect(screen.queryByTestId('booked-reminder-state')).toBeNull();
    expect(screen.getByTestId('booked-reminder')).toBeTruthy();
  });
});

describe('CV-12.3: a report sent for this booking', () => {
  const thisYear = new Date().getFullYear();
  const REPORT = {
    id: 'r1', petId: 'pet-nyx', shortId: 'Q7K4', startDate: `${thisYear}-09-16`, endDate: `${thisYear}-10-29`,
    sharedVia: 'email', sharedAt: new Date(thisYear, 9, 30, 12).toISOString(),
  };

  it('shows under *Reports for this visit*, read by the booking’s id, and opens its copy', async () => {
    seedBooking();
    mockReadReports.mockResolvedValue([REPORT]);
    await open();
    expect(await screen.findByText('Reports for this visit')).toBeTruthy();
    expect(mockReadReports).toHaveBeenCalledWith('pet-nyx', null, 'b-1');
    fireEvent.press(screen.getByTestId('visit-report-r1'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/reports/[id]', params: { id: 'r1', pet: 'pet-nyx' } });
  });

  it('stays once the visit is logged: the Visited face reads the same booking id', async () => {
    insert('vet_visits', {
      id: 'v-1', pet_id: 'pet-nyx', visited_at: localDateKey(at3pm(-1)), channel: 'in_clinic', notes: null,
      created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
    });
    seedBooking({ scheduled_at: at3pm(-1).toISOString(), vet_visit_id: 'v-1' });
    mockReadReports.mockResolvedValue([REPORT]);
    render(<VetVisitScreen />);
    await screen.findByTestId('visit-page');
    expect(await screen.findByText('Reports for this visit')).toBeTruthy();
    expect(mockReadReports).toHaveBeenLastCalledWith('pet-nyx', 'v-1', 'b-1');
  });

  it('with nothing sent there is no section, and the primary opens the BOOKING’s pet’s report', async () => {
    seedBooking();
    await open();
    expect(screen.queryByText('Reports for this visit')).toBeNull();
    fireEvent.press(screen.getByTestId('booked-send-report'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/report', params: { pet: 'pet-nyx' } });
  });
});

describe('⋯ on the Booked face (CV-12.1)', () => {
  it('holds *Change this appointment*, *It didn’t happen* and *Copy as text*, as the page’s one modal', async () => {
    seedBooking();
    await open();
    expect(modals()).toHaveLength(0);
    fireEvent.press(screen.getByTestId('booking-more'));
    expect(await screen.findByText('Change this appointment')).toBeTruthy();
    expect(screen.getByText('It didn’t happen')).toBeTruthy();
    expect(screen.getByText('Copy as text')).toBeTruthy();
    expect(modals()).toHaveLength(1);
  });

  it('*Copy as text* shares the rundown with the owner’s questions, then the menu closes', async () => {
    seedBooking();
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await open();
    fireEvent.press(screen.getByTestId('booking-more'));
    await act(async () => {
      fireEvent.press(await screen.findByTestId('booking-menu-copy'));
    });
    const message = (share.mock.calls[0][0] as { message: string }).message;
    expect(message).toContain('Questions for the vet\n• Is the trial worth continuing?');
    expect(message).toContain('Vomiting');
    await waitFor(() => expect(modals()).toHaveLength(0));
    expect(invoke).not.toHaveBeenCalled();
  });

  it('*Change this appointment* opens the edit route for THIS booking', async () => {
    seedBooking();
    await open();
    fireEvent.press(screen.getByTestId('booking-more'));
    fireEvent.press(await screen.findByText('Change this appointment'));
    expect(router.push).toHaveBeenLastCalledWith('/vet-visits/edit-appointment?appointment=b-1');
  });

  it('*It didn’t happen* acts at once, keeps the notes and questions, and offers Undo', async () => {
    seedBooking({ notes_draft: 'kept with it' });
    await open();
    fireEvent.press(screen.getByTestId('booking-more'));
    fireEvent.press(await screen.findByText('It didn’t happen'));
    await waitFor(() => expect(booking().cancelled_at).not.toBeNull());
    expect(alertSpy).not.toHaveBeenCalled();
    expect(booking().notes_draft).toBe('kept with it');
    expect(booking().questions).toBe(JSON.stringify(Q));
    const payload = (useSnackbarStore.getState() as unknown as { payload?: { actionLabel?: string; onAction?: () => void } }).payload;
    expect(payload?.actionLabel).toBe('Undo');
    await act(async () => {
      payload?.onAction?.();
    });
    await waitFor(() => expect(booking().cancelled_at).toBeNull());
  });
});

describe('a question is corrected on the Booked face (CV-04.1)', () => {
  it('the row opens the sheet with the wording and Remove only, as the page’s one modal', async () => {
    seedBooking();
    await open();
    fireEvent.press(screen.getByRole('button', { name: `${Q[0].text}. added by you. Change this question` }));
    expect(await screen.findByTestId('question-sheet')).toBeTruthy();
    expect(screen.getByTestId('question-field-text').props.value).toBe(Q[0].text);
    expect(screen.queryByTestId('question-field-answer')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(modals()).toHaveLength(1);
  });

  it('rewording writes to the BOOKING, with nothing asked', async () => {
    seedBooking();
    await open();
    fireEvent.press(screen.getByRole('button', { name: `${Q[0].text}. added by you. Change this question` }));
    fireEvent.changeText(await screen.findByTestId('question-field-text'), 'Should the trial go to 12 weeks?');
    await act(async () => {
      fireEvent.press(screen.getByTestId('question-done'));
    });
    await waitFor(() => expect(String(booking().questions)).toContain('Should the trial go to 12 weeks?'));
    expect(String(booking().questions)).not.toContain('"asked_at":"2');
    expect(await screen.findByText('Should the trial go to 12 weeks?')).toBeTruthy();
  });
});

// Adversarial pass 1 on CUL-2930.
describe('coming back to the page (adversarial pass 1)', () => {
  it('B1: a rebuild on the way back says it is reading, over the rows from before, until it answers', async () => {
    seedBooking();
    await open();
    expect(screen.queryByText(SAFETY)).toBeNull();

    // Something was logged elsewhere; the Signal now holds a safety finding, and its read is slow.
    let answer: (v: unknown) => void = () => undefined;
    signalChain().maybeSingle.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await refocus();
    // Never the old list drawn as current: the reading cue is up while the rebuild is out.
    expect(screen.getByTestId('worth-raising-loading', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText(Q[0].text)).toBeTruthy();

    await act(async () => {
      answer({
        data: {
          signal_text: null, is_building: false, coverage: [], findings: [{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }],
          generated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        },
        error: null,
      });
    });
    expect(await screen.findByText(SAFETY)).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('worth-raising-loading', { includeHiddenElements: true })).toBeNull());
  });

  it('B2: notes written on another screen are taken up on the way back, and the next keystroke keeps them', async () => {
    seedBooking({ notes_draft: 'Ear: tipping it down.' });
    await open();
    expect(screen.getByTestId('booked-notes').props.value).toBe('Ear: tipping it down.');

    // The shipped notes screen (still reachable from Home until row 13) adds a line.
    mockDb.prepare('UPDATE vet_appointments SET notes_draft = ? WHERE id = ?').run('Ear: tipping it down. Vomited twice Tuesday.', 'b-1');
    await refocus();
    await waitFor(() => expect(screen.getByTestId('booked-notes').props.value).toBe('Ear: tipping it down. Vomited twice Tuesday.'));

    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    fireEvent.changeText(screen.getByTestId('booked-notes'), 'Ear: tipping it down. Vomited twice Tuesday. Off her food.');
    await act(async () => {
      jest.advanceTimersByTime(650);
    });
    await waitFor(() => expect(booking().notes_draft).toBe('Ear: tipping it down. Vomited twice Tuesday. Off her food.'));
  });

  it('B2: what is typed here and not yet written is never replaced by a re-read', async () => {
    seedBooking({ notes_draft: 'first' });
    await open();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    fireEvent.changeText(screen.getByTestId('booked-notes'), 'first, and more typed here');
    // Inside the debounce, another editor writes, and the page is focused again.
    mockDb.prepare('UPDATE vet_appointments SET notes_draft = ? WHERE id = ?').run('someone else', 'b-1');
    await refocus();
    expect(screen.getByTestId('booked-notes').props.value).toBe('first, and more typed here');
  });

  it('B2: words a failed write left only on screen are never replaced by a re-read', async () => {
    seedBooking({ notes_draft: 'first' });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await open();
    // The booking is marked as not happening elsewhere: this field's writes are now refused.
    mockDb.prepare('UPDATE vet_appointments SET cancelled_at = ? WHERE id = ?').run(SEEDED_AT, 'b-1');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    fireEvent.changeText(screen.getByTestId('booked-notes'), 'first, plus words on no record');
    await act(async () => {
      jest.advanceTimersByTime(650);
    });
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    jest.useRealTimers();
    mockDb.prepare('UPDATE vet_appointments SET cancelled_at = NULL, notes_draft = ? WHERE id = ?').run('someone else', 'b-1');
    await refocus();
    expect(screen.getByTestId('booked-notes').props.value).toBe('first, plus words on no record');
  });
});

// `pm-feature-review` on CUL-2930.
describe('what the page raised travels and is never contradicted', () => {
  it('*Copy as text* leads with the raised rows, word for word', async () => {
    seedBooking();
    signalAnswers([{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }]);
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await open();
    await screen.findByText(SAFETY);
    fireEvent.press(screen.getByTestId('booking-more'));
    await act(async () => {
      fireEvent.press(await screen.findByTestId('booking-menu-copy'));
    });
    const message = (share.mock.calls[0][0] as { message: string }).message;
    expect(message).toContain(`Worth raising\n• ${SAFETY} (from the Signal)`);
    expect(message.indexOf(SAFETY)).toBeLessThan(message.indexOf('Vomiting:'));
  });

  it('*Copy as text* over a record that could not be read says the list may be missing things', async () => {
    seedBooking();
    (buildRundown as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    render(<VetVisitScreen />);
    await screen.findByTestId('worth-raising-failed');
    fireEvent.press(screen.getByTestId('booking-more'));
    await act(async () => {
      fireEvent.press(await screen.findByTestId('booking-menu-copy'));
    });
    const message = (share.mock.calls[0][0] as { message: string }).message;
    expect(message).toContain('Nyx’s record couldn’t be read in full when this was copied');
  });

  it('a recheck that may not be booked (reason "recheck") never reads Booked, on screen or to VoiceOver', async () => {
    seedBooking({ reason: 'recheck' });
    await open();
    expect(screen.getByText(/^Recheck around /)).toBeTruthy();
    expect(screen.getByText(/Not booked yet/)).toBeTruthy();
    expect(screen.queryByTestId('face-line', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('visit-header').props.accessibilityLabel).not.toMatch(/Booked,/);
  });
});

// Adversarial pass 2 on CUL-2930, break 1: the re-read shares `useTodayVisit` with the Today
// face, where other reads sit between the booking's row and the seed.
describe('the Today face never puts older notes back (adversarial pass 2)', () => {
  it('a write that lands while the re-read is still out is not undone by its stale row', async () => {
    seedBooking({ scheduled_at: at3pm(0).toISOString(), notes_draft: 'first' });
    render(<VetVisitScreen />);
    await screen.findByTestId('today-face');
    expect(screen.getByTestId('today-notes').props.value).toBe('first');

    // Back to the page: the booking's row is read, then the paperwork read is held open.
    mockPaperworkGate.hold = true;
    await refocus();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    fireEvent.changeText(screen.getByTestId('today-notes'), 'first, Dr Miller says recheck kidneys');
    await act(async () => {
      jest.advanceTimersByTime(650);
    });
    await waitFor(() => expect(booking().notes_draft).toBe('first, Dr Miller says recheck kidneys'));
    jest.useRealTimers();

    // The held re-read finishes with its row from before the write.
    mockPaperworkGate.hold = false;
    await act(async () => {
      mockPaperworkGate.release?.();
    });
    await act(async () => undefined);
    expect(screen.getByTestId('today-notes').props.value).toBe('first, Dr Miller says recheck kidneys');
    expect(booking().notes_draft).toBe('first, Dr Miller says recheck kidneys');
  });
});

// CUL-2952: unlocking the phone is not a focus event, and a failed rebuild withdrew the rows.
describe('back in the app, the page is read again (CUL-2952)', () => {
  type Listener = (next: string) => void;
  /** The OS's app state, staged as `hooks/useAppActive.test.ts` stages it. */
  function stageAppState() {
    const listeners = new Set<Listener>();
    const state = AppState as unknown as { currentState: string };
    state.currentState = 'active';
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, cb: Listener) => {
      listeners.add(cb);
      return { remove: () => listeners.delete(cb) };
    }) as never);
    const emit = (next: string) => {
      state.currentState = next;
      listeners.forEach((l) => l(next));
    };
    return {
      /** The phone is locked, then unlocked: no navigation focus event fires. */
      async lockAndUnlock() {
        await act(async () => emit('background'));
        await act(async () => emit('active'));
      },
      /** One state change, as the OS reports it (`inactive` under Control Centre). */
      async emitState(next: string) {
        await act(async () => emit(next));
      },
    };
  }
  afterEach(() => {
    (AppState as unknown as { currentState: string }).currentState = 'active';
  });

  const HOUR = 3_600_000;
  const SOFT = 'Nyx has eaten less than usual today — a word with your vet if it carries on.';
  /** The engine's own card: eating less, last good meal `hoursAgo` before the engine ran. */
  function intakeCard(lastGoodMealMs: number) {
    return {
      rank: 0,
      text: SOFT,
      finding: {
        type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat',
        daysBelowBaseline: 1, refusedFoodLabel: null, allRefused: false, noGoodMeal24h: false,
        lastGoodMealIso: new Date(lastGoodMealMs).toISOString(),
      },
    };
  }

  it('the issue’s case: 20 hours at 8am is the softer sentence; unlocked past 24 hours it is the floor ask', async () => {
    const app = stageAppState();
    const openedAt = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(openedAt);
    seedBooking();
    signalAnswers([intakeCard(openedAt - 20 * HOUR)]);
    await open();
    expect(await screen.findByText(SOFT)).toBeTruthy();
    expect(screen.queryByText(/call your vet today/)).toBeNull();

    // Six hours locked in a bag. Nothing was logged and the cache is the same row.
    clock.mockReturnValue(openedAt + 6 * HOUR);
    await app.lockAndUnlock();
    expect(await screen.findByText(/hasn't eaten most of any meal you rated in the last 24 hours — call your vet today\./)).toBeTruthy();
    expect(screen.queryByText(SOFT)).toBeNull();
  });

  // CUL-2954: the same cat, with the page simply left open. No focus, no unlock: the clock
  // crossing the 24 hour mark is the only thing that happens.
  it('left open in the foreground, the page rebuilds at the 24 hour mark into the floor ask', async () => {
    stageAppState();
    const openedAt = new Date(2026, 11, 2, 8, 0, 0).getTime();
    jest.useFakeTimers({ now: openedAt });
    seedBooking();
    // The last good meal 23 h 50 min before: the mark is ten minutes out, under the ceiling.
    const mark = openedAt - 23 * HOUR - 50 * 60_000 + NO_GOOD_MEAL_HOURS * HOUR;
    signalAnswers([intakeCard(mark - NO_GOOD_MEAL_HOURS * HOUR)]);
    await open();
    expect(await screen.findByText(SOFT)).toBeTruthy();
    const builds = (buildRundown as jest.Mock).mock.calls.length;

    // A second before the mark: nothing moves.
    await act(async () => {
      jest.advanceTimersByTime(mark - openedAt - 1_000);
    });
    expect((buildRundown as jest.Mock).mock.calls.length).toBe(builds);
    expect(screen.getByText(SOFT)).toBeTruthy();

    // Past it, with no event at all: the floor ask, and the softer line is gone.
    await act(async () => {
      jest.advanceTimersByTime(3_000);
    });
    expect(await screen.findByText(/hasn't eaten most of any meal you rated in the last 24 hours — call your vet today\./)).toBeTruthy();
    expect(screen.queryByText(SOFT)).toBeNull();
  });

  // CUL-2954, adversarial pass 1, ADV-A: the Signal goes unreachable before the mark and stays
  // so. The carried row is re-timed on the clock, so it still firms up at 24 hours.
  it('left open with the Signal unreachable, the carried row still becomes the floor ask at the mark', async () => {
    stageAppState();
    const openedAt = new Date(2026, 11, 2, 8, 0, 0).getTime();
    jest.useFakeTimers({ now: openedAt });
    seedBooking();
    const mark = openedAt + 10 * 60_000;
    signalAnswers([intakeCard(mark - NO_GOOD_MEAL_HOURS * HOUR)]);
    await open();
    expect(await screen.findByText(SOFT)).toBeTruthy();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    signalChain().maybeSingle.mockRejectedValue(new Error('offline'));

    // Five minutes in, a rebuild (the phone was unlocked, say) carries the row, still soft.
    await act(async () => {
      jest.advanceTimersByTime(5 * 60_000);
    });
    await refocus();
    expect(await screen.findByText('from the Signal, read earlier')).toBeTruthy();
    expect(screen.getByText(SOFT)).toBeTruthy();

    // Past the mark, the Signal still unread: the carried row says the floor, still marked.
    await act(async () => {
      jest.advanceTimersByTime(5 * 60_000 + 2_000);
    });
    expect(await screen.findByText(/hasn't eaten most of any meal you rated in the last 24 hours — call your vet today\./)).toBeTruthy();
    expect(screen.queryByText(SOFT)).toBeNull();
    expect(screen.getByText('from the Signal, read earlier')).toBeTruthy();
  });

  // ADV-D: the one build at the mark throws. The next try is a minute away, not the ceiling.
  it('a build that throws at the mark is tried again within a minute', async () => {
    stageAppState();
    const openedAt = new Date(2026, 11, 2, 8, 0, 0).getTime();
    jest.useFakeTimers({ now: openedAt });
    seedBooking();
    const mark = openedAt + 10 * 60_000;
    signalAnswers([intakeCard(mark - NO_GOOD_MEAL_HOURS * HOUR)]);
    await open();
    expect(await screen.findByText(SOFT)).toBeTruthy();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    (buildRundown as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    await act(async () => {
      jest.advanceTimersByTime(10 * 60_000 + 2_000);
    });
    // The failed build: the warning stays, marked as from before, and already re-timed to the
    // floor on the clock (the carry, ADV-A), never left on the softer ask.
    expect(await screen.findByText(recordFromBeforeLine('Nyx'))).toBeTruthy();
    expect(screen.getByText(/hasn't eaten most of any meal you rated in the last 24 hours — call your vet today\./)).toBeTruthy();
    expect(screen.queryByText(SOFT)).toBeNull();
    // And the page is built again within the minute, not at the ceiling: current again.
    await act(async () => {
      jest.advanceTimersByTime(RETRY_AFTER_FAILURE_MS + 1_000);
    });
    await waitFor(() => expect(screen.queryByText(recordFromBeforeLine('Nyx'))).toBeNull());
    expect(screen.getByText(/hasn't eaten most of any meal you rated in the last 24 hours — call your vet today\./)).toBeTruthy();
  });

  const FLOOR = /hasn't eaten most of any meal you rated in the last 24 hours — call your vet today\./;

  // Adversarial pass 2, straddle: the build reads its clock, the mark passes while the Signal
  // read is out, and the build commits after it. The rows are put to the commit's clock.
  it('a build that straddles the mark commits the floor ask, not the softer line it read', async () => {
    stageAppState();
    const openedAt = new Date(2026, 11, 2, 8, 0, 0).getTime();
    jest.useFakeTimers({ now: openedAt });
    seedBooking();
    const mark = openedAt + 2_000;
    signalAnswers([intakeCard(mark - NO_GOOD_MEAL_HOURS * HOUR)]);
    const real = signalChain().maybeSingle.getMockImplementation()!;
    signalChain().maybeSingle.mockImplementationOnce(() => new Promise((res) => setTimeout(() => res(real()), 3_000)));
    render(<VetVisitScreen />);
    await screen.findByTestId('booked-face');
    await act(async () => {
      jest.advanceTimersByTime(3_500);
    });
    expect(await screen.findByText(FLOOR)).toBeTruthy();
    expect(screen.queryByText(SOFT)).toBeNull();
  });

  // Adversarial pass 2, hang: the rebuild at the mark never answers. The rows on screen are
  // put to the clock as the timer fires, before that rebuild.
  it('a rebuild at the mark that never answers still leaves the floor ask on screen', async () => {
    stageAppState();
    const openedAt = new Date(2026, 11, 2, 8, 0, 0).getTime();
    jest.useFakeTimers({ now: openedAt });
    seedBooking();
    const mark = openedAt + 10 * 60_000;
    signalAnswers([intakeCard(mark - NO_GOOD_MEAL_HOURS * HOUR)]);
    await open();
    expect(await screen.findByText(SOFT)).toBeTruthy();
    (buildRundown as jest.Mock).mockImplementation(() => new Promise(() => undefined));
    await act(async () => {
      jest.advanceTimersByTime(10 * 60_000 + 2_000);
    });
    expect(screen.getByText(FLOOR)).toBeTruthy();
    expect(screen.queryByText(SOFT)).toBeNull();
    // Labelled as it was: a current row is not called one from before.
    expect(screen.queryByText(/read earlier/)).toBeNull();
  });

  // ADV-C: Control Centre covers the mark. The timer is off while inactive; the return to the
  // app (CUL-2952) is what rebuilds. Pinned, so the two never come apart unnoticed.
  it('the mark passing under Control Centre is caught by the return to the app', async () => {
    const app = stageAppState();
    const openedAt = new Date(2026, 11, 2, 8, 0, 0).getTime();
    jest.useFakeTimers({ now: openedAt });
    seedBooking();
    const mark = openedAt + 10 * 60_000;
    signalAnswers([intakeCard(mark - NO_GOOD_MEAL_HOURS * HOUR)]);
    await open();
    expect(await screen.findByText(SOFT)).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(10 * 60_000 - 5_000);
    });
    await app.emitState('inactive');
    await act(async () => {
      jest.advanceTimersByTime(10_000);
    });
    await app.emitState('active');
    expect(await screen.findByText(/hasn't eaten most of any meal you rated in the last 24 hours — call your vet today\./)).toBeTruthy();
    expect(screen.queryByText(SOFT)).toBeNull();
  });

  it('the rebuild says it is reading over the rows from before, never draws them as current', async () => {
    const app = stageAppState();
    seedBooking();
    signalAnswers([{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }]);
    await open();
    await screen.findByText(SAFETY);

    let answer: (v: unknown) => void = () => undefined;
    signalChain().maybeSingle.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await app.lockAndUnlock();
    expect(screen.getByTestId('worth-raising-loading', { includeHiddenElements: true })).toBeTruthy();
    await act(async () => {
      answer({ data: null, error: null });
    });
    await waitFor(() => expect(screen.queryByTestId('worth-raising-loading', { includeHiddenElements: true })).toBeNull());
  });

  it('a rebuild that throws keeps the safety row, says it is from before, and Try again rebuilds', async () => {
    const app = stageAppState();
    seedBooking();
    signalAnswers([{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }]);
    await open();
    await screen.findByText(SAFETY);

    (buildRundown as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await app.lockAndUnlock();
    expect(await screen.findByText(recordFromBeforeLine('Nyx'))).toBeTruthy();
    // The warning the owner had read is still on screen.
    expect(screen.getByText(SAFETY)).toBeTruthy();
    expect(screen.queryByText(recordUnreadLine('Nyx'))).toBeNull();

    fireEvent.press(screen.getByTestId('worth-raising-retry'));
    await waitFor(() => expect(screen.queryByTestId('worth-raising-failed')).toBeNull());
    expect(screen.getByText(SAFETY)).toBeTruthy();
  });

  it('*Copy as text* after a failed rebuild carries the kept rows and says the list was not read', async () => {
    const app = stageAppState();
    seedBooking();
    signalAnswers([{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }]);
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await open();
    await screen.findByText(SAFETY);
    (buildRundown as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await app.lockAndUnlock();
    await screen.findByTestId('worth-raising-from-before');

    fireEvent.press(screen.getByTestId('booking-more'));
    await act(async () => {
      fireEvent.press(await screen.findByTestId('booking-menu-copy'));
    });
    const message = (share.mock.calls[0][0] as { message: string }).message;
    expect(message).toContain(SAFETY);
    expect(message).toContain('Nyx’s record couldn’t be read in full when this was copied');
  });

  it('unlocked where the Signal cannot be read: its safety row stays, marked as read earlier', async () => {
    const app = stageAppState();
    seedBooking();
    signalAnswers([{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }]);
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await open();
    await screen.findByText(SAFETY);

    // The clinic's Wi-Fi: the rebuild answers, with the Signal's cache unread.
    signalChain().maybeSingle.mockRejectedValue(new Error('offline'));
    await app.lockAndUnlock();
    expect(await screen.findByText('from the Signal, read earlier')).toBeTruthy();
    expect(screen.getByText(SAFETY)).toBeTruthy();
    expect(screen.getByText(new RegExp(signalFromBeforeLine('Nyx')))).toBeTruthy();
    expect(screen.queryByText(/so anything it has flagged isn’t in this list/)).toBeNull();

    fireEvent.press(screen.getByTestId('booking-more'));
    await act(async () => {
      fireEvent.press(await screen.findByTestId('booking-menu-copy'));
    });
    expect((share.mock.calls[0][0] as { message: string }).message).toContain(`• ${SAFETY} (from the Signal, read earlier)`);

    // The Signal answers again, with nothing: an answer is the record, and the row goes.
    signalAnswers([]);
    await app.lockAndUnlock();
    await waitFor(() => expect(screen.queryByText(SAFETY)).toBeNull());
  });

  it('a Signal that ANSWERS with nothing on the way back takes its row away: only a failed read keeps one', async () => {
    const app = stageAppState();
    seedBooking();
    signalAnswers([{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }]);
    await open();
    await screen.findByText(SAFETY);
    signalAnswers([]);
    await app.lockAndUnlock();
    await waitFor(() => expect(screen.queryByText(SAFETY)).toBeNull());
    expect(screen.queryByText(/read earlier/)).toBeNull();
  });

  it('a page underneath another screen is not rebuilt on the way back into the app', async () => {
    const app = stageAppState();
    seedBooking();
    await open();
    // Another screen was pushed over this one: each focus effect's cleanup is its blur.
    await act(async () => {
      for (const cb of [...mockFocusCbs]) {
        const blur = cb();
        if (typeof blur === 'function') blur();
      }
    });
    await waitFor(() => expect(screen.queryByTestId('worth-raising-loading', { includeHiddenElements: true })).toBeNull());
    const builds = (buildRundown as jest.Mock).mock.calls.length;
    await app.lockAndUnlock();
    expect((buildRundown as jest.Mock).mock.calls.length).toBe(builds);
  });

  it('a booking moved to another pet, with a build that throws, never keeps the first pet’s rows (C-9)', async () => {
    seedBooking();
    signalAnswers([{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }]);
    await open();
    await screen.findByText(SAFETY);
    mockDb.prepare('UPDATE vet_appointments SET pet_id = ? WHERE id = ?').run('pet-miso', 'b-1');
    (buildRundown as jest.Mock).mockRejectedValue(new Error('db closed'));
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await refocus();
    expect(await screen.findByText(recordUnreadLine('Miso'))).toBeTruthy();
    expect(screen.queryByText(SAFETY)).toBeNull();
  });

  it('the reminder row follows the OS permission on the way back, in both directions', async () => {
    const app = stageAppState();
    seedBooking();
    mockReminderStatus.mockResolvedValue('on');
    await open();
    await waitFor(() => expect(String(screen.getByTestId('booked-reminder-state').props.children)).toMatch(/^You’ll get reminders /));

    // Notifications were turned off for the app in iOS Settings.
    mockReminderStatus.mockResolvedValue('denied');
    await app.lockAndUnlock();
    expect(await screen.findByText(REMIND_ME_DENIED)).toBeTruthy();
    expect(screen.queryByTestId('booked-reminder-state')).toBeNull();

    // And back on.
    mockReminderStatus.mockResolvedValue('on');
    await app.lockAndUnlock();
    await waitFor(() => expect(String(screen.getByTestId('booked-reminder-state').props.children)).toMatch(/^You’ll get reminders /));
    expect(screen.queryByText(REMIND_ME_DENIED)).toBeNull();
  });
});

// CUL-3560: the page hears a Signal that lands while it is in front.
describe('a warning that lands while the page is open', () => {
  const builds = () => (buildRundown as jest.Mock).mock.calls.length;
  const settled = () => waitFor(() => expect(screen.queryByTestId('worth-raising-loading', { includeHiddenElements: true })).toBeNull());
  /** Another screen reads the Signal: what it brings is the row every screen shares. */
  const anotherScreenReads = () => act(async () => { await readSignalCache('pet-nyx'); });
  const rebuiltOnServer = () => act(async () => { useSyncStore.getState().bumpSignalTick(); });
  const WARNING = [{ rank: 0, text: SAFETY, finding: SAFETY_FINDING }];

  it('another screen reads it just after the page is built: it is on the page, as current, and no model is asked', async () => {
    seedBooking();
    await open();
    expect(screen.queryByText(SAFETY)).toBeNull();
    const before = builds();
    signalAnswers(WARNING);
    await anotherScreenReads();
    expect(await screen.findByText(SAFETY)).toBeTruthy();
    await settled();
    expect(screen.getByText('from the Signal')).toBeTruthy();
    // One rebuild: its own read answers here too, and starts nothing.
    expect(builds()).toBe(before + 1);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('a Signal rebuilt on the server is asked for, and its warning drawn', async () => {
    seedBooking();
    await open();
    signalAnswers(WARNING);
    await rebuiltOnServer();
    expect(await screen.findByText(SAFETY)).toBeTruthy();
    await settled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('one that cannot be read is said to be missing', async () => {
    seedBooking();
    await open();
    expect(screen.queryByText(/Signal couldn’t be read/)).toBeNull();
    signalChain().maybeSingle.mockRejectedValue(new Error('offline'));
    await rebuiltOnServer();
    expect(await screen.findByText(/so anything it has flagged isn’t in this list/)).toBeTruthy();
  });

  it('a failed ask while the page is being built never starts it over: the page draws, then is built once more', async () => {
    seedBooking();
    let answer: (v: unknown) => void = () => undefined;
    signalChain().maybeSingle.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    render(<VetVisitScreen />);
    await screen.findByTestId('booked-face');
    await waitFor(() => expect(builds()).toBe(1));
    signalAnswers(WARNING);
    const reply = await signalChain().maybeSingle();
    signalChain().maybeSingle.mockRejectedValueOnce(new Error('offline'));
    await rebuiltOnServer();
    await rebuiltOnServer();
    expect(builds()).toBe(1);
    await act(async () => answer(reply));
    expect(await screen.findByText(SAFETY)).toBeTruthy();
    await settled();
    expect(builds()).toBe(2);
  });

  it('a Signal that moves as the build is drawn is still heard, once', async () => {
    seedBooking();
    jest.spyOn(getReadyBuild, 'signalKey').mockReturnValueOnce('moved since');
    await open();
    await settled();
    expect(builds()).toBe(2);
  });

  it.each([['nothing', []], ['the same warning', WARNING]])('a new Signal saying %s again redraws nothing: no rebuild, no reading cue', async (_what, findings) => {
    seedBooking();
    signalAnswers(findings);
    await open();
    const [before, page] = [builds(), JSON.stringify(screen.toJSON())];
    signalAnswers(findings); // the same words, written now
    await rebuiltOnServer();
    await anotherScreenReads();
    expect(builds()).toBe(before);
    expect(JSON.stringify(screen.toJSON())).toBe(page);
  });

  it('first open with no connection: the warning Home read is there, marked as read earlier', async () => {
    seedBooking();
    signalAnswers(WARNING);
    await anotherScreenReads();
    signalChain().maybeSingle.mockRejectedValue(new Error('offline'));
    await open();
    expect(await screen.findByText(SAFETY)).toBeTruthy();
    expect(screen.getByText('from the Signal, read earlier')).toBeTruthy();
    expect(screen.getByText(new RegExp(signalFromBeforeLine('Nyx')))).toBeTruthy();
    // And a rebuild says it once.
    await refocus();
    await settled();
    expect(screen.getAllByText(SAFETY)).toHaveLength(1);
  });

  it('behind another screen it starts nothing, and a sign-out starts nothing', async () => {
    seedBooking();
    await open();
    const before = builds();
    act(() => cancelPendingSignalRegens());
    expect(builds()).toBe(before);
    // Another screen was pushed over this one: each focus effect's cleanup is its blur.
    await act(async () => {
      for (const cb of [...mockFocusCbs]) {
        const blur = cb();
        if (typeof blur === 'function') blur();
      }
    });
    await settled();
    const under = builds();
    signalAnswers(WARNING);
    await anotherScreenReads();
    await rebuiltOnServer();
    expect(builds()).toBe(under);
  });
});
