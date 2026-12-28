// CUL-802 — where the full-screen /log flow leaves the owner.
//
// The rest of this screen is covered where its decisions live (lib/eventTimeEdit,
// lib/simpleEvent, lib/completionCard, and the component suites); what only a
// rendered log screen can answer is the one this suite owns: after Save, does the
// modal hand the owner to the incident record or back to Home?
//
// The scope is the logs with a per-incident AI read on the way — a PHOTOGRAPHED
// vomit or stool — and nothing else. Every assertion COUNTS navigation calls
// rather than matching arguments (CUL-170): toHaveBeenCalledWith cannot see an
// identical second fire, and either a doubled replace or a replace-plus-back
// leaves the stack wrong in a way an argument match would pass straight over.

const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockPush = jest.fn();
let mockTypeParam: string | undefined = 'vomit';
// The widget's own params (CUL-1119): its log links carry `pet` and `src`, never a `ts`.
let mockWidgetParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: {
    replace: (...a: unknown[]) => mockReplace(...a),
    back: (...a: unknown[]) => mockBack(...a),
    push: (...a: unknown[]) => mockPush(...a),
  },
  useLocalSearchParams: () => ({ ...(mockTypeParam ? { type: mockTypeParam } : {}), ...mockWidgetParams }),
  // The named card's offset reads the route (CUL-2197's suite renders the card).
  usePathname: () => '/(tabs)',
  // The food picker's load (CUL-2090's meal-step test): fired once on mount.
  useFocusEffect: (cb: () => void | (() => void)) => {
    const React = jest.requireActual('react');
    React.useEffect(() => cb(), []);
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }),
}));
jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  requestCameraPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));

// This screen's import graph reaches supabase at three removes (FoodPicker →
// feedingArrangements → sync → lib/supabase), whose module body throws without
// env. Stubbed to the shape the screen's own paths touch; nothing under test
// makes a network call.
jest.mock('../lib/supabase', () => ({ supabase: {} }));
// CUL-2197 renders the named card beside the screen; an Undo that skipped its confirm
// would reach the one reversal, so it is stubbed and its calls are counted.
const mockReverse = jest.fn().mockResolvedValue(undefined);
jest.mock('../lib/undoLog', () => ({ reverseLoggedEvent: (...a: unknown[]) => mockReverse(...a) }));

const mockInsertSimpleEvent = jest.fn().mockResolvedValue({
  eventId: 'ev-1', occurredAtIso: '2026-09-05T17:33:00.000Z', now: '2026-09-05T17:33:00.000Z',
});
jest.mock('../lib/simpleEvent', () => ({
  insertSimpleEvent: (...a: unknown[]) => mockInsertSimpleEvent(...a),
}));

// The weight step's write (CUL-251). Only the write itself is stubbed — the real
// parse/format helpers stay live, because `canConfirmWeight` gates the button on
// parseWeightLbsToKg and a stubbed parse would test a button that is never
// actually reachable the way an owner reaches it.
const mockGetLatestWeighing = jest.fn().mockResolvedValue(null);
const mockInsertWeightCheck = jest.fn().mockResolvedValue({
  eventId: 'wt-1', occurredAtIso: '2026-09-05T17:33:00.000Z', now: '2026-09-05T17:33:00.000Z',
});
jest.mock('../lib/weight', () => ({
  ...jest.requireActual('../lib/weight'),
  insertWeightCheck: (...a: unknown[]) => mockInsertWeightCheck(...a),
  getLatestWeightKg: jest.fn().mockResolvedValue(null),
  freeWeighInInstant: async (_petId: string, at: Date) => at,
  getLatestWeighing: (...a: unknown[]) => mockGetLatestWeighing(...a),
}));

// The meal step's writes (CUL-2090): the meal writer, the trial heads-up and the rotation
// shelf's read, stubbed so a mix tile can be tapped. The real mix helpers stay live.
const mockInsertMeal = jest.fn().mockResolvedValue({
  eventId: 'meal-1', occurredAtIso: '2026-10-23T12:00:00.000Z', now: '2026-10-23T12:00:00.000Z',
});
jest.mock('../lib/meals', () => ({
  ...jest.requireActual('../lib/meals'),
  insertMeal: (...a: unknown[]) => mockInsertMeal(...a),
}));
const mockApplyMealTrialFlag = jest.fn().mockResolvedValue(undefined);
jest.mock('../lib/mealTrialFlag', () => ({
  applyMealTrialFlag: (...a: unknown[]) => mockApplyMealTrialFlag(...a),
}));
const mockRotation = jest.fn().mockResolvedValue([]);
jest.mock('../lib/fabRecentItems', () => ({
  ...jest.requireActual('../lib/fabRecentItems'),
  getPickerRotationItems: (...a: unknown[]) => mockRotation(...a),
}));

// CUL-3247 — Log it now: the writers the hand-off reaches, counted. The real lib/logItNow runs.
const mockAddEventLink = jest.fn().mockResolvedValue('link-1');
jest.mock('../lib/eventLinks', () => ({ addEventLink: (...a: unknown[]) => mockAddEventLink(...a) }));
// CUL-3256 — the card's Undo asks the record for its live videos and links at the tap. Here
// the record is this screen's own writes: the links `addEventLink` was handed for that log.
jest.mock('../lib/removeLinkCounts', () => ({
  readUndoLinkCounts: async (eventId: string) => ({
    videos: 0,
    links: mockAddEventLink.mock.calls.filter(([arg]) => (arg as { eventId: string }).eventId === eventId).length,
  }),
}));
jest.mock('../lib/linkPreviewRun', () => ({
  startLinkRead: (address: string) => ({ address, epoch: 0, result: new Promise(() => undefined) }),
  applyLinkRead: () => new Promise(() => undefined),
}));
jest.mock('../lib/visitClips', () => ({
  ...jest.requireActual('../lib/visitClips'),
  // Never answers: an add toast armed on the real clock would outlive its test and cancel a
  // later test's snackbar timer (the store holds one slot).
  readVisitToastSentence: jest.fn(() => new Promise(() => undefined)),
}));

import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import LogScreen from './log';
import { NamedCompletionCard } from '../components/ui/NamedCompletionCard';
import { usePetStore } from '../store/petStore';
import { useMomentStore } from '../store/momentStore';
import { useEventStore } from '../store/eventStore';
import { useSnackbarStore } from '../store/snackbarStore';
import {
  holdLogItNow,
  LOG_IT_NOW_AFTER_MODAL_MS,
  LOG_IT_NOW_HOLD_MS,
  LOG_IT_NOW_NOT_ADDED,
  LOG_IT_NOW_TOAST_AFTER_MS,
  LOG_IT_NOW_WRITE_BOUND_MS,
  takeLogItNow,
} from '../lib/logItNow';

const launchCamera = ImagePicker.launchCameraAsync as jest.Mock;

/** Press a button on the most recent Alert.alert by its label. */
function pressAlert(label: string) {
  const spy = Alert.alert as unknown as jest.Mock;
  const calls = spy.mock.calls;
  const buttons = calls[calls.length - 1][2] as { text: string; onPress?: () => void }[];
  buttons.find((b) => b.text === label)?.onPress?.();
}

/** Attach a photo through the real picker path (the source chooser is an Alert). */
async function attachPhoto(getByText: (t: string) => unknown) {
  launchCamera.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///tmp/incident.jpg', width: 3024, height: 4032, exif: {} }],
  });
  fireEvent.press(getByText('Attach photo') as never);
  await act(async () => { pressAlert('Take photo'); });
  await waitFor(() => expect(getByText('Photo attached · tap to replace')).toBeTruthy());
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockTypeParam = 'vomit';
  mockWidgetParams = {};
  usePetStore.setState({
    pets: [{ id: 'p1', name: 'Biscuit' }] as never,
    activePet: { id: 'p1', name: 'Biscuit' } as never,
  });
  useMomentStore.setState({ payload: null, visible: false, removed: false });
  launchCamera.mockResolvedValue({ canceled: true });
});

afterEach(() => {
  (Alert.alert as unknown as jest.Mock).mockRestore?.();
  // The card arms a dismiss timer on reveal; leave one running and jest holds the
  // process open past the suite.
  act(() => { useMomentStore.getState().hide(); });
});

describe('/log — the landing after Save (CUL-802)', () => {
  it('a PHOTOGRAPHED vomit replaces the modal with its record, once', async () => {
    const { getByText } = render(<LogScreen />);
    await attachPhoto(getByText);
    fireEvent.press(getByText('Log vomit'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1));
    expect(mockReplace.mock.calls[0][0]).toBe('/event/ev-1');
    // REPLACE, never replace-and-also-dismiss: the modal is gone from the stack
    // because the record took its slot, so Back from the record is one tap to Home.
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('a photographed LOOSE STOOL lands too — both stool types carry a read', async () => {
    mockTypeParam = 'diarrhea';
    const { getByText } = render(<LogScreen />);
    await attachPhoto(getByText);
    fireEvent.press(getByText('Log loose stool'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1));
  });

  it('a PHOTOLESS vomit goes back to Home, exactly as it shipped', async () => {
    const { getByText } = render(<LogScreen />);
    fireEvent.press(getByText('Log vomit'));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('a photographed LETHARGY goes back — the scope is the read, not the photo', async () => {
    mockTypeParam = 'lethargy';
    const { getByText } = render(<LogScreen />);
    await attachPhoto(getByText);
    fireEvent.press(getByText('Log lethargy'));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(mockReplace).not.toHaveBeenCalled();
  });

  // The card is what carries Undo and Change time, and it lands over the record
  // rather than over Home now — so it must still fire on the routed path.
  it('still fires the named card on the routed path', async () => {
    const { getByText } = render(<LogScreen />);
    await attachPhoto(getByText);
    fireEvent.press(getByText('Log vomit'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    // The card's reveal is deferred (delayMs) to clear the dismissing modal on
    // iOS — so this waits for it rather than reading the store on the next tick.
    await waitFor(() => expect(useMomentStore.getState().payload?.kind).toBe('named'));
  });

  // A write that never landed must not route: there is no record to land on.
  it('does not route when the write failed', async () => {
    mockInsertSimpleEvent.mockRejectedValueOnce(new Error('disk full'));
    const { getByText } = render(<LogScreen />);
    await attachPhoto(getByText);
    fireEvent.press(getByText('Log vomit'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Couldn't save that", expect.any(String)));
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });
});

// ── The double-submit guard (CUL-822 + CUL-251) ──────────────────────────────
//
// The picker paths have been guarded since B-336; the simple step's confirm and
// the weight step's confirm never were. Both are a bare TouchableOpacity over an
// async write, so a rapid double-tap runs the handler twice and two rows land for
// one event — a duplicate the vet report and the correlation engine both read.
//
// Every assertion COUNTS the write rather than matching its arguments, for the
// same reason the navigation assertions above do: the two calls are identical, so
// toHaveBeenCalledWith cannot see the second one.
//
// The presses are fired back-to-back with no await between them. That is the
// defect's actual shape — the guard has to latch synchronously, before the first
// handler's first await yields — and an `await` between the presses would let the
// write settle and test nothing.
describe('/log — replacing a photo replaces its date (CUL-956)', () => {
  /** An EXIF `DateTimeOriginal` for a moment `hoursAgo` back, in local time as a camera
   *  writes it. Anchored to the clock so the future-stamp guard keeps it (C-29). */
  function exifStamp(hoursAgo: number): string {
    const d = new Date(Date.now() - hoursAgo * 3_600_000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}:${p(d.getMonth() + 1)}:${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  async function takePhoto(
    press: () => void,
    asset: { uri: string; exif: Record<string, unknown> },
  ): Promise<void> {
    launchCamera.mockResolvedValue({ canceled: false, assets: [{ width: 3024, height: 4032, ...asset }] });
    const before = launchCamera.mock.calls.length;
    press();
    await act(async () => { pressAlert('Take photo'); });
    await waitFor(() => expect(launchCamera.mock.calls.length).toBe(before + 1));
  }

  function savedAttachment(): { uri: string; takenAt: string | null } {
    return (mockInsertSimpleEvent.mock.calls[0][0] as {
      attachment: { uri: string; takenAt: string | null };
    }).attachment;
  }

  it('a replacement with no stamp does not inherit the first photo’s', async () => {
    const { getByText } = render(<LogScreen />);
    await takePhoto(() => fireEvent.press(getByText('Attach photo')), {
      uri: 'file:///tmp/first.jpg',
      exif: { DateTimeOriginal: exifStamp(2) },
    });
    // A screenshot, a shared image, a stripped file: no DateTimeOriginal at all.
    await takePhoto(() => fireEvent.press(getByText('Photo attached · tap to replace')), {
      uri: 'file:///tmp/second.jpg',
      exif: {},
    });
    fireEvent.press(getByText('Log vomit'));
    await waitFor(() => expect(mockInsertSimpleEvent).toHaveBeenCalledTimes(1));
    expect(savedAttachment()).toEqual(expect.objectContaining({ uri: 'file:///tmp/second.jpg', takenAt: null }));
  });

  it('a replacement with its own stamp carries its own, not the first one’s', async () => {
    const { getByText } = render(<LogScreen />);
    await takePhoto(() => fireEvent.press(getByText('Attach photo')), {
      uri: 'file:///tmp/first.jpg',
      exif: { DateTimeOriginal: exifStamp(5) },
    });
    const second = exifStamp(1);
    await takePhoto(() => fireEvent.press(getByText('Photo attached · tap to replace')), {
      uri: 'file:///tmp/second.jpg',
      exif: { DateTimeOriginal: second },
    });
    fireEvent.press(getByText('Log vomit'));
    await waitFor(() => expect(mockInsertSimpleEvent).toHaveBeenCalledTimes(1));
    const [date, time] = second.split(' ');
    expect(savedAttachment().takenAt).toBe(new Date(`${date.replace(/:/g, '-')}T${time}`).toISOString());
  });
});

describe('/log — the double-submit guard (CUL-822, CUL-251)', () => {
  it('a double-tapped simple confirm writes ONE event', async () => {
    const { getByText } = render(<LogScreen />);
    const confirm = getByText('Log vomit');
    fireEvent.press(confirm);
    fireEvent.press(confirm);
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(mockInsertSimpleEvent).toHaveBeenCalledTimes(1);
  });

  it('a double-tapped PHOTOGRAPHED vomit writes one event and routes once', async () => {
    const { getByText } = render(<LogScreen />);
    await attachPhoto(getByText);
    const confirm = getByText('Log vomit');
    fireEvent.press(confirm);
    fireEvent.press(confirm);
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(mockInsertSimpleEvent).toHaveBeenCalledTimes(1);
    // The blast radius CUL-822 names: two writes would fire two replaces at two
    // different records, landing the owner on the second with the first orphaned.
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  // The guard's other half — it latches on a COMMITTED write only. A failed write
  // leaves the owner on the step looking at an alert, so the button must work
  // again; a guard that latched here would strand them on a dead retry.
  it('releases after a FAILED write so the retry lands', async () => {
    mockInsertSimpleEvent.mockRejectedValueOnce(new Error('disk full'));
    const { getByText } = render(<LogScreen />);
    const confirm = getByText('Log vomit');
    fireEvent.press(confirm);
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Couldn't save that", expect.any(String)));
    fireEvent.press(confirm);
    await waitFor(() => expect(mockInsertSimpleEvent).toHaveBeenCalledTimes(2));
  });
});

// The weight confirm is the half CUL-822 does not name and CUL-251 does. Same
// defect, same file, same hook — a duplicate reading is worse than a duplicate
// symptom in one specific way: `pets.weight_kg` is a denormalized snapshot, so
// the second write also re-points the profile header.
describe('/log — the weight confirm double-submit guard (CUL-251)', () => {
  it('a double-tapped weight confirm writes ONE reading', async () => {
    mockTypeParam = 'weight_check';
    const { getByText, getByLabelText } = render(<LogScreen />);
    fireEvent.changeText(getByLabelText('Weight in pounds'), '12.4');
    const confirm = getByText('Log 12.4 lb');
    fireEvent.press(confirm);
    fireEvent.press(confirm);
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(mockInsertWeightCheck).toHaveBeenCalledTimes(1);
  });

  it('releases after a FAILED weight write so the retry lands', async () => {
    mockTypeParam = 'weight_check';
    mockInsertWeightCheck.mockRejectedValueOnce(new Error('disk full'));
    const { getByText, getByLabelText } = render(<LogScreen />);
    fireEvent.changeText(getByLabelText('Weight in pounds'), '12.4');
    const confirm = getByText('Log 12.4 lb');
    fireEvent.press(confirm);
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Couldn't save that", expect.any(String)));
    fireEvent.press(confirm);
    await waitFor(() => expect(mockInsertWeightCheck).toHaveBeenCalledTimes(2));
  });
});

// CUL-3197 — no throw AFTER the write may reopen the commit. The write is on disk the
// moment it resolves; a throw in the presentation that follows (the optimistic row, the
// leave, the named card) used to escape the handler, reach useSubmitGuard as "nothing
// committed", release it, and let the next tap write the same episode a second time.
// Each case makes ONE post-write step throw on the first log, waits for that step to have
// run, then taps again AFTER the first handler has settled: only a latched guard drops it.
describe('/log — a throw after the save never writes twice (CUL-3197)', () => {
  const realPrepend = useEventStore.getState().prependEvent;
  const realShowNamed = useMomentStore.getState().showNamed;
  let errSpy: jest.SpyInstance;
  beforeEach(() => { errSpy = jest.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => {
    useEventStore.setState({ prependEvent: realPrepend });
    useMomentStore.setState({ showNamed: realShowNamed });
    errSpy.mockRestore();
  });

  const boom = () => { throw new Error('presentation broke'); };
  const MIX_ROW = {
    id: 'mix:b1|c1', brand: '', product_name: '⅓ Chicken Pâté + ⅔ Rabbit Pâté', format: '',
    food_type: 'meal', photo_path: null,
    mix: {
      key: 'b1|c1',
      foods: [
        { food: { id: 'c1', brand: 'Acme', product_name: 'Chicken Pâté', format: 'wet_canned', food_type: 'meal', photo_path: null }, rowName: 'Chicken Pâté', share: 1 / 3, written: { share: 0.333, shareSource: 'preset' as const } },
        { food: { id: 'b1', brand: 'Acme', product_name: 'Rabbit Pâté', format: 'wet_canned', food_type: 'meal', photo_path: null }, rowName: 'Rabbit Pâté', share: 2 / 3, written: { share: 0.667, shareSource: 'preset' as const } },
      ],
    },
  };
  const throwOnce = () => jest.fn().mockImplementationOnce(boom);

  type Step = { name: string; arm: () => jest.Mock };
  const steps: Step[] = [
    { name: 'the optimistic row', arm: () => { const f = throwOnce(); useEventStore.setState({ prependEvent: f }); return f; } },
    { name: 'the leave', arm: () => { mockBack.mockImplementationOnce(boom); return mockBack; } },
    { name: 'the named card', arm: () => { const f = throwOnce(); useMomentStore.setState({ showNamed: f }); return f; } },
  ];

  /** Tap, let the first handler settle past the throwing step, tap again, settle again. */
  async function tapTwiceAcrossSettle(confirm: unknown, stepFn: jest.Mock) {
    await act(async () => { fireEvent.press(confirm as never); });
    await waitFor(() => expect(stepFn).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    await act(async () => { fireEvent.press(confirm as never); });
    await act(async () => { await Promise.resolve(); });
  }

  it.each(steps)('a symptom confirm writes ONE event when $name throws', async ({ arm }) => {
    const stepFn = arm();
    const { getByText } = render(<LogScreen />);
    await tapTwiceAcrossSettle(getByText('Log vomit'), stepFn);
    expect(mockInsertSimpleEvent).toHaveBeenCalledTimes(1);
    // A saved log is never told it failed.
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('a PHOTOGRAPHED vomit writes ONE event when its replace onto the record throws', async () => {
    mockReplace.mockImplementationOnce(boom);
    const { getByText } = render(<LogScreen />);
    await attachPhoto(getByText);
    (Alert.alert as unknown as jest.Mock).mockClear();
    await tapTwiceAcrossSettle(getByText('Log vomit'), mockReplace);
    expect(mockInsertSimpleEvent).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('a throw in one step does not skip the next: the card still lands when the leave throws', async () => {
    mockBack.mockImplementationOnce(boom);
    const { getByText } = render(<LogScreen />);
    await act(async () => { fireEvent.press(getByText('Log vomit')); });
    await waitFor(() => expect(useMomentStore.getState().payload).not.toBeNull());
  });

  it.each(steps)('a weight confirm writes ONE reading when $name throws', async ({ arm }) => {
    mockTypeParam = 'weight_check';
    const stepFn = arm();
    const { getByText, getByLabelText } = render(<LogScreen />);
    fireEvent.changeText(getByLabelText('Weight in pounds'), '12.4');
    await tapTwiceAcrossSettle(getByText('Log 12.4 lb'), stepFn);
    expect(mockInsertWeightCheck).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  // The food tiles reach the same post-write steps through handleConfirm
  // (handlePickFood / handlePickMix). A mix tile is the one the suite can tap.
  // The other half on the meal path: a write that FAILED alerts and reopens the tile.
  it('a meal tile whose write FAILED alerts and the retry lands', async () => {
    mockTypeParam = 'meal';
    mockInsertMeal.mockRejectedValueOnce(new Error('disk full'));
    mockRotation.mockResolvedValue([MIX_ROW]);
    jest.spyOn(require('../lib/db'), 'getLibraryFoods').mockResolvedValue([]);
    jest.spyOn(require('../lib/feedingArrangements'), 'getActiveArrangementsForPets').mockResolvedValue([]);
    const { findByLabelText } = render(<LogScreen />);
    const tile = await findByLabelText('Mixed bowl, ⅓ Chicken Pâté + ⅔ Rabbit Pâté');
    await act(async () => { fireEvent.press(tile); });
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Couldn't save that", expect.any(String)));
    await act(async () => { fireEvent.press(tile); });
    await waitFor(() => expect(mockInsertMeal).toHaveBeenCalledTimes(2));
  });

  it.each(steps.slice(0, 2))('a meal tile writes ONE meal when $name throws', async ({ arm }) => {
    mockTypeParam = 'meal';
    mockRotation.mockResolvedValue([MIX_ROW]);
    jest.spyOn(require('../lib/db'), 'getLibraryFoods').mockResolvedValue([]);
    jest.spyOn(require('../lib/feedingArrangements'), 'getActiveArrangementsForPets').mockResolvedValue([]);
    const stepFn = arm();
    const { findByLabelText } = render(<LogScreen />);
    const tile = await findByLabelText('Mixed bowl, ⅓ Chicken Pâté + ⅔ Rabbit Pâté');
    await tapTwiceAcrossSettle(tile, stepFn);
    expect(mockInsertMeal).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

// CUL-1908 F1 / F3 — the weight step on the kit: the commit is PrimaryButton, whose
// disabled state says why in its label (C-7), and the time edits in TimeEditSheet.
describe('/log — the weight step on the kit (CUL-1908)', () => {
  it('a blank weight disables the commit and the label says why', () => {
    mockTypeParam = 'weight_check';
    const { getByRole } = render(<LogScreen />);
    const commit = getByRole('button', { name: 'Enter a weight to log' });
    expect(commit.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(commit);
    expect(mockInsertWeightCheck).not.toHaveBeenCalled();
  });

  it('Change time opens the one time sheet, asking about the weighing', () => {
    mockTypeParam = 'weight_check';
    const { getByText, queryByText } = render(<LogScreen />);
    expect(queryByText('When was this weight taken?')).toBeNull();
    fireEvent.press(getByText('Change time'));
    expect(getByText('When was this weight taken?')).toBeTruthy();
    fireEvent.press(getByText('Cancel'));
    expect(queryByText('When was this weight taken?')).toBeNull();
  });
});

// CUL-3351 (weight log spec §2.2, §7 criterion 4) — the field opens empty and the last
// number is a line under it, so saving an untouched form can never record a weight nobody took.
describe('/log — the weight field opens empty, with a hint (CUL-3351)', () => {
  const field = (tree: ReturnType<typeof render>) => tree.getByLabelText('Weight in pounds');
  // Built from local components (C-29): the hint names a local day.
  const nov14 = new Date(new Date().getFullYear(), 10, 14, 19, 30).toISOString();
  const seedPet = (weight_kg: number | null) =>
    usePetStore.setState({ activePet: { id: 'p1', name: 'Biscuit', weight_kg } as never });

  beforeEach(() => { mockTypeParam = 'weight_check'; });

  it.each([
    ['a weigh-in', 3.67, { weightKg: 3.67, occurredAt: nov14 }, 'Last: 8.1 lb on Nov 14'],
    ['only a setup weight', 3.67, null, 'From Biscuit’s profile: 8.1 lb'],
    ['neither', null, null, 'Biscuit’s first weigh-in'],
  ] as const)('with %s: empty, its own hint, and nothing to save', async (_name, kg, last, hint) => {
    seedPet(kg);
    mockGetLatestWeighing.mockResolvedValueOnce(last);
    const tree = render(<LogScreen />);
    expect(await tree.findByText(hint)).toBeTruthy();
    expect(mockGetLatestWeighing).toHaveBeenCalledWith('p1');
    expect(field(tree).props.value).toBe('');
    // No example number either: the one number on screen is the pet's own.
    expect(field(tree).props.placeholder).toBeUndefined();
    const commit = tree.getByRole('button', { name: 'Enter a weight to log' });
    expect(commit.props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => { fireEvent.press(commit); });
    expect(mockInsertWeightCheck).not.toHaveBeenCalled();
  });

  it.each([
    ['has not answered', () => new Promise(() => undefined)],
    ['failed', () => Promise.reject(new Error('locked'))],
    ['found a weigh-in with no value on this phone yet', () => Promise.resolve(undefined)],
  ] as const)('a read that %s says nothing: no first weigh-in, no profile', async (_name, answer) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    for (const kg of [null, 3.67]) {
      seedPet(kg);
      mockGetLatestWeighing.mockImplementationOnce(answer);
      const tree = render(<LogScreen />);
      await act(async () => {});
      expect(tree.queryByText(/first weigh-in|From Biscuit|Last:/)).toBeNull();
      // The log itself is unaffected.
      fireEvent.changeText(field(tree), '8');
      expect(tree.getByRole('button', { name: 'Log 8 lb' })).toBeTruthy();
      tree.unmount();
    }
    warn.mockRestore();
  });

  it('follows the pet: a late answer for the pet that left is never shown for the one on screen', async () => {
    let answerFirst: (v: unknown) => void = () => {};
    seedPet(3.67);
    mockGetLatestWeighing.mockImplementationOnce(() => new Promise((r) => { answerFirst = r; }));
    const tree = render(<LogScreen />);
    mockGetLatestWeighing.mockResolvedValueOnce(null);
    await act(async () => {
      usePetStore.setState({ activePet: { id: 'p2', name: 'Mochi', weight_kg: null } as never });
    });
    expect(mockGetLatestWeighing).toHaveBeenLastCalledWith('p2');
    expect(tree.getByText('Mochi’s first weigh-in')).toBeTruthy();
    await act(async () => { answerFirst({ weightKg: 3.67, occurredAt: nov14 }); });
    expect(tree.queryByText(/Last:/)).toBeNull();
    expect(tree.getByText('Mochi’s first weigh-in')).toBeTruthy();
  });

  it('a pet that loads after the screen gets its hint', async () => {
    usePetStore.setState({ activePet: null });
    const tree = render(<LogScreen />);
    await act(async () => {});
    expect(tree.queryByText(/first weigh-in/)).toBeNull();
    mockGetLatestWeighing.mockResolvedValueOnce({ weightKg: 3.67, occurredAt: nov14 });
    await act(async () => { seedPet(3.67); });
    expect(tree.getByText('Last: 8.1 lb on Nov 14')).toBeTruthy();
  });

  it('opened from the type grid it is empty too', async () => {
    mockTypeParam = undefined;
    seedPet(3.67);
    mockGetLatestWeighing.mockResolvedValueOnce({ weightKg: 3.67, occurredAt: nov14 });
    const tree = render(<LogScreen />);
    fireEvent.press(tree.getByText('Weight'));
    expect(await tree.findByText('Last: 8.1 lb on Nov 14')).toBeTruthy();
    expect(field(tree).props.value).toBe('');
  });

  // CUL-3352: the sheet's far off line is this screen's too, and stops nothing.
  it('a number a long way from the last one asks for a check, and still logs', async () => {
    seedPet(3.67);
    mockGetLatestWeighing.mockResolvedValueOnce({ weightKg: 3.67, occurredAt: nov14 });
    const tree = render(<LogScreen />);
    await act(async () => {});
    fireEvent.changeText(field(tree), '81');
    expect(tree.getByText(/^That’s a long way from 8\.1 lb on Nov 14\./)).toBeTruthy();
    expect(tree.queryByText(/^Last:/)).toBeNull();
    await act(async () => { fireEvent.press(tree.getByRole('button', { name: 'Log 81 lb' })); });
    expect(mockInsertWeightCheck).toHaveBeenCalledTimes(1);
  });

  // CUL-3370: a decimal pad types a comma in half the world.
  it('a typed comma keeps its decimals to the write', async () => {
    seedPet(null);
    const tree = render(<LogScreen />);
    await act(async () => {});
    fireEvent.changeText(field(tree), '8,9');
    await act(async () => { fireEvent.press(tree.getByRole('button', { name: 'Log 8.9 lb' })); });
    expect(mockInsertWeightCheck).toHaveBeenCalledWith(expect.objectContaining({ petId: 'p1', weightKg: 4.04 }));
  });

  it('the unit reads lb', () => {
    const tree = render(<LogScreen />);
    expect(tree.getByText('lb')).toBeTruthy();
    expect(tree.queryByText(/lbs/)).toBeNull();
  });
});

// CUL-1119 — the REAL `useWidgetPetLink` runs here (this suite never stubbed it). The
// widget opens this modal on its own pet; the owner may still switch on the way to Save,
// and that switch has to stick, or the log lands on the widget's pet.
describe('/log — the widget\'s pet applies once per open (CUL-1119)', () => {
  it('opens on the widget\'s pet, and a switch made while the screen is open sticks', async () => {
    usePetStore.setState({
      pets: [{ id: 'p1', name: 'Biscuit' }, { id: 'p2', name: 'Mochi' }] as never,
      activePet: { id: 'p1', name: 'Biscuit' } as never,
    });
    mockWidgetParams = { pet: 'p2', src: 'widget' };
    render(<LogScreen />);
    await waitFor(() => expect(usePetStore.getState().activePet?.id).toBe('p2'));

    act(() => usePetStore.getState().selectPet('p1'));
    // Let every effect the switch re-ran settle before reading the answer.
    await act(async () => {});
    expect(usePetStore.getState().activePet?.id).toBe('p1');
  });
});

// QA (1.2.0) — the `?type=` param is untrusted, and `in` let an inherited key through:
// `?type=toString` reached the simple step with no label and crashed on `.toLowerCase()`.
// `?type=check_in` opened a confirm that writes a bare look parent with no `looks` child,
// a second door to the daily look (E-6). Each lands on the type picker instead, which is
// what any other type this screen cannot log does.
describe('/log — a ?type= this screen cannot log opens the type picker', () => {
  it.each(['toString', '__proto__', 'check_in'])('?type=%s', (type) => {
    mockTypeParam = type;
    const { getByText, queryByText } = render(<LogScreen />);
    expect(getByText('Log for Biscuit')).toBeTruthy();
    expect(queryByText('Log noticed')).toBeNull();
    expect(mockInsertSimpleEvent).not.toHaveBeenCalled();
  });
});

// CUL-2090 (spec §7.4) — a recent mix tapped on the picker's rotation shelf writes the bowl
// as the FAB's MIX pill does: its foods in one transaction with the event, a row naming no
// food (T2), the card back as the mix, the heads-up over every food in it (§5.2).
describe('/log — a MIX tile on the rotation shelf (CUL-2090)', () => {
  const pf = (id: string, product: string) => ({
    id, brand: 'Acme', product_name: product, format: 'wet_canned', food_type: 'meal', photo_path: null,
  });
  const MIX = {
    key: 'b1|c1',
    foods: [
      { food: pf('c1', 'Chicken Pâté'), rowName: 'Chicken Pâté', share: 1 / 3, written: { share: 0.333, shareSource: 'preset' as const } },
      { food: pf('b1', 'Rabbit Pâté'), rowName: 'Rabbit Pâté', share: 2 / 3, written: { share: 0.667, shareSource: 'preset' as const } },
    ],
  };

  it('writes the whole bowl once and brings the card back as the mix', async () => {
    mockTypeParam = 'meal';
    mockRotation.mockResolvedValue([{
      id: 'mix:b1|c1', brand: '', product_name: '⅓ Chicken Pâté + ⅔ Rabbit Pâté', format: '',
      food_type: 'meal', photo_path: null, mix: MIX,
    }]);
    // The picker's other reads answer empty: only the shelf matters here.
    jest.spyOn(require('../lib/db'), 'getLibraryFoods').mockResolvedValue([]);
    jest.spyOn(require('../lib/feedingArrangements'), 'getActiveArrangementsForPets').mockResolvedValue([]);
    const { findByLabelText } = render(<LogScreen />);
    const tile = await findByLabelText('Mixed bowl, ⅓ Chicken Pâté + ⅔ Rabbit Pâté');
    await act(async () => { fireEvent.press(tile); fireEvent.press(tile); });
    await waitFor(() => expect(mockApplyMealTrialFlag).toHaveBeenCalledTimes(1));
    expect(mockInsertMeal).toHaveBeenCalledTimes(1);
    expect(mockInsertMeal.mock.calls[0][0]).toEqual(expect.objectContaining({
      petId: 'p1',
      foodId: 'c1',
      components: [
        expect.objectContaining({ foodItemId: 'c1', share: 0.333, shareSource: 'preset' }),
        expect.objectContaining({ foodItemId: 'b1', share: 0.667, shareSource: 'preset' }),
      ],
    }));
    expect(mockApplyMealTrialFlag).toHaveBeenCalledWith(expect.objectContaining({
      eventId: 'meal-1',
      foodId: null,
      components: [expect.objectContaining({ foodId: 'c1' }), expect.objectContaining({ foodId: 'b1' })],
    }));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(useMomentStore.getState().payload).not.toBeNull());
    const card = useMomentStore.getState().payload as { kind: string; bowl?: { foods: { rowName: string }[] }; foodProductName: string | null };
    expect(card.kind).toBe('meal');
    expect(card.foodProductName).toBeNull();
    expect(card.bowl?.foods.map((f) => f.rowName)).toEqual(['Chicken Pâté', 'Rabbit Pâté']);
  });
});

// CUL-1908 — the log form round's design pass, as the PM ruled it (2026-10-23).
describe('/log — the design pass (CUL-1908)', () => {
  it('P1: a step a door opened leads with a close, and it leaves the form', () => {
    mockTypeParam = 'weight_check';
    const { getByLabelText, queryByText } = render(<LogScreen />);
    fireEvent.press(getByLabelText('Close'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    // Never the type grid the owner never saw.
    expect(queryByText('Log for Biscuit')).toBeNull();
  });

  it('P1: a step reached FROM the grid still steps back to it', () => {
    mockTypeParam = undefined;
    const { getByText, getByLabelText } = render(<LogScreen />);
    fireEvent.press(getByText('Other'));
    fireEvent.press(getByLabelText('Back'));
    expect(mockBack).not.toHaveBeenCalled();
    expect(getByText('Log for Biscuit')).toBeTruthy();
  });

  it('P2: the food step says once that a tap logs', () => {
    mockTypeParam = 'meal';
    jest.spyOn(require('../lib/db'), 'getLibraryFoods').mockResolvedValue([]);
    const { getByText } = render(<LogScreen />);
    expect(getByText('Tap a food to log it now.')).toBeTruthy();
  });

  it('P9: the button states the parsed number, never the raw keystrokes', () => {
    mockTypeParam = 'weight_check';
    const { getByLabelText, getByRole } = render(<LogScreen />);
    fireEvent.changeText(getByLabelText('Weight in pounds'), '012.40');
    expect(getByRole('button', { name: /^Log 12\.4 lb$/ })).toBeTruthy();
  });

  it('P10: Other leads with the note, names the pet on its commit, and never blocks an empty note', async () => {
    mockTypeParam = 'other';
    const tree = render(<LogScreen />);
    expect(tree.getByText('What did you notice?')).toBeTruthy();
    const text = JSON.stringify(tree.toJSON());
    expect(text.indexOf('What did you notice?')).toBeLessThan(text.indexOf('Attach photo'));
    const commit = tree.getByRole('button', { name: 'Log for Biscuit' });
    expect(commit.props.accessibilityState?.disabled).toBeFalsy();
    await act(async () => { fireEvent.press(commit); });
    expect(mockInsertSimpleEvent).toHaveBeenCalledTimes(1);
  });

  it('P10: a symptom step keeps its order and its commit', () => {
    mockTypeParam = 'vomit';
    const tree = render(<LogScreen />);
    expect(tree.queryByText('What did you notice?')).toBeNull();
    expect(tree.getByText('Log vomit')).toBeTruthy();
  });
});

// CUL-1908 P8 — from the meal card, the band names the meal, its time and its pet.
describe('/log — the dose step from the meal card (CUL-1908 P8)', () => {
  it('names the MEAL\'s pet, the meal\'s time and the food before the owner picks', async () => {
    usePetStore.setState({
      pets: [{ id: 'p1', name: 'Biscuit' }, { id: 'p2', name: 'Mochi' }] as never,
      activePet: { id: 'p1', name: 'Biscuit' } as never,
    });
    mockTypeParam = 'medication';
    mockWidgetParams = { pairedEventId: 'meal-9', pairedPetId: 'p2', pairedFoodType: 'meal', pairedFoodName: 'Indoor Cat Dry' };
    const at = new Date(2026, 9, 23, 7, 42);
    jest.spyOn(require('../lib/db'), 'getEventOccurredAt').mockResolvedValue(at.toISOString());
    jest.spyOn(require('../lib/db'), 'getLibraryMedications').mockResolvedValue([]);
    jest.spyOn(require('../lib/db'), 'getRecentMedications').mockResolvedValue([]);
    jest.spyOn(require('../lib/db'), 'getActiveCourseItemIds').mockResolvedValue([]);
    const { findByText, getByText } = render(<LogScreen />);
    expect(getByText('Given with')).toBeTruthy();
    expect(await findByText(/^Mochi's meal · /)).toBeTruthy();
    expect(getByText('Indoor Cat Dry')).toBeTruthy();
    expect(getByText('What did Mochi take?')).toBeTruthy();
  });

  it('names the day too when the meal was not today (a retroactive add from its record)', async () => {
    mockTypeParam = 'medication';
    mockWidgetParams = { pairedEventId: 'meal-8', pairedPetId: 'p1', pairedFoodType: 'treat', comboSource: 'detail' };
    const earlier = new Date();
    earlier.setDate(earlier.getDate() - 3);
    earlier.setHours(7, 42, 0, 0);
    jest.spyOn(require('../lib/db'), 'getEventOccurredAt').mockResolvedValue(earlier.toISOString());
    jest.spyOn(require('../lib/db'), 'getLibraryMedications').mockResolvedValue([]);
    jest.spyOn(require('../lib/db'), 'getRecentMedications').mockResolvedValue([]);
    jest.spyOn(require('../lib/db'), 'getActiveCourseItemIds').mockResolvedValue([]);
    const day = earlier.toLocaleDateString([], { month: 'short', day: 'numeric' });
    const { findByText } = render(<LogScreen />);
    expect(await findByText(new RegExp(`^Biscuit's treat · ${day}`))).toBeTruthy();
  });
});

// CUL-2197 — the full log form's Undo on a record carrying a NOTE. The note is the
// owner's own sentence and cannot be made again, so the card's Undo confirms and names
// it (C-21), as the in-sheet beat, the record's Remove and the editor's Remove do. The
// card is rendered beside the screen so the assertion is the confirm itself, not a flag.
describe('/log — Undo on a note-only record confirms and names the note (CUL-2197)', () => {
  function renderWithCard() {
    return render(<><LogScreen /><NamedCompletionCard /></>);
  }

  async function logAndUndo(tree: ReturnType<typeof render>, commit: string) {
    fireEvent.press(tree.getByText(commit));
    await waitFor(() => expect(useMomentStore.getState().visible).toBe(true));
    await act(async () => { fireEvent.press(tree.getByLabelText('Undo — remove this log')); });
  }

  function lastAlert() {
    const calls = (Alert.alert as unknown as jest.Mock).mock.calls;
    return calls[calls.length - 1] as [string, string, { text: string }[]];
  }

  it('a photoless vomit with a note raises the confirm naming the note, and removes nothing yet', async () => {
    const tree = renderWithCard();
    fireEvent.changeText(tree.getByLabelText('Note'), 'Grass in it, twice');
    await logAndUndo(tree, 'Log vomit');
    const [title, body, buttons] = lastAlert();
    expect(title).toBe('Remove this vomit?');
    expect(body).toBe('The note you wrote goes with it.');
    expect(buttons.map((b) => b.text)).toEqual(['Keep it', 'Remove']);
    expect(mockReverse).not.toHaveBeenCalled();
  });

  it('an Other, whose note is the whole record, confirms too', async () => {
    mockTypeParam = 'other';
    const tree = renderWithCard();
    fireEvent.changeText(tree.getByLabelText('What did you notice?'), 'Hid under the bed all morning');
    await logAndUndo(tree, 'Log for Biscuit');
    expect(lastAlert()[1]).toBe('The note you wrote goes with it.');
    expect(mockReverse).not.toHaveBeenCalled();
  });

  it('a weight check with a note confirms too (the screen\'s other named card)', async () => {
    mockTypeParam = 'weight_check';
    const tree = renderWithCard();
    fireEvent.changeText(tree.getByLabelText('Weight in pounds'), '12.4');
    fireEvent.changeText(tree.getByLabelText('Note'), 'After the long walk');
    await logAndUndo(tree, 'Log 12.4 lb');
    expect(lastAlert()[1]).toBe('The note you wrote goes with it.');
    expect(mockReverse).not.toHaveBeenCalled();
  });

  // The other edge: a blank or whitespace-only note is no note, so Undo stays the one
  // tap §5.6 makes it, with no confirm over nothing.
  it('a whitespace-only note is no note: Undo stays one tap', async () => {
    const tree = renderWithCard();
    fireEvent.changeText(tree.getByLabelText('Note'), '   ');
    await logAndUndo(tree, 'Log vomit');
    expect(Alert.alert).not.toHaveBeenCalled();
    await waitFor(() => expect(mockReverse).toHaveBeenCalledTimes(1));
  });
});

// ── Log it now (CUL-3247) ──────────────────────────────────────────────────────
//
// The sheet's *Log it now* opens this screen with a copied link held for it. The link goes on
// the log this open writes, after its own confirm and before it leaves; anything else adds
// nothing and says so. Counts, never argument matches alone (CUL-170).
describe('/log — Log it now: the held link goes on the new log (CUL-3247)', () => {
  const DRIVE = 'https://drive.google.com/file/d/1AbC/view';
  afterEach(() => { takeLogItNow(); });

  it('nothing is written before the log’s own confirm; after it, the link goes on that log, once', async () => {
    holdLogItNow({ petId: 'p1', address: DRIVE });
    const { getByText } = render(<LogScreen />);
    expect(mockAddEventLink).not.toHaveBeenCalled();
    fireEvent.press(getByText('Log vomit'));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(mockAddEventLink).toHaveBeenCalledTimes(1);
    expect(mockAddEventLink).toHaveBeenCalledWith({ eventId: 'ev-1', address: DRIVE });
  });

  it('a photographed vomit: the link is on the log before the record opens', async () => {
    holdLogItNow({ petId: 'p1', address: DRIVE });
    const order: string[] = [];
    mockAddEventLink.mockImplementationOnce(async () => { order.push('link'); return 'link-1'; });
    mockReplace.mockImplementationOnce(() => { order.push('record'); });
    const { getByText } = render(<LogScreen />);
    await attachPhoto(getByText);
    fireEvent.press(getByText('Log vomit'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1));
    expect(order).toEqual(['link', 'record']);
  });

  // CUL-3252 — a local write that never answers must not hold the leave or the card, which
  // can carry a call-today line: the flow waits the bound, then leaves, and the card rises.
  it('a stalled link write never holds the leave or a call-today card', async () => {
    jest.useFakeTimers();
    try {
      holdLogItNow({ petId: 'p1', address: DRIVE });
      useMomentStore.setState({ visible: false, payload: null });
      mockAddEventLink.mockImplementationOnce(() => new Promise(() => undefined));
      const floor = {
        eventId: 'ev-1', vomitAt: '2026-09-05T17:33:00.000Z', tier: 'call_today', self: true,
        device: true, petId: 'p1', raised: [{ eventId: 'ev-1', tier: 'call_today' }],
      };
      mockInsertSimpleEvent.mockResolvedValueOnce({
        eventId: 'ev-1', occurredAtIso: '2026-09-05T17:33:00.000Z', now: '2026-09-05T17:33:00.000Z', floor,
      });
      const { getByText } = render(<LogScreen />);
      fireEvent.press(getByText('Log vomit'));
      await act(async () => { await Promise.resolve(); });
      expect(mockAddEventLink).toHaveBeenCalledTimes(1);
      expect(mockBack).not.toHaveBeenCalled();
      await act(async () => { jest.advanceTimersByTime(LOG_IT_NOW_WRITE_BOUND_MS); });
      expect(mockBack).toHaveBeenCalledTimes(1);
      await act(async () => { jest.advanceTimersByTime(300); });
      const card = useMomentStore.getState().payload as { kind: string; floorLine?: { tier: string } | null } | null;
      expect(card?.kind).toBe('named');
      expect(card?.floorLine?.tier).toBe('call_today');
    } finally {
      act(() => { useMomentStore.getState().hide(); });
      jest.useRealTimers();
    }
  });

  // CUL-3252 — the photoless call-now vomit goes to its record (PR-28b): the same bound holds it.
  it('a stalled link write never holds the call-now route to the record', async () => {
    jest.useFakeTimers();
    try {
      holdLogItNow({ petId: 'p1', address: DRIVE });
      mockAddEventLink.mockImplementationOnce(() => new Promise(() => undefined));
      const floor = {
        eventId: 'ev-1', vomitAt: '2026-09-05T17:33:00.000Z', tier: 'call_now', self: true,
        device: true, petId: 'p1', raised: [{ eventId: 'ev-1', tier: 'call_now' }],
      };
      mockInsertSimpleEvent.mockResolvedValueOnce({
        eventId: 'ev-1', occurredAtIso: '2026-09-05T17:33:00.000Z', now: '2026-09-05T17:33:00.000Z', floor,
      });
      const { getByText } = render(<LogScreen />);
      fireEvent.press(getByText('Log vomit'));
      await act(async () => { await Promise.resolve(); });
      expect(mockReplace).not.toHaveBeenCalled();
      await act(async () => { jest.advanceTimersByTime(LOG_IT_NOW_WRITE_BOUND_MS); });
      expect(mockReplace).toHaveBeenCalledTimes(1);
      expect(mockReplace).toHaveBeenCalledWith('/event/ev-1');
    } finally {
      act(() => { useMomentStore.getState().hide(); });
      jest.useRealTimers();
    }
  });

  // CUL-3256 — the link lands on the log while its named card and Undo are up, so the
  // Undo names it, as Remove would, and removes nothing before the answer.
  // CUL-3264 (PM ruling (b), 2026-12-21): a link is recreatable, so a link-only log keeps
  // the one-tap Undo and the Removed line names the link instead of a confirm asking first.
  it('the card’s Undo takes the link that landed on the log on one tap, and the Removed line names it', async () => {
    holdLogItNow({ petId: 'p1', address: DRIVE });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      const tree = render(<><LogScreen /><NamedCompletionCard /></>);
      fireEvent.press(tree.getByText('Log vomit'));
      await waitFor(() => expect(useMomentStore.getState().visible).toBe(true));
      expect(mockAddEventLink).toHaveBeenCalledWith({ eventId: 'ev-1', address: DRIVE });
      await act(async () => { fireEvent.press(tree.getByLabelText('Undo — remove this log')); });
      expect(alert).not.toHaveBeenCalled();
      expect(mockReverse).toHaveBeenCalledTimes(1);
      tree.getByText(/\. Its link went with it\.$/);
    } finally {
      alert.mockRestore();
      act(() => { useMomentStore.getState().hide(); });
    }
  });

  it('a hold for another pet adds nothing to this pet’s log, and says so', async () => {
    jest.useFakeTimers();
    try {
      holdLogItNow({ petId: 'p2', address: DRIVE });
      useSnackbarStore.setState({ visible: false, payload: null });
      const { getByText } = render(<LogScreen />);
      fireEvent.press(getByText('Log vomit'));
      await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
      expect(mockAddEventLink).not.toHaveBeenCalled();
      act(() => { jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS); });
      expect(useSnackbarStore.getState().payload?.message).toBe(LOG_IT_NOW_NOT_ADDED);
    } finally {
      act(() => { useSnackbarStore.getState().hide(); });
      jest.useRealTimers();
    }
  });

  it('leaving without logging adds nothing, and says so once', async () => {
    jest.useFakeTimers();
    try {
      holdLogItNow({ petId: 'p1', address: DRIVE });
      useSnackbarStore.setState({ visible: false, payload: null });
      // Counted off the store, never a spy on its state: zustand copies a spied `show` into
      // every later state, and the restore reaches only the old one.
      let shown = 0;
      const off = useSnackbarStore.subscribe((st, prev) => { if (st.visible && !prev.visible) shown++; });
      const v = render(<LogScreen />);
      v.unmount();
      act(() => { jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS); });
      off();
      expect(shown).toBe(1);
      expect(useSnackbarStore.getState().payload?.message).toBe(LOG_IT_NOW_NOT_ADDED);
      expect(mockAddEventLink).not.toHaveBeenCalled();
    } finally {
      act(() => { useSnackbarStore.getState().hide(); });
      jest.useRealTimers();
    }
  });

  it('the leave line waits only for the modal when nothing was logged, never the card’s 5.3 s', async () => {
    jest.useFakeTimers();
    try {
      holdLogItNow({ petId: 'p1', address: DRIVE });
      useSnackbarStore.setState({ visible: false, payload: null });
      const v = render(<LogScreen />);
      v.unmount();
      // The leave check is a setTimeout(0), which Node runs at 1 ms.
      act(() => { jest.advanceTimersByTime(1); });
      act(() => { jest.advanceTimersByTime(LOG_IT_NOW_AFTER_MODAL_MS - 10); });
      expect(useSnackbarStore.getState().visible).toBe(false);
      // Within a few ms of the modal's wait, and far inside the card's 5.3 s.
      act(() => { jest.advanceTimersByTime(20); });
      expect(useSnackbarStore.getState().payload?.message).toBe(LOG_IT_NOW_NOT_ADDED);
    } finally {
      act(() => { useSnackbarStore.getState().hide(); });
      jest.useRealTimers();
    }
  });

  it('a stale hold: the vomit is logged, nothing is attached, and the line comes after its card', async () => {
    jest.useFakeTimers();
    try {
      holdLogItNow({ petId: 'p1', address: DRIVE }, Date.now() - LOG_IT_NOW_HOLD_MS - 1);
      useSnackbarStore.setState({ visible: false, payload: null });
      const v = render(<LogScreen />);
      // Nothing said as the modal opens.
      act(() => { jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS); });
      expect(useSnackbarStore.getState().payload).toBeNull();
      fireEvent.press(v.getByText('Log vomit'));
      await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
      expect(mockInsertSimpleEvent).toHaveBeenCalledTimes(1);
      expect(mockAddEventLink).not.toHaveBeenCalled();
      v.unmount();
      act(() => { jest.advanceTimersByTime(1 + LOG_IT_NOW_AFTER_MODAL_MS + 20); });
      expect(useSnackbarStore.getState().visible).toBe(false);
      act(() => { jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS - LOG_IT_NOW_AFTER_MODAL_MS); });
      expect(useSnackbarStore.getState().payload?.message).toBe(LOG_IT_NOW_NOT_ADDED);
    } finally {
      act(() => { useSnackbarStore.getState().hide(); });
      act(() => { useMomentStore.getState().hide(); });
      jest.useRealTimers();
    }
  });

  it('an open with no hold says nothing on leaving (the flag-off and every other door)', async () => {
    jest.useFakeTimers();
    try {
      useSnackbarStore.setState({ visible: false, payload: null });
      const v = render(<LogScreen />);
      v.unmount();
      act(() => { jest.advanceTimersByTime(LOG_IT_NOW_TOAST_AFTER_MS + 1000); });
      expect(useSnackbarStore.getState().payload).toBeNull();
      expect(mockAddEventLink).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('/log — the note box says where the note goes (CUL-3334)', () => {
  it.each([
    ['vomit', 'Printed on the vet report.'],
    ['stool_normal', 'May be printed on the vet report, with a photo.'],
    ['other', 'Not printed on the vet report.'],
    ['weight_check', 'Not printed on the vet report.'],
  ])('%s', (type, cue) => {
    mockTypeParam = type;
    const { getAllByText } = render(<LogScreen />);
    expect(getAllByText(/printed on the vet report/i).map((n) => n.props.children)).toEqual([cue]);
  });
});
