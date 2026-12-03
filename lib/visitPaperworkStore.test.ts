import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  VISIT_PAPERWORK_STORAGE_KEY,
  clearVisitPaperwork,
  forgetPaperwork,
  readPaperworkFor,
  rememberPaperwork,
} from './visitPaperwork';

// CUL-2975: the in-room paperwork pointers, against the real AsyncStorage mock (the sibling
// `visitPaperwork.test.ts` stubs AsyncStorage wholesale for the capture). A read that throws
// is not an empty store: a write built on it would drop every other appointment's pointers,
// and their documents would stay filed but unlinked from their visit.
jest.mock('./sync', () => ({ syncPendingVetDocuments: jest.fn(() => Promise.resolve()) }));
jest.mock('./db', () => ({ getDb: jest.fn() }));
jest.mock('./storage', () => ({ compressForUpload: jest.fn(), persistCapture: jest.fn((uri: string) => uri) }));
jest.mock('./vetDocumentPickers', () => ({ pickVetImages: jest.fn(), pickVetPdfs: jest.fn() }));

beforeEach(async () => {
  await clearVisitPaperwork();
  await AsyncStorage.clear();
});

describe('the paperwork pointers', () => {
  it('reads back what was remembered, per appointment', async () => {
    await rememberPaperwork('a-1', 'g-1');
    await rememberPaperwork('a-1', 'g-2');
    await rememberPaperwork('a-2', 'g-3');
    expect(await readPaperworkFor('a-1')).toEqual(['g-1', 'g-2']);
    expect(await readPaperworkFor('a-2')).toEqual(['g-3']);
    expect(await readPaperworkFor('a-3')).toEqual([]);
  });

  it('a read that throws is not an empty store: the write does not land and no other appointment is erased', async () => {
    await rememberPaperwork('a-1', 'g-1');
    await rememberPaperwork('a-2', 'g-2');
    const before = await AsyncStorage.getItem(VISIT_PAPERWORK_STORAGE_KEY);
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await rememberPaperwork('a-3', 'g-3');
    expect(await AsyncStorage.getItem(VISIT_PAPERWORK_STORAGE_KEY)).toBe(before);
    expect(await readPaperworkFor('a-1')).toEqual(['g-1']);
    expect(await readPaperworkFor('a-2')).toEqual(['g-2']);
  });

  // A pin on the guard, not a failing-without-it test: a read that throws used to read as
  // `{}`, where the appointment is absent, so the forget returned early either way.
  it('a forget over a read that throws erases nothing', async () => {
    await rememberPaperwork('a-1', 'g-1');
    await rememberPaperwork('a-2', 'g-2');
    const before = await AsyncStorage.getItem(VISIT_PAPERWORK_STORAGE_KEY);
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await forgetPaperwork('a-2');
    expect(await AsyncStorage.getItem(VISIT_PAPERWORK_STORAGE_KEY)).toBe(before);
    expect(await readPaperworkFor('a-1')).toEqual(['g-1']);
  });
});

// CUL-2979: every change to the pointers waits its turn, sign-out's wipe included. Each test
// starts its writers in one frame, without awaiting between, which is how the app reaches them
// (a capture's remember beside a Save's forget, or a remember still running when sign-out wipes).
describe('one change at a time', () => {
  it('a remember that started before sign-out cannot put the old account’s pointers back after the wipe', async () => {
    await rememberPaperwork('a-old', 'g-old');
    const remember = rememberPaperwork('a-1', 'g-1');
    const wipe = clearVisitPaperwork();
    await Promise.all([remember, wipe]);
    expect(await AsyncStorage.getItem(VISIT_PAPERWORK_STORAGE_KEY)).toBeNull();
    expect(await readPaperworkFor('a-old')).toEqual([]);
    expect(await readPaperworkFor('a-1')).toEqual([]);
  });

  it('a forget after Save and a remember for another visit both land', async () => {
    await rememberPaperwork('a-1', 'g-1');
    await rememberPaperwork('a-2', 'g-2');
    const results = await Promise.all([forgetPaperwork('a-1'), rememberPaperwork('a-2', 'g-3')]);
    expect(results[1]).toBe(true);
    expect(await readPaperworkFor('a-1')).toEqual([]);
    expect(await readPaperworkFor('a-2')).toEqual(['g-2', 'g-3']);
  });

  it('two remembers in one frame both land', async () => {
    await Promise.all([rememberPaperwork('a-1', 'g-1'), rememberPaperwork('a-2', 'g-2')]);
    expect(await readPaperworkFor('a-1')).toEqual(['g-1']);
    expect(await readPaperworkFor('a-2')).toEqual(['g-2']);
  });
});

describe('a remember says whether it landed', () => {
  it('true when written, and true again when already there', async () => {
    expect(await rememberPaperwork('a-1', 'g-1')).toBe(true);
    expect(await rememberPaperwork('a-1', 'g-1')).toBe(true);
  });

  it('false over a read that throws', async () => {
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    expect(await rememberPaperwork('a-1', 'g-1')).toBe(false);
  });

  it('false over a write that throws', async () => {
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
    expect(await rememberPaperwork('a-1', 'g-1')).toBe(false);
    expect(await readPaperworkFor('a-1')).toEqual([]);
  });
});
