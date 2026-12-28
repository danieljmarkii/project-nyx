// Phone clips, the plumbing (Links PR-13, CUL-3222; spec docs/nyx-links-requirements.md
// §3.1, §5.4, §7.2, §7.3, criterion 17; rulings D-V1, C2, C3, C7).
//
// A video chosen from Photos is COPIED into `documentDirectory/clips/{id}.mp4`, with its
// thumbnail at `clips/{id}.jpg`. It is never uploaded (D-V1): its `event_links` row is a
// marker (T-11), and the two file paths are local only (the push names its columns).
//
// That copy is the only one Culprit ever holds, unlike every synced row, so the folder has its
// own rules rather than the row-driven file wipe's (lib/db.ts skips clip paths):
//
//   • A sign-out the owner CHOSE, and an account deletion: every file goes (T-12, criterion 17).
//   • A sign-out the owner did NOT choose (a refresh failure, an eviction, the recovery
//     reconcile): the folder is HELD for the account that was signed in (C2). That account
//     signing back in re-attaches its files to its rows; any other account purges them.
//   • Every path that makes an item not live deletes its file and thumbnail, through the sweep
//     (§7.2): a pulled tombstone, a removed log, a removed item once its in-place Undo lapses.
//   • The folder is excluded from the iPhone backup (C3), and a copy is refused when that
//     cannot be confirmed: "only on this phone" must be true when the card says it.
//
// THE HOLD, AND WHY THE SWEEP WAITS ON A PULL. The sign-out wipe deletes the rows that name
// the files. During a hold no row names a held file, so "no row names it" cannot mean "no
// longer wanted" until this account's rows have been read back down. The hold therefore
// ends only after a hydration whose `event_links` pull READ (an empty answer counts); until
// then the sweep deletes only what a row proves is not live.
//
// The owner marker (`clips/owner.json`) names the account the folder belongs to. It lives
// beside the files on purpose: it moves with them, and it needs no keychain, which can be
// unreadable while the phone is locked. Unreadable or absent beside files, a clip the phone
// cannot prove is this account's goes; one it can prove stays (CUL-3268). A save beside such a
// folder deletes nothing and marks it held (CUL-3273); an unknown clip under a missing marker
// waits for a pull at most 30 days (CUL-3275). A settle's purge never takes a save in flight's
// files (CUL-3285), and a hold marked while signed in restarts its 30 days at the sign-out
// (CUL-3290). Every wait on a clip the phone cannot place counts from ONE start time, the folder's
// first-seen file, which no later delete, move or save moves (CUL-3287).

import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Crypto from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import * as SecureStore from 'expo-secure-store';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { ClipBackup } from '../modules/clip-backup';
import { getDb } from './db';
import { removeEventLink, undoRemoveEventLink, pushEventLinks, type HeldEventLink } from './eventLinks';
import { LIVE_EVENT_LINK_FROM_SQL, LIVE_EVENT_LINK_SQL } from './liveClips';
import { currentSignOutEpoch } from './signOutEpoch';
import { isSignOutWriteFenceUp } from './signOutWriteFence';
import { CLIPS_DIR } from './transientFiles';
import { coldStartDecision } from './authRouting';
import { uuid } from './utils';

/**
 * The Supabase client, required at the call: this module is imported by the card readers
 * (lib/clipWhere.ts), and a top-level client import would drag the network client into every
 * surface that only asks where a clip is (the lib/sync.ts pattern).
 */
function client(): typeof import('./supabase').supabase {
  return (require('./supabase') as typeof import('./supabase')).supabase;
}

/** The picker's trim caps a clip at this (spec §3.1). */
export const CLIP_MAX_SECONDS = 60;
/** The picker reports a trimmed clip a hair over its cap; past this, it was not trimmed. */
const CLIP_DURATION_SLACK_MS = 500;
/** Below this much free space the door says so and offers the link door (R-g). */
export const CLIP_LOW_SPACE_BYTES = 200 * 1024 * 1024;
/**
 * A hold older than this purges at a launch with no session (CUL-3231 instance 5, ruled
 * 2026-12-18): an account deleted on another phone shows up here only as a sign-out nobody
 * chose, and nothing else would ever end its hold.
 */
export const CLIP_HOLD_MAX_MS = 30 * 24 * 60 * 60 * 1000;
/** How long a chosen sign-out waits for its holder id to clear before going on (CUL-3232). */
export const CLIP_RELEASE_TIMEOUT_MS = 8000;

const OWNER_FILE = 'owner.json';
/**
 * When the phone first met this folder unable to place its clips (CUL-3287): no readable marker,
 * or a marker a save or the proof wrote held over clips it could not place. Not a clip file, so
 * the sweep never reads it; it goes with every purge and when the folder settles as this account's.
 */
const FIRST_SEEN_FILE = 'first-seen.json';
const PART_SUFFIX = '.part';
const CLIP_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(mp4|jpg|json)(\.part)?$/;

/** The SecureStore slot for the holder id (C7): one account at a time. */
export const CLIP_HOLDER_KEY = 'nyx_clip_holder_v1';

export type PhoneClipFailure =
  | 'too_long'          // the picker handed over more than 60 seconds (R-f: trim not forced)
  | 'unknown_length'    // the picker gave no length, so the 60 second cap cannot be shown to hold
  | 'picker_failed'     // the Photos picker itself failed to open or hand over
  | 'not_a_file'        // the picker gave something that is not a local file
  | 'backup_unconfirmed' // C3 could not be confirmed, so nothing is kept
  | 'no_log'            // the log is gone from this phone
  | 'signed_out'        // a sign-out began during the copy
  | 'copy_failed';      // the copy or the thumbnail failed

/** A refusal the door turns into its one line. Carries a code, never a path or a name. */
export class PhoneClipError extends Error {
  constructor(public readonly reason: PhoneClipFailure) {
    super(`The video was not saved (${reason})`);
    this.name = 'PhoneClipError';
  }
}

// ── The folder ──────────────────────────────────────────────────────────────

function clipsDirectory(): Directory {
  return new Directory(Paths.document, CLIPS_DIR);
}

export function clipFile(id: string): File {
  return new File(clipsDirectory(), `${id}.mp4`);
}

export function clipThumbFile(id: string): File {
  return new File(clipsDirectory(), `${id}.jpg`);
}

/**
 * Make the folder and exclude it from the iPhone backup (C3), every time: the flag lives on
 * the folder, and a folder made again after a purge starts without it. Throws when the flag
 * cannot be confirmed on iOS, so nothing is copied into a folder the backup would take.
 * Android keeps no iPhone backup; its own backup is outside C3 (named in the PR).
 */
function ensureClipsDirectory(): Directory {
  const dir = clipsDirectory();
  dir.create({ intermediates: true, idempotent: true });
  if (Platform.OS === 'ios') {
    let excluded = false;
    try {
      excluded = ClipBackup?.excludeFromBackup(dir.uri) ?? false;
    } catch (e) {
      console.warn('[clips] could not exclude the folder from backup:', e instanceof Error ? e.message : e);
    }
    if (!excluded) throw new PhoneClipError('backup_unconfirmed');
  }
  return dir;
}

interface OwnerRecord {
  userId: string;
  /** True from a sign-out the owner did not choose until this account's links are read back. */
  held: boolean;
  /** When the hold began (ISO), for the 30-day purge (CUL-3231 instance 5). Held only. */
  heldAt?: string;
  /**
   * True when a writer marked the hold while the account was still signed in (CUL-3290): a save
   * beside a marker it could not read, or the proof's re-mark. Its `heldAt` predates any
   * sign-out, so a sign-out's hold restarts the clock rather than keep it. Held only.
   */
  heldSignedIn?: true;
}

/**
 * The folder's owner marker. `unreadable` (the file is there and cannot be read or parsed) is
 * told apart from absent: a marker that cannot be read is not evidence the folder is another
 * account's, so the settle step waits for a later pull rather than purge on it.
 */
function readOwner(): { record: OwnerRecord | null; unreadable: boolean } {
  let f: File;
  try {
    f = new File(clipsDirectory(), OWNER_FILE);
    if (!f.exists) return { record: null, unreadable: false };
  } catch (e) {
    console.warn('[clips] owner marker unreadable:', e instanceof Error ? e.message : e);
    return { record: null, unreadable: true };
  }
  try {
    const parsed: unknown = JSON.parse(f.textSync());
    if (
      parsed && typeof parsed === 'object'
      && typeof (parsed as OwnerRecord).userId === 'string'
      && typeof (parsed as OwnerRecord).held === 'boolean'
      && ((parsed as OwnerRecord).heldAt === undefined || typeof (parsed as OwnerRecord).heldAt === 'string')
      && ((parsed as OwnerRecord).heldSignedIn === undefined || (parsed as OwnerRecord).heldSignedIn === true)
    ) {
      return { record: parsed as OwnerRecord, unreadable: false };
    }
  } catch (e) {
    console.warn('[clips] owner marker unreadable:', e instanceof Error ? e.message : e);
  }
  return { record: null, unreadable: true };
}

/**
 * How long since a folder whose marker cannot be read last changed (CUL-3262): the LATEST of
 * the folder's modification time and the marker file's, when it is there. Only the SEED of the
 * first-seen time now (CUL-3287): every delete, move or Undo in the folder moves this date, so
 * as the bound itself it restarted at each one. `null` when no date can be read.
 */
function markerlessAgeMs(now: Date): number | null {
  const times: number[] = [];
  try {
    const t = clipsDirectory().info().modificationTime;
    // Android reports 0 for a date it could not read: that is no date, not 1970.
    if (typeof t === 'number' && Number.isFinite(t) && t > 0) times.push(t);
  } catch (e) {
    console.warn('[clips] folder date unreadable:', e instanceof Error ? e.message : e);
  }
  try {
    const f = new File(clipsDirectory(), OWNER_FILE);
    const t = f.exists ? f.lastModified : null;
    if (typeof t === 'number' && Number.isFinite(t) && t > 0) times.push(t);
  } catch (e) {
    console.warn('[clips] owner marker date unreadable:', e instanceof Error ? e.message : e);
  }
  return times.length === 0 ? null : now.getTime() - Math.max(...times);
}

/** The folder's first-seen time (ms), or null when there is none or it cannot be read. */
function readFirstSeen(): number | null {
  try {
    const f = new File(clipsDirectory(), FIRST_SEEN_FILE);
    if (!f.exists) return null;
    const parsed: unknown = JSON.parse(f.textSync());
    const at = parsed && typeof parsed === 'object' ? (parsed as { at?: unknown }).at : undefined;
    const ms = typeof at === 'string' ? new Date(at).getTime() : NaN;
    return Number.isFinite(ms) ? ms : null;
  } catch (e) {
    console.warn('[clips] first-seen time unreadable:', e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * The one start time every wait on an unplaceable clip counts from (CUL-3287). Read when it is
 * there; else recorded now, seeded from what the folder says today (`markerlessAgeMs`, capped at
 * `now`), so a folder already counting keeps its count and a new one starts. Once written it is
 * never moved: the folder's own date restarted the bound at every delete, move or Undo in it, and
 * a save beside a lost marker restarted it at the save. A folder with no readable date starts
 * now, where before it waited unbounded. Null only when nothing can be read or written: the
 * caller keeps the folder, as it did with no date.
 */
function firstSeenMs(now: Date): number | null {
  const kept = readFirstSeen();
  // A time ahead of now reads as now and is never rewritten: a clock cannot tell "ran ahead
  // when it was written" from "is behind now", and moving the record back would end the bound
  // early once the clock recovers. Erring this way only waits longer.
  if (kept !== null) return Math.min(kept, now.getTime());
  const age = markerlessAgeMs(now);
  const seed = age === null ? now.getTime() : Math.min(now.getTime(), now.getTime() - age);
  try {
    const dir = clipsDirectory();
    const tmp = new File(dir, `${FIRST_SEEN_FILE}${PART_SUFFIX}`);
    tmp.writeSync(JSON.stringify({ at: new Date(seed).toISOString() }));
    tmp.moveSync(new File(dir, FIRST_SEEN_FILE), { overwrite: true });
    return seed;
  } catch (e) {
    console.warn('[clips] could not record the first-seen time:', e instanceof Error ? e.message : e);
    // Today's measure, which a later change in the folder can move; with no date, keep waiting.
    return age === null ? null : seed;
  }
}

/** The folder is placed again (settled as this account's, or purged): its first-seen time goes. */
function clearFirstSeen(): void {
  deleteQuietly(new File(clipsDirectory(), FIRST_SEEN_FILE));
  deleteQuietly(new File(clipsDirectory(), `${FIRST_SEEN_FILE}${PART_SUFFIX}`));
}

/** Mark the folder this account's, settled: no hold, nothing unplaced, so no first-seen time. */
function writeSettledOwner(userId: string): void {
  writeOwner({ userId, held: false });
  clearFirstSeen();
}

/**
 * Written to a temporary file and moved over the marker, so a kill mid-write never leaves a torn
 * marker, which would read as another account's and purge this account's own clips.
 */
function writeOwner(record: OwnerRecord): void {
  const dir = ensureClipsDirectory();
  const tmp = new File(dir, `${OWNER_FILE}${PART_SUFFIX}`);
  tmp.writeSync(JSON.stringify(record));
  tmp.moveSync(new File(dir, OWNER_FILE), { overwrite: true });
}

/**
 * The marker row's own facts, kept beside the clip (`clips/{id}.json`), so a hold can rebuild a
 * row the involuntary sign-out's wipe took before it was pushed (C2: the same account signing
 * back in gets its clips back). Nothing in it leaves the phone; it goes with the clip.
 */
interface ClipSidecar {
  id: string;
  event_id: string;
  pet_id: string;
  duration_s: number;
  device_kind: 'iPhone' | 'iPad' | 'Android';
  holder_id: string;
  created_at: string;
  /**
   * Where the clip's video and thumbnail sit when not under this sidecar's own id (CUL-3282): a
   * restore names the old-id files until its moves land, so a move that fails leaves a sidecar
   * that still finds them. Whole clip file names of their kind only.
   */
  video_file?: string;
  thumb_file?: string;
}

function sidecarFile(id: string): File {
  return new File(clipsDirectory(), `${id}.json`);
}

function readSidecar(id: string): ClipSidecar | null {
  try {
    const f = sidecarFile(id);
    if (!f.exists) return null;
    const v = JSON.parse(f.textSync()) as Partial<ClipSidecar>;
    if (
      v.id === id && typeof v.event_id === 'string' && typeof v.pet_id === 'string'
      && typeof v.duration_s === 'number' && typeof v.holder_id === 'string'
      && typeof v.created_at === 'string'
      && (v.device_kind === 'iPhone' || v.device_kind === 'iPad' || v.device_kind === 'Android')
      && clipNameOrAbsent(v.video_file, 'mp4') && clipNameOrAbsent(v.thumb_file, 'jpg')
    ) {
      return v as ClipSidecar;
    }
  } catch (e) {
    console.warn('[clips] a clip sidecar is unreadable:', e instanceof Error ? e.message : e);
  }
  return null;
}

function clipNameOrAbsent(name: unknown, kind: 'mp4' | 'jpg'): boolean {
  if (name === undefined) return true;
  if (typeof name !== 'string') return false;
  const m = CLIP_FILE.exec(name);
  return m !== null && m[2] === kind && !m[3];
}

/**
 * The video and thumbnail a sidecar's clip has here now: under its own id, else under the name
 * it carries (a restore whose move failed, CUL-3282). Null for a file that is not here.
 */
function sidecarClipFiles(side: ClipSidecar): { video: File | null; thumb: File | null } {
  const here = (own: File, name: string | undefined): File | null => {
    if (own.exists) return own;
    if (!name) return null;
    const named = new File(clipsDirectory(), name);
    return named.exists ? named : null;
  };
  return { video: here(clipFile(side.id), side.video_file), thumb: here(clipThumbFile(side.id), side.thumb_file) };
}

/**
 * Files kept under another id that one of this holder's sidecars names as its clip's (CUL-3282),
 * by file name, to that sidecar's id. Only a sidecar whose video is here adopts anything.
 */
function adoptedClipFiles(holderId: string, files: { file: File; id: string; part: boolean; video: boolean }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of files) {
    if (f.part || f.file.name !== `${f.id}.json`) continue;
    const side = readSidecar(f.id);
    if (!side || side.holder_id !== holderId) continue;
    const clip = sidecarClipFiles(side);
    if (!clip.video) continue;
    for (const x of [clip.video, clip.thumb]) if (x && !x.name.startsWith(`${side.id}.`)) out.set(x.name, side.id);
  }
  return out;
}

/** The clip and thumbnail files in the folder (never the owner marker). */
function listClipFiles(strict = false): { file: File; id: string; part: boolean; video: boolean }[] {
  const dir = clipsDirectory();
  let entries: (File | Directory)[] = [];
  try {
    if (!dir.exists) return [];
    entries = dir.list();
  } catch (e) {
    // The count must not read an unlistable folder as empty: it would purge unannounced.
    if (strict) throw e;
    console.warn('[clips] could not list the folder:', e instanceof Error ? e.message : e);
    return [];
  }
  const out: { file: File; id: string; part: boolean; video: boolean }[] = [];
  for (const entry of entries) {
    if (!(entry instanceof File)) continue;
    const m = CLIP_FILE.exec(entry.name);
    if (m) out.push({ file: entry, id: m[1], part: Boolean(m[3]), video: m[2] === 'mp4' });
  }
  return out;
}

function deleteQuietly(file: File | null | undefined): void {
  if (!file) return;
  try {
    if (file.exists) file.delete();
  } catch (e) {
    console.warn('[clips] a file could not be removed:', e instanceof Error ? e.message : e);
  }
}

function deleteUri(uri: string | null | undefined): void {
  if (!uri) return;
  try {
    deleteQuietly(new File(uri));
  } catch {
    // Not a path this module can open; nothing of ours to remove.
  }
}

// ── What the sweep must leave alone ────────────────────────────────────────

/**
 * Clip ids being copied right now, each with the sign-out epoch it began in: their files exist
 * before their row does. The epoch scopes a copy to the account signed in when it began
 * (CUL-3285): a sign-out moves it, and the leaving account's paused copy is then no one's to keep.
 */
const copying = new Map<string, number>();
/** Removed clips inside their in-place Undo window (§7.3): file kept until it lapses. */
const awaitingUndo = new Set<string>();
/**
 * Moves whenever this install's holder slot is made or dropped, so a reader that cached the
 * slot's answer (lib/clipWhere.ts) knows the answer is old: a first clip mints an id, and a
 * card that read "no id" before must not call that id another install's.
 */
let holderSlotEpoch = 0;

/** The holder slot's current epoch (see `holderSlotEpoch`). */
export function holderSlotEpochNow(): number {
  return holderSlotEpoch;
}

/** Tests only: a new launch, where nothing is being copied and no Undo window is open. */
export function __resetPhoneClipMemoryForTests(): void {
  copying.clear();
  awaitingUndo.clear();
}

// ── The holder id (C1, C7) ──────────────────────────────────────────────────

/**
 * The opaque id this install puts on the clips it holds, once per install AND account (C7):
 * kept in SecureStore with the account it was made for, and made fresh when another account
 * asks. Comes from `expo-crypto`'s `randomUUID` (a cryptographic source, version 4), never
 * from the device, its name or the account (T-15). A keychain read that FAILS throws rather
 * than make a fresh one: overwriting the slot would orphan this install's own held clips from
 * their rows. Only an empty slot, or one naming another account, makes a new id.
 */
export async function clipHolderIdFor(userId: string): Promise<string> {
  const raw = await SecureStore.getItemAsync(CLIP_HOLDER_KEY);
  if (raw) {
    let stored: { userId?: unknown; holderId?: unknown } = {};
    try {
      stored = JSON.parse(raw) as { userId?: unknown; holderId?: unknown };
    } catch {
      // A slot that is not ours to read is replaced below, as another account's would be.
    }
    if (stored.userId === userId && typeof stored.holderId === 'string') return stored.holderId;
  }
  const holderId = Crypto.randomUUID();
  await SecureStore.setItemAsync(CLIP_HOLDER_KEY, JSON.stringify({ userId, holderId }));
  holderSlotEpoch += 1;
  return holderId;
}

/**
 * The holder id already made for this account (`id`, or null when none), never making one.
 * `readable: false` when the keychain could not be read (a locked phone during a background
 * sync): the caller must not act on "no id" then, or a hold's clips would lose their rows.
 */
export async function existingHolderIdFor(userId: string): Promise<{ readable: boolean; id: string | null }> {
  let raw: string | null;
  try {
    raw = await SecureStore.getItemAsync(CLIP_HOLDER_KEY);
  } catch (e) {
    console.warn('[clips] holder slot unreadable:', e instanceof Error ? e.message : e);
    return { readable: false, id: null };
  }
  if (!raw) return { readable: true, id: null };
  try {
    const stored = JSON.parse(raw) as { userId?: unknown; holderId?: unknown };
    return {
      readable: true,
      id: stored.userId === userId && typeof stored.holderId === 'string' ? stored.holderId : null,
    };
  } catch {
    return { readable: true, id: null };
  }
}

async function forgetClipHolder(): Promise<void> {
  holderSlotEpoch += 1;
  await SecureStore.deleteItemAsync(CLIP_HOLDER_KEY);
}

/** Drop the holder slot when it names an account other than `userId` (its folder is gone). */
async function forgetOtherAccountsHolder(userId: string): Promise<void> {
  try {
    const raw = await SecureStore.getItemAsync(CLIP_HOLDER_KEY);
    if (!raw) return;
    const stored = JSON.parse(raw) as { userId?: unknown };
    if (stored.userId !== userId) await forgetClipHolder();
  } catch (e) {
    console.warn('[clips] holder slot check failed:', e instanceof Error ? e.message : e);
  }
}

// ── Picking ─────────────────────────────────────────────────────────────────

export interface PickedClip {
  uri: string;
  /** Milliseconds, as the picker reports it; null when it did not say. */
  durationMs: number | null;
}

/**
 * The system Photos picker, videos only, no permission asked (§3.1). Its own trim step caps
 * the clip at 60 seconds; the export preset is set here to medium, never the picker's default
 * (passthrough), to keep clips small. Whether iOS forces the trim on a longer clip is R-f's
 * device check, so `savePhoneClip` refuses anything still over the cap. Null on cancel.
 */
export async function pickPhoneClip(): Promise<PickedClip | null> {
  let result: ImagePicker.ImagePickerResult;
  try {
    result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['videos'],
    allowsEditing: true,
    allowsMultipleSelection: false,
    videoMaxDuration: CLIP_MAX_SECONDS,
    videoExportPreset: ImagePicker.VideoExportPreset.MediumQuality,
    videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium,
    exif: false,
    });
  } catch (e) {
    console.warn('[clips] picker failed:', e instanceof Error ? e.message : e);
    throw new PhoneClipError('picker_failed');
  }
  if (result.canceled || result.assets.length === 0) return null;
  const asset = result.assets[0];
  return { uri: asset.uri, durationMs: asset.duration ?? null };
}

/** Free space on the phone, or null when it cannot be read (R-g). */
export function freeSpaceBytes(): number | null {
  try {
    const free = Paths.availableDiskSpace;
    return Number.isFinite(free) ? free : null;
  } catch {
    return null;
  }
}

/** True when the door should say space is low and offer the link door (R-g). */
export function clipSpaceIsLow(): boolean {
  const free = freeSpaceBytes();
  return free !== null && free < CLIP_LOW_SPACE_BYTES;
}

function deviceKind(): 'iPhone' | 'iPad' | 'Android' {
  if (Platform.OS === 'android') return 'Android';
  return Platform.OS === 'ios' && Platform.isPad ? 'iPad' : 'iPhone';
}

// ── Saving ──────────────────────────────────────────────────────────────────

export interface SavePhoneClip {
  eventId: string;
  /** The signed-in account: the folder's owner and the holder id's key. */
  userId: string;
  clip: PickedClip;
  now?: Date;
}

/**
 * Copy a picked clip into the folder, make its thumbnail, then write its marker row
 * (`source = 'device'`). Nothing is written to the row, and nothing syncs, until both files
 * exist (§5.1). Every failure removes what it made and throws a `PhoneClipError`.
 */
export async function savePhoneClip(input: SavePhoneClip): Promise<string> {
  const { clip } = input;
  // The cap is checked, never assumed: a picker that gives no length (Android has no trim step)
  // is refused rather than let an untrimmed clip through (criterion 17's "trimmed to 60 seconds").
  if (clip.durationMs === null || !Number.isFinite(clip.durationMs)) throw new PhoneClipError('unknown_length');
  if (clip.durationMs > CLIP_MAX_SECONDS * 1000 + CLIP_DURATION_SLACK_MS) {
    throw new PhoneClipError('too_long');
  }
  if (!clip.uri.startsWith('file://')) throw new PhoneClipError('not_a_file');
  if (isSignOutWriteFenceUp()) throw new PhoneClipError('signed_out');
  const epoch = currentSignOutEpoch();
  const db = getDb();
  const log = await db.getFirstAsync<{ pet_id: string }>(
    'SELECT pet_id FROM events WHERE id = ? AND deleted_at IS NULL',
    [input.eventId],
  );
  if (!log) throw new PhoneClipError('no_log');

  // The folder is one account's. Another account's files (a hold the settle step has not
  // reached yet) go before this account's first file lands beside them.
  // A marker missing or unreadable beside files says nothing about whose they are, so a save
  // never deletes on it (CUL-3273): it marks the folder this account's, HELD, and the settle
  // step decides each file once a pull has read, keeping every clip a row or this install's
  // sidecar proves ours and dropping the rest. A purge here took the owner's proven clips too.
  const { record: owner } = readOwner();
  if (owner && owner.userId !== input.userId) await purgePhoneClipFiles();
  // A folder that cannot be listed may hold files: it is marked held too (an empty held folder
  // ends its hold at the next pull that reads, so erring this way costs nothing).
  let unplaced = false;
  if (!owner) {
    try {
      unplaced = listClipFiles(true).length > 0;
    } catch {
      unplaced = true;
    }
  }
  ensureClipsDirectory();
  if (!owner || owner.userId !== input.userId) {
    try {
      // The hold starts at the folder's first-seen time, never at this save (CUL-3287): a save
      // beside a folder already counting its 30 days must not restart them.
      const now = input.now ?? new Date();
      const since = unplaced ? firstSeenMs(now) : null;
      if (unplaced) {
        writeOwner({
          userId: input.userId, held: true, heldAt: new Date(since ?? now.getTime()).toISOString(), heldSignedIn: true,
        });
      } else {
        writeSettledOwner(input.userId);
      }
    } catch (e) {
      console.warn('[clips] owner marker write failed:', e instanceof Error ? e.message : e);
      throw new PhoneClipError('copy_failed');
    }
  }

  const id = uuid();
  const video = clipFile(id);
  const part = new File(clipsDirectory(), `${id}.mp4${PART_SUFFIX}`);
  const thumb = clipThumbFile(id);
  const sidecar = sidecarFile(id);
  let madeThumbUri: string | null = null;
  copying.set(id, epoch);
  try {
    try {
      // Waited for (CUL-3372): `copy` runs off the JS thread, which is what lets the copying card
      // draw, and until it lands the file is not there. Everything after it is sync.
      await new File(clip.uri).copy(part);
      // A sign-out can land while the copy runs. Its purge has already gone by, so stop here,
      // before a frame of the clip is drawn, and let the catch below remove what just landed.
      if (currentSignOutEpoch() !== epoch || isSignOutWriteFenceUp()) throw new PhoneClipError('signed_out');
      if (!part.exists || (part.size ?? 0) <= 0) throw new Error('empty copy');
      part.moveSync(video);
      // Half a second in, or the middle of a shorter clip: the first frame is often black.
      const at = Math.max(0, Math.min(500, Math.floor(clip.durationMs / 2)));
      const made = await VideoThumbnails.getThumbnailAsync(video.uri, { time: at, quality: 0.7 });
      madeThumbUri = made.uri;
      new File(made.uri).moveSync(thumb);
      madeThumbUri = null;
    } catch (e) {
      if (e instanceof PhoneClipError) throw e;
      console.warn('[clips] copy failed:', e instanceof Error ? e.message : e);
      throw new PhoneClipError('copy_failed');
    }
    if (currentSignOutEpoch() !== epoch || isSignOutWriteFenceUp()) throw new PhoneClipError('signed_out');
    const holderId = await clipHolderIdFor(input.userId);
    if (currentSignOutEpoch() !== epoch) throw new PhoneClipError('signed_out');
    const at = (input.now ?? new Date()).toISOString();
    const durationS = Math.min(CLIP_MAX_SECONDS, Math.max(0, Math.round(clip.durationMs / 1000)));
    const facts: ClipSidecar = {
      id, event_id: input.eventId, pet_id: log.pet_id, duration_s: durationS,
      device_kind: deviceKind(), holder_id: holderId, created_at: at,
    };
    sidecar.writeSync(JSON.stringify(facts));
    // The log is checked again in the same statement that writes the row (CUL-3260): the
    // copy and thumbnail above take seconds, and a log removed in them must not get a clip.
    // No live log, no row, and the catch below removes every file this save made.
    const res = await db.runAsync(
      `INSERT INTO event_links (id, event_id, pet_id, source, kind, duration_s, device_kind, holder_id,
                                local_uri, thumb_local_uri, created_at, updated_at, synced)
       SELECT ?, e.id, e.pet_id, 'device', 'video', ?, ?, ?, ?, ?, ?, ?, 0
         FROM events e WHERE e.id = ? AND e.deleted_at IS NULL`,
      [id, durationS, deviceKind(), holderId, video.uri, thumb.uri, at, at, input.eventId],
    );
    if (res.changes === 0) throw new PhoneClipError('no_log');
  } catch (e) {
    deleteQuietly(part);
    deleteQuietly(video);
    deleteQuietly(thumb);
    deleteQuietly(sidecar);
    // The thumbnail library writes into its own cache folder first; a failure between that and
    // the move (a purge landing mid-save) would otherwise leave a frame of the clip there.
    deleteUri(madeThumbUri);
    if (e instanceof PhoneClipError) throw e;
    console.warn('[clips] save failed:', e instanceof Error ? e.message : e);
    throw new PhoneClipError('copy_failed');
  } finally {
    copying.delete(id);
  }
  pushEventLinks();
  return id;
}

// ── Remove, and the in-place Undo (§5.2, §7.3) ──────────────────────────────

/**
 * Remove a clip: the tombstone goes up at once (PR-02's writer, T-13), and the file and
 * thumbnail are KEPT until the in-place Undo lapses. The caller then calls exactly one of
 * `discardRemovedPhoneClip` (Undo lapsed) or `restoreRemovedPhoneClip` (Undo).
 */
export async function removePhoneClip(id: string, now?: Date): Promise<HeldEventLink | null> {
  const held = await removeEventLink(id, now);
  if (held && held.source === 'device') awaitingUndo.add(id);
  return held;
}

/**
 * The Undo lapsed: the file and its thumbnail go now. By the clip's id, never by the row's
 * stored path, which names the app container as it was when the clip was saved.
 */
export function discardRemovedPhoneClip(id: string, _held?: HeldEventLink): void {
  awaitingUndo.delete(id);
  deleteQuietly(clipFile(id));
  deleteQuietly(clipThumbFile(id));
  deleteQuietly(sidecarFile(id));
}

/**
 * Undo: a new row from the held values (PR-02's writer), its files renamed to the new id so
 * every later reader finds them by id. The old id stays protected from the sweep, and the new
 * one is protected too, until the rename and the row's paths have both landed: a sync settling
 * in between would otherwise find a removed row naming the files and delete them. Returns the
 * new id.
 */
export async function restoreRemovedPhoneClip(id: string, held: HeldEventLink, now?: Date): Promise<string> {
  let newId: string | null = null;
  try {
    newId = await undoRemoveEventLink(held, now);
    copying.set(newId, currentSignOutEpoch());
    const oldVideo = clipFile(id);
    const oldThumb = clipThumbFile(id);
    const hasVideo = oldVideo.exists;
    const hasThumb = oldThumb.exists;
    // The row names the files where they are BEFORE the rename, so a sweep reading it mid-way
    // keeps them by path; a rename that fails then leaves a row that still names them.
    await getDb().runAsync(
      'UPDATE event_links SET local_uri = ?, thumb_local_uri = ? WHERE id = ?',
      [hasVideo ? oldVideo.uri : null, hasThumb ? oldThumb.uri : null, newId],
    );
    // The proof note goes under the new id FIRST, in its own try (CUL-3282): a move that throws
    // below would otherwise skip it, and the next sweep drops `{oldId}.json` as no live row's,
    // leaving the restored clip with no sidecar for the marker rebuild or the proof to read.
    // It names the old-id files until the moves land, so a move that fails leaves a note that
    // still finds them; the old note goes at once, so no note is left that could rebuild the
    // REMOVED row.
    let side: ClipSidecar | null = null;
    try {
      side = readSidecar(id);
      if (side) {
        const { video_file: _v, thumb_file: _t, ...facts } = side;
        sidecarFile(newId).writeSync(JSON.stringify({
          ...facts, id: newId,
          video_file: hasVideo ? oldVideo.name : undefined, thumb_file: hasThumb ? oldThumb.name : undefined,
        }));
        deleteQuietly(sidecarFile(id));
      }
    } catch (e) {
      side = null;
      console.warn('[clips] restore could not write the sidecar under the new id:', e instanceof Error ? e.message : e);
    }
    try {
      const video = clipFile(newId);
      const thumb = clipThumbFile(newId);
      if (hasVideo) oldVideo.moveSync(video);
      if (hasThumb) oldThumb.moveSync(thumb);
      if (side) {
        const { video_file: _v, thumb_file: _t, ...facts } = side;
        sidecarFile(newId).writeSync(JSON.stringify({ ...facts, id: newId }));
      }
      await getDb().runAsync(
        'UPDATE event_links SET local_uri = ?, thumb_local_uri = ? WHERE id = ?',
        [hasVideo ? video.uri : null, hasThumb ? thumb.uri : null, newId],
      );
    } catch (e) {
      console.warn('[clips] restore rename failed; the row keeps the old names:', e instanceof Error ? e.message : e);
    }
    return newId;
  } catch (e) {
    // The Undo itself failed (the log is gone): the removal stands, so its files go now.
    if (newId === null) discardRemovedPhoneClip(id);
    throw e;
  } finally {
    awaitingUndo.delete(id);
    if (newId) copying.delete(newId);
  }
}

// ── Sign-out, deletion and the hold (C2, T-12) ──────────────────────────────

/** Delete every clip and thumbnail, the folder and its owner marker. Never throws. */
export async function purgePhoneClipFiles(): Promise<void> {
  try {
    const dir = clipsDirectory();
    if (dir.exists) dir.delete();
  } catch (e) {
    console.warn('[clips] folder purge failed, removing file by file:', e instanceof Error ? e.message : e);
    for (const f of listClipFiles()) deleteQuietly(f.file);
    deleteQuietly(new File(clipsDirectory(), OWNER_FILE));
    clearFirstSeen();
  }
}

/**
 * The settle step's purge (CUL-3285): every file, except a save in flight's. Only a copy begun
 * since the last sign-out is exempt: one the leaving account began is never kept for the next
 * (C2), and it deletes its own files when it sees the epoch moved. With no such copy it is
 * `purgePhoneClipFiles`, exactly. Otherwise each other clip file goes, and the marker, and the
 * folder stays for the save that is writing into it. Never throws.
 */
async function purgeExceptCopying(): Promise<void> {
  const now = currentSignOutEpoch();
  const exempt = new Set([...copying].filter(([, epoch]) => epoch === now).map(([id]) => id));
  if (exempt.size === 0) {
    await purgePhoneClipFiles();
    return;
  }
  for (const f of listClipFiles()) if (!exempt.has(f.id)) deleteQuietly(f.file);
  // The marker goes too: it names another account, or cannot be read, and either way is not the
  // saving clip's. The next settle then reads a missing marker and proves the clip by its row,
  // at once, rather than wait 30 days on a marker it cannot read.
  deleteQuietly(new File(clipsDirectory(), OWNER_FILE));
  clearFirstSeen();
}

export type ClipWipe = { kind: 'purge' } | { kind: 'hold'; userId: string | null; now?: Date };

/**
 * The sign-out wipe's clip step (lib/session.ts). `purge` for a chosen sign-out and an account
 * deletion: the files, the folder and this install's holder id go. `hold` for a sign-out the
 * owner did not choose: the files stay, marked as the leaving account's, and its holder id
 * stays so its rows re-attach.
 *
 * Whose files they are comes from the caller's user id, else from the folder's own marker (a
 * second SIGNED_OUT can arrive after the store's session was already cleared, as the recovery
 * reconcile does). A hold that names an account other than the marker's, or that can name no
 * account at all, purges: a folder that cannot say whose it is never stays. Privacy does not
 * rest on the hold being right: the next sign-in's settle step purges for any other account.
 * Never throws.
 */
export async function applyClipWipe(wipe: ClipWipe): Promise<void> {
  if (wipe.kind === 'hold') {
    const files = listClipFiles();
    if (files.length === 0) return;
    const { record: owner } = readOwner();
    const mismatch = wipe.userId !== null && owner !== null && owner.userId !== wipe.userId;
    const holdFor = mismatch ? null : (wipe.userId ?? owner?.userId ?? null);
    if (holdFor) {
      try {
        // A second wipe for the same hold keeps the first one's start: the 30 days run from
        // when the account left, not from the latest SIGNED_OUT about it. A hold marked while
        // the account was still signed in (CUL-3290) began before it left, so its date is not
        // the sign-out's: the clock restarts here, and the hold written below is a sign-out's.
        const heldAt = owner?.held && owner.userId === holdFor && owner.heldAt && !owner.heldSignedIn
          ? owner.heldAt
          : (wipe.now ?? new Date()).toISOString();
        writeOwner({ userId: holdFor, held: true, heldAt });
        // A folder that was settled as this account's had nothing unplaced: a first-seen time a
        // failed clear left must not bound this plain hold (C2) once the account is back.
        if (owner && !owner.held) clearFirstSeen();
        return;
      } catch (e) {
        console.warn('[clips] could not mark the hold, purging:', e instanceof Error ? e.message : e);
      }
    }
  }
  await purgePhoneClipFiles();
  // A real sign-out purge: nothing of this account is being copied or awaiting an Undo any more.
  copying.clear();
  awaitingUndo.clear();
  try {
    await forgetClipHolder();
  } catch (e) {
    console.warn('[clips] holder id clear failed:', e instanceof Error ? e.message : e);
  }
}

// ── Letting go of the holder id before a chosen sign-out (CUL-3232, C1) ─────

/**
 * Before a sign-out the owner chose purges this phone's clips (ruled 2026-12-18, (A)): clear
 * this install's holder id on every row that names it, on the server, while the session still
 * exists, so no row is left naming an install whose files are gone.
 *
 * Best effort: a push that fails (offline, past the bound) leaves the rows naming this install,
 * and the purge drops the id as it always has (T-12). That, and every purge that is not a chosen
 * sign-out, is why `OTHER_IPHONE_PROVEN` stays off (lib/clipPlace.ts). Migration 132's guard
 * lets a holder only stay or go to null, so a stale push landing later never puts one back.
 * Returns whether the server took it. Never throws.
 */
export async function releaseClipHolds(userId: string): Promise<boolean> {
  let holder: { readable: boolean; id: string | null };
  try {
    holder = await existingHolderIdFor(userId);
  } catch {
    holder = { readable: false, id: null };
  }
  if (!holder.readable) return false; // cannot say which rows are ours, so cannot clear them
  if (holder.id === null) return true; // this install never held a clip for this account
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A request RN never times out must not hold the sign-out: past the bound it counts as
    // failed, and a clearing that lands later is still true.
    const cleared = client().from('event_links').update({ holder_id: null }).eq('holder_id', holder.id);
    const bound = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), CLIP_RELEASE_TIMEOUT_MS);
    });
    const { error } = await Promise.race([cleared, bound]);
    if (error) throw new Error(error.message);
    return true;
  } catch (e) {
    console.warn('[clips] could not clear the holder id before sign-out:', e instanceof Error ? e.message : e);
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * The chosen sign-out's call (Settings, the confirm screen's account switch), made only once
 * the owner passed the clip count and just before `supabase.auth.signOut()`: the signed-in
 * account's holder id, cleared while its session can still write. Never throws.
 */
export async function releaseClipHoldsBeforeSignOut(): Promise<boolean> {
  let userId: string | null = null;
  try {
    const { data } = await client().auth.getSession();
    userId = data.session?.user.id ?? null;
  } catch (e) {
    console.warn('[clips] no session to clear the holder id with:', e instanceof Error ? e.message : e);
  }
  return userId ? releaseClipHolds(userId) : false;
}

/**
 * CUL-3231 instance 5: at a launch with no session, a hold older than 30 days purges, files,
 * folder and holder id. Only when the stored session is ABSENT (`to-auth`): a retained one (a
 * refresh that failed offline) is an account still signed in, whose hold is not stale. A hold
 * marked before `heldAt` existed starts its clock now. Returns what it did. Never throws.
 *
 * CUL-3262: files beside a marker that is missing, torn or unreadable are a hold that cannot
 * say when it began, so the folder's first-seen time stands in (`firstSeenMs`, CUL-3287); past
 * 30 days they purge. A folder whose time can be neither read nor recorded is kept.
 */
export async function purgeStaleClipHold(now: Date = new Date()): Promise<'purged' | 'kept' | 'none'> {
  try {
    const { data, error } = await client().auth.getSession();
    if (coldStartDecision(data.session, error) !== 'to-auth') return 'none';
    const { record: owner } = readOwner();
    if (!owner) {
      if (listClipFiles().length === 0) return 'none';
      const since = firstSeenMs(now);
      if (since === null || now.getTime() - since <= CLIP_HOLD_MAX_MS) return 'kept';
      await applyClipWipe({ kind: 'purge' });
      return 'purged';
    }
    if (!owner.held) return 'none';
    // A hold marked while signed in that no sign-out's wipe reached (CUL-3290: the app killed
    // between the session going and the wipe): its date predates the sign-out, so the 30 days
    // start now, as the wipe would have started them, and the hold is a sign-out's from here.
    if (owner.heldSignedIn) {
      writeOwner({ userId: owner.userId, held: true, heldAt: now.toISOString() });
      return 'kept';
    }
    const started = owner.heldAt ? new Date(owner.heldAt).getTime() : NaN;
    if (!Number.isFinite(started)) {
      writeOwner({ ...owner, heldAt: now.toISOString() });
      return 'kept';
    }
    if (now.getTime() - started <= CLIP_HOLD_MAX_MS) return 'kept';
    await applyClipWipe({ kind: 'purge' });
    return 'purged';
  } catch (e) {
    console.warn('[clips] stale hold check failed:', e instanceof Error ? e.message : e);
    return 'none';
  }
}

/**
 * How many clips a chosen sign-out would delete, for the second-stage alert (criterion 17).
 * Every video in the folder, less those a row proves are removed (awaiting the sweep) and
 * those inside an Undo window, so a held clip with no row yet still counts. Errs loud: a
 * read that fails counts every video file, and a folder that cannot be listed counts one.
 */
export async function countPhoneClipsKept(): Promise<number> {
  let videos: { id: string; name: string }[];
  try {
    const dir = clipsDirectory();
    if (!dir.exists) return 0;
    videos = listClipFiles(true).filter((f) => f.video && !f.part).map((f) => ({ id: f.id, name: f.file.name }));
  } catch {
    return 1;
  }
  if (videos.length === 0) return 0;
  try {
    // The sweep's own test: a file goes only when its row is removed AND no live row names it
    // (a restored clip whose rename failed keeps the old name on its new row).
    const rows = await getDb().getAllAsync<{ id: string; gone: number; local_uri: string | null }>(
      `SELECT el.id AS id, el.local_uri AS local_uri,
              CASE WHEN el.deleted_at IS NOT NULL OR e.deleted_at IS NOT NULL THEN 1 ELSE 0 END AS gone
         FROM event_links el LEFT JOIN events e ON e.id = el.event_id
        WHERE el.source = 'device'`,
    );
    const goneIds = new Set(rows.filter((r) => r.gone === 1).map((r) => r.id));
    const namedLive = new Set(
      rows.filter((r) => r.gone === 0 && r.local_uri).map((r) => r.local_uri!.slice(r.local_uri!.lastIndexOf('/') + 1)),
    );
    return videos.filter((v) => namedLive.has(v.name) || (!goneIds.has(v.id) && !awaitingUndo.has(v.id))).length;
  } catch (e) {
    console.warn('[clips] count read failed, counting every file:', e instanceof Error ? e.message : e);
    return videos.length;
  }
}

// ── After each pull: owner, re-attach, end the hold, sweep ──────────────────

/**
 * The proof for a folder with no readable marker (CUL-3268). Each finished video is:
 *   • proven: a live row of this account's install names it, or its sidecar's holder id is this
 *     account's on this install (the proof C2's rebuild uses), or this launch is copying it or
 *     holds it inside its Undo window;
 *   • disproven: its sidecar is readable and names another holder id;
 *   • unknown: neither (no readable sidecar, no row naming it). A restore whose rename failed
 *     is one: its sidecar moved to the new id, and only its row, brought by the pull, proves it.
 *
 * Disproven clips go at once, files and all: another account's clips are never kept for a proof
 * and never claimed. An unknown clip while the links pull has not read waits for one (`wait`):
 * only the pull can bring the row that proves it. Otherwise, when any clip is proven, every
 * file that is not a proven clip's goes FIRST and the folder is then re-marked this account's,
 * HELD (`remarked`), so nothing unproven sits under this account's marker and the hold still
 * waits on a pull before the sweep. Nothing proven, or no holder id to prove with: `purge`.
 * A keychain that cannot be read cannot prove either way: `wait`.
 *
 * `unknownsExpired` bounds the unknown clip's wait (CUL-3275, CUL-3287): the caller passes true
 * once the folder's first-seen time is older than `CLIP_HOLD_MAX_MS`, and the clip is then
 * unproven. `heldSince` is that time, the re-mark's `heldAt`, so the re-mark never restarts it.
 */
async function proveMarkerlessFolder(
  userId: string,
  linksPulled: boolean,
  files: ReturnType<typeof listClipFiles>,
  stale: () => boolean,
  unknownsExpired: boolean,
  heldSince: number | null,
): Promise<'wait' | 'remarked' | 'purge'> {
  const holder = await existingHolderIdFor(userId);
  if (!holder.readable) return 'wait';
  if (!holder.id) return 'purge';
  // A live row of this account's install naming the file proves it too: a restore whose
  // rename failed keeps the old file name and moves its sidecar to the new id.
  // Its thumbnail too, by name: a restore whose thumbnail move failed leaves the frame under the
  // old id, named by the new row (the sweep keeps it by the same rule).
  const named = new Set<string>();
  const live = await getDb().getAllAsync<{ id: string; local_uri: string | null; thumb_local_uri: string | null }>(
    `SELECT id, local_uri, thumb_local_uri FROM event_links
      WHERE source = 'device' AND holder_id = ? AND deleted_at IS NULL`,
    [holder.id],
  );
  for (const r of live) {
    named.add(`${r.id}.mp4`);
    for (const uri of [r.local_uri, r.thumb_local_uri]) {
      if (uri) named.add(uri.slice(uri.lastIndexOf('/') + 1));
    }
  }
  // This launch's own work in flight: a copy (its part file included) or an Undo window.
  const inFlight = (id: string) => copying.has(id) || awaitingUndo.has(id);
  // A video one of our sidecars names under another id (a restore whose move failed, CUL-3282).
  const adopted = adoptedClipFiles(holder.id, files);
  const proven: string[] = [];
  const disproven: string[] = [];
  const unknown: string[] = [];
  for (const f of files) {
    if (!f.video || f.part) continue;
    if (inFlight(f.id) || named.has(f.file.name)) {
      proven.push(f.id);
      continue;
    }
    const side = readSidecar(f.id);
    if (side === null) (adopted.has(f.file.name) ? proven : unknown).push(f.id);
    else if (side.holder_id === holder.id) proven.push(f.id);
    else disproven.push(f.id);
  }
  // False when a sign-out overtook the settle, or a file would not go: the folder is then left
  // unmarked for the next settle, never re-marked with an unproven file still in it.
  const dropFiles = (doomed: typeof files): boolean => {
    let all = true;
    for (const f of doomed) {
      if (stale()) return false;
      deleteQuietly(f.file);
      if (f.file.exists) all = false;
    }
    return all;
  };
  const drop = (ids: string[]): boolean => {
    const gone = new Set(ids);
    return dropFiles(files.filter((f) => gone.has(f.id)));
  };
  if (!drop(disproven)) return 'wait';
  // The wait is bounded (CUL-3275): past `CLIP_HOLD_MAX_MS` an unknown clip is unproven, as it
  // is once the pull has read. The accepted cost (PM, 2026-12-19): an owner's clip only a row
  // could prove is lost if this account's pull fails 30 straight days.
  if (unknown.length > 0 && !linksPulled && !unknownsExpired) return 'wait';
  if (proven.length === 0) return 'purge';
  // Every file that is not a proven clip's goes before the re-mark: the unknown videos, and any
  // thumbnail, sidecar or part with no proven video beside it, which can prove nothing. A file
  // a live row of ours names, or this launch's work in flight, is a proven clip's.
  const keep = new Set(proven);
  for (const id of proven) {
    const adopter = adopted.get(`${id}.mp4`);
    if (adopter) keep.add(adopter); // the note that proves it lives under its restored id
  }
  // A thumbnail a kept note names under another id is its clip's too.
  const ownedBy = (f: (typeof files)[number]) => keep.has(f.id) || inFlight(f.id) || named.has(f.file.name)
    || (adopted.has(f.file.name) && keep.has(adopted.get(f.file.name)!));
  if (!dropFiles(files.filter((f) => !ownedBy(f))) || stale()) return 'wait';
  try {
    writeOwner({ userId, held: true, heldAt: new Date(heldSince ?? Date.now()).toISOString(), heldSignedIn: true });
  } catch (e) {
    console.warn('[clips] could not re-mark the folder:', e instanceof Error ? e.message : e);
    return 'wait';
  }
  return 'remarked';
}

/**
 * Where a row's column points after the re-point step (CUL-3276): the new-id file when it is
 * here; else the file the stored path names, by its name in the folder as it is now (iOS
 * moves the container), when that name is a whole clip file of this kind and it is here;
 * else nothing. `stored` is passed only for this account's live row.
 */
function pointAt(fresh: File, stored: string | null | undefined, kind: 'mp4' | 'jpg'): string | null {
  if (fresh.exists) return fresh.uri;
  if (!stored) return null;
  const name = stored.slice(stored.lastIndexOf('/') + 1);
  const m = CLIP_FILE.exec(name);
  if (!m || m[2] !== kind || m[3]) return null;
  const kept = new File(clipsDirectory(), name);
  return kept.exists ? kept.uri : null;
}

/**
 * Run after each hydration (lib/sync.ts), with whether its `event_links` pull READ.
 *
 * 1. A folder marked as another account's is purged (C2). One with no readable marker beside
 *    files keeps what `proveMarkerlessFolder` proves this account's, and purges the rest.
 * 2. This account's rows held by this install (its holder id) point at their files as they
 *    are now: a row with no path gets one (a hold ending), and a row whose stored path names
 *    the app container as it was (iOS moves it on an app update or a restore) is re-pointed.
 *    Local columns only: nothing is re-queued.
 * 3. A hold ends once the pull has read.
 * 4. Outside a hold, a clip no row names is rebuilt from its sidecar when its log is here and
 *    live (a marker the wipe took before it was pushed), kept while its log has not arrived,
 *    and deleted otherwise; during a hold, only files a row proves are not live go. A file being copied, or inside its Undo window, stays.
 *    A row whose log is not on this phone yet keeps its file (an events pull that failed is
 *    not a removal).
 */
export async function settlePhoneClips(
  userId: string,
  linksPulled: boolean,
  stale: () => boolean = () => false,
  reproved = false,
): Promise<void> {
  // FR-9: a sign-out landing mid-settle empties the rows this reads, and an emptied table reads
  // as "no row names these files". Every write and delete below re-checks the epoch first, so a
  // settle overtaken by a wipe deletes nothing (the wipe's own clip step decides instead).
  if (stale()) return;
  const files = listClipFiles();
  const { record: owner, unreadable } = readOwner();
  // A folder with no readable marker beside files (CUL-3262, CUL-3268): torn or unreadable, or
  // missing. A marker that cannot be read is not evidence of another account, so a torn one
  // waits 30 days from the folder's first-seen time (CUL-3287; not from when it broke: no date
  // says that). A missing one goes to the proof at once, as it purged at once before. The proof is
  // `proveMarkerlessFolder`: clips proven this account's are kept and the folder re-marked as
  // this account's, HELD; anything it disproves goes; anything a pull could still prove waits
  // for one. Only what it cannot keep falls through to the unmarked purge below.
  if (unreadable || (!owner && files.length > 0)) {
    const now = new Date();
    const since = files.length > 0 ? firstSeenMs(now) : null;
    const age = since === null ? null : now.getTime() - since;
    if (unreadable && (age === null || age <= CLIP_HOLD_MAX_MS)) return;
    // An unknown clip waits for a pull at most 30 days from the first-seen time (CUL-3275); one
    // that can be neither read nor recorded has no age, and keeps waiting. A torn or unreadable
    // marker reaches the proof only past 30 days, and is then settled like the missing one: its
    // unknown clips are unproven too (CUL-3287 instance 3).
    const unknownsExpired = age !== null && age > CLIP_HOLD_MAX_MS;
    const proof = await proveMarkerlessFolder(userId, linksPulled, files, stale, unknownsExpired, since);
    if (proof === 'wait') return;
    // Once: the re-mark makes the marker readable, and a second pass that still reads none
    // (a write the disk took and lost) must not loop; the next pull's settle tries again.
    if (proof === 'remarked') return reproved ? undefined : settlePhoneClips(userId, linksPulled, stale, true);
  }
  if (files.length === 0) {
    if (owner?.held && linksPulled && owner.userId === userId && !stale()) writeSettledOwner(userId);
    return;
  }
  if (!owner || owner.userId !== userId) {
    if (stale()) return;
    // `owner` was read before the proof's awaits (CUL-3285): a save for this account landing in
    // them has marked the folder this account's and is copying into it. A marker that now names
    // this account is not purged on; the next settle decides on a fresh read.
    if (readOwner().record?.userId === userId) return;
    await purgeExceptCopying();
    await forgetOtherAccountsHolder(userId);
    return;
  }
  if (!owner.held) {
    // Placed and settled: a first-seen time a failed clear left behind must not date a later fault.
    clearFirstSeen();
  } else if (!linksPulled && !owner.heldSignedIn) {
    // CUL-3293: this hold is read by a settle for its own account, so the account is signed in
    // again. Its `heldAt` is the earlier sign-out's; marked signed-in, the next sign-out's wipe
    // restarts the 30 days at that sign-out, never counting from the first one.
    if (stale()) return;
    try {
      writeOwner({ ...owner, heldSignedIn: true });
    } catch (e) {
      console.warn('[clips] could not mark the hold signed in:', e instanceof Error ? e.message : e);
    }
  }
  const db = getDb();
  let rebuilt = false;
  const holder = await existingHolderIdFor(userId);
  // A keychain that cannot be read leaves this account's clips unclaimable for now: end
  // nothing and delete nothing until a pull that can read it (the hold stays as it is).
  if (!holder.readable) return;
  const holderId = holder.id;
  if (holderId) {
    const ids = [...new Set(files.filter((f) => f.video && !f.part).map((f) => f.id))];
    for (const id of ids) {
      if (stale()) return;
      // A restore whose move failed (CUL-3276) leaves this account's live row naming a file
      // still under the old id, and nothing can make that file again (a thumbnail is taken
      // only at save). Such a row keeps naming it, in the folder as it is now, so the sweep
      // below keeps it. Only a live row of this holder's is read: any other row is pointed
      // at the new-id files exactly as before, and keeps no old name.
      const live = await db.getFirstAsync<{ local_uri: string | null; thumb_local_uri: string | null }>(
        `SELECT el.local_uri AS local_uri, el.thumb_local_uri AS thumb_local_uri
           FROM event_links el JOIN events e ON e.id = el.event_id
          WHERE el.id = ? AND el.source = 'device' AND el.holder_id = ?
            AND el.deleted_at IS NULL AND e.deleted_at IS NULL`,
        [id, holderId],
      );
      const video = pointAt(clipFile(id), live?.local_uri, 'mp4');
      const thumb = pointAt(clipThumbFile(id), live?.thumb_local_uri, 'jpg');
      if (stale()) return;
      await db.runAsync(
        `UPDATE event_links SET local_uri = ?, thumb_local_uri = ?
          WHERE id = ? AND source = 'device' AND holder_id = ?
            AND (local_uri IS NULL OR local_uri <> ? OR thumb_local_uri IS NOT ?)`,
        [video, thumb, id, holderId, video, thumb],
      );
    }
  }
  if (stale()) return;
  // A hold over clips the phone could not place is bounded while signed in too (CUL-3287): past
  // 30 days from the folder's first-seen time, the sweep runs as if the pull had read, so an
  // unknown or disproven clip goes while a row, this install's sidecar, or a log not yet here
  // still keeps one. A sign-out hold over a folder that never lost its marker (C2) has no
  // first-seen time and waits for its pull. One that did keeps the time through the sign-out on
  // purpose (team call, CUL-3287): clearing it would restart this bound at every sign-in, while
  // the signed-out purge still counts from the sign-out (`heldAt`, CUL-3290 and CUL-3293).
  const since = owner.held && !linksPulled && readFirstSeen() !== null ? firstSeenMs(new Date()) : null;
  const bounded = since !== null && Date.now() - since > CLIP_HOLD_MAX_MS;
  const held = owner.held && !linksPulled && !bounded;
  if (owner.held && linksPulled) writeSettledOwner(userId);

  // Every device row on this phone: removed (the item, or its log here and removed: the live
  // predicate's two halves, lib/liveClips.ts), and the file names a live row points at (a
  // restored clip whose rename failed keeps its old names). A row whose log has not arrived
  // proves nothing.
  const rows = await db.getAllAsync<{ id: string; gone: number; local_uri: string | null; thumb_local_uri: string | null }>(
    `SELECT el.id AS id,
            CASE WHEN el.deleted_at IS NOT NULL OR e.deleted_at IS NOT NULL THEN 1 ELSE 0 END AS gone,
            el.local_uri AS local_uri, el.thumb_local_uri AS thumb_local_uri
       FROM event_links el LEFT JOIN events e ON e.id = el.event_id
      WHERE el.source = 'device'`,
  );
  const byId = new Map(rows.map((r) => [r.id, r.gone === 1]));
  const namedByLiveRow = new Set<string>();
  for (const r of rows) {
    if (r.gone === 1) continue;
    for (const uri of [r.local_uri, r.thumb_local_uri]) {
      if (uri) namedByLiveRow.add(uri.slice(uri.lastIndexOf('/') + 1));
    }
  }
  const groups = new Map<string, typeof files>();
  for (const f of files) groups.set(f.id, [...(groups.get(f.id) ?? []), f]);
  // Files one of our notes names under another id (CUL-3282): that note's group decides them.
  const adopted = holderId ? adoptedClipFiles(holderId, files) : new Map<string, string>();

  for (const [id, group] of groups) {
    if (stale()) return;
    if (copying.has(id) || awaitingUndo.has(id)) continue;
    const gone = byId.get(id);
    if (gone !== undefined) {
      // Named by its own row: the row decides, file by file, unless a live row names it.
      if (gone) for (const f of group) if (!namedByLiveRow.has(f.file.name)) deleteQuietly(f.file);
      continue;
    }
    if (group.some((f) => namedByLiveRow.has(f.file.name))) continue;
    if (held) continue; // a held file waits for this account's rows to come back down
    if (group.every((f) => adopted.has(f.file.name))) continue;
    // No row names it. A finished copy carries its sidecar: rebuild the marker the wipe took
    // (C2), drop it when its log is here and removed, keep it while its log has not arrived.
    // Its video may sit under another id the sidecar names (a restore whose move failed).
    const side = group.some((f) => !f.part && f.file.name === `${id}.json`) ? readSidecar(id) : null;
    const clip = side ? sidecarClipFiles(side) : null;
    if (side && clip?.video && holderId && side.holder_id === holderId) {
      // A live row already names the video (its own, the pull brought back): never a second.
      if (namedByLiveRow.has(clip.video.name)) continue;
      const log = await db.getFirstAsync<{ pet_id: string; deleted_at: string | null }>(
        'SELECT pet_id, deleted_at FROM events WHERE id = ?',
        [side.event_id],
      );
      if (!log) continue;
      if (log.deleted_at === null) {
        if (stale()) return;
        const at = new Date().toISOString();
        // The LOG's pet (BKL-3, and 132's guard): a log moved to another pet carries its clip.
        // The log is checked again in the write itself (CUL-3260): one removed since the read
        // above gets no marker back, and the next settle reads it removed and takes the files.
        const res = await db.runAsync(
          `INSERT OR IGNORE INTO event_links (id, event_id, pet_id, source, kind, duration_s, device_kind, holder_id,
                                              local_uri, thumb_local_uri, created_at, updated_at, synced)
           SELECT ?, e.id, e.pet_id, 'device', 'video', ?, ?, ?, ?, ?, ?, ?, 0
             FROM events e WHERE e.id = ? AND e.deleted_at IS NULL`,
          [id, side.duration_s, side.device_kind, side.holder_id,
           clip.video.uri, clip.thumb ? clip.thumb.uri : null, side.created_at, at, side.event_id],
        );
        if (res.changes > 0) rebuilt = true;
        continue;
      }
      // Its log is here and removed: the clip goes, wherever its files sit.
      deleteQuietly(clip.video);
      deleteQuietly(clip.thumb);
    }
    for (const f of group) deleteQuietly(f.file);
  }
  if (rebuilt) pushEventLinks();
}
