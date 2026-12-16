// Links PR-04 (CUL-3182): what a preview read may write, and the read that outlived its
// session (CUL-3236 instance 2). The reader and the writer are mocked; the rule under test is
// this module's: Add never waits, the answer lands on the row Add made, and a read whose
// sign-out epoch moved writes nothing and leaves no thumbnail behind.

const mockUpdate = jest.fn().mockResolvedValue(undefined);
jest.mock('./eventLinks', () => ({ updateEventLink: (...a: unknown[]) => mockUpdate(...a) }));

const mockReadPreview = jest.fn();
const mockReadThumb = jest.fn();
jest.mock('./linkPreview', () => ({
  readLinkPreview: (...a: unknown[]) => mockReadPreview(...a),
  readLinkThumbnail: (...a: unknown[]) => mockReadThumb(...a),
  thumbnailDirectory: () => ({ exists: false, list: () => [] }),
}));

let mockLive = true;
jest.mock('./db', () => ({
  getDb: () => ({ getFirstAsync: jest.fn(async () => (mockLive ? { id: 'row-1' } : null)) }),
}));

const mockDeleted: string[] = [];
jest.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    mockUri: string;
    constructor(u: string) { this.mockUri = u; }
    delete() { mockDeleted.push(this.mockUri); }
  },
  Directory: class {},
}));

import { notifySignedOut } from './signOutEpoch';
import { applyLinkRead, startLinkRead } from './linkPreviewRun';

const ADDR = 'https://www.youtube.com/watch?v=abcdefg';
const OK = { status: 'ok', title: 'A cat coughing', imageUrl: 'https://i.ytimg.com/vi/abcdefg/hq.jpg', kind: 'video' };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDeleted.length = 0;
  mockLive = true;
});

it('writes the answer onto the row, host from the address, and fetches the thumbnail', async () => {
  mockReadPreview.mockResolvedValue({ preview: OK, failure: null });
  mockReadThumb.mockResolvedValue({ uri: 'file:///t/link-thumbs/row-1.jpg', failure: null });
  const applied = await applyLinkRead('row-1', startLinkRead(ADDR), { thumbnail: true });
  expect(mockUpdate).toHaveBeenCalledWith('row-1', {
    title: 'A cat coughing', site_name: 'YouTube', kind: 'video', preview_status: 'ok',
  });
  expect(mockReadThumb).toHaveBeenCalledWith(OK.imageUrl, 'row-1');
  expect(applied).toEqual({ preview: OK, offline: false, thumbUri: 'file:///t/link-thumbs/row-1.jpg' });
});

it('a private link stores no title and fetches no thumbnail', async () => {
  mockReadPreview.mockResolvedValue({ preview: { status: 'private', title: null, imageUrl: null, kind: 'unknown' }, failure: null });
  await applyLinkRead('row-1', startLinkRead('https://drive.google.com/file/d/x/view'), { thumbnail: true });
  expect(mockUpdate).toHaveBeenCalledWith('row-1', expect.objectContaining({ title: null, preview_status: 'private' }));
  expect(mockReadThumb).not.toHaveBeenCalled();
});

it('a network failure is offline at add: the host card, said once', async () => {
  mockReadPreview.mockResolvedValue({ preview: { status: 'none', title: null, imageUrl: null, kind: 'video' }, failure: 'network' });
  const applied = await applyLinkRead('row-1', startLinkRead(ADDR), { thumbnail: true });
  expect(applied?.offline).toBe(true);
  expect(mockUpdate).toHaveBeenCalledWith('row-1', expect.objectContaining({ preview_status: 'none' }));
});

it('with the rich card off no thumbnail is read', async () => {
  mockReadPreview.mockResolvedValue({ preview: OK, failure: null });
  await applyLinkRead('row-1', startLinkRead(ADDR), { thumbnail: false });
  expect(mockReadThumb).not.toHaveBeenCalled();
});

describe('a link removed while its read was in flight', () => {
  it('fetches no thumbnail for a removed row', async () => {
    mockReadPreview.mockResolvedValue({ preview: OK, failure: null });
    mockLive = false;
    const applied = await applyLinkRead('row-1', startLinkRead(ADDR), { thumbnail: true });
    expect(mockReadThumb).not.toHaveBeenCalled();
    expect(applied?.thumbUri).toBeNull();
  });

  it('deletes a thumbnail whose row was removed while the image was read', async () => {
    mockReadPreview.mockResolvedValue({ preview: OK, failure: null });
    const thumb = deferred<unknown>();
    mockReadThumb.mockReturnValue(thumb.promise);
    const pending = applyLinkRead('row-1', startLinkRead(ADDR), { thumbnail: true });
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    mockLive = false;
    thumb.resolve({ uri: 'file:///t/link-thumbs/row-1.jpg', failure: null });
    expect((await pending)?.thumbUri).toBeNull();
    expect(mockDeleted).toEqual(['file:///t/link-thumbs/row-1.jpg']);
  });
});

describe('a read that outlived its session (CUL-3236)', () => {
  it('writes nothing when the sign-out came while the page was read', async () => {
    const page = deferred<unknown>();
    mockReadPreview.mockReturnValue(page.promise);
    const read = startLinkRead(ADDR);
    notifySignedOut();
    page.resolve({ preview: OK, failure: null });
    expect(await applyLinkRead('row-1', read, { thumbnail: true })).toBeNull();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockReadThumb).not.toHaveBeenCalled();
  });

  it('deletes a thumbnail that landed after the sign-out, and returns nothing', async () => {
    mockReadPreview.mockResolvedValue({ preview: OK, failure: null });
    const thumb = deferred<unknown>();
    mockReadThumb.mockReturnValue(thumb.promise);
    const pending = applyLinkRead('row-1', startLinkRead(ADDR), { thumbnail: true });
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    notifySignedOut();
    thumb.resolve({ uri: 'file:///t/link-thumbs/row-1.jpg', failure: null });
    expect(await pending).toBeNull();
    expect(mockDeleted).toEqual(['file:///t/link-thumbs/row-1.jpg']);
  });
});
