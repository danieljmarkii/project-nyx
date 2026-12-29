// CUL-3266: a meal's trial heads-up line is counted as said (its once-per-food ledger spent)
// only once it sits clear of the Snackbar's band. A message raised elsewhere (an Undo, a Link
// copied) can still be in its dwell when the record opens; a line under it is not seen, and
// spending it there softens a diet-trial warning to nothing.
//
// Driven through the real record screen and the real `TrialHeadsUpLine` on a short phone (a
// 667pt window), the line seated at rest inside the band and inside the frame: without the
// band's inset it would read as wholly in view and spend where the message covers it. The
// window is modelled as in `linksToastReveal.test.tsx`: `measureNodeInWindow` answers from a
// layout table shifted by the scroll the screen asked for. The band's top comes from the
// shipped `snackbarBandInset` and `TAB_HEIGHT`, never retyped.

const WINDOW_H = 667;
const FRAME = { top: 100, bottom: WINDOW_H };
// Where the scroll frame ends: the window's foot, or above Record's pinned bar (CUL-3332).
let mockFrameBottom = WINDOW_H;
let mockRecordOn = false;
jest.mock('../../hooks/useAppConfig', () => ({
  ...jest.requireActual('../../hooks/useAppConfig'),
  useAllowlistFlag: (key: string) => key === 'record' && mockRecordOn,
}));
// Pinned whatever the window: when it pins is `EntryPager.test.tsx`'s question.
jest.mock('../../components/record/EntryPager', () => ({
  ...jest.requireActual('../../components/record/EntryPager'),
  pagerPins: () => true,
}));
jest.mock('../../lib/recordNeighbours', () => ({
  readEntryWalk: jest.fn().mockResolvedValue({ earlier: { id: 'e0', day: '2026-09-01' }, later: null, position: { at: 2, of: 2 }, view: null }),
  readAroundIt: jest.fn().mockResolvedValue(null),
}));
const LINE_H = 80;
// The line's height in the modelled window; CUL-3271's cases make it taller than the band leaves.
let mockLineH = LINE_H;
// Window y at scroll 0. Set below once the band's top is known (inside it, above the foot).
let mockLineTopAtRest = 0;
let mockScrolled = 0;
// Run once, just before the line's first measure (CUL-3278: a card gone before it).
let mockBeforeFirstLineMeasure: (() => void) | null = null;
const mockMeasure = jest.fn((n: { props?: { testID?: string } } | null, cb: (r: unknown) => void) => {
  if (n?.props?.testID === 'trial-heads-up-line') {
    const before = mockBeforeFirstLineMeasure;
    mockBeforeFirstLineMeasure = null;
    before?.();
    cb({ x: 0, y: mockLineTopAtRest - mockScrolled, width: 390, height: mockLineH });
    return;
  }
  cb({ x: 0, y: FRAME.top, width: 390, height: mockFrameBottom - FRAME.top });
});
jest.mock('../../lib/measureNode', () => ({
  measureNodeInWindow: (n: never, cb: (r: unknown) => void) => mockMeasure(n, cb),
}));

// The ledger's seams. The spend records where the line sat and whether a message was up at
// that moment, which is the whole question this file asks.
type Spend = { top: number; bottom: number; messageUp: boolean };
const mockSpends: Spend[] = [];
jest.mock('../../lib/trialContaminant', () => ({
  ...jest.requireActual('../../lib/trialContaminant'),
  hasFlaggedFoodInTrial: jest.fn().mockResolvedValue(false),
  isMealInRunningTrial: jest.fn().mockResolvedValue(true),
  noteTrialFlagShown: jest.fn(() => {
    const { useSnackbarStore: snack } = require('../../store/snackbarStore');
    mockSpends.push({
      top: mockLineTopAtRest - mockScrolled,
      bottom: mockLineTopAtRest - mockScrolled + mockLineH,
      messageUp: snack.getState().visible,
    });
    return Promise.resolve();
  }),
}));
const mockGetMeal = jest.fn();

// The sheets present through a Modal; render their content in place.
jest.mock('../../components/motion/RisingSheet', () => {
  const { View } = require('react-native');
  return {
    RisingSheet: ({ children, testID }: { children: unknown; testID?: string }) => <View testID={testID}>{children}</View>,
    SheetPresence: ({ children }: { children: unknown }) => children ?? null,
  };
});

const mockAdd = jest.fn();
jest.mock('../../lib/eventLinks', () => ({
  addEventLink: (...a: unknown[]) => mockAdd(...a),
  removeEventLink: jest.fn(), undoRemoveEventLink: jest.fn(), updateEventLink: jest.fn(),
}));
jest.mock('../../lib/linkPreviewRun', () => ({
  startLinkRead: (address: string) => ({ address, epoch: 0, result: new Promise(() => undefined) }),
  applyLinkRead: () => new Promise(() => undefined),
  cachedThumbnailFor: () => null,
  dropCachedThumbnail: jest.fn(),
}));

jest.mock('expo-image-picker', () => ({ launchCameraAsync: jest.fn(), launchImageLibraryAsync: jest.fn(), requestCameraPermissionsAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({
  File: class { exists = true; constructor(_u: string) {} },
  Directory: class { exists = false; list() { return []; } },
}));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/storage', () => ({
  uploadPhoto: jest.fn(), getSignedUrl: jest.fn().mockResolvedValue(null), compressForUpload: jest.fn(),
  persistCapture: jest.fn(), MAX_EDGE_PX: 1600,
}));
jest.mock('../../lib/attachments', () => ({ detachEventAttachment: jest.fn(), detachOtherEventAttachments: jest.fn() }));
jest.mock('../../lib/sync', () => ({ syncPendingMeals: jest.fn(), syncPendingMedicationAdministrations: jest.fn(), syncPendingEventLinks: jest.fn() }));
jest.mock('../../lib/undoLog', () => ({ reverseLoggedEvent: jest.fn() }));
jest.mock('../../lib/analysis', () => ({
  triggerVomitAnalysis: jest.fn(), triggerStoolAnalysis: jest.fn(),
  claimAnalysisChain: jest.fn(() => ({ settle: jest.fn() })),
  awaitAnalysisChain: jest.fn(() => Promise.resolve(false)),
}));
jest.mock('../../lib/haptics', () => ({ destructiveConfirm: jest.fn(), commitRoutine: jest.fn() }));
jest.mock('../../components/event/VomitAnalysisSection', () => ({ VomitAnalysisSection: () => null }));
jest.mock('../../components/event/StoolAnalysisSection', () => ({ StoolAnalysisSection: () => null }));
jest.mock('../../lib/signal', () => ({ triggerSignalRegenDebounced: jest.fn() }));
jest.mock('../../lib/mealBowls', () => ({
  ...jest.requireActual('../../lib/mealBowls'),
  loadMealBowls: jest.fn().mockResolvedValue(null),
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, SafeAreaInsetsContext: require('react').createContext(null), useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('expo-router', () => {
  const react = require('react');
  return {
    router: { push: jest.fn(), back: jest.fn(), canGoBack: () => true },
    useLocalSearchParams: () => ({ id: 'evt-1' }),
    useFocusEffect: (cb: () => void | (() => void)) => react.useEffect(() => cb(), [cb]),
    useIsFocused: () => true,
  };
});

// The feature's own seams, each a fixture that would answer.
jest.mock('expo-clipboard', () => ({
  hasUrlAsync: jest.fn().mockResolvedValue(true),
  hasStringAsync: jest.fn().mockResolvedValue(true),
  getStringAsync: jest.fn().mockResolvedValue('https://drive.google.com/file/d/x/view'),
  getUrlAsync: jest.fn().mockResolvedValue('https://drive.google.com/file/d/x/view'),
  setStringAsync: jest.fn().mockResolvedValue(true),
  addClipboardListener: jest.fn(() => ({ remove: jest.fn() })),
  isPasteButtonAvailable: true,
  ClipboardPasteButton: () => null,
}));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
const mockReadLive = jest.fn();
jest.mock('../../lib/liveClips', () => ({ readLiveEventLinks: (...a: unknown[]) => mockReadLive(...a) }));

// PR-14's seams (CUL-3223): the clip's file check, this install's holder id, free space and the
// Photos picker, each a fixture that would answer (a clip held here, an id in the keychain).
const mockFilesHere = jest.fn((_id: string) => ({ video: 'file:///doc/clips/c1.mp4', thumb: 'file:///doc/clips/c1.jpg' }));
const mockReadHolder = jest.fn(() => Promise.resolve('8ba2548d-25b7-4761-9f93-1720ca5a73ad'));
jest.mock('../../lib/clipWhere', () => ({
  ...jest.requireActual('../../lib/clipWhere'),
  clipFilesHere: (id: string) => mockFilesHere(id),
  readThisHolderId: () => mockReadHolder(),
}));
const mockSpace = jest.fn(() => false);
const mockPick = jest.fn();
jest.mock('../../lib/phoneClips', () => ({
  clipSpaceIsLow: () => mockSpace(),
  pickPhoneClip: (...a: unknown[]) => mockPick(...a),
  savePhoneClip: jest.fn(), removePhoneClip: jest.fn(), discardRemovedPhoneClip: jest.fn(),
  restoreRemovedPhoneClip: jest.fn(), clipFile: jest.fn(), clipThumbFile: jest.fn(), existingHolderIdFor: jest.fn(),
  PhoneClipError: class extends Error {},
}));

const mockGetEventById = jest.fn();
jest.mock('../../lib/db', () => ({
  getDb: () => ({ getAllAsync: jest.fn().mockResolvedValue([]), getFirstAsync: jest.fn().mockResolvedValue(null), runAsync: jest.fn() }),
  getEventById: (...a: unknown[]) => mockGetEventById(...a),
  getEventAttachment: jest.fn().mockResolvedValue(null),
  getEventAttachments: jest.fn().mockResolvedValue([]),
  getEventSource: jest.fn().mockResolvedValue('now'),
  getMealForEvent: (...a: unknown[]) => mockGetMeal(...a),
  getDoseForEvent: jest.fn().mockResolvedValue(null),
  getDoubleDoseFlag: jest.fn().mockResolvedValue(null),
  updateMealIntake: jest.fn(), updateDoseAdherence: jest.fn(), updateDoseHowGiven: jest.fn(),
}));
jest.mock('../../store/eventStore', () => {
  const state = { removeFromToday: jest.fn() };
  return { useEventStore: Object.assign(() => state, { getState: () => state }) };
});
jest.mock('../../store/petStore', () => {
  const state = { pets: [{ id: 'pet-A', name: 'Biscuit' }], activePet: { id: 'pet-A', name: 'Biscuit' } };
  return {
    usePetStore: Object.assign(() => state, { getState: () => state }),
    resolveRecordPetName: () => 'Biscuit',
  };
});


import { act, fireEvent, render, waitFor, type RenderResult } from '@testing-library/react-native';
import { AccessibilityInfo, PixelRatio, ScrollView } from 'react-native';
import { TAB_HEIGHT } from '../../components/nav/NyxTabBar';
import { snackbarBandInset } from '../../lib/revealInScroll';
import { theme } from '../../constants/theme';
import { useSnackbarStore } from '../../store/snackbarStore';
import { useMomentStore } from '../../store/momentStore';
import { useKeepMissNoticeStore } from '../../store/keepMissNoticeStore';
import { useMealScreenFlagStore } from '../../store/mealScreenFlagStore';
import type { LogTimeTrialFlag } from '../../lib/trialContaminant';
import EventDetailScreen from './[id]';

const BAND_INSET = snackbarBandInset({ seat: null, tabHeight: TAB_HEIGHT, fontScale: PixelRatio.getFontScale() });
const BAND_TOP = WINDOW_H - BAND_INSET;
// Inside the band, wholly inside the frame.
const LINE_TOP_AT_REST = BAND_TOP + 20;

const FLAG: LogTimeTrialFlag = {
  kind: 'off_diet_protein',
  trialId: 'trial-1',
  foodId: 'chicken',
  proteins: ['chicken'],
  trialProteins: ['rabbit'],
  bowl: { foodLabel: 'Chicken Pâté', pastTarget: false },
};

const mealRow = {
  id: 'evt-1', pet_id: 'pet-A', event_type: 'meal',
  occurred_at: new Date(2026, 8, 5, 8, 0).toISOString(),
  occurred_at_confidence: 'witnessed', occurred_at_earliest: null, occurred_at_latest: null,
  severity: null, notes: null, source: 'manual', deleted_at: null, weight_kg: null,
  created_at: '', updated_at: '', food_item_id: 'chicken', quantity: null, intake_rating: null,
  food_brand: 'Acme', food_product_name: 'Chicken Pâté', food_type: 'meal', food_format: null,
  medication_item_id: null, adherence: null, how_given: null, paired_event_id: null,
  paired_vehicle_intake: null, paired_food_name: null,
  drug_generic_name: null, drug_brand_name: null,
  paired_dose_count: 0, paired_dose_event_id: null, paired_dose_drug_name: null,
  look_outcome: null, look_words: null, look_note: null,
};

// Run on each scroll the screen asks for (CUL-3271: a message that rises and falls in the settle).
let mockOnScrollTo: (() => void) | null = null;

/** The scroll the screen asks for moves the modelled window. */
function trackScroll(v: RenderResult): void {
  const scroll = v.UNSAFE_getByType(ScrollView).instance as { scrollTo: (o: { y: number }) => void };
  scroll.scrollTo = (o: { y: number }) => {
    mockScrolled = o.y;
    mockOnScrollTo?.();
    v.UNSAFE_getByType(ScrollView).props.onScroll?.({ nativeEvent: { contentOffset: { x: 0, y: o.y } } });
  };
}

async function openRecord(): Promise<RenderResult> {
  const v = render(<EventDetailScreen />);
  await waitFor(() => expect(v.UNSAFE_getByType(ScrollView)).toBeTruthy());
  // The modelled scroll is wired before the heads-up waits for this screen, so the line's
  // reveal can only move the window through it.
  trackScroll(v);
  act(() => {
    useMealScreenFlagStore.getState().put('evt-1', { flag: FLAG, food: null, origin: 'edit' });
  });
  await waitFor(() => expect(v.getByTestId('trial-heads-up-line')).toBeTruthy());
  return v;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSpends.length = 0;
  mockScrolled = 0;
  mockFrameBottom = WINDOW_H;
  mockRecordOn = false;
  mockLineTopAtRest = LINE_TOP_AT_REST;
  mockLineH = LINE_H;
  mockOnScrollTo = null;
  mockBeforeFirstLineMeasure = null;
  mockGetEventById.mockResolvedValue(mealRow);
  mockGetMeal.mockResolvedValue(mealRow);
  mockReadLive.mockResolvedValue([]);
  useSnackbarStore.setState({ visible: false, payload: null });
  useMomentStore.setState({ visible: false, payload: null, incoming: null });
  useKeepMissNoticeStore.setState({ up: false });
  useMealScreenFlagStore.getState().reset();
});

it('the fixture is the failure: at rest the line is wholly in the frame and inside the band', () => {
  expect(LINE_TOP_AT_REST).toBeGreaterThan(BAND_TOP);
  expect(LINE_TOP_AT_REST + LINE_H).toBeLessThanOrEqual(FRAME.bottom);
});

describe('the trial heads-up line is spent only clear of the bottom message (CUL-3266)', () => {
  it('a message in its dwell when the record opens: the line rises clear of it before it is spent', async () => {
    useSnackbarStore.setState({ visible: true, payload: { message: 'Removed.' } as never });
    await openRecord();
    await waitFor(() => expect(mockSpends).toHaveLength(1), { timeout: 3000 });
    const [spend] = mockSpends;
    expect(spend.messageUp).toBe(true);
    // Spent where the owner can read it: wholly above the band, still under the header.
    expect(spend.bottom).toBeLessThanOrEqual(BAND_TOP);
    expect(spend.top).toBeGreaterThanOrEqual(FRAME.top);
  });

  it('no message up: the line is still revealed clear of the band and spent, once', async () => {
    await openRecord();
    await waitFor(() => expect(mockSpends).toHaveLength(1), { timeout: 3000 });
    const [spend] = mockSpends;
    expect(spend.messageUp).toBe(false);
    // Clear of the band even with nothing up: a message can rise during the settle.
    expect(spend.bottom).toBeLessThanOrEqual(BAND_TOP);
    expect(spend.top).toBeGreaterThanOrEqual(FRAME.top);
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    expect(mockSpends).toHaveLength(1);
  });
});

// CUL-3271: on a small phone at large text the line can be taller than the room the band leaves
// above it. It can never clear the band, so it is judged against the whole frame, and seen only
// while no message is up. The room comes from the shipped inset and margin, never retyped.
describe('a heads-up line too tall to clear the band (CUL-3271)', () => {
  const MARGIN = theme.space2; // the screen's REVEAL_MARGIN
  const ROOM_ABOVE_BAND = BAND_TOP - FRAME.top;
  // Taller than the room above the band leaves (with its margin), short enough for the frame.
  const TALL_H = ROOM_ABOVE_BAND;
  // Below the fold at rest, so the screen must scroll it in.
  const TALL_TOP_AT_REST = WINDOW_H + 40;

  beforeEach(() => {
    mockLineH = TALL_H;
    mockLineTopAtRest = TALL_TOP_AT_REST;
  });

  it('the fixture is the failure: too tall for the room above the band, not for the frame', () => {
    expect(TALL_H + MARGIN).toBeGreaterThan(ROOM_ABOVE_BAND);
    expect(TALL_H + MARGIN).toBeLessThanOrEqual(FRAME.bottom - FRAME.top);
  });

  it('no message up: revealed wholly in the frame, spent once and announced', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await openRecord();
    await waitFor(() => expect(mockSpends).toHaveLength(1), { timeout: 3000 });
    const [spend] = mockSpends;
    expect(spend.messageUp).toBe(false);
    expect(spend.top).toBeGreaterThanOrEqual(FRAME.top);
    expect(spend.bottom).toBeLessThanOrEqual(FRAME.bottom);
    // It reaches into the band: the fallback, not a clear-of-band spend.
    expect(spend.bottom).toBeGreaterThan(BAND_TOP);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce.mock.calls[0][0]).toContain('Chicken');
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)); });
    expect(mockSpends).toHaveLength(1);
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('a message up: the line is not spent and not announced', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    useSnackbarStore.setState({ visible: true, payload: { message: 'Removed.' } as never });
    await openRecord();
    // It was asked to show: the screen scrolled it in.
    await waitFor(() => expect(mockScrolled).toBeGreaterThan(0), { timeout: 3000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(mockSpends).toHaveLength(0);
    expect(announce).not.toHaveBeenCalled();
  });

  it('a completion card up over the foot (the Snackbar yielding to it): unspent, unannounced', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    // Another meal's card in its dwell when this record opens (frame 7d's path); the Snackbar
    // holds its own line for it, so the bar reads as down.
    useMomentStore.setState({ visible: true, payload: { kind: 'meal', eventId: 'evt-other' } as never, incoming: null });
    await openRecord();
    await waitFor(() => expect(mockScrolled).toBeGreaterThan(0), { timeout: 3000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(useSnackbarStore.getState().visible).toBe(false);
    expect(mockSpends).toHaveLength(0);
    expect(announce).not.toHaveBeenCalled();
  });

  it('a card about to rise (incoming) inside the settle still leaves it unspent', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    mockOnScrollTo = () => {
      useMomentStore.setState({ incoming: { kind: 'meal', eventId: 'evt-other' } as never });
      useMomentStore.setState({ incoming: null });
    };
    await openRecord();
    await waitFor(() => expect(mockScrolled).toBeGreaterThan(0), { timeout: 3000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(mockSpends).toHaveLength(0);
    expect(announce).not.toHaveBeenCalled();
  });

  it('a message that rises and falls inside the settle still leaves it unspent', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    mockOnScrollTo = () => {
      useSnackbarStore.setState({ visible: true });
      useSnackbarStore.setState({ visible: false });
    };
    await openRecord();
    await waitFor(() => expect(mockScrolled).toBeGreaterThan(0), { timeout: 3000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(mockSpends).toHaveLength(0);
    expect(announce).not.toHaveBeenCalled();
  });
});

// CUL-3278: a meal, medication or named completion card rises at the Snackbar's seat and is
// taller than its band, and while one is up the Snackbar yields and reads as down. So a line
// that fits above the band is spent only if no card was in the berth (shown or incoming) from
// the first measure through the settle. The line is the fit fixture: inside the band at rest.
describe('a heads-up line that fits above the band, under a completion card (CUL-3278)', () => {
  const CARD = { kind: 'meal', eventId: 'evt-other' } as never;

  it('a card up when the record opens (frame 7d): revealed clear of the band, not spent, not announced', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    useMomentStore.setState({ visible: true, payload: CARD, incoming: null });
    await openRecord();
    // It was asked to show: the screen scrolled it clear of the band.
    await waitFor(() => expect(mockScrolled).toBeGreaterThan(0), { timeout: 3000 });
    expect(LINE_TOP_AT_REST - mockScrolled + LINE_H).toBeLessThanOrEqual(BAND_TOP);
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(useSnackbarStore.getState().visible).toBe(false);
    expect(mockSpends).toHaveLength(0);
    expect(announce).not.toHaveBeenCalled();
  });

  it('a card that rises and falls inside the settle still leaves it unspent', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    mockOnScrollTo = () => {
      useMomentStore.setState({ incoming: CARD });
      useMomentStore.setState({ incoming: null });
    };
    await openRecord();
    await waitFor(() => expect(mockScrolled).toBeGreaterThan(0), { timeout: 3000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(mockSpends).toHaveLength(0);
    expect(announce).not.toHaveBeenCalled();
  });

  it('a card gone before the first measure: spent once, clear of the band, announced once', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    useMomentStore.setState({ visible: true, payload: CARD, incoming: null });
    mockBeforeFirstLineMeasure = () => useMomentStore.setState({ visible: false, payload: null, incoming: null });
    await openRecord();
    await waitFor(() => expect(mockSpends).toHaveLength(1), { timeout: 3000 });
    expect(mockSpends[0].bottom).toBeLessThanOrEqual(BAND_TOP);
    expect(mockSpends[0].top).toBeGreaterThanOrEqual(FRAME.top);
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)); });
    expect(mockSpends).toHaveLength(1);
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('no card, a message up: today\'s fit path, spent once clear of the band', async () => {
    useSnackbarStore.setState({ visible: true, payload: { message: 'Removed.' } as never });
    await openRecord();
    await waitFor(() => expect(mockSpends).toHaveLength(1), { timeout: 3000 });
    expect(mockSpends[0].messageUp).toBe(true);
    expect(mockSpends[0].bottom).toBeLessThanOrEqual(BAND_TOP);
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)); });
    expect(mockSpends).toHaveLength(1);
  });
});

// CUL-3281: the keep-miss notice (a root Modal, its card at the foot over a scrim) rises when a
// drain on a foreground reconnect finds a report copy that was not kept. Up at any moment from
// the first measure through the settle, it covers the line on either path, so the line is left
// unspent (the loud way) and warned again on the next open.
describe('the keep-miss notice over the heads-up line (CUL-3281)', () => {
  const noticeRisesAndFalls = () => {
    useKeepMissNoticeStore.getState().setUp(true);
    useKeepMissNoticeStore.getState().setUp(false);
  };

  it('fit line: the notice rising and falling inside the settle leaves it unspent, unannounced', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    mockOnScrollTo = noticeRisesAndFalls;
    await openRecord();
    await waitFor(() => expect(mockScrolled).toBeGreaterThan(0), { timeout: 3000 });
    // Revealed clear of the band, so only the notice can keep it unspent.
    expect(LINE_TOP_AT_REST - mockScrolled + LINE_H).toBeLessThanOrEqual(BAND_TOP);
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(mockSpends).toHaveLength(0);
    expect(announce).not.toHaveBeenCalled();
  });

  it('fit line: the notice up when the record opens leaves it unspent', async () => {
    useKeepMissNoticeStore.getState().setUp(true);
    await openRecord();
    await waitFor(() => expect(mockScrolled).toBeGreaterThan(0), { timeout: 3000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(mockSpends).toHaveLength(0);
  });

  it('fit line: the notice gone before the first measure: spent once, clear of the band', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    useKeepMissNoticeStore.getState().setUp(true);
    mockBeforeFirstLineMeasure = () => useKeepMissNoticeStore.getState().setUp(false);
    await openRecord();
    await waitFor(() => expect(mockSpends).toHaveLength(1), { timeout: 3000 });
    expect(mockSpends[0].bottom).toBeLessThanOrEqual(BAND_TOP);
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)); });
    expect(mockSpends).toHaveLength(1);
    expect(announce).toHaveBeenCalledTimes(1);
  });

  describe('a line too tall to clear the band', () => {
    beforeEach(() => {
      mockLineH = BAND_TOP - FRAME.top;
      mockLineTopAtRest = WINDOW_H + 40;
    });

    it('the notice rising and falling inside the settle leaves it unspent, unannounced', async () => {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
      mockOnScrollTo = noticeRisesAndFalls;
      await openRecord();
      await waitFor(() => expect(mockScrolled).toBeGreaterThan(0), { timeout: 3000 });
      await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
      expect(mockSpends).toHaveLength(0);
      expect(announce).not.toHaveBeenCalled();
    });

    it('the notice gone before the first measure: spent once, reaching into the band', async () => {
      useKeepMissNoticeStore.getState().setUp(true);
      mockBeforeFirstLineMeasure = () => useKeepMissNoticeStore.getState().setUp(false);
      await openRecord();
      await waitFor(() => expect(mockSpends).toHaveLength(1), { timeout: 3000 });
      expect(mockSpends[0].bottom).toBeGreaterThan(BAND_TOP);
      expect(mockSpends[0].bottom).toBeLessThanOrEqual(FRAME.bottom);
      await act(async () => { await new Promise((r) => setTimeout(r, 1200)); });
      expect(mockSpends).toHaveLength(1);
    });
  });

  it('unspent under the notice, warned again on the next open with no notice: spent once', async () => {
    mockOnScrollTo = noticeRisesAndFalls;
    const first = await openRecord();
    await waitFor(() => expect(mockScrolled).toBeGreaterThan(0), { timeout: 3000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(mockSpends).toHaveLength(0);
    first.unmount();
    mockOnScrollTo = null;
    mockScrolled = 0;
    await openRecord();
    await waitFor(() => expect(mockSpends).toHaveLength(1), { timeout: 3000 });
    await act(async () => { await new Promise((r) => setTimeout(r, 1200)); });
    expect(mockSpends).toHaveLength(1);
  });
});

// CUL-3332: Record pins a bar under the scroll frame. The band is measured from the window's
// foot, so the bar's share of it is not over the frame; and the bar's height must go when it does.
describe('the band over Record’s pinned bar (CUL-3332)', () => {
  const BAR = 82;
  /** The record open with the bar laid out, before any heads-up waits for it. */
  async function openWithBar(): Promise<RenderResult> {
    mockRecordOn = true;
    mockFrameBottom = WINDOW_H - BAR;
    const v = render(<EventDetailScreen />);
    fireEvent(await v.findByTestId('entry-pager'), 'layout', { nativeEvent: { layout: { height: BAR } } });
    trackScroll(v);
    return v;
  }
  const warn = () => act(() => {
    useMealScreenFlagStore.getState().put('evt-1', { flag: FLAG, food: null, origin: 'edit' });
  });

  it('a line already clear of the message is spent where it sits: the bar is not counted twice', async () => {
    mockLineTopAtRest = BAND_TOP - theme.space2 - LINE_H;
    useSnackbarStore.setState({ visible: true, payload: { message: 'Removed.' } as never });
    await openWithBar();
    warn();
    await waitFor(() => expect(mockSpends).toHaveLength(1), { timeout: 3000 });
    expect(mockScrolled).toBe(0);
  });

  it('a line under the message is brought clear of it before it is spent', async () => {
    useSnackbarStore.setState({ visible: true, payload: { message: 'Removed.' } as never });
    await openWithBar();
    warn();
    await waitFor(() => expect(mockSpends).toHaveLength(1), { timeout: 3000 });
    expect(mockSpends[0].bottom).toBeLessThanOrEqual(BAND_TOP);
  });

  it('the switch turned off with the record open: the bar’s height goes with it', async () => {
    mockLineTopAtRest = BAND_TOP + 1;
    const v = await openWithBar();
    mockRecordOn = false;
    mockFrameBottom = WINDOW_H;
    v.rerender(<EventDetailScreen />);
    expect(v.queryByTestId('entry-pager')).toBeNull();
    useSnackbarStore.setState({ visible: true, payload: { message: 'Removed.' } as never });
    warn();
    await waitFor(() => expect(mockSpends).toHaveLength(1), { timeout: 3000 });
    expect(mockSpends[0].bottom).toBeLessThanOrEqual(BAND_TOP);
  });
});
