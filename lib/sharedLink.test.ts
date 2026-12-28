// Share to Culprit's App Group hand-off (Links PR-11, CUL-3195; spec §3.3, criterion 16).
// Drives the real module over an in-memory file system: the App Group container and the
// app's sandbox are two folders in one map, as on the phone, and the "extension" writes the
// record the way ShareViewController.swift does.

const mockFiles = new Map<string, string>();
let mockUuid = 0;
/** How many folder deletes fail before one succeeds (CUL-3254: a wipe that half fails). */
let mockDirDeleteFailures = 0;
/** How many writes to the App Group token fail (a blank that itself fails). */
let mockTokenWriteFailures = 0;
/** Folders deleted and not since created: a write into one fails, as on the phone. */
const mockDeletedDirs = new Set<string>();
/** The App Group token file's content at each folder delete attempt, to pin the order. */
const mockTokenAtDelete: (string | undefined)[] = [];

function mockPathOf(parts: unknown[]): string {
  return parts.map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri)).join('/');
}

jest.mock('expo-file-system', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { late } = require('./lateFile.testutil') as typeof import('./lateFile.testutil');
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) { this.uri = mockPathOf(parts); }
    get exists(): boolean {
      for (const k of mockFiles.keys()) if (k.startsWith(`${this.uri}/`)) return true;
      return false;
    }
    create(): void { mockDeletedDirs.delete(this.uri); }
    delete(): void {
      mockTokenAtDelete.push(mockFiles.get(`${this.uri}/binding.json`));
      if (mockDirDeleteFailures > 0) {
        mockDirDeleteFailures -= 1;
        throw new Error('EBUSY');
      }
      for (const k of [...mockFiles.keys()]) if (k.startsWith(`${this.uri}/`)) mockFiles.delete(k);
      mockDeletedDirs.add(this.uri);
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
    write(text: string): Promise<void> { return late(() => this.writeSync(text)); }
    writeSync(text: string): void {
      if (mockDeletedDirs.has(this.uri.slice(0, this.uri.lastIndexOf('/')))) throw new Error('ENOENT');
      if (this.uri.endsWith('/share/binding.json') && mockTokenWriteFailures > 0) {
        mockTokenWriteFailures -= 1;
        throw new Error('EIO');
      }
      mockFiles.set(this.uri, text);
    }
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
  clearSharedLinkOnReturn,
  clearSharedLinkWithoutSession,
  decideSharedLink,
  ensureShareBinding,
  takeSharedLink,
} from './sharedLink';

const DRIVE = 'https://drive.google.com/file/d/1AbC/view';
const NOW = 1_800_000_000_000;
const GROUP_BINDING = 'group/share/binding.json';
const GROUP_LINK = 'group/share/link.json';
const SANDBOX_BINDING = 'sandbox/share-binding.json';

/** The extension's `readBindingToken`: a missing, unreadable or empty token is none. */
function extensionReadsToken(): string | null {
  const raw = mockFiles.get(GROUP_BINDING);
  if (!raw) return null;
  try {
    const { token } = JSON.parse(raw) as { token?: unknown };
    return typeof token === 'string' && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

/**
 * What the extension does: read the App Group token, stamp it on the record (never recreating
 * a wiped folder, so that write fails), read the token again and remove the record if it went
 * (CUL-3253). `between` runs where a sign-out's wipe can land: after the token read, before the
 * write. `legacy: true` is PR-11's extension, which recreated the folder, wrote and left.
 */
function extensionShares(
  address: string,
  at: number = NOW,
  opts: { between?: () => void; legacy?: boolean } = {},
): boolean {
  const token = extensionReadsToken();
  if (!token) return false; // "Open Culprit first", nothing written
  opts.between?.();
  if (opts.legacy) mockDeletedDirs.delete('group/share'); // createDirectory
  else if (mockDeletedDirs.has('group/share')) return false; // the write fails: "Open Culprit first"
  mockFiles.set(GROUP_LINK, JSON.stringify({ v: 1, token, address, at }));
  if (!opts.legacy && extensionReadsToken() !== token) {
    mockFiles.delete(GROUP_LINK); // "Open Culprit first"
    return false;
  }
  return true;
}

beforeEach(() => {
  mockFiles.clear();
  mockUuid = 0;
  mockDirDeleteFailures = 0;
  mockTokenWriteFailures = 0;
  mockDeletedDirs.clear();
  mockTokenAtDelete.length = 0;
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

  it('a folder delete that fails once is tried again (CUL-3254)', () => {
    ensureShareBinding('user-a');
    extensionShares(DRIVE);
    mockDirDeleteFailures = 1;
    clearSharedLinkData();
    expect(mockFiles.size).toBe(0);
    // The second try removed the folder itself, not only its files.
    expect(mockDeletedDirs.has('group/share')).toBe(true);
  });

  it('a folder that outlives both deletes leaves no token and no address, so the extension says Open Culprit first (CUL-3254)', () => {
    ensureShareBinding('user-a');
    extensionShares(DRIVE);
    mockDirDeleteFailures = 2;
    expect(() => clearSharedLinkData()).not.toThrow();
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
    expect(mockFiles.has(SANDBOX_BINDING)).toBe(false);
    expect(extensionReadsToken()).toBeNull();
    expect(extensionShares(DRIVE)).toBe(false);
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
  });

  it('blanks the token before the first folder delete, so a wipe cut short still refuses', () => {
    ensureShareBinding('user-a');
    clearSharedLinkData();
    expect(mockTokenAtDelete.length).toBeGreaterThan(0);
    expect(JSON.parse(mockTokenAtDelete[0]!)).toEqual({ v: 1, token: '' });
  });

  it('a blank that fails and a folder that will not go still leave the extension no token', () => {
    ensureShareBinding('user-a');
    mockTokenWriteFailures = 1;
    mockDirDeleteFailures = 2;
    expect(() => clearSharedLinkData()).not.toThrow();
    expect(extensionReadsToken()).toBeNull();
    expect(extensionShares(DRIVE)).toBe(false);
  });

  it('the next account after a half-failed wipe gets a fresh token, never the blank one', () => {
    ensureShareBinding('user-a');
    mockDirDeleteFailures = 2;
    clearSharedLinkData();
    ensureShareBinding('user-b');
    expect(JSON.parse(mockFiles.get(GROUP_BINDING)!)).toEqual({ v: 1, token: 'token-2' });
    expect(extensionShares(DRIVE)).toBe(true);
    expect(takeSharedLink('user-b', NOW)).toEqual({ kind: 'link', address: DRIVE });
  });
});

describe('a share that lands as the sign-out wipes (CUL-3253)', () => {
  it('the extension never writes into a folder the wipe removed', () => {
    ensureShareBinding('user-a');
    expect(extensionShares(DRIVE, NOW, { between: () => clearSharedLinkData() })).toBe(false);
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
  });

  it('the extension reads the token again and removes its record when a wipe that kept the folder came between', () => {
    ensureShareBinding('user-a');
    mockDirDeleteFailures = 2;
    // The folder outlives the wipe, so the write lands; the re-read finds no token.
    expect(extensionShares(DRIVE, NOW, { between: () => clearSharedLinkData() })).toBe(false);
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
  });

  it('the extension reads the token again and removes its record when another account signed in between', () => {
    ensureShareBinding('user-a');
    const between = (): void => {
      clearSharedLinkData();
      ensureShareBinding('user-b');
    };
    expect(extensionShares(DRIVE, NOW, { between })).toBe(false);
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
  });

  it('a record that outlived the wipe anyway is deleted the next time the app opens with no session', () => {
    ensureShareBinding('user-a');
    // PR-11's extension (it recreated the folder and never read the token again), or a wipe
    // landing after the re-read: the record outlives the wipe.
    extensionShares(DRIVE, NOW, { between: () => clearSharedLinkData(), legacy: true });
    expect(mockFiles.has(GROUP_LINK)).toBe(true);
    clearSharedLinkWithoutSession();
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
  });

  it('a session-less start blanks a token a half-failed wipe left, so the extension refuses', () => {
    ensureShareBinding('user-a');
    // Only the sandbox went: the App Group token survived (CUL-3254's state, before its fix).
    mockFiles.delete(SANDBOX_BINDING);
    clearSharedLinkWithoutSession();
    expect(extensionShares(DRIVE)).toBe(false);
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
  });

  it('a return after a sign-out sweeps a record that outlived the wipe; after a sign-in it does not', () => {
    ensureShareBinding('user-a');
    // The sign-out: its wipe, whose last share step marks the hand-off signed out.
    extensionShares(DRIVE, NOW, { between: () => { clearSharedLinkData(); clearSharedLinkWithoutSession(); }, legacy: true });
    expect(mockFiles.has(GROUP_LINK)).toBe(true);
    clearSharedLinkOnReturn();
    expect(mockFiles.has(GROUP_LINK)).toBe(false);
    // An account adopted: a share stamped with its token waits for its sheet.
    ensureShareBinding('user-b');
    extensionShares(DRIVE);
    clearSharedLinkOnReturn();
    expect(takeSharedLink('user-b', NOW)).toEqual({ kind: 'link', address: DRIVE });
  });

  it('a return before any no-session decision (a kept session still restoring) leaves a share alone', () => {
    jest.isolateModules(() => {
      // A fresh module: nothing decided yet, as on an offline start that kept its session.
      const fresh = jest.requireActual<typeof import('./sharedLink')>('./sharedLink');
      mockFiles.set(GROUP_BINDING, JSON.stringify({ v: 1, token: 'kept' }));
      mockFiles.set(SANDBOX_BINDING, JSON.stringify({ v: 1, token: 'kept', userId: 'user-a' }));
      expect(extensionShares(DRIVE)).toBe(true);
      fresh.clearSharedLinkOnReturn();
      expect(mockFiles.has(GROUP_LINK)).toBe(true);
      expect(extensionReadsToken()).toBe('kept');
      expect(fresh.takeSharedLink('user-a', NOW)).toEqual({ kind: 'link', address: DRIVE });
    });
  });

  it('runs on the cold start that found no stored session, at sign-out, and on a return with no session', () => {
    // No render harness covers the root layout's session decision; the wiring is pinned here.
    const { readFileSync } = jest.requireActual<typeof import('fs')>('fs');
    const { join } = jest.requireActual<typeof import('path')>('path');
    const layout = readFileSync(join(__dirname, '..', 'app', '_layout.tsx'), 'utf8');
    const start = layout.indexOf("} else if (decision === 'to-auth') {");
    expect(start).toBeGreaterThan(-1);
    const branch = layout.slice(start, layout.indexOf('} else {', start));
    expect(branch).toContain('clearSharedLinkWithoutSession();');
    // Every wipe marks it too (lib/session.ts, pinned in lib/session.test.ts), so the layout
    // calls it once.
    expect(layout.match(/clearSharedLinkWithoutSession\(\)/g)).toHaveLength(1);
    // The foreground return, inside the went-active branch.
    const ret = layout.slice(layout.indexOf('if (appActive && !prevActive.current) {'));
    // Only with no session in the store: a flag left by a wipe is never a reason to sweep for
    // an account the store holds.
    expect(ret.slice(0, ret.indexOf('prevActive.current = appActive;')))
      .toContain('if (!useAuthStore.getState().session) clearSharedLinkOnReturn();');
    expect(layout.match(/clearSharedLinkOnReturn\(\)/g)).toHaveLength(1);
  });

  it('a session-less start with nothing waiting, or no App Group, writes nothing and never throws', () => {
    expect(() => clearSharedLinkWithoutSession()).not.toThrow();
    expect(mockFiles.size).toBe(0);
    mockContainer = null;
    expect(() => clearSharedLinkWithoutSession()).not.toThrow();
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
