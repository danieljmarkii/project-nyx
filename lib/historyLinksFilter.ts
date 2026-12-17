// History's *With a video or link* (Links PR-10, CUL-3191; spec docs/nyx-links-requirements.md
// §2.3 (B), criterion 12; mock round 3, Retrieval B).
//
// One of the two readers §6 sanctions (the other is the visit block's All N), named in
// `guards/eventLinksReaders.test.ts`. It reads through `lib/liveClips.ts` and nothing else of
// the links module, and never names the table itself: the join and the predicate are the
// reader's, so an item is live here exactly when it is live on the record and the visit page.
//
// ── WHAT IT COUNTS: LOGS ───────────────────────────────────────────────────────────
// The row counts LOGS, like Photographed and With a note beside it. The join is pre-aggregated
// (`SELECT DISTINCT event_id`), so a log with three clips is one row of the list and one in
// the count, and no row of History's one-to-one select is multiplied. It is a fact about the
// log: yes or no. It never says how many, and nothing here reads what an item shows.
//
// Scoped by the LOG's pet: the outer query joins on the log's id and filters on the log's
// `pet_id`, never the item's frozen one (BKL-3), so a log moved to another pet takes its
// items with it.
//
// The flag gates the door, never the data (GAP-16): this fragment is computed whatever
// `links` says, and History shows the row, the mark and the run break only with it on.

import { LIVE_EVENT_LINK_FROM_SQL, LIVE_EVENT_LINK_SQL } from './liveClips';

/** The live items' logs, one row per log, as a LEFT JOIN onto `events e`. Its alias is
 *  `lnk`; the subquery's own `el` and `e` are scoped inside it. */
export const LINKED_JOIN = `LEFT JOIN (SELECT DISTINCT el.event_id AS event_id FROM ${LIVE_EVENT_LINK_FROM_SQL} WHERE ${LIVE_EVENT_LINK_SQL}) lnk ON lnk.event_id = e.id`;

/** The log carries at least one live clip or link. */
export const LINKED_SQL = 'lnk.event_id IS NOT NULL';

/** The type sheet's row, the pill's name for the filter, and the toast's words for it
 *  (spec §2.3: *find it in History under With a video or link*). */
export const WITH_LINK_LABEL = 'With a video or link';

/** The section heading over Photographed, With a note and this row while `links` is on
 *  (panel 2, P5-F13). Flag off, the heading stays *Photos and notes*. */
export const LINKS_SECTION = 'Photos, notes and links';

/** The mark's spoken word on the day row: a yes, never a number (BRK-7). */
export const LINKED_SPOKEN = 'with a video or link';
