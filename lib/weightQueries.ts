// I/O-free leaf module holding shared weight SQL, so a query can be imported by both
// lib/weight.ts (the write-side owner, which imports lib/sync.ts for the push) and
// lib/sync.ts (the snapshot-reconcile path) WITHOUT the weight → sync import cycle that
// would otherwise force the SQL to be duplicated. Mirrors lib/foodQueries.ts /
// lib/eventAttachmentQueries.ts / lib/medicationQueries.ts (CUL-293, code-review).

// Newest weigh-in first: when it was taken, then when it was entered, so at one instant the
// entry made last is the latest (CUL-3378). Parsed, never text (C-40): a row this phone wrote
// ends `.000Z` and the same instant pulled from the server ends `+00:00`, so as text they are
// not even a tie. The SQL twin of `compareWeighIns` (lib/weightStory.ts).
export const NEWEST_WEIGH_IN_FIRST_SQL = 'julianday(e.occurred_at) DESC, julianday(e.created_at) DESC';

// A pet's LATEST weight reading (kg): newest by the parent event's occurred_at — a
// back-dated entry sorts to its true place, never where it was typed — and soft-delete
// filtered, since deletedness lives on the parent event (weight_checks has no own
// deleted_at). One bound param: the pet id. Returns a single { weight_kg } row or none.
export const LATEST_WEIGHT_KG_QUERY =
  `SELECT wc.weight_kg AS weight_kg
     FROM weight_checks wc
     JOIN events e ON e.id = wc.event_id
    WHERE wc.pet_id = ? AND e.deleted_at IS NULL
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
    ORDER BY ${NEWEST_WEIGH_IN_FIRST_SQL}
    LIMIT 1`;
