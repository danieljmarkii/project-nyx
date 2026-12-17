// The writers for the clips and links on a log (Links PR-02, CUL-3180; spec
// docs/nyx-links-requirements.md §7). LOCAL-FIRST: every write lands in the phone's
// `event_links` mirror and is pushed by `syncPendingEventLinks`, which holds a row until
// its log has landed.
//
// None of these reads the `links` flag. The flag gates the doors (the screens, PR-04 on),
// never the data: a phone with the flag off still pulls, wipes and tombstones (GAP-16).
//
// T-15: nothing here fills `label` from a file path or a device name. `label` is the
// owner's own words, typed into the card, and only ever arrives from the caller.
//
// Every write that re-queues a row sets `synced = 0, sync_attempts = 0, sync_error = NULL`
// and MOVES `updated_at` (C-23), so a push already in the air never marks it synced.

import { getDb } from './db';
import { checkLinkAddress } from './linkAddress';
import { kindFromAddress } from './linkHosts';
import { LIVE_EVENT_LINK_FROM_SQL, LIVE_EVENT_LINK_SQL } from './liveClips';
import { uuid } from './utils';

/** The server's caps (migration 132's CHECKs). */
export const LINK_LABEL_MAX = 80;
export const LINK_TITLE_MAX = 200;
export const LINK_SITE_NAME_MAX = 200;

export type LinkPreviewStatus = 'ok' | 'private' | 'none' | 'pending';
export type LinkKind = 'video' | 'page' | 'unknown';

/** Kick the queue, fire-and-forget. The drain holds a row until its log has landed. */
export function pushEventLinks(): void {
  // Lazy: lib/sync.ts sits under the modules this one imports.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { syncPendingEventLinks } = require('./sync') as typeof import('./sync');
  syncPendingEventLinks().catch((e: unknown) => console.warn('[links] push failed (queued):', e));
}

/** The not-added error every caller already handles when the log is gone. */
const LOG_NOT_FOUND = 'The log to add to was not found';

/** The log a new item is added to: its pet is the LOG's (the guard checks the same). */
async function liveLog(eventId: string): Promise<{ pet_id: string }> {
  const log = await getDb().getFirstAsync<{ pet_id: string }>(
    'SELECT pet_id FROM events WHERE id = ? AND deleted_at IS NULL',
    [eventId],
  );
  if (!log) throw new Error(LOG_NOT_FOUND);
  return log;
}

/**
 * The version a re-queueing write stamps: now, or one millisecond past the row's current
 * version when the clock has not moved past it. markSynced matches the version a push READ
 * (C-23); two writes inside one millisecond (a title landing as the owner names the card)
 * would otherwise share it, and the push of the first would mark the second as sent.
 */
function nextVersion(now: Date, current: string): string {
  const prev = Date.parse(current);
  const at = Number.isNaN(prev) ? now.getTime() : Math.max(now.getTime(), prev + 1);
  return new Date(at).toISOString();
}

function capped(value: string | null | undefined, max: number): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.slice(0, max);
}

export interface AddEventLink {
  eventId: string;
  /** What the owner pasted. Checked by the one address rule (lib/linkAddress.ts). */
  address: string;
  label?: string | null;
  now?: Date;
}

/**
 * Add a pasted link to a log. Never waits on a preview (criterion 3): the row lands with
 * `preview_status = 'pending'` and the reader fills it in later through `updateEventLink`.
 * Throws on an address the rule refuses (the field has already said why) and on a log
 * this phone does not hold live.
 */
export async function addEventLink(input: AddEventLink): Promise<string> {
  const db = getDb();
  const live = await db.getAllAsync<{ url: string }>(
    `SELECT el.url FROM ${LIVE_EVENT_LINK_FROM_SQL}
      WHERE el.event_id = ? AND el.source = 'link' AND ${LIVE_EVENT_LINK_SQL}`,
    [input.eventId],
  );
  const check = checkLinkAddress(input.address, live.map((r) => r.url));
  if (!check.ok) throw new Error(`The link was not saved (${check.reason})`);
  const id = uuid();
  const at = (input.now ?? new Date()).toISOString();
  // One statement checks the log is live, takes its pet and writes the row (CUL-3258): a
  // separate read then INSERT leaves a gap an Undo of the log could land in, orphaning a
  // live link on a removed log. No live log, no row.
  const res = await db.runAsync(
    `INSERT INTO event_links (id, event_id, pet_id, source, url, label, kind, preview_status,
                              created_at, updated_at, synced)
     SELECT ?, e.id, e.pet_id, 'link', ?, ?, ?, 'pending', ?, ?, 0
       FROM events e WHERE e.id = ? AND e.deleted_at IS NULL`,
    [id, check.address, capped(input.label, LINK_LABEL_MAX), kindFromAddress(check.address), at, at,
     input.eventId],
  );
  if (res.changes === 0) throw new Error(LOG_NOT_FOUND);
  pushEventLinks();
  return id;
}

export interface EventLinkChange {
  /** The owner's name; null or blank clears it, which restores the display name. */
  label?: string | null;
  /** From the preview reader, for a link only. */
  title?: string | null;
  site_name?: string | null;
  kind?: LinkKind | null;
  preview_status?: LinkPreviewStatus | null;
}

const KINDS: readonly (LinkKind | null)[] = ['video', 'page', 'unknown', null];
const PREVIEW_STATUSES: readonly (LinkPreviewStatus | null)[] = ['ok', 'private', 'none', 'pending', null];

const LINK_ONLY: readonly (keyof EventLinkChange)[] = ['title', 'site_name', 'preview_status'];

/**
 * Change a live item's name or a link's preview. A removed item is never written: its
 * fields are empty for good, and a preview that lands after a Remove must not refill one.
 */
export async function updateEventLink(id: string, change: EventLinkChange, now: Date = new Date()): Promise<void> {
  // 132's sets, checked here: a value outside them is a terminal refusal the push would
  // only meet later, and the edit would be lost to it.
  if ('kind' in change && !KINDS.includes(change.kind ?? null)) throw new Error('Unknown link kind');
  if ('preview_status' in change && !PREVIEW_STATUSES.includes(change.preview_status ?? null)) {
    throw new Error('Unknown preview status');
  }
  const db = getDb();
  const row = await db.getFirstAsync<{ source: string; updated_at: string }>(
    'SELECT source, updated_at FROM event_links WHERE id = ? AND deleted_at IS NULL',
    [id],
  );
  if (!row) return;
  const sets: string[] = [];
  const params: (string | null)[] = [];
  const put = (col: string, value: string | null) => { sets.push(`${col} = ?`); params.push(value); };
  if ('label' in change) put('label', capped(change.label, LINK_LABEL_MAX));
  if (row.source === 'link') {
    if ('title' in change) put('title', capped(change.title, LINK_TITLE_MAX));
    if ('site_name' in change) put('site_name', capped(change.site_name, LINK_SITE_NAME_MAX));
    if ('preview_status' in change) put('preview_status', change.preview_status ?? null);
  } else if (LINK_ONLY.some((k) => k in change)) {
    // A phone clip was never on the web: 132 refuses a title, site or preview on it.
    throw new Error('A phone clip has no preview');
  }
  if ('kind' in change) put('kind', change.kind ?? null);
  if (sets.length === 0) return;
  const at = nextVersion(now, row.updated_at);
  const res = await db.runAsync(
    `UPDATE event_links SET ${sets.join(', ')}, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND deleted_at IS NULL`,
    [...params, at, id],
  );
  if (res.changes > 0) pushEventLinks();
}

/**
 * What Remove holds IN MEMORY for the in-place Undo (T-13). Never written anywhere: the
 * row itself is emptied at the tap, so a kill leaves nothing behind on the phone or the
 * server. Undo writes a NEW row from it (`undoRemoveEventLink`).
 */
export interface HeldEventLink {
  event_id: string;
  source: 'link' | 'device';
  url: string | null;
  title: string | null;
  label: string | null;
  site_name: string | null;
  kind: string | null;
  preview_status: string | null;
  duration_s: number | null;
  device_kind: string | null;
  holder_id: string | null;
  local_uri: string | null;
  thumb_local_uri: string | null;
}

/**
 * Remove an item: the tombstone is written with its address, title, label and site name
 * ALREADY EMPTY (T-13, D-L4) and pushed at once. The server empties them again whatever
 * arrives. A phone clip keeps its local file paths on the row until the Undo lapses; its
 * file is PR-13's to delete then, not at the tap (§7.3). Returns null when there was
 * nothing live to remove.
 */
export async function removeEventLink(id: string, now: Date = new Date()): Promise<HeldEventLink | null> {
  const db = getDb();
  const held = await db.getFirstAsync<HeldEventLink & { updated_at: string }>(
    `SELECT updated_at, event_id, source, url, title, label, site_name, kind, preview_status, duration_s,
            device_kind, holder_id, local_uri, thumb_local_uri
       FROM event_links WHERE id = ? AND deleted_at IS NULL`,
    [id],
  );
  if (!held) return null;
  const at = nextVersion(now, held.updated_at);
  const deletedAt = now.toISOString();
  const res = await db.runAsync(
    `UPDATE event_links
        SET deleted_at = ?, url = NULL, title = NULL, label = NULL, site_name = NULL, holder_id = NULL,
            updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND deleted_at IS NULL`,
    [deletedAt, at, id],
  );
  if (res.changes === 0) return null;
  pushEventLinks();
  const { updated_at: _version, ...values } = held;
  return values;
}

/**
 * The in-place Undo: a NEW row from the held values (T-13), never the removed row brought
 * back (132 keeps a removed row removed). Throws when the log is no longer live: the item
 * cannot come back onto a removed log.
 */
export async function undoRemoveEventLink(held: HeldEventLink, now: Date = new Date()): Promise<string> {
  const { pet_id } = await liveLog(held.event_id);
  const id = uuid();
  const at = now.toISOString();
  await getDb().runAsync(
    `INSERT INTO event_links (id, event_id, pet_id, source, url, title, label, site_name, kind,
                              preview_status, duration_s, device_kind, holder_id, local_uri,
                              thumb_local_uri, created_at, updated_at, synced)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [id, held.event_id, pet_id, held.source, held.url, held.title, held.label, held.site_name,
     held.kind, held.preview_status, held.duration_s, held.device_kind, held.holder_id,
     held.local_uri, held.thumb_local_uri, at, at],
  );
  pushEventLinks();
  return id;
}
