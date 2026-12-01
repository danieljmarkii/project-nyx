// Get ready — AC 4 (CUL-903 VV-5; vet-visits spec §7).
//
// Two claims, and they are the two the PM's "promote, don't rebuild" rests on:
//
//   1. the rundown Get ready renders is BYTE-IDENTICAL to the one `/rundown`
//      renders — `toJSON()` deep-equal over the block, from one fixture;
//   2. it makes ZERO MODEL CALLS, through mount and every tap.
//
// The second is not hypothetical hygiene. The obvious way to read the Signal's
// findings on this screen is `useSignal()`, and that hook refreshes a stale cache:
// `readSignalsAndRefresh` → `regenerateSignal` → `functions.invoke('generate-signal')`
// → the Haiku phrasing call. Opening Get ready on a day-old cache would have spent a
// model call. The spy below is what keeps the screen honest about that.

jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});

const params: { current: Record<string, string> } = { current: {} };
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), setParams: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => params.current,
  // The screen re-reads on FOCUS (CUL-952), so the mock has to provide the hook.
  // The registered callback is kept so a test can fire a re-focus explicitly —
  // without that, "it re-reads when you come back" is untestable and the stale-date
  // defect this replaced would be invisible again.
  useFocusEffect: (cb: () => void | (() => void)) => {
    const { useEffect } = require('react');
    focusCb.current = cb;
    useEffect(() => cb(), [cb]);
  },
}));
const focusCb: { current: null | (() => void | (() => void))} = { current: null };
jest.mock('../components/brand/WhorlSpinner', () => ({ WhorlSpinner: () => null }));
// CUL-1570: the Signal screen's loader, the one source Get ready may quote a recount from.
// Only the loader is replaced; every pure helper the page imports stays the real one (C-34).
jest.mock('../lib/signalScreen', () => {
  const actual = jest.requireActual('../lib/signalScreen');
  return { ...actual, loadSignalScreen: jest.fn() };
});
jest.mock('../store/petStore', () => {
  const pet = { id: 'p1', name: 'Mochi', species: 'cat', sex: 'female' };
  const state = { activePet: pet, pets: [pet], petsLoaded: true };
  return {
    usePetStore: Object.assign(
      (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
      { getState: () => state },
    ),
    resolveRecordPetName: () => 'Mochi',
  };
});

// THE SPY. `functions.invoke` is the door every Edge Function — and therefore every
// model call — goes through; `from(...)` is a plain data read and is deliberately
// allowed, because quoting findings the engine ALREADY computed is not asking for a
// judgment. The distinction is the whole design of this screen.
jest.mock('../lib/supabase', () => {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'order', 'limit']) chain[m] = jest.fn(() => chain);
  chain.maybeSingle = jest.fn(async () => ({ data: null, error: null }));
  return {
    // The spy is created INSIDE the factory and reached through `requireMock` below.
    // A `jest.fn()` declared beside the other consts would be hoisted past — jest
    // rejects that outright here, and VV-2 hit the silent form of the same trap one
    // PR ago: spies passed into a factory wire `undefined` rather than throwing, and
    // three assertions went green-to-zero-calls.
    supabase: {
      from: jest.fn(() => chain),
      functions: { invoke: jest.fn() },
    },
  };
});
jest.mock('../lib/sync', () => ({ syncPendingVetAppointments: jest.fn() }));
// The trial facts are a heavy local read with its own suite; null here means "no
// trial running", which is the quiet case the block comparison wants.
// Controllable, so a test can hold ONE load open inside `buildForAppointment` while a
// newer one overtakes it.
//
// The gate is armed BEFORE the render and captured AT THE CALL, not read from a flag
// the test clears in between. The first cut did the latter — set a promise, render,
// then null the promise — and the call it meant to hold happens several awaits later,
// by which time the flag was already clear. It held nothing, and the test passed
// against the bug it was written for (proven by mutation, which is the only reason it
// was caught).
const mockTrialGate: { holdNext: boolean; release: null | (() => void) } = {
  holdNext: false,
  release: null,
};
// What the loader resolves to — null (no trial running) unless a test sets it.
const mockTrialInput: { current: unknown } = { current: null };
// CUL-1342: what the recheck's facts read resolves to (null: no trial), or a throw.
const mockTrialFacts: { current: unknown; fail: boolean } = { current: null, fail: false };
// CUL-1093: what the pet's own decline read resolves to.
const mockPetDeclines: { current: unknown[] | null } = { current: [] };
jest.mock('../lib/dietTrialFacts', () => ({
  loadDietTrialFacts: jest.fn(async () => {
    if (mockTrialGate.holdNext) {
      mockTrialGate.holdNext = false;
      await new Promise<void>((resolve) => {
        mockTrialGate.release = resolve;
      });
    }
    return mockTrialInput.current;
  }),
  // CUL-1342: the recheck's oral-route read. Resolves `mockTrialFacts.current`, or throws
  // when a test sets `mockTrialFacts.fail`.
  loadTrialPredicateFacts: jest.fn(async () => {
    if (mockTrialFacts.fail) throw new Error('db closed');
    return mockTrialFacts.current;
  }),
  // CUL-1093: the pet's own decline read, for every pet. Empty unless a test sets it.
  readIntakeDecline: jest.fn(async () => mockPetDeclines.current),
  // CUL-1972: the rule, never stubbed (C-34).
  vomitLineMayReassure: jest.requireActual('../lib/dietTrialFacts').vomitLineMayReassure,
}));

// `mock`-prefixed because a factory below reads it, and jest only permits an
// out-of-scope reference under that name. Mutable so a test can change the questions.
const mockAppointment = {
  id: 'appt-1',
  pet_id: 'p1',
  scheduled_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
  clinic_name: 'Riverside Animal Hospital',
  vet_name: 'Dr. Chen',
  reason: 'ear recheck',
  questions: null as string | null,
  vet_visit_id: null,
  cancelled_at: null,
  deleted_at: null,
};
const mockAppointments: Record<string, unknown> = {};
// The LAX read's answer where it differs from the live one. A booking whose visit was
// logged is still a row to `readAppointmentById` (the notes screen keeps working on it)
// and is gone from `readEditableAppointment`, the live read Get ready asks (F4). Stated as
// what each read returns rather than as the SQL clause re-derived here (C-34); the clause
// itself is proven against a real database in lib/vetVisitWrites.test.ts.
const mockLaxAppointments: Record<string, unknown> = {};
jest.mock('../lib/vetVisits', () => {
  const actual = jest.requireActual('../lib/vetVisits');
  // `in`, not `??`: an override of `null` is how this fixture says "the read finds
  // nothing" (a cancelled, deleted or logged row), and `null ?? mockAppointment` would
  // hand back the appointment instead — a removal test that silently asserted the
  // opposite of what it claimed. Caught by the test failing, which is the only
  // reason the distinction is written down here.
  const live = (id: string) => (id in mockAppointments ? mockAppointments[id] : mockAppointment);
  return {
    // `requireActual` rather than a hand-written stub: `buildAppointmentView`,
    // `parseAppointmentQuestions` and the formatters are PURE, and a mock standing in
    // for a pure function is a rule re-derived in the test file (C-34). Only the
    // functions that touch the database are replaced.
    ...actual,
    readEditableAppointment: jest.fn(async (id: string) => live(id)),
    readAppointmentById: jest.fn(async (id: string) =>
      id in mockLaxAppointments ? mockLaxAppointments[id] : live(id),
    ),
    saveAppointmentQuestions: jest.fn(async () => undefined),
  };
});

// The question writers (row 04, CUL-2818): stand-ins over one list, as the real ones stand
// over one column. `lib/visitQuestionWrites.test.ts` drives the real ones against a database.
type MockQuestion = { id: string; text: string; source: 'owner' | 'record'; asked_at?: string | null };
const mockQuestionList: { current: MockQuestion[] } = { current: [] };
const mockReword = jest.fn(async (_o: unknown, id: string, text: string) => {
  mockQuestionList.current = mockQuestionList.current.map((q) => (q.id === id ? { ...q, text } : q));
  return mockQuestionList.current;
});
const mockRemove = jest.fn(async (_o: unknown, id: string) => {
  const index = mockQuestionList.current.findIndex((q) => q.id === id);
  const removed = { question: mockQuestionList.current[index], index };
  mockQuestionList.current = mockQuestionList.current.filter((q) => q.id !== id);
  return { questions: mockQuestionList.current, removed };
});
const mockRestore = jest.fn(async (_o: unknown, removed: { question: MockQuestion; index: number }) => {
  mockQuestionList.current = [removed.question, ...mockQuestionList.current];
  return mockQuestionList.current;
});
const mockAddQuestion = jest.fn(async (_o: unknown, text: string) => {
  mockQuestionList.current = [...mockQuestionList.current, { id: 'new', text, source: 'owner', asked_at: null }];
  return mockQuestionList.current;
});
jest.mock('../lib/visitQuestionWrites', () => {
  const actual = jest.requireActual('../lib/visitQuestionWrites');
  return {
    ...actual,
    rewordQuestion: (o: unknown, id: string, text: string) => mockReword(o, id, text),
    removeQuestion: (o: unknown, id: string) => mockRemove(o, id),
    restoreQuestion: (o: unknown, removed: { question: MockQuestion; index: number }) => mockRestore(o, removed),
    addQuestion: (o: unknown, text: string) => mockAddQuestion(o, text),
  };
});

// One fixture, rendered by both modes. Mocked at `buildRundown` rather than at the
// database because the subject is the BLOCK's identity across the two modes, and a
// fixed input is what makes "identical" mean "the screen did not touch it".
jest.mock('../lib/rundown', () => {
  const actual = jest.requireActual('../lib/rundown');
  return { ...actual, buildRundown: jest.fn() };
});

import { Alert, AppState, Share } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { buildRundown } from '../lib/rundown';
import { supabase } from '../lib/supabase';
import RundownScreen from './rundown';
import { useSnackbarStore } from '../store/snackbarStore';
import { usePetStore } from '../store/petStore';
import { VISIT_NO_LONGER_BOOKED } from '../lib/vetReminders';
import { recordFromBeforeLine, signalFromBeforeLine } from '../components/vetvisits/WorthRaisingList';

/** The Edge-Function door, i.e. every model call. */
const invoke = supabase.functions.invoke as unknown as jest.Mock;

const FIXTURE = {
  petName: 'Mochi',
  generatedAtMs: 0,
  tiles: [
    { key: 'symptoms', label: 'Vomiting', value: '7 in 30 days · 3 this week', tap: { kind: 'history', door: { scope: 'since-visit' } } },
    { key: 'appetite', label: 'Appetite', value: '41 of 48 meals finished', detail: 'meals logged on 27 of 30 days', tap: { kind: 'patterns' } },
    { key: 'weight', label: 'Weight', value: '4.0–4.2 kg', detail: '3 weigh-ins', tap: { kind: 'weight' } },
  ],
  pastMedications: [
    { key: 'meds_past', label: 'Cerenia', value: '9 doses · Jul 30 – Sep 4', detail: 'No end recorded', tap: null },
  ],
  facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [] },
};

beforeEach(() => {
  jest.clearAllMocks();
  params.current = {};
  mockAppointment.questions = null;
  mockTrialGate.holdNext = false;
  mockTrialGate.release = null;
  mockTrialInput.current = null;
  mockTrialFacts.current = null;
  mockTrialFacts.fail = false;
  mockPetDeclines.current = [];
  for (const k of Object.keys(mockAppointments)) delete mockAppointments[k];
  for (const k of Object.keys(mockLaxAppointments)) delete mockLaxAppointments[k];
  (buildRundown as jest.Mock).mockResolvedValue(FIXTURE);
});

/** Rendered nodes in a `toJSON()` subtree — the non-vacuity measure below. */
function nodeCount(node: unknown): number {
  if (node === null || typeof node !== 'object') return 0;
  if (Array.isArray(node)) return node.reduce<number>((n, c) => n + nodeCount(c), 0);
  const o = node as Record<string, unknown>;
  return ('type' in o && 'children' in o ? 1 : 0) + nodeCount(o.children);
}

/** The rundown block's own subtree out of a rendered screen's JSON. */
function findBlock(node: unknown): unknown {
  if (node === null || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findBlock(child);
      if (hit) return hit;
    }
    return null;
  }
  const o = node as { props?: Record<string, unknown>; children?: unknown };
  if (o.props?.testID === 'rundown-block') return o;
  return findBlock(o.children);
}

async function blockFor(paramsForRun: Record<string, string>): Promise<unknown> {
  params.current = paramsForRun;
  const r = render(<RundownScreen />);
  await r.findByTestId('rundown-block');
  // Serialised out of the SCREEN's tree rather than off the element handle: a
  // `ReactTestInstance` has no `toJSON`, and the block has to be located the way a
  // reader would — by the id the component gives itself.
  const block = findBlock(r.toJSON());
  r.unmount();
  expect(block).not.toBeNull();
  return JSON.parse(JSON.stringify(block));
}

describe('AC 4 — the rundown is byte-identical in both modes', () => {
  it('renders the same block with and without an appointment', async () => {
    const plain = await blockFor({});
    const getReady = await blockFor({ appointmentId: 'appt-1' });

    // NON-VACUITY FIRST. An equality over two collapsed or empty trees is the failure
    // mode of a comparison like this one — the flag-off guard shipped exactly that bug
    // and eight green tests measured nothing until a mutation caught it. The floor is
    // asserted before the equality rather than assumed by it.
    expect(nodeCount(plain)).toBeGreaterThan(10);

    expect(getReady).toEqual(plain);
  });

  it('the two modes really are different screens — otherwise the equality is trivial', async () => {
    // The other half of non-vacuity: prove Get ready DID render its own chrome, so
    // "the block is identical" is a statement about the block and not about the two
    // renders being the same thing.
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    expect(await r.findByText(/Get ready for Mochi’s visit/)).toBeTruthy();
    expect(r.queryByText(/Share the rundown/)).toBeNull();
    expect(r.getByText('Send the vet report')).toBeTruthy();
    r.unmount();

    params.current = {};
    const plain = render(<RundownScreen />);
    expect(await plain.findByText(/Share the rundown/)).toBeTruthy();
    expect(plain.queryByText(/Get ready for/)).toBeNull();
  });
});

// Row 12 (CUL-2930; CV-12.1, CV-12.2): the one page's Booked face links to the rundown of the
// BOOKING's pet. AC 4 is carried by that link opening this same block, for a named pet.
describe('AC 4 carried — the rundown of a named pet (`?subject=`)', () => {
  const state = usePetStore.getState() as unknown as { pets: Array<Record<string, string>>; petsLoaded: boolean };
  const held = [...state.pets];
  afterEach(() => {
    state.pets = held;
    state.petsLoaded = true;
  });

  it('is byte-identical to the plain rundown of the same pet', async () => {
    const plain = await blockFor({});
    const named = await blockFor({ subject: 'p1' });
    expect(nodeCount(plain)).toBeGreaterThan(10);
    expect(named).toEqual(plain);
  });

  it('builds the NAMED pet’s rundown, never the active pet’s, and draws no Get ready chrome', async () => {
    state.pets = [...held, { id: 'p2', name: 'Nyx', species: 'cat', sex: 'female' }];
    params.current = { subject: 'p2' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    expect((buildRundown as jest.Mock).mock.calls.at(-1)?.[0]).toBe('p2');
    expect(r.queryByText(/Get ready for/)).toBeNull();
    // The active pet (Mochi, p1) is not who this rundown is about, so History's doors
    // are the bare route (C-9), and the report door names the subject.
    fireEvent.press(r.getByText('Share the full vet report'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/report', params: { pet: 'p2' } });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('a pet the account does not hold is said, and nobody’s rundown is built', async () => {
    params.current = { subject: 'gone-pet' };
    const r = render(<RundownScreen />);
    expect(await r.findByText('This pet isn’t in your account any more.')).toBeTruthy();
    expect(buildRundown).not.toHaveBeenCalled();
    expect(r.queryByTestId('rundown-block')).toBeNull();
  });

  it('before the pet list has loaded, an unknown subject is not called gone', async () => {
    state.petsLoaded = false;
    params.current = { subject: 'p-late' };
    const r = render(<RundownScreen />);
    expect(await r.findByText('Couldn’t build the rundown')).toBeTruthy();
    expect(r.queryByText('This pet isn’t in your account any more.')).toBeNull();
    expect(buildRundown).not.toHaveBeenCalled();
  });
});

describe('the notes door (CUL-966)', () => {
  it('opens the notes for THIS appointment — the door §4.1 C1 always specified', async () => {
    // Get ready is where the questions are typed, and they become ticks on the notes
    // screen. Until this, Get ready could not reach that screen: the only route in
    // the app was the visits list, on the appointment's own day. So the page that
    // collects the questions could not open the page that answers them.
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    fireEvent.press(await r.findByText('Take notes'));
    expect(router.push).toHaveBeenCalledWith('/vet-visits/at-the-vet?appointment=appt-1');
  });

  it('is absent on the plain rundown, which has no appointment to take notes for', async () => {
    params.current = {};
    const r = render(<RundownScreen />);
    await r.findByText(/Share the rundown/);
    expect(r.queryByText('Take notes')).toBeNull();
  });

  it('leaves the report the single primary — the notes door is secondary (R-share)', async () => {
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    expect(await r.findByText('Send the vet report')).toBeTruthy();
    expect(r.getByText('Take notes')).toBeTruthy();
  });
});

// CUL-1334 — the report door names the appointment's pet. Get ready's subject is the
// appointment's pet (AC 11), which need not be the active one (the trial screen opens Get
// ready for whichever pet it shows), and a bare `/report` builds the ACTIVE pet's. A guard:
// on the pre-CUL-1334 tree the push is the bare string.
describe('the report door takes the appointment’s pet (CUL-1334)', () => {
  it('Send the vet report opens the report of the pet the appointment is for, not the active one', async () => {
    mockAppointments['appt-2'] = { ...mockAppointment, id: 'appt-2', pet_id: 'p2' };
    params.current = { appointmentId: 'appt-2' };
    const r = render(<RundownScreen />);
    fireEvent.press(await r.findByText('Send the vet report'));
    expect((router.push as jest.Mock).mock.calls).toEqual([[{ pathname: '/report', params: { pet: 'p2' } }]]);
  });

  it('the plain rundown is the active pet’s, and so is its report', async () => {
    params.current = {};
    const r = render(<RundownScreen />);
    fireEvent.press(await r.findByText('Share the full vet report'));
    expect((router.push as jest.Mock).mock.calls).toEqual([[{ pathname: '/report', params: { pet: 'p1' } }]]);
  });
});

describe('AC 4 — zero model calls, through mount and every tap', () => {
  it('invokes no Edge Function on mount', async () => {
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('invokes no Edge Function when every control on the page is pressed', async () => {
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');

    // Every touchable in the tree, not a hand-listed few: a control added later is
    // covered without anyone remembering to add it here.
    const pressables = r.UNSAFE_root.findAll(
      (n: { type: unknown; props: Record<string, unknown> }) =>
        typeof n.type !== 'string' && !!n.props?.onPress,
    );
    expect(pressables.length).toBeGreaterThan(3);
    for (const node of pressables) {
      fireEvent.press(node);
    }
    await waitFor(() => expect(invoke).not.toHaveBeenCalled());
  });

  it('reads the Signal CACHE rather than refreshing it', async () => {
    // The distinction the screen is built on: `readSignalCache` selects findings the
    // engine already computed; `readSignalsAndRefresh` would re-invoke the engine.
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(supabase.from as unknown as jest.Mock).toHaveBeenCalledWith('ai_signals'));
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('the questions block', () => {
  it('heads the list *Your questions* on a quiet record, and never says "nothing to raise"', async () => {
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    // Mock B1b: no *Worth raising* section at all, and no row announcing an absence.
    expect(r.getByText('Your questions')).toBeTruthy();
    expect(r.queryByText('Worth raising')).toBeNull();
    expect(r.queryByText(/nothing to raise/i)).toBeNull();
  });

  it('renders a saved question with its source named', async () => {
    mockAppointment.questions = JSON.stringify([
      { id: 'q1', text: 'Should I be worried about the weight?', source: 'owner' },
    ]);
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    expect(r.getByText('Should I be worried about the weight?')).toBeTruthy();
    expect(r.getByText('added by you')).toBeTruthy();
  });
});

// Row 04 (CUL-2818; CV-04 on the Booked face): a question is corrected before the day.
describe('a question is corrected on the Booked face (CV-04)', () => {
  const QUESTION = { id: 'q1', text: 'Should I be worried about the weight?', source: 'owner' as const, asked_at: null };
  const OWNER = { appointmentId: 'appt-1' };

  async function openQuestion() {
    mockQuestionList.current = [QUESTION];
    mockAppointment.questions = JSON.stringify([QUESTION]);
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    fireEvent.press(r.getByRole('button', { name: `${QUESTION.text}. added by you. Change this question` }));
    return r;
  }

  it('the row opens the sheet with the wording and Remove only: nothing is asked or answered before the day', async () => {
    const r = await openQuestion();
    expect(r.getByTestId('question-sheet')).toBeTruthy();
    expect(r.getByTestId('question-field-text').props.value).toBe(QUESTION.text);
    expect(r.getByRole('button', { name: 'Remove this question' })).toBeTruthy();
    expect(r.queryByTestId('question-field-answer')).toBeNull();
    expect(r.queryByRole('switch')).toBeNull();
    // The row carries no one-tap remove any more: it lives in the sheet.
    expect(r.queryByLabelText(`Remove the question: ${QUESTION.text}`, { includeHiddenElements: true })).toBeNull();
  });

  it('rewording writes to the BOOKING and the row shows the new words', async () => {
    const r = await openQuestion();
    fireEvent.changeText(r.getByTestId('question-field-text'), 'Is the weight a worry?');
    await act(async () => {
      fireEvent.press(r.getByTestId('question-done'));
    });
    expect(mockReword).toHaveBeenCalledWith(OWNER, 'q1', 'Is the weight a worry?');
    expect(r.queryByTestId('question-sheet')).toBeNull();
    expect(r.getByText('Is the weight a worry?')).toBeTruthy();
  });

  it('Remove acts at once with no confirm, and the snackbar offers Undo (CV-04.2)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const show = jest.spyOn(useSnackbarStore.getState(), 'show');
    const r = await openQuestion();
    await act(async () => {
      fireEvent.press(r.getByTestId('question-remove'));
    });
    expect(alert).not.toHaveBeenCalled();
    expect(mockRemove).toHaveBeenCalledWith(OWNER, 'q1');
    await waitFor(() => expect(r.queryByText(QUESTION.text)).toBeNull());
    expect(show).toHaveBeenCalledTimes(1);
    const [payload] = show.mock.calls[0];
    expect(payload).toMatchObject({ message: 'That question is off the list.', actionLabel: 'Undo' });

    await act(async () => {
      await payload.onAction?.();
    });
    expect(mockRestore).toHaveBeenCalledWith(OWNER, { question: QUESTION, index: 0 });
    await waitFor(() => expect(r.getByText(QUESTION.text)).toBeTruthy());
  });

  it('Copy as text carries the owner’s questions (CV-04.6)', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    mockAppointment.questions = JSON.stringify([QUESTION]);
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    fireEvent.press(r.getByLabelText('More actions for this visit'));
    await act(async () => {
      fireEvent.press(r.getByText('Copy as text'));
    });
    const message = (share.mock.calls[0][0] as { message: string }).message;
    expect(message).toContain('Questions for the vet\n• Should I be worried about the weight?');
  });
});

// CUL-2930, adversarial pass 2 (break 2): the share text now leads with the raised rows, and
// the menu stays up while a re-load is out, over the rows of the load before.
describe('Copy as text while the rows are being re-read', () => {
  it('says the list may be missing things, and says nothing of the kind once the load has answered', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    fireEvent.press(r.getByLabelText('More actions for this visit'));
    await act(async () => {
      fireEvent.press(r.getByText('Copy as text'));
    });
    expect((share.mock.calls[0][0] as { message: string }).message).not.toContain('may be missing things');

    // Back on the page: the re-load is held inside the build, and the menu is opened over it.
    mockTrialGate.holdNext = true;
    await act(async () => {
      focusCb.current?.();
    });
    fireEvent.press(r.getByLabelText('More actions for this visit'));
    await act(async () => {
      fireEvent.press(r.getByText('Copy as text'));
    });
    expect((share.mock.calls[1][0] as { message: string }).message).toContain(
      'Mochi’s record couldn’t be read in full when this was copied, so this list may be missing things.',
    );
    await act(async () => {
      mockTrialGate.release?.();
    });
  });
});

describe('a slow load cannot commit over a newer one', () => {
  it('shows the appointment the screen was last asked for, not the one that resolved last', async () => {
    // Found by reading, not by a failure: the first cut put the `await` INSIDE the
    // object literal handed to `setGetReady`, which means the write happened after the
    // await and the staleness check sat one line BELOW the write it guarded. The rows
    // were safe (`buildForAppointment` bails on a stale id); the appointment and the
    // pet NAME were not.
    mockAppointments['old'] = { ...mockAppointment, id: 'old', clinic_name: 'Old Clinic' };
    mockAppointments['new'] = { ...mockAppointment, id: 'new', clinic_name: 'New Clinic' };

    // Arm the gate, then render: the FIRST call into `loadDietTrialFacts` parks.
    mockTrialGate.holdNext = true;
    params.current = { appointmentId: 'old' };
    const r = render(<RundownScreen />);

    // Wait until that first load has actually reached the gate — otherwise the newer
    // request below could overtake a load that never started, which is a different
    // (and trivially safe) situation.
    await waitFor(() => expect(mockTrialGate.release).not.toBeNull());

    // A newer request arrives while the first is parked inside its async work.
    params.current = { appointmentId: 'new' };
    r.rerender(<RundownScreen />);
    await r.findByText(/New Clinic/);

    // Now let the stale one finish. It must not overwrite what is on screen.
    await act(async () => {
      mockTrialGate.release?.();
    });
    expect(r.queryByText(/Old Clinic/)).toBeNull();
    expect(r.getByText(/New Clinic/)).toBeTruthy();
  });
});

describe('a Signal that has never been generated is not "nothing standing"', () => {
  it('names the gap when there is no ai_signals row at all', async () => {
    // The worst of the adversarial findings. `readSignalCache` returns null for NO ROW
    // and gets there WITHOUT THROWING — PostgREST's `maybeSingle()` answers zero rows
    // with `{data: null, error: null}` — so `row?.findings ?? []` turned "the engine has
    // never run for this pet" into "the engine found nothing": no gap line, quiet-record
    // treatment, on a record nobody has looked at. Reachable on a new pet booking a
    // first appointment.
    //
    // Note the default harness at the top of this file IS that case (`maybeSingle` is
    // stubbed to `{data: null, error: null}`), which is why the quiet-record tests above
    // now assert the gap line's ABSENCE only where the cache genuinely answered.
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() =>
      expect(r.getByText(/Signal couldn’t be read on this device/)).toBeTruthy(),
    );
  });

  it('does NOT name a gap when the engine answered with no findings', async () => {
    // The genuinely quiet record: a cache row exists and its findings are empty. This is
    // the only state that earns mock B1b.
    const { supabase } = jest.requireMock('../lib/supabase') as {
      supabase: { from: jest.Mock };
    };
    const chain = supabase.from('ai_signals') as unknown as { maybeSingle: jest.Mock };
    chain.maybeSingle.mockResolvedValueOnce({
      data: {
        signal_text: null,
        is_building: false,
        findings: [],
        coverage: [],
        generated_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      },
      error: null,
    });

    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    expect(r.getByText('Your questions')).toBeTruthy();
    expect(r.queryByText(/Signal couldn’t be read/)).toBeNull();
    expect(r.queryByText(/nothing to raise/i)).toBeNull();
  });
});

// ── F7 — a stalled Signal read cannot hold the page ─────────────────────────────
//
// The cache is the page's one network read, and the client sets no fetch timeout, so on
// clinic Wi-Fi that is up but silent the request neither answered nor failed: the owner
// sat on "Pulling the record together…" for the minute the OS took to give up, over a
// rundown that was already built. The bound is 4 s (`SIGNAL_CACHE_WAIT_MS`); the clock is
// faked so the test can stand on either side of it.
describe('a Signal read that never answers does not hold the page (F7)', () => {
  /** The `ai_signals` chain's terminal call, the one place the network answers. */
  function signalRead(): jest.Mock {
    const { supabase: client } = jest.requireMock('../lib/supabase') as { supabase: { from: jest.Mock } };
    return (client.from('ai_signals') as unknown as { maybeSingle: jest.Mock }).maybeSingle;
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  it('draws the local rundown and the gap line once the bound passes', async () => {
    // Up and silent: the request neither answers nor fails.
    signalRead().mockImplementationOnce(() => new Promise(() => {}));
    jest.useFakeTimers();
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);

    // `advanceTimersByTimeAsync` lets the load's local reads settle before the clock moves,
    // so the bound is measured from the moment the network read was issued.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3_999);
    });
    // Inside the bound the page still waits: a slow answer is worth having.
    expect(r.queryByTestId('rundown-block')).toBeNull();
    expect(r.getByText(/Pulling .*record together/)).toBeTruthy();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(r.getByTestId('rundown-block')).toBeTruthy();
    expect(r.getByText('Your questions')).toBeTruthy();
    // The gap line, verbatim the offline case's: the Signal is named as missing rather than
    // the list being shown as complete.
    expect(r.getByText(/Signal couldn’t be read on this device/)).toBeTruthy();
  });

  it('uses an answer that lands inside the bound', async () => {
    // The control: a slow but healthy read is still the page's, so the quiet record
    // (an answered cache with no findings) carries no gap line.
    signalRead().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          setTimeout(
            () =>
              resolve({
                data: {
                  signal_text: null,
                  is_building: false,
                  findings: [],
                  coverage: [],
                  generated_at: new Date().toISOString(),
                  expires_at: new Date(Date.now() + 3_600_000).toISOString(),
                },
                error: null,
              }),
            2_000,
          );
        }),
    );
    jest.useFakeTimers();
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(r.getByTestId('rundown-block')).toBeTruthy();
    expect(r.queryByText(/Signal couldn’t be read/)).toBeNull();
  });
});

// ── CUL-952 — Get ready re-reads after the edit it now launches ────────────────
//
// This screen is the one ⋯ *Change the appointment* opens the editor FROM, and it
// stays mounted underneath while that screen is pushed. Its load was keyed
// `[petId, wantsGetReady, appointmentId]` — none of which change when the pushed
// screen pops — so before CUL-952 gave that menu item a destination the staleness
// was unreachable, and the moment it had one the headline path ended on the old
// date. Found by `pm-feature-review`, not by a failing test, which is why the test
// exists now.

describe('re-reading after the edit this screen launches (CUL-952)', () => {
  /** Re-enter the screen the way returning from a pushed route does. */
  async function refocus() {
    await act(async () => {
      focusCb.current?.();
    });
  }

  it('shows the MOVED day after the owner changes the appointment and comes back', async () => {
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');

    const movedTo = new Date(Date.now() + 9 * 86_400_000);
    movedTo.setHours(9, 30, 0, 0);
    const before = r.getByText(/Get ready for/).parent;
    expect(before).toBeTruthy();

    // The clinic moved it. The edit screen wrote the row; this screen is underneath.
    mockAppointments['appt-1'] = {
      ...mockAppointment,
      scheduled_at: movedTo.toISOString(),
      clinic_name: 'Bayside Veterinary',
    };
    await refocus();

    // The eyebrow and the sub-line are the appointment's OWN composed strings, so
    // this asserts the screen re-read rather than that a formatter ran.
    await waitFor(() => expect(r.getByText(/Bayside Veterinary/)).toBeTruthy());
    expect(r.queryByText(/Riverside Animal Hospital/)).toBeNull();
    delete mockAppointments['appt-1'];
  });

  it('drops the Get-ready chrome once the appointment has been removed (G5)', async () => {
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await waitFor(() => expect(r.getByText(/Get ready for/)).toBeTruthy());

    // `cancelVetAppointment` stamps `cancelled_at`, and `readEditableAppointment`
    // filters cancelled rows — so this is what the real read returns afterwards.
    mockAppointments['appt-1'] = null;
    await refocus();

    // A screen never shows a row that is no longer in the record. Without the
    // re-read this page kept its title, its questions block and a ⋯ whose *Change
    // the appointment* pushed a screen reading "no longer on the record".
    await waitFor(() => expect(r.queryByText(/Get ready for/)).toBeNull());
    // It does not go blank: `load` resolves a missing appointment to the plain
    // rundown, which is the honest fallback rather than an error.
    expect(r.getByTestId('rundown-block')).toBeTruthy();
    delete mockAppointments['appt-1'];
  });

  it('drops the Get-ready chrome once the visit has been logged (F4)', async () => {
    // Take notes → Done → How did it go? → Save → Done replaces each screen in turn and
    // leaves THIS one underneath, so Back from the saved visit lands here over a booking
    // that is now a visit. It came back looking upcoming, and its Take notes → Done → Save
    // logged the same visit a second time.
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await waitFor(() => expect(r.getByText(/Get ready for/)).toBeTruthy());
    expect(r.getByText('Take notes')).toBeTruthy();

    // The record after the save: still a row to the lax read, gone from the live one.
    mockLaxAppointments['appt-1'] = { ...mockAppointment, vet_visit_id: 'visit-1' };
    mockAppointments['appt-1'] = null;
    await refocus();

    await waitFor(() => expect(r.queryByText(/Get ready for/)).toBeNull());
    expect(r.queryByText('Take notes')).toBeNull();
    // The plain rundown, as for a cancelled booking.
    expect(r.getByTestId('rundown-block')).toBeTruthy();
  });
});

// CUL-2729 — a vet visit reminder tapped after its visit stopped being booked. The tap
// carries the reminder's pet; without the redirect the page fell back to the ACTIVE pet's
// plain rundown, which in a two-pet home is not the pet the lock screen named.
describe('a stale reminder tap opens its own pet’s Vet visits list (CUL-2729)', () => {
  const replace = router.replace as jest.Mock;
  beforeEach(() => {
    replace.mockClear();
    useSnackbarStore.setState({ visible: false, payload: null });
  });
  afterEach(() => {
    delete mockAppointments['appt-gone'];
  });

  it('the visit is gone on arrival: the list for the reminder’s pet, and one line saying why', async () => {
    jest.useFakeTimers();
    try {
      mockAppointments['appt-gone'] = null;
      params.current = { appointmentId: 'appt-gone', pet: 'p1', source: 'notification' };
      render(<RundownScreen />);
      await waitFor(() =>
        expect(replace.mock.calls).toEqual([[{ pathname: '/vet-visits', params: { pet: 'p1' } }]]),
      );
      act(() => {
        jest.advanceTimersByTime(400);
      });
      expect(useSnackbarStore.getState().payload?.message).toBe(VISIT_NO_LONGER_BOOKED);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a cold start: nothing is decided until the pet list has loaded, then the redirect fires', async () => {
    const store = usePetStore.getState() as unknown as { petsLoaded: boolean };
    store.petsLoaded = false;
    try {
      mockAppointments['appt-gone'] = null;
      params.current = { appointmentId: 'appt-gone', pet: 'p1' };
      const r = render(<RundownScreen />);
      await r.findByTestId('rundown-block');
      expect(replace).not.toHaveBeenCalled();
      // The pet list answers and the screen loads again (here, a re-focus).
      store.petsLoaded = true;
      await act(async () => {
        focusCb.current?.();
      });
      await waitFor(() =>
        expect(replace.mock.calls).toEqual([[{ pathname: '/vet-visits', params: { pet: 'p1' } }]]),
      );
    } finally {
      store.petsLoaded = true;
    }
  });

  it('an owner who backed out during the read is never navigated', async () => {
    mockAppointments['appt-gone'] = null;
    params.current = { appointmentId: 'appt-gone', pet: 'p1' };
    const r = render(<RundownScreen />);
    r.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(replace).not.toHaveBeenCalled();
  });

  it('a pet this account does not hold is never routed on: the plain rundown, as before', async () => {
    mockAppointments['appt-gone'] = null;
    params.current = { appointmentId: 'appt-gone', pet: 'someone-else' };
    const r = render(<RundownScreen />);
    expect(await r.findByTestId('rundown-block')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('a live visit opens Get ready, and logging it from here later never redirects (F4 stands)', async () => {
    params.current = { appointmentId: 'appt-1', pet: 'p1' };
    const r = render(<RundownScreen />);
    await waitFor(() => expect(r.getByText(/Get ready for/)).toBeTruthy());
    mockAppointments['appt-1'] = null;
    await act(async () => {
      focusCb.current?.();
    });
    await waitFor(() => expect(r.queryByText(/Get ready for/)).toBeNull());
    expect(r.getByTestId('rundown-block')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    delete mockAppointments['appt-1'];
  });
});

// ── CUL-950 — the device's declines reach Worth raising, every one of them ─────────
//
// `buildWorthRaising` is proven in `lib/getReady.test.ts`; this is the WIRING, the one
// line in this screen that carries the device's safety facts across. The adversarial
// pass found it unguarded: `intakeDecline: []` in its place left every test green,
// because the loader here was stubbed to "no trial" and nothing ever arrived to drop.
describe('CUL-950 — the device’s intake declines reach the list', () => {
  it('renders EVERY device decline, in the engine’s order, when the Signal cannot be read', async () => {
    // The shape `loadDietTrialFacts` returns for a cat twelve days into a trial whose
    // device holds two declines: the facts and the first one's sentence, from one read.
    const low = 'Mochi has eaten less than usual today.';
    const refusal = 'Mochi just turned down Purina Chicken Pâté, which Mochi normally eats.';
    const started = new Date(Date.now() - 12 * 86_400_000);
    mockTrialInput.current = {
      trial: {
        status: 'active',
        startedAt: `${started.getFullYear()}-${String(started.getMonth() + 1).padStart(2, '0')}-${String(started.getDate()).padStart(2, '0')}`,
        targetDurationDays: 42,
        foodLabel: 'Hill’s z/d',
      },
      nowMs: Date.now(),
      petName: 'Mochi',
      species: 'cat',
      intakeDeclineHeadline: low,
      intakeDeclineFacts: [
        { trigger: 'consecutive_low', refusedFoodLabel: null, headline: low },
        { trigger: 'refused_normal_food', refusedFoodLabel: 'Purina Chicken Pâté', headline: refusal },
      ],
    };

    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText(low)).toBeTruthy());
    expect(r.getByText(refusal)).toBeTruthy();
    expect(r.getByText('Worth raising')).toBeTruthy();

    // The engine's order: the refusal is read to the vet before the low day.
    const order = [refusal, low].map((t) => JSON.stringify(r.toJSON()).indexOf(t));
    expect(order[0]).toBeGreaterThan(-1);
    expect(order[0]).toBeLessThan(order[1]);
  });
});

// ── CUL-1093 — the decline reaches Get ready for every pet, trial or not ─────────
//
// `loadDietTrialFacts` returns before its decline read when there is no trial, so the
// trial input alone handed this page nothing for Sam's grazing cat. The pet's own read
// is wired in beside it; these pin that wiring from both sides.
describe('CUL-1093 — the device’s intake decline reaches Get ready for every pet', () => {
  const low = 'Mochi has eaten less than usual today.';
  const lowDecline = { trigger: 'consecutive_low', refusedFoodLabel: null, headline: low };
  // What `loadDietTrialFacts` really returns for a pet with no trial: its base input,
  // never null (null is a failed load, which takes the fail-closed branch). C-35.
  const noTrial = () => ({ trial: null, nowMs: Date.now(), petName: 'Mochi', species: 'cat', otherPetNames: [] });

  function answeredEmptySignal() {
    const { supabase } = jest.requireMock('../lib/supabase') as {
      supabase: { from: jest.Mock };
    };
    const chain = supabase.from('ai_signals') as unknown as { maybeSingle: jest.Mock };
    chain.maybeSingle.mockResolvedValueOnce({
      data: {
        signal_text: null,
        is_building: false,
        findings: [],
        coverage: [],
        generated_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      },
      error: null,
    });
  }

  it('states the decline for a pet with NO trial when the Signal cannot be read', async () => {
    mockTrialInput.current = noTrial();
    mockPetDeclines.current = [lowDecline];
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText(low)).toBeTruthy());
    expect(r.getByText('Worth raising')).toBeTruthy();
    // The appointment's pet, on the build's one clock.
    const { readIntakeDecline } = require('../lib/dietTrialFacts');
    expect((readIntakeDecline as jest.Mock).mock.calls[0][0].id).toBe('p1');
  });

  it('a pet with no trial and a decline never reads as calm, even when the Signal answered empty', async () => {
    // The quiet record (mock B1b) is the one state that earns no section. A decline the
    // device holds is not a quiet record, whatever the cache says.
    answeredEmptySignal();
    mockTrialInput.current = noTrial();
    mockPetDeclines.current = [lowDecline];
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText(low)).toBeTruthy());
    expect(r.getByText('Worth raising')).toBeTruthy();
    expect(r.queryByText(/Signal couldn’t be read/)).toBeNull();
  });

  it('a pet with no trial and a decline does not get a falling vomit pair beside it (B-789)', async () => {
    // The second adversarial pass: the trial register is the only not-eating fact the
    // withhold read, and a pet with no trial has none, so "vomited 2 times this week,
    // down from 5" printed beside the decline it softens.
    const falling = 'Mochi vomited 2 times this week, down from 5 the week before.';
    const { supabase } = jest.requireMock('../lib/supabase') as { supabase: { from: jest.Mock } };
    const chain = supabase.from('ai_signals') as unknown as { maybeSingle: jest.Mock };
    chain.maybeSingle.mockResolvedValueOnce({
      data: {
        signal_text: null,
        is_building: false,
        coverage: [],
        generated_at: new Date(Date.now() - 3_600_000).toISOString(),
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        findings: [
          {
            rank: 0,
            text: falling,
            finding: { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 2, priorCount: 5, direction: 'improving', windowDays: 14 },
          },
        ],
      },
      error: null,
    });
    mockTrialInput.current = noTrial();
    mockPetDeclines.current = [lowDecline];
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText(low)).toBeTruthy());
    expect(r.queryByText(falling)).toBeNull();
  });

  it('control: the same falling pair is raised when the pet is eating', async () => {
    const falling = 'Mochi vomited 2 times this week, down from 5 the week before.';
    const { supabase } = jest.requireMock('../lib/supabase') as { supabase: { from: jest.Mock } };
    const chain = supabase.from('ai_signals') as unknown as { maybeSingle: jest.Mock };
    chain.maybeSingle.mockResolvedValueOnce({
      data: {
        signal_text: null,
        is_building: false,
        coverage: [],
        generated_at: new Date(Date.now() - 3_600_000).toISOString(),
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        findings: [
          {
            rank: 0,
            text: falling,
            finding: { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 2, priorCount: 5, direction: 'improving', windowDays: 14 },
          },
        ],
      },
      error: null,
    });
    mockTrialInput.current = noTrial();
    mockPetDeclines.current = [];
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText(falling)).toBeTruthy());
  });

  // CUL-1972: the pet's own read returned null, which is what `readIntakeDecline` now
  // answers for a check that threw. A no-trial pet built like production (the base input).
  const fallingSignal = (falling: string) => {
    const { supabase } = jest.requireMock('../lib/supabase') as { supabase: { from: jest.Mock } };
    const chain = supabase.from('ai_signals') as unknown as { maybeSingle: jest.Mock };
    chain.maybeSingle.mockResolvedValueOnce({
      data: {
        signal_text: null,
        is_building: false,
        coverage: [],
        generated_at: new Date(Date.now() - 3_600_000).toISOString(),
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        findings: [
          {
            rank: 0,
            text: falling,
            finding: { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 2, priorCount: 5, direction: 'improving', windowDays: 14 },
          },
        ],
      },
      error: null,
    });
  };
  const eatingGap = /couldn’t check how Mochi has been eating/;

  it('an eating check that did not answer is a gap line, never the quiet record (CUL-1972)', async () => {
    // The issue's worst instance: no trial, the Signal answered empty, the check threw.
    answeredEmptySignal();
    mockTrialInput.current = noTrial();
    mockPetDeclines.current = null;
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText(eatingGap)).toBeTruthy());
    expect(r.queryByText(/Signal couldn’t be read/)).toBeNull();
  });

  it('an appointment pet the store cannot find is an unanswered check, never "no decline" (#11)', async () => {
    answeredEmptySignal();
    mockAppointments['appt-gone'] = { ...mockAppointment, id: 'appt-gone', pet_id: 'p-gone' };
    params.current = { appointmentId: 'appt-gone' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText(/This device couldn’t check how/)).toBeTruthy());
  });

  it('control: an eating check that answered with nothing names no gap', async () => {
    answeredEmptySignal();
    mockTrialInput.current = noTrial();
    mockPetDeclines.current = [];
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText('Your questions')).toBeTruthy());
    expect(r.queryByText(eatingGap)).toBeNull();
  });

  it('an eating check that did not answer withholds the falling vomit pair for a no-trial pet', async () => {
    const falling = 'Mochi vomited 2 times this week, down from 5 the week before.';
    fallingSignal(falling);
    mockTrialInput.current = noTrial();
    mockPetDeclines.current = null;
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText(eatingGap)).toBeTruthy());
    expect(r.queryByText(falling)).toBeNull();
  });

  it('with both reads failed, the Signal gap stops calling the page complete', async () => {
    mockTrialInput.current = noTrial();
    mockPetDeclines.current = null;
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText(/Signal couldn’t be read on this device/)).toBeTruthy());
    expect(r.getByText(eatingGap)).toBeTruthy();
    expect(r.queryByText(/is complete/)).toBeNull();
  });

  it('a trial pet still states its declines when only the trial input holds them', async () => {
    // The pet's read fails soft to `[]`; the trial loader's own read still carries them.
    // The SECOND decline is the one asserted: the first is also the trial input's
    // headline, which the trial's own row can print, so it cannot prove this wiring.
    const refusal = 'Mochi just turned down Purina Chicken Pâté, which Mochi normally eats.';
    const started = new Date(Date.now() - 12 * 86_400_000);
    mockTrialInput.current = {
      trial: {
        status: 'active',
        startedAt: `${started.getFullYear()}-${String(started.getMonth() + 1).padStart(2, '0')}-${String(started.getDate()).padStart(2, '0')}`,
        targetDurationDays: 42,
        foodLabel: 'Hill’s z/d',
      },
      nowMs: Date.now(),
      petName: 'Mochi',
      species: 'cat',
      intakeDeclineHeadline: low,
      intakeDeclineFacts: [
        lowDecline,
        { trigger: 'refused_normal_food', refusedFoodLabel: 'Purina Chicken Pâté', headline: refusal },
      ],
    };
    mockPetDeclines.current = [];
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText(refusal)).toBeTruthy());
  });

  it('a trial pet whose two reads agree states the decline ONCE', async () => {
    const started = new Date(Date.now() - 12 * 86_400_000);
    mockTrialInput.current = {
      trial: {
        status: 'active',
        startedAt: `${started.getFullYear()}-${String(started.getMonth() + 1).padStart(2, '0')}-${String(started.getDate()).padStart(2, '0')}`,
        targetDurationDays: 42,
        foodLabel: 'Hill’s z/d',
      },
      nowMs: Date.now(),
      petName: 'Mochi',
      species: 'cat',
      intakeDeclineHeadline: low,
      intakeDeclineFacts: [lowDecline],
    };
    mockPetDeclines.current = [lowDecline];
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getAllByText(low)).toHaveLength(1));
  });
});

describe('the History doors land on the pet on screen, or not at all (HV-11 / CUL-1168, C-9)', () => {
  // History shows the ACTIVE pet. A scoped door from a rundown about another pet's
  // appointment would put that pet's claim over this pet's record, so it keeps the bare
  // route (the pet itself is CUL-1252).
  it('Get ready for the pet on screen: the tile lands on its scope', async () => {
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    fireEvent.press(await r.findByLabelText(/^Vomiting:/));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(tabs)/history', params: { window: 'visit', ts: expect.any(String) } });
  });

  it('Get ready for ANOTHER pet: the bare route, never a scope over the wrong record', async () => {
    mockAppointments['appt-2'] = { ...mockAppointment, id: 'appt-2', pet_id: 'p2' };
    params.current = { appointmentId: 'appt-2' };
    const r = render(<RundownScreen />);
    fireEvent.press(await r.findByLabelText(/^Vomiting:/));
    expect(router.push).toHaveBeenCalledWith('/(tabs)/history');
  });
});


// ── TS-8 (CUL-1304): the recheck, for every account since TS-GA (CUL-1307) ──────

describe('TS-8 — Get ready’s trial row grows the recheck', () => {
  function runningTrial() {
    const started = new Date(Date.now() - 22 * 86_400_000);
    return {
      trial: {
        id: 't1',
        status: 'active',
        startedAt: `${started.getFullYear()}-${String(started.getMonth() + 1).padStart(2, '0')}-${String(started.getDate()).padStart(2, '0')}`,
        targetDurationDays: 56,
        foodLabel: 'Royal Canin Rabbit',
      },
      nowMs: Date.now(),
      petName: 'Mochi',
      species: 'dog',
      coverage: { daysLogged: 21, daysElapsed: 23 },
      exposures: { totalFeedings: 22, offDiet: 0, items: [], mayStateRecordClean: true },
    };
  }

  /** The facts read's answer for that trial (CUL-1342): one chewable logged four days ago.
   *  Only the two fields the oral-route lane reads are real; the lane's behaviour over the
   *  loader's true shapes is `lib/trialRecheck.test.ts`'s to prove. */
  function chewableFacts(trialId = 't1') {
    return {
      trial: { id: trialId },
      stoppedForRefusal: false,
      facts: {
        range: { startDayIndex: 0, endDayIndex: 22 },
        oralRoute: [
          {
            eventId: 'd1',
            occurredAt: new Date(Date.now() - 4 * 86_400_000).toISOString(),
            drugLabel: 'Rimadyl',
            trigger: 'chewable',
          },
        ],
      },
    };
  }

  async function getReady() {
    mockTrialInput.current = runningTrial();
    mockTrialFacts.current = mockTrialFacts.current ?? chewableFacts();
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText('Worth raising')).toBeTruthy());
    return r;
  }

  it('draws the vet’s questions, naming the logged chewable (CUL-1342)', async () => {
    const r = await getReady();
    await waitFor(() => expect(r.getByTestId('recheck-questions')).toBeTruthy());
    expect(r.getByText('Has Mochi had anything besides the trial diet, chewable medicine included?')).toBeTruthy();
    expect(r.getByText('Meals logged on 21 of 23 days.')).toBeTruthy();
    expect(r.getByText(/^Rimadyl · .* · flavoured chewable$/)).toBeTruthy();
    expect(r.getByText(/^Rimadyl is a chewable, .*Keep giving it exactly as prescribed/)).toBeTruthy();
    const { loadDietTrialFacts, loadTrialPredicateFacts } = require('../lib/dietTrialFacts');
    expect(loadDietTrialFacts).toHaveBeenCalledTimes(1);
    // One facts read, for the APPOINTMENT's pet (C-9), on the same clock as the trial read.
    expect(loadTrialPredicateFacts).toHaveBeenCalledTimes(1);
    expect((loadTrialPredicateFacts as jest.Mock).mock.calls[0][0]).toMatchObject({ id: 'p1' });
    expect((loadTrialPredicateFacts as jest.Mock).mock.calls[0][1]).toBe(
      (loadDietTrialFacts as jest.Mock).mock.calls[0][0].nowMs,
    );
    // Zero model calls still (AC 4).
    expect(invoke).not.toHaveBeenCalled();
  });
  it('past the cap, the door opens the APPOINTMENT’s pet’s dose list (CUL-1342)', async () => {
    const base = chewableFacts();
    mockTrialFacts.current = {
      ...base,
      facts: {
        ...base.facts,
        oralRoute: Array.from({ length: 5 }, (_, i) => ({
          eventId: `d${i}`,
          occurredAt: new Date(Date.now() - (i + 1) * 86_400_000).toISOString(),
          drugLabel: 'Rimadyl',
          trigger: 'chewable',
        })),
      },
    };
    const r = await getReady();
    await waitFor(() => expect(r.getByTestId('recheck-questions')).toBeTruthy());
    expect(r.getAllByText(/^Rimadyl · .* · flavoured chewable$/)).toHaveLength(3);
    (router.push as jest.Mock).mockClear();
    fireEvent.press(r.getByText('See all 5 logged doses given by mouth'));
    expect((router.push as jest.Mock).mock.calls).toEqual([
      [{ pathname: '/trial-exposures', params: { pet: 'p1' } }],
    ]);
  });

  it('a facts read that throws keeps the food-only heading and names no dose (C-12)', async () => {
    mockTrialFacts.fail = true;
    const r = await getReady();
    await waitFor(() => expect(r.getByTestId('recheck-questions')).toBeTruthy());
    // The page still builds (the read's failure is its own state, not the page's error).
    expect(r.getByText('Has Mochi had anything besides the trial diet?')).toBeTruthy();
    expect(r.getByText('Meals logged on 21 of 23 days.')).toBeTruthy();
    expect(r.queryByText(/Rimadyl|chewable/)).toBeNull();
  });

  // CUL-1972 (adversarial #6): the recheck quotes the strip's vomiting sentence, which the
  // strip withholds only on the TRIAL read's declines. With the pet's own check unanswered,
  // a fall may not print; a rise must.
  const counts = (trialCount: number, baselineCount: number) => ({
    trialDayNumber: 23,
    trialCount,
    trialLastEpisodeDayIndex: null,
    baselineCount,
    trialLoggedDays: 21,
    baselineLoggedDays: 40,
    baselineWindowDays: 49,
    densityComparable: true,
  });
  async function getReadyWith(trialResponse: ReturnType<typeof counts>, petDeclines: unknown[] | null) {
    mockTrialFacts.current = chewableFacts();
    mockPetDeclines.current = petDeclines;
    mockTrialInput.current = { ...runningTrial(), trialResponse };
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByTestId('recheck-questions')).toBeTruthy());
    return r;
  }

  it('control: the recheck quotes a falling vomit count when the eating check answered', async () => {
    const r = await getReadyWith(counts(1, 9), []);
    expect(r.getByText(/^Vomiting: 1 in the trial’s 23 days|^Vomiting: 1 in the trial's 23 days/)).toBeTruthy();
  });

  it('an unanswered eating check withholds the recheck’s falling vomit count', async () => {
    const r = await getReadyWith(counts(1, 9), null);
    await waitFor(() => expect(r.getByText(/couldn’t check how Mochi has been eating/)).toBeTruthy());
    expect(r.queryByText(/^Vomiting: /)).toBeNull();
  });

  it('a rising vomit count still prints beside an unanswered eating check', async () => {
    const r = await getReadyWith(counts(9, 1), null);
    expect(r.getByText(/^Vomiting: 9 in the trial/)).toBeTruthy();
  });

  it('a facts read that answered for a different trial is not quoted', async () => {
    mockTrialFacts.current = chewableFacts('t-other');
    const r = await getReady();
    await waitFor(() => expect(r.getByTestId('recheck-questions')).toBeTruthy());
    expect(r.getByText('Has Mochi had anything besides the trial diet?')).toBeTruthy();
    expect(r.queryByText(/Rimadyl/)).toBeNull();
  });
});

// ── CUL-1364 — Worth raising reads the Signal's trial anchor ─────────────────────
//
// `buildWorthRaising`'s rule is `lib/getReady.trialAnchor.test.ts`'s; this is the WIRING:
// the cache row's `generated_at` and the appointment pet's running trial must both reach it.
// Rabbit's pair was counted yesterday afternoon on its day 21; the loader now returns the
// trial the owner replaced it with (chicken, today) — or, as the control, rabbit itself.
describe('CUL-1364 — an older trial’s pair on Get ready', () => {
  const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1, 16);
  const rabbitStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 21);
  const trialInput = (startedAt: string) => ({
    trial: { id: 't1', status: 'active', startedAt, targetDurationDays: 56, foodLabel: null },
    nowMs: Date.now(),
    petName: 'Mochi',
    species: 'dog',
  });
  const sentence = (n: number, m: number) =>
    `We've logged ${n} episodes of vomiting for Mochi in the trial's 21 days, compared with ${m} in the 49 days before it — worth reviewing with your vet.`;
  const cacheWith = (dir: 'fewer_during_trial' | 'more_during_trial') => {
    const [n, m] = dir === 'fewer_during_trial' ? [2, 11] : [11, 2];
    const { supabase: client } = jest.requireMock('../lib/supabase') as { supabase: { from: jest.Mock } };
    const chain = client.from('ai_signals') as unknown as { maybeSingle: jest.Mock };
    chain.maybeSingle.mockResolvedValueOnce({
      data: {
        signal_text: null,
        is_building: false,
        coverage: [],
        generated_at: yesterday.toISOString(),
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        findings: [
          {
            rank: 1,
            text: sentence(n, m),
            finding: {
              type: 'trial_response',
              priorityClass: 'insight',
              trialDayNumber: 21,
              targetDurationDays: 56,
              trialLoggedDays: 21,
              baselineLoggedDays: 45,
              baselineWindowDays: 49,
              pooledTrialCount: n,
              pooledBaselineCount: m,
              rapid: { trial: 1, baseline: 1 },
              long: { trial: 0, baseline: 0 },
              rapidWindowMinutes: 30,
              longGapHours: 6,
              treatShare: { trial: null, baseline: null },
              mealsPerDay: { trial: null, baseline: null },
              comparisonDirection: dir,
              trialWindowDays: 21,
            },
          },
        ],
      },
      error: null,
    });
    return sentence(n, m);
  };
  const open = async () => {
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText('Worth raising')).toBeTruthy());
    return r;
  };

  it('control: over the trial it counted, the falling pair is quoted', async () => {
    const text = cacheWith('fewer_during_trial');
    mockTrialInput.current = trialInput(dayKey(rabbitStart));
    const r = await open();
    expect(r.getByText(text)).toBeTruthy();
  });

  it('after the replace, the falling pair is not quoted', async () => {
    const text = cacheWith('fewer_during_trial');
    mockTrialInput.current = trialInput(dayKey(today));
    const r = await open();
    expect(r.queryByText(text)).toBeNull();
  });

  it('after the replace, the rising pair is quoted and named by its own day', async () => {
    const text = cacheWith('more_during_trial');
    mockTrialInput.current = trialInput(dayKey(today));
    const r = await open();
    expect(r.getByText(text)).toBeTruthy();
    expect(r.getByText('Diet trial, day 21 of 56')).toBeTruthy();
  });
});

describe('CUL-1570 — Worth raising quotes the Signal screen’s own sentence', () => {
  const ENGINE = 'Mochi has had vomiting on 4 of the last 7 days, up from 1 the week before — worth booking a vet visit soon.';
  const COMPOSED = 'Mochi has had vomiting on 5 of the last 7 days (6 episodes) — worth booking a vet visit soon.';
  const finding = {
    type: 'symptom_worsening',
    priorityClass: 'safety',
    symptomType: 'vomit',
    currentCount: 5,
    priorCount: 1,
    currentDays: 4,
    priorDays: 1,
    trigger: 'more_days',
    tier: 'firm',
    windowDays: 7,
  };
  const cache = () => {
    const { supabase: client } = jest.requireMock('../lib/supabase') as { supabase: { from: jest.Mock } };
    const chain = client.from('ai_signals') as unknown as { maybeSingle: jest.Mock };
    chain.maybeSingle.mockResolvedValueOnce({
      data: {
        signal_text: null,
        is_building: false,
        coverage: [],
        generated_at: new Date(Date.now() - 3_600_000).toISOString(),
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        findings: [{ rank: 0, text: ENGINE, finding }],
      },
      error: null,
    });
  };
  const loader = () => (jest.requireMock('../lib/signalScreen') as { loadSignalScreen: jest.Mock }).loadSignalScreen;
  const screenSays = (over: { composed?: boolean; finding?: unknown } = {}) =>
    loader().mockResolvedValue({
      status: 'ready',
      model: {
        finding: over.finding ?? finding,
        sentence: over.composed === false ? ENGINE : COMPOSED,
        composed: over.composed === false ? null : { finding, counts: {}, priorStated: false },
      },
    });
  const open = async () => {
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText('Worth raising')).toBeTruthy());
    return r;
  };

  it('the screen’s composed sentence, read for the appointment’s pet, in place of the cached one', async () => {
    cache();
    screenSays();
    const r = await open();
    expect(r.getByText(COMPOSED)).toBeTruthy();
    expect(r.queryByText(ENGINE)).toBeNull();
    expect(loader()).toHaveBeenCalledWith('p1', expect.any(String), expect.any(Number));
  });

  it('the screen kept the engine’s words: the cached sentence', async () => {
    cache();
    screenSays({ composed: false });
    const r = await open();
    expect(r.getByText(ENGINE)).toBeTruthy();
  });

  it('the screen answered for a regenerated cache: never another finding’s numbers', async () => {
    cache();
    screenSays({ finding: { ...finding, currentDays: 6 } });
    const r = await open();
    expect(r.getByText(ENGINE)).toBeTruthy();
    expect(r.queryByText(COMPOSED)).toBeNull();
  });

  it('a screen read that stalls costs the composed sentence, never the page (F7, the adversarial pass)', async () => {
    cache();
    loader().mockImplementation(() => new Promise(() => {}));
    jest.useFakeTimers();
    try {
      params.current = { appointmentId: 'appt-1' };
      const r = render(<RundownScreen />);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(3_999);
      });
      expect(r.queryByText(ENGINE)).toBeNull();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1);
      });
      expect(r.getByText(ENGINE)).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('a screen read that throws: the cached sentence, never an empty row (C-12)', async () => {
    cache();
    loader().mockRejectedValue(new Error('db closed'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await open();
    expect(r.getByText(ENGINE)).toBeTruthy();
    warn.mockRestore();
  });
});

// CUL-2952: unlocking the phone is not a focus event, and a failed rebuild took the page.
describe('back in the app, Get ready is read again (CUL-2952)', () => {
  type Listener = (next: string) => void;
  /** The OS's app state, staged as `hooks/useAppActive.test.ts` stages it. */
  function stageAppState() {
    const listeners = new Set<Listener>();
    const state = AppState as unknown as { currentState: string };
    state.currentState = 'active';
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, cb: Listener) => {
      listeners.add(cb);
      return { remove: () => listeners.delete(cb) };
    }) as never);
    const emit = (next: string) => {
      state.currentState = next;
      listeners.forEach((l) => l(next));
    };
    return {
      restore: () => spy.mockRestore(),
      /** The phone is locked, then unlocked: no navigation focus event fires. */
      async lockAndUnlock() {
        await act(async () => emit('background'));
        await act(async () => emit('active'));
      },
    };
  }
  let app: ReturnType<typeof stageAppState>;
  beforeEach(() => {
    app = stageAppState();
  });
  afterEach(() => {
    app.restore();
    (AppState as unknown as { currentState: string }).currentState = 'active';
    delete mockAppointments['appt-1'];
  });

  const soft = 'Mochi has eaten less than usual today.';
  const floor = 'Mochi has eaten less than usual today, and hasn’t eaten most of any meal you rated in the last 24 hours. Call your vet today.';
  const decline = (headline: string) => ({ trigger: 'consecutive_low', refusedFoodLabel: null, headline });
  const noTrial = () => ({ trial: null, nowMs: Date.now(), petName: 'Mochi', species: 'cat', otherPetNames: [] });

  async function openGetReady(headline: string = soft) {
    mockTrialInput.current = noTrial();
    mockPetDeclines.current = [decline(headline)];
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    await waitFor(() => expect(r.getByText(headline)).toBeTruthy());
    return r;
  }

  it('the rows are rebuilt on the way back: the stronger line replaces the softer one', async () => {
    const r = await openGetReady();
    // While the phone was locked the cat crossed a day without a proper meal.
    mockPetDeclines.current = [decline(floor)];
    await app.lockAndUnlock();
    await waitFor(() => expect(r.getByText(floor)).toBeTruthy());
    expect(r.queryByText(soft)).toBeNull();
  });

  it('the rebuild keeps the page up with the reading cue, never the old rows drawn as current', async () => {
    const r = await openGetReady();
    mockTrialGate.holdNext = true;
    await app.lockAndUnlock();
    // The page is still there (no blank spinner, the scroll position holds) and says it is reading.
    expect(r.getByTestId('rundown-block')).toBeTruthy();
    expect(r.getByTestId('worth-raising-loading', { includeHiddenElements: true })).toBeTruthy();
    await act(async () => {
      mockTrialGate.release?.();
    });
    await waitFor(() => expect(r.queryByTestId('worth-raising-loading', { includeHiddenElements: true })).toBeNull());
  });

  it('a rebuild that throws keeps the safety row under the from-before line, and Try again rebuilds', async () => {
    const r = await openGetReady();
    (buildRundown as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    await app.lockAndUnlock();
    expect(await r.findByText(recordFromBeforeLine('Mochi'))).toBeTruthy();
    expect(r.getByText(soft)).toBeTruthy();
    expect(r.queryByText('Couldn’t build the rundown')).toBeNull();

    mockPetDeclines.current = [decline(floor)];
    fireEvent.press(r.getByTestId('worth-raising-retry'));
    await waitFor(() => expect(r.getByText(floor)).toBeTruthy());
    expect(r.queryByTestId('worth-raising-failed')).toBeNull();
  });

  it('a FOCUS rebuild that throws keeps the rows too: the warning is not withdrawn', async () => {
    const r = await openGetReady();
    (buildRundown as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    await act(async () => {
      focusCb.current?.();
    });
    expect(await r.findByText(recordFromBeforeLine('Mochi'))).toBeTruthy();
    expect(r.getByText(soft)).toBeTruthy();
  });

  it('*Copy as text* over the kept rows says the list may be missing things', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    const r = await openGetReady();
    (buildRundown as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    await app.lockAndUnlock();
    await r.findByTestId('worth-raising-from-before');
    fireEvent.press(r.getByLabelText('More actions for this visit'));
    await act(async () => {
      fireEvent.press(r.getByText('Copy as text'));
    });
    const message = (share.mock.calls[0][0] as { message: string }).message;
    expect(message).toContain(soft);
    expect(message).toContain('couldn’t be read in full when this was copied, so this list may be missing things.');
    share.mockRestore();
  });

  it('a first load that throws has no rows to keep: the full error state, as before', async () => {
    (buildRundown as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    expect(await r.findByText('Couldn’t build the rundown')).toBeTruthy();
    expect(r.queryByTestId('worth-raising-failed')).toBeNull();
  });

  it('a booking removed since, with a build that throws, keeps no Get ready chrome (G5)', async () => {
    const r = await openGetReady();
    mockAppointments['appt-1'] = null;
    (buildRundown as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    await app.lockAndUnlock();
    expect(await r.findByText('Couldn’t build the rundown')).toBeTruthy();
    expect(r.queryByText(/Get ready for/)).toBeNull();
    expect(r.queryByText(soft)).toBeNull();
  });

  it('a booking moved to another pet since, with a build that throws, never keeps the first pet’s rows (C-9)', async () => {
    const r = await openGetReady();
    mockAppointments['appt-1'] = { ...mockAppointment, pet_id: 'p2' };
    (buildRundown as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    await app.lockAndUnlock();
    expect(await r.findByText('Couldn’t build the rundown')).toBeTruthy();
    expect(r.queryByText(soft)).toBeNull();
  });

  it('unlocked where the Signal cannot be read: its safety row stays, marked as read earlier', async () => {
    const SAFETY = 'Mochi has had vomiting on 4 of the last 7 days, up from 1 the week before — worth booking a vet visit soon.';
    const { supabase: client } = jest.requireMock('../lib/supabase') as { supabase: { from: jest.Mock } };
    const signal = (client.from('ai_signals') as unknown as { maybeSingle: jest.Mock }).maybeSingle;
    signal.mockResolvedValueOnce({
      data: {
        signal_text: null, is_building: false, coverage: [],
        findings: [{ rank: 0, text: SAFETY, finding: {
          type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'vomit', currentCount: 5, priorCount: 1,
          currentDays: 4, priorDays: 1, trigger: 'more_days', tier: 'firm', windowDays: 7,
        } }],
        generated_at: new Date(Date.now() - 3_600_000).toISOString(),
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      },
      error: null,
    });
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    mockTrialInput.current = noTrial();
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await waitFor(() => expect(r.getByText(SAFETY)).toBeTruthy());
    expect(r.getByText('from the Signal')).toBeTruthy();

    // The clinic's Wi-Fi: the rebuild answers, with the Signal's cache unread.
    signal.mockRejectedValueOnce(new Error('offline'));
    await app.lockAndUnlock();
    await waitFor(() => expect(r.getByText('from the Signal, read earlier')).toBeTruthy());
    expect(r.getByText(SAFETY)).toBeTruthy();
    expect(r.getByText(new RegExp(signalFromBeforeLine('Mochi')))).toBeTruthy();
    expect(r.queryByText(/so anything it has flagged isn’t in this list/)).toBeNull();

    // And it travels: the copied text carries the row with its label and the gap.
    fireEvent.press(r.getByLabelText('More actions for this visit'));
    await act(async () => {
      fireEvent.press(r.getByText('Copy as text'));
    });
    const message = (share.mock.calls[0][0] as { message: string }).message;
    expect(message).toContain(`• ${SAFETY} (from the Signal, read earlier)`);
    share.mockRestore();
  });

  it('a page underneath another screen is not rebuilt on the way back into the app', async () => {
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    // Another screen was pushed over this one: the focus effect's cleanup is the blur.
    let blur: void | (() => void);
    await act(async () => {
      blur = focusCb.current?.();
    });
    await r.findByTestId('rundown-block');
    act(() => (blur as () => void)());
    const builds = (buildRundown as jest.Mock).mock.calls.length;
    await app.lockAndUnlock();
    expect((buildRundown as jest.Mock).mock.calls.length).toBe(builds);
  });

  it('a question changed while a rebuild is out is not replaced by the list the rebuild read', async () => {
    const QUESTION = { id: 'q1', text: 'Should I be worried about the weight?', source: 'owner' as const, asked_at: null };
    mockQuestionList.current = [QUESTION];
    mockAppointment.questions = JSON.stringify([QUESTION]);
    mockTrialInput.current = noTrial();
    params.current = { appointmentId: 'appt-1' };
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');

    mockTrialGate.holdNext = true;
    await app.lockAndUnlock();
    fireEvent.press(r.getByRole('button', { name: `${QUESTION.text}. added by you. Change this question` }));
    fireEvent.changeText(r.getByTestId('question-field-text'), 'Is the weight a worry?');
    await act(async () => {
      fireEvent.press(r.getByTestId('question-done'));
    });
    // The rebuild read the booking before the edit; it lands now.
    await act(async () => {
      mockTrialGate.release?.();
    });
    await waitFor(() => expect(r.queryByTestId('worth-raising-loading', { includeHiddenElements: true })).toBeNull());
    expect(r.getByText('Is the weight a worry?')).toBeTruthy();
    expect(r.queryByText(QUESTION.text)).toBeNull();
  });

  it('the plain rundown is not rebuilt on the way back: it raises nothing, and focus still rebuilds it', async () => {
    params.current = {};
    const r = render(<RundownScreen />);
    await r.findByTestId('rundown-block');
    const builds = (buildRundown as jest.Mock).mock.calls.length;
    await app.lockAndUnlock();
    expect((buildRundown as jest.Mock).mock.calls.length).toBe(builds);
  });
});
