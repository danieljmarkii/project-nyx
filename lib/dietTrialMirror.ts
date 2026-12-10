// Diet-trial local-mirror plumbing (B-417 PR 2, spec §3.4 / D7 — closes B-408).
//
// `diet_trials` shipped in migration 001 and has been Supabase-only ever since:
// every reader (the profile card, useTrend/TrendZone, the widget snapshot,
// trialContaminant) hits the network, so the app's own wedge — "reactive
// tracking for owners sent home with a diet trial" — went blank in airplane
// mode. Migration 040 gave the table a real shape and added `diet_trial_foods`
// (the allowed set); this module is the local half.
//
// Deliberately FREE of expo-sqlite / supabase imports, the same pure-split
// rationale as lib/medications.ts and lib/hydration.ts: the two bug-prone,
// load-bearing pieces are unit-testable in plain jest without the native stack.
//
//   1. DIET_TRIAL_SCHEMA_SQL — the EXACT local DDL lib/db.ts initDb runs, so the
//      dated-membership UNIQUE constraint (§3.2) and the soft-delete/round-trip
//      behaviours can be exercised against an in-memory node:sqlite.
//   2. The local-row → Supabase-upsert payload mappers, where the null / DATE /
//      enum coercion of the sync round trip lives.
//   3. isTerminalSyncError — the classifier §3.3 requires and the existing
//      syncPending* shape has never had (see "Terminal errors" below).
//
// The medications mirror (B-117 PR 2) is the shape precedent throughout:
//   medications           → diet_trials      (pet-scoped lifecycle row)
//   feeding_arrangements  → diet_trial_foods (pet-child, dated, soft-deleted)

import { parentLandedSql, petTrialsVisitLandedSql, visitLandedSql } from './syncQueue';

// ── Local schema (mirrors migrations 040 + 041) ──────────────────────────────
//
// Extracted as a string (not inlined in initDb like events/meals) ONLY so the
// production DDL itself is testable — initDb runs this verbatim. Enums are plain
// TEXT locally exactly as events.event_type is; DATE columns are 'YYYY-MM-DD'
// TEXT and TIMESTAMPTZ columns are ISO/UTC TEXT so LWW (parseTs) compares them on
// one clock.
//
// THREE CHOICES HERE ARE LOAD-BEARING AND ARE NOT COPY-PASTE FROM THE SERVER:
//
// (a) NO SQLite FOREIGN KEYS. diet_trial_foods.diet_trial_id / pet_id /
//     food_item_id are plain TEXT. A child can hydrate before its parent (the
//     pull is per-table and the allowed set may arrive in the same cycle as, or
//     before, its trial), and a SQLite FK would reject that insert outright.
//     The server holds the real FKs plus the 041 same-pet trigger; the mirror
//     holds values. Same rule, same reason, as lib/medications.ts:75-78.
//
// (b) THE NATURAL-KEY UNIQUE CONSTRAINT IS MIRRORED, the active-trial one IS NOT.
//     UNIQUE (diet_trial_id, food_item_id, role, allowed_from) is replicated so a
//     same-day re-add fails AT THE MOMENT OF THE ACTION, on-device, offline —
//     where PR 3's write path can revive the existing row instead of queueing an
//     insert that is already doomed server-side. Migration 040's reading of that
//     constraint is the product rule: removing a food is an UPDATE (allowed_until
//     or deleted_at), re-adding it later is a NEW ROW with a later allowed_from,
//     and a duplicate on the SAME day is a double-tap, not a history.
//
//     idx_diet_trials_active is deliberately NOT unique locally, even though
//     migration 040 made it unique server-side. Two local active rows is exactly
//     the split-brain state the server constraint exists to surface (two devices
//     start a trial offline; one loses the race), and the mirror must be able to
//     REPRESENT it — a local UNIQUE would make hydrating the server's winner fail
//     while the loser sat there unfixable, which is the failure mode 040's own
//     header describes. ACTIVE_DIET_TRIAL_QUERY resolves the ambiguity by
//     PREFERRING THE ROW THE SERVER ACTUALLY HAS (see there).
//
// (c) `sync_error` IS A COLUMN, and `synced` IS NEVER SET TO 1 TO ESCAPE ONE.
//     A row that can never land is quarantined by recording WHY, not by lying
//     about its state (Pattern 1's whole point). See "Terminal errors" below.
export const DIET_TRIAL_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS diet_trials (
    id                    TEXT PRIMARY KEY,
    pet_id                TEXT NOT NULL,
    food_item_id          TEXT,
    started_at            TEXT NOT NULL,
    target_duration_days  INTEGER NOT NULL,
    status                TEXT NOT NULL DEFAULT 'active',
    completed_at          TEXT,
    vet_name              TEXT,
    notes                 TEXT,
    -- migration 040 additions.
    food_label            TEXT,
    indication            TEXT,
    phase                 TEXT NOT NULL DEFAULT 'elimination',
    outcome               TEXT,
    outcome_notes         TEXT,
    stopped_reason        TEXT,
    ended_at              TEXT,
    transition_started_at TEXT,
    -- migration 053 (B-704). target_protein is the owner-stated trial protein,
    -- a Class-A canonical key (canonicalizeProtein) — NULL = never set / cleared /
    -- "no single protein (hydrolyzed)". target_protein_set_at is the TIMESTAMPTZ
    -- provenance stamp as ISO/UTC TEXT (so parseTs compares it on one clock), NULL
    -- whenever target_protein is NULL. NEVER A PERMIT (TG-1): descriptive naming
    -- only — diet_trial_foods stays the sole off-diet authority — so it rides the
    -- normal LWW column update and is resolved stored-first via trialTargetProtein().
    target_protein        TEXT,
    target_protein_set_at TEXT,
    -- migration 068 (CUL-1037) — WINDOW PROVENANCE: the record of a window that
    -- MOVED. target_duration_days is overwritten in place, so without these an
    -- 8-week trial extended on day 56 is byte-identical to a 12-week trial
    -- started on day 1 (spec §5.1 / TE-4). set_at is THE PREDICATE — "did this
    -- window move?" is set_at IS NOT NULL, never initial <> target_duration_days
    -- — and it is NULL until the window first moves, which is also when the
    -- other two are read at all. vet_directed is INTEGER because SQLite has no
    -- BOOLEAN: 1 = the owner checked the box, and NULL and 0 are
    -- INDISTINGUISHABLE downstream, both meaning silence (§5.1's two-sided rule
    -- — an unchecked box is never rendered as "the owner did this on their own").
    -- Declared here AND in COLUMN_UPGRADES — this reaches a fresh install and
    -- anything building from the DDL constants, the upgrade reaches an already
    -- installed device (the 048 / 053 / 066 precedent).
    --
    -- WIRED END TO END BY CUL-1039 (PR 2): changeTrialWindow writes all three,
    -- dietTrialRowToRemote pushes them (coercing vet_directed INTEGER -> BOOLEAN)
    -- and hydrateDietTrials pulls them back (BOOLEAN -> INTEGER). Both are explicit
    -- column lists, so both are asserted in the test file against the set DERIVED
    -- from this DDL, never against a list re-typed beside it.
    target_duration_days_initial INTEGER,
    target_duration_set_at       TEXT,
    target_duration_vet_directed INTEGER,
    -- CUL-899 VV-1 / migration 066 — PROVENANCE: the visit this trial came from.
    -- Never a source of numbers: started_at, the coverage denominators and the
    -- adherence counts stay the trial's own (CUL-746; TG-5). Declared here AND in
    -- COLUMN_UPGRADES — the upgrade reaches an installed device, this reaches a
    -- fresh one and anything building from the DDL constants (the 048 precedent).
    vet_visit_id          TEXT,
    -- CUL-3037 / migration 130 — the trial was added to its visit from a summary's
    -- proposal. Follows the link (guards/visitOriginWriters.test.ts).
    visit_origin          TEXT,
    created_at            TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
    synced                INTEGER NOT NULL DEFAULT 0,
    -- B-398 generalised the quarantine pair to every queue; sync_attempts is the
    -- half this table did not have. See lib/syncQueue.ts.
    sync_attempts         INTEGER NOT NULL DEFAULT 0,
    sync_error            TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_diet_trials_unsynced
    ON diet_trials(synced)
    WHERE synced = 0;

  -- NON-unique on purpose — see (b) above.
  CREATE INDEX IF NOT EXISTS idx_diet_trials_active
    ON diet_trials(pet_id, status)
    WHERE status = 'active';

  CREATE TABLE IF NOT EXISTS diet_trial_foods (
    id             TEXT PRIMARY KEY,
    diet_trial_id  TEXT NOT NULL,
    pet_id         TEXT NOT NULL,
    food_item_id   TEXT NOT NULL,
    role           TEXT NOT NULL DEFAULT 'primary_diet',
    food_label     TEXT NOT NULL,
    allowed_from   TEXT NOT NULL,
    allowed_until  TEXT,
    deleted_at     TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
    synced         INTEGER NOT NULL DEFAULT 0,
    sync_attempts  INTEGER NOT NULL DEFAULT 0,
    sync_error     TEXT,
    UNIQUE (diet_trial_id, food_item_id, role, allowed_from)
  );

  CREATE INDEX IF NOT EXISTS idx_diet_trial_foods_unsynced
    ON diet_trial_foods(synced)
    WHERE synced = 0;

  -- The dominant read: "the allowed set for this trial, as it stands now".
  CREATE INDEX IF NOT EXISTS idx_diet_trial_foods_trial
    ON diet_trial_foods(diet_trial_id)
    WHERE deleted_at IS NULL;
`;

// ── The push queue reads ─────────────────────────────────────────────────────
//
// `sync_error IS NULL` is the quarantine filter: a row whose push can never
// succeed is skipped by the sweep rather than retried every cycle. It stays
// synced = 0 because it genuinely is not synced.
//
// THE CONTRACT FOR EVERY FUTURE LOCAL WRITE PATH (PR 3 onward): a local mutation
// sets `synced = 0, sync_error = NULL` in the same statement. Clearing the error
// is what makes an owner-visible fix — completing the other trial, changing a
// date — a fresh attempt rather than a permanently-parked row.
// A trial started from the after-visit screen names its visit; it waits for that visit
// to land (`visitLandedSql`, lib/syncQueue.ts), or the server's same-pet guard
// refuses it with a terminal 23514. And while it waits, the pet's other queued trials
// wait with it (`petTrialsVisitLandedSql`): the drain can only push an ending ahead of
// a start if it is handed both, and a start sent alone over a held ending is a terminal
// 23505.
export const DIET_TRIAL_PUSH_QUEUE_SQL =
  `SELECT * FROM diet_trials WHERE synced = 0 AND sync_error IS NULL
     AND ${visitLandedSql('diet_trials')}
     AND ${petTrialsVisitLandedSql()} LIMIT 100`;

// An allowed food waits for its trial to land (`parentLandedSql`): migration 041's
// same-pet trigger runs ahead of the foreign key, so a food sent before its trial is a
// terminal 23514, not a retry. A trial can wait a while: behind its own visit, beside a
// sibling trial that waits on one, or with an edit of its own in flight. The trials
// drain sends the held food once the trial lands.
export const DIET_TRIAL_FOOD_PUSH_QUEUE_SQL =
  `SELECT * FROM diet_trial_foods WHERE synced = 0 AND sync_error IS NULL
     AND ${parentLandedSql('diet_trial_foods')} LIMIT 100`;

// The active trial for one pet, from the mirror. Replaces the Supabase read the
// widget publisher used to do (§3.4), which is why the AIRPLANE-MODE acceptance
// criterion can now pass at all.
//
// ORDER BY synced DESC IS THE CONFLICT RULE, not a tiebreak flourish. Because the
// local active index is non-unique (see (b) above), a device can briefly hold two
// active rows: its own losing offline row plus the winner hydrated from the
// server. `synced = 1` means the server accepted this row, and the server is
// authoritative under the house's last-write-wins-with-no-merge rule — so the
// row that actually landed wins the display, and the loser cannot flip the
// widget's day counter onto a trial no other device agrees exists. started_at
// DESC then id keeps the choice total and deterministic in every other case.
//
// `indication` IS DELIBERATELY ABSENT FROM THIS PROJECTION and must stay absent.
// It is diagnosis-grade ('skin' names a suspected condition), the snapshot
// crosses into the App Group where it is readable by the widget extension and
// persists on disk between sessions, and the widget renders a day counter — it
// has no use for the reason. Constraint carried from PR 1's RLS review.
export const ACTIVE_DIET_TRIAL_QUERY = `
  SELECT t.started_at, t.target_duration_days, t.food_item_id,
         COALESCE(
           NULLIF(TRIM(COALESCE(f.brand, '') || ' ' || COALESCE(f.product_name, '')), ''),
           t.food_label
         ) AS food_label
  FROM diet_trials t
  LEFT JOIN food_items_cache f ON f.id = t.food_item_id
  WHERE t.pet_id = ? AND t.status = 'active'
  ORDER BY t.synced DESC, t.started_at DESC, t.id
  LIMIT 1
`;

// Natural-key collision resolution, run by hydrateDietTrialFoods immediately
// before each row's insert. Extracted here (rather than inlined in lib/sync.ts)
// for the same reason as the DDL above: so a test can run THIS EXACT statement
// against a real SQLite engine instead of a copy of it.
//
// Why it is needed at all: the mirror replicates the server's UNIQUE
// (diet_trial_id, food_item_id, role, allowed_from). Hydration can trip that
// constraint rather than the id primary key — device B writes a local row for the
// tuple, its push loses the race (23505 → quarantined), device A's row lands and
// comes back down with a DIFFERENT id. The insert would then throw on the natural
// key and abort the rest of the table's hydration.
//
// `synced = 0` IS THE SAFETY GUARD, and it is exactly as strong as it needs to be.
// The server enforces the same UNIQUE constraint, so two SYNCED rows can never
// share this tuple. That makes the filter both safe — a row the server has is
// never destroyed — and complete: an unsynced row is the only thing that can
// collide, and it is by construction a duplicate that can never land.
//
// Params: diet_trial_id, food_item_id, role, allowed_from, id (the arriving row).
export const DIET_TRIAL_FOOD_COLLISION_SQL = `
  DELETE FROM diet_trial_foods
   WHERE diet_trial_id = ? AND food_item_id = ? AND role = ? AND allowed_from = ?
     AND id <> ? AND synced = 0
`;

// ── Local row shapes (the columns the sync push reads via SELECT *) ───────────
// Dates/timestamps are TEXT. `synced` / `sync_error` are omitted from these
// read-shapes — the mappers below intentionally never forward either.

export interface LocalDietTrial {
  id: string;
  pet_id: string;
  food_item_id: string | null;
  started_at: string;
  target_duration_days: number;
  status: string;
  completed_at: string | null;
  vet_name: string | null;
  notes: string | null;
  food_label: string | null;
  indication: string | null;
  phase: string;
  outcome: string | null;
  outcome_notes: string | null;
  stopped_reason: string | null;
  ended_at: string | null;
  transition_started_at: string | null;
  // migration 053 (B-704) — the owner-stated trial protein + its provenance stamp.
  target_protein: string | null;
  target_protein_set_at: string | null;
  // migration 068 (CUL-1037) — WINDOW PROVENANCE, written by `changeTrialWindow`
  // (CUL-1039). `vet_directed` is INTEGER here and BOOLEAN on the server, which is
  // the one coercion this mapper has ever needed; `days_initial` is NULL for a
  // trial created between 068's apply and the write path shipping, and NULL means
  // NOT RECORDED, never a number.
  target_duration_days_initial: number | null;
  target_duration_set_at: string | null;
  target_duration_vet_directed: number | null;
  // CUL-899 VV-1 (migration 066) — PROVENANCE: the visit this trial came from.
  // Never a source of numbers: `started_at`, the coverage denominators and the
  // adherence counts stay the trial's own (CUL-746: one population, one owner;
  // TG-5: a link never moves a date). Nothing writes it until VV-3.
  vet_visit_id: string | null;
  /** CUL-3037 (migration 130): added to its visit from a summary's proposal. */
  visit_origin: string | null;
  created_at: string;
  updated_at: string;
}

export interface LocalDietTrialFood {
  id: string;
  diet_trial_id: string;
  pet_id: string;
  food_item_id: string;
  role: string;
  food_label: string;
  allowed_from: string;
  allowed_until: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

// ── Supabase upsert payloads (pure mappers) ──────────────────────────────────
//
// NOTE ON `updated_at`, verified against production this session: both tables
// carry the set_updated_at() BEFORE-UPDATE trigger, so on the conflict-UPDATE
// branch the server REWRITES updated_at = NOW() and DISCARDS whatever the device
// sent. The value we forward is authoritative only for a brand-new INSERT. That
// server stamp is the last-write-wins basis the hydrate side compares on — do
// not try to pin it from the device, and do not "fix" a surprising ordering by
// sending a client clock.

export interface RemoteDietTrialUpsert {
  id: string;
  pet_id: string;
  food_item_id: string | null;
  started_at: string;
  target_duration_days: number;
  status: string;
  completed_at: string | null;
  vet_name: string | null;
  notes: string | null;
  food_label: string | null;
  indication: string | null;
  phase: string;
  outcome: string | null;
  outcome_notes: string | null;
  stopped_reason: string | null;
  ended_at: string | null;
  transition_started_at: string | null;
  // migration 053 (B-704). set_at forwarded AS-IS — an ISO/UTC string on the wire,
  // the paired-null contract (set_at null ⇔ protein null) is enforced at the write
  // path (PR 3), never here.
  target_protein: string | null;
  target_protein_set_at: string | null;
  // migration 068 (CUL-1039). `set_at` forwarded AS-IS (an ISO/UTC string on the
  // wire, like every other stamp here); `vet_directed` is coerced INTEGER →
  // BOOLEAN because SQLite has no boolean type and the server column is one. The
  // write contract — set_at stamped on every change, days_initial captured once —
  // is enforced at the write path (`changeTrialWindow`), never here.
  target_duration_days_initial: number | null;
  target_duration_set_at: string | null;
  target_duration_vet_directed: boolean | null;
  vet_visit_id: string | null; // CUL-899 VV-1 — provenance only (migration 066)
  visit_origin: string | null; // CUL-3037 (migration 130); always sent, see RemoteMedicationUpsert
  created_at: string;
  updated_at: string;
}

// Trial → upsert payload. The guard this mapper encodes is COMPLETENESS — it
// forwards every server column and drops the local-only `synced` / `sync_error`,
// so no column silently desyncs (the B-057 placeholder/param-drift class, asserted
// by the key-set test, which derives its expected set from the executed DDL).
//
// ONE COERCION, ADDED BY CUL-1039 (migration 068): `target_duration_vet_directed`
// is INTEGER locally and BOOLEAN on the server. `1 → true`, `0 → false`, `NULL →
// null`, and NULL is NOT normalised to false in either direction. That is not
// pedantry about types: §5.1's two-sided rule makes NULL and false
// indistinguishable DOWNSTREAM — both are silence, and neither may render as "the
// owner did this on their own" — but a mapper that invented a `false` where the
// column holds NULL would be manufacturing an answer to a question the owner was
// never asked, and the column is not where that call gets made.
export function dietTrialRowToRemote(row: LocalDietTrial): RemoteDietTrialUpsert {
  return {
    id: row.id,
    pet_id: row.pet_id,
    food_item_id: row.food_item_id,
    started_at: row.started_at,
    target_duration_days: row.target_duration_days,
    status: row.status,
    completed_at: row.completed_at,
    vet_name: row.vet_name,
    notes: row.notes,
    food_label: row.food_label,
    indication: row.indication,
    phase: row.phase,
    outcome: row.outcome,
    outcome_notes: row.outcome_notes,
    stopped_reason: row.stopped_reason,
    ended_at: row.ended_at,
    transition_started_at: row.transition_started_at,
    target_protein: row.target_protein,
    target_protein_set_at: row.target_protein_set_at,
    target_duration_days_initial: row.target_duration_days_initial,
    target_duration_set_at: row.target_duration_set_at,
    target_duration_vet_directed:
      row.target_duration_vet_directed == null ? null : row.target_duration_vet_directed === 1,
    vet_visit_id: row.vet_visit_id, // CUL-899 — forwarded as-is; NULL until VV-3 sets it
    visit_origin: row.visit_origin ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export interface RemoteDietTrialFoodUpsert {
  id: string;
  diet_trial_id: string;
  pet_id: string;
  food_item_id: string;
  role: string;
  food_label: string;
  allowed_from: string;
  allowed_until: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

// Allowed-set row → upsert payload. `deleted_at` rides the payload and is
// forwarded AS-IS — a removal is a soft delete that must TRAVEL to the other
// device (migration 040: "removing a food is an UPDATE [...] NEVER a DELETE"),
// and it is precisely what makes the cross-device acceptance criterion — a food
// removed on device A stops being permitted on device B — reachable at all.
// Never a separate DELETE call (Pattern 5).
export function dietTrialFoodRowToRemote(row: LocalDietTrialFood): RemoteDietTrialFoodUpsert {
  return {
    id: row.id,
    diet_trial_id: row.diet_trial_id,
    pet_id: row.pet_id,
    food_item_id: row.food_item_id,
    role: row.role,
    food_label: row.food_label,
    allowed_from: row.allowed_from,
    allowed_until: row.allowed_until,
    deleted_at: row.deleted_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// ── Terminal errors (§3.3) — MOVED to lib/syncQueue.ts by B-398 ──────────────
//
// This is where the terminal/transient classifier was born: migration 040's
// UNIQUE active-trial index gave the codebase its first PERMANENT push failure,
// and diet_trials was the only table that could hit it.
//
// B-398 established that it was never trial-specific. Every batch writer had the
// same wedge — one row the server can never accept blocks the whole table's queue
// forever — so the classifier, the `sync_attempts` retry budget and the queue
// registry now live in lib/syncQueue.ts and govern all twelve queues. Read that
// file for the full argument (including the safety-critical rule that a codeless
// network failure must never spend an attempt).
//
// Re-exported here rather than moved-and-forgotten: the §3.3 contract is part of
// this module's stated interface, and every existing importer keeps working.
export {
  TERMINAL_SYNC_ERROR_CODES,
  isTerminalSyncError,
  formatSyncError,
} from './syncQueue';
