/**
 * CUL-2978: a visit's other columns, one bit each in the local `vet_visits.fields_dirty`, the
 * "this phone changed it" flag the visit push reads (lib/sync.ts `visitPushColumns`). One bit per
 * column, not one per group: a group flag would let a notes edit carry this phone's stale clinic
 * name, which is the bug. Mirrored as plain numbers in lib/db.ts VET_VISIT_FIELDS_TRIGGERS_SQL;
 * lib/syncVisitFields.test.ts pins the two together.
 *
 * Its own module, with no imports: many suites mock `./db` with a partial object, and a constant
 * read from there at load time is undefined under every such mock.
 */
export const VISIT_FIELD = {
  notes: 1,
  clinic_name: 2,
  vet_name: 4,
  reason: 8,
  visited_at: 16,
  questions: 32,
} as const;

export type VisitFieldColumn = keyof typeof VISIT_FIELD;

/** Every field column, in bit order. */
export const VISIT_FIELD_COLUMNS = Object.keys(VISIT_FIELD) as VisitFieldColumn[];

/** Every field bit: a new row, a row queued before the flag existed, or a flag not trusted. */
export const VISIT_FIELDS_ALL = 63;
