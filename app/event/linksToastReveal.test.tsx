// CUL-3243 (spec docs/nyx-links-requirements.md §2.3, GAP-3): the record's add and Copy link
// messages never land over a read, a band or the vet line. Both instances are driven through the
// real record screen on a short phone (a 667pt window) with the links section's door at the very
// foot of the viewport: the read and its call line sit just above the section, inside where the
// Snackbar's band will float. The message may rise only once the record has scrolled the card,
// and with it the call line, clear of the band.
//
// The window is modelled, not assumed: `measureNodeInWindow` answers from a layout table shifted
// by the scroll the screen asked for, so the screen's own reveal moves the nodes it measures. The
// band's top is derived from the shipped `snackbarBandInset` and `TAB_HEIGHT`, never retyped.
//
// Harness: `linksFlagOff.test.tsx`'s, the screen's module graph mocked whole.

const WINDOW_H = 667;
// The record's scroll frame: under the header, to the window's foot (the screen's
// SafeAreaView takes the top edge only).
const FRAME = { top: 100, bottom: WINDOW_H };
// Content y (scroll 0 is window y = FRAME.top + content y). The door's foot is the window's.
const DOOR_H = 44;
const CARD_H = 72;
const CARD_BOTTOM_AT_REST = WINDOW_H - DOOR_H;
// The read's call line: just above the section, inside the band at rest.
const CALL_LINE_AT_REST = { top: CARD_BOTTOM_AT_REST - CARD_H - 120, bottom: CARD_BOTTOM_AT_REST - CARD_H - 80 };

let mockScrolled = 0;
// Height that landed ABOVE the card after the reveal (a hero photo resolving, a read landing).
let mockGrowth = 0;
const mockMeasure = jest.fn((n: { props?: { testID?: string } } | null, cb: (r: unknown) => void) => {
  const id = n?.props?.testID;
  if (id && id.startsWith('links-card-')) {
    cb({ x: 0, y: CARD_BOTTOM_AT_REST - CARD_H + mockGrowth - mockScrolled, width: 390, height: CARD_H });
    return;
  }
  // The scroll frame (the only other node the screen measures here).
  cb({ x: 0, y: FRAME.top, width: 390, height: FRAME.bottom - FRAME.top });
});
jest.mock('../../lib/measureNode', () => ({
  measureNodeInWindow: (n: never, cb: (r: unknown) => void) => mockMeasure(n, cb),
}));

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
// The meal's own neighbours, not under test here; both arms render them identically.
jest.mock('../../components/event/TrialHeadsUpLine', () => ({ TrialHeadsUpLine: () => null }));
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

let mockFlag = false;
jest.mock('../../hooks/useLinksOn', () => ({ useLinksOn: () => mockFlag }));

const mockGetEventById = jest.fn();
jest.mock('../../lib/db', () => ({
  getDb: () => ({ getAllAsync: jest.fn().mockResolvedValue([]), getFirstAsync: jest.fn().mockResolvedValue(null), runAsync: jest.fn() }),
  getEventById: (...a: unknown[]) => mockGetEventById(...a),
  getEventAttachment: jest.fn().mockResolvedValue(null),
  getEventAttachments: jest.fn().mockResolvedValue([]),
  getEventSource: jest.fn().mockResolvedValue('now'),
  getMealForEvent: jest.fn().mockResolvedValue(null),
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
import { PixelRatio, ScrollView } from 'react-native';
import { TAB_HEIGHT } from '../../components/nav/NyxTabBar';
import { theme } from '../../constants/theme';
import { snackbarBandInset } from '../../lib/revealInScroll';
import { useSnackbarStore } from '../../store/snackbarStore';
import EventDetailScreen from './[id]';

const BAND_INSET = snackbarBandInset({ seat: null, tabHeight: TAB_HEIGHT, fontScale: PixelRatio.getFontScale() });
const BAND_TOP = WINDOW_H - BAND_INSET;

const baseRow = {
  id: 'evt-1', pet_id: 'pet-A', event_type: 'vomit',
  occurred_at: new Date(2026, 8, 5, 2, 14).toISOString(),
  occurred_at_confidence: 'witnessed', occurred_at_earliest: null, occurred_at_latest: null,
  severity: null, notes: null, source: 'manual', deleted_at: null, weight_kg: null,
  created_at: '', updated_at: '', food_item_id: null, quantity: null, intake_rating: null,
  food_brand: null, food_product_name: null, food_type: null, food_format: null,
  medication_item_id: null, adherence: null, how_given: null, paired_event_id: null,
  paired_vehicle_intake: null, paired_food_name: null,
  drug_generic_name: null, drug_brand_name: null,
  paired_dose_count: 0, paired_dose_event_id: null, paired_dose_drug_name: null,
  look_outcome: null, look_words: null, look_note: null,
};

const DRIVE = 'https://drive.google.com/file/d/x/view';
function liveLink(id: string, hour: number) {
  return {
    id, event_id: 'evt-1', pet_id: 'pet-A', source: 'link', url: `${DRIVE}?${id}`, title: null, label: null,
    site_name: 'Google Drive', kind: 'unknown', preview_status: 'private', duration_s: null, device_kind: null,
    holder_id: null, local_uri: null, thumb_local_uri: null, created_at: new Date(2026, 8, 5, hour).toISOString(),
  };
}

/** The scroll the screen asks for moves the modelled window. */
function trackScroll(v: RenderResult): jest.Mock {
  const scroll = v.UNSAFE_getByType(ScrollView).instance as { scrollTo: (o: { y: number }) => void };
  // The platform reports a scroll back through onScroll, which is where the screen reads it.
  const spy = jest.fn((o: { y: number }) => {
    mockScrolled = o.y;
    v.UNSAFE_getByType(ScrollView).props.onScroll?.({ nativeEvent: { contentOffset: { x: 0, y: o.y } } });
  });
  scroll.scrollTo = spy;
  return spy;
}

function footRoom(v: RenderResult): number | undefined {
  const flat = [v.UNSAFE_getByType(ScrollView).props.contentContainerStyle].flat(Infinity)
    .filter(Boolean)
    .reduce((acc: Record<string, unknown>, s: Record<string, unknown>) => ({ ...acc, ...s }), {});
  return flat.paddingBottom as number | undefined;
}

/** Where a node at content position `rest` sits in the window now. */
function nowAt(rest: { top: number; bottom: number }) {
  return { top: rest.top + mockGrowth - mockScrolled, bottom: rest.bottom + mockGrowth - mockScrolled };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFlag = true;
  mockScrolled = 0;
  mockGrowth = 0;
  useSnackbarStore.setState({ visible: false, payload: null });
  mockGetEventById.mockResolvedValue(baseRow);
});

it('the fixture is the failure: at rest the card and the call line both sit inside the band', () => {
  expect(CARD_BOTTOM_AT_REST).toBeGreaterThan(BAND_TOP);
  expect(CALL_LINE_AT_REST.bottom).toBeGreaterThan(BAND_TOP);
  expect(CALL_LINE_AT_REST.top).toBeGreaterThan(FRAME.top);
});

describe('the record reveals the card, and the call line above it, before a message rises (CUL-3243)', () => {
  it('after Add: the new card and the call line clear the band, then the toast rises', async () => {
    mockReadLive.mockResolvedValue([]);
    mockAdd.mockResolvedValue('new-1');
    const v = render(<EventDetailScreen />);
    await waitFor(() => expect(v.getByTestId('links-paste-door')).toBeTruthy());
    const scrollTo = trackScroll(v);
    expect(footRoom(v)).toBe(theme.space5);

    fireEvent.press(v.getByTestId('links-paste-door'));
    await act(async () => { await Promise.resolve(); });
    fireEvent.changeText(v.getByTestId('link-add-field'), DRIVE);
    mockReadLive.mockResolvedValue([liveLink('new-1', 3)]);
    await act(async () => { fireEvent.press(v.getByTestId('link-add-confirm')); });

    // The card is drawn and the scroll is asked for before anything rises.
    await waitFor(() => expect(scrollTo).toHaveBeenCalled());
    expect(useSnackbarStore.getState().visible).toBe(false);
    // The record gained room under its last row, so the card at the foot could rise at all.
    expect(footRoom(v)).toBe(theme.space5 + BAND_INSET);

    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true), { timeout: 3000 });
    expect(useSnackbarStore.getState().payload?.message)
      .toBe('Added. At the vet, find it in History under With a video or link.');
    // When it rose: the card and the call line above it are above the band's top.
    const card = nowAt({ top: CARD_BOTTOM_AT_REST - CARD_H, bottom: CARD_BOTTOM_AT_REST });
    expect(card.bottom).toBeLessThanOrEqual(BAND_TOP);
    expect(nowAt(CALL_LINE_AT_REST).bottom).toBeLessThanOrEqual(BAND_TOP);
    // ...and the call line is still on screen: the reveal moved no further than it had to.
    expect(nowAt(CALL_LINE_AT_REST).top).toBeGreaterThanOrEqual(FRAME.top);
  });

  it('after Copy link: the card and the call line clear the band, then Link copied rises', async () => {
    mockReadLive.mockResolvedValue([liveLink('l1', 3)]);
    const v = render(<EventDetailScreen />);
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    const scrollTo = trackScroll(v);

    fireEvent.press(v.getByTestId('link-card-more-l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });

    await waitFor(() => expect(scrollTo).toHaveBeenCalled());
    expect(useSnackbarStore.getState().visible).toBe(false);
    expect(footRoom(v)).toBe(theme.space5 + BAND_INSET);

    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true), { timeout: 3000 });
    expect(useSnackbarStore.getState().payload?.message).toBe('Link copied.');
    const card = nowAt({ top: CARD_BOTTOM_AT_REST - CARD_H, bottom: CARD_BOTTOM_AT_REST });
    expect(card.bottom).toBeLessThanOrEqual(BAND_TOP);
    expect(nowAt(CALL_LINE_AT_REST).bottom).toBeLessThanOrEqual(BAND_TOP);
    expect(nowAt(CALL_LINE_AT_REST).top).toBeGreaterThanOrEqual(FRAME.top);
  });

  it('a hero photo resolving above the body while Link copied is up: the record reveals again', async () => {
    mockReadLive.mockResolvedValue([liveLink('l1', 3)]);
    const v = render(<EventDetailScreen />);
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    const scrollTo = trackScroll(v);
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true), { timeout: 3000 });
    const calls = scrollTo.mock.calls.length;
    // The hero lands: 240pt above everything, the call line and the card slide into the band.
    mockGrowth = 240;
    expect(nowAt(CALL_LINE_AT_REST).bottom).toBeGreaterThan(BAND_TOP);
    await act(async () => {
      fireEvent(v.UNSAFE_getByType(ScrollView), 'contentSizeChange', 390, 1800);
    });
    await waitFor(() => expect(scrollTo.mock.calls.length).toBeGreaterThan(calls));
    const card = nowAt({ top: CARD_BOTTOM_AT_REST - CARD_H, bottom: CARD_BOTTOM_AT_REST });
    expect(card.bottom).toBeLessThanOrEqual(BAND_TOP);
    expect(nowAt(CALL_LINE_AT_REST).bottom).toBeLessThanOrEqual(BAND_TOP);
  });
});
