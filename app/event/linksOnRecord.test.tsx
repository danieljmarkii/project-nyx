// Links on the record screen (Links PR-04, CUL-3182; go-live CUL-3265). Links is on for every
// account since go-live, so the record draws the section and issues its read, and a weight
// check still carries none.
//
// Retired at go-live (CUL-3265): the flag-off differential (criterion 8's zero-call proof,
// C-36) that this file held as `linksFlagOff.test.tsx`. With no flag there is no off to compare
// with the feature's absence. The absence arm stays, as the floor that the section is drawn.
//
// Same harness shape as `deleteConfirm.test.tsx`: the screen's module graph is mocked whole.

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
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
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

// The ABSENCE arm: the links namespace stubbed to nothing, toggled per render.
let mockAbsent = false;
jest.mock('../../components/links/LinksSection', () => {
  const actual = jest.requireActual('../../components/links/LinksSection');
  return {
    ...actual,
    LinksSlot: (props: Record<string, unknown>) => (mockAbsent ? null : actual.LinksSlot(props)),
  };
});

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

import { fireEvent, render, waitFor, type RenderResult } from '@testing-library/react-native';
import EventDetailScreen from './[id]';

const baseRow = {
  id: 'evt-1', pet_id: 'pet-A', event_type: 'vomit',
  occurred_at: new Date(2026, 8, 5, 2, 14).toISOString(),
  occurred_at_confidence: 'witnessed', occurred_at_earliest: null, occurred_at_latest: null,
  severity: null, notes: 'Three rounds of honking', source: 'manual', deleted_at: null, weight_kg: null,
  created_at: '', updated_at: '', food_item_id: null, quantity: null, intake_rating: null,
  food_brand: null, food_product_name: null, food_type: null, food_format: null,
  medication_item_id: null, adherence: null, how_given: null, paired_event_id: null,
  paired_vehicle_intake: null, paired_food_name: null,
  drug_generic_name: null, drug_brand_name: null,
  paired_dose_count: 0, paired_dose_event_id: null, paired_dose_drug_name: null,
  look_outcome: null, look_words: null, look_note: null,
};

const LIVE_LINK = {
  id: 'l1', event_id: 'evt-1', pet_id: 'pet-A', source: 'link',
  url: 'https://drive.google.com/file/d/x/view', title: null, label: null, site_name: 'Google Drive',
  kind: 'unknown', preview_status: 'private', duration_s: null, device_kind: null, holder_id: null,
  local_uri: null, thumb_local_uri: null, created_at: new Date(2026, 8, 5, 3).toISOString(),
};

const LIVE_CLIP = {
  ...LIVE_LINK, id: 'c1', source: 'device', url: null, site_name: null, kind: 'video', preview_status: null,
  duration_s: 14, device_kind: 'iPhone', holder_id: '8ba2548d-25b7-4761-9f93-1720ca5a73ad',
  local_uri: 'file:///doc/clips/c1.mp4', thumb_local_uri: 'file:///doc/clips/c1.jpg',
  created_at: new Date(2026, 8, 5, 4).toISOString(),
};

async function settled(type = 'vomit'): Promise<RenderResult> {
  mockGetEventById.mockResolvedValue({ ...baseRow, event_type: type });
  const v = render(<EventDetailScreen />);
  await waitFor(() => expect(v.getByTestId('event-remove')).toBeTruthy());
  // Let any read the section would issue land before the tree is taken.
  await new Promise((r) => setTimeout(r, 0));
  return v;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAbsent = false;
  mockReadLive.mockResolvedValue([LIVE_LINK, LIVE_CLIP]);
});

describe('every account: the record draws the section', () => {
  it('draws the section, reads the log’s links and shows the live one', async () => {
    const v = await settled('vomit');
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    expect(mockReadLive).toHaveBeenCalledWith('evt-1');
    // PR-14's half: the clip draws through its file check, keychain read and free-space read.
    expect(v.getByTestId('link-card-c1')).toBeTruthy();
    expect(mockFilesHere).toHaveBeenCalledWith('c1');
    expect(mockReadHolder).toHaveBeenCalled();
    expect(mockSpace).toHaveBeenCalled();
    fireEvent.press(v.getByTestId('links-add-another'));
    expect(v.getByText('Choose a video')).toBeTruthy();
    const onTree = JSON.stringify(v.toJSON());
    v.unmount();

    mockAbsent = true;
    const absent = await settled('vomit');
    expect(onTree).not.toBe(JSON.stringify(absent.toJSON()));
  });

  it('a weight check carries no section', async () => {
    const v = await settled('weight_check');
    expect(v.queryByTestId('links-section')).toBeNull();
    expect(mockReadLive).not.toHaveBeenCalled();
  });
});
