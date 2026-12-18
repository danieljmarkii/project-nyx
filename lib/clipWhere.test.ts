// CUL-3232: with *On your other iPhone* switched on, a holder id counts as another install's
// only once this install's own id is KNOWN. A card's first frame comes before the keychain
// read lands, and a keychain can be unreadable; either way a named holder may be this phone's
// own, so the line claims no particular phone until the read answers.

const mockHolder = { readable: true, id: null as string | null, epoch: 0 };
jest.mock('./phoneClips', () => ({
  clipFile: jest.fn(), clipThumbFile: jest.fn(),
  existingHolderIdFor: jest.fn(async () => ({ readable: mockHolder.readable, id: mockHolder.id })),
  holderSlotEpochNow: () => mockHolder.epoch,
}));
const mockAuth = { session: { user: { id: 'user-a' } } as { user: { id: string } } | null };
jest.mock('../store/authStore', () => ({ useAuthStore: { getState: () => mockAuth } }));

import { clipPlaceOf, readThisHolderId, __resetClipWhereForTests } from './clipWhere';

const MINE = '8ba2548d-25b7-4761-9f93-1720ca5a73ad';
const THEIRS = '2f9d1c3e-6a1b-4c2d-9e8f-7a6b5c4d3e2f';
const NONE = { video: null, thumb: null };
const marker = (holder_id: string | null) => ({ local_uri: null, holder_id });

beforeEach(() => {
  __resetClipWhereForTests();
  mockHolder.readable = true;
  mockHolder.id = null;
  mockHolder.epoch = 0;
  mockAuth.session = { user: { id: 'user-a' } };
});

describe('a holder is another install\'s only once this install\'s id is known', () => {
  it('before the keychain read, a named holder claims no phone: it may be this one', () => {
    expect(clipPlaceOf(marker(MINE), NONE, null)).toEqual({ kind: 'elsewhere', holderOther: false });
  });

  it('once read as "this install has no id", a named holder is another install', async () => {
    expect(await readThisHolderId()).toBeNull();
    expect(clipPlaceOf(marker(THEIRS), NONE, null)).toEqual({ kind: 'elsewhere', holderOther: true });
  });

  it('once read, this install\'s own id is gone from this phone, even on a frame that passed null', async () => {
    mockHolder.id = MINE;
    await readThisHolderId();
    expect(clipPlaceOf(marker(MINE), NONE, null)).toEqual({ kind: 'gone' });
    expect(clipPlaceOf(marker(THEIRS), NONE, null)).toEqual({ kind: 'elsewhere', holderOther: true });
  });

  it('a keychain that cannot be read leaves it unknown', async () => {
    mockHolder.readable = false;
    await readThisHolderId();
    expect(clipPlaceOf(marker(THEIRS), NONE, null)).toEqual({ kind: 'elsewhere', holderOther: false });
  });

  it('a read for another account never answers for this one', async () => {
    mockAuth.session = { user: { id: 'user-b' } };
    await readThisHolderId();
    mockAuth.session = { user: { id: 'user-a' } };
    expect(clipPlaceOf(marker(THEIRS), NONE, null)).toEqual({ kind: 'elsewhere', holderOther: false });
  });

  it('a "no id" read goes stale when this install mints its first id: its clip is never another iPhone\'s', async () => {
    expect(await readThisHolderId()).toBeNull();
    // The owner saves a first clip: the slot is made (lib/phoneClips.ts moves the epoch).
    mockHolder.epoch += 1;
    // A card still holding the old null: this install's own clip, its file gone.
    expect(clipPlaceOf(marker(MINE), NONE, null)).toEqual({ kind: 'elsewhere', holderOther: false });
    mockHolder.id = MINE;
    await readThisHolderId();
    expect(clipPlaceOf(marker(MINE), NONE, null)).toEqual({ kind: 'gone' });
  });

  it('no holder named is never another iPhone', async () => {
    await readThisHolderId();
    expect(clipPlaceOf(marker(null), NONE, null)).toEqual({ kind: 'elsewhere', holderOther: false });
  });
});
