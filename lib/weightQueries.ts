// I/O-free module holding the shared weight SQL, so a query can be run by lib/weight.ts
// and tested over a real database without the sync and Supabase imports. Mirrors
// lib/foodQueries.ts / lib/eventAttachmentQueries.ts / lib/medicationQueries.ts.

import { SAME_WEIGH_IN_MS } from './weightStory';

// Newest weigh-in first: when it was taken, then when it was entered, so at one instant the
// entry made last is the latest (CUL-3378). Parsed, never text (C-40): a row this phone wrote
// ends `.000Z` and the same instant pulled from the server ends `+00:00`, so as text they are
// not even a tie. The SQL twin of `compareWeighIns` (lib/weightStory.ts).
export const NEWEST_WEIGH_IN_FIRST_SQL = 'julianday(e.occurred_at) DESC, julianday(e.created_at) DESC';

// Does the weigh-in `e` count? Not when another under a minute away was entered after it: the
// SQL form of `collapseWeighIns` (lib/weightStory.ts, CUL-3380), held to it by a parity test.
// SQLite keeps an instant in whole milliseconds, so ROUND gives the exact gap back and two
// weights at 10:30 and 10:31 stay two. `withValue`: the replacing entry must have its weight on
// this phone, for a query that reads only entries that do. The text range only lets the
// (pet_id, occurred_at) index find the few candidates; it is wider than the rule by a minute each
// side, so how an instant is spelled never decides (C-40), and the parsed gap does.
const countedWeighInSql = (withValue: boolean) =>
  `NOT EXISTS (
      SELECT 1 FROM events s${withValue ? ' CROSS JOIN weight_checks sw ON sw.event_id = s.id' : ''}
       WHERE s.pet_id = e.pet_id AND s.event_type = 'weight_check' AND s.deleted_at IS NULL AND s.id <> e.id
         AND s.occurred_at BETWEEN strftime('%Y-%m-%dT%H:%M', e.occurred_at, '-2 minutes')
                               AND strftime('%Y-%m-%dT%H:%M', e.occurred_at, '+2 minutes')
         AND ABS(ROUND((julianday(s.occurred_at) - julianday(e.occurred_at)) * 86400000)) < ${SAME_WEIGH_IN_MS}
         AND (julianday(s.created_at) > julianday(e.created_at)
           OR (julianday(s.created_at) = julianday(e.created_at)
             AND (julianday(s.occurred_at) > julianday(e.occurred_at)
               OR (julianday(s.occurred_at) = julianday(e.occurred_at) AND s.id > e.id)))))`;
export const COUNTED_WEIGH_IN_SQL = countedWeighInSql(true);

// A pet's LATEST weight reading (kg): newest by the parent event's occurred_at — a
// back-dated entry sorts to its true place, never where it was typed — and soft-delete
// filtered, since deletedness lives on the parent event (weight_checks has no own
// deleted_at). One bound param: the pet id. Returns a single { event_id, weight_kg } row or none.
export const LATEST_WEIGHT_KG_QUERY =
  `SELECT wc.event_id AS event_id, wc.weight_kg AS weight_kg
     FROM weight_checks wc
     JOIN events e ON e.id = wc.event_id
    WHERE wc.pet_id = ? AND e.deleted_at IS NULL AND ${COUNTED_WEIGH_IN_SQL}
    ORDER BY ${NEWEST_WEIGH_IN_FIRST_SQL}
    LIMIT 1`;

// The latest reading WITH its date, for the hint under the log form's empty field
// ("Last: {n} lb on {date}", `weightHint` in lib/weight.ts, CUL-3351).
// Same order as LATEST_WEIGHT_KG_QUERY, but read from the EVENT, so a weigh-in whose value
// has not reached this phone (events hydrate well ahead of weight_checks) comes back with a
// null `weight_kg` rather than as no row: "not known", never "never weighed" (C-12).
export const LATEST_WEIGHING_QUERY =
  `SELECT wc.weight_kg AS weight_kg, e.occurred_at AS occurred_at
     FROM events e
     LEFT JOIN weight_checks wc ON wc.event_id = e.id
    WHERE e.pet_id = ? AND e.event_type = 'weight_check' AND e.deleted_at IS NULL
      AND ${countedWeighInSql(false)}
    ORDER BY ${NEWEST_WEIGH_IN_FIRST_SQL}
    LIMIT 1`;
