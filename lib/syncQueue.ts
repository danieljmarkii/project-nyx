// The push-queue contract: which local tables have a queue, how a failed push is
// classified, when a row is given up on, and how the pending/quarantined counts
// are read (B-398).
//
// Deliberately FREE of expo-sqlite / supabase imports — the same pure-split
// rationale as lib/hydration.ts, lib/medications.ts and lib/dietTrialMirror.ts.
// Everything here is a string or a pure function, so the queue registry, the
// failure classifier and the generated SQL can be exercised in plain jest against
// an in-memory node:sqlite instead of on-device.
//
// ── WHY THIS EXISTS ──────────────────────────────────────────────────────────
//
// Every batch writer in lib/sync.ts used to be shaped:
//
//     const { error } = await supabase.from(t).upsert(rows);
//     if (error) { console.error(...); return; }        // ← marks NOTHING synced
//     await markSynced(db, t, rows.map(r => r.id));
//
// which has three defects that compound into permanent, silent data loss:
//
//   1. ONE STRUCTURALLY-BAD ROW WEDGES THE WHOLE TABLE. The batch is a single
//      upsert, so a row the server can never accept (a malformed enum, a
//      duplicate against a UNIQUE index) fails the call — and every other row in
//      that queue is blocked behind it for the life of the install. The queue
//      read is `LIMIT 100 ORDER BY rowid`, so the poison row is permanently among
//      the oldest and permanently in the batch.
//
//   2. THERE WAS NO GIVE-UP. No attempt counter, no dead-letter, no reason
//      recorded on the row. The doomed request was re-sent every cycle forever.
//
//   3. IT WAS INVISIBLE. getSyncStatus() counted `events` and nothing else, so a
//      wedged meals / weight / medication / vet queue reported zero pending and
//      the SyncBanner stayed silent. The badge said "all synced" while the
//      household's meal log had not reached the server in three weeks.
//
// (1) is fixed by per-row isolation in lib/sync.ts pushRows — the shape the
// attachment loops already had, generalised. (2) is fixed by the `sync_attempts`
// / `sync_error` columns and the policy below. (3) is fixed by SYNC_QUEUES +
// pendingStatusSql/quarantineCountSql, which are DERIVED FROM THE SCHEMA rather
// than hand-listed — see the guard test.
//
// ── THE ONE RULE THAT MATTERS MOST ───────────────────────────────────────────
//
// A QUARANTINED ROW IS NEVER DELETED AND NEVER LIES ABOUT ITS STATE. `synced`
// stays 0 because the row genuinely is not synced; `sync_error` records why; the
// row stays on the device and stays counted (as quarantined, not as pending) so
// the owner is told rather than quietly losing a log. Quarantine buys exactly two
// things: it stops hammering the server with a request that provably cannot
// succeed, and it takes the poison row out of the batch so everything behind it
// can move.

// ── Terminal classification ──────────────────────────────────────────────────
//
// These four Postgres error codes mean "the thousandth attempt fails like the
// first" — the row is wrong, not early:
//
//   • 23505 unique_violation      — a duplicate against a UNIQUE index (e.g. two
//     devices starting a diet trial offline; the loser can NEVER be accepted).
//   • 23514 check_violation       — a CHECK or a trigger raising with this
//     ERRCODE (migration 041's same-pet trigger). The row names the wrong parent.
//   • 23502 not_null_violation    — a required column is missing. A client bug.
//   • 22P02 invalid_text_representation — a string that is not a member of a
//     server ENUM. A client bug.
//
// DELIBERATELY NOT TERMINAL, because each genuinely resolves on a later cycle and
// treating it as terminal would park a good row forever:
//
//   • 23503 foreign_key_violation — the parent simply has not landed yet. This is
//     the documented, expected mid-cycle state that the sync patterns exist to
//     ride out.
//   • 42501 insufficient_privilege / RLS — reachable from a session or pet-
//     hydration race.
//   • Anything with NO code at all — network, timeout, an offline device. See
//     classifySyncFailure: these must never cost the row an attempt.
export const TERMINAL_SYNC_ERROR_CODES = ['23505', '23514', '23502', '22P02'] as const;

export function isTerminalSyncError(
  error: { code?: string | null } | null | undefined,
): boolean {
  if (!error?.code) return false;
  return (TERMINAL_SYNC_ERROR_CODES as readonly string[]).includes(error.code);
}

// The text parked in `sync_error`. Code first so the column is greppable by
// failure class, message second so the reason survives without a server round
// trip. Truncated — a Postgres detail/hint chain can be long, and this is a
// diagnostic, not a record.
export function formatSyncError(error: {
  code?: string | null;
  message?: string | null;
}): string {
  const code = error.code ?? 'unknown';
  const message = (error.message ?? '').slice(0, 300);
  return message ? `${code}: ${message}` : code;
}

// ── Failure classes ──────────────────────────────────────────────────────────
//
// THE `transient` / `rejected` SPLIT IS THE SAFETY-CRITICAL LINE IN THIS FILE.
//
// A retry budget that counts network failures is a data-destroying bug wearing a
// durability feature's clothes: an owner who is offline for a fortnight — the
// diet-trial owner logging meals in a house with bad wifi, which is our actual
// wedge user — would come back online to find their entire queue quarantined,
// having never once been seen by the server. So an error with NO code buys the
// row nothing: no attempt, no quarantine, retry next cycle exactly as before.
//
// Only a response the SERVER actually produced — a Postgres error code, or a
// write that came back having filtered our row — spends an attempt. Those are
// the failures that repeat identically no matter how long we wait.
export type SyncFailureClass =
  /** One of the four codes above — give up now, this can never land. */
  | 'terminal'
  /** Postgres refused THIS ROW. Costs an attempt, and justifies isolating it. */
  | 'rejected'
  /** Network, auth, timeout, offline — nothing about the row. Costs NOTHING. */
  | 'transient';

// A Postgres SQLSTATE is exactly five characters of [0-9A-Z]. That shape is the
// discriminator, because it is what separates "the DATABASE evaluated this row and
// refused it" from "the request never got that far".
//
// PostgREST's own codes (PGRST301 for an expired JWT, PGRST116, …) fail this test
// and are therefore transient — correctly. They are REQUEST-level, not row-level:
// every row in the batch failed for one reason that has nothing to do with any of
// them, so spending each row an attempt would punish the innocent, and isolating
// would fire N single-row requests that are all guaranteed to fail identically.
const SQLSTATE_RE = /^[0-9A-Z]{5}$/;

// SQLSTATE classes that are shaped like a row rejection but are not one. All three
// are infrastructure telling us to come back later, and a row must not spend its
// budget on them:
//   08 — connection exception (the server went away mid-request)
//   53 — insufficient resources (out of memory / connections / disk)
//   57 — operator intervention (query canceled, admin shutdown, statement timeout)
const TRANSIENT_SQLSTATE_CLASSES = ['08', '53', '57'];

export function classifySyncFailure(
  error: { code?: string | null } | null | undefined,
): SyncFailureClass {
  if (isTerminalSyncError(error)) return 'terminal';
  const code = error?.code;
  if (!code || !SQLSTATE_RE.test(code)) return 'transient';
  if (TRANSIENT_SQLSTATE_CLASSES.includes(code.slice(0, 2))) return 'transient';
  return 'rejected';
}

// ── Upload-failure classification (B-586) ────────────────────────────────────
//
// classifySyncFailure above keys off a Postgres error OBJECT — a `.code` SQLSTATE
// that supabase-js RETURNS. The three file-bearing writers (event attachments,
// vet-visit attachments, vet documents) fail their OBJECT-UPLOAD half a different
// way: uploadPhoto RE-THROWS the Storage error, and the image re-encode /
// bytes-read steps THROW a plain Error. A thrown error carries no SQLSTATE, so
// classifySyncFailure calls every one of them 'transient' and charges nothing —
// correct for a flaky network (the same throw) and WRONG for a file that can never
// upload: a 413 on an oversize object, a 415 on an unsupported type, an image the
// manipulator cannot decode. Left uncharged, such a row re-uploads every cycle
// forever and, because these queues read oldest-first under a small LIMIT,
// permanently occupies one of the slots.
//
// So thrown uploads get their own classifier. THE SAFETY LINE IS IDENTICAL to
// classifySyncFailure's: a failure the SERVER never produced — the network, the
// offline device — must cost nothing. Only the evidence differs (a Storage HTTP
// status instead of a Postgres SQLSTATE).

// A supabase StorageApiError carries a numeric `.status` (the HTTP status the
// Storage server answered with — 413, 415, 5xx …). A StorageUnknownError (the
// wrapper supabase puts around a network failure) sets `__isStorageError` but no
// numeric status. Read the status structurally so this file stays free of the
// storage-js import, exactly as the pure-split rationale at the top requires.
export function uploadErrorStatus(error: unknown): number | null {
  if (error && typeof error === 'object') {
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number' && Number.isFinite(status)) return status;
  }
  return null;
}

// The discriminator between "the network died" and "the file is unprocessable".
// Every storage-js error (API or Unknown) sets this flag in its constructor; a
// throw from the local re-encode / bytes-read does not.
function isStorageErrorShape(error: unknown): boolean {
  return !!error && typeof error === 'object' && '__isStorageError' in (error as object);
}

// HTTP statuses that mean the OBJECT ITSELF is unacceptable and always will be —
// the Storage analog of the four terminal SQLSTATEs. 413 Payload Too Large (the
// object exceeds the bucket's size limit; it will not shrink on a retry) and 415
// Unsupported Media Type (the mime is not in the bucket's allowed set; it will not
// change). The thousandth attempt fails like the first.
export const TERMINAL_UPLOAD_STATUSES = [413, 415] as const;

export function classifyUploadFailure(error: unknown): SyncFailureClass {
  const isStorage = isStorageErrorShape(error);
  const status = uploadErrorStatus(error);
  // Trust a numeric `.status` as an HTTP response ONLY when it came from a Storage
  // error. A StorageApiError sets `__isStorageError` AND `.status` together, so this
  // never rejects a real one — it just guards against a future non-storage throw
  // that happens to carry a `.status` field being misrouted into the status branch.
  if (isStorage && status !== null) {
    // The Storage server answered, so it saw the request.
    if ((TERMINAL_UPLOAD_STATUSES as readonly number[]).includes(status)) return 'terminal';
    // Auth-race / timeout / rate-limit / server error: transient by the same
    // argument as the PGRST + 08/53/57 cases — the row is not at fault and the
    // condition resolves on a later cycle, so it must not spend the budget.
    if (status === 401 || status === 403 || status === 408 || status === 429 || status >= 500) {
      return 'transient';
    }
    // Any other 4xx the server produced against THIS object (400/404/422/…):
    // spend an attempt and quarantine once the budget is gone — never re-send it
    // silently for the life of the install.
    return 'rejected';
  }
  // A Storage error with NO numeric status is a NETWORK failure (StorageUnknownError)
  // — the offline case, the single most destructive thing to get wrong here — and
  // must cost nothing.
  if (isStorage) return 'transient';
  // Not a Storage error at all: a LOCAL failure raised before the request ever left
  // the device — the image re-encode threw (undecodable), or the file bytes could
  // not be read (the capture is gone). Retrying is identical, so it spends the
  // budget — but via 'rejected', not 'terminal', so a genuinely one-off blip (a
  // transient decode OOM) still gets the full run of grace before it parks.
  return 'rejected';
}

// The text parked in `sync_error` for a THROWN upload failure. Leads with the
// class the way formatSyncError leads with the SQLSTATE, so the column stays
// greppable by failure kind (`upload-413:` / `upload:`), then the message.
export function formatUploadError(error: unknown): string {
  const status = uploadErrorStatus(error);
  let rawMessage = '';
  if (error && typeof error === 'object') {
    // An Error / StorageError object: use its message, or nothing if it has none.
    // Never String(anObject) — that yields the useless '[object Object]'.
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') rawMessage = message;
  } else if (error != null) {
    // A thrown primitive (a bare string / number) — rare, but keep it legible.
    rawMessage = String(error);
  }
  const message = rawMessage.slice(0, 300);
  const label = status !== null ? `upload-${status}` : 'upload';
  return message ? `${label}: ${message}` : label;
}

// A PostgREST write that returns `{ error: null }` AND ZERO ROWS. This is not an
// error object — it is the shape a silently-filtered write takes (the 009 trap,
// where a food row resurrected from the local cache because an RLS-blocked delete
// read as success). Synthesised as a failure so a row the policy silently drops
// accrues attempts like any other refusal, instead of being re-sent forever under
// the illusion that it landed.
//
// 42501 (insufficient_privilege) is not a stand-in code, it is the accurate one:
// a write that returns no row was filtered by a policy, which is precisely what
// 42501 names. It is a real SQLSTATE, so it classifies as `rejected` — and it is
// deliberately NOT in the terminal list, because an RLS miss is reachable from a
// session or pet-hydration race that resolves on a later cycle. The attempt budget,
// not the terminal list, is what eventually stops a genuinely un-writable row.
export const RLS_FILTERED_ERROR = {
  code: '42501',
  message: 'write succeeded but returned no row (RLS-filtered?)',
} as const;

// How many SERVER REFUSALS a row absorbs before it is quarantined. A row is
// attempted at most once per sync cycle, and a cycle fires on foreground or
// reconnect — so 25 is on the order of days-to-weeks of an owner actively using
// the app while the server refuses the same row every single time. Well past any
// genuine transient (an FK parent that has not landed resolves in one or two
// cycles) and well short of "forever".
//
// Deliberately generous rather than tight: the cost of quarantining too late is
// some wasted requests; the cost of quarantining too early is an owner's log
// dropping out of the push queue while the reason was temporary.
export const MAX_SYNC_ATTEMPTS = 25;

/** Append the "(unsent after N attempts)" suffix to any pre-formatted reason.
 *  Shared by the row-write and object-upload give-up paths (B-586) so a parked row
 *  reads the same regardless of which classifier produced its reason. */
export function withUnsentSuffix(reason: string): string {
  return `${reason} (unsent after ${MAX_SYNC_ATTEMPTS} attempts)`;
}

/** The reason text parked on a row that ran out of attempts. A public convenience
 *  wrapper (and the shape syncQueue.test.ts pins) — the row-write path now composes
 *  withUnsentSuffix(formatSyncError(...)) itself via applyFailurePolicy, so this has
 *  no internal caller, but it stays as the documented one-call form. */
export function exhaustedAttemptsError(error: {
  code?: string | null;
  message?: string | null;
}): string {
  return withUnsentSuffix(formatSyncError(error));
}

// ── The queue registry ───────────────────────────────────────────────────────

export interface SyncQueue {
  /** The local SQLite table name. An SQL IDENTIFIER — see the note on the union below. */
  readonly table: string;
  /**
   * The column whose MIN answers "how old is the oldest thing we haven't sent?".
   * `updated_at` for every LWW table; `created_at` for the two insert-only
   * attachment tables, which have no updated_at by design.
   */
  readonly pendingSince: 'updated_at' | 'created_at';
}

// EVERY local table carrying a `synced` column. Not a convenience list — the
// pending badge is only honest if this is complete, and it FAILS OPEN by
// construction exactly like LOCAL_WIPE_TABLES does: a queue missing from here is
// silently never counted, so a wedged table reports zero pending and the owner is
// told everything is fine.
//
// That failure mode is closed the way B-424 closed it for the sign-out wipe:
// syncQueue.test.ts builds a real database from the production DDL constants and
// derives the expected set from `sqlite_master` (every table with a `synced`
// column), so adding a local queue table without adding it here breaks the build.
export const SYNC_QUEUES: readonly SyncQueue[] = [
  { table: 'events', pendingSince: 'updated_at' },
  { table: 'meals', pendingSince: 'updated_at' },
  { table: 'weight_checks', pendingSince: 'updated_at' },
  // CUL-868 looks — Noticed's child. LWW on updated_at like every other row queue;
  // its push is PARENT-GATED (`parentLandedSql`), because the server's
  // trg_looks_same_pet refuses a child whose parent it cannot see.
  { table: 'looks', pendingSince: 'updated_at' },
  // Engines v3 PR-30q (CUL-1724) — the answer to "Has she eaten?" under a vomit read.
  // LWW on updated_at (Change edits the row). PARENT-GATED: 097's same-pet guard runs
  // before the foreign key, so an answer sent ahead of its vomit is a TERMINAL 23514.
  { table: 'intake_checks', pendingSince: 'updated_at' },
  // Mixed meals row 2 (CUL-2051) — the foods in a mixed bowl. LWW on updated_at (a food
  // taken out is a tombstone). PARENT-GATED on its event AND its meal row
  // (`mealComponentsLandedSql`): 105's same-pet guard answers an unseen event with a
  // TERMINAL 23514.
  { table: 'meal_components', pendingSince: 'updated_at' },
  // Links PR-02 (CUL-3180) — the clips and links on a log. LWW on updated_at (a title,
  // a name and a removal each rewrite the row). PARENT-GATED: 132's guard answers an
  // unseen log with a TERMINAL 23514, so a link added offline waits for its log.
  { table: 'event_links', pendingSince: 'updated_at' },
  // Insert-only: no updated_at column exists (an attachment row is never edited
  // in place), so created_at is the honest and only age.
  { table: 'event_attachments', pendingSince: 'created_at' },
  { table: 'vet_visits', pendingSince: 'updated_at' },
  { table: 'vet_visit_attachments', pendingSince: 'created_at' },
  { table: 'vet_documents', pendingSince: 'updated_at' },
  // CUL-899 VV-1 — the booked-visit mirror. LWW on updated_at: a booking is
  // re-timed, cancelled and typed into, so every one of those has to travel.
  { table: 'vet_appointments', pendingSince: 'updated_at' },
  { table: 'feeding_arrangements', pendingSince: 'updated_at' },
  { table: 'medications', pendingSince: 'updated_at' },
  { table: 'medication_administrations', pendingSince: 'updated_at' },
  // CUL-1920: a label photo that failed to upload at capture. Insert-only.
  { table: 'medication_label_uploads', pendingSince: 'created_at' },
  // CUL-2704: a food capture's photo that failed to upload at capture. Insert-only.
  { table: 'food_photo_uploads', pendingSince: 'created_at' },
  { table: 'diet_trials', pendingSince: 'updated_at' },
  { table: 'diet_trial_foods', pendingSince: 'updated_at' },
  // B-661 — the per-account notification-preferences mirror (LWW, updated_at).
  { table: 'notification_preferences', pendingSince: 'updated_at' },
  // Engines v3 PR-35 — the owner's care answers. Insert-only (082 grants no UPDATE;
  // an Undo is a new row), so created_at is the honest and only age. PARENT-GATED:
  // drainCareAcknowledgementsQueue holds a row until its visit, trial, course and
  // retracted answer have landed.
  { table: 'care_acknowledgements', pendingSince: 'created_at' },
  // Engines v3 PR-36 — the call record and its ledger. Insert-only (082 grants no UPDATE;
  // a note edit, an Undo and an answer are each a new row), so created_at is the age.
  // PARENT-GATED: a call waits on its event, a ledger row on its event and its call.
  { table: 'vet_calls', pendingSince: 'created_at' },
  { table: 'vet_call_follow_ups', pendingSince: 'created_at' },
  // Engines v3 PR-28b (CUL-1436) — EN-4's re-check marker. Insert-only (each owed check is
  // its own row), so created_at is the age. Held until its event and a meal's rating row
  // have landed (drainIncidentFloorQueue).
  { table: 'incident_floor_queue', pendingSince: 'created_at' },
  // FAB PR-29 (CUL-1656) — the day a pet's capture surface changed. Insert-only (091
  // grants no UPDATE; the row is one dated fact), so created_at is the age. Not gated:
  // its only parent is the pet, which is written remote-first.
  { table: 'capture_changes', pendingSince: 'created_at' },
];

/**
 * The column `markSynced` compares to prove the row did not CHANGE UNDER THE PUSH
 * — or null for the two insert-only queues, whose rows cannot change (CUL-691).
 *
 * A push reads its rows, goes to the network, and marks them synced when the
 * response lands. That gap is seconds wide, and on the LWW tables an owner can
 * rewrite the row inside it — the completion card's Undo is DESIGNED to be used
 * in exactly those seconds. Every such mutation stamps a fresh `updated_at` (and
 * `synced = 0`), so the timestamp the push read is the whole test: if it still
 * matches, what landed server-side is what the row still says, and marking it
 * synced is honest. If it moved, the row is a DIFFERENT change that has never
 * been sent, and marking it would strand that change forever.
 *
 * Derived from `pendingSince` rather than hand-listed, because they are the same
 * fact: a table has `updated_at` (LWW) or it does not (insert-only). The test
 * that keeps them the same fact reads the real schema — a table carrying an
 * `updated_at` column MUST declare `pendingSince: 'updated_at'`, so a new queue
 * cannot arrive silently unguarded.
 */
export function pushGuardColumn(table: string): 'updated_at' | null {
  const queue = SYNC_QUEUES.find((q) => q.table === table);
  return queue?.pendingSince === 'updated_at' ? 'updated_at' : null;
}

// The two quarantine columns every queue table carries. Kept here as the single
// spelling so the DDL constants, the ALTER upgrade path in initDb and the guard
// test cannot drift apart.
export const QUARANTINE_COLUMNS = ['sync_attempts', 'sync_error'] as const;

/**
 * The queue read's quarantine filter. A row whose push can never succeed is
 * SKIPPED by the sweep rather than retried every cycle — it stays `synced = 0`
 * because it genuinely is not synced.
 *
 * THE CONTRACT FOR EVERY LOCAL WRITE PATH: a local mutation sets
 * `synced = 0, sync_error = NULL` in the same statement (and, where the row is
 * being rewritten wholesale, `sync_attempts = 0`). Clearing the error is what
 * makes an owner-visible fix — correcting a date, re-saving an entry — a fresh
 * attempt rather than a permanently-parked row. syncQueue.test.ts scans the app
 * source and fails if an UPDATE sets `synced = 0` without clearing `sync_error`,
 * so this contract is enforced rather than remembered.
 */
export const NOT_QUARANTINED_SQL = 'sync_error IS NULL';

/** The queues whose rows can name a vet visit (`vet_visit_id`). A runtime list, so a
 *  test can check it against every local table that carries the column. */
export const VISIT_LINKED_TABLES = ['vet_appointments', 'medications', 'diet_trials', 'vet_documents', 'care_acknowledgements'] as const;
export type VisitLinkedTable = (typeof VISIT_LINKED_TABLES)[number];

/**
 * A row that names a vet visit is never pushed ahead of that visit.
 *
 * The server guards every write carrying `vet_visit_id` with a same-pet trigger that
 * LOOKS THE VISIT UP (migrations 045, 066, 067). A visit still on this phone is
 * invisible to it, so the row is refused with 23514, which is TERMINAL here: the row
 * is quarantined on its first try, the banner says it "couldn't be saved" with no door
 * to fix it, and for an appointment the server never learns the visit attended it.
 * `pushAllQueues` orders visits first, but a screen that pushes one queue directly
 * races that order (the after-visit screen pushes the visit and its appointment,
 * course or trial in the same tick), and a visit push that fails transiently loses it
 * outright (release QA, 2026-10-02).
 *
 * So each of these queues holds a row while its visit is still waiting to land, the
 * same rule `parentLandedSql` applies to a child and its parent. A visit that
 * is itself quarantined holds nothing, because there is no landing left to wait for. The
 * row goes up and takes its own answer: it lands if the server holds an earlier version
 * of the visit, and otherwise it is refused with the same 23514 and quarantined, counted
 * as needing the owner rather than as waiting for a connection. Nothing here repairs it:
 * `repairRefusedVisitLinks` clears a refused link only when the link does not resolve on
 * this phone, and a quarantined visit still does, so the row stays parked (an edit
 * re-arms it, and while the visit stays refused it is refused again). A row that names
 * no visit, or a visit this phone does not hold, is unaffected.
 */
export function visitLandedSql(table: VisitLinkedTable): string {
  // visit-read: anyContact — the push-order gate reads only the parent's sync state.
  return `NOT EXISTS (SELECT 1 FROM vet_visits gate_v
     WHERE gate_v.id = ${table}.vet_visit_id
       AND gate_v.synced = 0 AND gate_v.sync_error IS NULL)`;
}

/**
 * A booking released by a deleted visit waits for that visit's tombstone (CUL-2826).
 *
 * Deleting a visit clears its booking's `vet_visit_id`, and migration 125 refuses that unlink
 * while the visit it names is still live on the server (`vet_appointments: a logged booking
 * keeps its visit`, a TERMINAL 23514). `visitLandedSql` cannot hold the booking: the released
 * row names no visit any more. So the delete writes the visit's id to the local-only
 * `released_from_visit_id`, and the booking waits here while that visit is unsent. The visits
 * drain pushes before the bookings drain, but a visit push that FAILS (offline mid-cycle, a
 * transient error) would otherwise let the booking go ahead of it, and the refusal would
 * replace the released booking with the server's linked one (`settleRefusedBookings`).
 *
 * UNLIKE `visitLandedSql`, a QUARANTINED visit still holds its booking (`rls-privacy-reviewer`,
 * CUL-2826): sent anyway, the release would be refused, `settleRefusedBookings` would take the
 * server's row back (linked to a visit this phone shows deleted), and the booking would vanish
 * from every list with the visit's notes dropped. Held, it stays in *Waiting on you* here and
 * waits, unsent and clean, for the visit to land. The outer statement must read
 * `vet_appointments` unaliased.
 */
export function visitReleasedSql(): string {
  // visit-read: anyContact — the push-order gate reads only the released visit's sync state.
  return `NOT EXISTS (SELECT 1 FROM vet_visits gate_rv
     WHERE gate_rv.id = vet_appointments.released_from_visit_id
       AND gate_rv.synced = 0)`;
}

/**
 * A pet's queued diet trials wait together while any one of them waits on its visit.
 *
 * `visitLandedSql` holds only the row that names the visit, and on `diet_trials` that is
 * not enough. The trials drain pushes an ENDING before a STARTING row, so migration 040's
 * one-active-trial index never sees two active trials for a pet; but it can only order
 * the rows the queue read hands it. End trial A at a visit that has not landed (the
 * after-visit screen links it, then ends it) and start trial B: A is held, the drain sees
 * B alone, pushes it while the server still holds A active, and the 23505 is TERMINAL, so
 * the trial the owner just started is quarantined. So while any of a pet's queued trials
 * waits on a visit, every queued trial of that pet waits with it, and once the visit
 * lands they reach the drain together, ending first. Another pet's trials are untouched,
 * and a visit that has landed or been quarantined holds nothing, as above.
 *
 * The outer statement must read `diet_trials` unaliased, as `visitLandedSql`'s must.
 */
export function petTrialsVisitLandedSql(): string {
  // visit-read: anyContact — the push-order gate reads only the parent's sync state.
  return `NOT EXISTS (SELECT 1 FROM diet_trials gate_t
     JOIN vet_visits gate_tv ON gate_tv.id = gate_t.vet_visit_id
     WHERE gate_t.pet_id = diet_trials.pet_id
       AND gate_t.synced = 0 AND gate_t.sync_error IS NULL
       AND gate_tv.synced = 0 AND gate_tv.sync_error IS NULL)`;
}

/**
 * The child queues whose server row needs its PARENT already on the server, and the
 * column that names the parent. A runtime map, so a test can check it against every
 * local column of that shape.
 *
 *   • diet_trial_foods → diet_trials. Migration 041's same-pet trigger runs BEFORE the
 *     foreign key, so a food sent ahead of its trial is refused with 23514, which is
 *     TERMINAL: the allowed set is quarantined on its first try. A trial can wait a
 *     while (behind the visit it names, or beside a sibling trial that does, above, or
 *     with an edit of its own in flight), and its foods would otherwise go out alone in
 *     the meantime. The trials drain sends a held food once its trial lands.
 *
 * A dose is deliberately NOT here, though it names its course the same way
 * (`medication_administrations.medication_id`). Sent ahead of its course it meets a plain
 * foreign key (020): a 23503, retried on the next drain, with no same-pet trigger on that
 * pair. Waiting would cost more than that. A course reads unsent whenever it has an edit
 * not yet pushed (and for as long as it names a visit that cannot land), and a held dose
 * is a held CORRECTION: a dose re-rated from Given to Refused would leave the server
 * saying Given (code review of 074fd18). The scan that keeps this map honest names that
 * exemption and its reason (lib/syncQueue.visitLink.test.ts).
 */
export const PARENT_GATED_QUEUES = {
  diet_trial_foods: [{ parent: 'diet_trials', column: 'diet_trial_id' }],
  // • care_acknowledgements (Engines v3 PR-35) → its trial, its course, and the answer
  //   it retracts. 082's same-pet guard runs BEFORE the foreign keys and refuses an
  //   unseen parent with a TERMINAL 23514, so a "Yes, for this" written against a trial
  //   started a minute ago, or an Undo racing its own answer, would be quarantined on
  //   its first try. The visit it names is held by `visitLandedSql` like every other
  //   visit-linked queue. `retracts` names a row of the SAME table; the gate reads it
  //   through its own alias, so the outer statement stays unaliased.
  care_acknowledgements: [
    { parent: 'diet_trials', column: 'diet_trial_id' },
    { parent: 'medications', column: 'medication_id' },
    { parent: 'care_acknowledgements', column: 'retracts' },
  ],
  // • vet_calls / vet_call_follow_ups (Engines v3 PR-36) → the event the call is about, the
  //   call a note edit or an Undo names, and the call a ledger row belongs to. 082's
  //   same-pet guard runs BEFORE the foreign keys, so an "I've called" on a vomit logged a
  //   minute ago offline would otherwise be refused with a TERMINAL 23514.
  vet_calls: [
    { parent: 'events', column: 'event_id' },
    { parent: 'vet_calls', column: 'supersedes' },
  ],
  vet_call_follow_ups: [
    { parent: 'events', column: 'event_id' },
    { parent: 'vet_calls', column: 'vet_call_id' },
  ],
  // • incident_floor_queue (Engines v3 PR-28b) → the log it re-checks around. The server
  //   reads that row with the caller's JWT; sent before it lands, the re-check 404s and
  //   spends an attempt. A soft delete re-queues the event (synced = 0), so a re-check
  //   owed by a delete also waits for the tombstone to land. A meal's rating lives on
  //   `meals`, keyed by event_id rather than id, so its gate is the drain's own clause.
  incident_floor_queue: [{ parent: 'events', column: 'event_id' }],
  // • intake_checks (Engines v3 PR-30q) → the vomit it answers under. 097's same-pet guard
  //   runs BEFORE the foreign key, so an answer under a vomit logged a minute ago offline
  //   would otherwise be refused with a TERMINAL 23514, not a retryable 23503.
  intake_checks: [{ parent: 'events', column: 'event_id' }],
  // • meals / weight_checks / looks → the log they belong to (CUL-1986). A meal or weigh-in
  //   sent ahead of its event meets a plain foreign key (23503); a look meets 064's
  //   trg_looks_same_pet, a TERMINAL 23514. These drains used to wait on `e.synced = 1`,
  //   which a REFUSED log never reaches, so a meal re-rated to refused stayed on this phone
  //   for good even when the log's earlier version was on the server and the rating would
  //   land. A refused log now holds nothing, as everywhere else: the child goes up and takes
  //   its own answer. Its 23503 is final there (`pushRows`' `parentRefused`), and when the
  //   log is fixed and lands, its children get a fresh try (`rearmChildrenOf`, lib/sync.ts).
  meals: [{ parent: 'events', column: 'event_id' }],
  // • meal_components (Mixed meals row 2, CUL-2051) → the bowl's event. 105's same-pet
  //   guard runs BEFORE the foreign key, so a component sent ahead of an offline-logged
  //   meal is a TERMINAL 23514. Its meal row is keyed by event_id, not id, so that half of
  //   the gate is `mealComponentsLandedSql`'s own clause.
  meal_components: [{ parent: 'events', column: 'event_id' }],
  weight_checks: [{ parent: 'events', column: 'event_id' }],
  looks: [{ parent: 'events', column: 'event_id' }],
  // • event_links (Links PR-02, CUL-3180) → the log it is attached to. 132's guard reads the
  //   log before anything else and answers an unseen one with a TERMINAL 23514, so a link
  //   added to a log saved offline a moment earlier would be quarantined on its first try.
  event_links: [{ parent: 'events', column: 'event_id' }],
} as const satisfies Record<string, readonly { parent: string; column: string }[]>;
export type ParentGatedQueue = keyof typeof PARENT_GATED_QUEUES;

/**
 * A child row is never pushed ahead of its parent: it waits while the parent is on this
 * phone and still waiting to land (`synced = 0`, not quarantined). A parent
 * that is QUARANTINED holds nothing, as a quarantined visit holds nothing: there is no
 * landing left to wait for, and a child held behind it would count as pending forever,
 * telling the owner to find a connection no connection will help. The child goes up and
 * takes its own answer: it lands if the parent's earlier version is on the server, and
 * otherwise meets 041's refusal and is counted as quarantined rather than pending. And a
 * child whose parent this phone does not hold is unaffected.
 *
 * The outer statement must read the child table unaliased, as `visitLandedSql`'s must.
 */
export function parentLandedSql(child: ParentGatedQueue): string {
  const gates: readonly { parent: string; column: string }[] = PARENT_GATED_QUEUES[child];
  return gates
    .map(({ parent, column }) => `NOT EXISTS (SELECT 1 FROM ${parent} gate_p
     WHERE gate_p.id = ${child}.${column}
       AND gate_p.synced = 0 AND gate_p.sync_error IS NULL)`)
    .join('\n     AND ');
}

/** One link from a child queue to a parent whose absence from the server can refuse it. */
export type ParentLink = { readonly child: string; readonly parent: string; readonly column: string };

/**
 * CUL-2032 — every child → parent link a refusal can come from: each gate in
 * `PARENT_GATED_QUEUES`, plus every visit-linked queue → `vet_visits` (`visitLandedSql`).
 * A refused parent holds nothing, so its child goes up and, when the server lacks the
 * parent, is refused itself; this is the list `lib/sync.ts` reads to give that child a fresh
 * try when the parent lands, and to park the refusal only while the parent is still refused.
 * Derived, never restated, so a new gate is re-armed the day it is added.
 */
export const PARENT_LINKS: readonly ParentLink[] = [
  ...Object.entries(PARENT_GATED_QUEUES).flatMap(([child, gates]) =>
    gates.map(({ parent, column }) => ({ child, parent, column }))),
  ...VISIT_LINKED_TABLES.map((child) => ({ child, parent: 'vet_visits', column: 'vet_visit_id' })),
];

/**
 * CUL-2046 — the links a refusal can come from on a child the push never holds: a dose
 * (its course, its own log, the log it was paired with) and the photos on a log or a visit.
 * Sent ahead of a parent the server lacks, each meets a budgeted 23503 (or 023's same-pet
 * 23514 on a dose's paired log). Behind a REFUSED parent that wait never ends, so the row
 * parks after its budget, and without these links nothing re-sent it once the parent was
 * fixed and landed: a Refused dose stayed on this phone for good. Re-armed only, never
 * gated: a held dose is a held correction (`PARENT_GATED_QUEUES` says why), and the push
 * reads `PARENT_LINKS` alone (`childPushContext`), so these keep the ordinary budget.
 */
export const REARM_ONLY_LINKS: readonly ParentLink[] = [
  { child: 'medication_administrations', parent: 'medications', column: 'medication_id' },
  { child: 'medication_administrations', parent: 'events', column: 'event_id' },
  { child: 'medication_administrations', parent: 'events', column: 'paired_event_id' },
  { child: 'event_attachments', parent: 'events', column: 'event_id' },
  { child: 'vet_visit_attachments', parent: 'vet_visits', column: 'vet_visit_id' },
];

/** Every link a parent's landing re-arms: the gated ones and the ungated ones. */
export const REARM_LINKS: readonly ParentLink[] = [...PARENT_LINKS, ...REARM_ONLY_LINKS];

/**
 * CUL-2032 — the `sync_error` shapes a parent missing from the server explains, for one
 * link: a same-pet guard's 23514 (041, 045/066/067, 064, 082, 097 all run before the
 * foreign key), or the foreign key's own 23503 naming the link's column, budgeted or final.
 * The re-check marker is not a table write: the edge function reads its event and answers
 * 404 when the server lacks it, budgeted (`classifyFloorCheckFailure`). A 23514 can also be
 * the child's own fault; such a row is refused again on its next push, once per landing of
 * its parent, which is the cost of never leaving a parent-caused refusal parked.
 */
export function parentCausedRefusalSql(link: ParentLink): string {
  if (link.child === 'incident_floor_queue') return `sync_error LIKE 'refloor-404:%'`;
  return `(sync_error LIKE '23514:%' OR sync_error LIKE '23503:%${link.column}%')`;
}

/**
 * EN-4's re-check marker waits on its event AND, for a meal, on the meal's row (Engines v3
 * PR-28b, CUL-1436). A rating lives on `meals`, keyed by `event_id` rather than by the
 * marker's column the generic gate joins on, and the server's re-floor reads the rating
 * through the vomit read's intake flag: sent first, the check would floor over the rating
 * the owner had just replaced. The same "a quarantined parent holds nothing" rule, and
 * the meal is never held for good itself: behind a refused log it goes up and lands or is
 * quarantined (CUL-1986), and either releases the marker. EN-5's answer under a vomit (`intake_checks`, PR-30q) is keyed the same way and read by
 * the same flag, so a re-check owed by an answer waits for the answer too.
 */
export function floorTriggerLandedSql(): string {
  return `${parentLandedSql('incident_floor_queue')}
     AND NOT EXISTS (SELECT 1 FROM meals gate_m
     WHERE gate_m.event_id = incident_floor_queue.event_id
       AND gate_m.synced = 0 AND gate_m.sync_error IS NULL)
     AND NOT EXISTS (SELECT 1 FROM intake_checks gate_i
     WHERE gate_i.event_id = incident_floor_queue.event_id
       AND gate_i.synced = 0 AND gate_i.sync_error IS NULL)`;
}

/**
 * A bowl's components go up after its event AND its meal row (spec §3: events → meals →
 * components), in EN-4's shape above. The event half is the 23514 the guard would answer;
 * the meal half keeps the parent's `food_item_id = NULL` and count landing no later than
 * the rows they describe, so an older build never reads a mix's components beside a parent
 * that still names one food. A quarantined parent holds nothing, as everywhere else, so a
 * REFUSED meal row does let its components go up: current builds then read the bowl as a
 * mix (live components win), and an installed older build reads the parent's one food.
 * Stated residual (adversarial review, CUL-2051); a held set would count pending forever.
 */
export function mealComponentsLandedSql(): string {
  return `${parentLandedSql('meal_components')}
     AND NOT EXISTS (SELECT 1 FROM meals gate_m
     WHERE gate_m.event_id = meal_components.event_id
       AND gate_m.synced = 0 AND gate_m.sync_error IS NULL)`;
}

/** The components drain's queue read, exported so a test replays the shipped statement.
 *  Ordered by event and position so a bowl's set travels in one batch where it can. A set
 *  split by the LIMIT lands in two pushes, and a reader between them sees `incomplete`,
 *  never one food (lib/mealComposition.ts). */
export function mealComponentsPushQueueSql(): string {
  return `SELECT * FROM meal_components WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
        AND ${mealComponentsLandedSql()}
      ORDER BY event_id ASC, position ASC, id ASC LIMIT 200`;
}

/** The re-check drain's queue read, exported so `syncQueue.visitLink.test.ts` replays the
 *  shipped statement rather than a copy of it. */
export function incidentFloorPushQueueSql(): string {
  return `SELECT id, pet_id, event_id, device_claim FROM incident_floor_queue
        WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
          AND ${floorTriggerLandedSql()}
        ORDER BY created_at ASC, rowid ASC LIMIT 50`;
}

/** The HTTP status a supabase-js Functions error carries (`FunctionsHttpError.context` is
 *  the Response), read structurally like `lib/account.ts` does. Null on a transport or
 *  relay error, which carries no Response. */
export function functionsErrorStatus(error: unknown): number | null {
  if (error && typeof error === 'object' && 'context' in error) {
    const context = (error as { context?: unknown }).context;
    if (context && typeof context === 'object' && 'status' in context) {
      const status = (context as { status?: unknown }).status;
      if (typeof status === 'number' && Number.isFinite(status)) return status;
    }
  }
  return null;
}

/**
 * A re-check that `analyze-vomit` refused or never received (Engines v3 PR-28b). The same
 * safety line as the two classifiers above: a failure the server never produced (no
 * status: offline, a dropped socket) costs nothing. A status the condition will clear on
 * its own (401/403 an auth race, 408, 429, a 502/503/504 at the edge) costs nothing
 * either. Anything else the function answered against THIS request (400, a 404 for a
 * trigger it cannot see, a 409, its own 500 "Re-floor failed") spends an attempt, so a
 * check the server can never answer parks after the budget rather than being re-sent
 * every cycle for the life of the install. Nothing is terminal on one try: the request is
 * one id, and a 404 can be a row that has not settled yet.
 */
export function classifyFloorCheckFailure(error: unknown): SyncFailureClass {
  const status = functionsErrorStatus(error);
  if (status === null) return 'transient';
  if (status === 401 || status === 403 || status === 408 || status === 429) return 'transient';
  if (status === 502 || status === 503 || status === 504) return 'transient';
  return 'rejected';
}

export function formatFloorCheckError(error: unknown): string {
  const status = functionsErrorStatus(error);
  const message = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error);
  return `refloor${status !== null ? `-${status}` : ''}: ${message}`;
}

// Table names are compile-time literals from SYNC_QUEUES, never caller data —
// which is what makes interpolating them (an SQL IDENTIFIER cannot be bound to a
// `?` placeholder) safe by construction rather than by luck. Same argument as
// markSynced's SyncedTable union in lib/sync.ts.

/**
 * "How many rows are waiting to be sent, and how old is the oldest?" — across
 * EVERY queue, not just events.
 *
 * Quarantined rows are deliberately excluded: they are not waiting for the
 * network, so counting them as pending would make the SyncBanner tell the owner
 * to connect to the internet about a row no amount of connectivity will move.
 * They are counted separately by quarantineCountSql and surfaced with their own
 * copy.
 *
 * Soft-deleted rows ARE counted (the old events-only query excluded them): an
 * unsynced deletion is genuinely an unsent change, and on a two-device household
 * a deletion that has not travelled is exactly as misleading as a log that has not.
 */
export function pendingStatusSql(queues: readonly SyncQueue[] = SYNC_QUEUES): string {
  const arms = queues.map(
    (q) =>
      `SELECT ${q.pendingSince} AS pending_since FROM ${q.table} ` +
      `WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}`,
  );
  return (
    'SELECT COUNT(*) AS count, MIN(pending_since) AS oldest FROM (\n  ' +
    arms.join('\n  UNION ALL\n  ') +
    '\n)'
  );
}

/**
 * Q14 (CUL-772): "does this device hold rows the server has not received and still could?"
 * — the flag a Signal rebuild sends generate-signal, which then takes the 1-hour expiry.
 * Exactly `pendingStatusSql`'s rows (every queue, any age, not refused). PR-24 had to leave
 * out a meal, weigh-in or look held for good behind a refused log, and the EN-4 marker held
 * behind such a meal; since CUL-1986 no drain holds a row for good (a refused parent holds
 * nothing, `parentLandedSql`), so every row counted here is one a drain will still send, and
 * a child behind a refused log stops counting within a cycle, when it lands or is refused
 * itself. syncQueue.unsentForSignal.test.ts fails the build if a drain gates on
 * `e.synced = 1` again, which is the shape that brought the exclusion in.
 */
export function unsentForSignalSql(queues: readonly SyncQueue[] = SYNC_QUEUES): string {
  const arms = queues.map(
    (q) => `SELECT 1 AS unsent FROM ${q.table} WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}`,
  );
  return 'SELECT COUNT(*) AS count FROM (\n  ' + arms.join('\n  UNION ALL\n  ') + '\n)';
}

/**
 * CUL-2004: "is the server's copy missing an entry this device holds, and will one need the
 * owner?" — Ask's two flags from ONE statement. `unsent` is exactly `unsentForSignalSql`'s rows
 * (pinned equal by askRecordGaps.test.ts); `refused` is its complement among unsynced rows
 * (`sync_error` set: the server refused it and it never sends without an edit). One read, not
 * two: a drain that re-arms a parked child between two reads (refused → pending) would make
 * both answer no while the child is still off the server. Same refused rows as the banner's
 * `quarantineCountSql` today, kept apart because the questions differ (C-34). Nothing waits
 * behind a refused row since CUL-1986, so its children count as `unsent`.
 */
export function recordGapsForAskSql(queues: readonly SyncQueue[] = SYNC_QUEUES): string {
  const arms = queues.map(
    (q) =>
      `SELECT CASE WHEN ${NOT_QUARANTINED_SQL} THEN 1 ELSE 0 END AS unsent, ` +
      `CASE WHEN ${NOT_QUARANTINED_SQL} THEN 0 ELSE 1 END AS refused FROM ${q.table} WHERE synced = 0`,
  );
  return (
    'SELECT COALESCE(SUM(unsent), 0) AS unsent, COALESCE(SUM(refused), 0) AS refused FROM (\n  ' +
    arms.join('\n  UNION ALL\n  ') +
    '\n)'
  );
}

/**
 * "How many rows have we given up on?" Rows the owner still holds locally but
 * which will not move without an edit. Surfaced separately because the honest
 * copy is different: pending means "waiting for a connection", quarantined means
 * "this needs you".
 */
export function quarantineCountSql(queues: readonly SyncQueue[] = SYNC_QUEUES): string {
  const arms = queues.map(
    (q) => `SELECT 1 AS quarantined FROM ${q.table} WHERE synced = 0 AND sync_error IS NOT NULL`,
  );
  return (
    'SELECT COUNT(*) AS count FROM (\n  ' + arms.join('\n  UNION ALL\n  ') + '\n)'
  );
}

/** The links drain's queue read (Links PR-02, CUL-3180), exported so a test replays the
 *  shipped statement. Held behind its log (`parentLandedSql`). Ordered by event_id so a batch
 *  takes 132's per-log FOR SHARE locks in one fixed order: two requests writing links on
 *  several logs in opposite orders can otherwise deadlock (40P01, PR-01's note). Named
 *  columns: never the phone-only local_uri / thumb_local_uri. */
export function eventLinksPushQueueSql(): string {
  return `SELECT id, event_id, pet_id, source, url, title, label, site_name, kind, preview_status,
                 duration_s, device_kind, holder_id, updated_at, deleted_at
            FROM event_links WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
             AND ${parentLandedSql('event_links')}
           ORDER BY event_id ASC, id ASC LIMIT 100`;
}
