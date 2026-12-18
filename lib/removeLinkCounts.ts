// How many videos and links go with a log the owner is removing (CUL-3244; spec
// docs/nyx-links-requirements.md §5.2, last bullet: *…and its 2 videos and links.*).
//
// A third reader §6's two do not name, sanctioned by §5.2 itself and registered by path in
// `guards/eventLinksReaders.test.ts`. It reads through `lib/liveClips.ts` and nothing else of
// the links module, never names the table, and selects only each live item's SOURCE: a count
// by kind, never an address, title, name or site. What the owner is told is how many things
// leave with the log, which is a fact about the removal, not about what an item shows.
//
// Live means live on the record (GAP-18): an item the owner already removed is not counted,
// and an item on a log whose type lost its section still is, because it still goes (GAP-22).
// The flag gates the doors, never the data (GAP-16), so the count is read whatever `links`
// says: a removal takes the items with it either way.

import { getDb } from './db';
import { LIVE_EVENT_LINK_FROM_SQL, LIVE_EVENT_LINK_SQL } from './liveClips';
import type { RemovableLinkCounts } from './completionCard';

/** The pure fold of the grouped rows, so the counting is tested without a database. */
export function linkCountsFromRows(rows: readonly { source: string; n: number }[]): RemovableLinkCounts {
  const counts: RemovableLinkCounts = { videos: 0, links: 0 };
  for (const row of rows) {
    const n = Number(row.n);
    if (!Number.isFinite(n) || n <= 0) continue;
    if (row.source === 'device') counts.videos += n;
    else if (row.source === 'link') counts.links += n;
  }
  return counts;
}

/** The log's live items, counted by source. Throws on a failed read: the caller says so, hedged. */
export async function readRemovableLinkCounts(eventId: string): Promise<RemovableLinkCounts> {
  const rows = await getDb().getAllAsync<{ source: string; n: number }>(
    `SELECT el.source AS source, COUNT(*) AS n
       FROM ${LIVE_EVENT_LINK_FROM_SQL}
      WHERE el.event_id = ? AND ${LIVE_EVENT_LINK_SQL}
      GROUP BY el.source`,
    [eventId],
  );
  return linkCountsFromRows(rows);
}

/**
 * How long an Undo waits for the count. A local read answers in milliseconds; one that never
 * answers (a hung handle) must not leave the Undo dead on a card whose dwell it paused, so past
 * this it reads as a failed read and the gate says it hedged.
 */
export const UNDO_LINK_COUNT_BOUND_MS = 1500;

/**
 * The same count for an Undo at its tap (CUL-3256): the card's named Undo and the sheet's beat.
 * A link can land on a just-written log while its Undo is up (Log it now, Share to Culprit), so
 * the record is asked, never assumed empty. A failed or stalled read is null, which the gate says
 * hedged (*any videos or links on it*), never as nothing (C-12).
 */
export async function readUndoLinkCounts(eventId: string): Promise<RemovableLinkCounts | null> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const bound = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), UNDO_LINK_COUNT_BOUND_MS); });
  try {
    return await Promise.race([readRemovableLinkCounts(eventId), bound]);
  } catch (e) {
    console.error('[undo] link count read failed:', e);
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
