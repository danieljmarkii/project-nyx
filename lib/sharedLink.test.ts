// Share to Culprit's App Group hand-off (Links PR-11, CUL-3195; spec §3.3, criterion 16).
// Drives the real module over an in-memory file system: the App Group container and the
// app's sandbox are two folders in one map, as on the phone, and the "extension" writes the
// record the way ShareViewController.swift does.

const mockFiles = new Map<string, string>();
let mockUuid = 0;

function mockPathOf(parts: unknown[]): string {
  return parts.map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri)).join('/');
}

jest.mock('expo-file-system', () => {
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) { this.uri = mockPathOf(parts); }
    get exists(): boolean {
      for (const k of mockFiles.keys()) if (k.startsWith(`${this.uri}/`)) return true;
      return false;
    }
    create(): void { /* folders are implied by their files */ }
    delete(): void {
      for (const k of [...mockFiles.keys()]) if (k.startsWith(`${this.uri}/`)) mockFiles.delete(k);
    }
  }
  class File {
    uri: string;
    constructor(...parts: unknown[]) { this.uri = mockPathOf(parts); }
    get exists(): boolean { return mockFiles.has(this.uri); }
    textSync(): string {
      const t = mockFiles.get(this.uri);
      if (t === undefined) throw new Error('missing');
      return t;
    }
    write(text: string): void { mockFiles.set(this.uri, text); }
    delete(): void { mockFiles.delete(this.uri); }
  }
  return { Directory, File, Paths: { document: { uri: 'sandbox' } } };
});
const mockExclude = jest.fn((_uri: string) => true);
jest.mock('../modules/clip-backup', () => ({ ClipBackup: { excludeFromBackup: (uri: string) => mockExclude(uri) } }));
jest.mock('expo-crypto', () => ({ randomUUID: () => `token-${++mockUuid}` }));
let mockContainer: { uri: string } | null = { uri: 'group' };
jest.mock('./appGroup', () => ({ getAppGroupContainer: () => mockContainer }));

import {
  SHARED_LINK_FUTURE_SLACK_MS,
  SHARED_LINK_MAX_AGE_MS,
  SHARE_EXTENSION_WORDS,
  clearSharedLinkData,
  decideSharedLink,
  ensureShareBinding,
  takeSharedLink,
} from './sharedLink';

const DRIVE = 'https://drive.google.com/file/d/1AbC/view';
const NOW = 1_800_000_000_000;
const GROUP_BINDING = 'group/share/binding.json';
const GROUP_LINK = 'group/share/link.json';
const SANDBOX_BINDING = 'sandbox/share-binding.json';

/** What the extension does: read the App Group token, stamp it on the record. */
function extensionShares(address: string, at: number = NOW): boolean {
  const raw = mockFiles.get(GROUP_BINDING);
  if (!raw) return false; // "Open Culprit first", nothing written
  const { token } = JSON.parse(raw) as { token: string };
  mockFiles.set(GROUP_LINK, JSON.stringify({ v: 1, token, address, at }));
  return true;
}

beforeEach(() => {
  mockFiles.clear();
  mockUuid = 0;
  mockContainer = { uri: 'group' };
});

describe('the binding', () => {
  it('puts only a random token in the App Group, and the account beside it in the sandbox', () => {
    ensureShareBinding('user-a');
    expect(JSON.parse(mockFiles.get(GROUP_BINDING)!)).toEqual({ v: 1, token: 'token-1' });
    expect(mockFiles.get(GROUP_BINDING)).not.toContain('user-a');
    expect(JSON.parse(mockFiles.get(SANDBOX_BINDING)!)).toEqual({ v: 1, token: 'token-1', userId: 'user-a' });
  });

  it('keeps this account’s token, so a share in flight survives a token refresh', () => {
    ensureShareBinding('user-a', NOW);
    extensionShares(DRIVE);
    ensureShareBinding('user-a', NOW);
    expect(JSON.parse(mockFiles.get(GROUP_BINDING)!).token).toBe('token-1');
    expect(takeSharedLink('user-a', NOW)).toEqual({ kind: 'link', address: DRIVE });
  });

  it('another account gets a new token, and a share waiting under the old one goes', () => {
    ensureShareBinding('user-a');
    extensionShares(DRIVE);
    ensureShareBinding('user-b');
    expect(JSON.parse(mockFiles.get(GROUP_BINDING)!).token).toBe('token-2');
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
    expect(takeSharedLink('user-b', NOW)).toEqual({ kind: 'none' });
  });

  it('keeps the token and the binding out of the backup, also for a binding already in place', () => {
    ensureShareBinding('user-a');
    mockExclude.mockClear();
    ensureShareBinding('user-a');
    expect(mockExclude).toHaveBeenCalledWith('group/share');
    expect(mockExclude).toHaveBeenCalledWith('sandbox/share-binding.json');
  });

  it('a share Culprit never opened for is swept once past the bound, while signed in', () => {
    ensureShareBinding('user-a', NOW);
    extensionShares(DRIVE, NOW);
    ensureShareBinding('user-a', NOW + SHARED_LINK_MAX_AGE_MS);
    expect(mockFiles.has(GROUP_LINK)).toBe(true);
    ensureShareBinding('user-a', NOW + SHARED_LINK_MAX_AGE_MS + 1);
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
    // A record stamped ahead of the clock is swept too.
    extensionShares(DRIVE, NOW + SHARED_LINK_MAX_AGE_MS + 1 + SHARED_LINK_FUTURE_SLACK_MS + 1);
    ensureShareBinding('user-a', NOW + SHARED_LINK_MAX_AGE_MS + 1);
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
    // The token stays: the sweep never re-binds the same account.
    expect(JSON.parse(mockFiles.get(GROUP_BINDING)!).token).toBe('token-1');
  });

  it('no App Group (Android, or a build without it): writes nothing, takes nothing', () => {
    mockContainer = null;
    ensureShareBinding('user-a');
    expect(mockFiles.size).toBe(0);
    expect(takeSharedLink('user-a', NOW)).toEqual({ kind: 'none' });
  });
});

describe('the take: bound to the sharing account, once', () => {
  it('hands over the address to the account that shared it, and deletes the record', () => {
    ensureShareBinding('user-a');
    extensionShares(DRIVE);
    expect(takeSharedLink('user-a', NOW + 5_000)).toEqual({ kind: 'link', address: DRIVE });
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
    // A second open of the route finds nothing.
    expect(takeSharedLink('user-a', NOW + 6_000)).toEqual({ kind: 'none' });
  });

  it('signed out: the extension finds no token and writes nothing', () => {
    ensureShareBinding('user-a');
    clearSharedLinkData();
    expect(extensionShares(DRIVE)).toBe(false);
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
  });

  it('a record left under account A never reaches account B, and is deleted', () => {
    ensureShareBinding('user-a');
    extensionShares(DRIVE);
    // B signs in on this phone with A's files still there (no wipe ran: the worst case).
    mockFiles.set(SANDBOX_BINDING, JSON.stringify({ v: 1, token: 'token-9', userId: 'user-b' }));
    expect(takeSharedLink('user-b', NOW)).toEqual({ kind: 'dropped', reason: 'other-account' });
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
  });

  it('a token rewritten late for the account that left is not the next account’s', () => {
    // A screen still mounted after A's sign-out wrote A's binding back; B has not refreshed it.
    ensureShareBinding('user-a');
    extensionShares(DRIVE);
    expect(takeSharedLink('user-b', NOW)).toEqual({ kind: 'dropped', reason: 'other-account' });
  });

  it('with no one signed in, nothing is handed over, and the record still goes', () => {
    ensureShareBinding('user-a');
    extensionShares(DRIVE);
    expect(takeSharedLink(null, NOW)).toEqual({ kind: 'dropped', reason: 'signed-out' });
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
  });

  it('a share Culprit did not open for is dropped once it is older than the bound', () => {
    ensureShareBinding('user-a');
    extensionShares(DRIVE, NOW - SHARED_LINK_MAX_AGE_MS - 1);
    expect(takeSharedLink('user-a', NOW)).toEqual({ kind: 'dropped', reason: 'stale' });
    ensureShareBinding('user-a');
    extensionShares(DRIVE, NOW - SHARED_LINK_MAX_AGE_MS);
    expect(takeSharedLink('user-a', NOW)).toEqual({ kind: 'link', address: DRIVE });
  });

  it('a record stamped in the future past the slack is dropped', () => {
    ensureShareBinding('user-a');
    extensionShares(DRIVE, NOW + SHARED_LINK_FUTURE_SLACK_MS + 1);
    expect(takeSharedLink('user-a', NOW)).toEqual({ kind: 'dropped', reason: 'stale' });
  });

  it('an unreadable record is dropped and deleted, never handed on', () => {
    ensureShareBinding('user-a');
    mockFiles.set(GROUP_LINK, '{"v":1,"token":');
    expect(takeSharedLink('user-a', NOW)).toEqual({ kind: 'dropped', reason: 'unreadable' });
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
  });
});

describe('decideSharedLink (pure)', () => {
  const binding = JSON.stringify({ v: 1, token: 't', userId: 'u' });
  const record = (o: Record<string, unknown>) => JSON.stringify({ v: 1, token: 't', address: DRIVE, at: NOW, ...o });

  it.each([
    ['wrong version', record({ v: 2 })],
    ['no token', record({ token: '' })],
    ['no address', record({ address: '' })],
    ['no time', record({ at: 'later' })],
  ])('%s: unreadable', (_label, raw) => {
    expect(decideSharedLink({ rawRecord: raw, rawBinding: binding, userId: 'u', nowMs: NOW }))
      .toEqual({ kind: 'dropped', reason: 'unreadable' });
  });

  it('no sandbox binding: other account (errs toward saving nothing)', () => {
    expect(decideSharedLink({ rawRecord: record({}), rawBinding: null, userId: 'u', nowMs: NOW }))
      .toEqual({ kind: 'dropped', reason: 'other-account' });
  });
});

describe('the sign-out wipe', () => {
  it('removes the token, any waiting address and the sandbox binding', () => {
    ensureShareBinding('user-a');
    extensionShares(DRIVE);
    clearSharedLinkData();
    expect(mockFiles.size).toBe(0);
  });

  it('with nothing there, it does nothing and never throws', () => {
    expect(() => clearSharedLinkData()).not.toThrow();
    mockContainer = null;
    expect(() => clearSharedLinkData()).not.toThrow();
  });
});

describe('the extension’s words', () => {
  it('every refusal says nothing was saved, with no exclamation mark', () => {
    const bodies = [
      SHARE_EXTENSION_WORDS.signInBody,
      SHARE_EXTENSION_WORDS.notALinkBody,
      SHARE_EXTENSION_WORDS.failedBody,
      SHARE_EXTENSION_WORDS.notOpenedBody,
    ];
    for (const b of bodies) expect(b).toMatch(/Nothing was saved\.$/);
    for (const w of Object.values(SHARE_EXTENSION_WORDS)) expect(w).not.toContain('!');
  });
});
