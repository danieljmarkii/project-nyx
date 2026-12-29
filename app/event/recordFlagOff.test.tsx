// With `record` off, the entry screen is the screen without Record (CUL-3332; docs/nyx-record-
// requirements.md §8, criterion 13; C-36). The off tree must equal the tree with
// `components/record/` stubbed out, never a diff against the on tree: that diff is green on an
// ungated part. The on tree is the floor that proves the comparison sees something. The async half
// (C-41): off, nothing reads, over reads that would answer.
//
// Same harness shape as `incidentScreen.test.tsx`: the screen's module graph is mocked whole.

let mockParams: Record<string, unknown> = { id: 'evt-1' };
let mockRecordOn = false;
let mockAbsent = false;
const mockWalk = jest.fn();
const mockAround = jest.fn();
const mockRate = jest.fn();
jest.mock('../../lib/meals', () => ({ rateMealIntake: (...a: unknown[]) => mockRate(...a) }));
jest.mock('../../lib/recordNeighbours', () => ({
  AROUND_HOURS: 4,
  readEntryWalk: (...a: unknown[]) => mockWalk(...a),
  readAroundIt: (...a: unknown[]) => mockAround(...a),
}));
jest.mock('../../hooks/useAppConfig', () => ({
  ...jest.requireActual('../../hooks/useAppConfig'),
  useAllowlistFlag: (key: string) => key === 'record' && mockRecordOn,
}));
jest.mock('../../components/record/AroundIt', () => {
  const { AroundIt } = jest.requireActual('../../components/record/AroundIt');
  const React = require('react');
  return { AroundIt: (p: object) => (mockAbsent ? null : React.createElement(AroundIt, p)) };
});
jest.mock('../../components/record/EntryPager', () => {
  const { EntryPager, pagerPins } = jest.requireActual('../../components/record/EntryPager');
  const React = require('react');
  return { pagerPins, EntryPager: (p: object) => (mockAbsent ? null : React.createElement(EntryPager, p)) };
});
jest.mock('expo-image-picker', () => ({ launchCameraAsync: jest.fn(), launchImageLibraryAsync: jest.fn(), requestCameraPermissionsAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: class { exists = true; constructor(_u: string) {} } }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/storage', () => ({
  uploadPhoto: jest.fn(), getSignedUrl: jest.fn().mockResolvedValue(null), compressForUpload: jest.fn(),
  persistCapture: jest.fn(), MAX_EDGE_PX: 1600,
}));
jest.mock('../../lib/attachments', () => ({ detachEventAttachment: jest.fn(), detachOtherEventAttachments: jest.fn() }));
jest.mock('../../lib/sync', () => ({ syncPendingMeals: jest.fn(() => Promise.resolve()), syncPendingMedicationAdministrations: jest.fn(() => Promise.resolve()) }));
jest.mock('../../lib/undoLog', () => ({ reverseLoggedEvent: jest.fn() }));
jest.mock('../../lib/analysis', () => ({
  triggerVomitAnalysis: jest.fn(), triggerStoolAnalysis: jest.fn(),
  claimAnalysisChain: jest.fn(() => ({ settle: jest.fn() })),
  awaitAnalysisChain: jest.fn(() => Promise.resolve(false)),
}));
jest.mock('../../lib/haptics', () => ({ destructiveConfirm: jest.fn() }));
jest.mock('../../components/event/VomitAnalysisSection', () => ({ VomitAnalysisSection: () => null }));
// A meal's own neighbour, stubbed the same in every arm.
jest.mock('../../components/event/TrialHeadsUpLine', () => ({ TrialHeadsUpLine: () => null }));
jest.mock('../../components/event/StoolAnalysisSection', () => ({ StoolAnalysisSection: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('expo-router', () => {
  const react = require('react');
  return {
    router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => react.useEffect(() => cb(), [cb]),
  };
});

const mockGetEventById = jest.fn();
const mockGetEventAttachment = jest.fn();
jest.mock('../../lib/db', () => ({
  getDb: () => ({ getAllAsync: jest.fn().mockResolvedValue([]), getFirstAsync: jest.fn().mockResolvedValue(null), runAsync: jest.fn() }),
  getEventById: (...a: unknown[]) => mockGetEventById(...a),
  getEventAttachment: (...a: unknown[]) => mockGetEventAttachment(...a),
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
// The RECORD's pet is Biscuit; the ACTIVE pet is Rex. Every name this screen prints must
// come from the first (C-9) — on a multi-pet account the tap-through from a cross-pet
// surface lands here on a pet who is not the active one.
const mockResolveRecordPetName = jest.fn();
jest.mock('../../store/petStore', () => {
  const state = {
    pets: [{ id: 'pet-A', name: 'Biscuit' }, { id: 'pet-B', name: 'Rex' }],
    activePet: { id: 'pet-B', name: 'Rex' },
  };
  return {
    usePetStore: Object.assign(() => state, { getState: () => state }),
    resolveRecordPetName: (...a: unknown[]) => mockResolveRecordPetName(...a),
  };
});

import { Alert, PixelRatio, ScrollView } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import EventDetailScreen from './[id]';
import * as layout from '../../hooks/useLayoutClass';
import { getDoseForEvent } from '../../lib/db';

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
    // CUL-869 — the look child; null on every non-check_in row, which is every row here.
    look_outcome: null,
    look_words: null,
    look_note: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: 'evt-1' };
  mockRecordOn = false;
  mockAbsent = false;
  mockResolveRecordPetName.mockReturnValue('Biscuit');
  mockGetEventAttachment.mockResolvedValue(null);
  mockWalk.mockResolvedValue({ earlier: { id: 'e0', day: '2026-09-01' }, later: { id: 'e2', day: '2026-09-09' }, position: { at: 4, of: 70 }, view: 'vomit' });
  mockAround.mockResolvedValue({
    before: [{ id: 'm', category: 'meal', title: 'Meal', detail: 'refused', when: '40 min before' }],
    self: { category: 'symptom', title: 'This vomit', when: null },
    after: [],
    orderMayDiffer: false,
    leftOut: { eveningBefore: false, afterMidnight: false },
  });
});

/** The settled tree: every read answered, not only the first frame. */
async function treeOf(row: Record<string, unknown>, state: { on: boolean; absent: boolean }) {
  mockRecordOn = state.on;
  mockAbsent = state.absent;
  mockGetEventById.mockResolvedValue(row);
  const screen = render(<EventDetailScreen />);
  await screen.findByTestId('event-remove');
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const tree = JSON.stringify(screen.toJSON());
  screen.unmount();
  return tree;
}

describe.each(['vomit', 'meal', 'medication', 'weight_check', 'check_in'])('%s', (event_type) => {
  const row = { ...baseRow, event_type, notes: 'by the door' };

  it('off, the screen is the screen without Record, and nothing reads', async () => {
    const off = await treeOf(row, { on: false, absent: false });
    expect(mockWalk).not.toHaveBeenCalled();
    expect(mockAround).not.toHaveBeenCalled();
    const without = await treeOf(row, { on: true, absent: true });
    expect(off).toEqual(without);
    // The floor: a real screen, and one that Record changes when it is on.
    expect(off).toContain('by the door');
    const on = await treeOf(row, { on: true, absent: false });
    expect(on).not.toEqual(without);
    expect(on).toContain('entry-pager');
    expect(on).toContain('around-it');
  });
});

it('on, a rating saved on this screen is read again only once it is saved, and a failed save is not', async () => {
  mockRecordOn = true;
  mockGetEventById.mockResolvedValue({ ...baseRow, event_type: 'meal' });
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const { findByText } = render(<EventDetailScreen />);
  await waitFor(() => expect(mockAround).toHaveBeenCalledTimes(1));
  let save!: () => void;
  mockRate.mockReturnValueOnce(new Promise<void>((r) => { save = r; }));
  fireEvent.press(await findByText('Refused'));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(mockAround).toHaveBeenCalledTimes(1);
  await act(async () => save());
  await waitFor(() => expect(mockAround).toHaveBeenCalledTimes(2));
  mockRate.mockRejectedValueOnce(new Error('disk'));
  fireEvent.press(await findByText('Some'));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(mockAround).toHaveBeenCalledTimes(2);
  error.mockRestore();
});

it('on a short phone the bar is the record’s last row, so it never covers the read', async () => {
  const frame = jest.spyOn(layout, 'useWindowFrame');
  // The test renderer's own text scale is 2, which unpins the bar by itself.
  const scale = jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
  mockRecordOn = true;
  mockGetEventById.mockResolvedValue(baseRow);
  for (const [height, inScroll] of [[568, true], [844, false]] as const) {
    frame.mockReturnValue({ width: 320, height });
    const screen = render(<EventDetailScreen />);
    await screen.findByTestId('entry-earlier');
    const scroll = screen.UNSAFE_getByType(ScrollView);
    expect([height, scroll.findAll((n: { props: { testID?: string } }) => n.props.testID === 'entry-pager').length > 0]).toEqual([height, inScroll]);
    screen.unmount();
  }
  frame.mockRestore();
  scale.mockRestore();
});

it.each([['medication', 'Missed'], ['medication', 'In food']])('on, a saved %s change (%s) is read again', async (event_type, chip) => {
  mockRecordOn = true;
  mockGetEventById.mockResolvedValue({ ...baseRow, event_type });
  jest.mocked(getDoseForEvent).mockResolvedValue({ drug_generic_name: 'Prednisone', adherence: null, how_given: null, medication_item_id: null } as never);
  const { findByText } = render(<EventDetailScreen />);
  const before = await findByText(chip);
  await waitFor(() => expect(mockAround).toHaveBeenCalledTimes(1));
  fireEvent.press(before);
  await waitFor(() => expect(mockAround).toHaveBeenCalledTimes(2));
});

it('off, a `view` on the route changes nothing', async () => {
  const plain = await treeOf(baseRow, { on: false, absent: false });
  mockParams = { id: 'evt-1', view: 'vomit' };
  expect(await treeOf(baseRow, { on: false, absent: false })).toEqual(plain);
});

it('on, the walk is asked along the route’s view, and a malformed one is no view', async () => {
  mockParams = { id: 'evt-1', view: 'vomit' };
  await treeOf(baseRow, { on: true, absent: false });
  expect(mockWalk).toHaveBeenLastCalledWith({ id: 'evt-1', petId: 'pet-A', eventType: 'vomit' }, 'vomit', expect.any(String));
  mockParams = { id: 'evt-1', view: ['vomit', 'itch'] };
  await treeOf(baseRow, { on: true, absent: false });
  expect(mockWalk).toHaveBeenLastCalledWith(expect.anything(), null, expect.any(String));
});
