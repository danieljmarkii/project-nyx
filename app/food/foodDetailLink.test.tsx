import { ActionSheetIOS, Alert, Linking } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import FoodDetailScreen from './[id]';
import { FOOD_LINK_COLUMNS } from '../../lib/foodLink';
import { router } from 'expo-router';

// Links PR-08 (CUL-3189), criterion 13 on the food screen: a food holds at most one
// link, it opens exactly as pasted, and Remove and Replace can each be undone while the
// food is open. And criterion 8: with `links` off the screen is the screen without the
// feature (the C-36 differential), and no clipboard call, read or link write runs.

const ADDRESS = 'https://harborkitchen.com/pate?utm_source=newsletter#feeding';
const T0 = '2026-12-01T10:00:00+00:00';

const foodRow = (over: Record<string, unknown> = {}) => ({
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
  link_url: null,
  link_title: null,
  link_site_name: null,
  link_preview_status: null,
  link_added_at: null,
  ...over,
});
const WITH_LINK = {
  link_url: 'https://old.example/food',
  link_title: 'Old page',
  link_site_name: 'old.example',
  link_preview_status: 'ok',
  link_added_at: T0,
};

let mockRow: Record<string, unknown> = foodRow();
let mockLinksOn = false;
let mockStubSection = false;
// What the next guarded link write matches: 1 row, or none (another phone moved it).
let mockLinkWriteMatches = true;
let mockLinkWriteFails = false;
let mockFieldWriteFails = false;
const mockUpdates: Array<{ values: Record<string, unknown>; filters: Array<[string, string, unknown]> }> = [];

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn() },
  useLocalSearchParams: () => ({ id: 'food-1' }),
}));
jest.mock('expo-image-picker', () => ({
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  MediaTypeOptions: { Images: 'Images' },
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
// Every export the section could reach is a spy, so "no clipboard call" is an assertion
// over all of them, not over the one the code happens to use today.
const mockClipboard = {
  hasUrlAsync: jest.fn(async () => true),
  hasStringAsync: jest.fn(async () => true),
  getUrlAsync: jest.fn(async () => ADDRESS),
  getStringAsync: jest.fn(async () => ADDRESS),
  setStringAsync: jest.fn(async (_s?: string) => true),
  setUrlAsync: jest.fn(async () => undefined),
  addClipboardListener: jest.fn(),
  removeClipboardListener: jest.fn(),
};
// Late-bound: the factory runs before this file's consts exist.
jest.mock('expo-clipboard', () => ({
  hasUrlAsync: (...a: unknown[]) => mockClipboard.hasUrlAsync(...(a as [])),
  hasStringAsync: (...a: unknown[]) => mockClipboard.hasStringAsync(...(a as [])),
  getUrlAsync: (...a: unknown[]) => mockClipboard.getUrlAsync(...(a as [])),
  getStringAsync: (...a: unknown[]) => mockClipboard.getStringAsync(...(a as [])),
  setStringAsync: (...a: unknown[]) => mockClipboard.setStringAsync(...(a as [])),
  setUrlAsync: (...a: unknown[]) => mockClipboard.setUrlAsync(...(a as [])),
  addClipboardListener: (...a: unknown[]) => mockClipboard.addClipboardListener(...(a as [])),
  removeClipboardListener: (...a: unknown[]) => mockClipboard.removeClipboardListener(...(a as [])),
  isPasteButtonAvailable: false,
  ClipboardPasteButton: () => null,
}));
const mockReadLinkPreview = jest.fn(async (_address: string) => ({
  preview: { status: 'ok', title: 'Salmon and Rice Pâté · Harbor Kitchen', imageUrl: null, kind: 'page' },
  failure: null,
}));
jest.mock('../../lib/linkPreview', () => ({
  readLinkPreview: (address: string) => mockReadLinkPreview(address),
}));
jest.mock('../../hooks/useAppConfig', () => ({
  useAllowlistFlag: (key: string) => key === 'links' && mockLinksOn,
}));
// The section's one namespace, stubbed to nothing on demand: the feature's absence.
jest.mock('../../components/food/FoodLinkSection', () => {
  const React = require('react');
  const actual = jest.requireActual('../../components/food/FoodLinkSection');
  return {
    ...actual,
    FoodLinkSection: (props: object) => (mockStubSection ? null : React.createElement(actual.FoodLinkSection, props)),
  };
});
jest.mock('../../lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: mockRow, error: null }) }) }),
      update: (values: Record<string, unknown>) => {
        const call = { values, filters: [] as Array<[string, string, unknown]> };
        mockUpdates.push(call);
        const q = {
          eq: (c: string, v: unknown) => { call.filters.push(['eq', c, v]); return q; },
          is: (c: string, v: unknown) => { call.filters.push(['is', c, v]); return q; },
          select: async () => (mockLinkWriteFails
            ? { data: null, error: { code: '08006' } }
            : { data: mockLinkWriteMatches ? [{ id: 'food-1' }] : [], error: null }),
          then: (ok: (r: { error: { code: string } | null }) => unknown) =>
            Promise.resolve({ error: mockFieldWriteFails ? { code: '08006' } : null }).then(ok),
        };
        return q;
      },
    }),
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: jest.fn(),
    functions: { invoke: jest.fn() },
  },
}));
jest.mock('../../lib/db', () => ({ getDb: () => ({ runAsync: jest.fn(), getAllAsync: jest.fn(async () => []) }), getMixedBowls: jest.fn(async () => []) }));
jest.mock('../../lib/storage', () => ({ uploadPhoto: jest.fn(), compressForUpload: jest.fn(), getSignedUrl: jest.fn(async () => null) }));
jest.mock('../../lib/foodArchive', () => ({ archiveFood: jest.fn(), restoreFood: jest.fn() }));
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

const linkWrites = () => mockUpdates.filter((u) => FOOD_LINK_COLUMNS.some((c) => c in u.values));
const fetchSpy = jest.fn();
const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
const sheet = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions');
const openURL = jest.spyOn(Linking, 'openURL').mockImplementation(async () => undefined);

async function open() {
  const view = render(<FoodDetailScreen />);
  await waitFor(() => expect(view.getByDisplayValue('Harbor Kitchen')).toBeTruthy());
  return view;
}

async function save(view: ReturnType<typeof render>) {
  await act(async () => { fireEvent.press(view.getByText('Save')); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

/** The ⋯ menu, answered with the row whose label is `label`. */
function choose(label: string) {
  sheet.mockImplementationOnce((opts, cb) => { cb(opts.options.indexOf(label)); });
}

async function paste(view: ReturnType<typeof render>, address: string) {
  await act(async () => { fireEvent.changeText(view.getByTestId('food-link-field'), address); });
  await act(async () => { fireEvent.press(view.getByTestId('food-link-add')); });
}

beforeEach(() => {
  mockRow = foodRow();
  mockLinksOn = false;
  mockStubSection = false;
  mockLinkWriteMatches = true;
  mockLinkWriteFails = false;
  mockFieldWriteFails = false;
  mockUpdates.length = 0;
  mockSnackbar.mockClear();
  mockReadLinkPreview.mockClear();
  Object.values(mockClipboard).forEach((f) => f.mockClear());
  fetchSpy.mockClear();
  alert.mockClear();
  sheet.mockReset();
  openURL.mockClear();
  (router.back as jest.Mock).mockClear();
  (global as { fetch?: unknown }).fetch = fetchSpy;
});
afterAll(() => { alert.mockRestore(); sheet.mockRestore(); openURL.mockRestore(); });

describe('links off: the food screen without the feature (criterion 8)', () => {
  it('equals the screen with the food link namespace stubbed out, over a non-vacuous floor', async () => {
    mockRow = foodRow(WITH_LINK);
    const off = await open();
    const offTree = JSON.stringify(off.toJSON());
    off.unmount();

    mockLinksOn = true;
    mockStubSection = true;
    const absent = await open();
    const absentTree = JSON.stringify(absent.toJSON());
    absent.unmount();

    mockStubSection = false;
    const on = await open();
    // The floor: on, the feature draws something the stub removes, so equality below is not vacuous.
    expect(on.getByTestId('food-link-section')).toBeTruthy();
    expect(JSON.stringify(on.toJSON())).not.toEqual(absentTree);
    on.unmount();

    expect(offTree).toEqual(absentTree);
  });

  it('draws no section, and runs no clipboard call, read or fetch, over a stored link that would answer', async () => {
    mockRow = foodRow(WITH_LINK);
    const view = await open();
    expect(view.queryByTestId('food-link-section')).toBeNull();
    expect(view.queryByText('Paste a link')).toBeNull();
    Object.values(mockClipboard).forEach((f) => expect(f).not.toHaveBeenCalled());
    expect(mockReadLinkPreview).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Save writes no link column', async () => {
    mockRow = foodRow(WITH_LINK);
    const view = await open();
    fireEvent.changeText(view.getByDisplayValue('Harbor Kitchen'), 'Harbor Kitchen Co');
    await save(view);
    expect(mockUpdates).toHaveLength(1);
    expect(linkWrites()).toEqual([]);
    expect(router.back).toHaveBeenCalledTimes(1);
  });
});

describe('links on: one link, opened as pasted, Remove and Replace undoable (criterion 13)', () => {
  beforeEach(() => { mockLinksOn = true; });

  it('adds a link in the form, reads its preview once, and Save writes all five, guarded on none', async () => {
    const view = await open();
    expect(view.queryByTestId('food-link-row')).toBeNull();
    await act(async () => { fireEvent.press(view.getByText('Paste a link')); });
    expect(view.getByText('Add a link')).toBeTruthy();
    await paste(view, 'harborkitchen.com/pate?utm_source=newsletter#feeding');
    expect(view.getByTestId('food-link-row')).toBeTruthy();
    expect(view.getByText('Not saved yet')).toBeTruthy();
    expect(view.queryByText('Paste a link')).toBeNull();
    expect(mockSnackbar).toHaveBeenCalledWith({ message: 'Link added. Save to keep it.' });
    expect(linkWrites()).toEqual([]);
    expect(mockReadLinkPreview).toHaveBeenCalledTimes(1);
    expect(mockReadLinkPreview).toHaveBeenCalledWith(ADDRESS);

    await save(view);
    const [write] = linkWrites();
    expect(Object.keys(write.values).sort()).toEqual([...FOOD_LINK_COLUMNS].sort());
    expect(write.values).toMatchObject({
      link_url: ADDRESS,
      link_title: 'Salmon and Rice Pâté · Harbor Kitchen',
      link_site_name: 'harborkitchen.com',
      link_preview_status: 'ok',
    });
    expect(write.filters).toEqual([['eq', 'id', 'food-1'], ['is', 'link_added_at', null]]);
    expect(mockUpdates).toHaveLength(1);
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('a refused address is said in the sheet and nothing lands', async () => {
    const view = await open();
    await act(async () => { fireEvent.press(view.getByText('Paste a link')); });
    await paste(view, 'mailto:vet@example.com');
    expect(view.getByText('This doesn’t look like a web link. Copy the address from the page in your browser.')).toBeTruthy();
    expect(view.queryByTestId('food-link-row')).toBeNull();
  });

  it('opens exactly as pasted: nothing added to the address', async () => {
    mockRow = foodRow({ ...WITH_LINK, link_url: ADDRESS });
    const view = await open();
    expect(view.getByText(/^Added /)).toBeTruthy();
    await act(async () => { fireEvent.press(view.getByTestId('food-link-row')); });
    expect(openURL).toHaveBeenCalledWith(ADDRESS);
    choose('Open');
    await act(async () => { fireEvent.press(view.getByTestId('food-link-more')); });
    expect(openURL).toHaveBeenLastCalledWith(ADDRESS);
    expect(openURL).toHaveBeenCalledTimes(2);
  });

  it('the ⋯ menu offers Open, Replace, Copy link and Remove link', async () => {
    mockRow = foodRow(WITH_LINK);
    const view = await open();
    sheet.mockImplementationOnce(() => {});
    fireEvent.press(view.getByTestId('food-link-more'));
    const [opts] = sheet.mock.calls[0];
    expect(opts.options).toEqual(['Open', 'Replace', 'Copy link', 'Remove link', 'Cancel']);
    expect(opts.destructiveButtonIndex).toBe(3);
  });

  it('Copy link copies the address and says so', async () => {
    mockRow = foodRow(WITH_LINK);
    const view = await open();
    choose('Copy link');
    await act(async () => { fireEvent.press(view.getByTestId('food-link-more')); });
    expect(mockClipboard.setStringAsync).toHaveBeenCalledWith('https://old.example/food');
    expect(mockSnackbar).toHaveBeenCalledWith({ message: 'Link copied.' });
  });

  it('Remove leaves an in-place Undo; Undo puts the link back and Save writes no link', async () => {
    mockRow = foodRow(WITH_LINK);
    const view = await open();
    choose('Remove link');
    await act(async () => { fireEvent.press(view.getByTestId('food-link-more')); });
    expect(view.queryByTestId('food-link-row')).toBeNull();
    expect(view.getByText('Link removed. Save to remove it from this food.')).toBeTruthy();
    expect(view.getByText('Paste a link')).toBeTruthy();
    await act(async () => { fireEvent.press(view.getByTestId('food-link-undo')); });
    expect(view.getByTestId('food-link-row')).toBeTruthy();
    expect(view.queryByText('Link removed. Save to remove it from this food.')).toBeNull();
    await save(view);
    expect(linkWrites()).toEqual([]);
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('Remove then Save writes five NULLs, guarded on the stored date', async () => {
    mockRow = foodRow(WITH_LINK);
    const view = await open();
    choose('Remove link');
    await act(async () => { fireEvent.press(view.getByTestId('food-link-more')); });
    await save(view);
    const [write] = linkWrites();
    expect(write.values).toEqual({
      link_url: null, link_title: null, link_site_name: null, link_preview_status: null, link_added_at: null,
    });
    expect(write.filters).toEqual([['eq', 'id', 'food-1'], ['eq', 'link_added_at', T0]]);
  });

  it('Replace keeps one link, leaves an in-place Undo, and Undo brings the old one back', async () => {
    mockRow = foodRow(WITH_LINK);
    const view = await open();
    choose('Replace');
    await act(async () => { fireEvent.press(view.getByTestId('food-link-more')); });
    expect(view.getByText('Replace the link')).toBeTruthy();
    await paste(view, 'https://new.example/food');
    expect(view.getAllByTestId('food-link-row')).toHaveLength(1);
    expect(view.getByText('new.example')).toBeTruthy();
    expect(view.getByText('Link replaced. Save to keep the new one.')).toBeTruthy();
    await act(async () => { fireEvent.press(view.getByTestId('food-link-undo')); });
    expect(view.getByText('old.example')).toBeTruthy();
    expect(view.queryByText('Link replaced. Save to keep the new one.')).toBeNull();
    await save(view);
    expect(linkWrites()).toEqual([]);
  });

  it('a link another phone changed: nothing written, the owner is told, the screen stays', async () => {
    mockRow = foodRow(WITH_LINK);
    mockLinkWriteMatches = false;
    const view = await open();
    choose('Remove link');
    await act(async () => { fireEvent.press(view.getByTestId('food-link-more')); });
    await save(view);
    expect(alert).toHaveBeenCalledWith('The link changed on another device', expect.any(String));
    expect(router.back).not.toHaveBeenCalled();
    // The stored link is shown again (the re-read answered with it).
    expect(view.getByTestId('food-link-row')).toBeTruthy();
  });
  it('Save waits for a preview still in flight, and writes its title in the one write', async () => {
    let answer: (v: unknown) => void = () => {};
    mockReadLinkPreview.mockImplementationOnce(() => new Promise((r) => { answer = r as (v: unknown) => void; }) as never);
    const view = await open();
    await act(async () => { fireEvent.press(view.getByText('Paste a link')); });
    await paste(view, 'https://harborkitchen.com/pate');
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    expect(linkWrites()).toEqual([]);
    await act(async () => {
      answer({ preview: { status: 'ok', title: 'Pâté', imageUrl: null, kind: 'page' }, failure: null });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(linkWrites()).toHaveLength(1);
    expect(linkWrites()[0].values).toMatchObject({ link_title: 'Pâté', link_preview_status: 'ok' });
  });

  it('a failed field write stops before the link moves, and says so', async () => {
    mockRow = foodRow(WITH_LINK);
    mockFieldWriteFails = true;
    const view = await open();
    fireEvent.changeText(view.getByDisplayValue('Harbor Kitchen'), 'Harbor Kitchen Co');
    choose('Remove link');
    await act(async () => { fireEvent.press(view.getByTestId('food-link-more')); });
    await save(view);
    expect(linkWrites()).toEqual([]);
    expect(alert).toHaveBeenCalledWith('Could not save', expect.any(String));
    expect(router.back).not.toHaveBeenCalled();
  });

  it('a failed link write after the fields saved says the link is the part that did not save', async () => {
    mockRow = foodRow(WITH_LINK);
    mockLinkWriteFails = true;
    const view = await open();
    fireEvent.changeText(view.getByDisplayValue('Harbor Kitchen'), 'Harbor Kitchen Co');
    choose('Remove link');
    await act(async () => { fireEvent.press(view.getByTestId('food-link-more')); });
    await save(view);
    expect(alert).toHaveBeenCalledWith('Could not save the link', 'The rest of this food is saved. Try the link again in a moment.');
    expect(router.back).not.toHaveBeenCalled();
  });
});
