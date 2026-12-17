import { inspect } from 'util';
import { Alert } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import FoodDetailScreen from './[id]';

// CUL-3241, spec §6: a link address never reaches a log. Remove from library, its Undo
// and add photo each fail here with the error Postgres raises on a CHECK, whose
// `details` quote the failing row (the food's address included), and each must log the
// error code only, as the food's Save does.

const ADDRESS = 'https://harborkitchen.com/pate?utm_source=newsletter#feeding';
// The shape PostgREST hands back for a CHECK failure: the row, address and all, in details.
const leakyDbError = () => ({
  code: '23514',
  message: `new row for relation "food_items" violates check constraint (${ADDRESS})`,
  details: `Failing row contains (food-1, Harbor Kitchen, Salmon and Rice Pâté, ${ADDRESS}).`,
  hint: null,
});

const foodRow = {
  id: 'food-1',
  brand: 'Harbor Kitchen',
  product_name: 'Salmon and Rice Pâté',
  format: 'wet_canned',
  food_type: 'meal',
  ingredients_notes: null,
  upc_barcode: null,
  photo_paths: [],
  primary_protein: null,
  proteins: [],
  ai_extraction_status: 'manual',
  ai_extraction_error: null,
  ai_extraction_confidence: null,
  source: 'user',
  link_url: ADDRESS,
  link_title: 'Salmon and Rice Pâté',
  link_site_name: 'harborkitchen.com',
  link_preview_status: 'ok',
  link_added_at: '2026-12-01T10:00:00+00:00',
};

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({ id: 'food-1' }),
}));
const mockPickLibrary = jest.fn();
jest.mock('expo-image-picker', () => ({
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: (...a: unknown[]) => mockPickLibrary(...a),
  requestCameraPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  MediaTypeOptions: { Images: 'Images' },
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('expo-clipboard', () => ({
  hasUrlAsync: jest.fn(async () => false),
  hasStringAsync: jest.fn(async () => false),
  getUrlAsync: jest.fn(async () => null),
  getStringAsync: jest.fn(async () => ''),
  setStringAsync: jest.fn(async () => true),
  addClipboardListener: jest.fn(),
  removeClipboardListener: jest.fn(),
  isPasteButtonAvailable: false,
  ClipboardPasteButton: () => null,
}));
jest.mock('../../lib/linkPreview', () => ({ readLinkPreview: jest.fn(async () => ({ preview: null, failure: null })) }));
jest.mock('../../hooks/useAppConfig', () => ({ useAllowlistFlag: () => true }));
jest.mock('../../lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: mockRowRef.row, error: null }) }) }),
    }),
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: jest.fn(),
    functions: { invoke: jest.fn() },
  },
}));
// Late-bound: the factory runs before this file's consts exist.
const mockRowRef: { row: Record<string, unknown> } = { row: {} };
const mockRunAsync = jest.fn();
jest.mock('../../lib/db', () => ({
  getDb: () => ({ runAsync: (...a: unknown[]) => mockRunAsync(...a), getAllAsync: jest.fn(async () => []) }),
  getMixedBowls: jest.fn(async () => []),
}));
const mockUpload = jest.fn();
jest.mock('../../lib/storage', () => ({
  uploadPhoto: (...a: unknown[]) => mockUpload(...a),
  compressForUpload: jest.fn(async (uri: string) => uri),
  getSignedUrl: jest.fn(async () => null),
}));
const mockWritePhotoList = jest.fn();
jest.mock('../../lib/foodPhotoList', () => ({
  ...jest.requireActual('../../lib/foodPhotoList'),
  writeFoodPhotoList: (...a: unknown[]) => mockWritePhotoList(...a),
}));
const mockArchive = jest.fn();
const mockRestore = jest.fn();
jest.mock('../../lib/foodArchive', () => ({
  archiveFood: (...a: unknown[]) => mockArchive(...a),
  restoreFood: (...a: unknown[]) => mockRestore(...a),
}));
jest.mock('../../lib/trialContaminant', () => ({
  loadTrialProteinContext: jest.fn(async () => null),
  foodContaminantFlag: () => null,
  standingFlagCopy: () => null,
}));
jest.mock('../../hooks/useTrialAllowedSet', () => ({ useTrialAllowedSet: () => ({ status: 'none' }) }));
jest.mock('../../store/petStore', () => {
  const state = { activePet: { id: 'p1', name: 'Nyx' }, pets: [{ id: 'p1', name: 'Nyx', species: 'cat' }] };
  const usePetStore = (sel?: (s: typeof state) => unknown) => (typeof sel === 'function' ? sel(state) : state);
  usePetStore.getState = () => state;
  return { usePetStore, orderPetsActiveFirst: (pets: unknown[]) => pets, resolveRecordPetName: () => 'Nyx' };
});
const mockSnackbar = jest.fn();
jest.mock('../../store/snackbarStore', () => ({
  useSnackbarStore: { getState: () => ({ show: mockSnackbar }) },
}));
jest.mock('../../store/foodLibraryStore', () => ({
  useFoodLibraryStore: { getState: () => ({ notifyChanged: jest.fn() }) },
}));

const alert = jest.spyOn(Alert, 'alert');
const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
const consoleLog = jest.spyOn(console, 'log').mockImplementation(() => {});

/** Every console call this test saw, rendered the way a log would print it, deep. */
function everythingLogged(): string {
  return [consoleError, consoleWarn, consoleLog]
    .flatMap((spy) => spy.mock.calls)
    .map((args) => args.map((a) => (typeof a === 'string' ? a : inspect(a, { depth: 10, showHidden: true }))).join(' '))
    .join('\n');
}

/** The one call whose first argument is `label`. */
function callsFor(spy: jest.SpyInstance, label: string): unknown[][] {
  return spy.mock.calls.filter((args) => args[0] === label);
}

async function open() {
  const view = render(<FoodDetailScreen />);
  await waitFor(() => expect(view.getByDisplayValue('Harbor Kitchen')).toBeTruthy());
  return view;
}

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

/** Answer each Alert by the button whose text is in `picks`, else record it. */
function answerAlerts(picks: string[]) {
  alert.mockImplementation((_title, _msg, buttons) => {
    const hit = buttons?.find((b) => b.text !== undefined && picks.includes(b.text));
    hit?.onPress?.();
  });
}

beforeEach(() => {
  mockRowRef.row = { ...foodRow };
  mockArchive.mockReset();
  mockRestore.mockReset();
  mockUpload.mockReset();
  mockWritePhotoList.mockReset();
  mockPickLibrary.mockReset();
  mockRunAsync.mockReset();
  mockSnackbar.mockReset();
  alert.mockReset();
  consoleError.mockClear();
  consoleWarn.mockClear();
  consoleLog.mockClear();
});
afterAll(() => {
  alert.mockRestore();
  consoleError.mockRestore();
  consoleWarn.mockRestore();
  consoleLog.mockRestore();
});

describe('the food screen logs a failed write by its code only (CUL-3241)', () => {
  it('remove from library', async () => {
    mockArchive.mockRejectedValue(leakyDbError());
    answerAlerts([]);
    const view = await open();
    await act(async () => { fireEvent.press(view.getByText('Remove from library')); });
    await flush();

    // The floor: the failure path ran.
    expect(mockArchive).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith('Could not remove food', expect.any(String));
    expect(callsFor(consoleError, '[food-detail] remove food failed:')).toEqual([
      ['[food-detail] remove food failed:', '23514'],
    ]);
    expect(everythingLogged()).not.toContain(ADDRESS);
    expect(everythingLogged()).not.toContain('Failing row');
  });

  it('restore (the Undo after remove)', async () => {
    const result = { foodIds: ['food-1'], archivedAt: '2026-12-17T10:00:00.000Z', descriptor: {} };
    mockArchive.mockResolvedValue(result);
    mockRestore.mockRejectedValue(leakyDbError());
    answerAlerts([]);
    const view = await open();
    await act(async () => { fireEvent.press(view.getByText('Remove from library')); });
    await flush();

    expect(mockSnackbar).toHaveBeenCalledTimes(1);
    const { onAction } = mockSnackbar.mock.calls[0][0] as { onAction: () => Promise<void> };
    await act(async () => { await onAction(); });

    expect(mockRestore).toHaveBeenCalledWith(result);
    expect(alert).toHaveBeenCalledWith('Could not undo', expect.any(String));
    expect(callsFor(consoleWarn, '[food-detail] restore failed:')).toEqual([
      ['[food-detail] restore failed:', '23514'],
    ]);
    expect(everythingLogged()).not.toContain(ADDRESS);
    expect(everythingLogged()).not.toContain('Failing row');
  });

  async function addPhoto() {
    mockPickLibrary.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///p.jpg', width: 10, height: 10 }] });
    answerAlerts(['Front of package', 'Choose from library']);
    const view = await open();
    await act(async () => { fireEvent.press(view.getByText('Tap to add a photo')); });
    await flush();
    expect(alert).toHaveBeenCalledWith('Could not add photo', expect.any(String));
  }

  it('add photo, when the photo list write fails: the reason, never the server text', async () => {
    mockUpload.mockResolvedValue(undefined);
    mockWritePhotoList.mockResolvedValue({ ok: false, reason: 'error', message: leakyDbError().details });
    await addPhoto();

    expect(mockWritePhotoList).toHaveBeenCalledTimes(1);
    expect(callsFor(consoleError, '[food-detail] add photo failed:')).toEqual([
      ['[food-detail] add photo failed:', 'photo_list_error'],
    ]);
    expect(everythingLogged()).not.toContain(ADDRESS);
    expect(everythingLogged()).not.toContain('Failing row');
  });

  it('add photo, when a step throws a database error', async () => {
    mockUpload.mockRejectedValue(leakyDbError());
    await addPhoto();

    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(callsFor(consoleError, '[food-detail] add photo failed:')).toEqual([
      ['[food-detail] add photo failed:', '23514'],
    ]);
    expect(everythingLogged()).not.toContain(ADDRESS);
  });

  it('add photo, when retiring the queued photo fails after a good write', async () => {
    mockUpload.mockResolvedValue(undefined);
    mockWritePhotoList.mockResolvedValue({ ok: true, paths: ['food-1/0-front.jpg'] });
    mockRunAsync.mockRejectedValue(Object.assign(new Error(`constraint failed ${ADDRESS}`), { code: 'ERR_INTERNAL_SQLITE_ERROR' }));
    mockPickLibrary.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///p.jpg', width: 10, height: 10 }] });
    answerAlerts(['Front of package', 'Choose from library']);
    const view = await open();
    await act(async () => { fireEvent.press(view.getByText('Tap to add a photo')); });
    await flush();

    expect(mockRunAsync).toHaveBeenCalledTimes(1);
    expect(callsFor(consoleWarn, '[food-detail] queued photo not retired:')).toEqual([
      ['[food-detail] queued photo not retired:', 'ERR_INTERNAL_SQLITE_ERROR'],
    ]);
    expect(everythingLogged()).not.toContain(ADDRESS);
  });

  it('a thrown error with no code logs unknown', async () => {
    mockArchive.mockRejectedValue(new Error(`network down ${ADDRESS}`));
    answerAlerts([]);
    const view = await open();
    await act(async () => { fireEvent.press(view.getByText('Remove from library')); });
    await flush();

    expect(callsFor(consoleError, '[food-detail] remove food failed:')).toEqual([
      ['[food-detail] remove food failed:', 'unknown'],
    ]);
    expect(everythingLogged()).not.toContain(ADDRESS);
  });
});
