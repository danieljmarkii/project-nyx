// The one predicate for the clips and links on a log (Links PR-02, CUL-3180; spec
// docs/nyx-links-requirements.md §7.2, GAP-18).
//
// LIVE means the item AND its log are both undeleted. Nothing else decides it: not the
// links flag (the flag gates the doors, never the data, GAP-16), not the log's type (a
// stored item on a log that changed type stays stored; which logs SHOW the section is
// the screen's rule, spec §2.1, GAP-22), and not whether this phone holds a clip's file.
//
// Every reader of `event_links` goes through this file: the record's section (PR-04),
// History's filter count (PR-10) and the visit block's All N (PR-09). A reader that wrote
// its own `deleted_at IS NULL` would forget the log half, and a removed log's items would
// come back on a surface that lists items rather than logs.
//
// Readers scope by the LOG's pet, never `event_links.pet_id` (BKL-3): pet_id is frozen
// when the row is made, so a log moved to another pet leaves its items' pet_id behind.

import { getDb } from './db';

/** The predicate, over `event_links` aliased `el` joined to `events` aliased `e`. */
export const LIVE_EVENT_LINK_SQL = 'el.deleted_at IS NULL AND e.deleted_at IS NULL';

/** The join every reader uses: an item without its log on this phone is never live. */
export const LIVE_EVENT_LINK_FROM_SQL = 'event_links el JOIN events e ON e.id = el.event_id';

/** The same rule for a row already in hand (a store, a test). */
export function isLiveEventLink(
  item: { deleted_at: string | null },
  log: { deleted_at: string | null } | null | undefined,
): boolean {
  return item.deleted_at === null && log != null && log.deleted_at === null;
}

export interface LiveEventLink {
  id: string;
  event_id: string;
  /** The LOG's pet (BKL-3), not the row's frozen pet_id. */
  pet_id: string;
  source: 'link' | 'device';
  url: string | null;
  title: string | null;
  label: string | null;
  site_name: string | null;
  kind: 'video' | 'page' | 'unknown' | null;
  preview_status: 'ok' | 'private' | 'none' | 'pending' | null;
  duration_s: number | null;
  device_kind: 'iPhone' | 'iPad' | 'Android' | null;
  holder_id: string | null;
  local_uri: string | null;
  thumb_local_uri: string | null;
  created_at: string;
}

const LIVE_COLUMNS = `el.id, el.event_id, e.pet_id AS pet_id, el.source, el.url, el.title, el.label,
       el.site_name, el.kind, el.preview_status, el.duration_s, el.device_kind, el.holder_id,
       el.local_uri, el.thumb_local_uri, el.created_at`;

/** A log's live items, oldest first (the order they were added). */
export async function readLiveEventLinks(eventId: string): Promise<LiveEventLink[]> {
  return getDb().getAllAsync<LiveEventLink>(
    `SELECT ${LIVE_COLUMNS}
       FROM ${LIVE_EVENT_LINK_FROM_SQL}
      WHERE el.event_id = ? AND ${LIVE_EVENT_LINK_SQL}
      ORDER BY el.created_at ASC, el.id ASC`,
    [eventId],
  );
}
