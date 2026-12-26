// CUL-3371 — an edit that leaves the weight alone leaves the stored weight alone.
//
// The field shows the stored kilograms rounded to 0.1 lb, and Save used to convert that
// display back and write it: 2.71 kg reads "6", which stores as 2.72. A note edit on the
// last weigh-in could so erase a loss the record held (5.99 lb then 5.97 lb).
//
// The rounding, the parse and the untouched rule are the real ones. Only the row's read
// and write are stubbed, over one held value, so a case asserts what the row ends up with.

jest.mock('expo-image-picker', () => ({ launchCameraAsync: jest.fn(), launchImageLibraryAsync: jest.fn(), requestCameraPermissionsAsync: jest.fn(), requestMediaLibraryPermissionsAsync: jest.fn(), MediaTypeOptions: { Images: 'Images' } }));
jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('../lib/supabase', () => ({ supabase: { from: () => ({ upsert: jest.fn() }) } }));
jest.mock('../lib/storage', () => ({
  uploadPhoto: jest.fn(), compressForUpload: jest.fn(), persistCapture: jest.fn(), MAX_EDGE_PX: 1600,
}));
jest.mock('../lib/attachments', () => ({ detachOtherEventAttachments: jest.fn() }));
// A drivable picker: pressing it hands the screen a new point, as the owner does.
const mockMovedTo = new Date('2026-09-23T07:30:00.000Z');
jest.mock('@react-native-community/datetimepicker', () => {
  const react = require('react');
  const { Pressable, Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ onChange }: { onChange: (e: unknown, d?: Date) => void }) =>
      react.createElement(Pressable, { onPress: () => onChange({}, mockMovedTo) },
        react.createElement(Text, null, 'move-the-point')),
  };
});
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../lib/sync', () => ({
  syncPendingEvents: jest.fn().mockResolvedValue(undefined),
  syncPendingMeals: jest.fn().mockResolvedValue(undefined),
  syncPendingWeightChecks: jest.fn().mockResolvedValue(undefined),
  syncPendingMedicationAdministrations: jest.fn().mockResolvedValue(undefined),
  syncPendingLooks: jest.fn().mockResolvedValue(undefined),
}));

const mockUpdateEvent = jest.fn();
// The pet's weigh-ins, for the step off a taken instant (CUL-3378).
let mockWeighIns: { id: string; occurred_at: string; created_at: string }[] = [];
jest.mock('../lib/db', () => ({
  getDb: () => ({
    getAllAsync: jest.fn(async (sql: string) => (/event_type = 'weight_check'/.test(sql) ? mockWeighIns : [])),
    getFirstAsync: jest.fn().mockResolvedValue({ pet_id: 'pet-cat' }),
    runAsync: jest.fn(),
  }),
  updateEvent: (...a: unknown[]) => mockUpdateEvent(...a),
  updateMealFood: jest.fn(), getMealForEvent: jest.fn(), getDoseForEvent: jest.fn(),
  updateDoseAdherence: jest.fn(), updateDoseHowGiven: jest.fn(),
  getEventAttachment: jest.fn().mockResolvedValue(null),
  getEventAttachments: jest.fn().mockResolvedValue([]),
  getEventSource: jest.fn().mockResolvedValue('now'),
  getEventTimeFields: jest.fn().mockResolvedValue({
    confidence: 'witnessed', earliest: null, latest: null, occurredAt: '2026-09-22T07:30:00.000Z', source: 'now',
  }),
}));

// The one weight_checks row: what the screen reads, and what its write leaves behind.
let mockStoredKg: number | null = null;
const mockUpdateWeightCheck = jest.fn();
jest.mock('../lib/weight', () => ({
  ...jest.requireActual('../lib/weight'),
  getWeightKgForEvent: jest.fn(async () => mockStoredKg),
  updateWeightCheck: (...a: unknown[]) => mockUpdateWeightCheck(...a),
}));
jest.mock('../lib/looks', () => ({
  localDayForLook: jest.fn(), getLookForEvent: jest.fn(), updateLookForEdit: jest.fn(),
}));
jest.mock('../lib/meals', () => ({ rateMealIntake: jest.fn() }));
jest.mock('../lib/signal', () => ({ triggerSignalRegenDebounced: jest.fn() }));

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({ id: 'evt-1', type: 'weight_check', occurredAt: '2026-09-22T07:30:00.000Z', notes: '' }),
}));
const mockPatchInToday = jest.fn();
jest.mock('../store/eventStore', () => {
  const state = { patchInToday: (...a: unknown[]) => mockPatchInToday(...a) };
  return { useEventStore: Object.assign(() => state, { getState: () => state }) };
});
const mockPatchPet = jest.fn();
jest.mock('../store/petStore', () => {
  const pets = [{ id: 'pet-cat', name: 'Pixel', species: 'cat', sex: 'female' }];
  // Another pet is on screen: the record's own pet is the one kept in step.
  const state = { pets, activePet: { ...pets[0], id: 'pet-dog', name: 'Rex' }, patchPetById: (...a: unknown[]) => mockPatchPet(...a) };
  return {
    ANONYMOUS_PET_NAME: 'your pet',
    resolveRecordPetName: (ps: { id: string; name?: string }[], petId: string | null) =>
      ps.find((p) => p.id === petId)?.name?.trim() || 'your pet',
    usePetStore: Object.assign(
      (sel?: (s: typeof state) => unknown) => (sel ? sel(state) : state),
      { getState: () => state },
    ),
  };
});

import { Alert } from 'react-native';
import { router } from 'expo-router';
import { act, fireEvent, render } from '@testing-library/react-native';
import EditEventModal from './edit-event';

let alertSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  mockStoredKg = 2.71;
  mockWeighIns = [];
  mockUpdateEvent.mockResolvedValue(undefined);
  mockUpdateWeightCheck.mockImplementation(async (_id: string, kg: number) => {
    mockStoredKg = kg;
    return { petId: 'pet-cat', snapshotKg: kg };
  });
  mockPatchInToday.mockReset();
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

async function open() {
  const utils = render(<EditEventModal />);
  await act(async () => {});
  const save = () => act(async () => { fireEvent.press(utils.getByText('Save')); });
  const type = (text: string) => fireEvent.changeText(utils.getByLabelText('Weight in pounds'), text);
  return { ...utils, save, type };
}

describe('a weigh-in edit that leaves the weight alone (CUL-3371)', () => {
  it('a note-only edit saves the note and leaves 2.71 kg alone', async () => {
    const { getByLabelText, save } = await open();
    expect(getByLabelText('Weight in pounds').props.value).toBe('6');
    fireEvent.changeText(getByLabelText('Note'), 'After breakfast');
    await save();

    expect(mockUpdateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({ notes: 'After breakfast' }));
    expect(mockUpdateWeightCheck).not.toHaveBeenCalled();
    expect(mockPatchPet).not.toHaveBeenCalled();
    expect(mockPatchInToday.mock.calls[0][1]).not.toHaveProperty('weight_kg');
    expect(mockStoredKg).toBe(2.71);
    expect(router.back).toHaveBeenCalled();
  });

  it('typing and then restoring the number shown is still untouched', async () => {
    const { save, type } = await open();
    type('');
    type('6.0');
    await save();
    expect(mockUpdateWeightCheck).not.toHaveBeenCalled();
  });

  it('a moved time re-points the pet’s weight with the stored kilograms, never the rounded ones', async () => {
    const { getByText, getAllByText, getByTestId, save } = await open();
    fireEvent.press(getByTestId('time-when'));
    await act(async () => { fireEvent.press(getByText('move-the-point')); });
    await act(async () => { fireEvent.press(getAllByText('Save')[1]); }); // the sheet's Save
    await save();

    expect(mockUpdateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({ occurred_at: mockMovedTo.toISOString() }));
    expect(mockUpdateWeightCheck.mock.calls).toEqual([['evt-1', 2.71, '2026-09-22T07:30:00.000Z']]);
    expect(mockPatchPet).toHaveBeenCalledWith('pet-cat', { weight_kg: 2.71 });
  });

  it('moved onto an earlier entry\'s instant, it lands a second later, on the row and in Today (CUL-3378)', async () => {
    mockWeighIns = [
      { id: 'evt-1', occurred_at: '2026-09-22T07:30:00.000Z', created_at: '2026-09-24T09:00:00.000Z' },
      { id: 'evt-0', occurred_at: '2026-09-23T07:30:00+00:00', created_at: '2026-09-23T07:31:00+00:00' },
    ];
    const { getByText, getAllByText, getByTestId, save } = await open();
    fireEvent.press(getByTestId('time-when'));
    await act(async () => { fireEvent.press(getByText('move-the-point')); });
    await act(async () => { fireEvent.press(getAllByText('Save')[1]); });
    await save();
    const stepped = expect.objectContaining({ occurred_at: '2026-09-23T07:30:01.000Z' });
    expect(mockUpdateEvent).toHaveBeenCalledWith('evt-1', stepped);
    expect(mockPatchInToday).toHaveBeenCalledWith('evt-1', stepped);
  });

  it('a note edit on a tied weigh-in moves no time', async () => {
    mockWeighIns = [
      { id: 'evt-1', occurred_at: '2026-09-22T07:30:00.000Z', created_at: '2026-09-24T09:00:00.000Z' },
      { id: 'evt-0', occurred_at: '2026-09-22T07:30:00.000Z', created_at: '2026-09-22T07:31:00.000Z' },
    ];
    const { getByLabelText, save } = await open();
    fireEvent.changeText(getByLabelText('Note'), 'After breakfast');
    await save();
    expect(mockUpdateEvent).toHaveBeenCalledWith('evt-1', expect.objectContaining({ occurred_at: '2026-09-22T07:30:00.000Z' }));
  });

  it('a moved time keeps a weight that synced in while the screen was open', async () => {
    const { getByText, getAllByText, getByTestId, save } = await open();
    mockStoredKg = 2.5;
    fireEvent.press(getByTestId('time-when'));
    await act(async () => { fireEvent.press(getByText('move-the-point')); });
    await act(async () => { fireEvent.press(getAllByText('Save')[1]); });
    await save();
    expect(mockUpdateWeightCheck.mock.calls).toEqual([['evt-1', 2.5, '2026-09-22T07:30:00.000Z']]);
  });
});

// The event can reach this phone ahead of its weight row. Nothing typed there may be
// dropped behind a save that reads as done.
describe('a weigh-in whose weight is not on this phone', () => {
  it.each(['', '8.9.1', '1,250'])('refuses %p before anything is written', async (text) => {
    mockStoredKg = null;
    const { save, type } = await open();
    type(text);
    await save();
    expect(alertSpy).toHaveBeenCalledWith('Enter a valid weight', expect.any(String));
    expect(mockUpdateEvent).not.toHaveBeenCalled();
    expect(router.back).not.toHaveBeenCalled();
  });
});

describe('a weigh-in edit that changes the weight', () => {
  it('writes the typed value to the row, the pet and Today', async () => {
    const { save, type } = await open();
    type('5.9');
    await save();
    expect(mockUpdateWeightCheck.mock.calls).toEqual([['evt-1', 2.68, '2026-09-22T07:30:00.000Z']]);
    expect(mockPatchPet).toHaveBeenCalledWith('pet-cat', { weight_kg: 2.68 });
    expect(mockPatchInToday.mock.calls[0][1]).toEqual(expect.objectContaining({ weight_kg: 2.68 }));
  });

  it('leaves a profile weight the owner typed (CUL-3379)', async () => {
    mockUpdateWeightCheck.mockResolvedValueOnce({ petId: 'pet-cat', snapshotKg: null });
    const { save, type } = await open();
    type('5.9');
    await save();
    expect(mockPatchPet).not.toHaveBeenCalled();
    expect(router.back).toHaveBeenCalled();
  });

  it.each(['', '0', '1,250', '9999'])('refuses %p before anything is written', async (text) => {
    const { save, type } = await open();
    type(text);
    await save();
    expect(alertSpy).toHaveBeenCalledWith('Enter a valid weight', expect.any(String));
    expect(mockUpdateEvent).not.toHaveBeenCalled();
    expect(mockUpdateWeightCheck).not.toHaveBeenCalled();
  });

  describe('and the save fails part way', () => {
    let quiet: jest.SpyInstance;
    beforeEach(() => { quiet = jest.spyOn(console, 'error').mockImplementation(() => {}); });
    afterEach(() => quiet.mockRestore());

    it('putting the first number back restores the exact stored weight', async () => {
      // The row took the write, then the same call threw.
      mockUpdateWeightCheck.mockImplementationOnce(async (_id: string, kg: number) => {
        mockStoredKg = kg;
        throw new Error('database is locked');
      });
      const { save, type } = await open();
      type('8');
      await save();
      expect(mockStoredKg).toBe(3.63);
      expect(router.back).not.toHaveBeenCalled();
      type('6');
      await save();
      expect(mockStoredKg).toBe(2.71);
      expect(router.back).toHaveBeenCalled();
    });

    it('a second Save of the same number writes it again, and Today shows it', async () => {
      mockPatchInToday.mockImplementationOnce(() => { throw new Error('later step failed'); });
      const { save, type } = await open();
      type('8');
      await save();
      await save();
      expect(mockUpdateWeightCheck.mock.calls).toEqual([['evt-1', 3.63, '2026-09-22T07:30:00.000Z'], ['evt-1', 3.63, '2026-09-22T07:30:00.000Z']]);
      expect(mockPatchInToday.mock.calls[1][1]).toEqual(expect.objectContaining({ weight_kg: 3.63 }));
    });
  });
});
