// Share to Culprit: the App Group hand-off (Links PR-11, CUL-3195; spec
// docs/nyx-links-requirements.md §3.3, criterion 16).
//
// THE PATH. Drive's, Dropbox's or Safari's share sheet → the share extension
// (plugins/shareExtension/ShareViewController.swift) → one file in the App Group →
// `nyx:///add-link?src=share` → `app/add-link.tsx` takes the file once, here, and raises the
// *Add to which log?* sheet. Nothing is saved until the owner confirms in that sheet.
//
// WHY A FILE, NOT THE URL. An address can be the key to a private clip (§6), and a deep link
// is firable by any app, logged by the system and serialised into navigation state. So the
// URL that opens the app carries only `src=share`; the address waits in the App Group, which
// only Culprit and its extensions can read.
//
// BOUND TO THE SHARING ACCOUNT. While an account is signed in the app keeps a random token in
// two places: in the App Group (`share/binding.json`, the extension reads it and stamps it on
// the record) and in the app's own sandbox beside the account it was made for
// (`share-binding.json`, which the extension cannot read). A record is accepted only when its
// token is the one this sandbox file holds for THIS account. So:
//   - signed out: the sign-out wipe removed the App Group token, the extension finds none,
//     saves nothing and says so;
//   - another account signed in since the share: its token is new, the record's is not, and
//     the record is dropped;
//   - a token rewritten late by a screen still mounted after a sign-out names the account
//     that left, so the next account's first `ensureShareBinding` mints a new one.
// No account id ever reaches the App Group: the shared container holds only the random token.
//
// ONE TAKE. The record is deleted BEFORE it is read, whatever it says, so an address never
// waits in the App Group past the app's first look, and a second open of the route finds
// nothing. A record older than SHARED_LINK_MAX_AGE_MS is dropped: the owner shared it, Culprit
// did not open, and the moment has gone.
//
// NEVER LOGGED. No address is written to a log, a crash report or analytics (§4.2): the
// warnings here name the step, never the content.

import { Directory, File, Paths } from 'expo-file-system';
import * as Crypto from 'expo-crypto';

import { ClipBackup } from '../modules/clip-backup';
import { getAppGroupContainer } from './appGroup';

/** The App Group folder the extension writes to. Mirrored in ShareViewController.swift. */
export const SHARE_DIR = 'share';
export const SHARE_BINDING_FILE = 'binding.json';
export const SHARE_LINK_FILE = 'link.json';
/** The app's own record of whose token it is. In the sandbox; the extension cannot read it. */
export const SANDBOX_BINDING_FILE = 'share-binding.json';
export const SHARED_LINK_VERSION = 1;
/** A share older than this is dropped: Culprit did not open when it was shared. */
export const SHARED_LINK_MAX_AGE_MS = 10 * 60 * 1000;
/** A record stamped this far in the future is a clock that moved, and is dropped. */
export const SHARED_LINK_FUTURE_SLACK_MS = 60 * 1000;

/**
 * The extension's words, as ShareViewController.swift's `Words` holds them. Mirrored so the
 * plugin test can hold the two together and the copy guard reads them here.
 */
export const SHARE_EXTENSION_WORDS = {
  signInTitle: 'Open Culprit first',
  signInBody: 'Open Culprit, sign in if it asks, then share the link again. Nothing was saved.',
  notALinkTitle: 'Culprit takes one web link',
  notALinkBody: 'Share the link to the video from Drive, Dropbox or Safari. Nothing was saved.',
  failedTitle: 'That link didn’t reach Culprit',
  failedBody: 'Share it again. Nothing was saved.',
  notOpenedTitle: 'Culprit didn’t open',
  notOpenedBody: 'Open Culprit and share the link again. Nothing was saved.',
} as const;

/** The record the extension writes. */
export interface SharedLinkRecord {
  v: number;
  token: string;
  address: string;
  at: number;
}

/** The app's own binding: whose token it is. */
export interface SandboxBinding {
  v: number;
  token: string;
  userId: string;
}

export type SharedLinkTake =
  | { kind: 'link'; address: string }
  /** Nothing was waiting: the route was opened twice, or by something other than a share. */
  | { kind: 'none' }
  /** Something was waiting and was dropped: unreadable, another account's, or too old. */
  | { kind: 'dropped'; reason: 'unreadable' | 'signed-out' | 'other-account' | 'stale' };

// ── Pure: the decision ──────────────────────────────────────────────────────────

function parseJson(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

export function parseSharedLinkRecord(raw: string | null): SharedLinkRecord | null {
  const o = parseJson(raw);
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  if (r.v !== SHARED_LINK_VERSION) return null;
  if (typeof r.token !== 'string' || r.token.length === 0) return null;
  if (typeof r.address !== 'string' || r.address.length === 0) return null;
  if (typeof r.at !== 'number' || !Number.isFinite(r.at)) return null;
  return { v: r.v, token: r.token, address: r.address, at: r.at };
}

export function parseSandboxBinding(raw: string | null): SandboxBinding | null {
  const o = parseJson(raw);
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  if (r.v !== SHARED_LINK_VERSION) return null;
  if (typeof r.token !== 'string' || r.token.length === 0) return null;
  if (typeof r.userId !== 'string' || r.userId.length === 0) return null;
  return { v: r.v, token: r.token, userId: r.userId };
}

/**
 * Which way a record goes, over facts in hand. Pure. `rawRecord` null means no file was
 * waiting; a file that would not parse is `unreadable`, never `none`, so the sheet says the
 * share did not arrive rather than nothing at all.
 */
export function decideSharedLink(args: {
  rawRecord: string | null;
  rawBinding: string | null;
  userId: string | null;
  nowMs: number;
}): SharedLinkTake {
  if (args.rawRecord === null) return { kind: 'none' };
  const record = parseSharedLinkRecord(args.rawRecord);
  if (!record) return { kind: 'dropped', reason: 'unreadable' };
  if (!args.userId) return { kind: 'dropped', reason: 'signed-out' };
  const binding = parseSandboxBinding(args.rawBinding);
  if (!binding || binding.userId !== args.userId || binding.token !== record.token) {
    return { kind: 'dropped', reason: 'other-account' };
  }
  const age = args.nowMs - record.at;
  if (age > SHARED_LINK_MAX_AGE_MS || age < -SHARED_LINK_FUTURE_SLACK_MS) {
    return { kind: 'dropped', reason: 'stale' };
  }
  return { kind: 'link', address: record.address };
}

// ── The files ───────────────────────────────────────────────────────────────────

function shareDirectory(): Directory | null {
  const container = getAppGroupContainer();
  if (!container) return null;
  return new Directory(container, SHARE_DIR);
}

function sandboxBindingFile(): File {
  return new File(Paths.document, SANDBOX_BINDING_FILE);
}

function readText(file: File): string | null {
  return file.exists ? file.textSync() : null;
}

/**
 * Set by `clearSharedLinkWithoutSession` (a start with no stored session, a sign-out), cleared
 * by `ensureShareBinding` (an account adopted). It is the app's own decision that nobody is
 * signed in: an empty session store is not, because a kept session can still be restoring (an
 * offline start shows the Landing with the session on disk, and a share stamped with that
 * account's token must wait for it).
 */
let settledWithoutSession = false;

/**
 * Keep this account's binding in place: called whenever a live session is adopted. A binding
 * already made for this account stays (a share in flight keeps its token); any other, or none,
 * is replaced by a fresh random token in both places. Best effort: a failure leaves the
 * extension saying *Open Culprit first*, which saves nothing.
 */
export function ensureShareBinding(userId: string, nowMs: number = Date.now()): void {
  settledWithoutSession = false;
  try {
    const dir = shareDirectory();
    if (!dir) return; // Android, or a build without the App Group: no extension to feed.
    const groupFile = new File(dir, SHARE_BINDING_FILE);
    const mine = parseSandboxBinding(readText(sandboxBindingFile()));
    const group = parseJson(readText(groupFile)) as { token?: unknown } | null;
    // A share Culprit never opened for (a refused open, a crash) is past its use once it is
    // older than the take would accept: it goes here, so an address never rests in the App
    // Group beyond the bound while the account stays signed in (rls-privacy-reviewer).
    sweepStaleSharedLink(dir, nowMs);
    if (mine && mine.userId === userId && group?.token === mine.token) {
      // A binding minted by an earlier build still gets kept out of the backup. Idempotent.
      excludeFromBackup(dir.uri);
      excludeFromBackup(sandboxBindingFile().uri);
      return;
    }

    const token = Crypto.randomUUID();
    // The sandbox first: a token in the App Group that the sandbox does not name is one the
    // app would refuse, which errs toward saving nothing.
    sandboxBindingFile().writeSync(JSON.stringify({ v: SHARED_LINK_VERSION, token, userId }));
    dir.create({ intermediates: true, idempotent: true });
    // A share waiting under the old token can never be taken now; it goes.
    const waiting = new File(dir, SHARE_LINK_FILE);
    if (waiting.exists) waiting.delete();
    groupFile.writeSync(JSON.stringify({ v: SHARED_LINK_VERSION, token }));
    // Neither the token nor a waiting address belongs in a backup (as the clips folder, C3).
    // Best effort: an absent module (Android, an older binary) leaves them in.
    excludeFromBackup(dir.uri);
    excludeFromBackup(sandboxBindingFile().uri);
  } catch (e) {
    console.warn('[sharedLink] binding not kept:', e instanceof Error ? e.name : 'unknown');
  }
}

function excludeFromBackup(uri: string): void {
  try {
    ClipBackup?.excludeFromBackup(uri);
  } catch {
    // Best effort; never stops the binding.
  }
}

/** Removes a waiting record too old for the take to accept, or one that will not parse. */
function sweepStaleSharedLink(dir: Directory, nowMs: number): void {
  try {
    const file = new File(dir, SHARE_LINK_FILE);
    if (!file.exists) return;
    const record = parseSharedLinkRecord(file.textSync());
    // The take's own age window, both ends: a record stamped ahead of a clock that moved is
    // past its use too.
    const age = record ? nowMs - record.at : 0;
    if (!record || age > SHARED_LINK_MAX_AGE_MS || age < -SHARED_LINK_FUTURE_SLACK_MS) file.delete();
  } catch (e) {
    console.warn('[sharedLink] sweep failed:', e instanceof Error ? e.name : 'unknown');
  }
}

/**
 * The route, once, after the session decision: take what the extension left. The file is
 * deleted before its content is judged, whatever it says.
 */
export function takeSharedLink(userId: string | null, nowMs: number = Date.now()): SharedLinkTake {
  let rawRecord: string | null = null;
  try {
    const dir = shareDirectory();
    if (!dir) return { kind: 'none' };
    const file = new File(dir, SHARE_LINK_FILE);
    if (!file.exists) return { kind: 'none' };
    rawRecord = file.textSync();
    file.delete();
  } catch (e) {
    console.warn('[sharedLink] take failed:', e instanceof Error ? e.name : 'unknown');
    // A record that could not be read, or could not be removed once read, is never handed
    // on: one that stayed would be taken again by the next open.
    return { kind: 'dropped', reason: 'unreadable' };
  }
  let rawBinding: string | null = null;
  try {
    rawBinding = readText(sandboxBindingFile());
  } catch {
    rawBinding = null;
  }
  return decideSharedLink({ rawRecord, rawBinding, userId, nowMs });
}

/**
 * Blanks the App Group token in place: the extension reads an empty token as none and says
 * *Open Culprit first*, saving nothing. Only where the file already is: a folder the wipe
 * removed is never recreated here. Best effort; the caller logs a failure.
 */
function blankGroupToken(dir: Directory): void {
  const groupFile = new File(dir, SHARE_BINDING_FILE);
  if (groupFile.exists) groupFile.writeSync(JSON.stringify({ v: SHARED_LINK_VERSION, token: '' }));
}

/**
 * The sign-out wipe (lib/session.ts, beside the widget data): the App Group's share folder
 * (the token and any waiting address) and the sandbox's binding. Never throws.
 *
 * CUL-3254: the token is blanked BEFORE the folder goes, so a folder delete that fails still
 * leaves the extension refusing; the delete is tried twice, and if the folder outlives both,
 * the waiting address and the token file go on their own. The sandbox step is separate, so
 * one failing never skips the other.
 */
export function clearSharedLinkData(): void {
  let dir: Directory | null = null;
  try {
    dir = shareDirectory();
    if (dir?.exists) blankGroupToken(dir);
  } catch (e) {
    console.warn('[sharedLink] token blank failed:', e instanceof Error ? e.name : 'unknown');
  }
  if (dir) deleteShareFolder(dir);
  try {
    const file = sandboxBindingFile();
    if (file.exists) file.delete();
  } catch (e) {
    console.warn('[sharedLink] binding wipe failed:', e instanceof Error ? e.name : 'unknown');
  }
}

/** The folder, tried twice; a folder that will not go still loses its address and its token. */
function deleteShareFolder(dir: Directory): void {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (dir.exists) dir.delete();
      return;
    } catch (e) {
      console.warn('[sharedLink] App Group wipe failed:', e instanceof Error ? e.name : 'unknown');
    }
  }
  // The folder stayed: its two files go one by one, the address first. The token file goes too,
  // so a blank that itself failed still leaves the extension no token to stamp.
  for (const name of [SHARE_LINK_FILE, SHARE_BINDING_FILE]) {
    try {
      const file = new File(dir, name);
      if (file.exists) file.delete();
    } catch (e) {
      console.warn('[sharedLink] share file wipe failed:', e instanceof Error ? e.name : 'unknown');
    }
  }
}

/**
 * A cold start with no stored session (app/_layout.tsx, the `to-auth` decision). CUL-3253: a
 * share that landed just as a sign-out wiped can outlive the wipe (the extension read the token
 * before the wipe and wrote after it). No account can take it, but its address would wait in
 * the App Group until the next sign-in; it goes here instead, and the token, should one have
 * survived a wipe that half failed (CUL-3254), is blanked with it. The sandbox binding is left:
 * the next sign-in's `ensureShareBinding` finds the blank token and mints a fresh one. Never
 * throws.
 */
export function clearSharedLinkWithoutSession(): void {
  settledWithoutSession = true;
  try {
    const dir = shareDirectory();
    if (!dir) return;
    const waiting = new File(dir, SHARE_LINK_FILE);
    if (waiting.exists) waiting.delete();
    blankGroupToken(dir);
  } catch (e) {
    console.warn('[sharedLink] session-less sweep failed:', e instanceof Error ? e.name : 'unknown');
  }
}

/**
 * A return to the foreground (app/_layout.tsx). CUL-3253: after a sign-out or a start with no
 * stored session, the app can sit on the Landing; a share that outlived the wipe goes on the
 * next return rather than wait for the next cold start. Does nothing until that decision is
 * made, and nothing once an account is adopted. Never throws.
 */
export function clearSharedLinkOnReturn(): void {
  if (settledWithoutSession) clearSharedLinkWithoutSession();
}
