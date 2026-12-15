import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, Modal } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';

// Correct the visit row 11 (CUL-2929; spec §4.5, CV-11.0 to CV-11.5): the one page over a
// booking, driven through the ROUTE against a REAL database built from the app's own schema
// constants (C-35, C-39). The writers are the production ones, so every assertion about a
// save is an assertion about what a row holds, and "relaunch" is a second mount reading the
// same database. The drawing alone is `components/vetvisits/TodayFace.test.tsx`; Save's
// rules are `lib/visitDaySave.test.ts`.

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

const mockFocused = new Set<() => void | (() => void)>();
let mockRouteId = 'b-1';
// What a door adds to the route (row 13): Home's `ask`, a reminder's `pet`.
let mockRouteExtra: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), setParams: jest.fn(), canGoBack: jest.fn(() => true) },
  // Each focused screen's callback is kept, so a test can focus the page again (CUL-2979).
  useFocusEffect: (cb: () => void | (() => void)) => {
    const { useEffect } = require('react');
    useEffect(() => {
      mockFocused.add(cb);
      const cleanup = cb();
      return () => {
        mockFocused.delete(cb);
        if (typeof cleanup === 'function') cleanup();
      };
    }, [cb]);
  },
  useLocalSearchParams: () => ({ id: mockRouteId, ...mockRouteExtra }),
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null, useSheetMaxHeight: () => null }));
// The page's link sheets (row 05) reach Vet Files' modules, which import the client.
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../hooks/useVetContacts', () => ({ useVetContactsOn: () => false }));
jest.mock('../../hooks/useIsOnline', () => ({ useIsOnline: () => true }));
jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: () => null }));

// The record's pet is Nyx; the ACTIVE pet is Miso (frame F7), so a name or a write taken off
// the active pet shows.
const PETS = [
  { id: 'pet-nyx', name: 'Nyx', species: 'cat' },
  { id: 'pet-miso', name: 'Miso', species: 'cat' },
];
let mockPetsLoaded = true;
jest.mock('../../store/petStore', () => ({
  usePetStore: Object.assign(
    (sel: (s: unknown) => unknown) => sel({ pets: PETS, activePet: PETS[1], petsLoaded: mockPetsLoaded }),
    { getState: () => ({ pets: PETS, activePet: PETS[1], petsLoaded: mockPetsLoaded }) },
  ),
  resolveRecordPetName: (pets: Array<{ id: string; name: string }>, id: string | null | undefined) =>
    (id ? pets.find((p) => p.id === id)?.name : null) || 'your pet',
}));

jest.mock('../../lib/sync', () => ({
  syncPendingVetVisits: jest.fn(async () => undefined),
  syncPendingVetAppointments: jest.fn(async () => undefined),
  syncPendingMedications: jest.fn(async () => undefined),
  syncPendingDietTrials: jest.fn(async () => undefined),
  syncPendingDietTrialFoods: jest.fn(async () => undefined),
}));
jest.mock('../../lib/dailyRecapOffer', () => ({ surfaceOfferForValueMoment: jest.fn(async () => undefined) }));
jest.mock('../../lib/haptics', () => ({ commitVisit: jest.fn(), destructiveConfirm: jest.fn() }));
jest.mock('../../components/vetvisits/VisitReports', () => ({ VisitReports: () => null }));
let mockTrialSetupProps: Record<string, unknown> | null = null;
jest.mock('../../components/profile/StartTrialModal', () => ({
  StartTrialModal: (props: Record<string, unknown>) => {
    mockTrialSetupProps = props;
    return null;
  },
}));
let mockRemembered: string[] = [];
let mockRememberLands = true;
const mockCapturePaperwork = jest.fn(async (_petId: string) => ({ groupId: 'group-1', skipped: null }));
jest.mock('../../lib/visitPaperwork', () => ({
  captureVisitPaperwork: (petId: string) => mockCapturePaperwork(petId),
  captureVisitResults: jest.fn(async () => ({ groupId: null, skipped: null })),
  readPaperworkFor: jest.fn(async () => mockRemembered),
  // Resolves whether the pointer landed; a test sets `mockRememberLands` false for one that did not.
  rememberPaperwork: jest.fn(async (_a: string, g: string) => {
    if (!mockRememberLands) return false;
    mockRemembered = [...mockRemembered, g];
    return true;
  }),
  forgetPaperwork: jest.fn(async () => undefined),
  paperworkNotRememberedNotice: (petName: string) =>
    jest.requireActual('../../lib/visitPaperwork').paperworkNotRememberedNotice(petName),
}));
const mockLinkDoc = jest.fn(async (_groupId: string, _visitId: string | null) => undefined);
jest.mock('../../lib/vetDocumentLibrary', () => ({
  ...jest.requireActual('../../lib/vetDocumentLibrary'),
  linkVetDocumentVisit: (groupId: string, visitId: string | null) => mockLinkDoc(groupId, visitId),
}));
jest.mock('../../lib/vetDocumentCapture', () => ({ isDocumentPickerAvailable: () => true }));
const mockClearTicks = jest.fn(async (_appointmentId: string) => undefined);
jest.mock('../../lib/careVisitConcerns', () => ({
  clearCareVisitTicksFor: (appointmentId: string) => mockClearTicks(appointmentId),
}));
jest.mock('../../lib/dietTrialFacts', () => ({ readTrialScreenTrialId: jest.fn(async () => null) }));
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

import VetVisitScreen from './[id]';
import { BASE_SCHEMA_SQL } from '../../lib/localSchema';
import { MEDICATION_SCHEMA_SQL } from '../../lib/medications';
import { DIET_TRIAL_SCHEMA_SQL } from '../../lib/dietTrialMirror';
import { localDateKey } from '../../lib/vetVisits';
import { useSnackbarStore } from '../../store/snackbarStore';
import { clearVisitDayPlans, readDayPlan } from '../../lib/visitDayPlan';
import { clearHeldSwitches, readHeldSwitch } from '../../lib/visitHeldSwitch';

const SEEDED_AT = '2026-09-01T00:00:00.000Z';
/** Local noon, `days` from today: the day key holds in every CI timezone (C-29), and the
 *  fixture rides the real clock, so it is on its day whatever day the suite runs (CUL-831). */
function noon(days: number): Date {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d;
}
const NOTES = '8.22 lbs. Dr Miller isn’t concerned about the weight.';
const Q = [
  { id: 'q1', text: 'Is the trial worth continuing?', source: 'owner', source_ref: null, asked_at: null },
  { id: 'q2', text: 'Which ear was it last time?', source: 'owner', source_ref: null, asked_at: null },
];

function insert(table: string, row: Record<string, unknown>): void {
  const cols = Object.keys(row);
  mockDb.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => row[c]));
}
function seedBooking(over: Record<string, unknown> = {}): void {
  insert('vet_appointments', {
    id: 'b-1', pet_id: 'pet-nyx', scheduled_at: noon(0).toISOString(), clinic_name: 'Completely Cat Clinic',
    vet_name: 'Dr Miller', reason: 'recheck', questions: JSON.stringify(Q), notes_draft: null, vet_visit_id: null,
    cancelled_at: null, deleted_at: null, created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1, ...over,
  });
}
/** A trial on day 44 of 56 today, as the spec's fixture is on Sep 16. */
function seedTrial(over: Record<string, unknown> = {}): void {
  insert('diet_trials', {
    id: 't-1', pet_id: 'pet-nyx', started_at: localDateKey(noon(-43)), target_duration_days: 56,
    status: 'active', created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1, ...over,
  });
}
const visits = () => mockDb.prepare('SELECT * FROM vet_visits').all();
const booking = () => mockDb.prepare('SELECT * FROM vet_appointments WHERE id = ?').get('b-1')!;
const trial = () => mockDb.prepare('SELECT * FROM diet_trials WHERE id = ?').get('t-1')!;

let alertSpy: jest.SpyInstance;
beforeEach(async () => {
  jest.clearAllMocks();
  mockRouteId = 'b-1';
  mockRouteExtra = {};
  mockPetsLoaded = true;
  mockRemembered = [];
  mockRememberLands = true;
  mockTrialSetupProps = null;
  mockDb = new DatabaseSync(':memory:') as RawDb;
  mockDb.exec(BASE_SCHEMA_SQL);
  mockDb.exec(MEDICATION_SCHEMA_SQL);
  mockDb.exec(DIET_TRIAL_SCHEMA_SQL);
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await clearVisitDayPlans();
  await clearHeldSwitches();
  act(() => useSnackbarStore.getState().hide());
});
afterEach(() => {
  jest.useRealTimers();
  alertSpy.mockRestore();
  mockDb.close();
});

async function open() {
  const r = render(<VetVisitScreen />);
  await screen.findByTestId('today-face');
  return r;
}
/** The reason sheet's own radios: the chips behind it are radios too. */
const sheetReasons = () => within(screen.UNSAFE_getByType(Modal)).getAllByRole('radio');
const modals = () => screen.UNSAFE_queryAllByType(Modal).filter((m) => m.props.visible !== false);

describe('CV-11.1: on the day, the page is the Today face', () => {
  it('draws Notes, To raise, Paperwork, the plan and Save, in that order, under the record’s pet', async () => {
    seedBooking();
    seedTrial();
    await open();

    const ids = ['today-section-notes', 'today-section-questions', 'today-section-paperwork', 'today-section-plan', 'today-save'];
    const json = JSON.stringify(screen.toJSON());
    const at = ids.map((id) => json.indexOf(`"testID":"${id}"`));
    expect(at.every((i) => i > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);

    // Nyx's booking, with Miso active (CV-02.7, CV-11.5).
    expect(screen.getByText('Nyx’s vet visit')).toBeTruthy();
    expect(screen.getByText('Save Nyx’s visit')).toBeTruthy();
    expect(screen.queryByText(/Miso/)).toBeNull();
    expect(screen.getByTestId('visit-header').props.accessibilityLabel).toBe(
      'Today. Nyx’s vet visit. Completely Cat Clinic, Dr Miller, recheck',
    );
    expect(screen.getByText('To raise · 0 of 2 asked')).toBeTruthy();
    // Call C: no visit exists to add to, so the row is the Visited face's.
    expect(screen.queryByText('Add to this visit')).toBeNull();
  });

  it('with no trial running there is no plan section, and Save is still there', async () => {
    seedBooking();
    await open();
    expect(screen.queryByTestId('today-section-plan')).toBeNull();
    expect(screen.getByTestId('today-save')).toBeTruthy();
  });
});

describe('CV-11.3: kill the app mid-sentence, relaunch, the draft is there', () => {
  it('keeps what was typed before the last 600 ms, and a tick, across a kill', async () => {
    seedBooking();
    await open();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });

    fireEvent.changeText(screen.getByTestId('today-notes'), NOTES);
    // Nothing is on disk inside the debounce.
    expect(booking().notes_draft).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(650);
    });
    await waitFor(() => expect(booking().notes_draft).toBe(NOTES));
    expect(booking().synced).toBe(0);

    fireEvent.press(screen.getByTestId('today-question-q1-tick'));
    await waitFor(() => expect(String(booking().questions)).toContain('"asked_at":"2'));

    // Mid-sentence: more typing, and the process dies before the debounce fires. No
    // unmount, no cleanup, no flush: the pending timer simply never runs.
    fireEvent.changeText(screen.getByTestId('today-notes'), `${NOTES} She said we could`);
    jest.clearAllTimers();
    jest.useRealTimers();
    expect(booking().notes_draft).toBe(NOTES);

    // Relaunch: a fresh mount over the same database.
    render(<VetVisitScreen />);
    await waitFor(() => expect(screen.getAllByTestId('today-notes').at(-1)?.props.value).toBe(NOTES));
    expect(screen.getAllByText('To raise · 1 of 2 asked').length).toBeGreaterThan(0);
  });

  it('leaving the screen writes what the debounce still holds', async () => {
    seedBooking();
    const r = await open();
    fireEvent.changeText(screen.getByTestId('today-notes'), 'half a sent');
    r.unmount();
    await waitFor(() => expect(booking().notes_draft).toBe('half a sent'));
  });
});

describe('CV-11.2: Save writes one visit and the page turns to Visited', () => {
  it('moves the notes, links the booking, files the paperwork and draws the Visited face', async () => {
    seedBooking({ notes_draft: 'older draft' });
    await open();
    fireEvent.changeText(screen.getByTestId('today-notes'), NOTES);
    fireEvent.press(screen.getByLabelText('Add — Paperwork'));
    await screen.findByText('1 added, in Nyx’s Vet Files');
    // The paperwork is captured under the RECORD's pet.
    expect(mockCapturePaperwork).toHaveBeenCalledWith('pet-nyx');
    expect(visits()).toHaveLength(0);

    fireEvent.press(screen.getByTestId('today-save'));

    await screen.findByTestId('visit-page');
    expect(screen.queryByTestId('today-face')).toBeNull();
    const rows = visits();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ pet_id: 'pet-nyx', visited_at: localDateKey(noon(0)), notes: NOTES, synced: 0 });
    expect(booking()).toMatchObject({ vet_visit_id: rows[0].id, notes_draft: null });
    expect(mockLinkDoc).toHaveBeenCalledWith('group-1', rows[0].id);
    // The Visited face reads the record just written: the notes, and the questions through the booking.
    expect(screen.getByTestId('visit-notes').props.children).toBe(NOTES);
    expect(screen.getByText('Raised · 0 of 2')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  // CUL-2979: a pointer that did not land in the store lives only on screen. The owner is
  // told, a refocus (whose store read lacks it) keeps it, and Save still links it.
  it('a photo whose pointer did not land is said, survives a refocus, and is linked at Save', async () => {
    mockRememberLands = false;
    seedBooking();
    await open();
    fireEvent.press(screen.getByLabelText('Add — Paperwork'));
    await screen.findByText('1 added, in Nyx’s Vet Files');
    expect(alertSpy).toHaveBeenCalledWith('Saved to Vet Files, not linked to this visit', expect.stringContaining('Nyx’s Vet Files'));
    expect(mockRemembered).toEqual([]);

    await act(async () => {
      for (const focus of [...mockFocused]) focus();
    });
    await waitFor(() => expect(jest.requireMock('../../lib/visitPaperwork').readPaperworkFor).toHaveBeenCalledTimes(2));
    expect(screen.getByText('1 added, in Nyx’s Vet Files')).toBeTruthy();

    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(mockLinkDoc).toHaveBeenCalledWith('group-1', visits()[0].id);
  });

  // CUL-2979: the account signs out (on another phone, say) while the camera is up. The
  // capture returns into the next account's session: it remembers nothing and says nothing.
  it('a capture that spans a sign-out remembers nothing and says nothing', async () => {
    mockCapturePaperwork.mockImplementationOnce(async () => {
      jest.requireActual('../../lib/signOutEpoch').notifySignedOut();
      return { groupId: 'group-1', skipped: null };
    });
    seedBooking();
    await open();
    fireEvent.press(screen.getByLabelText('Add — Paperwork'));
    await waitFor(() => expect(mockCapturePaperwork).toHaveBeenCalled());
    await act(async () => undefined);
    expect(jest.requireMock('../../lib/visitPaperwork').rememberPaperwork).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(screen.queryByText('1 added, in Nyx’s Vet Files')).toBeNull();
  });

  it('two taps in one frame write one visit', async () => {
    seedBooking();
    await open();
    const save = screen.getByTestId('today-save');
    fireEvent.press(save);
    fireEvent.press(save);
    await screen.findByTestId('visit-page');
    expect(visits()).toHaveLength(1);
  });

  it('nothing typed is required', async () => {
    seedBooking();
    await open();
    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(visits()[0]).toMatchObject({ notes: null, clinic_name: 'Completely Cat Clinic' });
  });

  it('a booking already saved elsewhere is not saved again, and the words on screen are kept', async () => {
    seedBooking();
    await open();
    fireEvent.changeText(screen.getByTestId('today-notes'), 'typed here');
    // Another phone's save lands under the open face.
    insert('vet_visits', {
      id: 'v-other', pet_id: 'pet-nyx', visited_at: localDateKey(noon(0)), channel: 'in_clinic',
      created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
    });
    mockDb.prepare('UPDATE vet_appointments SET vet_visit_id = ? WHERE id = ?').run('v-other', 'b-1');

    fireEvent.press(screen.getByTestId('today-save'));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('This visit was already saved', expect.any(String), expect.any(Array)));
    expect(visits()).toHaveLength(1);
    // Still the Today face, so the owner can copy the words; *Open the visit* turns the page.
    expect(screen.getByTestId('today-notes').props.value).toBe('typed here');
    const buttons = alertSpy.mock.calls.at(-1)?.[2] as Array<{ text: string; onPress?: () => void }>;
    act(() => buttons.find((b) => b.text === 'Open the visit')?.onPress?.());
    await screen.findByTestId('visit-page');
  });
});

describe('CV-11.4: the plan chips write only at Save', () => {
  it('Keep records the choice, and the trial is linked by Save and not before', async () => {
    seedBooking();
    seedTrial();
    await open();
    const before = trial();
    fireEvent.press(screen.getByText('Keep'));
    expect(await screen.findByText('Keeps going. Written when you save the visit.')).toBeTruthy();
    expect(trial()).toEqual(before);
    expect(visits()).toHaveLength(0);

    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(trial()).toMatchObject({ vet_visit_id: visits()[0].id, status: 'active' });
  });

  it('Ended before the target asks why, writes nothing, and Save ends it with that reason', async () => {
    seedBooking();
    seedTrial();
    await open();
    const before = trial();
    fireEvent.press(screen.getByText('Ended'));
    // The reason sheet is the page's one Modal.
    await waitFor(() => expect(modals()).toHaveLength(1));
    fireEvent.press(sheetReasons()[0]);
    fireEvent.press(screen.getByText('End it'));

    expect(await screen.findByText('Ends today. Written when you save the visit.')).toBeTruthy();
    expect(modals()).toHaveLength(0);
    expect(trial()).toEqual(before);

    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    const ended = trial();
    expect(ended).toMatchObject({ status: 'abandoned', ended_at: localDateKey(new Date()), vet_visit_id: visits()[0].id });
    expect(ended.stopped_reason).toEqual(expect.any(String));
  });

  it('*Keep it* on the reason sheet leaves the row at rest, and Save leaves the trial alone', async () => {
    seedBooking();
    seedTrial();
    await open();
    const before = trial();
    fireEvent.press(screen.getByText('Ended'));
    await waitFor(() => expect(modals()).toHaveLength(1));
    fireEvent.press(screen.getByText('Keep it'));
    await waitFor(() => expect(modals()).toHaveLength(0));
    expect(screen.queryByTestId('today-plan-line')).toBeNull();

    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(trial()).toEqual(before);
  });

  it('an answer can be changed in the room: the last chip is the one Save writes', async () => {
    seedBooking();
    seedTrial();
    await open();
    fireEvent.press(screen.getByText('Ended'));
    await waitFor(() => expect(modals()).toHaveLength(1));
    fireEvent.press(sheetReasons()[0]);
    fireEvent.press(screen.getByText('End it'));
    await screen.findByText('Ends today. Written when you save the visit.');
    fireEvent.press(screen.getByText('Keep'));
    await screen.findByText('Keeps going. Written when you save the visit.');

    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(trial()).toMatchObject({ status: 'active', ended_at: null });
  });

  it('Extended: the length chosen IS the answer, with no second button, and Save moves the window', async () => {
    seedBooking();
    seedTrial();
    await open();
    fireEvent.press(screen.getByText('Extended'));
    const panel = await screen.findByTestId('extend-trial-panel');
    // Held mode draws no *Extend the trial* button: nothing here extends anything yet.
    expect(screen.queryByText('Extend the trial')).toBeNull();
    const lengths = within(panel).getAllByRole('radio');
    fireEvent.press(lengths[0]);
    expect(await screen.findByText(/^Extended · ends .+\. Written when you save the visit\.$/)).toBeTruthy();
    expect(screen.getByTestId('extend-trial-line').props.children).toMatch(/recorded as the vet’s call when you save$/);
    expect(trial()).toMatchObject({ target_duration_days: 56, vet_visit_id: null });

    // The vet changes his mind: the second length replaces the first, and Save writes it.
    fireEvent.press(lengths[1]);
    await waitFor(async () => expect((await readDayPlan('b-1'))?.verdict).toBe('extended'));
    const held = await readDayPlan('b-1');
    const total = held?.verdict === 'extended' ? held.totalDays : 0;
    expect(total).toBeGreaterThan(56);

    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(trial()).toMatchObject({ target_duration_days: total, vet_visit_id: visits()[0].id });
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('Extended with no length chosen asks before saving, and *Save without it* leaves the window', async () => {
    seedBooking();
    seedTrial();
    await open();
    fireEvent.press(screen.getByText('Extended'));
    await screen.findByTestId('extend-trial-panel');
    fireEvent.press(screen.getByTestId('today-save'));
    expect(alertSpy).toHaveBeenCalledWith('How long is the trial extended?', expect.any(String), expect.any(Array));
    expect(visits()).toHaveLength(0);
    const buttons = alertSpy.mock.calls.at(-1)?.[2] as Array<{ text: string; onPress?: () => void }>;
    act(() => buttons.find((b) => b.text === 'Save without it')?.onPress?.());
    await screen.findByTestId('visit-page');
    expect(trial()).toMatchObject({ target_duration_days: 56, vet_visit_id: null });
  });

  it('Switched saves and links first, then opens the trial setup over the Visited face (call A)', async () => {
    seedBooking();
    seedTrial();
    await open();
    fireEvent.press(screen.getByText('Switched'));
    await screen.findByText('You’ll set up the new trial right after you save the visit.');
    expect(mockTrialSetupProps).toBeNull();

    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    await waitFor(() => expect(mockTrialSetupProps).not.toBeNull());
    expect(mockTrialSetupProps).toMatchObject({ petId: 'pet-nyx', petName: 'Nyx', vetVisitId: visits()[0].id });
    // Nothing is ended by the chip: the setup's own step owns that, and closing it leaves the trial.
    expect(trial()).toMatchObject({ status: 'active', ended_at: null, vet_visit_id: visits()[0].id });
    act(() => (mockTrialSetupProps?.onClose as () => void)());
    expect(trial()).toMatchObject({ status: 'active' });
  });
});

describe('a held choice never goes quietly (adversarial pass 1, B1)', () => {
  async function chooseEndedRefused() {
    fireEvent.press(screen.getByText('Ended'));
    await waitFor(() => expect(modals()).toHaveLength(1));
    fireEvent.press(sheetReasons()[0]);
    fireEvent.press(screen.getByText('End it'));
    await screen.findByText('Ends today. Written when you save the visit.');
  }

  it('leaving without Save keeps the choice and its reason, and a relaunch shows it chosen', async () => {
    seedBooking();
    seedTrial();
    const r = await open();
    await chooseEndedRefused();
    const held = await readDayPlan('b-1');
    expect(held).toMatchObject({ verdict: 'ended', trialId: 't-1', endOn: localDateKey(new Date()) });

    // Back out (or a kill: nothing but the store is consulted on the way back in).
    r.unmount();
    expect(trial()).toMatchObject({ status: 'active', stopped_reason: null });

    await open();
    expect(await screen.findByText('Ends today. Written when you save the visit.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(trial()).toMatchObject({ status: 'abandoned', stopped_reason: (held as { reason: string }).reason });
    // Written, so nothing is held any more.
    await waitFor(async () => expect(await readDayPlan('b-1')).toBeNull());
  });

  it('a choice the store could not take is SAID once: a relaunch would restore the earlier one (CUL-2975)', async () => {
    seedBooking();
    seedTrial();
    await open();
    fireEvent.press(screen.getByText('Keep'));
    await waitFor(async () => expect(await readDayPlan('b-1')).toMatchObject({ verdict: 'keep' }));

    // The day-plan store stops answering: Keep stays stored, so the new choice must be said.
    const getItem = AsyncStorage.getItem as jest.Mock;
    const real = getItem.getMockImplementation();
    getItem.mockImplementation((key: string) =>
      key === 'nyx.visitDayPlan' ? Promise.reject(new Error('disk')) : real?.(key));
    try {
      await chooseEndedRefused();
      await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Your choice isn’t kept yet', expect.any(String)));
      fireEvent.press(screen.getByText('Keep'));
      fireEvent.press(screen.getByText('Ended'));
      await waitFor(() => expect(modals()).toHaveLength(1));
      // Said once per failing spell, not on every tap.
      const said = () => alertSpy.mock.calls.filter((c) => c[0] === 'Your choice isn’t kept yet').length;
      expect(said()).toBe(1);
      expect(alertSpy.mock.calls.find((c) => c[0] === 'Your choice isn’t kept yet')?.[1]).toContain('an earlier choice may come back');
      fireEvent.press(screen.getByText('Cancel'));
      await waitFor(() => expect(modals()).toHaveLength(0));

      // The store answers again: a landed write ends the spell, so the next failure is said again.
      getItem.mockImplementation(real);
      fireEvent.press(screen.getByText('Keep'));
      await waitFor(async () => expect(await readDayPlan('b-1')).toMatchObject({ verdict: 'keep' }));
      getItem.mockImplementation((key: string) =>
        key === 'nyx.visitDayPlan' ? Promise.reject(new Error('disk')) : real?.(key));
      await chooseEndedRefused();
      await waitFor(() => expect(said()).toBe(2));
    } finally {
      getItem.mockImplementation(real);
    }
  });

  it('a trial ended and replaced elsewhere under a held choice is SAID, and the row goes back to rest', async () => {
    seedBooking();
    seedTrial({ food_label: 'Royal Canin Selected Protein' });
    const r = await open();
    await chooseEndedRefused();
    r.unmount();

    // Another phone: t-1 ended as vet advised, t-2 started.
    mockDb.prepare("UPDATE diet_trials SET status = 'abandoned', ended_at = ?, stopped_reason = 'vet_advised' WHERE id = 't-1'")
      .run(localDateKey(noon(0)));
    insert('diet_trials', {
      id: 't-2', pet_id: 'pet-nyx', started_at: localDateKey(noon(0)), target_duration_days: 56, status: 'active',
      created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
    });

    await open();
    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        'Your choice for the trial wasn’t kept',
        // An ending carries a reason, and the owner is told that it went too.
        expect.stringMatching(/wasn’t written.*The reason you gave for ending it was not saved\./),
      ),
    );
    // No chip stays selected on the new trial's row, and nothing is held.
    expect(screen.queryByTestId('today-plan-line')).toBeNull();
    expect(screen.getAllByRole('radio').every((c) => c.props.accessibilityState?.checked !== true)).toBe(true);
    expect(await readDayPlan('b-1')).toBeNull();

    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    const t2 = mockDb.prepare("SELECT * FROM diet_trials WHERE id = 't-2'").get()!;
    expect(t2).toMatchObject({ status: 'active', vet_visit_id: null });
    expect(trial()).toMatchObject({ stopped_reason: 'vet_advised', vet_visit_id: null });
  });

  it('a booking found already saved with a choice still held says the choice was not written', async () => {
    seedBooking();
    seedTrial();
    const r = await open();
    fireEvent.press(screen.getByText('Keep'));
    await waitFor(async () => expect(await readDayPlan('b-1')).not.toBeNull());
    r.unmount();
    insert('vet_visits', {
      id: 'v-other', pet_id: 'pet-nyx', visited_at: localDateKey(noon(0)), channel: 'in_clinic',
      created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
    });
    mockDb.prepare('UPDATE vet_appointments SET vet_visit_id = ? WHERE id = ?').run('v-other', 'b-1');

    render(<VetVisitScreen />);
    await screen.findByTestId('visit-page');
    expect(alertSpy).toHaveBeenCalledWith('The visit is saved. The trial didn’t change', expect.stringContaining('was not written'));
    expect(await readDayPlan('b-1')).toBeNull();
    expect(trial().vet_visit_id).toBeNull();
    // The room's ticks go with the booking's turn on this path too.
    expect(mockClearTicks).toHaveBeenCalledWith('b-1');
  });

  it('a trial read that FAILS once is not "no trial": the held reason is kept, nothing false is said, and it comes back (pass 2)', async () => {
    seedBooking();
    seedTrial();
    const r = await open();
    await chooseEndedRefused();
    const held = await readDayPlan('b-1');
    r.unmount();

    // Relaunch, and the trial read throws this once (a busy database).
    const real = mockDb.prepare.bind(mockDb);
    const spy = jest.spyOn(mockDb, 'prepare').mockImplementation((sql: string) => {
      if (/FROM diet_trials/.test(sql)) throw new Error('SQLITE_BUSY');
      return real(sql);
    });
    const second = await open();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(await readDayPlan('b-1')).toEqual(held);
    spy.mockRestore();
    second.unmount();
    expect(await readDayPlan('b-1')).toEqual(held);

    // The read answers next time: the choice is back on its row, and Save writes it.
    await open();
    expect(await screen.findByText('Ends today. Written when you save the visit.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(trial()).toMatchObject({ status: 'abandoned', stopped_reason: (held as { reason: string }).reason });
  });

  it('a Save over a trial read that never answered says the held choice was not written, never writes it unseen', async () => {
    seedBooking();
    seedTrial();
    const r = await open();
    await chooseEndedRefused();
    r.unmount();
    const real = mockDb.prepare.bind(mockDb);
    const spy = jest.spyOn(mockDb, 'prepare').mockImplementation((sql: string) => {
      if (/FROM diet_trials/.test(sql)) throw new Error('SQLITE_BUSY');
      return real(sql);
    });
    await open();
    // Only the face's own trial read failed; the database answers again from here.
    spy.mockRestore();
    expect(screen.queryByTestId('today-section-plan')).toBeNull();
    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(alertSpy).toHaveBeenCalledWith('The visit is saved. The trial didn’t change', expect.stringContaining('was not written'));
    expect(trial()).toMatchObject({ status: 'active', stopped_reason: null });
  });

  it('a damaged stored choice is never written: an unknown reason is dropped, an end day outside the trial is said (pass 2)', async () => {
    seedBooking();
    seedTrial();
    const AsyncStorage = require('@react-native-async-storage/async-storage').default ?? require('@react-native-async-storage/async-storage');
    // An unrecognised reason: not a plan at all, so the row rests and nothing is held.
    await AsyncStorage.setItem('nyx.visitDayPlan', JSON.stringify({
      'b-1': { verdict: 'ended', trialId: 't-1', endOn: localDateKey(new Date()), reason: 'Refused ' },
    }));
    const r = await open();
    expect(screen.queryByTestId('today-plan-line')).toBeNull();
    r.unmount();

    // A known reason on a day before the trial began: said, dropped, and never written.
    await AsyncStorage.setItem('nyx.visitDayPlan', JSON.stringify({
      'b-1': { verdict: 'ended', trialId: 't-1', endOn: '2020-01-01', reason: 'refused' },
    }));
    await open();
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('Your choice for the trial wasn’t kept', expect.any(String)));
    expect(screen.queryByTestId('today-plan-line')).toBeNull();
    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(trial()).toMatchObject({ status: 'active', ended_at: null, stopped_reason: null });
  });

  it('a kill between the visit and the trial write is said when the visit is next opened (CUL-2942)', async () => {
    // What the phone holds after that kill: the visit, the booking logged as it, the trial
    // untouched, and the choice still in the store because Save never got to drop it.
    insert('vet_visits', {
      id: 'v-1', pet_id: 'pet-nyx', visited_at: localDateKey(noon(0)), channel: 'in_clinic',
      created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
    });
    seedBooking({ vet_visit_id: 'v-1' });
    seedTrial();
    const AsyncStorage = require('@react-native-async-storage/async-storage').default ?? require('@react-native-async-storage/async-storage');
    await AsyncStorage.setItem('nyx.visitDayPlan', JSON.stringify({
      'b-1': { verdict: 'ended', trialId: 't-1', endOn: localDateKey(new Date()), reason: 'refused' },
    }));

    // Opened as the VISIT, the way History or the vet page would.
    mockRouteId = 'v-1';
    const r = render(<VetVisitScreen />);
    await screen.findByTestId('visit-page');
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith('The trial didn’t change', expect.stringContaining('Nyx’s trial')));
    expect(await readDayPlan('b-1')).toBeNull();
    expect(trial()).toMatchObject({ status: 'active', stopped_reason: null });

    // Once: the next open has nothing left to say.
    r.unmount();
    alertSpy.mockClear();
    render(<VetVisitScreen />);
    await screen.findByTestId('visit-page');
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('a normal Save leaves nothing held, so the visit it turns to says nothing', async () => {
    seedBooking();
    seedTrial();
    await open();
    fireEvent.press(screen.getByText('Keep'));
    await screen.findByText('Keeps going. Written when you save the visit.');
    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    await waitFor(() => expect(trial().vet_visit_id).toBe(visits()[0].id));
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('the day’s Save drops the room’s concern ticks, so no later screen turns them into answers', async () => {
    seedBooking();
    await open();
    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(mockClearTicks).toHaveBeenCalledWith('b-1');
  });
});

// CUL-2951, ruling (a): *Switched* is held for the visit until the setup reports a started
// trial, and named on the page's next open (instances 2 and 3: named and dropped).
describe('Switched is held until a trial starts, and a dropped choice is said (CUL-2951)', () => {
  const NOT_SET_UP = 'The new trial isn’t set up';
  /** The buttons of the last alert with this title. */
  function buttonsOf(title: string): Array<{ text: string; onPress?: () => void }> {
    const call = [...alertSpy.mock.calls].reverse().find((c) => c[0] === title);
    if (!call) throw new Error(`no alert titled ${title}`);
    return call[2] as Array<{ text: string; onPress?: () => void }>;
  }
  async function saveSwitched(): Promise<string> {
    seedBooking();
    seedTrial({ food_label: 'Royal Canin Selected Protein' });
    await open();
    fireEvent.press(screen.getByText('Switched'));
    await screen.findByText('You’ll set up the new trial right after you save the visit.');
    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    await waitFor(() => expect(mockTrialSetupProps).not.toBeNull());
    return visits()[0].id as string;
  }

  it('a kill during the setup: Save held the switch, and the visit’s next open names it and reopens the setup', async () => {
    const r = await saveSwitched();
    const visitId = r;
    // Held for the visit, not the booking: the booking's entry is gone with Save.
    expect(await readHeldSwitch(visitId)).toEqual({ trialId: 't-1' });
    expect(await readDayPlan('b-1')).toBeNull();
    // The setup is up, so nothing is named over it.
    expect(alertSpy).not.toHaveBeenCalledWith(NOT_SET_UP, expect.anything(), expect.anything());

    // The OS evicts the app mid-setup. Relaunch, and the visit is opened from History.
    screen.unmount();
    mockTrialSetupProps = null;
    alertSpy.mockClear();
    mockRouteId = visitId;
    render(<VetVisitScreen />);
    await screen.findByTestId('visit-page');
    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        NOT_SET_UP,
        expect.stringMatching(/switched Nyx’s diet.*current one keeps running/),
        expect.any(Array),
      ),
    );
    expect(trial()).toMatchObject({ status: 'active', stopped_reason: null });
    expect(mockTrialSetupProps).toBeNull();
    act(() => buttonsOf(NOT_SET_UP).find((b) => b.text === 'Set it up')!.onPress!());
    await waitFor(() => expect(mockTrialSetupProps).toMatchObject({ petId: 'pet-nyx', vetVisitId: visitId }));
    // Still held: only a start drops it.
    expect(await readHeldSwitch(visitId)).toEqual({ trialId: 't-1' });
  });

  it('a setup closed early names the switch at once and keeps it held for the next open', async () => {
    const visitId = await saveSwitched();
    act(() => (mockTrialSetupProps?.onClose as () => void)());
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith(NOT_SET_UP, expect.any(String), expect.any(Array)));
    act(() => buttonsOf(NOT_SET_UP).find((b) => b.text === 'Later')!.onPress?.());
    expect(await readHeldSwitch(visitId)).toEqual({ trialId: 't-1' });

    screen.unmount();
    alertSpy.mockClear();
    mockRouteId = visitId;
    render(<VetVisitScreen />);
    await screen.findByTestId('visit-page');
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith(NOT_SET_UP, expect.any(String), expect.any(Array)));
  });

  it('*It wasn’t switched* drops the switch, and the next open says nothing', async () => {
    const visitId = await saveSwitched();
    act(() => (mockTrialSetupProps?.onClose as () => void)());
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith(NOT_SET_UP, expect.any(String), expect.any(Array)));
    act(() => buttonsOf(NOT_SET_UP).find((b) => b.text === 'It wasn’t switched')!.onPress!());
    await waitFor(async () => expect(await readHeldSwitch(visitId)).toBeNull());
    expect(trial()).toMatchObject({ status: 'active', vet_visit_id: visitId });
  });

  it('a started trial drops the switch, and the next open says nothing', async () => {
    const visitId = await saveSwitched();
    // What the setup's start writes: t-1 ended as switched away from, t-2 running.
    mockDb.prepare("UPDATE diet_trials SET status = 'abandoned', ended_at = ?, stopped_reason = 'vet_advised' WHERE id = 't-1'")
      .run(localDateKey(noon(0)));
    insert('diet_trials', {
      id: 't-2', pet_id: 'pet-nyx', started_at: localDateKey(noon(0)), target_duration_days: 56, status: 'active',
      created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
    });
    act(() => (mockTrialSetupProps?.onStarted as (id: string) => void)('t-2'));
    await waitFor(async () => expect(await readHeldSwitch(visitId)).toBeNull());

    screen.unmount();
    alertSpy.mockClear();
    mockRouteId = visitId;
    render(<VetVisitScreen />);
    await screen.findByTestId('visit-page');
    expect(alertSpy).not.toHaveBeenCalledWith(NOT_SET_UP, expect.anything(), expect.anything());
  });

  it('a new trial started elsewhere (the Pet tab) ends the switch without a word', async () => {
    const visitId = await saveSwitched();
    screen.unmount();
    mockDb.prepare("UPDATE diet_trials SET status = 'abandoned', ended_at = ? WHERE id = 't-1'").run(localDateKey(noon(0)));
    insert('diet_trials', {
      id: 't-2', pet_id: 'pet-nyx', started_at: localDateKey(noon(0)), target_duration_days: 56, status: 'active',
      created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
    });
    alertSpy.mockClear();
    mockRouteId = visitId;
    render(<VetVisitScreen />);
    await screen.findByTestId('visit-page');
    await waitFor(async () => expect(await readHeldSwitch(visitId)).toBeNull());
    expect(alertSpy).not.toHaveBeenCalledWith(NOT_SET_UP, expect.anything(), expect.anything());
  });

  it('a booking moved ahead of its day names the held choice as not written, and drops it', async () => {
    seedBooking();
    seedTrial();
    const r = await open();
    fireEvent.press(screen.getByText('Keep'));
    await waitFor(async () => expect(await readDayPlan('b-1')).not.toBeNull());
    r.unmount();
    // Moved to next week, here or on another phone.
    mockDb.prepare('UPDATE vet_appointments SET scheduled_at = ? WHERE id = ?').run(noon(7).toISOString(), 'b-1');

    render(<VetVisitScreen />);
    await screen.findByTestId('booked-face');
    expect(alertSpy).toHaveBeenCalledWith('Your choice for the trial wasn’t kept', expect.stringContaining('moved off today'));
    expect(await readDayPlan('b-1')).toBeNull();
    expect(trial()).toMatchObject({ status: 'active', vet_visit_id: null });
  });

  it('a booking marked as not happening names the held choice as not written, and drops it', async () => {
    seedBooking();
    seedTrial();
    const r = await open();
    fireEvent.press(screen.getByText('Ended'));
    await waitFor(() => expect(modals()).toHaveLength(1));
    fireEvent.press(sheetReasons()[0]);
    fireEvent.press(screen.getByText('End it'));
    await waitFor(async () => expect(await readDayPlan('b-1')).not.toBeNull());
    r.unmount();
    // Another phone: *It didn't happen*.
    mockDb.prepare('UPDATE vet_appointments SET cancelled_at = ? WHERE id = ?').run(SEEDED_AT, 'b-1');

    render(<VetVisitScreen />);
    expect(await screen.findByText('This visit is no longer on the record.')).toBeTruthy();
    expect(alertSpy).toHaveBeenCalledWith(
      'Your choice for the trial wasn’t kept',
      expect.stringContaining('no longer on the calendar'),
    );
    expect(await readDayPlan('b-1')).toBeNull();
    expect(trial()).toMatchObject({ status: 'active', stopped_reason: null });
  });
});

describe('the notes field’s edges (code review)', () => {
  it('the field is not editable while Save runs, so no word lands on no record', async () => {
    seedBooking();
    await open();
    fireEvent.changeText(screen.getByTestId('today-notes'), NOTES);
    fireEvent.press(screen.getByTestId('today-save'));
    expect(screen.getByTestId('today-notes').props.editable).toBe(false);
    await screen.findByTestId('visit-page');
    expect(visits()[0].notes).toBe(NOTES);
  });

  it('a draft write that fails is said once, withdraws "Saved as you type", and stops *It didn’t happen*', async () => {
    seedBooking({ scheduled_at: noon(-3).toISOString() });
    await open();
    // The draft's UPDATE fails; every other statement runs.
    const real = mockDb.prepare.bind(mockDb);
    const spy = jest.spyOn(mockDb, 'prepare').mockImplementation((sql: string) => {
      if (/SET notes_draft/.test(sql)) throw new Error('disk');
      return real(sql);
    });
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    fireEvent.changeText(screen.getByTestId('today-notes'), 'one');
    await act(async () => {
      jest.advanceTimersByTime(650);
    });
    await waitFor(() => expect(screen.getByTestId('today-notes-status').props.children).toBe('Not saving right now. Copy what you’ve typed.'));
    fireEvent.changeText(screen.getByTestId('today-notes'), 'one two');
    await act(async () => {
      jest.advanceTimersByTime(650);
    });
    jest.useRealTimers();
    expect(alertSpy.mock.calls.filter((c) => c[0] === 'Your notes aren’t saving')).toHaveLength(1);

    // The cancel would leave with the words on no record: it stops instead.
    fireEvent.press(screen.getByTestId('booking-more'));
    fireEvent.press(await screen.findByText('It didn’t happen'));
    await waitFor(() => expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(0));
    expect(booking().cancelled_at).toBeNull();
    expect(router.back).not.toHaveBeenCalled();
    expect(screen.getByTestId('today-notes').props.value).toBe('one two');

    // Once a write lands, the line says so again.
    spy.mockRestore();
    fireEvent(screen.getByTestId('today-notes'), 'blur');
    await waitFor(() => expect(booking().notes_draft).toBe('one two'));
    await waitFor(() => expect(screen.getByTestId('today-notes-status').props.children).toBe('Saved as you type'));
  });
});

describe('CV-11.0: the plan on a booking answered late', () => {
  it('is offered for a trial that had begun by the visit’s day, and not for one started since', async () => {
    seedBooking({ scheduled_at: noon(-3).toISOString() });
    seedTrial({ started_at: localDateKey(noon(-1)) });
    await open();
    // Started two days AFTER the visit: not something this visit could have decided about.
    expect(screen.queryByTestId('today-section-plan')).toBeNull();
    mockDb.prepare('UPDATE diet_trials SET started_at = ? WHERE id = ?').run(localDateKey(noon(-3)), 't-1');
    render(<VetVisitScreen />);
    expect((await screen.findAllByTestId('today-section-plan')).length).toBe(1);
  });
});

describe('CV-11.4: exactly one Modal at a time (CUL-662)', () => {
  it('each sheet is the only Modal while it is up, and none is mounted at rest', async () => {
    seedBooking();
    seedTrial();
    await open();
    expect(modals()).toHaveLength(0);

    fireEvent.press(screen.getByTestId('today-question-q1-open'));
    await waitFor(() => expect(modals()).toHaveLength(1));
    expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(1);
    fireEvent(screen.UNSAFE_getByType(Modal), 'requestClose');
    await waitFor(() => expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(0));

    fireEvent.press(screen.getByLabelText('Add — Add a question'));
    await waitFor(() => expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(1));
    fireEvent(screen.UNSAFE_getByType(Modal), 'requestClose');
    await waitFor(() => expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(0));

    fireEvent.press(screen.getByTestId('booking-more'));
    await waitFor(() => expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(1));
    expect(screen.getByTestId('booking-menu').props.accessibilityViewIsModal).toBe(true);
  });
});

describe('CV-11.0: a passed booking with no visit', () => {
  it('opens the Today face with its own date, and saves under that date', async () => {
    seedBooking({ scheduled_at: noon(-3).toISOString() });
    await open();
    const label = String(screen.getByTestId('visit-header').props.accessibilityLabel);
    expect(label).toMatch(/not saved yet\. Nyx’s vet visit/);
    // The eyebrow draws what VoiceOver hears.
    expect(screen.getByText(/ · not saved yet$/)).toBeTruthy();
    expect(label.startsWith('Today')).toBe(false);
    expect(screen.getByTestId('face-today', { includeHiddenElements: true })).toBeTruthy();

    fireEvent.press(screen.getByTestId('today-save'));
    await screen.findByTestId('visit-page');
    expect(visits()[0].visited_at).toBe(localDateKey(noon(-3)));
  });

  it('⋯ holds *Change this appointment*, which opens the shipped edit with the draft written', async () => {
    seedBooking({ scheduled_at: noon(-3).toISOString() });
    await open();
    fireEvent.changeText(screen.getByTestId('today-notes'), 'before the edit');
    fireEvent.press(screen.getByTestId('booking-more'));
    fireEvent.press(await screen.findByText('Change this appointment'));
    expect(router.push).toHaveBeenCalledWith('/vet-visits/edit-appointment?appointment=b-1');
    expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
    await waitFor(() => expect(booking().notes_draft).toBe('before the edit'));
  });

  it('*It didn’t happen* acts at once, keeps the notes and questions, offers Undo, and leaves', async () => {
    seedBooking({ scheduled_at: noon(-3).toISOString() });
    await open();
    fireEvent.changeText(screen.getByTestId('today-notes'), 'kept with it');
    fireEvent.press(screen.getByTestId('booking-more'));
    fireEvent.press(await screen.findByText('It didn’t happen'));

    await waitFor(() => expect(booking().cancelled_at).not.toBeNull());
    // No confirm (C-21: one net, the Undo).
    expect(alertSpy).not.toHaveBeenCalled();
    expect(booking().notes_draft).toBe('kept with it');
    expect(booking().questions).toBe(JSON.stringify(Q));
    expect(visits()).toHaveLength(0);
    await waitFor(() => expect(router.back).toHaveBeenCalled());

    const snack = useSnackbarStore.getState();
    const payload = (snack as unknown as { payload?: { actionLabel?: string; onAction?: () => void } }).payload;
    expect(payload?.actionLabel).toBe('Undo');
    await act(async () => {
      payload?.onAction?.();
    });
    await waitFor(() => expect(booking().cancelled_at).toBeNull());
  });
});

describe('the other answers an id can have', () => {
  // A booking ahead of its day is the Booked face: `[id].booked.test.tsx` (row 12).

  it('a booking that is already a visit turns straight to it', async () => {
    insert('vet_visits', {
      id: 'v-1', pet_id: 'pet-nyx', visited_at: localDateKey(noon(0)), channel: 'in_clinic', notes: 'saved earlier',
      created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
    });
    seedBooking({ vet_visit_id: 'v-1' });
    render(<VetVisitScreen />);
    await screen.findByTestId('visit-page');
    expect(screen.queryByTestId('today-face')).toBeNull();
    expect(visits()).toHaveLength(1);
  });

  it('an id that is neither says the page’s own missing line, with no ⋯', async () => {
    mockRouteId = 'nothing';
    render(<VetVisitScreen />);
    expect(await screen.findByText('This visit is no longer on the record.')).toBeTruthy();
    expect(screen.queryByTestId('booking-more')).toBeNull();
    expect(screen.queryByTestId('visit-more')).toBeNull();
  });

  it('a cancelled booking is not offered a Save', async () => {
    seedBooking({ cancelled_at: SEEDED_AT });
    render(<VetVisitScreen />);
    expect(await screen.findByText('This visit is no longer on the record.')).toBeTruthy();
    expect(screen.queryByTestId('today-save')).toBeNull();
  });
});

// Row 13 (CUL-2825; CV-13.1): what the doors that used to open Get ready bring to the page.
describe('CV-13.1: the doors that opened Get ready land here', () => {
  it('Home’s *Add a question* opens the add sheet once, and spends the param', async () => {
    mockRouteExtra = { ask: '1' };
    seedBooking();
    const view = render(<VetVisitScreen />);
    await screen.findByTestId('today-face');
    await waitFor(() => expect(router.setParams).toHaveBeenCalledWith({ ask: undefined }));
    expect(view.UNSAFE_getAllByType(Modal).filter((m) => m.props.visible !== false)).toHaveLength(1);
    expect(router.setParams).toHaveBeenCalledTimes(1);
    // A re-render with the param still on the route does not open it again (C-22).
    view.rerender(<VetVisitScreen />);
    await act(async () => {});
    expect(router.setParams).toHaveBeenCalledTimes(1);
  });

  it('with no `ask`, no sheet opens', async () => {
    seedBooking();
    const view = render(<VetVisitScreen />);
    await screen.findByTestId('today-face');
    expect(view.UNSAFE_queryAllByType(Modal).filter((m) => m.props.visible !== false)).toHaveLength(0);
    expect(router.setParams).not.toHaveBeenCalled();
  });

  it('a reminder tapped after its booking was cancelled goes to THAT pet’s vet page and says why (CUL-2729)', async () => {
    mockRouteExtra = { pet: 'pet-nyx' };
    seedBooking({ cancelled_at: SEEDED_AT });
    render(<VetVisitScreen />);
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith({ pathname: '/vet-visits', params: { pet: 'pet-nyx' } }),
    );
    expect(router.replace).toHaveBeenCalledTimes(1);
  });

  it('a reminder naming a pet this account does not hold stays on the missing line', async () => {
    mockRouteExtra = { pet: 'pet-someone-else' };
    seedBooking({ cancelled_at: SEEDED_AT });
    render(<VetVisitScreen />);
    expect(await screen.findByText('This visit is no longer on the record.')).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('before the pet list has answered, the stale tap waits rather than guessing', async () => {
    mockRouteExtra = { pet: 'pet-nyx' };
    mockPetsLoaded = false;
    seedBooking({ cancelled_at: SEEDED_AT });
    render(<VetVisitScreen />);
    expect(await screen.findByText('This visit is no longer on the record.')).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('a live booking opened from a reminder is just the page: no redirect', async () => {
    mockRouteExtra = { pet: 'pet-nyx' };
    seedBooking();
    render(<VetVisitScreen />);
    await screen.findByTestId('today-face');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('Back with nothing to go back to lands on the BOOKING’s pet, not the active one', async () => {
    seedBooking();
    render(<VetVisitScreen />);
    await screen.findByTestId('today-face');
    (router.canGoBack as jest.Mock).mockReturnValueOnce(false);
    fireEvent.press(screen.getByLabelText('Back'));
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/vet-visits', params: { pet: 'pet-nyx' } });
  });
});
