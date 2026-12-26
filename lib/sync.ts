import { supabase } from './supabase';
import {
  VET_VISIT_DIRTY_TRIGGERS, VET_VISIT_FIELDS_TRIGGERS, VET_VISIT_RECHECK_TRIGGERS,
  getDb, getWatermark, setWatermark,
} from './db';
import { VISIT_FIELD, VISIT_FIELDS_ALL, VISIT_FIELD_COLUMNS, type VisitFieldColumn } from './visitFieldFlags';
import { beginVisitPush, markSignalUnseen, markSignalUnseenIfAbsent } from './signalUnseen';
import { markRecordHydrated } from './coldStart';
import { isUploadInFlight, markAttachmentSyncedIfLive, purgeRemovedAttachment } from './attachments';
import { LATEST_WEIGHT_KG_QUERY } from './weightQueries';
import { uploadPhoto, compressForUpload, MEDICATION_PHOTOS_BUCKET, FOOD_PHOTOS_BUCKET } from './storage';
import { foodSlotFilled, foodPathsWith } from './captureUploads';
import {
  reconcileBatch,
  advanceWatermark,
  watermarkQueryFloor,
  mealsToDeleteByAbsence,
  type LocalRowMeta,
} from './hydration';
import {
  medicationItemRowToRemote,
  medicationRowToRemote,
  administrationRowToRemote,
  type LocalMedicationItem,
  type LocalMedication,
  type LocalMedicationAdministration,
} from './medications';
import {
  dietTrialRowToRemote,
  dietTrialFoodRowToRemote,
  DIET_TRIAL_PUSH_QUEUE_SQL,
  DIET_TRIAL_FOOD_PUSH_QUEUE_SQL,
  DIET_TRIAL_FOOD_COLLISION_SQL,
  type LocalDietTrial,
  type LocalDietTrialFood,
} from './dietTrialMirror';
import {
  notificationPreferenceRowToRemote,
  NOTIFICATION_PREFERENCE_PUSH_QUEUE_SQL,
  type LocalNotificationPreference,
} from './notificationPreferences';
import {
  classifySyncFailure,
  classifyUploadFailure,
  formatSyncError,
  formatUploadError,
  withUnsentSuffix,
  TERMINAL_SYNC_ERROR_CODES,
  MAX_SYNC_ATTEMPTS,
  pushGuardColumn,
  RLS_FILTERED_ERROR,
  NOT_QUARANTINED_SQL,
  parentLandedSql,
  parentCausedRefusalSql,
  visitLandedSql,
  visitReleasedSql,
  incidentFloorPushQueueSql,
  mealComponentsPushQueueSql,
  eventLinksPushQueueSql,
  PARENT_LINKS,
  REARM_LINKS,
  REARM_ONLY_LINKS,
  type ParentLink,
  classifyFloorCheckFailure,
  formatFloorCheckError,
  functionsErrorStatus,
  type SyncFailureClass,
} from './syncQueue';
import { proteinsToCacheText, proteinsFromCacheText } from './protein';
import { PENDING_CAPTURE_LABEL } from './food';
import { wordsToLocalText, wordsFromLocalText } from './lookWordsCodec';
import {
  VET_DOCUMENTS_BUCKET,
  prepareVetDocumentUpload,
  needsObjectUpload,
  isStorableVetDocumentMime,
  vetDocumentRowToRemote,
  type LocalVetDocument,
} from './vetDocuments';
import { pullReadCopies, pullReadCopyFor } from './readCopy';
import { useAuthStore } from '../store/authStore';
import { currentSignOutEpoch } from './signOutEpoch';
import { useSyncStore } from '../store/syncStore';

type Db = ReturnType<typeof getDb>;

// Sign-out epoch (FR-9): the counter lives in lib/signOutEpoch.ts so a writer
// outside this file can read it without importing this graph (CUL-1968). Every
// hydration and drain here captures it at the start and re-checks before writing.
export { notifySignedOut, currentSignOutEpoch } from './signOutEpoch';

// Which local meta column the reconcile strategy needs: 'updated_at' for LWW
// (events, meals, vet_visits), 'none' for pure insert-only (attachments).
type LocalMetaKind = 'updated_at' | 'none';

// Load the local id → meta map for the given ids so the pure reconcileBatch can
// decide which remote rows to write. Chunked to stay under SQLite's variable
// limit.
async function loadLocalRowMeta(
  db: Db,
  table: string,
  ids: string[],
  kind: LocalMetaKind,
): Promise<Map<string, LocalRowMeta>> {
  const map = new Map<string, LocalRowMeta>();
  const cols = kind === 'updated_at' ? 'id, updated_at' : 'id';
  const CHUNK = 400;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = await db.getAllAsync<{ id: string; updated_at?: string | null }>(
      `SELECT ${cols} FROM ${table} WHERE id IN (${placeholders})`,
      chunk,
    );
    for (const r of rows) {
      map.set(r.id, {
        updated_at: kind === 'updated_at' ? r.updated_at ?? null : null,
      });
    }
  }
  return map;
}

// Every table with a push queue. A union rather than a bare `string` on purpose:
// the table name is an SQL IDENTIFIER, which cannot be bound to a `?`
// placeholder, so it is interpolated — and the union is what keeps that
// interpolation provably a compile-time literal rather than anything a caller
// could route data into.
//
// B-398 widened this from the seven batch tables to all twelve: the attachment
// and document loops now go through the same markSynced / recordPushFailure
// helpers, so they get the retry budget and the quarantine reason too. The set is
// pinned against the real schema by syncQueue.test.ts (every table with a
// `synced` column must appear in SYNC_QUEUES), so it cannot drift.
type QueueTable =
  | 'meals'
  | 'weight_checks'
  | 'looks'
  | 'intake_checks'
  | 'meal_components'
  | 'event_links'
  | 'events'
  | 'event_attachments'
  | 'vet_visits'
  | 'vet_visit_attachments'
  | 'vet_documents'
  | 'vet_appointments'
  | 'feeding_arrangements'
  | 'medications'
  | 'medication_administrations'
  | 'medication_label_uploads'
  | 'food_photo_uploads'
  | 'diet_trials'
  | 'diet_trial_foods'
  | 'notification_preferences'
  | 'care_acknowledgements'
  | 'vet_calls'
  | 'vet_call_follow_ups'
  | 'incident_floor_queue'
  | 'capture_changes';

// The queues whose rows CANNOT CHANGE between the moment a push reads them and the
// moment its response lands: an attachment row is written once and never edited in
// place (neither table carries `updated_at`, by design — see SYNC_QUEUES). They are
// therefore the only queues that may be marked on the strength of an id alone, and
// naming them is what makes that a decision rather than an omission.
//
// A RUNTIME ARRAY the type is derived from, not a bare type union, because a type
// asserts nothing a test can read. Written as a union first, this list was the one
// place the CUL-691 guard could be switched off in silence: moving `vet_documents`
// into it and pointing its writer at markSyncedInsertOnly re-opened the exact
// B-478 VF-6 bug on the exact queue that bug was found on, with `tsc` clean and all
// 6194 tests green — because nothing anywhere asserted what the union contained.
// The guard was one-directional: markSynced fails closed when the REGISTRY says a
// table is unguarded, and was blind to this list claiming it. syncQueue.test.ts now
// pins this array against the schema-derived null set, so the two halves check each
// other in both directions. (rls-privacy-reviewer, CUL-691.)
export const INSERT_ONLY_QUEUE_TABLES = [
  'event_attachments',
  'vet_visit_attachments',
  'medication_label_uploads',
  'food_photo_uploads',
  'care_acknowledgements',
  'vet_calls',
  'vet_call_follow_ups',
  'incident_floor_queue',
  'capture_changes',
] as const;
type InsertOnlyQueueTable = (typeof INSERT_ONLY_QUEUE_TABLES)[number];

// Everything else is last-write-wins: a row an owner can rewrite — edit, soft
// delete, re-rate — while its own push is still in the air. Derived by exclusion on
// purpose, so a queue added to QueueTable lands here by DEFAULT and inherits the
// CUL-691 guard, instead of needing someone to remember it.
type LwwQueueTable = Exclude<QueueTable, InsertOnlyQueueTable>;

// What a push actually SENT: the row's identity and — on an LWW queue — the version
// of it that went on the wire. BOTH halves of the response key on this, the mark
// (markSynced) and the refusal (applyFailurePolicy), because both are acting on a
// row the owner may have rewritten in the meantime. `updated_at` is optional only so
// the insert-only queues can share the implementation; the exported wrappers are
// OVERLOADED so an LWW caller cannot omit it. There is deliberately no runtime
// default behind that — a default there is the same trapdoor one layer down.
type PushedRow = { id: string; updated_at?: string };

// SQLite's compiled variable limit is 999 on older builds; 400 keeps a chunk well
// clear of it and matches loadLocalRowMeta's chunking above. Only the insert-only
// sweep below still batches (the guarded sweep is per row, for the reason given
// there), and all three of its call sites pass a single id — the chunking is here
// so a future writer that marks a whole batch of attachments can't quietly hit the
// ceiling.
const MARK_SYNCED_CHUNK = 400;

// The shared `synced = 1` sweep (B-125), GUARDED (CUL-691).
//
// Every writer used to build this UPDATE by string-interpolating its own id list
// (`WHERE id IN ('a','b',…)`). There was no live injection surface — the ids are
// device-minted UUIDs, which cannot carry a quote — but "the data happens not to
// be hostile" is a property of today's id generator, not of the query, and the
// same shape copied into a writer over any other key would be a real hole. Bound
// `?` placeholders make the query correct by construction instead of by luck, and
// lifting it here means the next writer inherits that for free rather than
// copying the seventh instance of the interpolated form.
//
// B-398: the sweep also RESETS THE QUARANTINE STATE. A row that just landed has
// no history worth keeping — leaving a stale `sync_attempts` behind would mean a
// row that failed 24 times, succeeded, was edited and failed once more would be
// quarantined on that single failure. The budget is per unsent change, not per
// row for the life of the install.
//
// ── WHY IT TAKES ROWS AND NOT IDS (CUL-691) ──────────────────────────────────
//
// A push reads its rows, goes to the network, and marks them synced when the
// response lands. An id is not enough to close that gap, because it does not say
// WHICH VERSION of the row was sent:
//
//   t=0.0  insertWeightCheck writes the event and fires syncPendingEvents();
//          the push reads the row (updated_at = T0) and sends it.
//   t=2.0  the owner taps Undo on the completion card — which lives 5000ms, so
//          this is the ordinary case, not a corner. softDeleteEvent stamps
//          deleted_at + updated_at = T2 and sets synced = 0.
//   t=2.1  the in-flight response from t=0 lands and marks the row synced.
//
// The tombstone is now flagged as pushed and was never sent. Nothing re-queues it
// (the row reads synced = 1) and hydration will not correct it (local updated_at
// is newer, so last-write-wins keeps the local state), so the server keeps a live
// row the owner removed — permanently. For a weigh-in that is the one route by
// which a soft-deleted reading reaches the vet report, whose `mapWeightRows` drops
// on `events.deleted_at` and would read NULL server-side.
//
// Undo does fire its own push, so the usual outcome is that the tombstone goes up
// a moment later anyway. What makes this a real defect rather than a theoretical
// one is the window BETWEEN the two: `reverseLoggedEvent` awaits the local delete,
// awaits the snapshot reconcile, and then the new push awaits `getSession()` — a
// call that can do a network token refresh. An in-flight response landing anywhere
// in that stretch marks the row synced before the second push's queue read ever
// runs, and the second push then finds nothing to send.
//
// So the mark is conditional on the row still carrying the `updated_at` that was
// actually pushed. If it moved, the row is a different, unsent change: the UPDATE
// matches nothing, the row stays queued, and the next cycle sends the real state.
//
// PER ROW, not one chunked statement, because each row carries its own guard
// value. A `(id, updated_at) IN (VALUES …)` row-value form would fit in one
// statement but compares with `=` semantics, so a legacy row whose `updated_at` is
// NULL could never match — and a row that can never be marked synced is re-pushed
// every cycle forever, which is the wedge B-398 exists to prevent. `IS` is
// SQLite's null-safe equality and has no such hole. The cost is ≤100 local UPDATEs
// per table per cycle (the queue reads are LIMIT 100), which is noise beside the
// network round trip that precedes them, and it is the shape applyFailurePolicy
// already uses.
//
// It also changes the ATOMICITY GRANULARITY, which is worth stating rather than
// discovering: the old chunked statement marked 400 rows or none, so a throw
// mid-sweep (SQLite busy, disk full) lost the whole chunk's marks; this marks
// row-at-a-time, so a throw leaves the rows before it marked and the rest queued.
// That is the better direction — partial progress survives — and it is safe in
// both shapes for the same reason: an unmarked row is queued, and a queued row is
// re-pushed. Only the reverse (marked but unsent) is lossy, and neither shape can
// produce it.
//
// WHAT THE GUARD RESTS ON, and it is not what the first draft of this comment
// claimed. That version called the same-millisecond collision the only gap; it is
// one instance of the real precondition, which is: A RE-QUEUEING MUTATION ALWAYS
// MOVES `updated_at`. Where one does not, the stale push's version still matches
// and the guard waves it through — CUL-691 re-opened on that write path alone.
// Deleting the `updated_at = ?` from softDeleteEvent proves it: the tombstone then
// carries the insert's timestamp, the guard matches, and the row is marked without
// the tombstone ever travelling.
//
// That class is empty today across all sixteen `synced = 0` write sites, but it was
// empty by CONVENTION, which is exactly the shape syncQueue.test.ts already refuses
// for the other half of the same contract. It is now scanned there too
// ('never sets `synced = 0` without also moving `updated_at`').
//
// The shape to watch for is already in the tree: adoptVetDocumentLocalUri
// (lib/vetDocumentDetail.ts) writes `vet_documents.local_uri` and deliberately does
// NOT move `updated_at`. That is safe only because vetDocumentRowToRemote omits
// `local_uri` from the push payload — two facts in two files with nothing tying
// them, so adding that column to the payload would silently un-guard it.
//
// The residual same-millisecond case is real but genuinely narrow: it needs a local
// edit inside the same millisecond as a previous local write AND after the queue
// read. Orders of magnitude narrower than the window this closes, and no worse than
// the unguarded behaviour it replaces.
//
// The other half of "the row stays queued" TERMINATING rather than wedging is
// hydration: all thirteen of its upserts carry `WHERE <table>.synced = 1`, so it
// structurally cannot rewrite a queued row's version out from under an in-flight
// push. Load-bearing, and previously unstated. (adversarial-reviewer, CUL-691.)
export async function markSynced(
  db: Db,
  table: LwwQueueTable,
  rows: readonly { id: string; updated_at: string }[],
): Promise<void> {
  // Read the column from the queue registry rather than spelling it here, so the
  // guard and the "which tables have updated_at" fact cannot drift apart.
  const guard = pushGuardColumn(table);
  if (guard === null) {
    // Unreachable through the type system — LwwQueueTable is derived by excluding
    // the insert-only pair. It is checked anyway because the two halves are
    // enforced by DIFFERENT things (a union here, the schema-derived registry
    // there), and marking rows synced UNGUARDED on a disagreement is the exact
    // outcome this function exists to prevent. Refusing is the safe direction: the
    // rows stay queued and re-push.
    console.warn(`[sync] ${table} has no push guard column — refusing to mark synced`);
    return;
  }
  for (const row of rows) {
    await db.runAsync(
      `UPDATE ${table} SET synced = 1, sync_attempts = 0, sync_error = NULL
        WHERE id = ? AND ${guard} IS ?`,
      [row.id, row.updated_at ?? null],
    );
  }
  // CUL-2032 — every row here LANDED, whether or not the guard above matched (an edit
  // inside the gap leaves the newer version queued, but the server holds this one), so
  // its parked children get their fresh try.
  await rearmChildrenOf(db, table, rows.map((r) => r.id));
}

// The same sweep for the two queues that need no guard, because their rows cannot
// change under a push (see InsertOnlyQueueTable). Separate function rather than an
// optional argument on markSynced: the table unions make picking the wrong one a
// COMPILE error in both directions, and the name says at every call site which of
// the two claims is being made.
export async function markSyncedInsertOnly(
  db: Db,
  table: InsertOnlyQueueTable,
  ids: readonly string[],
): Promise<void> {
  // The mirror of markSynced's fail-closed arm, and deliberately a SECOND,
  // INDEPENDENT check rather than a restatement of the list above: this function
  // makes the stronger claim — "this table has no version to compare" — so it is
  // the one that must not be taken on trust. A table that turns out to have a guard
  // column is refused rather than marked unguarded; the rows stay queued and
  // re-push, which is the safe direction. (CUL-641's rule: the gate is the whole
  // rule, so it does not rest on a single predicate.)
  if (pushGuardColumn(table) !== null) {
    console.warn(`[sync] ${table} has a push guard column — refusing to mark it unguarded`);
    return;
  }
  for (let i = 0; i < ids.length; i += MARK_SYNCED_CHUNK) {
    const chunk = ids.slice(i, i + MARK_SYNCED_CHUNK);
    const placeholders = chunk.map(() => '?').join(',');
    await db.runAsync(
      `UPDATE ${table} SET synced = 1, sync_attempts = 0, sync_error = NULL
        WHERE id IN (${placeholders})`,
      chunk,
    );
  }
  // CUL-2032 — a landed call or care answer re-arms the rows that name it.
  await rearmChildrenOf(db, table, ids);
}

// Record ONE row's failed push (B-398). The whole retry-budget policy is here, in
// one place, so no writer can implement its own half-version of it.
//
// Three outcomes, and which one applies is decided by lib/syncQueue.ts's
// classifier rather than by the caller:
//
//   • transient (no error code — network, timeout, offline): DO NOTHING. Not a
//     counter bump, not a log-and-forget. This is the case that must stay free,
//     because an owner offline for a fortnight would otherwise return to find
//     their entire queue quarantined by a server that never saw a single row.
//   • terminal (23505 / 23514 / 23502 / 22P02): quarantine IMMEDIATELY. There is
//     nothing to wait for — the thousandth attempt fails like the first.
//   • rejected (any other server-produced code, plus the returned-no-rows case):
//     spend one attempt, and quarantine once the budget is gone.
//
// `synced` is never touched: a quarantined row is honestly still unsynced. The
// row stays on the device and stays counted (as quarantined) by getSyncStatus, so
// the outcome of giving up is that the owner is TOLD — never that a log quietly
// disappears.
// The give-up policy itself, shared by the row-write path (recordPushFailure) and
// the object-upload path (recordUploadFailure — B-586). The two CLASSIFY
// differently — a row write yields a Postgres SQLSTATE, an upload yields a Storage
// HTTP status or a local encode throw — but the three OUTCOMES and the columns they
// touch are identical, so the policy lives once here rather than being copied with
// one word changed. `reason` is the pre-formatted sync_error text.
//
// VERSION-GUARDED, for the same reason markSynced is (CUL-691). This is the FAILURE
// half of the very same in-flight response, and it was keyed on `id` alone — so the
// Undo window strands a row here too, harder:
//
//   • the terminal arm writes `sync_error` onto the freshly-written tombstone, and
//     the queue read is `synced = 0 AND sync_error IS NULL` — so the row leaves
//     EVERY queue for the life of the install. That is worse than being mismarked:
//     nothing retries it, and only an owner edit to a row they have already deleted
//     could clear it.
//   • the rejected arm spends an attempt against a payload that was never sent.
//     softDeleteEvent resets `sync_attempts = 0` precisely because "the budget is
//     per unsent change" (above); an in-flight response silently un-does that.
//
// Guarding it makes the code do what that sentence already promised: a refusal is
// recorded against the VERSION that was refused, and a row rewritten since the push
// keeps a clean budget and is simply re-sent. Both arms carry the guard — a partial
// fix here would just move the strand from one arm to the other.
//
// Latent rather than live today: the reviewer could not reach a terminal SQLSTATE on
// any table that also has a client soft-delete path. It becomes live the moment one
// is reachable — a client shipping a new `event_type` leaf ahead of its enum
// migration is `22P02` on `events`, which is a table with a tombstone path.
// (rls-privacy-reviewer, CUL-691.)
async function applyFailurePolicy(
  db: Db,
  table: QueueTable,
  row: PushedRow,
  failure: SyncFailureClass,
  reason: string,
): Promise<void> {
  if (failure === 'transient') return;

  // Same derivation as markSynced's, so the two halves of one response cannot
  // disagree about what a row's version is.
  const guard = pushGuardColumn(table);
  const versioned = guard !== null;
  const where = versioned ? `id = ? AND ${guard} IS ?` : 'id = ?';
  const key = versioned ? [row.id, row.updated_at ?? null] : [row.id];

  if (failure === 'terminal') {
    console.warn(`[sync] ${table} ${row.id} rejected permanently: ${reason}`);
    await db.runAsync(`UPDATE ${table} SET sync_error = ? WHERE ${where}`, [reason, ...key]);
    return;
  }

  // In SQLite an UPDATE's SET expressions read the row's PRE-update values, so
  // both `sync_attempts + 1`s below refer to the same (old) number — the CASE
  // fires on exactly the attempt that exhausts the budget, in one statement, with
  // no read-modify-write race against a concurrent cycle.
  await db.runAsync(
    `UPDATE ${table}
        SET sync_attempts = sync_attempts + 1,
            sync_error = CASE WHEN sync_attempts + 1 >= ? THEN ? ELSE sync_error END
      WHERE ${where}`,
    [MAX_SYNC_ATTEMPTS, withUnsentSuffix(reason), ...key],
  );
}

type PushError = { code?: string | null; message?: string | null };
async function recordPushFailure(
  db: Db, table: LwwQueueTable, row: { id: string; updated_at: string }, error: PushError,
): Promise<void>;
async function recordPushFailure(
  db: Db, table: InsertOnlyQueueTable, row: { id: string }, error: PushError,
): Promise<void>;
async function recordPushFailure(
  db: Db,
  table: QueueTable,
  row: PushedRow,
  error: PushError,
): Promise<void> {
  await applyFailurePolicy(db, table, row, classifySyncFailure(error), formatSyncError(error));
}

// B-586 — the object-upload half of the three file-bearing writers fails by
// THROWING (uploadPhoto re-throws the Storage error; prepareVetDocumentUpload and
// the bytes read throw). classifyUploadFailure reads the Storage HTTP status — or
// recognises a local throw — where classifySyncFailure would read a SQLSTATE, so a
// PERMANENT upload failure (413/415/undecodable) finally spends the retry budget
// and quarantines instead of re-uploading forever, while a NETWORK throw (the
// offline case) still costs nothing. `error` is `unknown` because it comes from a
// `catch`, not from a supabase-js result object.
async function recordUploadFailure(
  db: Db, table: LwwQueueTable, row: { id: string; updated_at: string }, error: unknown,
): Promise<void>;
async function recordUploadFailure(
  db: Db, table: InsertOnlyQueueTable, row: { id: string }, error: unknown,
): Promise<void>;
async function recordUploadFailure(
  db: Db,
  table: QueueTable,
  row: PushedRow,
  error: unknown,
): Promise<void> {
  await applyFailurePolicy(db, table, row, classifyUploadFailure(error), formatUploadError(error));
}

// The payload shape every row mapper produces. Deliberately `object` and not
// `Record<string, unknown>`: the declared mappers return INTERFACES
// (RemoteMedicationUpsert, RemoteDietTrialUpsert, …), and an interface has no
// index signature, so a Record would reject every one of them. It also cannot be
// a free type parameter — supabase-js's excess-property guard chokes on an
// unresolved generic payload, which is why pushDietTrialRows carried a hand-
// maintained union before B-398.
//
// The `id` is not required here on purpose: pushRows takes ids from `rows`
// (constrained to `{ id: string }`), never from the mapped payload, so the id it
// compares against what PostgREST returns comes from the local row either way.
type RemoteUpsertRow = object;

// Push a batch of queued rows and flip `synced` for the ones that ACTUALLY
// LANDED — the single push primitive every writer in this file now shares
// (B-398). It replaces seven copies of:
//
//     if (error) { console.error(...); return; }   // ← marks NOTHING synced
//     await markSynced(db, table, allIds);         // ← assumes ALL landed
//
// which was wrong in both directions at once, and fixes three things:
//
// 1. `.select('id')` AND A SET COMPARISON, not "no error ⟹ all rows landed".
//    An RLS-blocked write returns SUCCESS WITH ZERO ROWS, not an error — the 009
//    trap, re-documented at 020:246-249, where a food row resurrected from the
//    local cache because a silently-blocked delete read as success. Only ids
//    PostgREST hands back are marked synced; anything else stays queued, which is
//    the honest state, and accrues an attempt so it cannot be re-sent forever.
//
// 2. PER-ROW ISOLATION ON ANY SERVER REFUSAL. The batch is ONE upsert, so one row
//    the server refuses fails the whole call — and every other row in that queue
//    is blocked behind it. The poison row is permanently among the oldest, so the
//    LIMIT-100 window keeps re-selecting it: the queue is wedged for the life of
//    the install. This is the harm B-398 exists to end, and it is the larger of
//    the two (a single lost row is a lost row; a wedged queue is every row after
//    it). Isolation is what un-wedges it: the innocent rows land, the guilty row
//    is left holding its own failure.
//
//    THE ISOLATION PASS RUNS ONLY WHEN THE SERVER ACTUALLY ANSWERED. A network
//    failure returns immediately and retries next cycle exactly as before —
//    re-sending N single-row requests into a dead network would be strictly worse
//    than one. And the fan-out does not repeat at scale: the rows that land are
//    marked synced, so the next cycle's batch contains only what is genuinely
//    stuck, which is normally one row.
//
// 3. A GIVE-UP, via recordPushFailure. See there for the policy.
/** A parent this phone holds REFUSED (`synced = 0`, `sync_error` set), as a child's queue read
 *  saw it: the link it is reached through, and the refused VERSION (`updated_at`) on a parent
 *  that has one. An insert-only parent has no version: its row never changes. */
type RefusedParent = { link: ParentLink; id: string; version: string | null };
type LinkedParent = { link: ParentLink; id: string };

/**
 * What a child drain knows about its rows' parents (CUL-2032): the mark taken BEFORE its queue
 * read (`landingMark`), the parents each row names, and which of them this phone held refused.
 */
type ChildPushContext = {
  readonly mark: number;
  readonly linked: ReadonlyMap<string, readonly LinkedParent[]>;
  readonly refused: ReadonlyMap<string, readonly RefusedParent[]>;
};

/**
 * CUL-2032 — the parents that landed in this process, each with the landing's sequence number.
 * A child drain takes a mark before its queue read; a parent-caused refusal whose parent landed
 * after that mark is never parked, because the re-arm that landing ran could not see a row still
 * in flight (adversarial review pass 1, CUL-2032: the owner fixed the vomit log after the answer
 * was read, the log landed while the answer was on the wire, and the answer's 23514 parked it
 * for good). In memory on purpose: a read and its answer happen in one process, and a restart
 * runs `rearmLegacyChildren`. Bounded: only the newest entries matter to a drain in flight.
 */
let landingSeq = 0;
const landedAt = new Map<string, number>();
const LANDED_AT_CAP = 5000;

function noteLanded(parent: string, ids: readonly string[]): void {
  landingSeq += 1;
  for (const id of ids) {
    const key = `${parent}:${id}`;
    landedAt.delete(key); // re-insert, so insertion order stays oldest-first for the prune
    landedAt.set(key, landingSeq);
  }
  if (landedAt.size > LANDED_AT_CAP) {
    const drop = landedAt.size - LANDED_AT_CAP / 2;
    let n = 0;
    for (const key of landedAt.keys()) {
      if (n++ >= drop) break;
      landedAt.delete(key);
    }
  }
}

/** Taken by a child drain immediately BEFORE its queue read. */
function landingMark(): number {
  return landingSeq;
}

function landedSince(parent: LinkedParent, mark: number): boolean {
  return (landedAt.get(`${parent.link.parent}:${parent.id}`) ?? 0) > mark;
}

/**
 * CUL-1986, widened to every link by CUL-2032 — which parents these children name, and which
 * of them this phone holds REFUSED. `parentLandedSql` / `visitLandedSql` let a child behind a
 * refused parent go up; this map is what tells the push that a refusal the missing parent
 * explains is not "wait for the parent" but final, because no landing is coming. Read after the
 * queue read, so it can be stale by the time the answer comes back: the mark catches a parent
 * that landed since (`recordChildPushFailure`), and `recordRefusedParentFailure` re-checks the
 * refused version in the statement that parks the row.
 */
async function childPushContext<R extends { id: string }>(
  db: Db,
  child: QueueTable,
  rows: readonly R[],
  mark: number,
): Promise<ChildPushContext> {
  const linked = new Map<string, LinkedParent[]>();
  const refused = new Map<string, RefusedParent[]>();
  for (const link of PARENT_LINKS) {
    if (link.child !== child || rows.length === 0) continue;
    const idOf = (r: R) => (r as unknown as Record<string, unknown>)[link.column];
    for (const r of rows) {
      const parentId = idOf(r);
      if (typeof parentId === 'string') linked.set(r.id, [...(linked.get(r.id) ?? []), { link, id: parentId }]);
    }
    const parentIds = [...new Set(rows.map(idOf).filter((v): v is string => typeof v === 'string'))];
    if (parentIds.length === 0) continue;
    const versioned = pushGuardColumn(link.parent) === 'updated_at';
    const held = await db.getAllAsync<{ id: string; version: string | null }>(
      `SELECT id, ${versioned ? 'updated_at' : 'NULL'} AS version FROM ${link.parent}
        WHERE synced = 0 AND sync_error IS NOT NULL
          AND id IN (${parentIds.map(() => '?').join(',')})`,
      parentIds,
    );
    const versionOf = new Map(held.map((p) => [p.id, p.version]));
    for (const r of rows) {
      const parentId = idOf(r);
      if (typeof parentId !== 'string' || !versionOf.has(parentId)) continue;
      refused.set(r.id, [...(refused.get(r.id) ?? []), { link, id: parentId, version: versionOf.get(parentId)! }]);
    }
  }
  return { mark, linked, refused };
}

/**
 * CUL-2046 — the same context for a child the push never holds or parks (`REARM_ONLY_LINKS`):
 * the parents each row names, and no refused set, so a refusal behind a refused parent keeps
 * the ordinary budget. What it adds is the mark. A course or a log that lands while a dose's or
 * a photo's refusal is in flight re-arms before that refusal is recorded, so without the mark
 * the row parked on its last attempt (or on 023's terminal 23514) until the next app launch
 * (adversarial review, CUL-2046). With it, that refusal is re-armed instead (`rearmAfterLandedParent`).
 */
function rearmOnlyPushContext<R extends { id: string }>(
  child: QueueTable,
  rows: readonly R[],
  mark: number,
): ChildPushContext {
  const linked = new Map<string, LinkedParent[]>();
  for (const link of REARM_ONLY_LINKS) {
    if (link.child !== child) continue;
    for (const r of rows) {
      const parentId = (r as unknown as Record<string, unknown>)[link.column];
      if (typeof parentId === 'string') linked.set(r.id, [...(linked.get(r.id) ?? []), { link, id: parentId }]);
    }
  }
  return { mark, linked, refused: new Map() };
}

/**
 * A refusal one of these refused parents can explain: a same-pet guard's 23514, or a 23503
 * that names the link's column. A meal's 23503 on its FOOD names `food_item_id`, which no
 * refused parent's link does: that wait can end (the food pre-sync lands next cycle), so it
 * keeps the ordinary budget even behind a refused log. A message this does not recognise
 * keeps the budget too, which only delays the stuck count; it never parks a row that could land.
 */
function isParentCausedRefusal(
  error: { code?: string | null; message?: string | null; details?: string | null },
  parents: readonly LinkedParent[],
): boolean {
  if (error.code === '23514') return true;
  if (error.code !== '23503') return false;
  const text = `${error.message ?? ''} ${error.details ?? ''}`;
  return parents.some((p) => text.includes(p.link.column));
}

/**
 * CUL-1986 — a refusal behind a refused parent is final only while the parent is STILL the
 * refused version the queue read saw, checked in the same statement that parks the row.
 * Between the queue read and this answer the owner may have fixed the parent and it landed,
 * re-arming children that were quarantined then; this row was not yet, so parking it now
 * would strand it with its parent on the server (adversarial review pass 1, CUL-1986). The
 * parent may even have landed and been refused AGAIN on a newer edit, with its earlier
 * version now on the server, which is why the version is pinned and not just the state
 * (pass 2). A child with two refused parents parks while either still holds. If none does,
 * or the row changed under the push, nothing is parked here and the ordinary budget applies:
 * one attempt, and the next drain sends it again. CUL-2032 carries it to every link.
 */
async function recordRefusedParentFailure(
  db: Db,
  table: QueueTable,
  row: PushedRow,
  parents: readonly RefusedParent[],
  error: PushError,
): Promise<void> {
  const reason = formatSyncError(error);
  const versioned = pushGuardColumn(table) === 'updated_at';
  const stillRefused = parents.map((p) =>
    `EXISTS (SELECT 1 FROM ${p.link.parent} gate_p WHERE gate_p.id = ?
               AND gate_p.synced = 0 AND gate_p.sync_error IS NOT NULL
               ${p.version === null ? '' : 'AND gate_p.updated_at IS ?'})`);
  const parked = await db.runAsync(
    `UPDATE ${table} SET sync_error = ?
      WHERE id = ? ${versioned ? 'AND updated_at IS ?' : ''}
        AND (${stillRefused.join(' OR ')})`,
    [
      reason,
      row.id,
      ...(versioned ? [row.updated_at ?? null] : []),
      ...parents.flatMap((p) => (p.version === null ? [p.id] : [p.id, p.version])),
    ],
  );
  if (parked.changes > 0) {
    console.warn(`[sync] ${table} ${row.id} refused behind a refused parent: ${reason}`);
    return;
  }
  await applyFailurePolicy(db, table, row, 'rejected', reason);
}

/**
 * A refusal its parent explains, from a parent that landed after the drain's mark: the
 * landing's re-arm ran while this row was in flight and could not see it, so this does it
 * instead. The row keeps a clean budget rather than spending an attempt, because an attempt
 * here can be the one that parks it, with no landing left to re-arm it (adversarial pass 2,
 * CUL-2032). Bounded: once per landing of its parent. Version-guarded like every write to a
 * queued row, so an edit inside the gap keeps its own state.
 */
async function rearmAfterLandedParent(db: Db, table: QueueTable, row: PushedRow, reason: string): Promise<void> {
  const versioned = pushGuardColumn(table) === 'updated_at';
  await db.runAsync(
    `UPDATE ${table} SET sync_attempts = 0, sync_error = NULL
      WHERE id = ? ${versioned ? 'AND updated_at IS ?' : ''}`,
    versioned ? [row.id, row.updated_at ?? null] : [row.id],
  );
  console.warn(`[sync] ${table} ${row.id} refused while its parent landed; sending again: ${reason}`);
}

/**
 * A row's push failure, routed by what its parents did (CUL-2032). A refusal a parent can
 * explain, from a parent that landed since the drain's mark, is re-armed and never parked
 * (`rearmAfterLandedParent`). Behind a parent still held refused, it parks while that parent
 * stays refused (`recordRefusedParentFailure`). Anything else takes the ordinary policy.
 */
async function recordChildPushFailure(
  db: Db,
  table: QueueTable,
  row: PushedRow,
  error: PushError & { details?: string | null },
  ctx: ChildPushContext | null,
): Promise<void> {
  const reason = formatSyncError(error);
  const linked = ctx?.linked.get(row.id) ?? [];
  if (ctx && isParentCausedRefusal(error, linked) && linked.some((p) => landedSince(p, ctx.mark))) {
    await rearmAfterLandedParent(db, table, row, reason);
    return;
  }
  const refused = ctx?.refused.get(row.id);
  if (refused && isParentCausedRefusal(error, refused)) {
    await recordRefusedParentFailure(db, table, row, refused, error);
    return;
  }
  await applyFailurePolicy(db, table, row, classifySyncFailure(error), reason);
}

/**
 * CUL-1986, widened to every link by CUL-2032 — when parents land, their children parked on
 * a refusal the missing parent explains get one fresh try. A child behind a refused parent
 * the server has never seen is refused itself; if the owner then fixes the parent and it
 * lands, the child would otherwise stay parked for good. Clears the quarantine only:
 * `synced` is already 0, and `updated_at` does not move, because no owner changed the row
 * (it is the version markSynced compares and the server's LWW reads). Only a refusal the
 * missing parent can explain is cleared (`parentCausedRefusalSql`, per link), so a row
 * parked for a fault of its own (a 42501, a 22P02) stays parked. Called from markSynced and
 * markSyncedInsertOnly, so every landing re-arms whatever its drain, and before the
 * children's drains run in pushAllQueues, so the re-armed rows go up in the same cycle.
 */
async function rearmChildrenOf(db: Db, parent: QueueTable, ids: readonly string[]): Promise<void> {
  // CUL-2046 — REARM_LINKS, not PARENT_LINKS: a dose or a photo is never held for its
  // parent, but parks behind a refused one all the same.
  const links = REARM_LINKS.filter((l) => l.parent === parent);
  if (links.length === 0 || ids.length === 0) return;
  noteLanded(parent, ids);
  for (let i = 0; i < ids.length; i += MARK_SYNCED_CHUNK) {
    const chunk = ids.slice(i, i + MARK_SYNCED_CHUNK);
    const placeholders = chunk.map(() => '?').join(',');
    for (const link of links) {
      await db.runAsync(
        `UPDATE ${link.child} SET sync_attempts = 0, sync_error = NULL
          WHERE synced = 0 AND ${parentCausedRefusalSql(link)} AND ${link.column} IN (${placeholders})`,
        chunk,
      );
    }
  }
}

/**
 * CUL-2032 — the other-device half. Another phone of the household fixes a parent and it
 * lands; this phone's copy stays refused (hydration never rewrites a row at `synced = 0`),
 * so no local landing ever re-arms its children. When a pull shows the server holding a
 * parent this phone holds refused, its parked children get the same fresh try. Once per
 * server VERSION of that parent in this process: a pull re-reads the rows inside its
 * watermark overlap every cycle, and a child refused for a fault of its own would otherwise
 * be re-sent, and read as pending, on every pull (adversarial review pass 1, LOUD).
 */
const serverParentsRearmed = new Set<string>();

async function rearmChildrenOfServerParents(
  db: Db,
  parent: 'events' | 'vet_visits' | 'medications' | 'diet_trials',
  serverRows: readonly { id: string; updated_at: string }[],
): Promise<void> {
  const fresh = serverRows.filter((r) => !serverParentsRearmed.has(`${parent}:${r.id}:${r.updated_at}`));
  for (let i = 0; i < fresh.length; i += MARK_SYNCED_CHUNK) {
    const chunk = fresh.slice(i, i + MARK_SYNCED_CHUNK);
    const refused = await db.getAllAsync<{ id: string }>(
      `SELECT id FROM ${parent} WHERE synced = 0 AND sync_error IS NOT NULL
          AND id IN (${chunk.map(() => '?').join(',')})`,
      chunk.map((r) => r.id),
    );
    if (refused.length === 0) continue;
    const refusedIds = new Set(refused.map((r) => r.id));
    for (const r of chunk) if (refusedIds.has(r.id)) serverParentsRearmed.add(`${parent}:${r.id}:${r.updated_at}`);
    await rearmChildrenOf(db, parent, [...refusedIds]);
  }
}

/**
 * CUL-2032 — once per process, before the first push: children parked on a refusal their
 * parent explains, whose parent this phone now holds as landed. Two ways a row gets there:
 * parked by a build before CUL-2032, when only meals, weigh-ins and looks were re-armed (an
 * answer under a vomit parked then stays parked after its log landed); and any landing whose
 * re-arm missed a row this file did not foresee. A child refused for a fault of its own is
 * sent once more per app launch and parked again: the cost of never stranding one that could
 * land.
 */
let legacyChildrenRearmed = false;

async function rearmLegacyChildren(db: Db): Promise<void> {
  if (legacyChildrenRearmed) return;
  try {
    for (const link of REARM_LINKS) {
      await db.runAsync(
        `UPDATE ${link.child} SET sync_attempts = 0, sync_error = NULL
          WHERE synced = 0 AND ${parentCausedRefusalSql(link)}
            AND ${link.column} IN (SELECT id FROM ${link.parent} WHERE synced = 1)`,
      );
    }
    legacyChildrenRearmed = true;
  } catch (e) {
    // Never blocks the push; the next cycle tries again.
    console.warn('[sync] re-arming parked children failed (retrying next cycle):', e);
  }
}

/** Test seam: a fresh process, for the in-memory state above. */
export function __resetChildRearmStateForTests(): void {
  landingSeq = 0;
  landedAt.clear();
  serverParentsRearmed.clear();
  legacyChildrenRearmed = false;
}

async function pushRows<L extends { id: string; updated_at: string }>(
  db: Db,
  // LWW only: every batch writer in this file pushes a table an owner can rewrite,
  // and `updated_at` on L is what markSynced needs to prove the row did not change
  // under the push (CUL-691). The two insert-only queues have their own loops.
  table: LwwQueueTable,
  rows: L[],
  toRemote: (row: L) => RemoteUpsertRow,
  // CUL-1986 / CUL-2032 — the rows whose parent this phone holds refused (`childPushContext`).
  // A 23503 costs a row one attempt because "the parent has not landed yet"; behind a
  // refused parent that wait has no end, so the 23503 is final instead, and the row is
  // counted as needing the owner within one cycle rather than reading pending for 25. A
  // same-pet 23514 parks only while that parent is still refused (`recordRefusedParentFailure`).
  // Empty for a queue with no parent, which keeps the ordinary policy.
  childCtx: ChildPushContext | null = null,
  // CUL-2051 — send every batch TWICE, so the second send is the ON CONFLICT update and the
  // table's BEFORE UPDATE trigger stamps updated_at with server NOW. A fresh INSERT keeps the
  // phone's updated_at, and an incremental pull's floor is a server time (lib/hydration.ts
  // FR-3), so a row written offline and pushed later than the overlap sat below every other
  // phone's watermark for good. Only for a table whose rows are born and changed by this
  // push (meal_components); a row is marked synced only on the second send's answer.
  opts: { serverStamp?: boolean } = {},
  // Returns the ids that ACTUALLY LANDED server-side. Callers that order two
  // pushes against each other (syncPendingDietTrials) need this, not just "did it
  // throw" — "ordered" is only true if the second push can be held back when the
  // first did not land.
): Promise<Set<string>> {
  const send = async (payload: RemoteUpsertRow[]) => {
    const once = () => supabase.from(table).upsert(payload, { onConflict: 'id' }).select('id');
    if (!opts.serverStamp) return once();
    const first = await once();
    return first.error ? first : once();
  };
  const { data, error } = await send(rows.map(toRemote));

  if (error) {
    if (classifySyncFailure(error) === 'transient') {
      console.warn(`[sync] ${table} push failed (retrying next cycle):`, error.message);
      return new Set();
    }

    console.warn(
      `[sync] ${table} batch refused (${error.code}) — isolating ${rows.length} row(s) ` +
      'so one bad row cannot hold the rest of the queue',
    );
    const landed = new Set<string>();
    for (const row of rows) {
      const { data: one, error: rowError } = await send([toRemote(row)]);
      if (rowError) {
        await recordChildPushFailure(db, table, row, rowError, childCtx);
        continue;
      }
      if (!((one ?? []) as { id: string }[]).some((r) => r.id === row.id)) {
        console.warn(`[sync] ${table} row ${row.id} returned no id (RLS-blocked?) — left queued`);
        await recordPushFailure(db, table, row, RLS_FILTERED_ERROR);
        continue;
      }
      landed.add(row.id);
      // Marked per row rather than after the loop: `row` is in hand here, and the
      // guard needs the exact `updated_at` that was just pushed (CUL-691).
      await markSynced(db, table, [row]);
    }
    return landed;
  }

  const landed = new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
  const blocked = rows.filter((r) => !landed.has(r.id));
  if (blocked.length > 0) {
    // Success-with-0-rows: the write was silently filtered, so these are NOT
    // synced. Left queued rather than flagged — see (1) above.
    console.warn(
      `[sync] ${table}: ${blocked.length} row(s) returned no id (RLS-blocked?) — left queued`,
    );
    for (const row of blocked) {
      await recordPushFailure(db, table, row, RLS_FILTERED_ERROR);
    }
  }
  if (landed.size > 0) await markSynced(db, table, rows.filter((r) => landed.has(r.id)));
  return landed;
}

// Pull rows of a table from Supabase, paginating past the server's default
// 1,000-row cap. Without this, an account with a long history would hydrate an
// arbitrary, nondeterministic slice — partially restoring a new phone and
// FK-orphaning meals whose parent events fell outside the slice. Ordered by id
// (a stable, unique key) so pages don't skip or duplicate rows. RLS scopes the
// SELECT to the account, so no explicit pet filter is needed.
//
// FR-3: when `since` is given, the pull is INCREMENTAL — only rows whose
// watermark column is >= the stored high-water mark are fetched (delta), instead
// of the whole history every foreground. The bound is inclusive on purpose (see
// the boundary argument in lib/hydration.ts advanceWatermark). A null/absent
// `since` is the cold-start full pull.
const HYDRATE_PAGE = 1000;
async function fetchAllRows<T>(
  table: string,
  columns: string,
  since?: { column: string; value: string } | null,
): Promise<T[] | null> {
  const out: T[] = [];
  for (let from = 0; ; from += HYDRATE_PAGE) {
    let query = supabase
      .from(table)
      .select(columns)
      .order('id', { ascending: true })
      .range(from, from + HYDRATE_PAGE - 1);
    if (since) query = query.gte(since.column, since.value);
    const { data, error } = await query;
    // null = "couldn't read this table" (distinct from an empty []); the caller
    // skips the table this cycle and runHydrationStep moves on. A flaky page
    // mid-pagination discards the accumulated rows for this table — acceptable
    // because the next cycle re-pulls from the same watermark (self-healing); the
    // watermark is advanced only after a clean write, so a failed pull never
    // advances past rows it didn't land.
    if (error) { console.warn(`[hydrate] ${table} pull failed:`, error.message); return null; }
    const page = (data ?? []) as unknown as T[];
    out.push(...page);
    if (page.length < HYDRATE_PAGE) break;
  }
  return out;
}

// Pattern 6 for foods, in the shape presyncMedicationItems has for drugs: ensure
// every referenced food_items row exists server-side before a meals /
// feeding_arrangements / diet_trials / diet_trial_foods upsert references it, or
// the FK rejects the row and the queue retries forever. A meal can be logged — or
// a trial started — offline against a food captured offline, so the FK target may
// live only in the local cache. ignoreDuplicates so it never clobbers a richer
// server row (photo_paths / ai_extraction_*). Best-effort: a failure is logged,
// not thrown — the dependent upsert still tries and, if the food truly isn't
// there, fails its own FK check (23503, explicitly NON-terminal) and stays queued
// for the next cycle (Pattern 1).
//
// B-451: the four callers each used to inline this block. That drift risk was not
// hypothetical — B-351 had to add `proteins` carriage to every copy separately,
// and a copy that missed it would silently flatten an offline-captured food's
// protein set to the server's '{}' default. One definition now, so the next
// column added to food_items can only be added once.
async function presyncFoodItems(
  db: Db,
  userId: string,
  foodIds: string[],
  // Names the calling writer in the warn line — the only thing that differed
  // between the folded copies, and the bit that makes a log actionable.
  label: string,
): Promise<void> {
  if (foodIds.length === 0) return;
  const placeholders = foodIds.map(() => '?').join(',');
  const localFoods = await db.getAllAsync<{
    id: string; brand: string; product_name: string; format: string;
    food_type: string | null; primary_protein: string | null; proteins: string | null;
    is_novel_protein: number; is_grain_free: number; is_prescription: number;
  }>(
    `SELECT id, brand, product_name, format, food_type, primary_protein, proteins,
            is_novel_protein, is_grain_free, is_prescription
     FROM food_items_cache WHERE id IN (${placeholders})`,
    foodIds,
  );
  if (localFoods.length === 0) return;
  const { error } = await supabase.from('food_items').upsert(
    localFoods.map((f) => ({
      id: f.id, brand: f.brand, product_name: f.product_name, format: f.format,
      food_type: f.food_type, primary_protein: f.primary_protein,
      // B-351: carry the protein set up too, or a food captured offline would
      // land server-side with the '{}' default and silently drop the set until
      // some later write repaired it. NULL cache (unhydrated legacy) decodes to
      // [] — matching the server column's own default.
      proteins: proteinsFromCacheText(f.proteins),
      is_novel_protein: Boolean(f.is_novel_protein),
      is_grain_free: Boolean(f.is_grain_free),
      is_prescription: Boolean(f.is_prescription),
      created_by_user_id: userId,
    })),
    { onConflict: 'id', ignoreDuplicates: true },
  );
  if (error) {
    console.warn(`[sync] food_items pre-sync (${label}) failed:`, error.message);
  }
}

// ── ONE PUSH PER QUEUE AT A TIME (CUL-622) ───────────────────────────────────
//
// CUL-691 made the MARK version-guarded: a push marks the version it sent, so an
// edit that lands mid-flight leaves the row queued and the next pass re-sends it.
// That closes what the response DOES on return. It does not close what ORDER the
// requests arrive in, which is the variant CUL-622 names in one line — "#1's
// request simply lands after #2's" — and nothing serialized these pushes.
//
// Every write path fires one and forgets it (lib/simpleEvent.ts, lib/meals.ts,
// lib/weight.ts, lib/medicationDose.ts, lib/undoLog.ts, all three completion
// cards), and `syncCycleInFlight` guards only the FULL cycle — syncNow and
// flushPendingForSignOut — never these. So the ordinary completion-card flow puts
// two versions of one row on the wire at once:
//
//   t=0.0  insertSimpleEvent writes the event and fires syncPendingEvents();
//          push A reads the row (updated_at = T0) and sends it.
//   t=2.0  the owner taps "Change time" on the card — which lives 5000ms and is
//          designed to be used in exactly those seconds. updateEvent stamps
//          updated_at = T2 and sets synced = 0, then fires syncPendingEvents().
//   t=2.1  push B reads the row and sends T2, while A is still in the air.
//
// Whichever request reaches Postgres LAST decides what the server holds, and
// nothing about issue order decides arrival order — A is still in flight
// precisely because the network is being slow to it. If A lands last the server
// keeps the pre-correction `occurred_at`, and every guard downstream reads clean:
// B's mark is legitimate (the local row really is T2, which is really what B
// sent), so the row goes synced = 1 and nothing ever re-queues it.
//
// THE SECOND HALF IS WHY THIS IS A CORRECTION THE OWNER LOSES rather than a
// server that merely lags. `set_updated_at()` (migration 001) is a BEFORE UPDATE
// trigger setting `NEW.updated_at = NOW()`, so A's conflict-update re-stamps the
// stale server row with the SERVER's clock — later than the local corrected row's
// T2. Hydration's LWW is `remoteT > localT` over rows at synced = 1, which is
// exactly the state above, so the next hydrateFromCloud writes the pre-correction
// time back over the correction ON THE DEVICE. The phone and the vet report then
// agree, on the number the owner corrected.
//
// hydration.ts's header names a server-time-LWW failure mode as an ACCEPTED v1
// design, and this is not that one: that ruling is about two devices editing one
// row while offline, where the app genuinely cannot know which edit came first.
// Here it is one device, one owner, one correction — and the send order is
// entirely ours to decide.
//
// So a queue drains ONE AT A TIME. A caller arriving while a drain is in flight
// gets a TRAILING run rather than the active one: the active run may already have
// read the queue before that caller's write, so handing it back would be a promise
// that resolves without ever having sent the row it was called for. At most one
// trailing run is scheduled — it reads the queue when it STARTS, so it subsumes
// every caller that arrived while the active run was working — and its slot is
// released the moment it starts rather than when it finishes, so a write landing
// after its queue read still gets a run of its own instead of joining one that
// cannot see it.
//
// KEYED BY TABLE, from the same union the push registry uses, because each drain
// owns exactly one LWW queue; the insert-only sibling a drain also writes
// (vet_visit_attachments) has no version to lose. ensureEventAttachmentsSynced is
// deliberately NOT wrapped: it is not a queue drain — it targets one event by id —
// and event_attachments is one of the two INSERT_ONLY_QUEUE_TABLES, whose rows
// cannot change under a push at all.
//
// WHAT THIS DOES NOT CLOSE, stated rather than left to be discovered: reordering
// from outside this runtime. Two devices cannot produce it on one row (a hydrated
// row is synced = 1 and never queued), so that residual is the accepted two-device
// model above rather than this defect. The belt-and-braces form — a server-side
// guard refusing an update whose `updated_at` is older than the stored one — is the
// other half of CUL-733, and it is a migration across eleven tables plus a revision
// of a ratified design, so it ships in its own PR.
//
// ── THE OBJECTION THIS HAD TO ANSWER ─────────────────────────────────────────
//
// CUL-691 considered serialising and deliberately did not take it, for a reason
// recorded on CUL-733: "a hung request with no timeout would block every push
// behind it, which is a new failure mode on the health-write path." That is right.
// supabase-js sets no request timeout, so an unbounded wait would let one stalled
// upsert hold its queue for the life of the process — and the correction the owner
// just made would then never go up at all, which is worse than the race it
// replaces.
//
// So the wait is BOUNDED: a trailing run waits for the active one or for
// QUEUE_PUSH_WAIT_CEILING_MS, whichever comes first, and then goes regardless. What
// makes that safe is where it degrades TO — a queue stalled past the ceiling falls
// back to exactly the concurrent behaviour it had before this change, so the worst
// case is the old failure mode rather than a new one.
//
// WHERE THE CEILING IS THE ORDINARY PATH, NOT THE FALLBACK. It is tempting to
// justify 15s off the completion card's 5000ms life, and that is the wrong measure:
// the card's life is the OWNER's window, and the ceiling is compared against the
// DRAIN's duration. On the row-only queues those are worlds apart. On three they
// are not — `drainEventAttachmentsQueue` and `drainVetDocumentsQueue` each walk up
// to 20 compress-then-upload round trips, and pushRows' isolation pass fires up to
// 100 sequential single-row requests after any batch refusal — so on a mediocre
// link the ceiling fires routinely there and those queues spend the rest of that
// run unserialized. On event_attachments that costs nothing (insert-only, no
// version to lose); on vet_documents, an LWW queue where a rename or a soft delete
// during a long upload is exactly this defect's shape, the protection is genuinely
// thinner than on the rest. Still never worse than pre-fix, which is why it ships —
// but the honest statement is "strong on the row queues, partial on the object
// queues", not "safe everywhere". Bounding the REQUEST rather than the wait is what
// would make it uniform (supabase-js sets no timeout, so nothing today can): CUL-743.
//
// AND IT IS NOT FREE ON THE READ SIDE. A caller that awaits a whole cycle now waits
// on pushes it is not making: flushPendingForSignOut walks 12 queues behind a
// spinner with no timeout of its own (app/settings.tsx), and flushBeforeReport and
// the analyze-* triggers await a queue each. Pre-fix they started their own
// concurrent drain immediately. Waiting for a run that is genuinely working is
// correct — it is the same work — so the added cost is one ceiling per HUNG queue,
// not per queue. (adversarial-reviewer, CUL-622.)
//
// Never DROPPING the trailing run is the other half of that argument, and CUL-733
// names it: a drop-on-busy lock would leave the write waiting for the next
// foreground, and on this path the write is a tombstone or a corrected symptom time.
//
// The ceiling is also why the in-flight slot is cleared by IDENTITY below. Once a
// run can start while an older one is still outstanding, the stale run's completion
// must not delete the newer run's slot.

/**
 * How long a trailing run waits for the active one before going anyway. Bounds the
 * lock against a request that never settles — see the objection above.
 */
export const QUEUE_PUSH_WAIT_CEILING_MS = 15_000;

const queuePushInFlight = new Map<QueueTable, Promise<void>>();
const queuePushTrailing = new Map<QueueTable, Promise<void>>();

// Resolve when the active run settles, or when the ceiling expires — whichever is
// first. A failed drain resolves it too: the caller waiting behind still has an
// unsent write, and the active run's error is not theirs (their own run's failure
// does reach them, through the promise serializeQueuePush returns).
function settledOrCeiling(active: Promise<void>): Promise<void> {
  return new Promise<void>((resolve) => {
    const ceiling = setTimeout(resolve, QUEUE_PUSH_WAIT_CEILING_MS);
    active.catch(() => {}).then(() => {
      clearTimeout(ceiling);
      resolve();
    });
  });
}

function serializeQueuePush(queue: QueueTable, drain: () => Promise<void>): Promise<void> {
  // THE TRAILING SLOT IS CHECKED FIRST, and the order is load-bearing rather than
  // stylistic. The active run's `.finally` clears the in-flight slot, but the
  // trailing run does not start until a few microtask jobs later (through
  // settledOrCeiling's chain) — so there is a window where the in-flight slot is
  // already empty and a trailing run is still pending. Looking at the in-flight
  // slot first, a caller landing in that window sees nothing, starts its own run,
  // and the pending trailing run then starts beside it: two concurrent drains on
  // one queue, which is the whole defect back again.
  //
  // Joining the pending trailing run instead is always safe, by construction: a
  // trailing run that has not started has not read the queue, so it cannot miss a
  // write the caller just made. (adversarial-reviewer, CUL-622 — reproduced on
  // unmutated source with `a.then(() => syncPendingEvents())`, three upserts where
  // the serializer permits two. The window is microtask-only, so no tap or timer
  // can land in it and nothing in today's call graph does; every same-queue call
  // is a fresh entry and every `.then` chain crosses queues. One ordinary-looking
  // future line re-opens it, which is why it is closed here rather than noted.)
  const waiting = queuePushTrailing.get(queue);
  if (waiting) return waiting;

  const active = queuePushInFlight.get(queue);
  if (!active) return startDrain(queue, drain);

  const trailing = settledOrCeiling(active).then(() => {
    queuePushTrailing.delete(queue);
    // startDrain, NOT serializeQueuePush. Recursing here reads as the tidier shape
    // and silently defeats the ceiling: past it the slot is still held by the run
    // that never settled, so the recursive call would take this same branch and
    // schedule another wait — a chain that only ever ends when the hung request
    // does, which is the unbounded wait the ceiling exists to refuse. It looks
    // correct because it IS correct on the ordinary path, where the slot has just
    // been cleared by the run that settled.
    return startDrain(queue, drain);
  });
  queuePushTrailing.set(queue, trailing);
  return trailing;
}

// Start a drain and claim the queue's slot. Called synchronously, so the drain's own
// getSession() starts exactly when it did before this wrapper existed.
function startDrain(queue: QueueTable, drain: () => Promise<void>): Promise<void> {
  const run = drain().finally(() => {
    // Identity-checked, not a bare delete: past the ceiling a newer run owns the
    // slot while this one is still outstanding, and clearing it then would let a
    // third caller start beside the run that is genuinely active.
    if (queuePushInFlight.get(queue) === run) queuePushInFlight.delete(queue);
  });
  queuePushInFlight.set(queue, run);
  return run;
}

export function syncPendingMeals(): Promise<void> {
  return serializeQueuePush('meals', drainMealsQueue);
}

/**
 * CUL-2846: before a push, owe each pet a Signal rebuild unless one is owed already (a kept
 * token stays settleable by the rebuild that captured it). The write that queued the row armed
 * one, but its marker is written a moment after the row; this closes the window where an app
 * kill between the two leaves a landed row nobody owes a rebuild for. Best effort: a failure
 * leaves the time checks as the backstop.
 */
async function oweSignalBeforePush(petIds: readonly string[], table: string): Promise<string[]> {
  try {
    return await markSignalUnseenIfAbsent(petIds);
  } catch (e) {
    console.warn(`[sync] could not record the owed Signal rebuild before the ${table} push:`, e);
    return [];
  }
}

/**
 * CUL-2846 pass 1 (B3): rows that landed for a pet nothing had armed a rebuild for (the write's
 * own mark was lost to a kill, so `oweSignalBeforePush` owed it here). Nudge Home to re-read, so
 * its backstop finds the debt now rather than at the next focus.
 */
function nudgeSignalForNewlyOwed(newlyOwed: readonly string[], landedPets: readonly string[]): void {
  if (newlyOwed.some((p) => landedPets.includes(p))) useSyncStore.getState().bumpSignalTick();
}

async function drainMealsQueue(): Promise<void> {
  // Ensure the JWT is fresh before writing. getSession() triggers a refresh
  // if the access token has expired, and returns null if the session is gone.
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const db = getDb();

  // A meal never goes up ahead of its PARENT event (`parentLandedSql`). The meal→event FK
  // is enforced server-side, so a meal that flushes ahead of its event fails with 23503
  // ("Key is not present in table events"). The unsynced callers (insertMeal, signal
  // regen, completion-card edits) aren't serialised, so a meal can otherwise out-race its
  // own event; the gate makes the order safe by construction, and a meal simply waits for
  // the next cycle, after its event syncs. (B-027 FK-ordering class.)
  //
  // A REFUSED event holds nothing (CUL-1986). This gate used to be `e.synced = 1`, which a
  // refused event never reaches, so a meal re-rated to refused (an intake signal) stayed
  // on this phone for good even when the log's earlier version was on the server and the
  // rating would land. It now goes up and takes its own answer (`childPushContext`).
  const mark = landingMark();
  const unsyncedMeals = await db.getAllAsync<{
    id: string;
    event_id: string;
    pet_id: string;
    food_item_id: string | null;
    quantity: string;
    is_full_portion: number | null;
    notes: string | null;
    created_at: string;
    updated_at: string;
    intake_rating: string | null;
    logged_via: string;
    component_count: number | null;
  }>(
    `SELECT * FROM meals WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
        AND ${parentLandedSql('meals')}
      LIMIT 100`,
  );

  // Mixed meals row 2 (CUL-2051): a bowl's components go up after its meal, in this same
  // drain, so they run even when no meal is pending (a ratio edit writes components only).
  if (unsyncedMeals.length === 0) {
    await drainMealComponents(db, session.user.id);
    return;
  }

  // Ensure every referenced food item exists in Supabase before syncing meals.
  // The local best-effort insert at food-creation time may have failed — this
  // guarantees the FK constraint won't reject the meal upsert.
  const foodIds = [...new Set(unsyncedMeals.map((m) => m.food_item_id).filter(Boolean))] as string[];
  await presyncFoodItems(db, session.user.id, foodIds, 'meals');

  const childCtx = await childPushContext(db, 'meals', unsyncedMeals, mark);
  const mealsNewlyOwed = await oweSignalBeforePush(unsyncedMeals.map((m) => m.pet_id), 'meals');
  const landedMeals = await pushRows(db, 'meals', unsyncedMeals, (m) => ({
    id: m.id,
    event_id: m.event_id,
    pet_id: m.pet_id,
    food_item_id: m.food_item_id,
    quantity: m.quantity,
    is_full_portion: m.is_full_portion === null ? null : Boolean(m.is_full_portion),
    notes: m.notes,
    created_at: m.created_at,
    // B-055 — send the client updated_at. The set_updated_at trigger rewrites
    // it to server-NOW on the conflict-update branch (server-time LWW, FR-5),
    // so this value is authoritative only for a brand-new INSERT; either way
    // the row lands with a usable updated_at for the next device to compare.
    updated_at: m.updated_at,
    intake_rating: m.intake_rating,
    // B-289 — capture-surface provenance; 'app' for every pre-W3 row via the
    // local default, the record's own value for inbox-ingested rows.
    logged_via: m.logged_via ?? 'app',
    // Migration 105: NULL = one food, 2+ = a mix (whose food_item_id is NULL, T2).
    component_count: m.component_count ?? null,
  }), childCtx);
  const mealIds = new Set(landedMeals);
  nudgeSignalForNewlyOwed(mealsNewlyOwed, unsyncedMeals.filter((m) => mealIds.has(m.id)).map((m) => m.pet_id));

  await drainMealComponents(db, session.user.id);
}

/**
 * The foods in a mixed bowl (Mixed meals row 2, CUL-2051; spec §3). Called only from
 * drainMealsQueue, after the meals push, so the order is events → meals → components and
 * the queue shares the meals slot (one drain at a time, C-24). A row waits until its event
 * and its meal row have landed (`mealComponentsLandedSql`). The set is replace-whole-set:
 * a write tombstones the old rows and inserts a new generation, so every push here is
 * either a fresh insert or a tombstone, and a re-push of a live row changes nothing the
 * read rule looks at (its generation lives in its id, lib/mealComposition.ts). Sent with
 * `serverStamp`, so every row carries the server's time once it lands (pushRows says why).
 */
async function drainMealComponents(db: Db, userId: string): Promise<void> {
  const mark = landingMark();
  const unsynced = await db.getAllAsync<{
    id: string; pet_id: string; event_id: string; position: number;
    food_item_id: string | null; food_label: string; share: number | null; share_source: string;
    amount_value: number | null; amount_unit: string | null;
    updated_at: string; deleted_at: string | null;
  }>(mealComponentsPushQueueSql());
  if (unsynced.length === 0) return;

  // Pattern 6: a component can name a food captured offline, which the FK would refuse.
  const foodIds = [...new Set(unsynced.map((c) => c.food_item_id).filter(Boolean))] as string[];
  await presyncFoodItems(db, userId, foodIds, 'meal components');

  const childCtx = await childPushContext(db, 'meal_components', unsynced, mark);
  await pushRows(db, 'meal_components', unsynced, (c) => ({
    id: c.id,
    pet_id: c.pet_id,
    event_id: c.event_id,
    position: c.position,
    food_item_id: c.food_item_id,
    food_label: c.food_label,
    share: c.share,
    share_source: c.share_source,
    amount_value: c.amount_value,
    amount_unit: c.amount_unit,
    // created_at is the server's (105 grants no client write to it).
    updated_at: c.updated_at,
    deleted_at: c.deleted_at,
  }), childCtx, { serverStamp: true });
}

// Flush unsynced weight-check children to Supabase (B-186). Mirrors syncPendingMeals
// exactly: a weight row never goes up while its PARENT event is still waiting to land
// (`parentLandedSql`), because the weight_checks→events FK is enforced server-side
// and a child that flushes ahead of its event fails with 23503; a REFUSED event holds
// nothing (CUL-1986), as the meals drain says. The unsynced
// callers (insertWeightCheck) aren't serialised against the event push, so gating
// on the parent here makes the order safe by construction — a weight row simply
// waits for the next cycle, after its event syncs. No food_items pre-sync (a weight
// check references no global catalog row); the only FK is to the parent event.
export function syncPendingWeightChecks(): Promise<void> {
  return serializeQueuePush('weight_checks', drainWeightChecksQueue);
}

async function drainWeightChecksQueue(): Promise<void> {
  // Ensure the JWT is fresh before writing (Pattern 4).
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const db = getDb();

  const mark = landingMark();
  const unsynced = await db.getAllAsync<{
    id: string;
    event_id: string;
    pet_id: string;
    weight_kg: number;
    notes: string | null;
    source: string;
    source_basis: string;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT * FROM weight_checks WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
        AND ${parentLandedSql('weight_checks')}
      LIMIT 100`,
  );

  if (unsynced.length === 0) return;

  const childCtx = await childPushContext(db, 'weight_checks', unsynced, mark);
  const landed = await pushRows(db, 'weight_checks', unsynced, (w) => ({
    id: w.id,
    event_id: w.event_id,
    pet_id: w.pet_id,
    weight_kg: w.weight_kg,
    notes: w.notes,
    // Migration 081. Sent every time, so the server never labels a current build's
    // reading by its default ('legacy' is for builds that do not know the column).
    source: w.source,
    source_basis: w.source_basis,
    created_at: w.created_at,
    // B-055 — send the client updated_at. The set_updated_at trigger rewrites
    // it to server-NOW on the conflict-update branch (server-time LWW), so this
    // value is authoritative only for a brand-new INSERT; either way the row
    // lands with a usable updated_at for the next device to compare.
    updated_at: w.updated_at,
  }), childCtx);

  // CUL-293 — reconcile the denormalized pets.weight_kg snapshot for each pet whose
  // reading just landed. The inline snapshot write at log/edit time (lib/weightLog.ts and
  // lib/weight.ts updateWeightCheck) is best-effort and is silently SKIPPED offline —
  // the direct pets update simply fails and is only console.warn'd, so the server
  // snapshot drifts from the reliably-synced weight_checks and never self-corrects.
  // This is the retry path: syncPendingWeightChecks runs on foreground + reconnect, so
  // once a reading syncs, its pet's snapshot is brought current here too. Only pets
  // whose weight row actually LANDED are reconciled — never one still queued.
  const landedPetIds = [...new Set(unsynced.filter((w) => landed.has(w.id)).map((w) => w.pet_id))];
  for (const petId of landedPetIds) {
    await reconcilePetWeightSnapshot(petId);
  }
}

/**
 * Flush unsynced look children to Supabase (CUL-868). Mirrors syncPendingWeightChecks
 * exactly, and the parent gate is stronger here than a bare FK: `trg_looks_same_pet`
 * (migration 064) reads the parent row and requires it to exist, to belong to the same
 * pet, and to BE a `check_in` — so a child that flushes ahead of its event is not just
 * an FK violation, it is refused as a check_violation (23514) that the row can never
 * recover from on its own. Gating on the parent (`parentLandedSql`) makes the order safe
 * by construction: a look simply waits for the next cycle, after its event lands.
 *
 * 23514 is already in TERMINAL_SYNC_ERROR_CODES, which is the right policy for this
 * table and is why nothing is added here: with the parent gate in place, a
 * check_violation from `looks` means a genuinely malformed row (a forged pet_id, a
 * local_day two days from its parent) — a permanent, client-side fault, not something
 * to retry into. Verified against lib/syncQueue.ts rather than assumed.
 *
 * Behind a REFUSED check_in the look goes up too (CUL-1986; it used to wait on
 * `e.synced = 1`, which a refused event never reaches). It lands when the check_in's
 * earlier version is on the server; when the server has never seen the check_in, the
 * same 23514 quarantines it on the first try, and it is counted as needing the owner.
 * When the check_in is fixed and lands, the look gets a fresh try
 * (`rearmChildrenOf`).
 */
export function syncPendingLooks(): Promise<void> {
  return serializeQueuePush('looks', drainLooksQueue);
}

/**
 * Push the owner's answers to "Has she eaten?" (Engines v3 PR-30q, CUL-1724; migration 097).
 *
 * PARENT-GATED (`parentLandedSql`): 097's same-pet guard runs before the foreign key, so an
 * answer under a vomit still on this phone would be refused with a TERMINAL 23514 and
 * quarantined. The row waits for its vomit, which `pushAllQueues` pushes first.
 *
 * created_at is never sent: 097 grants INSERT and UPDATE on every column but it, so the
 * server stamps it. updated_at is sent for a fresh insert's benefit; set_updated_at
 * rewrites it to server-NOW on an update (B-055), and markSynced compares the local value
 * the push read (C-23).
 */
export function syncPendingIntakeChecks(): Promise<void> {
  return serializeQueuePush('intake_checks', drainIntakeChecksQueue);
}

async function drainIntakeChecksQueue(): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const db = getDb();
  const mark = landingMark();
  const unsynced = await db.getAllAsync<{
    id: string; pet_id: string; event_id: string; since: string; form: string; answer: string;
    answered_at: string; updated_at: string; deleted_at: string | null;
  }>(
    `SELECT * FROM intake_checks WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
        AND ${parentLandedSql('intake_checks')}
      LIMIT 100`,
  );
  if (unsynced.length === 0) return;
  const childCtx = await childPushContext(db, 'intake_checks', unsynced, mark);
  await pushRows(db, 'intake_checks', unsynced, (r) => ({
    id: r.id,
    pet_id: r.pet_id,
    event_id: r.event_id,
    since: r.since,
    form: r.form,
    answer: r.answer,
    answered_at: r.answered_at,
    updated_at: r.updated_at,
    deleted_at: r.deleted_at,
  }), childCtx);
}

async function drainLooksQueue(): Promise<void> {
  // Ensure the JWT is fresh before writing (Pattern 4).
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const db = getDb();

  const mark = landingMark();
  const unsynced = await db.getAllAsync<{
    id: string;
    event_id: string;
    pet_id: string;
    outcome: string;
    local_day: string;
    words: string | null;
    vocab_version: number;
    notes: string | null;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT * FROM looks WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
        AND ${parentLandedSql('looks')}
      LIMIT 100`,
  );

  if (unsynced.length === 0) return;

  const childCtx = await childPushContext(db, 'looks', unsynced, mark);
  await pushRows(db, 'looks', unsynced, (l) => ({
    id: l.id,
    event_id: l.event_id,
    pet_id: l.pet_id,
    outcome: l.outcome,
    local_day: l.local_day,
    // TEXT[] server-side, a JSON-array string locally — decoded through the one
    // codec that knows the encoding (lib/lookWordsCodec.ts), never JSON.parse here.
    words: wordsFromLocalText(l.words),
    vocab_version: l.vocab_version,
    // The owner's own words. It leaves the device for her account's row and nowhere
    // else: no log line, no telemetry, no model (§9 rule 1 — and
    // guards/lookNotes.test.ts pins the server side of that).
    notes: l.notes,
    created_at: l.created_at,
    // B-055 — send the client updated_at. The set_updated_at trigger rewrites it to
    // server-NOW on the conflict-update branch, so this value is authoritative only
    // for a brand-new INSERT; either way the row lands with a usable updated_at for
    // the next device to compare.
    updated_at: l.updated_at,
  }), childCtx);
}

// ── Links PR-02 (CUL-3180): the clips and links on a log ─────────────────────────

/**
 * Push the clips and links on a log (spec docs/nyx-links-requirements.md §7.2; migration 132).
 *
 * PARENT-GATED (`parentLandedSql`): 132's guard reads the log first and answers an unseen
 * one with a TERMINAL 23514, so a link added to a log saved offline waits for the log.
 *
 * SORTED BY event_id (CUL-3180, from PR-01): 132's INSERT arm locks each log FOR SHARE, so
 * two requests writing links on several logs in opposite orders can deadlock (40P01). One
 * side rolls back whole and its retry lands, but a fixed order keeps it from happening.
 *
 * THE PAYLOAD NAMES ITS COLUMNS. Never `local_uri` or `thumb_local_uri`: a phone clip's file
 * stays on the phone (D-V1, T-11), and its row travels as a marker. Never `created_at`: 132
 * grants it to no client, and the server stamps it. `updated_at` is sent for the row's own
 * version (C-23); 132 re-stamps it with the server's time on INSERT and UPDATE (GAP-25), so
 * no second send is needed for another phone's watermark to see it.
 *
 * A REFUSED ROW is settled by adopting the server's row (spec §7.2): when the server already
 * holds this id, its version is written here and the row is marked synced, so a phone never
 * keeps a quarantined copy of a row the server answered for. When the server holds nothing,
 * the refusal stays where the ordinary policy put it (counted as needing the owner); adopting
 * an absence would remove the owner's link without a word.
 *
 * Nothing here reads the `links` flag (GAP-16): the table is pushed, pulled, wiped and
 * tombstoned whatever it says.
 */
export function syncPendingEventLinks(): Promise<void> {
  return serializeQueuePush('event_links', drainEventLinksQueue);
}

interface LocalEventLink {
  id: string; event_id: string; pet_id: string; source: string;
  url: string | null; title: string | null; label: string | null; site_name: string | null;
  kind: string | null; preview_status: string | null; duration_s: number | null;
  device_kind: string | null; holder_id: string | null;
  updated_at: string; deleted_at: string | null;
}

/** The push payload. Exported so a test pins what leaves the phone. */
export function eventLinkRowToRemote(r: LocalEventLink): RemoteUpsertRow {
  const removed = r.deleted_at !== null;
  return {
    id: r.id,
    event_id: r.event_id,
    pet_id: r.pet_id,
    source: r.source,
    // A removal travels already empty (T-13), whatever the row still says; the server
    // empties it again (D-L4). A phone clip never sends an address (T-11).
    url: removed || r.source !== 'link' ? null : r.url,
    title: removed || r.source !== 'link' ? null : r.title,
    label: removed ? null : r.label,
    site_name: removed || r.source !== 'link' ? null : r.site_name,
    kind: r.kind,
    preview_status: r.source !== 'link' ? null : r.preview_status,
    duration_s: r.source === 'device' ? r.duration_s : null,
    device_kind: r.source === 'device' ? r.device_kind : null,
    holder_id: removed || r.source !== 'device' ? null : r.holder_id,
    updated_at: r.updated_at,
    deleted_at: r.deleted_at,
  };
}

/** The columns a pull reads and an adoption writes. EXPLICIT, never `*`. */
const EVENT_LINK_REMOTE_COLUMNS =
  'id, event_id, pet_id, source, url, title, label, site_name, kind, preview_status, duration_s, device_kind, holder_id, created_at, updated_at, deleted_at';

interface RemoteEventLink extends LocalEventLink {
  created_at: string;
}

async function drainEventLinksQueue(): Promise<void> {
  const epoch = currentSignOutEpoch();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const db = getDb();
  const mark = landingMark();
  const unsynced = await db.getAllAsync<LocalEventLink>(eventLinksPushQueueSql());
  if (unsynced.length === 0) return;
  const childCtx = await childPushContext(db, 'event_links', unsynced, mark);
  // FR-9: a sign-out since the read means these rows are the last account's. The server would
  // refuse them under the next account's JWT, but their addresses must not travel at all.
  if (currentSignOutEpoch() !== epoch) return;
  await pushRows(db, 'event_links', unsynced, eventLinkRowToRemote, childCtx);
  await adoptRefusedEventLinks(db, unsynced, epoch);
}

/**
 * Spec §7.2: a push the server refuses is settled by adopting the server's row. Only rows
 * this drain sent and the policy parked (`sync_error` set) are asked about, and each is
 * written back only while it is still the version that was sent (C-23): an edit typed in
 * the gap is a new change and goes on the next cycle. Best-effort: a failed read leaves the
 * rows parked, as before.
 */
/**
 * Which parked rows adoption may settle (code review, CUL-3180). Only a TERMINAL refusal:
 * a row parked after its retry budget ran out was refused for a reason that may pass on a
 * later build, and stays parked. And never a local REMOVAL: adopting the server's live copy
 * over it would bring a removed address back onto the phone, marked sent, with no word.
 * Such a row stays parked and counted as stuck, which is the loud direction.
 */
const ADOPTABLE_LINK_SQL = `synced = 0 AND deleted_at IS NULL AND sync_error IS NOT NULL
  AND sync_error NOT LIKE '%unsent after%'
  AND (${TERMINAL_SYNC_ERROR_CODES.map((c) => `sync_error LIKE '${c}:%'`).join(' OR ')})`;

async function adoptRefusedEventLinks(db: Db, sent: readonly LocalEventLink[], epoch: number): Promise<void> {
  const ids = sent.map((r) => r.id);
  const parked = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM event_links
      WHERE ${ADOPTABLE_LINK_SQL} AND id IN (${ids.map(() => '?').join(',')})`,
    ids,
  );
  if (parked.length === 0) return;
  const sentVersion = new Map(sent.map((r) => [r.id, r.updated_at]));
  const { data, error } = await supabase
    .from('event_links')
    .select(EVENT_LINK_REMOTE_COLUMNS)
    .in('id', parked.map((p) => p.id));
  if (error) {
    console.warn('[sync] event_links: could not read the refused rows back (left parked):', error.message);
    return;
  }
  for (const r of (data ?? []) as unknown as RemoteEventLink[]) {
    if (currentSignOutEpoch() !== epoch) return; // FR-9: never write into a wiped store
    const version = sentVersion.get(r.id);
    if (version === undefined) continue;
    await db.runAsync(
      `UPDATE event_links
          SET url = ?, title = ?, label = ?, site_name = ?, kind = ?, preview_status = ?,
              duration_s = ?, device_kind = ?, holder_id = ?, updated_at = ?,
              deleted_at = ?, synced = 1, sync_attempts = 0, sync_error = NULL
        WHERE id = ? AND ${ADOPTABLE_LINK_SQL} AND updated_at IS ?`,
      [r.url, r.title, r.label, r.site_name, r.kind, r.preview_status, r.duration_s,
       r.device_kind, r.holder_id, r.updated_at, r.deleted_at, r.id, version],
    );
    console.warn(`[sync] event_links ${r.id} refused; took the server's row`);
  }
}

// Re-point the server-side pets.weight_kg snapshot at a pet's LATEST reading (by
// occurred_at, soft-delete filtered) from the local mirror. The snapshot is a
// denormalized convenience the profile header + weight pre-fill read; the source of
// truth is weight_checks (which sync), and no server consumer treats pets.weight_kg as
// a weigh-in (generate-report reads weight_checks and calls this column "the onboarding
// snapshot"). Best-effort by contract: a failure is logged and swallowed so a snapshot
// write can never block or throw into the sync loop, exactly like the inline writes it
// backstops (CUL-293).
//
// The latest-reading read shares lib/weight.ts getLatestWeightKg's SQL via the I/O-free
// LATEST_WEIGHT_KG_QUERY leaf module — imported by both sides rather than duplicated,
// which is what lets sync.ts reuse it without the weight → sync import cycle.
//
// PRECONDITION: the caller owns the Pattern 4 session-freshness check. Both callers —
// syncPendingWeightChecks (a landed reading, CUL-293) and syncPendingEvents (a landed
// weight_check TOMBSTONE, CUL-641) — call getSession() and bail on null before their
// reconcile loop, and this write rides that same authed client. A future caller must do
// the same (a session-less write would RLS-fail to 0 rows anyway). Exported for unit test.
export async function reconcilePetWeightSnapshot(petId: string): Promise<void> {
  try {
    const db = getDb();
    const latest = await db.getFirstAsync<{ weight_kg: number }>(LATEST_WEIGHT_KG_QUERY, [petId]);
    if (latest?.weight_kg == null) return;
    const { error } = await supabase.from('pets').update({ weight_kg: latest.weight_kg }).eq('id', petId);
    if (error) console.warn('[sync] pets.weight_kg snapshot reconcile failed:', error.message);
  } catch (e) {
    console.warn('[sync] pets.weight_kg snapshot reconcile error:', e);
  }
}

// Flush unsynced local events to Supabase.
// Called on app foreground and reconnect. Last-write-wins on updated_at.
export function syncPendingEvents(): Promise<void> {
  return serializeQueuePush('events', drainEventsQueue);
}

async function drainEventsQueue(): Promise<void> {
  // Ensure the JWT is fresh before writing. getSession() triggers a refresh
  // if the access token has expired, and returns null if the session is gone.
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const db = getDb();

  const unsyncedEvents = await db.getAllAsync<{
    id: string;
    pet_id: string;
    event_type: string;
    occurred_at: string;
    severity: number | null;
    notes: string | null;
    source: string;
    occurred_at_source: string;
    occurred_at_confidence: string | null;
    occurred_at_earliest: string | null;
    occurred_at_latest: string | null;
    deleted_at: string | null;
    created_at: string;
    updated_at: string;
    logged_via: string;
  }>(`SELECT * FROM events WHERE synced = 0 AND ${NOT_QUARANTINED_SQL} LIMIT 100`);

  if (unsyncedEvents.length === 0) return;

  const eventsNewlyOwed = await oweSignalBeforePush(unsyncedEvents.map((e) => e.pet_id), 'events');
  const landedEvents = await pushRows(db, 'events', unsyncedEvents, (e) => ({
    id: e.id,
    pet_id: e.pet_id,
    event_type: e.event_type,
    occurred_at: e.occurred_at,
    severity: e.severity,
    notes: e.notes,
    source: e.source,
    occurred_at_source: e.occurred_at_source ?? 'manual',
    // B-010 — NULL when unset (legacy rows / pre-confidence inserts).
    occurred_at_confidence: e.occurred_at_confidence ?? null,
    occurred_at_earliest: e.occurred_at_earliest ?? null,
    occurred_at_latest: e.occurred_at_latest ?? null,
    deleted_at: e.deleted_at,
    created_at: e.created_at,
    updated_at: e.updated_at,
    // B-289 — capture-surface provenance (see the meals payload note).
    logged_via: e.logged_via ?? 'app',
  }));
  const eventIds = new Set(landedEvents);
  nudgeSignalForNewlyOwed(eventsNewlyOwed, unsyncedEvents.filter((e) => eventIds.has(e.id)).map((e) => e.pet_id));

  // CUL-1986 / CUL-2032 — a log that lands gives its parked children a fresh try: markSynced
  // re-arms them (`rearmChildrenOf`), before the children's drains run in pushAllQueues.

  // CUL-641 — the RETRY half of the delete-side snapshot reconcile, and the exact
  // mirror of the CUL-293 loop in syncPendingWeightChecks above. Removing a weigh-in
  // re-points pets.weight_kg through a direct write (lib/weight.ts
  // reconcileWeightSnapshotAfterDelete), which is best-effort and simply does not
  // land offline — the on-device store is patched either way, so the owner sees the
  // right number immediately, but the SERVER snapshot would stay on the deleted
  // reading until some later weigh-in happened to re-point it. Once a weight_check
  // TOMBSTONE lands, bring that pet's snapshot current.
  //
  // It carries the SAME identity gate the client applied, and that is the whole point
  // rather than a detail. The first version of this loop called
  // `reconcilePetWeightSnapshot`, which re-points at the latest remaining reading
  // UNCONDITIONALLY — so a delete of an unrelated older reading destroyed an
  // owner-typed Edit-profile weight on the server, one line after the client's gate had
  // correctly refused to touch it. The rule was enforced in one layer and skipped in
  // the seam, which is the same shape as the defect this whole issue is about: a
  // side-effect that exists on one path and not the one beside it.
  //
  // KNOWN LIMIT, stated rather than implied: this reconciles to a remaining reading or
  // to nothing. It cannot restore a DISPLACED value, because only the delete site ever
  // knew it — so where no reading remains, this CLEARS the server snapshot rather than
  // putting the displaced number back. CUL-694 is where restoring it exactly lives.
  //
  // WHAT TRIGGERS IT is broader than "offline" — which is how this limit was first
  // written, and the correction is the whole of CUL-699. `reverseLoggedEvent` calls the
  // client-side reconcile and THEN syncPendingEvents, so every Undo of a weigh-in puts
  // two writes on the wire carrying the SAME `.eq('weight_kg', …)` filter and different
  // values: the client's restored weight, and this retry's `latest ?? null`. They
  // disagree on two sets — no reading remains AND a restore was supplied, which is the
  // mis-typed first-ever weigh-in CUL-641 was filed about; and a displaced weight the
  // owner had TYPED, which the client puts back over the latest reading (CUL-3352). Both
  // are on CUL-3379. Normally the client
  // wins and this write matches zero rows, because the snapshot is no longer the deleted
  // reading's value. But that client write is fire-and-forget behind a console.warn, so
  // ANY failure to land hands the outcome to this one — and a 401 in the token-expiry
  // window is reachable online, since the getSession() above is what refreshes. Offline
  // is the obvious trigger, not the only one, and a limit that under-scopes its own
  // trigger is how the next reviewer skips it.
  const tombstonedWeightEvents = unsyncedEvents.filter(
    (e) => e.event_type === 'weight_check' && e.deleted_at != null && landedEvents.has(e.id),
  );
  for (const e of tombstonedWeightEvents) {
    await reconcileSnapshotAfterWeightTombstone(e.id, e.pet_id);
  }
}

// The delete-side reconcile's server half, retried (CUL-641). Mirrors
// lib/weight.ts `reconcileWeightSnapshotAfterDelete`'s gate-2 exactly: the identity
// question is asked of the DATABASE, in the write that depends on it, so this path
// cannot re-point a snapshot the deleted reading never set.
//
// Why it is not `reconcilePetWeightSnapshot` (which the CUL-293 landed-READING loop
// still uses, correctly — a reading that lands SHOULD re-point, same as the write
// path): that helper is ungated by design and would destroy an owner-entered weight
// here. It also bails when no reading remains, which is precisely the case a delete
// needs to act on — clearing a snapshot whose only reading is gone.
//
// The deleted reading's own value comes from the local child, which survives the
// parent's soft delete (weight_checks has no deleted_at of its own). A child that has
// not hydrated yet leaves the question unanswerable, so this writes nothing rather
// than guessing — the same call lib/weight.ts makes.
//
// SECOND KNOWN LIMIT (CUL-699), the mirror image of that one and NOT closed here: the
// LATEST REMAINING reading is read from the local mirror too, and there a null is
// ambiguous in a way the deleted reading's own value is not. `hydrateEvents` runs
// eleven steps ahead of `hydrateWeightChecks`, and a failed page skips that table until
// the next foreground — so on a reinstall or a second device, "no reading remains" can
// mean "this device has not pulled them yet". Log a weigh-in in that window and remove
// it: the gate legitimately matches (this device DID set the snapshot) while the account
// still holds other readings, so pets.weight_kg is cleared over a record that is not
// empty. That is CUL-575's rule — a read that has not answered is never an empty record
// — arriving in the sync layer. Left stated rather than fixed because the exposure
// predates this loop and is shared by the client reconcile and lib/weightLog.ts,
// so a fix belongs in one place across all three; CUL-694 largely absorbs it, since a
// stored displaced value is what the null then falls through to.
//
// Nothing heals it in the meantime — the CUL-293 reconcile fires only when a READING
// lands — and running that reconcile after hydrateWeightChecks is NOT the fix, though it
// looks like one: `reconcilePetWeightSnapshot` is ungated by design, so it would
// re-point every pet's snapshot on every pull and destroy an owner-typed profile weight
// newer than the latest reading. That is precisely the defect this loop's gate exists to
// prevent, re-opened one layer out to close a narrower case (CUL-745).
//
// PRECONDITION: the caller owns the Pattern 4 session-freshness check, as
// syncPendingEvents does before reaching this loop.
async function reconcileSnapshotAfterWeightTombstone(eventId: string, petId: string): Promise<void> {
  try {
    const db = getDb();
    const child = await db.getFirstAsync<{ weight_kg: number }>(
      `SELECT weight_kg FROM weight_checks WHERE event_id = ?`,
      [eventId],
    );
    if (child?.weight_kg == null) return;
    const latest = await db.getFirstAsync<{ weight_kg: number }>(LATEST_WEIGHT_KG_QUERY, [petId]);
    const { error } = await supabase
      .from('pets')
      .update({ weight_kg: latest?.weight_kg ?? null })
      .eq('id', petId)
      .eq('weight_kg', child.weight_kg);
    if (error) console.warn('[sync] weight tombstone snapshot reconcile failed:', error.message);
  } catch (e) {
    console.warn('[sync] weight tombstone snapshot reconcile error:', e);
  }
}

export function syncPendingVetVisits(): Promise<void> {
  return serializeQueuePush('vet_visits', drainVetVisitsQueue);
}

/**
 * Once a visit lands, send what was waiting on it.
 *
 * A row that names a visit is held until the visit lands (`visitLandedSql`), and so are
 * the rows held with it: a pet's other queued trials (`petTrialsVisitLandedSql`), and a
 * held trial's allowed foods (`parentLandedSql`). A held course's doses are not held (see
 * drainMedicationAdministrationsQueue); one sent while its course waited met a 23503 and
 * is still queued. Holding is half of it. The push that was held does not come back by
 * itself, and this app has no timer: the after-visit screen mints the visit and ends a
 * trial in one tap, the trial's own push finds the visit unsent and holds it, and the
 * trial then sat until the next foreground or reconnect. So the visits drain sends those
 * queues as soon as one lands.
 *
 * Through each queue's PUBLIC entry point, never its drain, so every run goes through
 * serializeQueuePush (C-24): a run already in flight is followed rather than doubled,
 * and inside pushAllQueues the calls that come next simply join these. Fire-and-forget
 * (the visit's push is not theirs to wait on, and a failure stays queued), and none of
 * them pushes visits, so this cannot recurse. A trial's foods and a course's doses run
 * after their parent's run: a dose refused while its course waited lands once the course
 * has, and the foods would follow anyway, since the trials drain sends them itself when
 * a trial lands; this link only makes that explicit.
 */
function sendWhatWaitedOnVisits(): void {
  // Each stage logs under its own queue's name, so a doses or foods failure is never
  // reported as its parent's.
  const queued = (what: string) => (e: unknown) =>
    console.warn(`[sync] ${what} push after a visit landed failed (queued):`, e);
  syncPendingVetAppointments().catch(queued('vet_appointments'));
  syncPendingVetDocuments().catch(queued('vet_documents'));
  syncPendingMedications().then(
    () => syncPendingMedicationAdministrations().catch(queued('medication_administrations')),
    queued('medications'),
  );
  syncPendingDietTrials().then(
    () => syncPendingDietTrialFoods().catch(queued('diet_trial_foods')),
    queued('diet_trials'),
  );
  // The owner's "Talked about it" answers name the visit that just landed (PR-35).
  syncPendingCareAcknowledgements().catch(queued('care_acknowledgements'));
}

/**
 * A visit's two facts the server's care read depends on, as the server holds them, plus the raw
 * values (CUL-2843) a push that leaves them out copies back onto this phone once it lands.
 */
type VisitCareFacts = {
  channel: string | null; deleted: boolean;
  contactedAt: string | null; deletedAt: string | null;
  /** CUL-2944: the server's recheck, copied back over a push that left this phone's out. */
  nextVisitAt: string | null;
  /**
   * CUL-2978: the server's other columns, copied back over a push that left this phone's out.
   * `visited_at` is also what a push that left the date out sends in its place: the column is
   * NOT NULL with no default, and Postgres checks that on an upsert's insert tuple before
   * ON CONFLICT, so it can never be absent from a payload.
   */
  fields: {
    notes: string | null; clinic_name: string | null; vet_name: string | null;
    reason: string | null; visited_at: string | null; questions: unknown;
  };
};

/**
 * CUL-2842: the server's `channel` and `deleted_at` for these visits, read just before the push.
 * `null` when the read failed: the caller then cannot tell what moved and rebuilds every pet
 * whose visit landed (the louder of the two). A visit absent from the answer is new on the server.
 */
async function readServerVisitCareFacts(ids: readonly string[]): Promise<Map<string, VisitCareFacts> | null> {
  if (ids.length === 0) return new Map();
  try {
    // visit-read: anyContact — what the server holds for the rows about to be pushed, of every channel, to see which moved.
    const { data, error } = await supabase
      .from('vet_visits')
      .select('id, channel, contacted_at, deleted_at, next_visit_at, notes, clinic_name, vet_name, reason, visited_at, questions')
      .in('id', [...ids]);
    if (error || !Array.isArray(data)) {
      console.warn('[sync] vet_visits care-fact read failed (rebuilding every landed pet):', error?.message);
      return null;
    }
    const facts = new Map<string, VisitCareFacts>();
    for (const r of data as {
      id: unknown; channel: unknown; contacted_at: unknown; deleted_at: unknown; next_visit_at?: unknown;
      notes?: unknown; clinic_name?: unknown; vet_name?: unknown; reason?: unknown;
      visited_at?: unknown; questions?: unknown;
    }[]) {
      const text = (x: unknown): string | null => (typeof x === 'string' ? x : null);
      facts.set(String(r.id), {
        channel: typeof r.channel === 'string' ? r.channel : null,
        // Presence, never the text: the server spells an instant `+00:00`, this phone `.000Z` (C-40).
        deleted: r.deleted_at !== null && r.deleted_at !== undefined,
        contactedAt: typeof r.contacted_at === 'string' ? r.contacted_at : null,
        deletedAt: typeof r.deleted_at === 'string' ? r.deleted_at : null,
        nextVisitAt: typeof r.next_visit_at === 'string' ? r.next_visit_at : null,
        fields: {
          notes: text(r.notes), clinic_name: text(r.clinic_name), vet_name: text(r.vet_name),
          reason: text(r.reason), visited_at: text(r.visited_at), questions: r.questions ?? null,
        },
      });
    }
    return facts;
  } catch (e) {
    console.warn('[sync] vet_visits care-fact read threw (rebuilding every landed pet):', e);
    return null;
  }
}

/**
 * CUL-2842: did this push move a fact `generate-signal`'s care read depends on? Since PR-09 the
 * server refuses a "Talked about it" answer whose visit is not an exam or is deleted, but that
 * refusal only reaches Home when something rebuilds the Signal. The visit is what moved, so the
 * visit's landing is what rebuilds, and it is judged against the SERVER'S prior row, never this
 * phone's answers: a visit corrected on a phone that holds none of its answers (written on another
 * phone, or before a reinstall) still differs from the server, so its pet still rebuilds.
 *
 *   · prior read failed → true: what moved is unknown, so rebuild (a spent phrasing call is the
 *     cost; a "with your vet" left standing over a phone call is the alternative);
 *   · absent on the server → false: a new visit, and no answer can name it there until it lands;
 *     the answers that then land arm their own rebuild;
 *   · a column the push leaves out cannot move: a channel this phone does not know (NULL), and
 *     since CUL-2843 a channel or delete this phone did not change itself (`sent` says which);
 *   · a call corrected back to an exam rebuilds too: the answer on it counts again.
 *
 * A notes, reason or date edit moves neither fact and spends nothing against the owner's AI cap.
 */
function visitCareFactMoved(
  v: { id: string; channel: string | null; deleted_at: string | null },
  sent: VisitPushColumns,
  prior: Map<string, VisitCareFacts> | null,
): boolean {
  if (!sent.channel && !sent.deleted) return false;
  if (prior === null) return true;
  const was = prior.get(v.id);
  if (was === undefined) return false;
  // Exam-ness, not the raw channel: the care read asks only "is it an exam", so a call
  // corrected to a text moves nothing it reads and spends nothing.
  if (sent.channel && (v.channel === 'in_clinic') !== (was.channel === 'in_clinic')) return true;
  return sent.deleted && (v.deleted_at !== null) !== was.deleted;
}

/**
 * CUL-2843: which of a visit's guarded column groups this push carries; CUL-2944 adds the recheck;
 * CUL-2978 the other columns, as `VISIT_FIELD` bits: a set bit carries this phone's value.
 */
type VisitPushColumns = { channel: boolean; deleted: boolean; recheck: boolean; fields: number };

/**
 * CUL-2843 (PM ruling A, 2026-11-20): a visit's push carries `channel` (with `contacted_at`, the
 * one fact "how the vet was reached") and `deleted_at` ONLY when this phone changed them, or when
 * the server does not hold the row yet (an insert takes the server's default for anything left
 * out, and no other phone can have a value there). Every other column stays whole-row
 * last-write-wins. Without this, a second phone still holding 'in_clinic' saved a notes edit and
 * its whole row overwrote the first phone's correction to a call, and a stale save would restore
 * a deleted visit.
 *
 *   · `prior` null (the server read failed) → the flags alone decide: a stale value is never sent
 *     on a guess. A row queued before the flags existed was marked dirty at upgrade (initDb);
 *   · a channel this phone never learned (NULL) is never sent, dirty or not (CUL-2765).
 */
export function visitPushColumns(
  v: {
    id: string; channel: string | null;
    channel_dirty?: number; deleted_dirty?: number; recheck_dirty?: number; fields_dirty?: number;
  },
  prior: ReadonlyMap<string, unknown> | null,
): VisitPushColumns {
  const newOnServer = prior !== null && !prior.has(v.id);
  // `!== 0`, not `=== 1`: a flag this phone cannot read (its column upgrade failed, so the row has
  // none) is unknown, and unknown sends, as the whole-row push it replaced did (installVisitDirtyFlags).
  return {
    channel: v.channel !== null && (v.channel_dirty !== 0 || newOnServer),
    deleted: v.deleted_dirty !== 0 || newOnServer,
    // CUL-2944: the recheck the same way. The drain overrides this to true while the recheck's
    // own triggers are missing (visitRecheckFlagLive): a flag nothing writes reads 0.
    recheck: v.recheck_dirty !== 0 || newOnServer,
    // CUL-2978: the other columns the same way, one bit each. The drain overrides this to every
    // bit while the field flag's own triggers are missing (visitFieldsFlagLive).
    fields: newOnServer || v.fields_dirty === undefined ? VISIT_FIELDS_ALL : v.fields_dirty & VISIT_FIELDS_ALL,
  };
}

/**
 * CUL-2931 (CV-03.5): a push never sends a NULL `deleted_at`. Sent over a row the server holds
 * as deleted it would restore the visit, and with it the "talked about" answers that quiet
 * Home; migration 124 now refuses that write with a terminal 23514, which would quarantine the
 * row and leave this phone showing a visit the record no longer has. Left out, a new row takes
 * the server's default (NULL, the same value), and a row the server holds deleted keeps its
 * tombstone, which settleLandedVisits then copies onto this phone. Nothing in the app clears a
 * tombstone, so no real change is lost.
 */
export function neverRestores(
  v: { deleted_at: string | null },
  columns: VisitPushColumns,
): VisitPushColumns {
  return columns.deleted && v.deleted_at === null ? { ...columns, deleted: false } : columns;
}

/**
 * CUL-2931: a visit's local `questions` TEXT as the list its push sends, or null to leave the
 * column out. Never a NULL on the wire: a local NULL is "this phone holds none", which is also
 * what a row pulled by a build without the column reads, and sending it would erase a list
 * another phone wrote. The owner emptying a list is stored and sent as `[]`.
 *
 * A list `parseQuestionsForPush` refuses (not JSON, not an array, past the bound) is left out
 * too: the server keeps what it has rather than lose it. CUL-2937: a booking's push uses the
 * same rule (`bookingQuestionsForPush`).
 */
export function visitQuestionsForPush(raw: string | null | undefined): unknown[] | null {
  return raw == null ? null : parseQuestionsForPush(raw);
}

/**
 * CUL-2937: a booking's `questions` as its push sends them, or null to leave the column out.
 * The visit's rule, for the same reasons: a refused list (past the bound, not JSON, not an
 * array) sent as NULL erased the server's list, so another phone's questions were lost. A
 * local NULL is safe to leave out too: no owner write stores one (every writer stores JSON, an
 * emptied list as `'[]'`), so it means "never had any" on a new row, whose server default is
 * NULL, or "the server held none" on a pulled one.
 */
export const bookingQuestionsForPush = visitQuestionsForPush;

/**
 * True only when every trigger named exists; a failed read answers false (the louder push).
 * CUL-2843 / CUL-2985: the channel and delete flags, their three triggers and the ready marker
 * (installVisitDirtyFlags, lib/db.ts). CUL-2978: the field flag the same way.
 */
async function visitTriggersAllPresent(db: Db, names: readonly string[], what: string): Promise<boolean> {
  try {
    const row = await db.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name IN
         (${names.map(() => '?').join(', ')})`,
      [...names],
    );
    return (row?.n ?? 0) === names.length;
  } catch (e) {
    console.warn(`[sync] could not read the visit ${what} triggers (sending every value):`, e);
    return false;
  }
}

const visitDirtyFlagsLive = (db: Db) => visitTriggersAllPresent(db, VET_VISIT_DIRTY_TRIGGERS, 'dirty-flag');
const visitFieldsFlagLive = (db: Db) => visitTriggersAllPresent(db, VET_VISIT_FIELDS_TRIGGERS, 'field-flag');

/**
 * CUL-2944: is the recheck flag being written, and was every row queued before it marked? True
 * only when its two triggers and the install's ready marker all exist (installVisitRecheckFlag,
 * lib/db.ts); a failed read answers false, and every push then sends the recheck, as before.
 * Read BEFORE the drain reads its rows (adversarial pass 2).
 */
async function visitRecheckFlagLive(db: Db): Promise<boolean> {
  try {
    const row = await db.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name IN
         (${VET_VISIT_RECHECK_TRIGGERS.map(() => '?').join(', ')})`,
      [...VET_VISIT_RECHECK_TRIGGERS],
    );
    return (row?.n ?? 0) === VET_VISIT_RECHECK_TRIGGERS.length;
  } catch (e) {
    console.warn('[sync] could not read the visit recheck-flag triggers (sending the recheck):', e);
    return false;
  }
}

/**
 * CUL-2843: after a visit push lands, clear its "this phone changed it" flags on the values sent,
 * and copy the server's channel / delete back over any the push left out. The copy is matched on
 * the pushed version and `synced = 1`, like markSynced (C-23): a row edited mid-push is still
 * queued, and its own values stay. Best-effort: a failure leaves a flag set (this phone re-sends its own last
 * value) or a stale local copy (the next pull corrects it), never a value it did not hold.
 */
async function settleLandedVisits(
  db: Db,
  landed: readonly {
    id: string; updated_at: string;
    channel: string | null; contacted_at: string | null; deleted_at: string | null;
    next_visit_at: string | null;
    notes: string | null; clinic_name: string | null; vet_name: string | null;
    reason: string | null; visited_at: string; questions?: string | null;
  }[],
  sends: ReadonlyMap<string, VisitPushColumns>,
  prior: ReadonlyMap<string, VisitCareFacts> | null,
  questionsSent: ReadonlyMap<string, unknown[] | null>,
): Promise<void> {
  for (const v of landed) {
    try {
      const sent = sends.get(v.id);
      if (!sent) continue;
      // CUL-2978: clear each field bit on the value that landed, like the flags below. A list
      // the push refused to send (questionsSent null) keeps its bit: nothing of it landed. The
      // compares mirror the trigger's (VET_VISIT_FIELDS_TRIGGERS_SQL): the date as a day, every
      // other column as text; the two must stay equivalent.
      for (const col of VISIT_FIELD_COLUMNS) {
        const bit = VISIT_FIELD[col];
        if ((sent.fields & bit) === 0) continue;
        if (col === 'questions' && !questionsSent.get(v.id)) continue;
        try {
          await db.runAsync(
            col === 'visited_at'
              ? `UPDATE vet_visits SET fields_dirty = fields_dirty & ~${bit}
                  WHERE id = ? AND (visited_at IS ? OR julianday(visited_at) = julianday(?))`
              : `UPDATE vet_visits SET fields_dirty = fields_dirty & ~${bit} WHERE id = ? AND ${col} IS ?`,
            col === 'visited_at' ? [v.id, v.visited_at, v.visited_at] : [v.id, v[col] ?? null],
          );
        } catch (e) {
          console.warn(`[sync] could not clear a landed visit's ${col} flag (it re-sends its own value):`, e);
        }
      }
      // A flag clears on the VALUE that landed, not the version (adversarial pass 1): a notes edit
      // typed while the push was in flight moved updated_at, and a version-keyed clear left the
      // flag set, so the next push re-sent a correction this phone had already delivered, over a
      // later one from another phone. The value matches only while this phone still holds what
      // the server now holds; a later change of its own has re-set the flag through the trigger.
      if (sent.channel) {
        await db.runAsync(
          // The time as an INSTANT, like the trigger (pass 2): a re-spelled `.000Z` of the
          // `+00:00` that landed is the same value, and a text match would keep the flag.
          `UPDATE vet_visits SET channel_dirty = 0
            WHERE id = ? AND channel IS ?
              AND (contacted_at IS ? OR julianday(contacted_at) = julianday(?))`,
          [v.id, v.channel, v.contacted_at, v.contacted_at],
        );
      }
      if (sent.deleted) {
        await db.runAsync(
          `UPDATE vet_visits SET deleted_dirty = 0
            WHERE id = ? AND (deleted_at IS ? OR julianday(deleted_at) = julianday(?))`,
          [v.id, v.deleted_at, v.deleted_at],
        );
      }
      if (sent.recheck) {
        // CUL-2944: its own try, so a phone without the column (its upgrade failed) still runs
        // the copy-back below. The date as an instant, like the trigger.
        try {
          await db.runAsync(
            `UPDATE vet_visits SET recheck_dirty = 0
              WHERE id = ? AND (next_visit_at IS ? OR julianday(next_visit_at) = julianday(?))`,
            [v.id, v.next_visit_at, v.next_visit_at],
          );
        } catch (e) {
          console.warn('[sync] could not clear a landed visit\'s recheck flag (it re-sends its own value):', e);
        }
      }
      const was = prior?.get(v.id);
      if (!was) continue;
      // CUL-2978: every field this push did not carry from this phone is the server's; copy it
      // onto the landed version, so this phone stops showing a clinic, reason, date or list
      // another phone changed. A bit still set (a list refused above) is this phone's: kept.
      const back = VISIT_FIELD_COLUMNS.filter((col) => (sent.fields & VISIT_FIELD[col]) === 0)
        .filter((col) => col !== 'visited_at' || was.fields.visited_at !== null);
      if (back.length > 0) {
        await db.runAsync(
          `UPDATE vet_visits SET ${back.map((col) => `${col} = ?`).join(', ')}
            WHERE id = ? AND updated_at IS ? AND synced = 1`,
          [
            ...back.map((col) => (col === 'questions'
              ? serialiseQuestionsForLocal(was.fields.questions)
              : was.fields[col])),
            v.id, v.updated_at,
          ],
        );
      }
      // CUL-2944: a recheck this push left out is the server's; copy it onto the landed version,
      // so this phone stops showing a date another phone cleared or changed.
      if (!sent.recheck) {
        await db.runAsync(
          `UPDATE vet_visits SET next_visit_at = ? WHERE id = ? AND updated_at IS ? AND synced = 1`,
          [was.nextVisitAt, v.id, v.updated_at],
        );
      }
      if (!sent.channel && was.channel !== null) {
        await db.runAsync(
          `UPDATE vet_visits SET channel = ?, contacted_at = ?
            WHERE id = ? AND updated_at IS ? AND synced = 1`,
          [was.channel, was.contactedAt, v.id, v.updated_at],
        );
      }
      if (!sent.deleted) {
        await db.runAsync(
          `UPDATE vet_visits SET deleted_at = ? WHERE id = ? AND updated_at IS ? AND synced = 1`,
          [was.deletedAt, v.id, v.updated_at],
        );
      }
    } catch (e) {
      console.warn('[sync] settling a landed visit failed (the next pull corrects it):', e);
    }
  }
}

/**
 * CUL-2826 (CV-10.7): the server's tombstone beats this phone's unsent change to a visit.
 *
 * Another phone deleted the visit; this one still holds it live with an edit not yet pushed.
 * Pushed, the edit would land on a deleted row (migration 124 refuses only the revival, so the
 * row stays deleted and the edit is written to nothing anyone reads), and the owner would never
 * learn it went nowhere. So the tombstone is taken here, before the push, matched on the version
 * read (C-23: an edit typed meanwhile moved `updated_at` and is judged on the next pass), the
 * row is marked synced, and the owner is told (`noteVisitChangesNotKept`). Never quarantined.
 *
 * Only when the server's read answered: with `prior` null this phone cannot tell, and the push
 * goes as before (124 still refuses a revival). Returns the ids taken.
 */
async function adoptServerVisitTombstones(
  db: Db,
  rows: readonly { id: string; pet_id: string; deleted_at: string | null; updated_at: string }[],
  prior: ReadonlyMap<string, VisitCareFacts> | null,
  epoch: number,
): Promise<Set<string>> {
  const taken = new Set<string>();
  if (prior === null) return taken;
  const pets: string[] = [];
  for (const v of rows) {
    const was = prior.get(v.id);
    if (v.deleted_at !== null || !was?.deleted || was.deletedAt === null) continue;
    try {
      const res = await db.runAsync(
        `UPDATE vet_visits
            SET deleted_at = ?, synced = 1, sync_attempts = 0, sync_error = NULL,
                channel_dirty = 0, deleted_dirty = 0
          WHERE id = ? AND deleted_at IS NULL AND updated_at IS ?`,
        [was.deletedAt, v.id, v.updated_at],
      );
      if (res.changes > 0) {
        taken.add(v.id);
        pets.push(v.pet_id);
      }
    } catch (e) {
      // Left queued: the push then lands on the deleted row, and the next pull takes the tombstone.
      console.warn('[sync] could not take a deleted visit\'s tombstone (pushing as before):', e);
    }
  }
  noteVisitChangesNotKept(pets, epoch);
  if (pets.length > 0) useSyncStore.getState().bumpSignalTick();
  return taken;
}

/** Tell the owner a visit change made on this phone was not kept. Never after a sign-out. */
function noteVisitChangesNotKept(petIds: readonly string[], epoch: number): void {
  if (petIds.length === 0 || epoch !== currentSignOutEpoch()) return;
  useSyncStore.getState().noteVisitChangesNotKept(petIds);
}

async function drainVetVisitsQueue(): Promise<void> {
  const epoch = currentSignOutEpoch();
  const db = getDb();
  // Adversarial pass 2 (CUL-2843): a flag nothing writes reads 0, which would mean "unchanged" and
  // drop this phone's own correction. So the flags count only while every trigger that writes
  // them is present; otherwise every row goes whole, as before ruling A. Read BEFORE the rows
  // (CUL-2944 adversarial pass 2): the install runs unawaited at launch, and a row read before
  // it marked the queue carries a 0 nothing wrote; judged live afterwards, that 0 was trusted.
  const flagsLive = await visitDirtyFlagsLive(db);
  // CUL-2944: the recheck's flag the same way, over its own triggers and ready marker.
  const recheckLive = await visitRecheckFlagLive(db);
  // CUL-2978: the other fields' flag the same way.
  const fieldsLive = await visitFieldsFlagLive(db);

  const unsyncedVisits = await db.getAllAsync<{
    id: string; pet_id: string; visited_at: string;
    clinic_name: string | null; vet_name: string | null;
    reason: string | null; notes: string | null;
    next_visit_at: string | null; deleted_at: string | null;
    channel: string | null; contacted_at: string | null;
    // CUL-2931: JSON TEXT, or NULL where this phone holds none. Absent where the column
    // upgrade failed, which reads the same: nothing to send.
    questions?: string | null;
    // Absent only where the column upgrade failed (installVisitDirtyFlags): read as dirty.
    channel_dirty?: number; deleted_dirty?: number;
    // CUL-2944: the same, for the recheck (installVisitRecheckFlag).
    recheck_dirty?: number;
    // CUL-2978: the same, for the other fields (installVisitFieldsFlag).
    fields_dirty?: number;
    created_at: string; updated_at: string;
  }>(
    // visit-read: anyContact — the push moves every unsynced row verbatim; it decides nothing about exams.
    `SELECT * FROM vet_visits WHERE synced = 0 AND ${NOT_QUARANTINED_SQL} LIMIT 50`,
  );

  if (unsyncedVisits.length > 0) {
    // CUL-2842: read what the server holds BEFORE the push, so the landing can tell which rows
    // moved a fact the care read depends on (see visitCareFactMoved). CUL-2843: the same read
    // says which rows are new on the server, and so must carry every column.
    const prior = await readServerVisitCareFacts(unsyncedVisits.map((v) => v.id));
    // CUL-2826 (CV-10.7): a visit another phone deleted, still live here with an unsent change.
    // The tombstone wins: the change is dropped, never pushed over a deleted row, never
    // quarantined, and the owner is told.
    const tombstoned = await adoptServerVisitTombstones(db, unsyncedVisits, prior, epoch);
    type QueuedVisit = (typeof unsyncedVisits)[number];
    const sends = new Map<string, VisitPushColumns>(
      unsyncedVisits.map((v) => {
        const cols = visitPushColumns(v, prior);
        return [
          v.id,
          neverRestores(v, {
            ...(flagsLive ? cols : { channel: v.channel !== null, deleted: true }),
            recheck: recheckLive ? cols.recheck : true,
            fields: fieldsLive ? cols.fields : VISIT_FIELDS_ALL,
          }),
        ];
      }),
    );
    // CUL-2978: a visit whose date this phone did not change sends the server's date in its
    // place (VisitCareFacts.fields). Where the read failed there is none to send, so the row
    // waits for the next drain, unattempted; it is never sent with this phone's stale date.
    const serverDate = (id: string): string | null => prior?.get(id)?.fields.visited_at ?? null;
    const heldForDate = unsyncedVisits.filter(
      (v) => ((sends.get(v.id)?.fields ?? VISIT_FIELDS_ALL) & VISIT_FIELD.visited_at) === 0
        && serverDate(v.id) === null,
    );
    if (heldForDate.length > 0) {
      console.warn(`[sync] holding ${heldForDate.length} visit(s) until the server's date can be read`);
    }
    const pushable = unsyncedVisits.filter(
      (v) => !tombstoned.has(v.id) && !heldForDate.includes(v),
    );
    // CUL-2931: the list each row sends, or null to leave `questions` out of its payload.
    const questionsSent = new Map<string, unknown[] | null>(
      pushable.map((v) => [v.id, visitQuestionsForPush(v.questions)]),
    );
    // Built from the same rows, so a miss is a bug; it throws rather than send a guessed shape.
    const sendsFor = (v: { id: string }): VisitPushColumns => {
      const sent = sends.get(v.id);
      if (!sent) throw new Error(`drainVetVisitsQueue: no push columns for visit ${v.id}`);
      return sent;
    };
    const toRemote = (v: QueuedVisit) => {
      const sent = sendsFor(v);
      const own = (col: VisitFieldColumn) => (sent.fields & VISIT_FIELD[col]) !== 0;
      const questions = own('questions') ? questionsSent.get(v.id) ?? null : null;
      const visitedAt = own('visited_at') ? v.visited_at : serverDate(v.id);
      if (visitedAt === null) throw new Error(`drainVetVisitsQueue: no date to send for visit ${v.id}`);
      return {
        id: v.id, pet_id: v.pet_id,
        // CUL-2978 — every other column travels only when this phone changed it, so a notes edit
        // on a phone that has not caught up never restores another phone's older clinic, vet,
        // reason, date or list. The date is NOT NULL on the server and so always present: this
        // phone's when it changed it, else the server's own (a write of what is there).
        visited_at: visitedAt,
        ...(own('clinic_name') ? { clinic_name: v.clinic_name } : {}),
        ...(own('vet_name') ? { vet_name: v.vet_name } : {}),
        ...(own('reason') ? { reason: v.reason } : {}),
        ...(own('notes') ? { notes: v.notes } : {}),
        // CUL-2944 — the recheck travels only when this phone set, changed or cleared it, so a
        // notes edit on a phone that has not caught up never restores a cleared recheck or undoes
        // a newer one. A clear this phone made is sent as null.
        ...(sent.recheck ? { next_visit_at: v.next_visit_at } : {}),
        // CUL-899 VV-1 — the push ENUMERATES its columns, so a column absent from this literal
        // can never travel. CUL-2843 — and the tombstone travels only when this phone set or
        // cleared it (visitPushColumns): a stale whole-row save never restores a deleted visit.
        ...(sent.deleted ? { deleted_at: v.deleted_at } : {}),
        // CUL-2765 — both columns, or the server keeps its default and a phone contact becomes an
        // EXAM there. A NULL channel (pulled by an older build) is never sent, so a contact is
        // never re-stamped as an exam. CUL-2843 — nor is a channel this phone did not change, so a
        // correction to a call made on another phone survives this phone's stale notes edit.
        // Pinned by lib/vetContacts.test.ts.
        ...(sent.channel ? { channel: v.channel, contacted_at: v.contacted_at } : {}),
        // CUL-2931 — only a list this phone holds. A NULL is left out, never sent: on a phone
        // that has not re-pulled since the column arrived it would erase another phone's list.
        // CUL-2978 — and only one this phone changed.
        ...(questions ? { questions } : {}),
        created_at: v.created_at, updated_at: v.updated_at,
      };
    };
    // One batch per set of keys, never one (adversarial pass 2 on CUL-2765): PostgREST builds a
    // batch's column list from the union of every row's keys and sends a missing key as NULL, so
    // a row that OMITS its channel, batched beside one that names it, would be sent
    // `channel: null` (a 23502 today; under `missing=default` it would write 'in_clinic' over the
    // server's 'phone'). CUL-2843 makes `deleted_at` optional too, so a NULL there would undo a
    // delete. CUL-2931: `questions` is optional the same way, and a NULL there would erase a
    // list. CUL-2944: `next_visit_at` too, where a NULL would
    // clear another phone's recheck. CUL-2978: every other column too. Grouped by the payload's
    // own key set, so no optional column can be added without joining the key.
    // Built once per row (code review): the batch key and the payload sent are the same object.
    const payloads = new Map(pushable.map((v) => [v.id, toRemote(v)]));
    const payloadFor = (v: QueuedVisit) => {
      const p = payloads.get(v.id);
      if (!p) throw new Error(`drainVetVisitsQueue: no payload for visit ${v.id}`);
      return p;
    };
    const batches = new Map<string, QueuedVisit[]>();
    for (const v of pushable) {
      const key = Object.keys(payloadFor(v)).sort().join(',');
      batches.set(key, [...(batches.get(key) ?? []), v]);
    }
    // CUL-2846: a row that may quiet Home once it lands (a contact, an unknown channel, a
    // delete) is owed a rebuild BEFORE it goes, so a kill between the landing and the rebuild
    // armed below still leaves the debt on disk. An exam's own edit owes nothing here.
    // Kept if already owed, so a push that keeps failing mints no new rebuild each cycle
    // (adversarial pass 2, CUL-2845's class). And while this push runs, no rebuild may settle
    // a debt (`beginVisitPush`): none flushes visits, so one that read before a row landed
    // could settle it after (passes 1 and 2, B1). Not after a sign-out: the outgoing
    // account's pet must not be owed under the next.
    const owesSignal = (v: QueuedVisit): boolean =>
      v.channel === null || v.channel !== 'in_clinic' || v.deleted_at !== null;
    const owedVisitPets = [...new Set(pushable.filter(owesSignal).map((v) => v.pet_id))];
    const endVisitPush = beginVisitPush();
    try {
      for (const petId of owedVisitPets) {
        if (epoch !== currentSignOutEpoch()) break;
        await oweSignalBeforePush([petId], 'vet_visits');
      }
      const landed = new Set<string>();
      for (const batch of batches.values()) {
        for (const id of await pushRows(db, 'vet_visits', batch, payloadFor)) landed.add(id);
      }
      // CUL-2843: what landed has spoken for this phone's changes; clear the flags on THAT version
      // only (an edit made while the push was in flight moved updated_at and keeps its flag). Then a
      // column this push left out is the server's: copy the value read just before the push onto
      // the landed row, so this phone stops showing an exam the server holds as a call. Its
      // updated_at stays, so the next pull still overwrites it with anything newer.
      await settleLandedVisits(db, pushable.filter((v) => landed.has(v.id)), sends, prior, questionsSent);
      if (epoch === currentSignOutEpoch()) {
        const moved = [...new Set(
          pushable
            .filter((v) => landed.has(v.id) && visitCareFactMoved(v, sendsFor(v), prior))
            .map((v) => v.pet_id),
        )];
        // CUL-2846 pass 2: a fresh token for every pet whose care fact moved, written and awaited
        // BEFORE this push ends, so a rebuild that read before the landing cannot settle it.
        for (const petId of moved) {
          try {
            await markSignalUnseen(petId);
          } catch (e) {
            console.warn('[sync] could not record the owed Signal rebuild after a visit landed:', e);
          }
        }
        rebuildSignalsForBookings(moved);
        // CUL-2846 pass 1 (B1b): a row owed above that landed and armed nothing here (a retry of a
        // push that committed but lost its response reads the new channel as the server's
        // already) still holds a debt; nudge Home to re-read, so its backstop rebuilds now.
        const landedOwed = pushable.filter(
          (v) => landed.has(v.id) && owesSignal(v) && !moved.includes(v.pet_id),
        );
        if (landedOwed.length > 0) useSyncStore.getState().bumpSignalTick();
      }
      const unknown = pushable.filter((v) => v.channel === null);
      // A row that landed without its channel still reads NULL here. Re-arm the full re-pull, so
      // the next hydrate's fill learns it from the server (its updated_at may sit below the
      // watermark, where an incremental pull would never fetch it again).
      if (unknown.some((v) => landed.has(v.id))) {
        try {
          await db.runAsync('DELETE FROM sync_watermarks WHERE table_name = ?', ['vet_visits']);
        } catch (e) {
          console.warn('[sync] could not re-arm the vet_visits re-pull after an unknown-channel push:', e);
        }
      }
      // Before the photos below: what waits on the visit should not also wait on them.
      if (landed.size > 0) sendWhatWaitedOnVisits();
    } finally {
      endVisitPush();
    }
  }

  // Sync vet visit attachments
  const unsyncedAtts = await db.getAllAsync<{
    id: string; vet_visit_id: string; pet_id: string;
    local_uri: string; storage_path: string;
    mime_type: string; taken_at: string | null;
  }>(`SELECT * FROM vet_visit_attachments WHERE synced = 0 AND ${NOT_QUARANTINED_SQL} LIMIT 20`);

  for (const att of unsyncedAtts) {
    try {
      // CUL-2826: a photo of a deleted visit is never uploaded. The owner confirmed it lost with
      // the visit (O2), and nothing reads it; marked synced so it stops occupying the queue.
      const parentDeleted = await db.getFirstAsync<{ id: string }>(
        // visit-read: anyContact — only whether the photo's own visit is a tombstone.
        `SELECT id FROM vet_visits WHERE id = ? AND deleted_at IS NOT NULL LIMIT 1`,
        [att.vet_visit_id],
      );
      if (parentDeleted) {
        await markSyncedInsertOnly(db, 'vet_visit_attachments', [att.id]);
        // A photo taken here before this phone learned of the delete is a change not kept (CV-10.7).
        noteVisitChangesNotKept([att.pet_id], epoch);
        continue;
      }
      // Compress + EXIF/GPS-strip before (re)upload — parity with the event
      // attachment path below. A vet attachment is a camera photo of a document
      // whose GPS EXIF would otherwise reach storage untouched; prepareAttachmentUpload
      // re-encodes it to a stripped JPEG (and passes a non-image through unchanged).
      // Privacy-hardening sweep — makes the privacy-policy "no photo location
      // metadata" claim true across the vet-attachment re-upload path too.
      const prep = await prepareAttachmentUpload(att.local_uri, att.mime_type);
      await uploadPhoto('nyx-vet-attachments', att.storage_path, prep.uri, prep.mimeType);
      const { error } = await supabase.from('vet_visit_attachments').upsert({
        id: att.id, vet_visit_id: att.vet_visit_id, pet_id: att.pet_id,
        storage_path: att.storage_path, mime_type: prep.mimeType, taken_at: att.taken_at,
      }, { onConflict: 'id' });
      // Only mark synced when the row actually landed — supabase-js returns
      // errors rather than throwing, so an ignored error here would flag the row
      // synced while it's absent server-side (same trap fixed for event
      // attachments). Leave synced=0 on failure so the queue retries — and
      // (B-398) record the failure, so a row the server keeps refusing eventually
      // quarantines instead of occupying one of the 20 slots forever.
      if (error) {
        console.warn('[sync] vet_visit_attachment upsert failed:', error.message);
        await recordPushFailure(db, 'vet_visit_attachments', att, error);
        continue;
      }
      await markSyncedInsertOnly(db, 'vet_visit_attachments', [att.id]);
    } catch (e) {
      // B-586 — an upload that THROWS (a 413 on the object, a 415, an image the
      // manipulator cannot decode, a missing local file) has no SQLSTATE, so it
      // never reached recordPushFailure and re-uploaded every cycle forever,
      // occupying one of the 20 slots. Classify the throw so a permanent failure
      // spends the budget and quarantines while a network throw stays free.
      console.warn('[sync] vet_visit_attachment upload failed:', e);
      await recordUploadFailure(db, 'vet_visit_attachments', att, e);
    }
  }
}

// B-478 VF-1 — push the Vet Files library up.
//
// Shaped like syncPendingVetVisits' attachment loop (object first, row second,
// mark synced only when BOTH landed) but reconciled as LWW rather than
// insert-only, because vet_documents carries updated_at and deleted_at: a rename
// or a soft delete has to be able to travel between devices.
//
// TWO ROW SHAPES ARRIVE HERE AND THEY NEED DIFFERENT WORK:
//   • a document captured on THIS device — local_uri is a durable file:// path
//     from persistCapture, and the object has never reached Storage;
//   • a HYDRATED document the owner has since renamed or soft-deleted here —
//     local_uri is '' (the event_attachments sentinel), the object is already
//     server-side, and only the row needs pushing.
// Both are legitimately synced = 0. needsObjectUpload is what tells them apart;
// treating them alike would either skip a real upload or try to read bytes from ''.
//
// Ordering within one row is load-bearing: the OBJECT goes first. If the row
// landed first and the upload then failed, the server would hold a document row
// pointing at a key that does not exist — and VF-2's signed-URL read would render
// a broken document with no way to tell it apart from a real one. Object-then-row
// fails the other way: an orphaned object with no row, which is invisible to the
// owner and swept by B-121. Re-uploading the same key on a retry is idempotent
// (upsert:true, and migration 044 grants the owner-scoped UPDATE that makes the
// overwrite legal — the latent bug 043 had to retrofit).
export function syncPendingVetDocuments(): Promise<void> {
  return serializeQueuePush('vet_documents', drainVetDocumentsQueue);
}

async function drainVetDocumentsQueue(): Promise<void> {
  const db = getDb();

  const mark = landingMark();
  const unsynced = await db.getAllAsync<LocalVetDocument>(
    `SELECT * FROM vet_documents WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
        AND ${visitLandedSql('vet_documents')}
      ORDER BY created_at LIMIT 20`,
  );

  const childCtx = await childPushContext(db, 'vet_documents', unsynced, mark);
  for (const doc of unsynced) {
    try {
      if (needsObjectUpload(doc.local_uri)) {
        // Validate rather than cast. `vet_documents.mime_type` accepts four values
        // server-side (the CHECK mirrors the bucket's allowed_mime_types), but only
        // two of them can describe an object this app actually wrote — every image
        // goes through compressForUpload and lands as JPEG. A blind
        // `as VetDocumentStoredMimeType` on a row carrying image/png or image/heic
        // would throw inside prepareVetDocumentUpload on EVERY cycle forever, and
        // because this queue is `ORDER BY created_at LIMIT 20` such a row is among
        // the OLDEST — so it permanently occupies one of the 20 slots. Twenty of them
        // wedge the push queue entirely, and a document that never syncs lives only
        // on this device. Skip it loudly instead: the row is left alone (still
        // synced = 0, still recoverable once its mime is corrected) but it cannot
        // starve the rows behind it. Unreachable through the sanctioned write path,
        // which calls resolveVetDocumentMime — this is the defensive half.
        //
        // B-398 upgraded this from `continue` to a QUARANTINE. The comment above
        // describes the wedge exactly, and a bare `continue` never actually
        // escaped it: the row stayed synced = 0, stayed among the oldest, and
        // re-occupied its slot on every single cycle for the life of the install.
        // Recording the reason takes it out of the queue, leaves the document on
        // the device, and makes it COUNTED — the owner is told rather than
        // silently holding a vet record that will never reach their account.
        if (!isStorableVetDocumentMime(doc.mime_type)) {
          console.warn(
            `[sync] vet_document ${doc.id} has un-uploadable mime_type ${doc.mime_type}; quarantining (expected image/jpeg or application/pdf)`,
          );
          await db.runAsync('UPDATE vet_documents SET sync_error = ? WHERE id = ?', [
            `unsupported-mime: ${doc.mime_type} (expected image/jpeg or application/pdf)`,
            doc.id,
          ]);
          continue;
        }
        // Throws rather than falling back to the original on a failed re-encode
        // (§6.2: no original-fallback on any image path). The catch below leaves
        // the row synced = 0, so the retry costs a cycle — the document is on the
        // device throughout and the alternative is uploading GPS coordinates.
        const prep = await prepareVetDocumentUpload(doc.local_uri, doc.mime_type);
        await uploadPhoto(VET_DOCUMENTS_BUCKET, doc.storage_path, prep.uri, prep.mimeType);
      }

      const { data, error } = await supabase
        .from('vet_documents')
        .upsert(vetDocumentRowToRemote(doc), { onConflict: 'id' })
        // `.select('id')` so a SUCCESS-WITH-ZERO-ROWS write is distinguishable from
        // a real write. PostgREST returns `{ error: null }` when a policy silently
        // filters the statement, and without the returned id this loop would flag a
        // row synced that never landed — the house pattern (pushRows) already treats
        // an id-less row as "left queued".
        .select('id');
      // Only mark synced when the row actually landed — supabase-js returns
      // errors rather than throwing, so an ignored error here would flag the row
      // synced while it is absent server-side (the trap already fixed for event
      // and vet-visit attachments). Leave synced = 0 so the queue retries.
      if (error) {
        console.warn('[sync] vet_document upsert failed:', error.message);
        await recordChildPushFailure(db, 'vet_documents', doc, error, childCtx);
        continue;
      }
      if (!((data ?? []) as { id: string }[]).some((r) => r.id === doc.id)) {
        console.warn(`[sync] vet_document ${doc.id} returned no id (RLS-blocked?) — left queued`);
        await recordPushFailure(db, 'vet_documents', doc, RLS_FILTERED_ERROR);
        continue;
      }
      // GUARDED on `updated_at`, and that guard is load-bearing — it is now
      // markSynced's own behaviour rather than this loop's (CUL-691 generalised it
      // to every LWW queue), so the argument is kept here because this is where it
      // was first paid for.
      //
      // `doc` was read at the top of this loop, and the upload above can take tens
      // of seconds (a 15 MB PDF on cellular). An owner who soft-deletes or renames
      // the document inside that window writes `deleted_at`/`title` + a fresh
      // `updated_at` + `synced = 0` to the local row — and an unconditional
      // `SET synced = 1 WHERE id = ?` would then flag that NEWER row as pushed while
      // what actually reached the server is the STALE snapshot. The delete is then
      // lost permanently: nothing re-pushes it (the row reads synced), and hydration
      // will not correct it (the local `updated_at` is newer, so last-write-wins
      // keeps the local state), and softDeleteVetDocument is guarded on
      // `deleted_at IS NULL` so it cannot even be re-issued. A deletion that reports
      // success and does not delete is the one failure mode this path must not have.
      //
      // (B-478 VF-6, found by rls-privacy-reviewer, executed.)
      await markSynced(db, 'vet_documents', [doc]);
    } catch (e) {
      // B-586 — the upload half throws (prepareVetDocumentUpload re-encodes with
      // NO original-fallback, so an undecodable image throws here; uploadPhoto
      // re-throws a 413 on an oversize PDF). A throw has no SQLSTATE, so without
      // this it re-ran every cycle forever against the ORDER BY created_at LIMIT 20
      // window. Classify it: a permanent failure quarantines, a network throw is
      // free.
      console.warn('[sync] vet_document upload failed:', e);
      await recordUploadFailure(db, 'vet_documents', doc, e);
    }
  }
}

// CUL-899 VV-1 — push booked appointments up.
//
// The plain batch shape (pushRows), not vet_documents' object-then-row loop: an
// appointment carries no Storage object, so there is nothing to order against the
// row write. LWW rather than insert-only, because every field on this table is
// something an owner revises — a clinic re-times the visit, she cancels it, she
// types into notes_draft in the waiting room — and an insert-only contract ("never
// overwrite an existing local row") would mean none of that could ever reach her
// second device.
//
// No writer exists yet (VV-2 books, VV-4 drafts), so this drains an empty table
// today. It ships now because the queue, its ordering and its guard column are
// substrate: a writer landing in VV-2 should find the pipe already correct rather
// than have to build it while also building a screen.
export function syncPendingVetAppointments(): Promise<void> {
  return serializeQueuePush('vet_appointments', drainVetAppointmentsQueue);
}

// CUL-2797: THE CARE STATE READS BOOKINGS SERVER-SIDE (`readCareRecord`, generate-signal), so a
// concern card quieted by "Visit booked" is only as fresh as the last Signal run. Every booking
// write (book, cancel, reschedule, the visit logged from an appointment) reaches the server
// through this drain, so this is the one place that can rebuild the Signal for it: each pet
// whose row LANDED gets a regen, run after the landing so the server reads the synced row. A
// row that did not land arms nothing (the server would read the old booking). Sign-out: the
// regen is armed after a network round trip, so the drain captures the sign-out epoch and arms
// nothing once it moves (the care-answers drain's rule, CUL-642's class).
async function drainVetAppointmentsQueue(): Promise<void> {
  const epoch = currentSignOutEpoch();
  const db = getDb();
  // CUL-2940: a refusal this pass settles can re-queue a row (the move's own new booking,
  // tombstoned), so one more pass sends it now rather than a cycle later. Bounded at two.
  for (let pass = 0; pass < 2; pass += 1) {
    const requeued = await drainVetAppointmentsOnce(db, epoch);
    if (!requeued || epoch !== currentSignOutEpoch()) return;
  }
}

/**
 * CUL-2826 (adversarial pass 1, B1): a booking this phone still holds LINKED to a visit, with an
 * unsent change, after another phone deleted that visit and released the booking.
 *
 * Pushed, the stale row would carry `vet_visit_id` back to the deleted visit. Migration 125
 * refuses an unlink, not a re-link (its trigger fires only while the server's row is linked),
 * so it would land: the booking would vanish from every list on both phones and the deleted
 * visit's notes, written to `notes_draft` by the release (O3), would be overwritten. So before
 * the push this phone asks the server whether the visits its queued bookings name are deleted;
 * for each that is, and whose booking the server already holds released, the server's row is
 * taken over the local one (matched on the version read, C-23) and the owner is told, the
 * CUL-2940 rule. A booking the server still holds linked goes up as before: it moves nothing.
 *
 * Adversarial pass 2: a failed read, a row edited during the reads, and a booking the server
 * never held are each kept out of the push (held, or released here), never pushed on a guess.
 * Residual, stated: a release that lands between these reads and the push is not seen; the
 * server-side guard that closes it (refuse a link to a deleted visit) is CUL-2968.
 */
async function adoptReleasedBookings(
  db: Db,
  rows: readonly { id: string; pet_id: string; vet_visit_id: string | null; deleted_at: string | null; updated_at: string }[],
  epoch: number,
): Promise<Set<string>> {
  // Every id returned is kept out of this pass's push: taken from the server, released here, or
  // held to be judged again next pass (adversarial pass 2: never push a stale link on a guess).
  const out = new Set<string>();
  const linked = rows.filter((a) => a.vet_visit_id !== null && a.deleted_at === null);
  if (linked.length === 0) return out;
  const holdAll = () => {
    for (const a of linked) out.add(a.id);
    return out;
  };
  try {
    const visitIds = [...new Set(linked.map((a) => a.vet_visit_id as string))];
    // visit-read: anyContact — only whether a queued booking's visit is a tombstone on the server.
    const visits = await supabase.from('vet_visits').select('id, deleted_at').in('id', visitIds);
    // X2: a failed read holds every linked booking for one cycle rather than push a link blind.
    if (visits.error || !Array.isArray(visits.data)) return holdAll();
    const deleted = new Set(
      (visits.data as { id: unknown; deleted_at: unknown }[])
        .filter((v) => v.deleted_at !== null && v.deleted_at !== undefined)
        .map((v) => String(v.id)),
    );
    const suspects = linked.filter((a) => deleted.has(a.vet_visit_id as string));
    if (suspects.length === 0) return out;
    const { data, error } = await supabase
      .from('vet_appointments')
      .select(VET_APPOINTMENT_PULL_COLUMNS)
      .in('id', suspects.map((a) => a.id));
    if (error || !data) {
      for (const a of suspects) out.add(a.id);
      return out;
    }
    if (epoch !== currentSignOutEpoch()) return holdAll();
    const serverById = new Map((data as unknown as RemoteVetAppointment[]).map((a) => [a.id, a]));
    const pets: string[] = [];
    for (const local of suspects) {
      const server = serverById.get(local.id);
      // Still linked on the server: the push moves no link (125 lets the later release through).
      if (server && server.pet_id === local.pet_id && server.vet_visit_id != null) continue;
      // Every other suspect stays out of this push, whatever happens below.
      out.add(local.id);
      if (!server) {
        // X3: the server never held this booking, and its visit is deleted there. Release it here
        // as deleteVetVisit does, so it goes up released once the visit's state allows.
        // visit-read: anyContact — the deleted visit's notes, moved to the booking as O3 says.
        await db.runAsync(
          `UPDATE vet_appointments
              SET notes_draft = COALESCE(
                    (SELECT NULLIF(TRIM(v.notes), '') FROM vet_visits v WHERE v.id = vet_appointments.vet_visit_id),
                    notes_draft),
                  released_from_visit_id = vet_visit_id, vet_visit_id = NULL,
                  updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
            WHERE id = ? AND vet_visit_id IS ? AND updated_at IS ?`,
          [new Date().toISOString(), local.id, local.vet_visit_id, local.updated_at],
        );
        continue;
      }
      if (server.pet_id !== local.pet_id) continue; // never on a real pair (067); held, never pushed
      const res = await db.runAsync(
        `UPDATE vet_appointments
            SET scheduled_at = ?, clinic_name = ?, vet_name = ?, reason = ?, questions = ?,
                notes_draft = ?, vet_visit_id = ?, cancelled_at = ?, deleted_at = ?,
                updated_at = ?, synced = 1, sync_attempts = 0, sync_error = NULL
          WHERE id = ? AND synced = 0 AND updated_at IS ?`,
        [server.scheduled_at, server.clinic_name ?? null, server.vet_name ?? null,
         server.reason ?? null, serialiseQuestionsForLocal(server.questions),
         server.notes_draft ?? null, null, server.cancelled_at ?? null,
         server.deleted_at ?? null, server.updated_at,
         local.id, local.updated_at],
      );
      // X1: edited during the reads (changes 0): held, and judged again on the next pass.
      if (res.changes > 0) pets.push(local.pet_id);
    }
    noteBookingChangesNotKept(pets, epoch);
  } catch (e) {
    console.warn('[sync] could not check queued bookings against deleted visits (held for the next pass):', e);
    return holdAll();
  }
  return out;
}

/** One pass of the bookings drain. True when settling a refusal queued another row. */
async function drainVetAppointmentsOnce(db: Db, epoch: number): Promise<boolean> {
  const mark = landingMark();
  const unsynced = await db.getAllAsync<{
    id: string; pet_id: string; scheduled_at: string;
    clinic_name: string | null; vet_name: string | null; reason: string | null;
    questions: string | null; notes_draft: string | null;
    vet_visit_id: string | null; cancelled_at: string | null;
    deleted_at: string | null; created_at: string; updated_at: string;
  }>(
    `SELECT * FROM vet_appointments WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
       AND ${visitLandedSql('vet_appointments')}
       AND ${visitReleasedSql()} LIMIT 50`,
  );

  // CUL-2826 (adversarial pass 1, B1): a booking another phone released by deleting its visit
  // is taken as the server holds it, never pushed back over the release.
  const released = await adoptReleasedBookings(db, unsynced, epoch);
  const pushable = unsynced.filter((a) => !released.has(a.id));
  if (epoch !== currentSignOutEpoch()) return false;
  // No early return on an empty queue: a booking refused in an earlier cycle (or by an
  // earlier build) is out of the queue read above and still owed its settling below.
  const childCtx = pushable.length > 0 ? await childPushContext(db, 'vet_appointments', pushable, mark) : null;
  type QueuedBooking = (typeof unsynced)[number];
  // CUL-2937: the list each row sends, or null to leave `questions` out of its payload.
  const questionsSent = new Map<string, unknown[] | null>(
    pushable.map((a) => [a.id, bookingQuestionsForPush(a.questions)]),
  );
  const toRemote = (a: QueuedBooking) => {
    const questions = questionsSent.get(a.id) ?? null;
    return {
      id: a.id, pet_id: a.pet_id, scheduled_at: a.scheduled_at,
      clinic_name: a.clinic_name, vet_name: a.vet_name, reason: a.reason,
      // `questions` is JSONB server-side and TEXT locally. Parsed here rather than
      // forwarded as a string: PostgREST would store a JSON STRING containing the
      // array, not the array — so `jsonb_typeof(questions) = 'array'` (migration 066)
      // would reject it, quarantining the row. CUL-2937: a list the parse refuses, and a
      // local NULL, are LEFT OUT rather than sent as null, which erased the server's list;
      // the rest of the row still lands and the queue never wedges on a 23514.
      ...(questions ? { questions } : {}),
      notes_draft: a.notes_draft,
      vet_visit_id: a.vet_visit_id,
      cancelled_at: a.cancelled_at, deleted_at: a.deleted_at,
      created_at: a.created_at, updated_at: a.updated_at,
    };
  };
  // One batch per shape: PostgREST builds a batch's column list from the union of its rows'
  // keys and sends a missing key as NULL, so a row that leaves `questions` out, batched beside
  // one that sends a list, would erase its server list after all (the visit push's rule).
  const withList = pushable.filter((a) => questionsSent.get(a.id));
  const withoutList = pushable.filter((a) => !questionsSent.get(a.id));
  const landed = new Set<string>();
  for (const batch of [withList, withoutList]) {
    if (batch.length === 0) continue;
    for (const id of await pushRows(db, 'vet_appointments', batch, toRemote, childCtx)) landed.add(id);
    if (epoch !== currentSignOutEpoch()) return false;
  }
  if (epoch !== currentSignOutEpoch()) return false;
  const settled = await settleRefusedBookings(db, epoch);
  if (epoch !== currentSignOutEpoch()) return false;
  rebuildSignalsForBookings([
    ...unsynced.filter((a) => landed.has(a.id)).map((a) => a.pet_id),
    ...settled.petIds,
  ]);
  return settled.requeued;
}

// ── CUL-2940: the server's booking beats this phone's unsent change ─────────────
//
// Two phones, one booking. One phone moves it to another pet (a tombstone here, a new row
// there), removes it, or logs the visit; the other still holds an unsent change to the row
// as it was. Whole-row last-write-wins would let the stale phone undo that, so migration 125
// refuses it, and without this the refused row would sit quarantined on the stale phone,
// which would go on showing a booking the record no longer has, under a banner that sends
// the owner to History for a row that is not there.
//
// So for these two facts the server wins outright, on both paths that can learn them:
//
//   • the PULL (`hydrateVetAppointments`): a pulled tombstone is written over the local row
//     whatever its `synced`, `sync_error` or `updated_at`;
//   • the PUSH (`settleRefusedBookings`): a row refused with one of 125's two sentences is
//     replaced by the server's row. The pull alone is not enough: it skips a row over an
//     unsent edit and still moves the watermark past it, so a phone already in that state
//     never pulls the tombstone again, and `syncNow` pushes before it pulls anyway.
//
// The unsent change is DROPPED ON PURPOSE (PM, 2026-11-30, Option 1 on CUL-2824) and the
// owner is told (`noteBookingChangeNotKept`, the sync banner). Never retried: it would be
// refused again.

/** Migration 125's two refusals. Matched on the sentence, never the bare 23514 (C-31): the
 *  table has other checks, and taking the server's row over one of those would hide it. */
export const BOOKING_REFUSED_DELETED = 'vet_appointments: a deleted booking is not restored';
export const BOOKING_REFUSED_LOGGED = 'vet_appointments: a logged booking keeps its visit';

const VET_APPOINTMENT_PULL_COLUMNS =
  'id, pet_id, scheduled_at, clinic_name, vet_name, reason, questions, notes_draft, ' +
  'vet_visit_id, cancelled_at, deleted_at, created_at, updated_at';

/** Tell the owner a change made on this phone was not kept. Never after a sign-out. */
function noteBookingChangesNotKept(petIds: readonly string[], epoch: number): void {
  if (petIds.length === 0 || epoch !== currentSignOutEpoch()) return;
  useSyncStore.getState().noteBookingChangesNotKept(petIds);
}

/**
 * Replace each booking the server refused (125's two sentences) with the server's row.
 *
 * ERRS LOUD: a row is settled only when the server's row for it was read, belongs to the same
 * pet, and the local row is still the refused version (its `sync_error` and `updated_at`
 * unchanged, C-23). Anything else leaves it quarantined and counted, as before this existed.
 *
 * THE MOVE'S OWN NEW ROW. A move is a new booking under the second pet plus a tombstone on
 * the old one, and the server cannot tie the two: when the tombstone is refused because the
 * old booking was logged on another phone, the new row still lands, and the second pet would
 * show a booking for a visit that already happened. The new row names the one it replaced in
 * the local-only `moved_from_id`, so it is tombstoned here and the next pass sends that.
 */
async function settleRefusedBookings(
  db: Db, epoch: number,
): Promise<{ petIds: string[]; requeued: boolean }> {
  const out = { petIds: [] as string[], requeued: false };
  const refused = await db.getAllAsync<{
    id: string; pet_id: string; deleted_at: string | null; updated_at: string; sync_error: string;
  }>(
    `SELECT id, pet_id, deleted_at, updated_at, sync_error FROM vet_appointments
      WHERE synced = 0 AND sync_error LIKE '23514:%'
        AND (sync_error LIKE ? OR sync_error LIKE ?)
      LIMIT 50`,
    [`%${BOOKING_REFUSED_DELETED}%`, `%${BOOKING_REFUSED_LOGGED}%`],
  );
  if (refused.length === 0) return out;

  const { data, error } = await supabase
    .from('vet_appointments')
    .select(VET_APPOINTMENT_PULL_COLUMNS)
    .in('id', refused.map((r) => r.id));
  if (error || !data) {
    console.warn('[sync] could not read the refused bookings (left for the next cycle):', error?.message);
    return out;
  }
  if (epoch !== currentSignOutEpoch()) return out;
  const serverById = new Map((data as unknown as RemoteVetAppointment[]).map((a) => [a.id, a]));

  const notKept: string[] = [];
  for (const local of refused) {
    const server = serverById.get(local.id);
    if (!server || server.pet_id !== local.pet_id) continue;
    try {
      const res = await db.runAsync(
        `UPDATE vet_appointments
            SET scheduled_at = ?, clinic_name = ?, vet_name = ?, reason = ?, questions = ?,
                notes_draft = ?, vet_visit_id = ?, cancelled_at = ?, deleted_at = ?,
                updated_at = ?, synced = 1, sync_attempts = 0, sync_error = NULL
          WHERE id = ? AND synced = 0 AND sync_error IS ? AND updated_at IS ?`,
        [server.scheduled_at, server.clinic_name ?? null, server.vet_name ?? null,
         server.reason ?? null, serialiseQuestionsForLocal(server.questions),
         server.notes_draft ?? null, server.vet_visit_id ?? null, server.cancelled_at ?? null,
         server.deleted_at ?? null, server.updated_at,
         local.id, local.sync_error, local.updated_at],
      );
      if (res.changes === 0) continue; // edited since the refusal: that edit takes its own answer
      out.petIds.push(local.pet_id);
      const bothGone = local.deleted_at !== null && server.deleted_at != null;
      if (!bothGone) notKept.push(local.pet_id);
      // This phone's tombstone was refused and the booking is still live on the server: if the
      // tombstone was a move, take its new row back.
      if (local.deleted_at !== null && server.deleted_at == null) {
        const now = new Date().toISOString();
        // THE WHOLE CHAIN, to its live end (adversarial pass 1): moved again before this
        // settle (offline, or after one failed read), the row naming the refused booking is
        // itself a tombstone and the live booking names THAT one. Only an unlogged booking is
        // taken back: one the owner has since logged a visit from is a visit, and stays.
        const chain = `WITH RECURSIVE chain(id) AS (
            SELECT id FROM vet_appointments WHERE moved_from_id = ?
            UNION
            SELECT a.id FROM vet_appointments a JOIN chain c ON a.moved_from_id = c.id
          )`;
        const moved = await db.getAllAsync<{ pet_id: string }>(
          `${chain} SELECT pet_id FROM vet_appointments
            WHERE id IN (SELECT id FROM chain) AND deleted_at IS NULL AND vet_visit_id IS NULL`,
          [local.id],
        );
        const undone = await db.runAsync(
          `${chain} UPDATE vet_appointments
              SET deleted_at = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
            WHERE id IN (SELECT id FROM chain) AND deleted_at IS NULL AND vet_visit_id IS NULL`,
          [local.id, now, now],
        );
        if (undone.changes > 0) {
          out.requeued = true;
          out.petIds.push(...moved.map((m) => m.pet_id));
          // The second pet loses a booking the owner saw there, with anything typed on it
          // since the move: said under that pet too.
          notKept.push(...moved.map((m) => m.pet_id));
        }
      }
    } catch (e) {
      console.warn(`[sync] settling refused booking ${local.id} failed (left quarantined):`, e);
    }
  }
  noteBookingChangesNotKept(notKept, epoch);
  return out;
}

/**
 * CUL-2797: a Signal regen for each pet whose booking just moved on the server (pushed from
 * here) or on this phone (pulled from another device), and (CUL-2842) each pet whose visit's
 * channel or deletion just landed (`visitCareFactMoved`). One regen per pet, however many of its
 * rows moved; the regen is debounced, so a burst collapses further.
 */
function rebuildSignalsForBookings(petIds: readonly string[]): void {
  const pets = new Set(petIds.filter((p) => typeof p === 'string' && p.length > 0));
  if (pets.size === 0) return;
  // Required lazily: lib/signal.ts imports this module, so a top-level import would be a
  // cycle. By the time a row has landed, both modules are long loaded.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { triggerSignalRegenDebounced } = require('./signal') as typeof import('./signal');
  for (const petId of pets) triggerSignalRegenDebounced(petId);
}

/**
 * The server's bound on `vet_appointments.questions`, minus headroom for the
 * difference between this string and the JSON PostgREST re-serialises.
 *
 * Migration 066 CHECKs `length(questions::text) <= 65536`. This is deliberately
 * BELOW it, because the two sides do not measure the same bytes: `jsonb_out` may
 * re-order keys and normalises whitespace and unicode escapes, so a payload that is
 * 65,536 characters HERE can be a different length THERE. Clearing the server bound
 * by a margin is what makes "the client never reaches the CHECK" true rather than
 * approximately true.
 */
const APPOINTMENT_QUESTIONS_PUSH_BOUND = 60000;

/**
 * The local TEXT column → the value PostgREST should send for a JSONB column.
 *
 * Returns null for absent, blank or unparseable text, for anything that parses to a
 * non-array, and for an array too large for the server's CHECK.
 *
 * ⚠ WHY IT DROPS RATHER THAN SENDS. Both of migration 066's CHECKs on this column
 * are enforced by the SERVER, and a CHECK violation is `23514` — which is in
 * `TERMINAL_SYNC_ERROR_CODES`, so the client quarantines the row IMMEDIATELY with no
 * retry. Sending a payload the server will refuse does not lose the questions, it
 * loses the whole appointment: the row stops syncing, and with it the scheduled
 * time, the in-room draft and every future edit. Leaving the list out of the push
 * is the smaller loss, and it is the only one that is recoverable.
 *
 * ⚠ NULL MEANS "LEAVE THE COLUMN OUT", NEVER "SEND NULL" (CUL-2937). Both callers
 * (`visitQuestionsForPush`, `bookingQuestionsForPush`) spread the column in only for
 * a list. A NULL on the wire overwrites the server's list, so a refused list here
 * would erase the questions another phone wrote.
 *
 * ⚠ AND THE LENGTH HALF IS NOT BELT-AND-BRACES. 066's header called the 64 KB bound
 * reachable "only by a bug or an attacker"; the VV-1 rls-privacy-reviewer MEASURED
 * it at twelve spec-shaped questions of ~5.2 KB each — a paste, not a marathon — and
 * the "~4x the product cap" that claim rested on is a cap no shipped code enforces
 * (VV-2 is not built). This function is what actually keeps a legitimate client off
 * the CHECK. Migration 067 corrects the column comment to say so.
 *
 * When VV-2 ships the question editor it should bound the list at ENTRY too, where
 * the owner can see it happen — a silent drop here is a backstop, never the UX.
 */
function parseQuestionsForPush(raw: string | null): unknown[] | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.warn('[sync] a questions list was not valid JSON, so it was not sent');
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  if (raw.length > APPOINTMENT_QUESTIONS_PUSH_BOUND) {
    // Measured against the LOCAL text, which is what we hold. Bounded below the
    // server's own limit (see the constant), so this fires first and the CHECK
    // stays unreachable.
    console.warn(
      `[sync] a questions list exceeds ${APPOINTMENT_QUESTIONS_PUSH_BOUND} chars, so it was not sent ` +
        '(the row would otherwise be refused with a terminal 23514)',
    );
    return null;
  }
  return parsed;
}

// Compress an image attachment before (re)upload so the sync/ensure paths never
// push a full-res original to storage. The inline log-time upload (app/log.tsx)
// already compresses, but these re-upload paths bypassed it — and because
// ensureEventAttachmentsSynced force-re-uploads local_uri (the ORIGINAL capture,
// persisted for the durable hero) with upsert:true on every AI-analysis trigger,
// that bypass silently clobbered the compressed object with the multi-MB original,
// which then OOM'd analyze-vomit (a 546 memory kill) and left the read stuck.
// Non-images (e.g. a vet-visit PDF) and already-remote rows ('' / non-file
// local_uri) pass through untouched.
//
// CUL-2708 — a failed re-encode THROWS; it never falls back to the original. The
// re-encode is also what strips the photo's EXIF, GPS included, so the original
// carries the place the owner took it, and an event photo can reach a shared vet
// report. The queue drains catch the throw into recordUploadFailure, which reads a
// local (non-Storage) throw as 'rejected': the row spends its retry budget and then
// quarantines with this message as its reason, and the original never goes up.
// ensureEventAttachmentsSynced skips the upload on the same throw and, for a row
// not yet synced, leaves it queued rather than marking it. Same rule the
// capture paths and the medication label drain already follow. Exported for tests.
export async function prepareAttachmentUpload(
  localUri: string,
  mimeType: string,
): Promise<{ uri: string; mimeType: string }> {
  if (localUri?.startsWith('file://') && mimeType?.startsWith('image/')) {
    try {
      return { uri: await compressForUpload(localUri), mimeType: 'image/jpeg' };
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      throw new Error(`attachment re-encode failed: ${reason}`);
    }
  }
  return { uri: localUri, mimeType };
}

export function syncPendingAttachments(): Promise<void> {
  return serializeQueuePush('event_attachments', drainEventAttachmentsQueue);
}

async function drainEventAttachmentsQueue(): Promise<void> {
  const db = getDb();

  // CUL-639 — first, finish removing the photos of removed logs. An unsynced photo
  // whose event is deleted is one whose log was removed mid-upload or by Undo
  // (which re-queues it; lib/attachments.ts has the ruling). Quarantine does not
  // exempt a row here: a photo the owner removed is owed its deletion whether or
  // not its push ever failed. A purge that cannot reach the server keeps the local
  // row, so it is tried again next cycle rather than orphaned.
  const removed = await db.getAllAsync<{ id: string; storage_path: string }>(
    `SELECT a.id, a.storage_path FROM event_attachments a
       JOIN events e ON e.id = a.event_id
      WHERE a.synced = 0 AND e.deleted_at IS NOT NULL
      LIMIT 20`,
  );
  // A photo whose upload chain is still running is the chain's to finish
  // (lib/attachments.ts, withUploadInFlight); the next cycle picks it up if not.
  for (const att of removed) {
    if (!isUploadInFlight(att.id)) await purgeRemovedAttachment(att);
  }

  // Only a live log's photo is pushed. LEFT JOIN, so a photo whose event row is
  // not on this device still goes up as it always did; only a KNOWN removal holds it.
  const mark = landingMark();
  const pending = await db.getAllAsync<{
    id: string; event_id: string; pet_id: string;
    local_uri: string; storage_path: string;
    mime_type: string; taken_at: string | null;
  }>(
    `SELECT a.* FROM event_attachments a
       LEFT JOIN events e ON e.id = a.event_id
      WHERE a.synced = 0 AND a.${NOT_QUARANTINED_SQL} AND e.deleted_at IS NULL
      LIMIT 20`,
  );
  const childCtx = rearmOnlyPushContext('event_attachments', pending, mark);

  for (const att of pending) {
    try {
      const prep = await prepareAttachmentUpload(att.local_uri, att.mime_type);
      await uploadPhoto('nyx-event-attachments', att.storage_path, prep.uri, prep.mimeType);
      const { error } = await supabase.from('event_attachments').upsert({
        id: att.id, event_id: att.event_id, pet_id: att.pet_id,
        storage_path: att.storage_path, mime_type: prep.mimeType, taken_at: att.taken_at,
      }, { onConflict: 'id' });
      // Only mark synced when the row actually landed. Previously the upsert
      // error was ignored and synced was set unconditionally — so a failed
      // upsert (e.g. the event_attachments table not existing in Supabase) left
      // rows flagged "synced" but absent server-side, invisible until something
      // read them back. supabase-js returns errors, it does not throw.
      if (error) {
        console.warn('[sync] event_attachment upsert failed:', error.message);
        await recordChildPushFailure(db, 'event_attachments', att, error, childCtx);
        continue;
      }
      // Marked only while the log is live, in one statement (lib/attachments.ts).
      // Not marked: the log was removed while this push was in flight, so take
      // back down what it just put up.
      if (!(await markAttachmentSyncedIfLive(db, att.id))) await purgeRemovedAttachment(att);
    } catch (e) {
      // B-586 — a thrown upload (413/415/undecodable/missing file) carries no
      // SQLSTATE, so it never reached recordPushFailure and re-uploaded forever,
      // permanently holding one of the 20 slots. Classify the throw so a permanent
      // failure quarantines while a network throw stays free.
      console.warn('[sync] event_attachment upload failed:', e);
      await recordUploadFailure(db, 'event_attachments', att, e);
    }
  }
}

// Force-push a single event's local attachments to Supabase, ignoring the
// `synced` flag. Recovers rows wrongly marked synced before the upsert-error
// fix above — their photo files are already in storage, only the row is
// missing. Used by the AI-analysis trigger so analysis works on events logged
// before the fix, without waiting for (or being skipped by) the queue sweep.
export async function ensureEventAttachmentsSynced(eventId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const db = getDb();
  const atts = await db.getAllAsync<{
    id: string; event_id: string; pet_id: string;
    local_uri: string; storage_path: string;
    mime_type: string; taken_at: string | null; synced: number;
  }>(
    // CUL-639 — never for a removed log: this runs ahead of every per-incident
    // read and re-uploads the photo, so without the join a read on a removed
    // incident would put its photo back on the server.
    `SELECT a.* FROM event_attachments a
       LEFT JOIN events e ON e.id = a.event_id
      WHERE a.event_id = ? AND e.deleted_at IS NULL`,
    [eventId],
  );

  for (const att of atts) {
    // Best-effort re-upload — the file is usually already in storage, so a
    // failure here (e.g. the local file is gone) must not block the row write.
    // Compress first: this force-re-upload path previously pushed the ORIGINAL
    // (uncompressed) capture, clobbering the compressed object and OOM'ing
    // analyze-vomit (546). `prep` is hoisted out of the try so the row upsert
    // (which must run even if the local file is gone) records the mime we
    // actually uploaded — parity with syncPendingAttachments.
    let prep = { uri: att.local_uri, mimeType: att.mime_type };
    try {
      prep = await prepareAttachmentUpload(att.local_uri, att.mime_type);
      await uploadPhoto('nyx-event-attachments', att.storage_path, prep.uri, prep.mimeType);
    } catch (e) {
      console.warn('[sync] attachment re-upload skipped:', e);
      // CUL-2708 — an unsynced photo has no object on the server yet, so writing
      // its row and marking it synced would leave a row with no photo behind it
      // and lift a quarantine the drain set. Leave it to the drain, which charges
      // the failure. Only a row already synced (its object is up) gets the
      // row-only recovery below.
      if (att.synced === 0) continue;
    }
    const { error } = await supabase.from('event_attachments').upsert({
      id: att.id, event_id: att.event_id, pet_id: att.pet_id,
      storage_path: att.storage_path, mime_type: prep.mimeType, taken_at: att.taken_at,
    }, { onConflict: 'id' });
    if (error) {
      console.warn('[sync] ensureEventAttachmentsSynced upsert failed:', error.message);
      await recordPushFailure(db, 'event_attachments', att, error);
      continue;
    }
    // A refusal purges only a photo that was still unsynced: one that had reached
    // the server before its log was removed from the event screen is kept, so
    // Recently deleted (CUL-707) can restore it (PM ruling (a); F1 of the privacy
    // review). Re-uploaded here only because a read was asked for, it is not in flight.
    if (!(await markAttachmentSyncedIfLive(db, att.id)) && att.synced === 0) {
      await purgeRemovedAttachment(att);
    }
  }
}

/** Serialize `food_items.ai_extraction_confidence` (untyped jsonb) for the cache's
 *  TEXT column. Anything that is not a plain object serializes to null — the D10
 *  gate reads null as "no confidence recorded", which suppresses a completeness
 *  claim rather than granting one. */
function serializeConfidence(value: unknown): string | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

export async function refreshFoodCache(): Promise<void> {
  const db = getDb();
  // FR-9, per row (CUL-2947): this is a pull into a table the sign-out wipe empties, and it
  // had no fence at all. The cache has no owner column, so a row written after the wipe was
  // the previous account's food in the next account's picker. Taken BEFORE the first await.
  const epoch = currentSignOutEpoch();
  const stale = () => currentSignOutEpoch() !== epoch;

  // FR-5 (B-354) — scope the catalog pull to this account. Belt-and-braces with
  // the per-account RLS: the SELECT already returns only the caller's own foods,
  // but filtering explicitly is self-documenting and keeps the cache correct even
  // if a client ever runs ahead of the RLS migration (it would otherwise re-cache
  // the whole catalog). No session → nothing to scope the pull to (mirrors the
  // other sync writers' getSession guard).
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  // B-005: pull archived_at too. Archived foods stay in the cache on purpose —
  // they populate the future Archived library section + Restore, and the picker/
  // library reads filter them out locally (archived is NOT filtered on the server
  // pull). ON CONFLICT DO UPDATE below writes archived_at every sync, so a Restore
  // (server archived_at -> NULL) round-trips back to an active cached row.
  // B-351: pull the multi-protein set alongside the derived primary_protein —
  // the cache must mirror both so the disclosure/contaminant surfaces (PRs 4/5)
  // and the Phase B engine read the full exposure, not just proteins[0].
  const { data, error } = await supabase
    .from('food_items')
    .select('id, brand, product_name, format, food_type, primary_protein, proteins, is_novel_protein, is_grain_free, is_prescription, photo_paths, archived_at, ingredients_notes, ai_extraction_confidence')
    .eq('created_by_user_id', session.user.id);

  // Log on failure (CLAUDE.md "no silent failures in sync") — parity with the
  // medication twin below. A null data with no error is a non-error empty catalog.
  if (error || !data) {
    if (error) console.warn('[sync] refreshFoodCache failed:', error.message);
    return;
  }

  const now = new Date().toISOString();
  for (const item of data) {
    if (stale()) break; // FR-9, per row (CUL-2947)
    const photoPath = Array.isArray(item.photo_paths) && item.photo_paths.length > 0
      ? item.photo_paths[0]
      : null;
    // ON CONFLICT DO UPDATE, not INSERT OR REPLACE: REPLACE deletes the whole
    // row and re-inserts, silently nulling any column NOT listed here — notably
    // last_used_at, which is the LOCAL-ONLY recency stamp (no server column to
    // re-hydrate it from, so once nulled it's gone). That reset the recent-foods
    // ordering on every sync. DO UPDATE writes only the server-owned columns and
    // leaves last_used_at intact.
    await db.runAsync(
      `INSERT INTO food_items_cache
        (id, brand, product_name, format, food_type, primary_protein, proteins, is_novel_protein, is_grain_free, is_prescription, photo_path, archived_at, ingredients_notes, ai_extraction_confidence, cached_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         brand = excluded.brand,
         product_name = excluded.product_name,
         format = excluded.format,
         food_type = excluded.food_type,
         primary_protein = excluded.primary_protein,
         proteins = excluded.proteins,
         is_novel_protein = excluded.is_novel_protein,
         is_grain_free = excluded.is_grain_free,
         is_prescription = excluded.is_prescription,
         photo_path = excluded.photo_path,
         archived_at = excluded.archived_at,
         ingredients_notes = excluded.ingredients_notes,
         ai_extraction_confidence = excluded.ai_extraction_confidence,
         cached_at = excluded.cached_at`,
      [item.id, item.brand, item.product_name, item.format, item.food_type ?? null, item.primary_protein ?? null,
       proteinsToCacheText(item.proteins),
       item.is_novel_protein ? 1 : 0, item.is_grain_free ? 1 : 0, item.is_prescription ? 1 : 0, photoPath, item.archived_at ?? null,
       // B-351 slice 4 — the two D10 completeness arms. Stored as the verbatim
       // panel text + the raw jsonb serialized back to JSON text (SQLite has no
       // json type; lib/trialContaminant parses it back, tolerating garbage as
       // "unread"). A row the server has neither reads NULL, which the gate
       // treats as not-captured — never as a clean single-protein food.
       (item as { ingredients_notes?: string | null }).ingredients_notes ?? null,
       serializeConfidence((item as { ai_extraction_confidence?: unknown }).ai_extraction_confidence),
       now]
    );
  }
}

// B-369 — sweep away orphaned in-progress food captures.
//
// food-capture.tsx inserts the owner-locked food_items row BEFORE uploading its
// photos (B-358 — the owner-scoped nyx-food-photos Storage INSERT policy resolves
// each {foodId}/… path to its owner, so the row must exist first or the upload
// 42501s). If the app dies in the narrow window between that insert and extraction
// finishing, the server keeps a row stuck at ai_extraction_status = 'pending' with
// the 'Extracting…' placeholder brand/product — a phantom tile that never resolves
// in the owner's library, because the Edge Function that would flip its status
// never ran.
//
// Extraction is a seconds-long server-side call, so a 'pending' row older than this
// threshold is a dead capture, not one in flight. The status alone does NOT prove a row
// was never confirmed: retrying extraction on a confirmed food writes 'pending' to the
// server, and a retry that dies leaves it there, on a food whose created_at is long past
// the threshold, so this sweep hard-deleted it with its trial and feeding links (CUL-769).
// So the delete also requires the capture's placeholder, PENDING_CAPTURE_LABEL, as both
// brand and product: a food the SERVER saw confirmed carries the owner's names. That is
// narrower than "the owner never confirmed", and the gap is real: commitFood's remote
// write is fire-and-forget, so a confirm lost on a bad connection leaves the placeholder
// on the server, refreshFoodCache writes it back over the local names, and this sweep
// still deletes that food (CUL-1467). A dead capture is un-referenced in the common
// case — the meal is only logged after the confirm step. The threshold is generous on purpose: the
// phantom is untidy, not harmful, and a live capture the owner is slowly editing
// self-heals anyway (commitFood upserts by id, re-creating the row if a sweep removed
// it mid-edit).
//
// The one exception is narrow and self-inflicted, and worth naming rather than
// claiming away: the placeholder is still SELECTABLE from the library while pending
// (the local cache has no ai_extraction_status column to hide it — B-663), so an
// owner who deliberately adds an 'Extracting…' food to a feeding arrangement or a
// trial's allowed set inside this window would have that CASCADE-linked row (018 /
// 040 are ON DELETE CASCADE) swept with it. Accepted here — it requires acting on a
// tile literally titled 'Extracting…' — and the real fix is B-663 (stop showing the
// placeholder at all), which also makes this reap a pure server-row backstop.
//
// A hard DELETE is the right shape here: food_items is per-account and hard-delete
// (B-354 / the 009 food_items_delete policy: `USING (created_by_user_id =
// auth.uid())`), NOT the events-only soft-delete rule. RLS already scopes the
// delete to this account; the explicit created_by_user_id filter is belt-and-braces
// with it and self-documenting.
const STALE_PENDING_FOOD_MS = 30 * 60 * 1000;

export async function reapStalePendingFoods(): Promise<void> {
  // No session → nothing to scope the delete to (mirrors the other sync writers).
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const cutoff = new Date(Date.now() - STALE_PENDING_FOOD_MS).toISOString();
  const { data, error } = await supabase
    .from('food_items')
    .delete()
    .eq('created_by_user_id', session.user.id)
    .eq('ai_extraction_status', 'pending')
    .eq('brand', PENDING_CAPTURE_LABEL)
    .eq('product_name', PENDING_CAPTURE_LABEL)
    .lt('created_at', cutoff)
    .select('id');
  // Log on failure, never throw — this is a best-effort tidy that must not break a
  // sync cycle (CLAUDE.md "no silent failures in sync": a warn, not a swallow).
  if (error) {
    console.warn('[sync] reapStalePendingFoods failed:', error.message);
    return;
  }

  // Drop the reaped rows from the local cache too, so the phantom 'Extracting…'
  // tile disappears THIS cycle. refreshFoodCache only upserts — it never prunes a
  // row the server no longer has — so without this the cache would keep showing a
  // food the server has already deleted.
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length === 0) return;
  const db = getDb();
  const placeholders = ids.map(() => '?').join(',');
  await db.runAsync(`DELETE FROM food_items_cache WHERE id IN (${placeholders})`, ids);
}

// Refresh the account's medication_items library cache (B-117; per-account since
// B-354). The drug-catalog twin of refreshFoodCache: a pull-only sync of the
// account's catalog (no `synced` flag, no watermark — a read-through cache, not a
// per-device queue).
// ON CONFLICT DO UPDATE (never INSERT OR REPLACE) so a future local-only column
// is never silently nulled — the exact footgun refreshFoodCache documents for
// last_used_at. Booleans are coerced BOOLEAN→INTEGER for SQLite; photo_path takes
// photo_paths[0] like food. Inherits refreshFoodCache's single-select shape (and
// thus its implicit PostgREST 1000-row cap — fine for the catalog's scale; if that
// ever bites, paginate both caches together).
export async function refreshMedicationCache(): Promise<void> {
  const db = getDb();
  // FR-9, per row (CUL-2947): as refreshFoodCache. Taken BEFORE the first await.
  const epoch = currentSignOutEpoch();
  const stale = () => currentSignOutEpoch() !== epoch;

  // FR-5 (B-354, D2) — same per-account scoping as refreshFoodCache: the drug
  // catalog is now account-owned too, so pull only this account's medication_items.
  // No session → nothing to scope the pull to.
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const { data, error } = await supabase
    .from('medication_items')
    .select('id, generic_name, brand_name, strength, form, default_route, is_prescription, is_critical, photo_paths, notes')
    .eq('created_by_user_id', session.user.id);

  // Log on failure (don't silently swallow — CLAUDE.md "no silent failures in
  // sync"). A null data is a non-error empty catalog; only `error` is worth a warn.
  if (error || !data) {
    if (error) console.warn('[sync] refreshMedicationCache failed:', error.message);
    return;
  }

  const now = new Date().toISOString();
  for (const item of data) {
    if (stale()) break; // FR-9, per row (CUL-2947)
    const photoPath = Array.isArray(item.photo_paths) && item.photo_paths.length > 0
      ? item.photo_paths[0]
      : null;
    await db.runAsync(
      `INSERT INTO medication_items_cache
        (id, generic_name, brand_name, strength, form, default_route, is_prescription, is_critical, photo_path, notes, cached_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         generic_name = excluded.generic_name,
         brand_name = excluded.brand_name,
         strength = excluded.strength,
         form = excluded.form,
         default_route = excluded.default_route,
         is_prescription = excluded.is_prescription,
         is_critical = excluded.is_critical,
         photo_path = excluded.photo_path,
         notes = excluded.notes,
         cached_at = excluded.cached_at`,
      [item.id, item.generic_name, item.brand_name ?? null, item.strength ?? null,
       item.form ?? null, item.default_route ?? null,
       item.is_prescription ? 1 : 0, item.is_critical ? 1 : 0, photoPath, item.notes ?? null, now]
    );
  }
}

// Flush unsynced free-feeding arrangements to Supabase (B-040 R1). A standing
// fact set/ended from the food-detail toggle (lib/feedingArrangements.ts).
// Mirrors the syncPendingMeals shape: refresh the JWT (Pattern 4), pre-sync the
// referenced food_items so the FK can't reject the row (Pattern 6 — the food may
// have been created offline), upsert last-write-wins (Pattern 5), and only flip
// synced=1 when the row actually landed (Pattern 1). RLS gates the write to the
// owning account; deleted_at rides the upsert payload, never a separate DELETE.
export function syncPendingFeedingArrangements(): Promise<void> {
  return serializeQueuePush('feeding_arrangements', drainFeedingArrangementsQueue);
}

async function drainFeedingArrangementsQueue(): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const db = getDb();

  const unsynced = await db.getAllAsync<{
    id: string; pet_id: string; food_item_id: string; method: string;
    active_from: string | null; active_until: string | null; ended_at: string | null; is_shared: number;
    notes: string | null; deleted_at: string | null; created_at: string; updated_at: string;
  }>(`SELECT * FROM feeding_arrangements WHERE synced = 0 AND ${NOT_QUARANTINED_SQL} LIMIT 100`);

  if (unsynced.length === 0) return;

  // Pattern 6 — ensure every referenced food exists server-side before the
  // arrangement upsert, or the FK constraint rejects it and the queue retries
  // forever.
  const foodIds = [...new Set(unsynced.map((a) => a.food_item_id))];
  await presyncFoodItems(db, session.user.id, foodIds, 'arrangements');

  await pushRows(db, 'feeding_arrangements', unsynced, (a) => ({
    id: a.id, pet_id: a.pet_id, food_item_id: a.food_item_id, method: a.method,
    active_from: a.active_from, active_until: a.active_until,
    // CUL-1396 — the take-up instant. A row this device has not ended pushes null, which
    // is also the server's value for it; a row another device ended reaches this one by
    // hydrate carrying its instant, so an echo of it pushes that instant back unchanged.
    ended_at: a.ended_at ?? null,
    is_shared: Boolean(a.is_shared), notes: a.notes,
    deleted_at: a.deleted_at, created_at: a.created_at, updated_at: a.updated_at,
  }));
}

// Pattern 6 — ensure every referenced medication_items row exists server-side
// before a medications / medication_administrations upsert references it, or the
// FK rejects the row and the queue retries forever (the meals→food_items pre-sync,
// for drugs). ignoreDuplicates so it never clobbers a richer server row
// (photo_paths / ai_extraction_* written by the PR 5 capture path); the booleans
// are coerced INTEGER→BOOLEAN by medicationItemRowToRemote. Best-effort: a failure
// is logged, not thrown — the dependent upsert still tries (and, if the item truly
// isn't there, fails its own FK check and stays queued, Pattern 1).
async function presyncMedicationItems(db: Db, userId: string, itemIds: string[]): Promise<void> {
  if (itemIds.length === 0) return;
  const placeholders = itemIds.map(() => '?').join(',');
  const localItems = await db.getAllAsync<LocalMedicationItem>(
    `SELECT id, generic_name, brand_name, strength, form, default_route,
            is_prescription, is_critical
     FROM medication_items_cache WHERE id IN (${placeholders})`,
    itemIds,
  );
  if (localItems.length === 0) return;
  const { error } = await supabase.from('medication_items').upsert(
    localItems.map((item) => medicationItemRowToRemote(item, userId)),
    { onConflict: 'id', ignoreDuplicates: true },
  );
  if (error) {
    console.warn('[sync] medication_items pre-sync failed:', error.message);
  }
}

// Flush unsynced medication regimens (B-117). Mirrors syncPendingFeedingArrangements:
// refresh the JWT (Pattern 4), pre-sync the referenced medication_items so the FK
// can't reject the row (Pattern 6 — the drug may have been captured offline),
// upsert last-write-wins (Pattern 5), and only flip synced=1 when the row actually
// landed (Pattern 1). RLS gates the write to the owning account. A regimen ends via
// `status`/`ended_at`, never a DELETE.
export function syncPendingMedications(): Promise<void> {
  return serializeQueuePush('medications', drainMedicationsQueue);
}

async function drainMedicationsQueue(): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const db = getDb();

  const mark = landingMark();
  const unsynced = await db.getAllAsync<LocalMedication>(
    `SELECT * FROM medications WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
       AND ${visitLandedSql('medications')} LIMIT 100`,
  );
  if (unsynced.length === 0) return;

  const itemIds = [...new Set(unsynced.map((m) => m.medication_item_id).filter(Boolean))] as string[];
  await presyncMedicationItems(db, session.user.id, itemIds);

  await pushRows(db, 'medications', unsynced, medicationRowToRemote, await childPushContext(db, 'medications', unsynced, mark));
}

// Flush unsynced medication dose-event children (B-117). Mirrors syncPendingMeals
// exactly: the parent `events` row (event_type='medication') and the `medications`
// regimen are both pushed earlier in the SAME syncNow cycle, so their FK targets
// exist server-side by the time this runs. Like meals→events, we lean on that
// call-order for the parents that have a standalone push (events, medications) and
// only PRE-SYNC the dependency with no standalone push (medication_items — the
// food_items analog, created offline at capture). If a parent's push failed this
// cycle, this dose's upsert FK-fails too and stays queued (Pattern 1); both retry
// next cycle, so a dose never lands orphaned. (The regimen's ON DELETE SET NULL
// governs only the separate case of a historical dose surviving a LATER regimen
// deletion — migration 020 — NOT insert ordering: an insert referencing a missing
// regimen is rejected, not nulled.)
//
// DELIBERATELY NOT HELD FOR ITS COURSE, unlike an allowed food for its trial
// (`PARENT_GATED_QUEUES`, lib/syncQueue.ts, says why at length). A dose sent ahead of
// its course is a retryable 23503; a dose held behind it is a held correction, and a
// course reads unsent whenever it has an edit not yet pushed, indefinitely while it
// names a visit that cannot land. A held re-rating left the server saying Given about a
// dose the owner had corrected to Refused (code review of 074fd18).
export function syncPendingMedicationAdministrations(): Promise<void> {
  return serializeQueuePush('medication_administrations', drainMedicationAdministrationsQueue);
}

async function drainMedicationAdministrationsQueue(): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const db = getDb();

  const mark = landingMark();
  const unsynced = await db.getAllAsync<LocalMedicationAdministration>(
    `SELECT * FROM medication_administrations WHERE synced = 0 AND ${NOT_QUARANTINED_SQL} LIMIT 100`,
  );
  if (unsynced.length === 0) return;

  const itemIds = [...new Set(unsynced.map((a) => a.medication_item_id).filter(Boolean))] as string[];
  await presyncMedicationItems(db, session.user.id, itemIds);

  await pushRows(db, 'medication_administrations', unsynced, administrationRowToRemote,
    rearmOnlyPushContext('medication_administrations', unsynced, mark));
}

// CUL-1920 / CUL-2704: push the capture photos that failed to upload at capture
// (offline). One drain, two queues: the medicine label (medication_label_uploads,
// one slot per drug) and the food package photos (food_photo_uploads, front /
// ingredients / barcode). Each queue supplies only what differs: its table, its
// bucket, the item it fills, how to tell a row is this account's, the pre-sync, and
// its slot rule.
//
// Shaped like the vet-visit attachment loop: the object first, the row second, and
// the row marked only once both landed. What every queue shares:
//
//   • The item row may not be on the server yet (capture's own upsert is fire-and-
//     forget, and an offline save loses it), so the drain pre-syncs it first, the
//     same ignoreDuplicates pre-sync the dose and meal pushes use. For food this is
//     also what lets Storage take the upload: the bucket's INSERT policy resolves
//     {foodId}/… to the food's owner, so no row means a refused upload.
//   • photo_paths is written by a targeted UPDATE, never an upsert, so it cannot
//     clobber the owner's confirmed fields. Capture leaves photo_paths out of its own
//     upsert while anything is queued, so a late capture upsert cannot wipe what this
//     wrote either.
//   • A row that is not this account's is never sent. The sign-out wipe deletes both
//     tables, so the only way to reach one is a wipe that failed; Storage would
//     refuse it with a 403, which reads as transient and would retry for ever, so it
//     is parked here as terminal.
//   • A photo the server already holds for the slot wins. The detail screens'
//     "replace" fills the same slot, and an older queued photo must never land over
//     the owner's choice. Each queued photo has its own storage key (capture builds
//     it), so its upload can never overwrite another object; and the photo_paths
//     update is a compare-and-set on the list this pass read, so it applies only if
//     nothing changed since. Lost to a replace that landed first (read or update),
//     the row is retired unsent, and where the bucket grants the owner a DELETE (the
//     label bucket; not the food bucket, see canRemove) the object it uploaded is
//     removed. The
//     detail screens also retire the row themselves for a replace made on this
//     phone. (rls-privacy-reviewer, CUL-1920.) A compare-and-set lost to some OTHER
//     change (a photo added to another slot) costs nothing: the next pass reads again.
//   • The photo is re-encoded with compressForUpload, never prepareAttachmentUpload:
//     that helper uploads the ORIGINAL when compression fails, which would carry the
//     photo's EXIF into the bucket. Here a failed re-encode throws, and the upload
//     classifier spends the budget instead.
//   • A sign-out mid-pass stops it before any further write (the epoch check the
//     pulls use), so nothing the pass learned lands in the next account's store.

interface CapturePhotoRow {
  id: string;
  item_id: string;
  slot: string;
  owner: string;
  local_uri: string;
  storage_path: string;
}

interface CapturePhotoQueue {
  table: 'medication_label_uploads' | 'food_photo_uploads';
  bucket: string;
  /** The upload itself, written per queue so each call names its bucket constant
   *  (lib/storagePolicies.test.ts resolves every uploadPhoto bucket to a literal). */
  send: (storagePath: string, compressedUri: string) => Promise<void>;
  itemTable: 'medication_items' | 'food_items';
  cacheTable: 'medication_items_cache' | 'food_items_cache';
  /** Selects the pending rows as CapturePhotoRow, oldest first. */
  pendingSql: string;
  /** Whether the row is the signed-in account's, and what a row that is not is parked with. */
  owns: (row: CapturePhotoRow, uid: string) => boolean;
  foreignReason: string;
  presync: (db: Db, uid: string, itemIds: string[]) => Promise<void>;
  slotFilled: (held: readonly string[], row: CapturePhotoRow) => boolean;
  /**
   * Whether the bucket lets the owner delete an object, so a photo that lost to a
   * replace can be taken back. nyx-medication-photos grants an owner DELETE (021);
   * nyx-food-photos deliberately does not (046), and a remove there is refused with
   * no error, so the food drain never claims it took anything back.
   */
  canRemove: boolean;
  pathsWith: (held: readonly string[], row: CapturePhotoRow) => string[];
}

const MEDICATION_LABEL_QUEUE: CapturePhotoQueue = {
  table: 'medication_label_uploads',
  bucket: MEDICATION_PHOTOS_BUCKET,
  send: (path, uri) => uploadPhoto(MEDICATION_PHOTOS_BUCKET, path, uri, 'image/jpeg'),
  itemTable: 'medication_items',
  cacheTable: 'medication_items_cache',
  // Keyed by the drug it labels; the path's {uid}/ prefix is the account.
  pendingSql: `SELECT id, id AS item_id, 'label' AS slot, '' AS owner, local_uri, storage_path
                 FROM medication_label_uploads
                WHERE synced = 0 AND ${NOT_QUARANTINED_SQL} ORDER BY created_at LIMIT 20`,
  owns: (row, uid) => row.storage_path.startsWith(`${uid}/`),
  foreignReason: 'label belongs to another account',
  presync: presyncMedicationItems,
  // One label per drug: any label held fills the slot.
  slotFilled: (held) => held.length > 0,
  canRemove: true,
  pathsWith: (_held, row) => [row.storage_path],
};

const FOOD_PHOTO_QUEUE: CapturePhotoQueue = {
  table: 'food_photo_uploads',
  bucket: FOOD_PHOTOS_BUCKET,
  send: (path, uri) => uploadPhoto(FOOD_PHOTOS_BUCKET, path, uri, 'image/jpeg'),
  itemTable: 'food_items',
  cacheTable: 'food_items_cache',
  // A food path ({foodId}/…) names no account, so the row carries the one that took it.
  pendingSql: `SELECT id, food_item_id AS item_id, slot, owner_user_id AS owner, local_uri, storage_path
                 FROM food_photo_uploads
                WHERE synced = 0 AND ${NOT_QUARANTINED_SQL} ORDER BY created_at LIMIT 20`,
  owns: (row, uid) => row.owner === uid,
  foreignReason: 'photo belongs to another account',
  presync: (db, uid, itemIds) => presyncFoodItems(db, uid, itemIds, 'capture photos'),
  slotFilled: (held, row) => foodSlotFilled(held, row.slot),
  // The lost photo stays in the owner's own {foodId}/ prefix, named by no row, until the
  // account's deletion sweeps the prefix.
  canRemove: false,
  pathsWith: (held, row) => foodPathsWith(held, row.storage_path),
};

export function syncPendingMedicationLabels(): Promise<void> {
  return serializeQueuePush('medication_label_uploads', () => drainCapturePhotoQueue(MEDICATION_LABEL_QUEUE));
}

export function syncPendingFoodPhotos(): Promise<void> {
  return serializeQueuePush('food_photo_uploads', () => drainCapturePhotoQueue(FOOD_PHOTO_QUEUE));
}

// A text[] as the literal PostgREST compares it against: `{a,b}`. Each element is
// double-quoted (with " and \ escaped) so a path holding a comma or brace still
// names one element.
export function pgTextArrayLiteral(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/[\\"]/g, (c) => `\\${c}`)}"`).join(',')}}`;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

async function drainCapturePhotoQueue(q: CapturePhotoQueue): Promise<void> {
  const epoch = currentSignOutEpoch();
  const stale = () => currentSignOutEpoch() !== epoch;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const uid = session.user.id;

  const db = getDb();
  const pending = await db.getAllAsync<CapturePhotoRow>(q.pendingSql);
  if (pending.length === 0) return;

  const own = pending.filter((r) => q.owns(r, uid));
  for (const r of pending) {
    if (stale()) return;
    if (!own.includes(r)) {
      await applyFailurePolicy(db, q.table, r, 'terminal', q.foreignReason);
    }
  }
  if (own.length === 0) return;

  await q.presync(db, uid, [...new Set(own.map((r) => r.item_id))]);

  const readHeld = async (itemId: string) => {
    const res = await supabase.from(q.itemTable).select('photo_paths').eq('id', itemId).maybeSingle();
    const raw = (res.data as { photo_paths?: unknown[] | null } | null)?.photo_paths ?? [];
    // A non-text element (a NULL inside the array) would throw in the slot check and
    // abort every sync cycle. Read past it: the compare-and-set then never matches the
    // real array, which costs an attempt per pass, so the row parks rather than loops.
    const held = raw.filter((p): p is string => typeof p === 'string');
    return { error: res.error, visible: res.data != null, held };
  };

  for (const row of own) {
    if (stale()) return;

    const current = await readHeld(row.item_id);
    if (current.error) {
      console.warn(`[sync] ${q.table} read failed:`, current.error.message);
      await recordPushFailure(db, q.table, row, current.error);
      continue;
    }
    if (q.slotFilled(current.held, row)) {
      // The slot is filled (a replace on a detail screen, here or on another phone,
      // or this drain's own earlier pass): retire the row unsent.
      if (stale()) return;
      await markSyncedInsertOnly(db, q.table, [row.id]);
      continue;
    }

    try {
      const compressed = await compressForUpload(row.local_uri);
      await q.send(row.storage_path, compressed);
    } catch (e) {
      // A network throw costs nothing (the offline case); a permanent one, or a
      // re-encode that failed, spends the budget and quarantines (B-586).
      console.warn(`[sync] ${q.table} upload failed:`, e);
      if (stale()) return;
      await recordUploadFailure(db, q.table, row, e);
      continue;
    }
    if (stale()) return;

    const next = q.pathsWith(current.held, row);
    const { data, error } = await supabase
      .from(q.itemTable)
      .update({ photo_paths: next })
      .eq('id', row.item_id)
      .eq('photo_paths', pgTextArrayLiteral(current.held))
      .select('id');
    if (stale()) return;
    if (error) {
      console.warn(`[sync] ${q.table} photo_paths update failed:`, error.message);
      await recordPushFailure(db, q.table, row, error);
      continue;
    }
    if (!data || data.length === 0) {
      // No row matched: a replace filled the slot after the read above (the photo
      // lost; retire it and take back its object), the list changed some other way
      // (the next pass reads it again), or the update was refused or the row is not
      // visible to this account (an honest failure that costs an attempt).
      const after = await readHeld(row.item_id);
      if (stale()) return;
      if (!after.error && q.slotFilled(after.held, row)) {
        if (q.canRemove) {
          const { error: removeErr } = await supabase.storage.from(q.bucket).remove([row.storage_path]);
          if (removeErr) console.warn(`[sync] superseded ${q.table} photo not removed:`, removeErr.message);
        }
        await markSyncedInsertOnly(db, q.table, [row.id]);
        continue;
      }
      // Visible, unfilled, and the list MOVED: the compare-and-set lost to another
      // change, which costs nothing, and the next pass reads again. Visible and
      // UNCHANGED means the update itself was refused: that costs an attempt like an
      // RLS-hidden row, so the budget still bounds it.
      if (!after.error && after.visible && !sameList(after.held, current.held)) continue;
      await recordPushFailure(db, q.table, row, RLS_FILTERED_ERROR);
      continue;
    }

    // The photo is on the server and the row names it: only now does the cache claim
    // it, as the list's first photo (every reader's picture). A cache row that is gone
    // (changes 0) is left to the cache refresh, which pulls the row this update just
    // wrote at the end of the same sync cycle.
    await db.runAsync(
      `UPDATE ${q.cacheTable} SET photo_path = ? WHERE id = ?`,
      [next[0] ?? null, row.item_id],
    );
    await markSyncedInsertOnly(db, q.table, [row.id]);
  }
}

// ── Diet-trial mirror push (B-417 PR 2) ──────────────────────────────────────
//
// The diet-trial writers were the FIRST to need `.select('id')` + a set
// comparison + per-row isolation + a quarantine, because migration 040's UNIQUE
// active-trial index gave this codebase its first permanently-unacceptable row.
// B-398 established that none of that was trial-specific — every batch writer had
// the same wedge — so pushDietTrialRows was generalised into `pushRows` above and
// these two writers now use it unchanged. See pushRows for the argument.

// Flush unsynced diet trials (B-417). Refresh the JWT (Pattern 4), pre-sync the
// referenced food so the FK can't reject the row (Pattern 6), upsert last-write-
// wins (Pattern 5), and only flip synced=1 for rows that actually landed
// (Pattern 1, sharpened — see pushRows). RLS gates the write to the
// owning account. A trial ends via `status`/`ended_at`, never a DELETE.
export function syncPendingDietTrials(): Promise<void> {
  return serializeQueuePush('diet_trials', drainDietTrialsQueue);
}

async function drainDietTrialsQueue(): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const db = getDb();
  const mark = landingMark();
  const unsynced = await db.getAllAsync<LocalDietTrial>(DIET_TRIAL_PUSH_QUEUE_SQL);
  if (unsynced.length === 0) return;

  const foodIds = [...new Set(unsynced.map((t) => t.food_item_id).filter(Boolean))] as string[];
  await presyncFoodItems(db, session.user.id, foodIds, 'diet trial');

  const landed = await pushEndingTrialsFirst(db, unsynced, mark);

  // An allowed food waits for its trial to land (`parentLandedSql`), and only this drain
  // knows when one has. A trial the server already holds still reads unsent while an edit
  // to it is in flight (a longer window, a protein, a visit link), so a food added in the
  // meantime is held, and its own push has come and gone. Nothing else would send it
  // again until the next foreground (code review of 074fd18). So whenever a trial lands,
  // the foods queue runs once more, through its public entry point (C-24). That includes
  // a run whose starting pass was held back: the ending trials that did land release
  // their own foods.
  if (landed.size > 0) {
    syncPendingDietTrialFoods().catch((e) =>
      console.warn('[sync] diet_trial_foods push after a trial landed failed (queued):', e),
    );
  }
}

/** The trials push, in the two ordered passes below. Returns every trial that landed,
 *  from either pass. */
async function pushEndingTrialsFirst(db: Db, unsynced: LocalDietTrial[], mark: number): Promise<Set<string>> {
  // TWO PASSES, ENDING TRIALS FIRST — the wire half of PR 3's "complete-then-start
  // must be ORDERED" (§3.3). Migration 040 made the active-trial index UNIQUE, so
  // an owner who ends one trial and starts another while offline queues two rows
  // that CANNOT both be active server-side. Sent in one batch, the new row's
  // insert can be evaluated before the old row's status update and comes back
  // 23505 — which this file classifies as TERMINAL, so the new trial would be
  // quarantined and the owner would be left with the trial they just ended.
  //
  // Splitting the batch makes the ordering explicit rather than dependent on how
  // Postgres happens to evaluate a multi-row upsert. Cost is one extra request in
  // the rare cycle that carries both; every other cycle has one non-empty pass and
  // is unchanged.
  //
  // AND THE SECOND PASS IS GATED ON THE FIRST — two ordered calls are not enough.
  // pushRows does not throw on a transient failure (a flap, a 503, a
  // PGRST301: none carry a terminal code), so an unconditional second pass would
  // send the STARTING row into a server where the old trial is still `active`,
  // earn a 23505, and quarantine the new trial permanently — the precise outcome
  // the ordering exists to prevent, reached by the ordering itself. Holding the
  // starting rows costs one cycle; they are still queued and retry next flush,
  // by which time the ending row has either landed or been quarantined (and a
  // quarantined row drops out of the queue, so this cannot starve).
  const childCtx = await childPushContext(db, 'diet_trials', unsynced, mark);
  const ending = unsynced.filter((t) => t.status !== 'active');
  const starting = unsynced.filter((t) => t.status === 'active');
  const landed = new Set<string>();

  if (ending.length > 0) {
    const endingLanded = await pushRows(db, 'diet_trials', ending, dietTrialRowToRemote, childCtx);
    endingLanded.forEach((id) => landed.add(id));
    const stuck = ending.filter((t) => !endingLanded.has(t.id));
    if (stuck.length > 0) {
      console.warn(
        `[sync] diet_trials: ${stuck.length} ending trial(s) did not land — ` +
        'holding the starting rows this cycle so they cannot 23505',
      );
      return landed;
    }
  }
  if (starting.length > 0) {
    (await pushRows(db, 'diet_trials', starting, dietTrialRowToRemote, childCtx)).forEach((id) => landed.add(id));
  }
  return landed;
}

// Flush unsynced allowed-set rows (B-417). Runs AFTER syncPendingDietTrials in
// the same cycle so the parent trial exists server-side before its children
// reference it — the meals→events ordering rule. And the queue read holds a child
// whose trial is still waiting to land (DIET_TRIAL_FOOD_PUSH_QUEUE_SQL,
// `parentLandedSql`), because a child sent first is NOT a retry: migration 041's
// same-pet trigger runs ahead of the foreign key and refuses it with 23514, which is
// terminal, so the allowed set would be quarantined on its first try. A trial can
// wait a while (behind the visit it names, beside a sibling trial that does, or just
// with an edit in flight), so the order of these two calls is not enough on its own;
// and a food held that way is sent by drainDietTrialsQueue once its trial lands.
export function syncPendingDietTrialFoods(): Promise<void> {
  return serializeQueuePush('diet_trial_foods', drainDietTrialFoodsQueue);
}

async function drainDietTrialFoodsQueue(): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const db = getDb();
  const mark = landingMark();
  const unsynced = await db.getAllAsync<LocalDietTrialFood>(DIET_TRIAL_FOOD_PUSH_QUEUE_SQL);
  if (unsynced.length === 0) return;

  const foodIds = [...new Set(unsynced.map((f) => f.food_item_id))];
  await presyncFoodItems(db, session.user.id, foodIds, 'diet trial foods');

  await pushRows(db, 'diet_trial_foods', unsynced, dietTrialFoodRowToRemote, await childPushContext(db, 'diet_trial_foods', unsynced, mark));
}

// ── Notification-preferences mirror push (B-661 PR 2) ────────────────────────
//
// Flush unsynced notification preferences. Refresh the JWT (Pattern 4) and upsert
// last-write-wins (Pattern 5), only flipping synced = 1 for rows that actually
// landed (Pattern 1, via pushRows). RLS gates the write to the owning account.
//
// The account owner (user_id) is stamped from the session by the mapper — it is
// NOT stored locally (the mirror is single-account) and is required by the server
// column + the RLS WITH CHECK. No pre-sync and no FK ordering in v1: pet_id is
// NULL (account-wide, §4), and the only server FK a NULL-pet row has is to
// auth.users — the session user, which exists by construction. A preference is
// turned off (enabled = false), never deleted, so there is no DELETE path here.
export function syncPendingNotificationPreferences(): Promise<void> {
  return serializeQueuePush('notification_preferences', drainNotificationPreferencesQueue);
}

async function drainNotificationPreferencesQueue(): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;

  const db = getDb();
  const unsynced = await db.getAllAsync<LocalNotificationPreference>(
    NOTIFICATION_PREFERENCE_PUSH_QUEUE_SQL,
  );
  if (unsynced.length === 0) return;

  await pushRows(db, 'notification_preferences', unsynced, (p) =>
    notificationPreferenceRowToRemote(p, session.user.id),
  );
}

// ============================================================
// Down-sync / hydration (B-054 Phase 1 + Phase 3)
// ============================================================
//
// The inverse of the syncPending* push functions: pull the account's rows from
// Supabase into local SQLite so a second device — or the same user on a fresh
// install / new phone — sees the shared history instead of an empty log.
//
// Phase 3 (FR-3 / FR-8): pulls are now INCREMENTAL — each table keeps a per-table
// high-water mark (lib/db.ts sync_watermarks) and asks Supabase only for rows
// changed since, so a foreground re-sync no longer re-downloads the whole history
// (cold start, watermark = null, still pulls everything). And because the one
// place we hard-delete (the food-deletion meal cascade) can't be observed by a
// pull, reconcileDeletedMeals drops ghost meals by absence. See lib/hydration.ts
// for the watermark-boundary and absence-guard arguments.
//
// RLS already scopes every target table to the owning account
// (pet_id → pets.user_id = auth.uid()), so a plain SELECT returns exactly this
// account's rows across all of its pets — no client-side pet filter needed
// (and multi-pet hydrates in one pass, per requirements §10).
//
// Write strategy avoids a SQLite footgun: `INSERT OR REPLACE` is a DELETE +
// INSERT, which would fire ON DELETE CASCADE and wipe a hydrated event's local
// meals/attachments. We use `ON CONFLICT(id) DO UPDATE` (in-place, no cascade)
// for mutable tables and `DO NOTHING` for insert-only ones. Rows arriving from
// the server are written with synced = 1 (they are, by definition, in sync).
//
// The reconcile decision (naive Phase-1 guard: insert-if-absent, else
// replace-if-strictly-newer) lives in the pure lib/hydration.ts so it is
// unit-tested; trigger-correct LWW is Phase 2 (§5.2 FR-5).

// The supabase client is created without generated DB types, so select()
// results degrade to a loose error sentinel — we cast each pull to a concrete
// row shape. These mirror the server columns (docs/nyx-schema-v1_0.sql +
// migrations 003/007/011/012/016).
interface RemoteEvent {
  id: string; pet_id: string; event_type: string; occurred_at: string;
  severity: number | null; notes: string | null; source: string | null;
  occurred_at_source: string | null; occurred_at_confidence: string | null;
  occurred_at_earliest: string | null; occurred_at_latest: string | null;
  deleted_at: string | null; created_at: string; updated_at: string;
  logged_via: string | null; // B-289 — capture-surface provenance (migration 038)
}
interface RemoteMeal {
  id: string; event_id: string; pet_id: string; food_item_id: string | null;
  quantity: string | null; is_full_portion: boolean | null; notes: string | null;
  created_at: string; updated_at: string; intake_rating: string | null;
  logged_via: string | null; // B-289
  component_count: number | null; // migration 105
}
interface RemoteMealComponent {
  id: string; pet_id: string; event_id: string; position: number;
  food_item_id: string | null; food_label: string; share: number | string | null;
  share_source: string; amount_value: number | string | null; amount_unit: string | null;
  created_at: string; updated_at: string; deleted_at: string | null;
}
interface RemoteWeightCheck {
  id: string; event_id: string; pet_id: string; weight_kg: number;
  notes: string | null; source: string; source_basis: string; // migration 081
  created_at: string; updated_at: string;
}
interface RemoteLook {
  id: string; event_id: string; pet_id: string; outcome: string; local_day: string;
  words: string[] | null; vocab_version: number | null; notes: string | null;
  created_at: string; updated_at: string;
}
interface RemoteIntakeCheck {
  id: string; pet_id: string; event_id: string; since: string; form: string; answer: string;
  answered_at: string; created_at: string; updated_at: string; deleted_at: string | null;
}
interface RemoteEventAttachment {
  id: string; event_id: string; pet_id: string; storage_path: string;
  mime_type: string | null; taken_at: string | null; sort_order: number | null; created_at: string;
}
interface RemoteVetVisit {
  id: string; pet_id: string; visited_at: string; clinic_name: string | null;
  vet_name: string | null; reason: string | null; notes: string | null;
  next_visit_at: string | null; deleted_at: string | null; // CUL-899 (migration 066)
  // CUL-2765 (migration 122). NOT NULL server-side. A row arriving without it is stored NULL,
  // "unknown", which every exam reader skips: never defaulted to an exam.
  channel: string | null; contacted_at: string | null;
  // CUL-2931 (migration 124). JSONB server-side, so PostgREST hands back the parsed value;
  // `unknown` because an array is the only shape hydration will store.
  questions?: unknown;
  created_at: string; updated_at: string;
}
interface RemoteVetAppointment {
  id: string; pet_id: string; scheduled_at: string;
  clinic_name: string | null; vet_name: string | null; reason: string | null;
  // JSONB server-side; PostgREST hands back the parsed value, which is re-serialised
  // on the way into the local TEXT column.
  questions: unknown; notes_draft: string | null;
  vet_visit_id: string | null; cancelled_at: string | null; deleted_at: string | null;
  created_at: string; updated_at: string;
}
interface RemoteVetVisitAttachment {
  id: string; vet_visit_id: string; pet_id: string; storage_path: string;
  mime_type: string | null; taken_at: string | null; sort_order: number | null; created_at: string;
}
interface RemoteVetDocument {
  id: string; pet_id: string; vet_visit_id: string | null; document_group_id: string;
  kind: string; title: string | null; document_date: string | null; notes: string | null;
  source: string; source_filename: string | null; // B-546 (migration 048)
  storage_path: string; mime_type: string; file_size_bytes: number | null;
  page_index: number | null; deleted_at: string | null; created_at: string; updated_at: string;
}
interface RemoteFeedingArrangement {
  id: string; pet_id: string; food_item_id: string; method: string | null;
  active_from: string | null; active_until: string | null; is_shared: boolean | null;
  ended_at?: string | null; // CUL-1396 / migration 076
  notes: string | null; deleted_at: string | null; created_at: string; updated_at: string;
}
interface RemoteMedication {
  id: string; pet_id: string; medication_item_id: string | null; drug_name: string;
  dose_amount: string | null; route: string | null; doses_per_day: number | null;
  schedule_notes: string | null; indication: string | null; prescribed_by: string | null;
  started_at: string; target_duration_days: number | null;
  target_duration_doses: number | null; // B-618 — the doses-denominated sibling (migration 049)
  status: string;
  ended_at: string | null; notes: string | null;
  vet_visit_id: string | null; // CUL-899 VV-1 — provenance only (migration 066)
  visit_origin?: string | null; // CUL-3037 (migration 130)
  created_at: string; updated_at: string;
}
interface RemoteMedicationAdministration {
  id: string; event_id: string; pet_id: string; medication_id: string | null;
  medication_item_id: string | null; adherence: string | null; dose_amount: string | null;
  how_given: string | null; // B-156 — vehicle (dose_route_vehicle enum, migration 022)
  paired_event_id: string | null; // B-156 Slice C — combo link (events.id, migration 023)
  notes: string | null; created_at: string; updated_at: string;
  logged_via: string | null; // B-289
}
interface RemoteDietTrial {
  id: string; pet_id: string; food_item_id: string | null; started_at: string;
  target_duration_days: number; status: string; completed_at: string | null;
  vet_name: string | null; notes: string | null;
  // migration 040.
  food_label: string | null; indication: string | null; phase: string;
  outcome: string | null; outcome_notes: string | null; stopped_reason: string | null;
  ended_at: string | null; transition_started_at: string | null;
  // migration 053 (B-704) — owner-stated trial protein + its provenance stamp.
  target_protein: string | null; target_protein_set_at: string | null;
  // migration 068 (CUL-1039) — window provenance. `vet_directed` arrives as a JSON
  // BOOLEAN and is stored as INTEGER (SQLite has none); NULL stays NULL on the way
  // down, never normalised to false (§5.1's two-sided rule).
  target_duration_days_initial: number | null;
  target_duration_set_at: string | null;
  target_duration_vet_directed: boolean | null;
  vet_visit_id: string | null; // CUL-899 VV-1 — provenance only (migration 066)
  visit_origin?: string | null; // CUL-3037 (migration 130)
  created_at: string; updated_at: string;
}
interface RemoteDietTrialFood {
  id: string; diet_trial_id: string; pet_id: string; food_item_id: string;
  role: string; food_label: string; allowed_from: string; allowed_until: string | null;
  deleted_at: string | null; created_at: string; updated_at: string;
}
interface RemoteNotificationPreference {
  // user_id is NOT pulled — the mirror is single-account and stores no owner (the
  // push mapper stamps it from the session). enabled + use_pet_name are Postgres
  // booleans → JS booleans; fire_local_time is WALL-CLOCK 'HH:MM', not a timestamp
  // (B-661 §4). use_pet_name is the DR-6 warmth opt-in (migration 058).
  id: string; pet_id: string | null; category: string;
  enabled: boolean; use_pet_name: boolean; fire_local_time: string;
  created_at: string; updated_at: string;
}

async function hydrateEvents(db: Db, stale: () => boolean): Promise<boolean> {
  // FR-3: pull only events changed since the last successful pull, with the
  // commit-skew safety overlap (see watermarkQueryFloor).
  const since = await getWatermark('events');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteEvent>(
    'events',
    'id, pet_id, event_type, occurred_at, severity, notes, source, ' +
      'occurred_at_source, occurred_at_confidence, occurred_at_earliest, occurred_at_latest, ' +
      'deleted_at, created_at, updated_at, logged_via',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows) return false;
  if (rows.length === 0) return true; // read, and the server holds none: still a pull

  const localById = await loadLocalRowMeta(db, 'events', rows.map((r) => r.id), 'updated_at');
  if (stale()) return false;
  await rearmChildrenOfServerParents(db, 'events', rows);
  // FR-4: server-time LWW — replace only when remote is strictly newer (see
  // lib/hydration.ts header for the accepted failure mode). FR-7: soft-deletes
  // ride along on the deleted_at column, hidden by the WHERE deleted_at IS NULL reads.
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return false; // FR-9: signed out during the fetch — don't write to a wiped store.
  for (const e of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    await db.runAsync(
      `INSERT INTO events
        (id, pet_id, event_type, occurred_at, severity, notes, source,
         occurred_at_source, occurred_at_confidence, occurred_at_earliest, occurred_at_latest,
         logged_via, deleted_at, created_at, updated_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         pet_id=excluded.pet_id, event_type=excluded.event_type, occurred_at=excluded.occurred_at,
         severity=excluded.severity, notes=excluded.notes, source=excluded.source,
         occurred_at_source=excluded.occurred_at_source,
         occurred_at_confidence=excluded.occurred_at_confidence,
         occurred_at_earliest=excluded.occurred_at_earliest,
         occurred_at_latest=excluded.occurred_at_latest,
         logged_via=excluded.logged_via,
         deleted_at=excluded.deleted_at, created_at=excluded.created_at,
         updated_at=excluded.updated_at, synced=1
       WHERE events.synced = 1`,
      [
        e.id, e.pet_id, e.event_type, e.occurred_at, e.severity ?? null, e.notes ?? null,
        e.source ?? 'manual', e.occurred_at_source ?? 'manual',
        e.occurred_at_confidence ?? null, e.occurred_at_earliest ?? null, e.occurred_at_latest ?? null,
        e.logged_via ?? 'app', e.deleted_at ?? null, e.created_at, e.updated_at,
      ],
    );
  }
  // FR-3: advance the watermark to the max updated_at we OBSERVED this pull (all
  // fetched rows, not just the ones we wrote — a row we skipped under LWW has
  // still been seen; the commit-skew overlap, not max-vs-written, is what keeps a
  // late-committing row from being lost). Persist only after the writes above
  // succeed; a throw mid-loop leaves the old watermark and the next cycle re-pulls
  // from there. Re-check stale() so a sign-out + wipe landing between the last
  // write and here can't re-insert the old account's watermark into the just-
  // cleared table (which would make the next account's login a wrong incremental).
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return false;
  if (wm) await setWatermark('events', wm);
  return true;
}

async function hydrateMeals(db: Db, stale: () => boolean): Promise<void> {
  // Meals now carry updated_at (B-055 / migration 016), so they reconcile by the
  // same server-time LWW as events: insert when absent, else replace only when
  // the remote row is strictly newer. This retires the Phase-1 'refresh-if-synced'
  // synced-flag proxy — a real timestamp protects a pending local edit (its
  // updated_at is newer than the stale remote, and push-before-pull sends it up
  // first regardless) AND lets a converged row take a genuine remote correction.
  // The clinically load-bearing intake_rating now propagates by authorship-ish
  // order, not by an absence heuristic. Runs after hydrateEvents so the parent
  // event exists before the FK-bearing meal row lands (FR-2 / edge case 10).
  // FR-3: incremental on meals.updated_at (B-055 / migration 016), with overlap.
  const since = await getWatermark('meals');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteMeal>(
    'meals',
    'id, event_id, pet_id, food_item_id, quantity, is_full_portion, notes, created_at, updated_at, intake_rating, logged_via, component_count',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;

  const localById = await loadLocalRowMeta(db, 'meals', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  for (const m of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    // DO UPDATE refreshes the mutable fields only; identity columns (event_id,
    // pet_id) are immutable and left untouched. The `WHERE meals.synced = 1`
    // backstop (B-055) is defense-in-depth: the pure reconcile already protects a
    // pending local edit by LWW, but this guarantees a hydrate write can never
    // overwrite a row with an unpushed local edit even if the in-memory filter is
    // ever bypassed (the synced column is a clean 0/1 int, so unlike a timestamp
    // it's safe to compare in SQL — no parseTs format trap).
    await db.runAsync(
      `INSERT INTO meals
        (id, event_id, pet_id, food_item_id, quantity, is_full_portion, notes, logged_via, created_at, updated_at, intake_rating, component_count, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         food_item_id=excluded.food_item_id, quantity=excluded.quantity,
         is_full_portion=excluded.is_full_portion, notes=excluded.notes,
         logged_via=excluded.logged_via,
         intake_rating=excluded.intake_rating, component_count=excluded.component_count,
         updated_at=excluded.updated_at, synced=1
       WHERE meals.synced = 1`,
      [
        m.id, m.event_id, m.pet_id, m.food_item_id ?? null, m.quantity ?? 'unknown',
        m.is_full_portion === null || m.is_full_portion === undefined ? null : (m.is_full_portion ? 1 : 0),
        m.notes ?? null, m.logged_via ?? 'app', m.created_at, m.updated_at, m.intake_rating ?? null,
        m.component_count ?? null,
      ],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('meals', wm);
}

async function hydrateMealComponents(db: Db, stale: () => boolean): Promise<void> {
  // Mixed meals row 2 (CUL-2051): incremental on updated_at, the intake_checks shape. Runs
  // after hydrateMeals, so a bowl's parent rows are present for the readers that join them
  // (spec §3 point 4). A food taken out travels as deleted_at; a hard delete (the events
  // and pets cascades) is caught by reconcileDeletedMealComponents. EXPLICIT COLUMN LIST.
  const since = await getWatermark('meal_components');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteMealComponent>(
    'meal_components',
    'id, pet_id, event_id, position, food_item_id, food_label, share, share_source, amount_value, amount_unit, created_at, updated_at, deleted_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;
  const localById = await loadLocalRowMeta(db, 'meal_components', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return;
  const num = (v: number | string | null) => (v === null || v === undefined ? null : Number(v));
  for (const r of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    // The mutable fields only (105 freezes id, pet_id, event_id and position). The
    // `WHERE ...synced = 1` backstop never clobbers a row with an unpushed local edit.
    await db.runAsync(
      `INSERT INTO meal_components
        (id, pet_id, event_id, position, food_item_id, food_label, share, share_source,
         amount_value, amount_unit, created_at, updated_at, deleted_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         food_item_id=excluded.food_item_id, food_label=excluded.food_label,
         share=excluded.share, share_source=excluded.share_source,
         amount_value=excluded.amount_value, amount_unit=excluded.amount_unit,
         updated_at=excluded.updated_at, deleted_at=excluded.deleted_at, synced=1
       WHERE meal_components.synced = 1`,
      [
        r.id, r.pet_id, r.event_id, r.position, r.food_item_id ?? null, r.food_label,
        num(r.share), r.share_source, num(r.amount_value), r.amount_unit ?? null,
        r.created_at, r.updated_at, r.deleted_at ?? null,
      ],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('meal_components', wm);
}

async function hydrateWeightChecks(db: Db, stale: () => boolean): Promise<void> {
  // B-186 — the weight-measurement child, reconciled like meals: incremental
  // server-time LWW on updated_at with the commit-skew overlap, replace only when
  // the remote row is strictly newer (a pending local edit isn't clobbered;
  // push-before-pull ships it up first regardless). Runs AFTER hydrateEvents so the
  // FK-bearing parent event (weight_checks.event_id → events ON DELETE CASCADE)
  // exists locally before the child lands (the meals ordering rule / FR-2).
  // identity columns (event_id, pet_id) are immutable and left untouched by
  // DO UPDATE. No absence pass: a weight check is only ever SOFT-deleted via its
  // parent event's deleted_at (which propagates through hydrateEvents), so there is
  // no hard-delete a pull can't observe (unlike meals + the food cascade).
  const since = await getWatermark('weight_checks');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteWeightCheck>(
    'weight_checks',
    'id, event_id, pet_id, weight_kg, notes, source, source_basis, created_at, updated_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;

  const localById = await loadLocalRowMeta(db, 'weight_checks', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  for (const w of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    // DO UPDATE refreshes the mutable fields only (weight_kg, notes, and 081's
    // source + source_basis, which an owner correction changes); identity
    // columns (event_id, pet_id) and created_at are immutable and deliberately
    // omitted from the SET — created_at appears in the column list for the INSERT
    // branch only, so that asymmetry is correct, not B-057 drift (mirrors
    // hydrateMeals). The `WHERE ...synced = 1` backstop guarantees a hydrate write
    // never clobbers a row with an unpushed local edit.
    await db.runAsync(
      `INSERT INTO weight_checks
        (id, event_id, pet_id, weight_kg, notes, source, source_basis, created_at, updated_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         weight_kg=excluded.weight_kg, notes=excluded.notes,
         source=excluded.source, source_basis=excluded.source_basis,
         updated_at=excluded.updated_at, synced=1
       WHERE weight_checks.synced = 1`,
      [w.id, w.event_id, w.pet_id, w.weight_kg, w.notes ?? null, w.source, w.source_basis,
        w.created_at, w.updated_at],
    );
  }
  // Migration 081 (CUL-1412) — fill the source label from the server for every row fetched,
  // whether or not LWW rewrote it: the CUL-1396 shape. The re-pull after the column upgrade
  // (COLUMN_UPGRADES `rehydrate`) returns rows whose `updated_at` equals the local copy, which
  // `reconcileBatch` rightly leaves alone, so without this an upgraded phone keeps the default
  // where the server holds another device's label, and its next push of a weight edit would
  // send that stale default back up. Only a synced row: its content is the server's, so the
  // server's current label is the right one; an unpushed edit is never touched. No
  // `updated_at` comparison (two spellings of one instant do not compare as text, C-40), no
  // `updated_at` write, nothing queued.
  if (stale()) return;
  for (const w of rows) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    if (!w.source || !w.source_basis) continue;
    await db.runAsync(
      `UPDATE weight_checks SET source = ?, source_basis = ?
       WHERE id = ? AND synced = 1 AND (source IS NOT ? OR source_basis IS NOT ?)`,
      [w.source, w.source_basis, w.id, w.source, w.source_basis],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('weight_checks', wm);
}

async function hydrateLooks(db: Db, stale: () => boolean): Promise<void> {
  // CUL-868 — Noticed's child, reconciled like weight_checks: incremental server-time
  // LWW on updated_at with the commit-skew overlap, replace only when the remote row
  // is strictly newer (a pending local edit isn't clobbered; push-before-pull ships it
  // up first regardless). Runs AFTER hydrateEvents so the FK-bearing parent event
  // exists locally before the child lands. Identity columns (event_id, pet_id) are
  // immutable and left untouched by DO UPDATE.
  //
  // No absence pass: a look is only ever SOFT-deleted through its parent event's
  // deleted_at (which propagates through hydrateEvents), so there is no hard-delete a
  // pull cannot observe — and the readers join `events` and drop deleted parents, so a
  // surviving child row renders nothing (spec §9 rule 2).
  //
  // EXPLICIT COLUMN LIST, never `*`: `looks` carries the owner's free text and a
  // `select('*')` here is how a column added later (an `observer` the household track
  // fills in) reaches a device that has no column for it.
  const since = await getWatermark('looks');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteLook>(
    'looks',
    'id, event_id, pet_id, outcome, local_day, words, vocab_version, notes, created_at, updated_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;

  const localById = await loadLocalRowMeta(db, 'looks', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  for (const l of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    // DO UPDATE refreshes the mutable fields only (outcome, local_day, words,
    // vocab_version, notes — all four are editable on the record, N-3); identity
    // columns and created_at are immutable and deliberately omitted from the SET.
    // The `WHERE ...synced = 1` backstop guarantees a hydrate write never clobbers a
    // row with an unpushed local edit.
    await db.runAsync(
      `INSERT INTO looks
        (id, event_id, pet_id, outcome, local_day, words, vocab_version, notes,
         created_at, updated_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         outcome=excluded.outcome, local_day=excluded.local_day, words=excluded.words,
         vocab_version=excluded.vocab_version, notes=excluded.notes,
         updated_at=excluded.updated_at, synced=1
       WHERE looks.synced = 1`,
      [
        l.id, l.event_id, l.pet_id, l.outcome, l.local_day,
        wordsToLocalText(l.words ?? []), l.vocab_version ?? 1, l.notes ?? null,
        l.created_at, l.updated_at,
      ],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('looks', wm);
}

async function hydrateIntakeChecks(db: Db, stale: () => boolean): Promise<void> {
  // Engines v3 PR-30q (CUL-1724): incremental on updated_at, the looks shape. Runs after
  // hydrateEvents, so the parent vomit is present for the readers that join it. An owner's soft
  // delete travels as deleted_at, so no absence pass is needed. EXPLICIT COLUMN LIST,
  // never `*` (the R-5 privacy line, guards/intakeChecks.test.ts).
  const since = await getWatermark('intake_checks');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteIntakeCheck>(
    'intake_checks',
    'id, pet_id, event_id, since, form, answer, answered_at, created_at, updated_at, deleted_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;
  const localById = await loadLocalRowMeta(db, 'intake_checks', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return;
  for (const r of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    // The mutable fields only (097 freezes id, pet_id, event_id, since and form). The
    // `WHERE ...synced = 1` backstop never clobbers a row with an unpushed local edit.
    await db.runAsync(
      `INSERT INTO intake_checks
        (id, pet_id, event_id, since, form, answer, answered_at, created_at, updated_at, deleted_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         answer=excluded.answer, answered_at=excluded.answered_at,
         updated_at=excluded.updated_at, deleted_at=excluded.deleted_at, synced=1
       WHERE intake_checks.synced = 1`,
      [r.id, r.pet_id, r.event_id, r.since, r.form, r.answer, r.answered_at, r.created_at, r.updated_at, r.deleted_at ?? null],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('intake_checks', wm);
}

// Resolves whether the pull READ the table (an empty answer counts): Links PR-13's clip step
// ends a hold only after this account's rows have been read back (lib/phoneClips.ts).
async function hydrateEventLinks(db: Db, stale: () => boolean): Promise<boolean> {
  // Links PR-02 (CUL-3180): incremental on updated_at, the intake_checks shape. 132 stamps
  // updated_at with the server's time on INSERT too (GAP-25), so a row a phone pushed late
  // never sits below another phone's watermark. A removal travels as deleted_at, already
  // empty (the server's scrub); a hard delete is only the pets / events cascade, whose
  // parents' own removal reaches this phone first. EXPLICIT COLUMN LIST, and never the
  // phone-only local_uri / thumb_local_uri, which a pull must not touch. Pulled whatever
  // the links flag says (GAP-16).
  const since = await getWatermark('event_links');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteEventLink>(
    'event_links',
    EVENT_LINK_REMOTE_COLUMNS,
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows) return false;
  if (rows.length === 0) return !stale();
  // NOT the timestamp LWW the other pulls use (code review, CUL-3180): 132 re-stamps
  // updated_at with the server's time and the push never reads it back, so a landed row here
  // keeps the PHONE's stamp. On a phone whose clock runs ahead, "remote strictly newer" then
  // skipped another phone's later Remove and left a removed address live here. For this
  // table the server is the authority over every LANDED row: the `WHERE ...synced = 1`
  // backstop below is what keeps an unsent local change, so every pulled row is written.
  if (stale()) return false;
  for (const r of rows) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    // The mutable fields only (132 freezes id, event_id, pet_id and source). created_at is
    // taken from the server for a row new to this phone and KEPT for one this phone made:
    // a batch push gives its rows one server now(), and overwriting the adding phone's own
    // order with that tie would reshuffle the cards it just showed. The
    // `WHERE ...synced = 1` backstop never clobbers a row with an unpushed local edit, and a
    // live row never lands over a removal (removed stays removed, as on the server): a pull
    // that read a row before this phone's Remove landed must not put its address back.
    await db.runAsync(
      `INSERT INTO event_links
        (id, event_id, pet_id, source, url, title, label, site_name, kind, preview_status,
         duration_s, device_kind, holder_id, created_at, updated_at, deleted_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         url=excluded.url, title=excluded.title, label=excluded.label, site_name=excluded.site_name,
         kind=excluded.kind, preview_status=excluded.preview_status, duration_s=excluded.duration_s,
         device_kind=excluded.device_kind, holder_id=excluded.holder_id,
         updated_at=excluded.updated_at,
         deleted_at=excluded.deleted_at, synced=1
       WHERE event_links.synced = 1
         AND NOT (event_links.deleted_at IS NOT NULL AND excluded.deleted_at IS NULL)`,
      [r.id, r.event_id, r.pet_id, r.source, r.url ?? null, r.title ?? null, r.label ?? null,
       r.site_name ?? null, r.kind ?? null, r.preview_status ?? null, r.duration_s ?? null,
       r.device_kind ?? null, r.holder_id ?? null, r.created_at, r.updated_at, r.deleted_at ?? null],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return false;
  if (wm) await setWatermark('event_links', wm);
  return true;
}

/**
 * Spec §7.3 (G4, D-L4) on THIS phone: an item whose log this phone holds removed is removed
 * too, and no removed item keeps an address, title, label, site name or holder. Catches a log
 * removed on another phone (pulled above) and an item added here, never synced, before its
 * log was removed elsewhere. `synced` is left as it is: a landed row's server copy was
 * already swept by 132, and a queued one goes up as this emptied version on its next push.
 * A clip's local file paths stay for PR-13's sweep. Runs whatever the links flag says.
 */
export async function scrubLinksOfRemovedLogs(db: Db): Promise<void> {
  await db.runAsync(
    `UPDATE event_links
        SET deleted_at = COALESCE(deleted_at,
              (SELECT e.deleted_at FROM events e WHERE e.id = event_links.event_id)),
            url = NULL, title = NULL, label = NULL, site_name = NULL, holder_id = NULL
      WHERE (deleted_at IS NULL
             AND event_id IN (SELECT id FROM events WHERE deleted_at IS NOT NULL))
         OR (deleted_at IS NOT NULL
             AND (url IS NOT NULL OR title IS NOT NULL OR label IS NOT NULL
                  OR site_name IS NOT NULL OR holder_id IS NOT NULL))`,
  );
}

async function hydrateEventAttachments(db: Db, stale: () => boolean): Promise<void> {
  // Insert-only (no server updated_at). FR-10: the row carries a storage_path
  // but no on-device file, so local_uri is stored as '' (empty sentinel) and
  // rendering falls back to a signed Storage URL.
  // FR-3: incremental on created_at (insert-only — created_at is the only and a
  // stable change marker; an attachment row is never edited in place), with overlap.
  const since = await getWatermark('event_attachments');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteEventAttachment>(
    'event_attachments',
    'id, event_id, pet_id, storage_path, mime_type, taken_at, sort_order, created_at',
    floor ? { column: 'created_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;

  const localById = await loadLocalRowMeta(db, 'event_attachments', rows.map((r) => r.id), 'none');
  const { toWrite } = reconcileBatch(rows, localById, 'insert-if-absent');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  for (const a of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    await db.runAsync(
      `INSERT INTO event_attachments
        (id, event_id, pet_id, local_uri, storage_path, mime_type, taken_at, sort_order, synced, created_at)
       VALUES (?,?,?,?,?,?,?,?,1,?)
       ON CONFLICT(id) DO NOTHING`,
      [a.id, a.event_id, a.pet_id, '', a.storage_path, a.mime_type ?? 'image/jpeg',
       a.taken_at ?? null, a.sort_order ?? 0, a.created_at],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.created_at), since);
  if (stale()) return;
  if (wm) await setWatermark('event_attachments', wm);
}

async function hydrateVetVisits(db: Db, stale: () => boolean): Promise<boolean> {
  // FR-3: incremental on updated_at, with overlap.
  const since = await getWatermark('vet_visits');
  const floor = watermarkQueryFloor(since);
  // ⚠ CUL-899 VV-1: `deleted_at` is SELECTED and WRITTEN, and the pull is NOT
  // filtered on it. That asymmetry is the decision, and it is the same one
  // vet_documents made: a soft delete is a CHANGE that has to travel. Filtering
  // `deleted_at IS NULL` here would mean a visit deleted on one phone simply never
  // arrives as deleted on the other — the tombstone would be indistinguishable from
  // a row that was never pulled, and the two devices would disagree forever with no
  // way to tell which is right. Hydration CARRIES the column; the READERS filter
  // (lib/rundown.ts, lib/vetDocumentDetail.ts, generate-report).
  const rows = await fetchAllRows<RemoteVetVisit>(
    'vet_visits',
    'id, pet_id, visited_at, clinic_name, vet_name, reason, notes, next_visit_at, deleted_at, channel, contacted_at, questions, created_at, updated_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows) return false;
  if (rows.length === 0) return true; // read, and the server holds none: still a pull

  const pullEpoch = currentSignOutEpoch();
  const localById = await loadLocalRowMeta(db, 'vet_visits', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return false; // FR-9: signed out during the fetch — don't write to a wiped store.
  await rearmChildrenOfServerParents(db, 'vet_visits', rows);
  for (const v of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    await db.runAsync(
      `INSERT INTO vet_visits
        (id, pet_id, visited_at, clinic_name, vet_name, reason, notes, next_visit_at, deleted_at,
         channel, contacted_at, questions, created_at, updated_at, synced, channel_dirty, deleted_dirty)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,0,0)
       ON CONFLICT(id) DO UPDATE SET
         pet_id=excluded.pet_id, visited_at=excluded.visited_at, clinic_name=excluded.clinic_name,
         vet_name=excluded.vet_name, reason=excluded.reason, notes=excluded.notes,
         next_visit_at=excluded.next_visit_at, deleted_at=excluded.deleted_at,
         channel=excluded.channel, contacted_at=excluded.contacted_at,
         questions=excluded.questions,
         created_at=excluded.created_at,
         updated_at=excluded.updated_at, synced=1,
         -- CUL-2843: the row is now the server's, so nothing on it is this phone's change.
         channel_dirty=0, deleted_dirty=0
       WHERE vet_visits.synced = 1`,
      [v.id, v.pet_id, v.visited_at, v.clinic_name ?? null, v.vet_name ?? null, v.reason ?? null,
       v.notes ?? null, v.next_visit_at ?? null, v.deleted_at ?? null,
       v.channel, v.contacted_at ?? null, serialiseQuestionsForLocal(v.questions),
       v.created_at, v.updated_at],
    );
  }
  // CUL-2944: a row just written from the server holds nothing of this phone's, so its recheck
  // flag is zeroed too (only a settle that failed leaves one set on a synced row). Its own
  // statement, never in the upsert's column list: a phone whose column upgrade failed must still
  // hydrate every visit, and there the flag does not exist to zero.
  if (toWrite.length > 0 && !stale()) {
    try {
      // Every synced row, not an id list: a full re-pull can hand back more ids than SQLite's
      // variable limit, and a flag means nothing on a row with no unsent change.
      await db.runAsync(`UPDATE vet_visits SET recheck_dirty = 0 WHERE synced = 1 AND recheck_dirty = 1`);
    } catch (e) {
      console.warn('[sync] could not zero the recheck flag on pulled visits (it re-sends the server\'s own value):', e);
    }
    // CUL-2978: the field flag the same way, in its own statement for the same reason.
    try {
      await db.runAsync(`UPDATE vet_visits SET fields_dirty = 0 WHERE synced = 1 AND fields_dirty <> 0`);
    } catch (e) {
      console.warn('[sync] could not zero the field flag on pulled visits (it re-sends the server\'s own values):', e);
    }
  }
  // CUL-2826 (CV-10.7): a pulled tombstone is written over a local row that is still live with
  // an unsent change (the insert above skips any row with `synced = 0`). The change is dropped
  // and the owner told, never pushed over the deleted row and never left quarantined; the
  // push path does the same (adoptServerVisitTombstones), since a pull that skipped the row
  // still moves the watermark past it.
  const notKept: string[] = [];
  for (const v of rows) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    if (!v.deleted_at) continue;
    const res = await db.runAsync(
      `UPDATE vet_visits
          SET deleted_at = ?, synced = 1, sync_attempts = 0, sync_error = NULL,
              channel_dirty = 0, deleted_dirty = 0
        WHERE id = ? AND deleted_at IS NULL AND synced = 0`,
      [v.deleted_at, v.id],
    );
    if (res.changes > 0) notKept.push(v.pet_id);
  }
  if (notKept.length > 0) noteVisitChangesNotKept(notKept, pullEpoch);
  // CUL-2765 — the CUL-1396 shape: the re-pull after the channel column upgrade
  // (COLUMN_UPGRADES `rehydrate`) returns rows whose updated_at equals the local copy, which
  // reconcileBatch leaves alone, so an upgraded phone would keep NULL ("unknown") on every row
  // an older build pulled: an exam the window then skips, and a contact it cannot name. So every fetched
  // row's channel and time are copied onto a SYNCED local row (its content is the server's);
  // an unpushed edit is never touched, nothing is queued, updated_at is not written.
  if (stale()) return false;
  for (const v of rows) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    // A row without a channel stays as it is: the fill never stamps a value it did not read.
    if (typeof v.channel !== 'string') continue;
    await db.runAsync(
      `UPDATE vet_visits SET channel = ?, contacted_at = ? WHERE id = ? AND synced = 1`,
      [v.channel, v.contacted_at ?? null, v.id],
    );
  }
  // CUL-2931 — the same fill for `questions` (COLUMN_UPGRADES `rehydrate`): a visit an older
  // build pulled comes back at the version this phone holds, which reconcileBatch leaves alone,
  // so its questions would stay NULL here. Copied onto a SYNCED row only, and only when the
  // server holds a list: a NULL is never stamped over what this phone has.
  for (const v of rows) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    const questions = serialiseQuestionsForLocal(v.questions);
    if (questions === null) continue;
    await db.runAsync(
      `UPDATE vet_visits SET questions = ? WHERE id = ? AND synced = 1`,
      [questions, v.id],
    );
  }
  // CUL-2842 pass 2 (B4): a pulled visit that is a contact or deleted may be a correction whose
  // rebuild was lost on the phone that made it. Home's backstop (`landedReadRebuildKey`) only
  // runs when it re-reads, so nudge that re-read now rather than at the next focus. The keys
  // stop it from rebuilding twice for one row.
  if (toWrite.some((v) => v.channel !== 'in_clinic' || v.deleted_at)) {
    useSyncStore.getState().bumpSignalTick();
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return false;
  if (wm) await setWatermark('vet_visits', wm);
  return true;
}

async function hydrateVetVisitAttachments(db: Db, stale: () => boolean): Promise<void> {
  // FR-3: incremental on created_at (insert-only, like event_attachments), with overlap.
  const since = await getWatermark('vet_visit_attachments');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteVetVisitAttachment>(
    'vet_visit_attachments',
    'id, vet_visit_id, pet_id, storage_path, mime_type, taken_at, sort_order, created_at',
    floor ? { column: 'created_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;

  const localById = await loadLocalRowMeta(db, 'vet_visit_attachments', rows.map((r) => r.id), 'none');
  const { toWrite } = reconcileBatch(rows, localById, 'insert-if-absent');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  for (const a of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    await db.runAsync(
      `INSERT INTO vet_visit_attachments
        (id, vet_visit_id, pet_id, local_uri, storage_path, mime_type, taken_at, sort_order, synced, created_at)
       VALUES (?,?,?,?,?,?,?,?,1,?)
       ON CONFLICT(id) DO NOTHING`,
      [a.id, a.vet_visit_id, a.pet_id, '', a.storage_path, a.mime_type ?? 'image/jpeg',
       a.taken_at ?? null, a.sort_order ?? 0, a.created_at],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.created_at), since);
  if (stale()) return;
  if (wm) await setWatermark('vet_visit_attachments', wm);
}

async function hydrateVetDocuments(db: Db, stale: () => boolean): Promise<void> {
  // B-478 VF-1. An LWW table (updated_at + deleted_at), reconciled exactly like
  // vet_visits — NOT insert-if-absent like the two attachment tables. That
  // distinction is the whole reason the schema carries updated_at: under
  // insert-if-absent a hydrate never overwrites an existing local row, so a rename
  // or a soft delete made on another device could never reach this one, and the two
  // phones would disagree about what is in the library with no way to tell which is
  // right.
  //
  // FR-3: incremental on updated_at, with the commit-skew overlap.
  const since = await getWatermark('vet_documents');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteVetDocument>(
    'vet_documents',
    'id, pet_id, vet_visit_id, document_group_id, kind, title, document_date, notes, source, ' +
      'source_filename, storage_path, mime_type, file_size_bytes, page_index, deleted_at, ' +
      'created_at, updated_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;

  const localById = await loadLocalRowMeta(db, 'vet_documents', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  for (const d of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    // ⚠ local_uri is ABSENT from both the SELECT and the DO UPDATE SET, and that is
    // the load-bearing asymmetry of this whole function. It is device state — this
    // phone's copy of the bytes — and the server has no column for it and no opinion
    // about it. Including it in the SET would blank a locally-captured document's
    // on-device file path the moment its own push came back around, turning a
    // document that renders offline into one that needs a signed URL and a network
    // (breaking AC 12, Sam's ER case, on the device that took the photo). The INSERT
    // branch supplies '' because a row arriving from the server genuinely has no
    // local file yet — the same empty sentinel event_attachments uses.
    //
    // storage_path is likewise omitted from the SET: it is immutable for a given id
    // (migration 044 makes it UNIQUE and derives it from that id), so re-writing it
    // could only ever corrupt the row. created_at is omitted for the same reason,
    // appearing in the column list for the INSERT branch only — that asymmetry is
    // deliberate, not B-057 drift (it mirrors hydrateMeals / hydrateWeightChecks).
    //
    // The `WHERE vet_documents.synced = 1` backstop guarantees a hydrate write can
    // never clobber a row holding an unpushed local edit, even if the pure
    // reconcile filter above were ever bypassed.
    await db.runAsync(
      `INSERT INTO vet_documents
        (id, pet_id, vet_visit_id, document_group_id, kind, title, document_date, notes,
         source, source_filename, local_uri, storage_path, mime_type, file_size_bytes,
         page_index, deleted_at, created_at, updated_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,'',?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         pet_id=excluded.pet_id, vet_visit_id=excluded.vet_visit_id,
         document_group_id=excluded.document_group_id, kind=excluded.kind,
         title=excluded.title, document_date=excluded.document_date, notes=excluded.notes,
         source=excluded.source, source_filename=excluded.source_filename,
         mime_type=excluded.mime_type,
         file_size_bytes=excluded.file_size_bytes, page_index=excluded.page_index,
         deleted_at=excluded.deleted_at, updated_at=excluded.updated_at, synced=1
       WHERE vet_documents.synced = 1 AND vet_documents.updated_at IS ?`,
      // B-546 — source_filename rides in BOTH branches, unlike local_uri and
      // storage_path. It is a server-owned fact (it round-trips through the push
      // payload), so a device that captured a document pre-047 and a device that
      // only ever hydrated it must converge on the same value rather than one of
      // them keeping a stale NULL.
      [d.id, d.pet_id, d.vet_visit_id ?? null, d.document_group_id, d.kind, d.title ?? null,
       d.document_date ?? null, d.notes ?? null, d.source, d.source_filename ?? null,
       d.storage_path, d.mime_type,
       d.file_size_bytes ?? null, d.page_index ?? 0, d.deleted_at ?? null, d.created_at, d.updated_at,
       // CUL-2821 — the local version last-write-wins JUDGED (see `judgedVersion`): a document
       // taken off its visit inside this hydrate is not filed back by it, whole or page by page.
       judgedVersion(localById, d.id)],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('vet_documents', wm);
}

// CUL-899 VV-1 — pull booked appointments down.
//
// An LWW table reconciled exactly like vet_visits and vet_documents, and NOT
// insert-if-absent: a re-timed, cancelled or edited booking has to be able to reach
// a second device, which an insert-only contract ("never overwrite an existing local
// row") makes impossible.
//
// Like vet_visits above, the pull is NOT filtered on `deleted_at` — the tombstone is
// the change that has to travel. The Next/Past reads filter (VV-2).
async function hydrateVetAppointments(db: Db, stale: () => boolean): Promise<void> {
  const since = await getWatermark('vet_appointments');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteVetAppointment>(
    'vet_appointments',
    'id, pet_id, scheduled_at, clinic_name, vet_name, reason, questions, notes_draft, ' +
      'vet_visit_id, cancelled_at, deleted_at, created_at, updated_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;

  const epoch = currentSignOutEpoch();
  const localById = await loadLocalRowMeta(db, 'vet_appointments', rows.map((r) => r.id), 'updated_at');
  // CUL-2940: a tombstone does not go through last-write-wins (see settleRefusedBookings'
  // header). Every other row does, exactly as before.
  const tombstones = rows.filter((r) => r.deleted_at != null);
  const { toWrite: lww } = reconcileBatch(rows.filter((r) => r.deleted_at == null), localById, 'lww');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  const taken = await takePulledBookingTombstones(db, tombstones, stale);
  if (stale()) return;
  noteBookingChangesNotKept(taken.notKept, epoch);
  const toWrite = [...lww, ...taken.written];
  for (const a of lww) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    await db.runAsync(
      `INSERT INTO vet_appointments
        (id, pet_id, scheduled_at, clinic_name, vet_name, reason, questions, notes_draft,
         vet_visit_id, cancelled_at, deleted_at, created_at, updated_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         pet_id=excluded.pet_id, scheduled_at=excluded.scheduled_at,
         clinic_name=excluded.clinic_name, vet_name=excluded.vet_name,
         reason=excluded.reason, questions=excluded.questions,
         notes_draft=excluded.notes_draft, vet_visit_id=excluded.vet_visit_id,
         cancelled_at=excluded.cancelled_at, deleted_at=excluded.deleted_at,
         updated_at=excluded.updated_at, synced=1
       WHERE vet_appointments.synced = 1`,
      // created_at rides the INSERT branch only: it is immutable for a given id, so
      // re-writing it could only ever corrupt the row.
      //
      // ⚠ This is the MAJORITY convention here, not a universal one, and the
      // difference is worth stating because an earlier draft of this comment claimed
      // "every other LWW hydrate in this file" and that was false. It matches
      // hydrateMeals / hydrateWeightChecks / hydrateVetDocuments; hydrateEvents,
      // hydrateVetVisits and hydrateMedications still carry
      // `created_at=excluded.created_at` in their SET clause. Harmless in practice
      // (the server value round-trips from the same push), but genuinely
      // inconsistent — left alone here rather than swept, because changing the
      // write path of three live mirrors is not this PR's scope. CUL-936 tracks it.
      [a.id, a.pet_id, a.scheduled_at, a.clinic_name ?? null, a.vet_name ?? null,
       a.reason ?? null, serialiseQuestionsForLocal(a.questions), a.notes_draft ?? null,
       a.vet_visit_id ?? null, a.cancelled_at ?? null, a.deleted_at ?? null,
       a.created_at, a.updated_at],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('vet_appointments', wm);
  // CUL-2797: another device's booking change, now on this phone. That device's own drain
  // rebuilds the Signal once its row lands, but an older build does not, and its timer dies
  // with the app; the server already holds the row this pull read, so a rebuild here reads
  // it. Only the rows LWW wrote here (`toWrite`). That includes the echo of this phone's own
  // push (migration 107 stamps server time, so the echo reads as newer) and a notes-only edit:
  // one extra debounced rebuild per pet, accepted rather than a field-by-field filter whose
  // mistake would be a missed rebuild. A cold-start pull arms one rebuild per pet with bookings.
  if (stale()) return;
  rebuildSignalsForBookings(toWrite.map((a) => a.pet_id));
}

/**
 * CUL-2940: write each pulled tombstone over this phone's row, whatever the row holds.
 *
 * `written` is the rows that changed something here (a row already a synced tombstone is
 * left alone, so the watermark overlap's re-pull is not a rebuild per booking). `notKept` is
 * the pets whose row held an unsent change to a LIVE booking: that change is gone, and the
 * owner is told. An unsent tombstone meeting the server's is nothing lost: it is gone on both.
 *
 * The local-only `moved_from_id` is never written here, so a row keeps the one it has.
 */
async function takePulledBookingTombstones(
  db: Db, tombstones: readonly RemoteVetAppointment[], stale: () => boolean,
): Promise<{ written: RemoteVetAppointment[]; notKept: string[] }> {
  const written: RemoteVetAppointment[] = [];
  const notKept: string[] = [];
  for (const a of tombstones) {
    // FR-9, per row: this loop awaits twice a row, and a sign-out's wipe landing between
    // two rows must not have the rest written into the next account's table
    // (rls-privacy-reviewer, CUL-2940).
    if (stale()) break;
    const local = await db.getFirstAsync<{ pet_id: string; synced: number; deleted_at: string | null }>(
      'SELECT pet_id, synced, deleted_at FROM vet_appointments WHERE id = ?', [a.id],
    );
    if (local && local.synced === 1 && local.deleted_at !== null) continue;
    if (stale()) break; // again after the read's await: the write is what must not land
    await db.runAsync(
      `INSERT INTO vet_appointments
        (id, pet_id, scheduled_at, clinic_name, vet_name, reason, questions, notes_draft,
         vet_visit_id, cancelled_at, deleted_at, created_at, updated_at, synced,
         sync_attempts, sync_error)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,0,NULL)
       ON CONFLICT(id) DO UPDATE SET
         scheduled_at=excluded.scheduled_at,
         clinic_name=excluded.clinic_name, vet_name=excluded.vet_name,
         reason=excluded.reason, questions=excluded.questions,
         notes_draft=excluded.notes_draft, vet_visit_id=excluded.vet_visit_id,
         cancelled_at=excluded.cancelled_at, deleted_at=excluded.deleted_at,
         updated_at=excluded.updated_at, synced=1, sync_attempts=0, sync_error=NULL`,
      [a.id, a.pet_id, a.scheduled_at, a.clinic_name ?? null, a.vet_name ?? null,
       a.reason ?? null, serialiseQuestionsForLocal(a.questions), a.notes_draft ?? null,
       a.vet_visit_id ?? null, a.cancelled_at ?? null, a.deleted_at ?? null,
       a.created_at, a.updated_at],
    );
    if (stale()) break;
    written.push(a);
    if (local && local.synced === 0 && local.deleted_at === null) notKept.push(local.pet_id);
  }
  return { written, notKept };
}

/**
 * The JSONB value PostgREST hands back → the local TEXT column.
 *
 * The inverse of `parseQuestionsForPush`, and the pair has to round-trip: whatever
 * this writes, that must be able to parse and send back unchanged. So null stays
 * null and only an ARRAY is stored — the server CHECK already forbids anything else,
 * and storing a non-array would hand the push a value it is obliged to drop.
 */
function serialiseQuestionsForLocal(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  return JSON.stringify(value);
}

async function hydrateFeedingArrangements(db: Db, stale: () => boolean): Promise<void> {
  // B-040 R1 — a pet-child LWW table, reconciled like events/vet_visits:
  // incremental on updated_at with the commit-skew overlap, replace only when the
  // remote row is strictly newer (a pending local toggle isn't clobbered by an
  // older remote copy, and push-before-pull ships it up first regardless). The
  // `WHERE feeding_arrangements.synced = 1` backstop guarantees a hydrate write
  // can never overwrite an unpushed local toggle. No FK to events/meals, so its
  // order in the cycle is free (food_items is global, written by refreshFoodCache).
  const since = await getWatermark('feeding_arrangements');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteFeedingArrangement>(
    'feeding_arrangements',
    'id, pet_id, food_item_id, method, active_from, active_until, ended_at, is_shared, notes, deleted_at, created_at, updated_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;

  const localById = await loadLocalRowMeta(db, 'feeding_arrangements', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  for (const a of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    await db.runAsync(
      `INSERT INTO feeding_arrangements
        (id, pet_id, food_item_id, method, active_from, active_until, ended_at, is_shared, notes,
         deleted_at, created_at, updated_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         food_item_id=excluded.food_item_id, method=excluded.method,
         active_from=excluded.active_from, active_until=excluded.active_until,
         ended_at=excluded.ended_at,
         is_shared=excluded.is_shared, notes=excluded.notes,
         deleted_at=excluded.deleted_at, updated_at=excluded.updated_at, synced=1
       WHERE feeding_arrangements.synced = 1`,
      [a.id, a.pet_id, a.food_item_id, a.method ?? 'free_choice',
       a.active_from ?? null, a.active_until ?? null, a.ended_at ?? null, a.is_shared ? 1 : 0,
       a.notes ?? null, a.deleted_at ?? null, a.created_at, a.updated_at],
    );
  }
  // CUL-1396 — fill a local NULL `ended_at` from the server, for every row fetched, whether
  // or not LWW rewrote it. The re-pull after the column upgrade (COLUMN_UPGRADES `rehydrate`)
  // returns rows whose `updated_at` equals the local copy, which `reconcileBatch` rightly leaves
  // alone, so without this the upgraded phone kept NULL where the server holds the instant.
  // Fills only a NULL, only on a synced row, and touches no other column and no `updated_at`:
  // it records a value the server already has, and queues nothing.
  if (stale()) return;
  for (const a of rows) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    if (!a.ended_at) continue;
    await db.runAsync(
      `UPDATE feeding_arrangements SET ended_at = ?
       WHERE id = ? AND ended_at IS NULL AND synced = 1`,
      [a.ended_at, a.id],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('feeding_arrangements', wm);
}

/**
 * The local `updated_at` that `reconcileBatch` compared a fetched row against, for the
 * upsert's conflict clause (`AND <table>.updated_at IS ?`) (CUL-2821).
 *
 * Last-write-wins is decided from a read (`loadLocalRowMeta`) and applied by a later
 * statement, with awaits between. A local write that lands in that gap, is pushed and is
 * marked synced passes the `synced = 1` backstop, and the upsert then puts the fetched,
 * OLDER row over it. For a visit link that is a take off silently undone: the old link is
 * back on a synced row, and the course's next edit pushes it over the server's NULL. So
 * the upsert writes only over the version the decision was made about; a row that moved
 * is left for the next hydrate, which fetches what the server holds by then. Null for a
 * row the phone did not hold: the conflict arm is then not taken, and if the row was
 * created meanwhile `updated_at IS NULL` matches nothing, which is the same protection.
 */
function judgedVersion(localById: Map<string, LocalRowMeta>, id: string): string | null {
  return localById.get(id)?.updated_at ?? null;
}

/**
 * Whether a fetched row may fill this device's NULL visit link (CUL-2821), and the local
 * version the fill statement must still find.
 *
 * The CUL-1459 fill assumed a local NULL meant "this phone never received the link". Once an
 * owner can take an item off a visit, a NULL can also be the newer fact, and the fetched row
 * can be the older one: fetched before the take off pushed, applied after the push marked the
 * row synced. So the fill runs only when the two rows are the SAME VERSION: the fetched
 * `updated_at` is the instant the phone's copy carries. That is exactly the case the fill
 * exists for (an upgraded phone re-pulling rows it already holds, which last-write-wins
 * skips), and a fetched row that is newer is not this step's to apply: last-write-wins
 * rewrites it, link included.
 *
 * EQUAL, NOT "NOT OLDER". The first cut filled when the fetched stamp was at or after the
 * local one, and the adversarial pass broke it with a phone 30 seconds behind the server:
 * a take off stamped by the phone's clock read as OLDER than the server's pre-take-off
 * version, and the link came back. A server stamp and a phone stamp cannot be ordered;
 * they can only be the same instant (a hydrated row carries the server's own) or not.
 * Both are parsed, never compared as text (C-40: `…000Z` and `…+00:00` are one instant
 * and differ as strings). An unreadable stamp on either side refuses: a link left NULL
 * costs provenance the owner can set from the visit, a link put back is a report line.
 * `localUpdatedAt` goes back into the statement (`updated_at IS ?`), so a write that lands
 * between this read and the fill moves the version and the fill matches nothing.
 * Null when the phone holds no such row.
 */
async function visitLinkFillGate(
  db: Db,
  // CUL-3118 / CUL-3123: also the dose vehicle's and combo link's fill, the same same-version question.
  table: 'medications' | 'diet_trials' | 'medication_administrations',
  id: string,
  fetchedUpdatedAt: string | null | undefined,
): Promise<{ fill: boolean; localUpdatedAt: string | null } | null> {
  const local = await db.getAllAsync<{ updated_at: string | null }>(
    `SELECT updated_at FROM ${table} WHERE id = ?`,
    [id],
  );
  if (local.length === 0) return null;
  const localUpdatedAt = local[0].updated_at ?? null;
  const fetchedMs = fetchedUpdatedAt ? new Date(fetchedUpdatedAt).getTime() : NaN;
  const localMs = localUpdatedAt ? new Date(localUpdatedAt).getTime() : NaN;
  return { fill: !Number.isNaN(fetchedMs) && !Number.isNaN(localMs) && fetchedMs === localMs, localUpdatedAt };
}

/**
 * Whether a fetched trial's "a vet asked for this" answer may fill this device's NULL
 * (CUL-2800): only when both rows record the SAME MOVE of the window.
 *
 * `changeTrialWindow` re-stamps the answer with the date on every move. The milestone's
 * *Keep going* asks nothing and writes NULL (the mid-trial sheet's unchecked box writes 0,
 * which this fill never touches). So a NULL beside a date is the newer fact, and a fetched
 * row about an earlier move must not answer for it: the vet report would say a vet asked for
 * a change the owner made alone. An older "no" is refused the same way, since unknown stays
 * unknown.
 *
 * The move is keyed on `target_duration_set_at`, not on the row's version: any later edit
 * moves the version while the move, and its answer, stay the same. A phone with no date holds
 * no move, so the server's date and answer arrive together (the CUL-1459 upgrade). Both dates
 * are parsed, never compared as text (C-40), and an unreadable one refuses: a missing answer
 * is silence, a wrong one is a claim about a vet.
 */
async function vetAnswerFillGate(
  db: Db,
  id: string,
  fetchedSetAt: string | null | undefined,
): Promise<boolean> {
  const fetchedMs = fetchedSetAt ? new Date(fetchedSetAt).getTime() : NaN;
  if (Number.isNaN(fetchedMs)) return false;
  const local = await db.getAllAsync<{ target_duration_set_at: string | null }>(
    'SELECT target_duration_set_at FROM diet_trials WHERE id = ?',
    [id],
  );
  if (local.length === 0) return false;
  const localSetAt = local[0].target_duration_set_at ?? null;
  return localSetAt === null || new Date(localSetAt).getTime() === fetchedMs;
}

/**
 * The watermark an empty FULL pull leaves (CUL-3101): the floor of time, so the next pull
 * still asks for every row and `advanceWatermark` lifts it on the first one.
 */
export const EMPTY_PULL_WATERMARK = '1970-01-01T00:00:00.000Z';

/**
 * Record that a full pull of `table` answered, with no rows.
 *
 * `advanceWatermark` keeps a null prior on an empty batch, so an account with no row of a
 * kind on the server never earned a watermark, and `visitOriginPullPending` (lib/vetVisits.ts)
 * read "the origin re-pull is still pending" for good: every *Take off this visit* refused.
 * An empty answer to a full pull proves the server holds no row of the kind for this account,
 * so there is no `visit_origin` the phone could be missing. Only on a full pull (an
 * incremental one already has a watermark) and only on a read that succeeded (`null` from
 * `fetchAllRows` writes nothing). `initDb`'s rehydrate reset deletes this row like any other.
 *
 * ONLY WHEN THE FETCH PROVABLY CARRIED THE ACCOUNT'S TOKEN (adversarial passes 1 and 2).
 * supabase-js sends the anon key whenever its per-request `getSession()` comes back null: an
 * involuntary sign-out (the session drops before the epoch moves) or a refresh that fails
 * retryably (the session stays stored, no SIGNED_OUT). RLS answers the anon key with `[]` and
 * no error, an empty that proves nothing about the account. So the caller reads the access
 * token BEFORE the fetch (`accessTokenNow`), and the floor is written only when the token
 * after it is the same one: no refresh, no drop, so the request went out with it. A refresh
 * in between writes nothing this cycle, which only delays the floor (the loud direction).
 * `stale()` is read again after the await; an account switch moves the epoch.
 */
async function markEmptyFullPull(
  table: 'medications' | 'diet_trials',
  stale: () => boolean,
  tokenBefore: string | null,
): Promise<void> {
  if (!tokenBefore) return;
  const tokenAfter = await accessTokenNow();
  if (tokenAfter !== tokenBefore || stale()) return;
  await setWatermark(table, EMPTY_PULL_WATERMARK);
}

/** The session's access token now, or null (no session, or a refresh that failed). */
async function accessTokenNow(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token ?? null;
}

async function hydrateMedications(db: Db, stale: () => boolean): Promise<void> {
  // B-117 — a pet-child LWW table reconciled exactly like vet_visits /
  // feeding_arrangements: incremental on updated_at with the commit-skew overlap,
  // replace only when the remote row is strictly newer (a pending local edit isn't
  // clobbered; push-before-pull ships it up first regardless). A regimen ends via
  // `status`/`ended_at`, not a deleted_at, so those ride the normal column update.
  // The `WHERE medications.synced = 1` backstop guarantees a hydrate write can
  // never overwrite an unpushed local edit. No FK to events/meals locally, so its
  // order in the cycle is free.
  const since = await getWatermark('medications');
  const floor = watermarkQueryFloor(since);
  // CUL-3101: the token the full pull goes out with (see `markEmptyFullPull`).
  const tokenBefore = since ? null : await accessTokenNow();
  const rows = await fetchAllRows<RemoteMedication>(
    'medications',
    'id, pet_id, medication_item_id, drug_name, dose_amount, route, doses_per_day, ' +
      'schedule_notes, indication, prescribed_by, started_at, target_duration_days, ' +
      'target_duration_doses, status, ended_at, notes, vet_visit_id, visit_origin, created_at, updated_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows) return;
  if (rows.length === 0) {
    // CUL-3101 — an empty full pull is a finished pull (see `markEmptyFullPull`).
    if (!since && !stale()) await markEmptyFullPull('medications', stale, tokenBefore);
    return;
  }

  const localById = await loadLocalRowMeta(db, 'medications', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  await rearmChildrenOfServerParents(db, 'medications', rows);
  for (const m of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    await db.runAsync(
      `INSERT INTO medications
        (id, pet_id, medication_item_id, drug_name, dose_amount, route, doses_per_day,
         schedule_notes, indication, prescribed_by, started_at, target_duration_days,
         target_duration_doses, status, ended_at, notes, vet_visit_id, visit_origin,
         created_at, updated_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         pet_id=excluded.pet_id, medication_item_id=excluded.medication_item_id,
         drug_name=excluded.drug_name, dose_amount=excluded.dose_amount, route=excluded.route,
         doses_per_day=excluded.doses_per_day, schedule_notes=excluded.schedule_notes,
         indication=excluded.indication, prescribed_by=excluded.prescribed_by,
         started_at=excluded.started_at, target_duration_days=excluded.target_duration_days,
         target_duration_doses=excluded.target_duration_doses,
         status=excluded.status, ended_at=excluded.ended_at, notes=excluded.notes,
         vet_visit_id=excluded.vet_visit_id, visit_origin=excluded.visit_origin,
         created_at=excluded.created_at, updated_at=excluded.updated_at, synced=1
       WHERE medications.synced = 1 AND medications.updated_at IS ?`,
      [
        m.id, m.pet_id, m.medication_item_id ?? null, m.drug_name, m.dose_amount ?? null,
        m.route ?? null, m.doses_per_day ?? null, m.schedule_notes ?? null, m.indication ?? null,
        m.prescribed_by ?? null, m.started_at, m.target_duration_days ?? null,
        m.target_duration_doses ?? null,
        m.status, m.ended_at ?? null, m.notes ?? null, m.vet_visit_id ?? null,
        m.vet_visit_id ? m.visit_origin ?? null : null,
        m.created_at, m.updated_at,
        // CUL-2821 — the local version last-write-wins JUDGED (see `judgedVersion`).
        judgedVersion(localById, m.id),
      ],
    );
  }
  // CUL-1459 — fill a local NULL visit link from the server, for every row fetched (the
  // hydrateDietTrials step, for the same reason: an upgraded phone kept NULL where the server
  // holds the link, and the next edit to the course pushed it over the server's). Only a
  // NULL, only on a synced row, no updated_at: it queues nothing.
  if (stale()) return;
  //
  // CUL-2821 — and only at the VERSION the server sent. Since a link can be taken off
  // (`takeOffVisit`), a local NULL is no longer only "never filled": a hydrate that fetched
  // the row before the take off pushed would put the old link back on the now-synced row,
  // queue nothing, and let the course's next edit push it over the server's NULL. See
  // `visitLinkFillGate`.
  for (const m of rows) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    if (!m.vet_visit_id) continue;
    const gate = await visitLinkFillGate(db, 'medications', m.id, m.updated_at);
    if (!gate || !gate.fill) continue;
    if (stale()) break; // again after the gate's read: the write is what must not land
    await db.runAsync(
      `UPDATE medications SET vet_visit_id = COALESCE(vet_visit_id, ?),
         -- CUL-3037: the origin fills with its link where the local link is NULL or already the
         -- server's (an upgraded phone holds the link but never pulled the column). Never under
         -- another link. Without this, a take off and Undo on that phone pushed NULL over the
         -- server's summary_made (adversarial pass 1).
         visit_origin = CASE WHEN visit_origin IS NULL AND COALESCE(vet_visit_id, ?) IS ?
                             THEN ? ELSE visit_origin END
       WHERE id = ? AND (vet_visit_id IS NULL OR vet_visit_id IS ?) AND updated_at IS ? AND synced = 1`,
      [m.vet_visit_id, m.vet_visit_id, m.vet_visit_id, m.visit_origin ?? null, m.id, m.vet_visit_id, gate.localUpdatedAt],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('medications', wm);
}

async function hydrateMedicationAdministrations(db: Db, stale: () => boolean): Promise<void> {
  // B-117 — the dose-event child, reconciled like meals: incremental LWW on
  // updated_at with overlap. Runs AFTER hydrateEvents so the FK-bearing parent
  // event (medication_administrations.event_id → events ON DELETE CASCADE) exists
  // locally before the child lands (the meals ordering rule / FR-2). identity
  // columns (event_id, pet_id) are immutable and left untouched by DO UPDATE.
  // No absence pass: unlike meals (hard-DELETEd by the food cascade), a dose is
  // only ever SOFT-deleted via its parent event's deleted_at, which propagates
  // through hydrateEvents — so there is no hard-delete a pull can't observe.
  const since = await getWatermark('medication_administrations');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteMedicationAdministration>(
    'medication_administrations',
    'id, event_id, pet_id, medication_id, medication_item_id, adherence, dose_amount, how_given, paired_event_id, notes, created_at, updated_at, logged_via',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;

  const localById = await loadLocalRowMeta(db, 'medication_administrations', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  for (const a of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    // DO UPDATE refreshes the mutable fields only (incl. how_given + paired_event_id so
    // a cross-device vehicle edit or a combo (un)link propagates); identity columns
    // (event_id, pet_id) and created_at are immutable and deliberately omitted from the
    // SET — created_at appears in the column list for the INSERT branch only, so that
    // asymmetry is correct, not B-057 drift (mirrors hydrateMeals). The `WHERE ...synced
    // = 1` backstop guarantees a hydrate write never clobbers a row with an unpushed
    // local edit.
    await db.runAsync(
      `INSERT INTO medication_administrations
        (id, event_id, pet_id, medication_id, medication_item_id, adherence, dose_amount, how_given, paired_event_id, logged_via, notes, created_at, updated_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET
         medication_id=excluded.medication_id, medication_item_id=excluded.medication_item_id,
         adherence=excluded.adherence, dose_amount=excluded.dose_amount, how_given=excluded.how_given,
         paired_event_id=excluded.paired_event_id, logged_via=excluded.logged_via,
         notes=excluded.notes, updated_at=excluded.updated_at, synced=1
       WHERE medication_administrations.synced = 1`,
      [
        a.id, a.event_id, a.pet_id, a.medication_id ?? null, a.medication_item_id ?? null,
        a.adherence ?? null, a.dose_amount ?? null, a.how_given ?? null, a.paired_event_id ?? null,
        a.logged_via ?? 'app', a.notes ?? null, a.created_at, a.updated_at,
      ],
    );
  }
  // CUL-3118 — fill a local NULL how_given from the server for every row fetched, whether or
  // not LWW rewrote it. The re-pull after the one-time reset (COLUMN_UPGRADES
  // `how_given_refill`) returns rows at the updated_at the phone already holds, which
  // reconcileBatch rightly skips, so without this a dose pulled by a pre-#226 build stayed NULL
  // here and Home's trial card read a pill-pocket dose as clean. Only a NULL, only a synced
  // row, only at the version the server sent (`visitLinkFillGate`): setDoseVehicle can clear
  // how_given, and that clear moves updated_at, so a cleared vehicle is never put back. Touches
  // no other column and no updated_at, and queues nothing (the CUL-1459 shape).
  //
  // CUL-3123 — the same fill for paired_event_id (the combo link), after its own one-time reset
  // (COLUMN_UPGRADES `paired_event_refill`). This one guards a loss as well as a read:
  // administrationRowToRemote pushes paired_event_id whole, so a link left NULL here would be
  // pushed over the server's on the dose's next local edit. A combo unlink moves updated_at,
  // so the version gate never puts a deliberate unlink back. Each column fills on its own
  // `IS NULL`, so a present value is never overwritten.
  if (stale()) return;
  for (const a of rows) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    if (a.how_given == null && a.paired_event_id == null) continue;
    const gate = await visitLinkFillGate(db, 'medication_administrations', a.id, a.updated_at);
    if (!gate?.fill) continue;
    if (stale()) break; // again after the gate's read: the write is what must not land
    if (a.how_given != null) {
      await db.runAsync(
        `UPDATE medication_administrations SET how_given = ?
         WHERE id = ? AND how_given IS NULL AND synced = 1 AND updated_at IS ?`,
        [a.how_given, a.id, gate.localUpdatedAt],
      );
    }
    if (a.paired_event_id != null) {
      if (stale()) break; // FR-9: the how_given write above awaited
      await db.runAsync(
        `UPDATE medication_administrations SET paired_event_id = ?
         WHERE id = ? AND paired_event_id IS NULL AND synced = 1 AND updated_at IS ?`,
        [a.paired_event_id, a.id, gate.localUpdatedAt],
      );
    }
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('medication_administrations', wm);
}

async function hydrateDietTrials(db: Db, stale: () => boolean): Promise<void> {
  // B-417 — a pet-child LWW table reconciled exactly like medications: incremental
  // on updated_at with the commit-skew overlap, replace only when the remote row
  // is strictly newer (a pending local edit isn't clobbered; push-before-pull
  // ships it up first regardless). A trial ends via `status`/`ended_at`, not a
  // deleted_at, so those ride the normal column update. The
  // `WHERE diet_trials.synced = 1` backstop guarantees a hydrate write can never
  // overwrite an unpushed local edit — and it is what keeps a QUARANTINED row
  // (synced = 0, sync_error set) intact rather than silently rewritten.
  //
  // `updated_at` here is the SERVER's stamp: both tables carry the
  // set_updated_at() BEFORE-UPDATE trigger, which discards whatever the device
  // sent on the conflict-update branch. That server clock is the whole LWW basis
  // (see lib/dietTrialMirror.ts's mapper note). No local FK, so its order in the
  // cycle is free — it runs before diet_trial_foods only for readability.
  const since = await getWatermark('diet_trials');
  const floor = watermarkQueryFloor(since);
  // CUL-3101: the token the full pull goes out with (see `markEmptyFullPull`).
  const tokenBefore = since ? null : await accessTokenNow();
  const rows = await fetchAllRows<RemoteDietTrial>(
    'diet_trials',
    'id, pet_id, food_item_id, started_at, target_duration_days, status, completed_at, ' +
      'vet_name, notes, food_label, indication, phase, outcome, outcome_notes, ' +
      'stopped_reason, ended_at, transition_started_at, target_protein, ' +
      'target_protein_set_at, target_duration_days_initial, target_duration_set_at, ' +
      'target_duration_vet_directed, vet_visit_id, visit_origin, created_at, updated_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows) return;
  if (rows.length === 0) {
    // CUL-3101 — an empty full pull is a finished pull (see `markEmptyFullPull`).
    if (!since && !stale()) await markEmptyFullPull('diet_trials', stale, tokenBefore);
    return;
  }

  const localById = await loadLocalRowMeta(db, 'diet_trials', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  await rearmChildrenOfServerParents(db, 'diet_trials', rows);
  for (const t of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    await db.runAsync(
      `INSERT INTO diet_trials
        (id, pet_id, food_item_id, started_at, target_duration_days, status, completed_at,
         vet_name, notes, food_label, indication, phase, outcome, outcome_notes,
         stopped_reason, ended_at, transition_started_at, target_protein, target_protein_set_at,
         target_duration_days_initial, target_duration_set_at, target_duration_vet_directed,
         vet_visit_id, visit_origin, created_at, updated_at, synced, sync_error)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,NULL)
       ON CONFLICT(id) DO UPDATE SET
         pet_id=excluded.pet_id, food_item_id=excluded.food_item_id,
         started_at=excluded.started_at, target_duration_days=excluded.target_duration_days,
         status=excluded.status, completed_at=excluded.completed_at,
         vet_name=excluded.vet_name, notes=excluded.notes, food_label=excluded.food_label,
         indication=excluded.indication, phase=excluded.phase, outcome=excluded.outcome,
         outcome_notes=excluded.outcome_notes, stopped_reason=excluded.stopped_reason,
         ended_at=excluded.ended_at, transition_started_at=excluded.transition_started_at,
         target_protein=excluded.target_protein, target_protein_set_at=excluded.target_protein_set_at,
         target_duration_days_initial=excluded.target_duration_days_initial,
         target_duration_set_at=excluded.target_duration_set_at,
         target_duration_vet_directed=excluded.target_duration_vet_directed,
         vet_visit_id=excluded.vet_visit_id, visit_origin=excluded.visit_origin,
         updated_at=excluded.updated_at, synced=1, sync_error=NULL
       WHERE diet_trials.synced = 1 AND diet_trials.updated_at IS ?`,
      [
        t.id, t.pet_id, t.food_item_id ?? null, t.started_at, t.target_duration_days,
        t.status, t.completed_at ?? null, t.vet_name ?? null, t.notes ?? null,
        t.food_label ?? null, t.indication ?? null, t.phase ?? 'elimination',
        t.outcome ?? null, t.outcome_notes ?? null, t.stopped_reason ?? null,
        t.ended_at ?? null, t.transition_started_at ?? null,
        t.target_protein ?? null, t.target_protein_set_at ?? null,
        // BOOLEAN → INTEGER, and `?? null` is NOT enough on its own here: `false`
        // is falsy, so a nullish-coalesce alone would let it through, and `false`
        // is not a value SQLite will bind. Three states, mapped one to one —
        // true→1, false→0, null/undefined→NULL — because §5.1 needs NULL and false
        // to mean the same thing downstream WITHOUT the pull inventing either.
        t.target_duration_days_initial ?? null, t.target_duration_set_at ?? null,
        t.target_duration_vet_directed == null ? null : t.target_duration_vet_directed ? 1 : 0,
        t.vet_visit_id ?? null,
        t.vet_visit_id ? t.visit_origin ?? null : null,
        t.created_at, t.updated_at,
        // CUL-2821 — the local version last-write-wins JUDGED (see `judgedVersion`).
        judgedVersion(localById, t.id),
      ],
    );
  }
  // CUL-1459 — fill a local NULL from the server for every row fetched, whether or not LWW
  // rewrote it: the window's provenance and the visit link. The re-pull after the column
  // upgrade (COLUMN_UPGRADES `rehydrate`) returns rows whose updated_at equals the local copy,
  // which reconcileBatch rightly leaves alone, so without this an upgraded phone kept NULL
  // where the server holds a value, and its next edit to the trial pushed that NULL over it.
  // Fills only a NULL (COALESCE), only on a synced row, and touches no other column and no
  // updated_at: it records values the server already has, and queues nothing. The CUL-1396
  // shape.
  if (stale()) return;
  for (const t of rows) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    const vetDirected = t.target_duration_vet_directed == null ? null : t.target_duration_vet_directed ? 1 : 0;
    if (t.target_duration_days_initial == null && t.target_duration_set_at == null
      && vetDirected == null && t.vet_visit_id == null) continue;
    // CUL-2821 — the link fills only at the version the server sent (`visitLinkFillGate`): a
    // trial taken off its visit holds a NULL the owner chose. The window's first length and
    // the date of its last move have no writer that clears them, so they keep filling
    // whatever the version. The vet's answer does: a *Keep going* writes NULL over it, so it
    // has its own gate (`vetAnswerFillGate`, CUL-2800), read AFTER the version so that a move
    // landing between the two reads fails the statement's `updated_at IS ?`.
    const gate = await visitLinkFillGate(db, 'diet_trials', t.id, t.updated_at);
    if (!gate) continue;
    const sameMove = await vetAnswerFillGate(db, t.id, t.target_duration_set_at);
    if (stale()) break; // again after the gate's read: the write is what must not land
    await db.runAsync(
      `UPDATE diet_trials SET
         target_duration_days_initial = COALESCE(target_duration_days_initial, ?),
         target_duration_set_at = COALESCE(target_duration_set_at, ?),
         target_duration_vet_directed = COALESCE(target_duration_vet_directed, ?),
         vet_visit_id = COALESCE(vet_visit_id, ?),
         -- CUL-3037: the origin fills with the link it belongs to, and only where the local
         -- link is that same visit (an origin never sits under another link).
         visit_origin = CASE WHEN visit_origin IS NULL AND COALESCE(vet_visit_id, ?) IS ?
                             THEN ? ELSE visit_origin END
       WHERE id = ? AND updated_at IS ? AND synced = 1`,
      [t.target_duration_days_initial ?? null, t.target_duration_set_at ?? null, sameMove ? vetDirected : null,
       gate.fill ? t.vet_visit_id ?? null : null,
       gate.fill ? t.vet_visit_id ?? null : null, t.vet_visit_id ?? null,
       gate.fill && t.vet_visit_id ? t.visit_origin ?? null : null,
       t.id, gate.localUpdatedAt],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('diet_trials', wm);
}

async function hydrateDietTrialFoods(db: Db, stale: () => boolean): Promise<void> {
  // B-417 — the allowed set (migration 040 §3.2). LWW on updated_at like its
  // parent. `deleted_at` is a normal column here, and carrying it is the entire
  // mechanism behind the cross-device acceptance criterion: a food removed on
  // device A is an UPDATE, so the removal TRAVELS and device B stops permitting
  // it on the next flush. No absence pass — nothing hard-deletes these rows
  // except a food/trial/pet CASCADE, and each of those removes the parent whose
  // own pull already reflects it.
  const since = await getWatermark('diet_trial_foods');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteDietTrialFood>(
    'diet_trial_foods',
    'id, diet_trial_id, pet_id, food_item_id, role, food_label, allowed_from, ' +
      'allowed_until, deleted_at, created_at, updated_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;

  const localById = await loadLocalRowMeta(db, 'diet_trial_foods', rows.map((r) => r.id), 'updated_at');
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  // CUL-305 — the allowed set lands as ONE unit. The log-time trial heads-up reads
  // this table's row count to decide whether a meal was off-diet, and its verdict
  // spends a one-per-food-per-trial budget the owner never gets back; a reader that
  // caught this loop half-way on a second device saw a wet+dry trial as single-food
  // and burned that budget on a false heads-up. Inside one transaction no reader
  // observes a partial set: it sees the set as it was, or the set as it is.
  await db.withTransactionAsync(async () => {
    for (const f of toWrite) {
      if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
      // NATURAL-KEY COLLISION RESOLUTION, and it is not optional — without it a
      // single colliding local row throws and aborts the rest of the table's
      // hydration. Full argument (and the proof that the `synced = 0` guard is both
      // safe and complete) lives with the statement in lib/dietTrialMirror.ts.
      await db.runAsync(DIET_TRIAL_FOOD_COLLISION_SQL, [
        f.diet_trial_id, f.food_item_id, f.role, f.allowed_from, f.id,
      ]);
      // A break, never a throw: nothing is wrong, the owner signed out. (The wipe waits for
      // this transaction to end before it deletes, lib/db.ts, so a rollback here could no
      // longer undo it either way: CUL-2953.)
      if (stale()) break;
      // identity columns (diet_trial_id, pet_id, food_item_id) and created_at are
      // immutable and deliberately omitted from the SET — created_at appears in the
      // column list for the INSERT branch only, so that asymmetry is correct, not
      // B-057 drift (mirrors hydrateMeals).
      await db.runAsync(
        `INSERT INTO diet_trial_foods
          (id, diet_trial_id, pet_id, food_item_id, role, food_label, allowed_from,
           allowed_until, deleted_at, created_at, updated_at, synced, sync_error)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,1,NULL)
         ON CONFLICT(id) DO UPDATE SET
           role=excluded.role, food_label=excluded.food_label,
           allowed_from=excluded.allowed_from, allowed_until=excluded.allowed_until,
           deleted_at=excluded.deleted_at, updated_at=excluded.updated_at,
           synced=1, sync_error=NULL
         WHERE diet_trial_foods.synced = 1`,
        [
          f.id, f.diet_trial_id, f.pet_id, f.food_item_id, f.role ?? 'primary_diet',
          f.food_label, f.allowed_from, f.allowed_until ?? null, f.deleted_at ?? null,
          f.created_at, f.updated_at,
        ],
      );
    }
  });
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('diet_trial_foods', wm);
}

async function hydrateNotificationPreferences(db: Db, stale: () => boolean): Promise<void> {
  // B-661 — the per-account notification-preferences mirror. A pet-agnostic,
  // account-scoped LWW table reconciled exactly like diet_trials: incremental on
  // updated_at with the commit-skew overlap, replace only when the remote row is
  // strictly newer (a pending local toggle isn't clobbered; push-before-pull ships
  // it up first regardless). The `WHERE ...synced = 1` backstop guarantees a
  // hydrate write can never overwrite an unpushed local edit, and keeps a
  // QUARANTINED row (synced = 0, sync_error set) intact rather than rewritten.
  //
  // `user_id` is DELIBERATELY NOT selected: the mirror stores no account owner
  // (single-account, RLS already scopes the pull to this account). `enabled` is a
  // Postgres boolean → coerced to INTEGER 0/1 for SQLite. No local FK, so its order
  // in the cycle is free. No absence pass — a preference is off-not-erased (never
  // hard-deleted), so there is no server-side hard delete a pull cannot observe.
  const since = await getWatermark('notification_preferences');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<RemoteNotificationPreference>(
    'notification_preferences',
    'id, pet_id, category, enabled, use_pet_name, fire_local_time, created_at, updated_at',
    floor ? { column: 'updated_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;

  const localById = await loadLocalRowMeta(
    db, 'notification_preferences', rows.map((r) => r.id), 'updated_at',
  );
  const { toWrite } = reconcileBatch(rows, localById, 'lww');
  if (stale()) return; // FR-9: signed out during the fetch — don't write to a wiped store.
  for (const p of toWrite) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    // created_at is immutable and appears in the column list for the INSERT branch
    // only (the hydrateMeals asymmetry, not B-057 drift). enabled + use_pet_name (the
    // DR-6 warmth opt-in) coerce boolean → 0/1. fire_local_time rides as-is — wall-
    // clock text, never parsed.
    await db.runAsync(
      `INSERT INTO notification_preferences
        (id, pet_id, category, enabled, use_pet_name, fire_local_time, created_at, updated_at, synced, sync_error)
       VALUES (?,?,?,?,?,?,?,?,1,NULL)
       ON CONFLICT(id) DO UPDATE SET
         pet_id=excluded.pet_id, category=excluded.category, enabled=excluded.enabled,
         use_pet_name=excluded.use_pet_name,
         fire_local_time=excluded.fire_local_time, updated_at=excluded.updated_at,
         synced=1, sync_error=NULL
       WHERE notification_preferences.synced = 1`,
      [p.id, p.pet_id ?? null, p.category, p.enabled ? 1 : 0, p.use_pet_name ? 1 : 0,
       p.fire_local_time ?? '21:00', p.created_at, p.updated_at],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.updated_at), since);
  if (stale()) return;
  if (wm) await setWatermark('notification_preferences', wm);
}

// FR-8 — hard-deleted-meal absence reconciliation (PM ruling: absence-reconcile,
// not a tombstone schema). The food-deletion cascade hard-`DELETE`s meals
// server-side, and a pull (incremental or full) can't observe a row that no
// longer exists — so a meal deleted on device A would linger as a ghost on
// device B forever. Each cycle we pull the server's full set of meal ids
// (id-only — cheap, the "bounded reconciliation pass" of requirements §5.3) and
// delete any local meal the server no longer has. This is deliberately a FULL id
// pull, not incremental: absence can only be detected against the complete server
// set. The pure mealsToDeleteByAbsence guards the load-bearing rule — an unsynced
// local meal (synced = 0) is NOT yet on the server and must never be reconciled
// away.
async function reconcileDeletedMeals(db: Db, stale: () => boolean): Promise<void> {
  await reconcileByAbsence(db, 'meals', stale);
}

// The same verified absence pass for a bowl's components (Mixed meals row 2, spec §3
// point 4). A component is never hard-deleted by a client (105 grants no DELETE), but the
// events and pets cascades remove it server-side, which no incremental pull can observe;
// left here, a ghost row would keep a deleted bowl reading as a mix.
async function reconcileDeletedMealComponents(db: Db, stale: () => boolean): Promise<void> {
  await reconcileByAbsence(db, 'meal_components', stale);
}

// The one absence pass both tables run (CUL-2076: the meals copy had drifted from the
// components one and could delete a meal a push landed mid-pass). Skipping is always the
// safe direction, so every step that cannot vouch for its read returns without deleting.
async function reconcileByAbsence(db: Db, table: 'meals' | 'meal_components', stale: () => boolean): Promise<void> {
  // The local set is read FIRST: a push running beside this pass (insertMeal and
  // setMealComponents each fire one) can land a row and mark it synced after the server's
  // id list was read, and that row must not look like a ghost. Only a row already synced
  // before the server read can be.
  const local = await db.getAllAsync<{ id: string; synced: number }>(`SELECT id, synced FROM ${table}`);
  // ⚠️ Verified full pull. This pass DELETEs by absence, so a SILENTLY truncated
  // read (PostgREST can return data:[] with no error under load / statement
  // timeout) would make every synced local row look like a ghost and mass-delete
  // real data — the highest-blast-radius line in hydration. Guard: get the exact
  // server count first, then the full id set, and proceed ONLY if they match.
  const { count, error: countErr } = await supabase
    .from(table)
    .select('id', { count: 'exact', head: true });
  if (countErr || count === null) {
    console.warn(`[hydrate] ${table} count failed, skipping absence pass:`, countErr?.message);
    return;
  }
  const remote = await fetchAllRows<{ id: string }>(table, 'id');
  // null = couldn't read the server set (error). Do NOT delete blind on a failed
  // read — an empty [] (genuinely no server rows) is a valid set to reconcile
  // against, but a null is "we don't know", so skip this cycle.
  if (remote === null) return;
  if (remote.length !== count) {
    console.warn(`[hydrate] ${table} id pull incomplete (${remote.length}/${count}), skipping absence pass`);
    return;
  }
  if (stale()) return; // FR-9: signed out mid-cycle — don't touch the wiped store.
  // An empty server answer never deletes. When getSession() comes back empty (a retryable
  // refresh failure, no SIGNED_OUT), supabase-js sends the anon key, and anon may SELECT
  // meals: RLS answers count 0, [] and [] with no error, which would delete every synced
  // meal. The cost is that an account whose every row really was removed keeps its ghosts.
  if (count === 0 && local.some((r) => r.synced === 1)) {
    console.warn(`[hydrate] ${table} server answered empty beside synced local rows, skipping absence pass`);
    return;
  }
  const candidates = mealsToDeleteByAbsence(new Set(remote.map((r) => r.id)), local);
  if (candidates.length === 0) return;
  // The id pull pages by offset, so a cascade delete and an insert landing between two pages
  // can shift a page and skip live rows while the total still matches the count (adversarial
  // pass 2). Ask the server about each candidate by id before deleting it; a row the targeted
  // read still finds is not a ghost, and a failed read deletes nothing. Each read also asks for
  // one id the pull just saw (the canary): a re-check that went out on the anon key answers []
  // with no error, and only a missing canary tells that apart from a chunk of real ghosts.
  const canary = remote[0]?.id;
  if (canary === undefined) return;
  const CHUNK = 400;
  const toDelete: string[] = [];
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const chunk = candidates.slice(i, i + CHUNK);
    const { data: still, error: checkErr } = await supabase.from(table).select('id').in('id', [...chunk, canary]);
    if (checkErr || !still) {
      console.warn(`[hydrate] ${table} absence re-check failed, skipping absence pass:`, checkErr?.message);
      return;
    }
    const present = new Set((still as { id: string }[]).map((r) => r.id));
    if (!present.has(canary)) {
      console.warn(`[hydrate] ${table} absence re-check lost a live row, skipping absence pass`);
      return;
    }
    toDelete.push(...chunk.filter((id) => !present.has(id)));
  }
  if (toDelete.length === 0) return;
  if (stale()) return;
  for (let i = 0; i < toDelete.length; i += CHUNK) {
    if (stale()) break; // FR-9, per row (CUL-2947): see hydrateFromCloud
    const chunk = toDelete.slice(i, i + CHUNK);
    // `synced = 1` again: a row re-queued by an edit since the snapshot is pending, not a ghost.
    await db.runAsync(`DELETE FROM ${table} WHERE synced = 1 AND id IN (${chunk.map(() => '?').join(',')})`, chunk);
  }
}

// Pull the account's pet data down into local SQLite. Called by runSync AFTER
// the push flush (FR-2: push-before-pull, so a not-yet-pushed local edit is
// sent up before remote state is read down). Order: parents before their FK
// children — events before meals/event_attachments (both FK → events.id),
// vet_visits before their attachments. Each table is isolated in its own
// try/catch so a failure on one (e.g. a SQLite FK error on an orphan child)
// cannot abandon the tables after it; the next trigger retries.
async function runHydrationStep(label: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.warn(`[hydrate] ${label} step failed:`, e);
  }
}

export async function hydrateFromCloud(): Promise<void> {
  // FR-9: capture the sign-out epoch; each step re-checks it before writing so a
  // sign-out + local wipe landing mid-cycle aborts the rest instead of
  // re-populating the just-cleared store. Captured BEFORE the session read (CUL-2947): a
  // sign-out landing during that await, while auth still hands back the old session, would
  // otherwise be taken as the starting point and the whole pull would write unfenced.
  // PER ROW, not per step (CUL-2947, rls-privacy-reviewer): every write loop below checks
  // `stale()` as the first thing each iteration does, and again after any read it awaits
  // before its write. A check once before the loop let a wipe landing between two rows have
  // the rest inserted into the emptied table as `synced = 1` rows of the account that left.
  // The check sits right against the write on purpose: `notifySignedOut()` moves the epoch
  // before the wipe's first await, so the one write that can still be in flight was issued
  // before the wipe began. Wherever it lands, the wipe removes it: `clearLocalData`
  // (lib/db.ts) reads every table back after its deletes and clears again whatever is not
  // empty (CUL-2953), so this no longer leans on the wipe reading before it deletes.
  // `lib/syncSignOutFence.test.ts` fails on a loop added without a fence.
  const epoch = currentSignOutEpoch();
  const stale = () => currentSignOutEpoch() !== epoch;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session || stale()) return;

  const db = getDb();
  // CUL-1214 — whether this cycle READ the two record tables (an empty answer counts).
  // An account with nothing logged never earns a watermark on either, so these two
  // reads, not a row count, are what retire the cold-start wait (lib/coldStart.ts).
  let eventsPulled = false;
  let visitsPulled = false;
  await runHydrationStep('events', async () => {
    eventsPulled = await hydrateEvents(db, stale);
  });
  if (stale()) return;
  await runHydrationStep('meals', () => hydrateMeals(db, stale));
  if (stale()) return;
  // FR-8: drop ghost meals the server hard-deleted. After hydrateMeals so any
  // just-inserted meal is already present in the local set (and in the server
  // set, so it won't be flagged).
  await runHydrationStep('meals:absence', () => reconcileDeletedMeals(db, stale));
  if (stale()) return;
  // Mixed meals row 2 (CUL-2051): a bowl's components after its meals (spec §3 point 4),
  // then their own absence pass.
  await runHydrationStep('meal_components', () => hydrateMealComponents(db, stale));
  if (stale()) return;
  await runHydrationStep('meal_components:absence', () => reconcileDeletedMealComponents(db, stale));
  if (stale()) return;
  // B-186: weight_checks.event_id → events (CASCADE), so it must follow
  // hydrateEvents (run first, above). LWW child like meals; no absence pass.
  await runHydrationStep('weight_checks', () => hydrateWeightChecks(db, stale));
  if (stale()) return;
  // CUL-868: looks.event_id → events (CASCADE) locally and server-side, so it must
  // follow hydrateEvents for the same reason weight_checks does. LWW child; no
  // absence pass — a look is only ever soft-deleted through its parent's
  // deleted_at, which hydrateEvents propagates.
  await runHydrationStep('looks', () => hydrateLooks(db, stale));
  if (stale()) return;
  // Engines v3 PR-30q: intake_checks names its vomit (no local FK); after hydrateEvents,
  // so the parent is present for the readers that join it.
  await runHydrationStep('intake_checks', () => hydrateIntakeChecks(db, stale));
  if (stale()) return;
  // Links PR-02 (CUL-3180): event_links names its log (no local FK); after hydrateEvents, so
  // the scrub below sees every log removal this pull brought. Whatever the links flag says.
  let linksPulled = false;
  await runHydrationStep('event_links', async () => {
    linksPulled = await hydrateEventLinks(db, stale);
  });
  if (stale()) return;
  await runHydrationStep('event_links:scrub', () => scrubLinksOfRemovedLogs(db));
  if (stale()) return;
  // Links PR-13 (CUL-3222, spec §7.2, C2): the phone clips after this account's links are down:
  // another account's held folder is purged, this account's held files re-attach, a hold ends
  // once the pull above has read, and the sweep deletes any clip no live row names.
  // Required lazily, as lib/eventLinks.ts requires this file: an import here would put the clip
  // writers in every importer's closure (Home's included, guards/homeWrites.test.ts).
  await runHydrationStep('phone clips', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { settlePhoneClips } = require('./phoneClips') as typeof import('./phoneClips');
    return settlePhoneClips(session.user.id, linksPulled, stale);
  });
  if (stale()) return;
  await runHydrationStep('event_attachments', () => hydrateEventAttachments(db, stale));
  if (stale()) return;
  // HV-5 (CUL-1162): the per-incident read's copy on the phone. No local FK to events,
  // so the order is free; it sits beside the attachments it describes. The step's body
  // is `lib/readCopy.ts`, the one module allowed to write the copy, which is why it
  // lives there and not inline here, and why this file names neither table, not even in
  // the step's label (`guards/readState.test.ts` keeps it that way).
  await runHydrationStep('verdict copy', () => pullReadCopies(db, stale));
  if (stale()) return;
  await runHydrationStep('vet_visits', async () => {
    visitsPulled = await hydrateVetVisits(db, stale);
  });
  if (stale()) return;
  // Written as soon as both reads are known, not after the ~20 steps that follow, so an
  // app killed mid-cycle (or a slow late step) costs no extra wait on the next launch.
  // The account's id rides in the value: a marker that survived a failed wipe never
  // vouches for the next account on this phone.
  if (eventsPulled && visitsPulled) {
    await runHydrationStep('cold-start marker', async () => {
      if (!stale()) await markRecordHydrated(session.user.id);
    });
    if (stale()) return;
  }
  await runHydrationStep('vet_visit_attachments', () => hydrateVetVisitAttachments(db, stale));
  if (stale()) return;
  // B-478: vet_documents declares no local FK (its vet_visit_id link is optional
  // and may name a visit this device has not pulled yet), so nothing would throw on
  // a different order — but it runs AFTER vet_visits so the common case has its
  // linked visit already present, keeping the vet family contiguous and the
  // parents-before-children reading of this list true.
  await runHydrationStep('vet_documents', () => hydrateVetDocuments(db, stale));
  if (stale()) return;
  // CUL-899 VV-1: vet_appointments declares no local FK on vet_visit_id (the
  // vet_documents precedent — the link may name a visit this device has not pulled
  // yet), so nothing would throw on a different order. It runs AFTER vet_visits so
  // the common case has its linked visit already present, keeping the vet family
  // contiguous and the parents-before-children reading of this list true.
  await runHydrationStep('vet_appointments', () => hydrateVetAppointments(db, stale));
  if (stale()) return;
  // Engines v3 PR-36: the call record and its ledger. No local FK, so the order is free;
  // the call before its ledger keeps the parents-before-children reading of this list.
  await runHydrationStep('vet_calls', () => hydrateVetCalls(db, stale));
  if (stale()) return;
  await runHydrationStep('vet_call_follow_ups', () => hydrateVetCallFollowUps(db, stale));
  if (stale()) return;
  await runHydrationStep('feeding_arrangements', () => hydrateFeedingArrangements(db, stale));
  if (stale()) return;
  // B-117: medications has no local FK; medication_administrations.event_id →
  // events (CASCADE), so it must follow hydrateEvents (run first, above).
  await runHydrationStep('medications', () => hydrateMedications(db, stale));
  if (stale()) return;
  await runHydrationStep('medication_administrations', () => hydrateMedicationAdministrations(db, stale));
  if (stale()) return;
  // B-417: neither diet-trial table declares a local FK, so the order is free —
  // parent before child for readability, and after the medication mirror so the
  // two mirrors stay contiguous.
  await runHydrationStep('diet_trials', () => hydrateDietTrials(db, stale));
  if (stale()) return;
  await runHydrationStep('diet_trial_foods', () => hydrateDietTrialFoods(db, stale));
  if (stale()) return;
  // B-661: account-scoped, no local FK — order is free. Last, after the mirrors.
  await runHydrationStep('notification_preferences', () => hydrateNotificationPreferences(db, stale));
}

// HV-5 (CUL-1162) — a per-incident read that just landed on THIS device, saved to the
// phone's copy at the moment it lands rather than at the next sync cycle. Called by the
// analysis chain before it settles and by the realtime watch before each check
// (`lib/analysis.ts`); the reason is `lib/readCopy.ts`'s header. It lives here, not
// there, because the sign-out epoch does: a sign-out landing mid-save must not write the
// previous account's verdict into the copy the wipe just cleared (FR-9). The session is
// checked first (supabase-sync Pattern 4). Never throws: a landed read that could not be
// copied is not something a caller can act on, and the next cycle's pull brings it.
// Resolves true when the copy CHANGED, which is the watch's cue to tell Home.
//
// TWO sessions must agree, not one (the rls-privacy-reviewer's R1 on #912). A chain is
// fire-and-forget from the log path, so it can settle long after the account that
// started it is gone. On an ordinary sign-out auth-js drops its session first and the
// check above returns. The §6.4 recovery swap is the other order: step 3 nulls the
// APP's session, step 4 wipes this device while auth-js still holds the previous
// account's live session, and only step 5 hands over. A chain settling inside that
// window saw a live session and captured the post-wipe epoch, so nothing was stale: it
// wrote the previous account's verdict into the copy the wipe had just cleared, where
// no later wipe removed it. The app's session is the one step 3 nulls, so it is read
// synchronously, right before the epoch is taken, and must name the same account. AFTER
// the await, never before it: a getSession slow enough to span step 3 and the wipe would
// otherwise carry a gate read from before the swap (`lib/readCopySync.test.ts` pins it).
export async function refreshReadCopy(eventId: string): Promise<boolean> {
  return (await refreshReadCopyOutcome(eventId)) === 'changed';
}

/** What a landed read's save to the copy came to (CUL-1198 item 2). `failed` is a read the
 *  server could not be asked about, or a local write that threw: the one outcome a chain
 *  that invoked a read keeps watching for, because nothing else brings that read to the
 *  phone before the next sync cycle. `skipped` is no session, or two that disagree: never
 *  retried, since a watch would only ask again under the same gate. */
export type ReadCopyOutcome = 'changed' | 'unchanged' | 'failed' | 'skipped';

/** `refreshReadCopy`, saying which of the four it came to. Same gates, same never-throws. */
export async function refreshReadCopyOutcome(eventId: string): Promise<ReadCopyOutcome> {
  // A failure is only `failed` inside the account that asked: once a sign-out moved the
  // epoch, it is `skipped`, so nobody starts a watch carrying the previous account's
  // event id into the next one (CUL-1127's class).
  let epoch: number | null = null;
  const failed = (): ReadCopyOutcome => (epoch !== null && currentSignOutEpoch() === epoch ? 'failed' : 'skipped');
  // Taken BEFORE the session read (CUL-2953, as CUL-2947 did for the main pull): a sign-out
  // landing during that await, while both sessions still name the account that is leaving,
  // would otherwise be taken as the starting point and the save would land in the wiped copy.
  // The app's session is still read after the await (R1 above); only the marker moved.
  const asked = currentSignOutEpoch();
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return 'skipped';
    const appSession = useAuthStore.getState().session;
    if (!appSession || appSession.user.id !== session.user.id) return 'skipped';
    if (currentSignOutEpoch() !== asked) return 'skipped';
    epoch = asked;
    const changed = await pullReadCopyFor(getDb(), eventId, () => currentSignOutEpoch() !== asked);
    if (changed === null) return failed();
    return changed > 0 ? 'changed' : 'unchanged';
  } catch (e) {
    console.warn('[sync] read copy refresh failed:', e);
    return failed();
  }
}

// One full sync cycle: push local writes UP, then pull remote rows DOWN
// (FR-2 push-before-pull). Shared by the useSync auto-triggers (mount /
// foreground / reconnect) and the History pull-to-refresh, so the ordering and
// the in-flight guard live in one place. Module-level guard: only one cycle
// runs at a time across ALL callers — overlapping cycles would double-pull and
// interleave writes. A caller that arrives while one is running no-ops (the
// running cycle covers it).
let syncCycleInFlight = false;
// The PUSH half of a cycle, extracted so sign-out can drain the queue without
// also pulling (B-430). FK order matters: events before medication_administrations
// (the dose child FK→events), regimens before administrations, and
// medication_items pre-synced inside each medication writer (Pattern 6) → items →
// events → regimens → administrations overall.
//
// Not exported on its own account — callers want syncNow() or
// flushPendingForSignOut(). Pulling on the way out of the app would be pure waste:
// the wipe deletes whatever it hydrates, moments later.
// ── Engines v3 PR-35: the owner's care answers ──────────────────────────────────

/**
 * Push the owner's queued care answers (`care_acknowledgements`, migration 082).
 *
 * THE SERVER TABLE IS APPEND-ONLY BY RLS: authenticated holds INSERT on nine named
 * columns and no UPDATE, so this is a plain INSERT of exactly those columns, never an
 * upsert (a merge upsert needs UPDATE; created_at is left to the server's clock, which
 * orders "latest wins"). A 23505 on the primary key means THIS row already landed (a
 * response lost on the way back), since the id is minted on this phone and the table
 * has no other unique index: it is marked synced, never quarantined.
 *
 * PARENT-GATED (`visitLandedSql`, `parentLandedSql`): 082's same-pet guard looks every
 * link up before the foreign keys can answer, so a row sent ahead of its visit, trial,
 * course or retracted answer is refused with a terminal 23514.
 *
 * RE-SELECTS UNTIL NOTHING MOVES. An Undo is held behind its answer, so one read sends the
 * answer and leaves the Undo for a later sync, and the regen between them would show
 * "Your vet knows" over a choice the owner already took back (adversarial F2). So the drain
 * reads again after each pass that landed something, and regenerates once, at the end.
 *
 * THE CARE STATE IS THE SERVER'S, so each pet whose answers landed gets a Signal regen
 * (only a regen run after the row landed can read it, §3.3). Fired for every row that
 * landed, even when a later row stopped the drain on a transient error.
 *
 * SIGN-OUT (CUL-642's class, rls-privacy-reviewer): the regen is armed after a network
 * round trip, so it could otherwise arm after `wipeLocalSession` cancelled every pending
 * regen and carry the previous owner's pet id under the next account's token. The drain
 * captures the sign-out epoch and stops, marking and arming nothing, once it moves.
 */
export function syncPendingCareAcknowledgements(): Promise<void> {
  return serializeQueuePush('care_acknowledgements', drainCareAcknowledgementsQueue);
}

const CARE_ACK_MAX_PASSES = 5;

async function drainCareAcknowledgementsQueue(): Promise<void> {
  const epoch = currentSignOutEpoch();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const db = getDb();
  const landedPets = new Set<string>();
  try {
    for (let pass = 0; pass < CARE_ACK_MAX_PASSES; pass++) {
      if (epoch !== currentSignOutEpoch()) return;
      const mark = landingMark();
      const rows = await db.getAllAsync<{
        id: string; pet_id: string; symptom_type: string; source: string; anchor_on: string;
        vet_visit_id: string | null; diet_trial_id: string | null; medication_id: string | null;
        retracts: string | null;
      }>(
        `SELECT * FROM care_acknowledgements WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
       AND ${visitLandedSql('care_acknowledgements')}
       AND ${parentLandedSql('care_acknowledgements')}
     ORDER BY created_at ASC, rowid ASC LIMIT 50`,
      );
      let landedThisPass = 0;
      const childCtx = await childPushContext(db, 'care_acknowledgements', rows, mark);
      for (const r of rows) {
        const { data, error } = await supabase
          .from('care_acknowledgements')
          .insert({
            id: r.id, pet_id: r.pet_id, symptom_type: r.symptom_type, source: r.source,
            anchor_on: r.anchor_on, vet_visit_id: r.vet_visit_id, diet_trial_id: r.diet_trial_id,
            medication_id: r.medication_id, retracts: r.retracts,
          })
          .select('id');
        // A sign-out landed while the request was in the air: this account's rows are gone
        // from the phone, and nothing more may be marked or armed for them.
        if (epoch !== currentSignOutEpoch()) return;
        if (error && error.code !== '23505') {
          if (classifySyncFailure(error) === 'transient') {
            console.warn('[sync] care_acknowledgements push failed (retrying next cycle):', error.message);
            return;
          }
          await recordChildPushFailure(db, 'care_acknowledgements', r, error, childCtx);
          continue;
        }
        if (!error && !((data ?? []) as { id: string }[]).some((d) => d.id === r.id)) {
          console.warn(`[sync] care_acknowledgements row ${r.id} returned no id (RLS-blocked?) — left queued`);
          await recordPushFailure(db, 'care_acknowledgements', r, RLS_FILTERED_ERROR);
          continue;
        }
        await markSyncedInsertOnly(db, 'care_acknowledgements', [r.id]);
        landedPets.add(r.pet_id);
        landedThisPass += 1;
      }
      if (landedThisPass === 0) break;
    }
  } finally {
    if (landedPets.size > 0 && epoch === currentSignOutEpoch()) {
      // Required lazily: lib/signal.ts imports this module, so a top-level import would be
      // a cycle. By the time a row has landed, both modules are long loaded.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { triggerSignalRegenDebounced } = require('./signal') as typeof import('./signal');
      for (const petId of landedPets) {
        // An Undo of an answer that HAS landed, still waiting here (its push stopped on a
        // transient error): a regen now would draw "Your vet knows" over a choice the owner
        // took back, and write the quiet state the next run reads as its prior (adversarial
        // pass 2, N3). The regen waits for the drain that lands the Undo.
        const pendingUndo = await db.getFirstAsync<{ id: string }>(
          `SELECT u.id FROM care_acknowledgements u
             JOIN care_acknowledgements a ON a.id = u.retracts
            WHERE u.pet_id = ? AND u.synced = 0 AND u.sync_error IS NULL AND a.synced = 1
            LIMIT 1`,
          [petId],
        );
        if (!pendingUndo) triggerSignalRegenDebounced(petId);
      }
    }
  }
}

// ── Engines v3 PR-36: the call record and its ledger ─────────────────────────────

/**
 * Push the owner's queued calls (`vet_calls`) and then their ledger rows
 * (`vet_call_follow_ups`), migration 082.
 *
 * The same contract as the care answers above: a plain INSERT of the columns 082 grants
 * (created_at is the server's, so the server's clock orders "latest wins"), a 23505 on our
 * own id counts as landed (the id is minted here and the only other unique index is the
 * one-owed-per-call index, which our writer never trips: it writes one owed row per call),
 * and a row is held until its parents have landed (`parentLandedSql`), because 082's guard
 * refuses an unseen event or call with a TERMINAL 23514.
 *
 * The ledger drains after the calls in the same run, so an "I've called" written offline
 * lands as a pair on the first sync that can reach the server.
 *
 * SIGN-OUT: the drain captures the sign-out epoch and marks nothing once it moves, so a
 * response that lands after `wipeLocalSession` cannot write into the next account's store.
 */
export function syncPendingVetCalls(): Promise<void> {
  return serializeQueuePush('vet_calls', drainVetCallsQueue).then(() =>
    serializeQueuePush('vet_call_follow_ups', drainVetCallFollowUpsQueue),
  );
}

type CallQueueTable = 'vet_calls' | 'vet_call_follow_ups';

async function insertQueuedRows<T extends { id: string }>(
  table: CallQueueTable,
  rows: readonly T[],
  payload: (r: T) => object,
  epoch: number,
  mark: number,
): Promise<'stop' | number> {
  const db = getDb();
  const childCtx = await childPushContext(db, table, rows, mark);
  let landed = 0;
  for (const r of rows) {
    const { data, error } = await supabase.from(table).insert(payload(r)).select('id');
    if (epoch !== currentSignOutEpoch()) return 'stop';
    if (error && error.code !== '23505') {
      if (classifySyncFailure(error) === 'transient') {
        console.warn(`[sync] ${table} push failed (retrying next cycle):`, error.message);
        return 'stop';
      }
      await recordChildPushFailure(db, table, r, error, childCtx);
      continue;
    }
    if (!error && !((data ?? []) as { id: string }[]).some((d) => d.id === r.id)) {
      console.warn(`[sync] ${table} row ${r.id} returned no id (RLS-blocked?) — left queued`);
      await recordPushFailure(db, table, r, RLS_FILTERED_ERROR);
      continue;
    }
    await markSyncedInsertOnly(db, table, [r.id]);
    landed += 1;
  }
  return landed;
}

const CALL_QUEUE_MAX_PASSES = 5;

async function drainVetCallsQueue(): Promise<void> {
  const epoch = currentSignOutEpoch();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const db = getDb();
  // Re-selects until nothing moves: an edited note or an Undo names its call and is held
  // behind it, so one read sends the call and the next sends what waited on it.
  for (let pass = 0; pass < CALL_QUEUE_MAX_PASSES; pass++) {
    if (epoch !== currentSignOutEpoch()) return;
    const mark = landingMark();
    const rows = await db.getAllAsync<{
      id: string; pet_id: string; called_on: string; event_id: string; note: string | null;
      supersedes: string | null; withdrawn: number; covers_rank: number | null; covers_from: string | null;
    }>(
      `SELECT * FROM vet_calls WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
       AND ${parentLandedSql('vet_calls')}
     ORDER BY created_at ASC, rowid ASC LIMIT 50`,
    );
    const landed = await insertQueuedRows('vet_calls', rows, (r) => ({
      id: r.id, pet_id: r.pet_id, called_on: r.called_on, event_id: r.event_id,
      note: r.note, supersedes: r.supersedes, withdrawn: r.withdrawn === 1,
      // The cover rides the root call only; 084's CHECK refuses it on a correction and
      // refuses a root without it, so a row written by an earlier build of this branch is
      // terminal there, never silently coverless.
      covers_rank: r.covers_rank, covers_from: r.covers_from,
    }), epoch, mark);
    if (landed === 'stop' || landed === 0) return;
  }
}

async function drainVetCallFollowUpsQueue(): Promise<void> {
  const epoch = currentSignOutEpoch();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const db = getDb();
  for (let pass = 0; pass < CALL_QUEUE_MAX_PASSES; pass++) {
    if (epoch !== currentSignOutEpoch()) return;
    const mark = landingMark();
    const rows = await db.getAllAsync<{
      id: string; pet_id: string; vet_call_id: string | null; event_id: string; reason: string;
      status: string; answer: string | null; worth_it: string | null; due_at: string; expires_at: string;
    }>(
      `SELECT * FROM vet_call_follow_ups WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
       AND ${parentLandedSql('vet_call_follow_ups')}
     ORDER BY created_at ASC, rowid ASC LIMIT 50`,
    );
    const landed = await insertQueuedRows('vet_call_follow_ups', rows, (r) => ({
      id: r.id, pet_id: r.pet_id, vet_call_id: r.vet_call_id, event_id: r.event_id,
      reason: r.reason, status: r.status, answer: r.answer, worth_it: r.worth_it,
      due_at: r.due_at, expires_at: r.expires_at,
    }), epoch, mark);
    if (landed === 'stop' || landed === 0) return;
  }
}

// ── FAB PR-29: the day a pet's capture surface changed ─────────────────────────

/**
 * Push the queued capture-change rows (`capture_changes`, migration 091, CUL-1656)
 * through `record_capture_change` (migration 093, CUL-1701), never a plain INSERT.
 *
 * The function inserts the row and, when the pet already has one for the change (another
 * phone's, or this phone's before a sign-out wipe), keeps the EARLIER `first_seen_at`. A
 * plain insert kept whichever arrived first, so an offline phone that saw the change first
 * lost its date to a later phone that was online. 091 grants no UPDATE, so only a function
 * can lower the date. It takes exactly 091's writer columns: created_at stays the server's.
 *
 * WHAT COUNTS AS LANDED: no error. A replay of our own row (a lost response) is a no-op
 * success. A 23505 is NOT landed here: the conflict the plain insert met is now absorbed by
 * the function, so a 23505 can only be our id colliding with another row's, and the fact
 * is not on the server. It is terminal (the same id never lands), so the row quarantines.
 *
 * BEFORE 093 IS APPLIED the call answers PGRST202 (no such function), which carries no
 * SQLSTATE and so classifies transient: rows wait, attempts unspent, and push once it is.
 *
 * No parent gate: the only link is the pet, and pets are written remote-first.
 *
 * SIGN-OUT: stops, marking nothing, once the sign-out epoch moves.
 */
export function syncPendingCaptureChanges(): Promise<void> {
  return serializeQueuePush('capture_changes', drainCaptureChangesQueue);
}

async function drainCaptureChangesQueue(): Promise<void> {
  const epoch = currentSignOutEpoch();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const db = getDb();
  // One pass: nothing in this queue waits on another of its rows.
  const rows = await db.getAllAsync<{
    id: string; pet_id: string; change_key: string; first_seen_at: string;
  }>(
    `SELECT * FROM capture_changes WHERE synced = 0 AND ${NOT_QUARANTINED_SQL}
     ORDER BY created_at ASC, rowid ASC LIMIT 50`,
  );
  for (const r of rows) {
    if (epoch !== currentSignOutEpoch()) return;
    const { error } = await supabase.rpc('record_capture_change', {
      p_id: r.id, p_pet_id: r.pet_id, p_change_key: r.change_key, p_first_seen_at: r.first_seen_at,
    });
    if (epoch !== currentSignOutEpoch()) return;
    if (error) {
      if (classifySyncFailure(error) === 'transient') {
        console.warn('[sync] capture_changes push failed (retrying next cycle):', error.message);
        return;
      }
      await recordPushFailure(db, 'capture_changes', r, error);
      continue;
    }
    await markSyncedInsertOnly(db, 'capture_changes', [r.id]);
  }
}

// ── Engines v3 PR-28b: EN-4's re-check marker ───────────────────────────────────

/**
 * Ask `analyze-vomit` to re-floor around every log that owes it (`incident_floor_queue`,
 * CUL-1436; spec §8.4). Not a table push: each request is `{ event_id, mode: 'refloor' }`,
 * the server reads the settled record itself, and nothing is inserted anywhere.
 *
 * HELD until the trigger has landed (`floorTriggerLandedSql`): its event, and a meal's row.
 * Several markers waiting on one event (a log, then its rating, then an edit) send ONE
 * request, carrying the newest device claim, and are marked together: the server reads the
 * record as it now stands, so the later writes are already in what it reads.
 *
 * WHAT COUNTS AS LANDED. Any 2xx, a `skipped` answer included: `floor_off` means the
 * owner's flags are off on the server, and re-sending cannot change that. The server's
 * answer names the reads it re-floored; those are copied to the phone and handed to the
 * one-arrival rule (`lib/incidentFloorArrival.ts`), which may say one of them on a card
 * still showing the log that raised it.
 *
 * SIGN-OUT: the epoch guard of every drain here. Nothing is marked, copied or said once it
 * moves, so an answer that lands after `wipeLocalSession` cannot reach the next account.
 */
export function syncPendingIncidentFloors(): Promise<void> {
  // The marker is held until its event lands, so ask for the event's push first (each
  // goes through its own serialized entry point, C-24, and a run already going is joined).
  return syncPendingEvents()
    .then(() => syncPendingMeals())
    .then(() => syncPendingIntakeChecks())
    .catch((e: unknown) => console.warn('[sync] events push before re-check failed (queued):', e))
    .then(() => serializeQueuePush('incident_floor_queue', drainIncidentFloorQueue));
}

const FLOOR_QUEUE_MAX_PASSES = 3;
const FLOOR_EVENT_LINK = PARENT_LINKS.find((l) => l.child === 'incident_floor_queue' && l.parent === 'events')!;

async function drainIncidentFloorQueue(): Promise<void> {
  const epoch = currentSignOutEpoch();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return;
  const db = getDb();
  for (let pass = 0; pass < FLOOR_QUEUE_MAX_PASSES; pass++) {
    if (epoch !== currentSignOutEpoch()) return;
    const mark = landingMark();
    const rows = await db.getAllAsync<{ id: string; pet_id: string; event_id: string; device_claim: string | null }>(
      incidentFloorPushQueueSql(),
    );
    if (rows.length === 0) return;
    // One request per trigger, in the order its first marker was written.
    const byEvent = new Map<string, typeof rows>();
    for (const r of rows) byEvent.set(r.event_id, [...(byEvent.get(r.event_id) ?? []), r]);
    let landed = 0;
    for (const [eventId, group] of byEvent) {
      // Before each request, not only after: a sign-out during the previous trigger's
      // marking or arrival must not send the next trigger's id and claim under whatever
      // session follows (the privacy pass on PR-28b; CUL-642's class).
      if (epoch !== currentSignOutEpoch()) return;
      const claim = [...group].reverse().find((r) => r.device_claim !== null)?.device_claim ?? null;
      let parsedClaim: unknown = null;
      try {
        parsedClaim = claim ? JSON.parse(claim) : null;
      } catch {
        parsedClaim = null;
      }
      let data: unknown = null;
      let error: unknown = null;
      try {
        const res = await supabase.functions.invoke('analyze-vomit', {
          body: parsedClaim
            ? { event_id: eventId, mode: 'refloor', device_claim: parsedClaim }
            : { event_id: eventId, mode: 'refloor' },
        });
        data = res.data;
        error = res.error;
      } catch (e) {
        error = e;
      }
      if (epoch !== currentSignOutEpoch()) return;
      if (error) {
        const failure = classifyFloorCheckFailure(error);
        if (failure === 'transient') {
          console.warn('[sync] re-check failed (retrying next cycle):', error);
          return;
        }
        // CUL-2032: a 404 is the missing log's, and a log that landed after this pass's read
        // was re-armed while the request was in flight; spending an attempt here could park the
        // marker with nothing left to re-arm it.
        const logLanded = functionsErrorStatus(error) === 404
          && landedSince({ link: FLOOR_EVENT_LINK, id: eventId }, mark);
        for (const r of group) {
          if (logLanded) await rearmAfterLandedParent(db, 'incident_floor_queue', r, formatFloorCheckError(error));
          else await applyFailurePolicy(db, 'incident_floor_queue', r, failure, formatFloorCheckError(error));
        }
        continue;
      }
      await markSyncedInsertOnly(db, 'incident_floor_queue', group.map((r) => r.id));
      landed += 1;
      const results = (data as { results?: { event_id?: unknown }[] } | null)?.results;
      const floored = Array.isArray(results)
        ? results.map((r) => r?.event_id).filter((id): id is string => typeof id === 'string')
        : [];
      if (floored.length > 0) {
        // Lazy: lib/incidentFloorArrival.ts imports the stores and the copy reader, which
        // sit above this module. Never throws (its own contract); awaited so the next
        // request's answer is said after this one's.
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { onFloorLanded } = require('./incidentFloorArrival') as typeof import('./incidentFloorArrival');
        await onFloorLanded({ triggerEventId: eventId, petId: group[0].pet_id, eventIds: floored, stale: () => epoch !== currentSignOutEpoch() });
      }
    }
    if (landed === 0) return;
  }
}

/**
 * Pull the calls and their ledger (insert-only, so incremental on created_at with overlap,
 * the event_attachments shape). A row already here keeps every field but one: these rows
 * never change, and the local copy of a row this phone wrote differs only in its created_at,
 * which is ADOPTED from the server. The answer's precedence and the latest note are ordered
 * by created_at, so a phone keeping its own clock's stamp would order two caregivers'
 * offline answers differently from every other phone, forever (adversarial pass 6, D).
 *
 * The note is selected by name. It is the owner's own words, shown back to her (§6.4); the
 * rule that no model reads it is the server's (guards/careRecord.test.ts), and nothing on
 * the phone hands it to one.
 */
async function hydrateVetCalls(db: Db, stale: () => boolean): Promise<void> {
  const since = await getWatermark('vet_calls');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<{
    id: string; pet_id: string; called_on: string; event_id: string; note: string | null;
    supersedes: string | null; withdrawn: boolean; covers_rank: number | null;
    covers_from: string | null; created_at: string;
  }>(
    'vet_calls',
    'id, pet_id, called_on, event_id, note, supersedes, withdrawn, covers_rank, covers_from, created_at',
    floor ? { column: 'created_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;
  if (stale()) return;
  for (const r of rows) {
    // Per row, not once (rls-privacy-reviewer): a sign-out mid-loop must not write the rest
    // of the previous account's calls, notes included, into the wiped store.
    if (stale()) return;
    await db.runAsync(
      `INSERT INTO vet_calls
         (id, pet_id, called_on, event_id, note, supersedes, withdrawn, covers_rank, covers_from, created_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET created_at = excluded.created_at
         WHERE vet_calls.created_at IS NOT excluded.created_at`,
      [
        r.id, r.pet_id, r.called_on, r.event_id, r.note, r.supersedes, r.withdrawn ? 1 : 0,
        r.covers_rank, r.covers_from, r.created_at,
      ],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.created_at), since);
  if (stale()) return;
  if (wm) await setWatermark('vet_calls', wm);
}

async function hydrateVetCallFollowUps(db: Db, stale: () => boolean): Promise<void> {
  const since = await getWatermark('vet_call_follow_ups');
  const floor = watermarkQueryFloor(since);
  const rows = await fetchAllRows<{
    id: string; pet_id: string; vet_call_id: string | null; event_id: string; reason: string;
    status: string; answer: string | null; worth_it: string | null; due_at: string;
    expires_at: string; created_at: string;
  }>(
    'vet_call_follow_ups',
    'id, pet_id, vet_call_id, event_id, reason, status, answer, worth_it, due_at, expires_at, created_at',
    floor ? { column: 'created_at', value: floor } : null,
  );
  if (!rows || rows.length === 0) return;
  if (stale()) return;
  for (const r of rows) {
    if (stale()) return;
    await db.runAsync(
      `INSERT INTO vet_call_follow_ups
         (id, pet_id, vet_call_id, event_id, reason, status, answer, worth_it, due_at, expires_at, created_at, synced)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,1)
       ON CONFLICT(id) DO UPDATE SET created_at = excluded.created_at
         WHERE vet_call_follow_ups.created_at IS NOT excluded.created_at`,
      [r.id, r.pet_id, r.vet_call_id, r.event_id, r.reason, r.status, r.answer, r.worth_it,
       r.due_at, r.expires_at, r.created_at],
    );
  }
  const wm = advanceWatermark(rows.map((r) => r.created_at), since);
  if (stale()) return;
  if (wm) await setWatermark('vet_call_follow_ups', wm);
}

async function pushAllQueues(): Promise<void> {
  // CUL-2032: children a landed parent left parked (an earlier build's, or a missed re-arm).
  await rearmLegacyChildren(getDb());
  // FAB PR-29b (CUL-1657): FIRST. It names only its pet, which is written remote-first,
  // so it waits on nothing, and going first means this phone's change date reaches the
  // server before any event logged after it. A push cut off between the two would
  // otherwise land the events first and widen the window in which another phone's
  // later date can win the (pet_id, change_key) UNIQUE.
  await syncPendingCaptureChanges();
  await syncPendingEvents();
  await syncPendingMeals();
  // B-186: weight_checks FK→events; pushed after events (parents land first).
  await syncPendingWeightChecks();
  // CUL-868: looks FK→events AND trg_looks_same_pet requires the parent check_in to
  // be visible, so the parent must land first. The drain holds it behind a parent still
  // waiting to land regardless (`parentLandedSql`); this ordering only saves a cycle.
  await syncPendingLooks();
  // Engines v3 PR-30q: an answer waits on its vomit (pushed above); the drain holds it
  // otherwise, because 097's guard refuses an unseen parent with a TERMINAL 23514.
  await syncPendingIntakeChecks();
  // Links PR-02 (CUL-3180): a link waits on its log (pushed above); the drain holds it
  // otherwise, because 132's guard refuses an unseen log with a TERMINAL 23514.
  await syncPendingEventLinks();
  await syncPendingAttachments();
  await syncPendingVetVisits();
  // B-478: no server-side FK to vet_visits is required for a document to land
  // (vet_visit_id is nullable), but pushing visits first means a document
  // captured in the same session as its linked visit finds its target already
  // committed — otherwise the same-pet trigger's lookup finds no visit and the
  // row is rejected until the next cycle.
  await syncPendingVetDocuments();
  // CUL-899 VV-1: an appointment's vet_visit_id is nullable, so no server FK forces
  // this order — but trg_vet_appointments_visit_same_pet (migration 066) looks the
  // visit up, and a visit logged in the same session that has not landed yet is
  // invisible to it. That refusal is 23514, which is TERMINAL, not a wait. Pushing
  // visits first (above) means the attendance link finds its target already
  // committed, and the drain itself holds a row whose visit has not landed
  // (`visitLandedSql`), for the callers that push one queue directly.
  // Same argument, same position as vet_documents.
  await syncPendingVetAppointments();
  await syncPendingFeedingArrangements();
  await syncPendingMedications();
  await syncPendingMedicationAdministrations();
  // CUL-1920: after the doses, whose push pre-syncs the drug row the label names.
  await syncPendingMedicationLabels();
  // B-417: trials before their allowed set — diet_trial_foods.diet_trial_id
  // FKs to diet_trials server-side, and 041's same-pet trigger refuses a child whose
  // trial is not there with a TERMINAL 23514. The foods drain holds such a child
  // itself (`parentLandedSql`); this order saves it a cycle. Both pre-sync their own
  // food_items (Pattern 6).
  await syncPendingDietTrials();
  await syncPendingDietTrialFoods();
  // Engines v3 PR-35: the care answers name a visit, a trial, a course or an earlier
  // answer, all pushed above. The drain holds a row whose parent has not landed
  // (082's guard refuses it with a TERMINAL 23514); this position saves it a cycle.
  await syncPendingCareAcknowledgements();
  // Engines v3 PR-36: a call names its event, a ledger row its event and its call. Both
  // drains hold a row whose parent has not landed (082's guard refuses it with a TERMINAL
  // 23514); events went first above, and calls go before their ledger here.
  await syncPendingVetCalls();
  // Engines v3 PR-28b: EN-4's re-checks wait on their event and a meal's row, both pushed
  // above; the drain holds any whose trigger has not landed. Through the queue's own
  // serialized drain, not its public entry point, which would re-run the events push.
  await serializeQueuePush('incident_floor_queue', drainIncidentFloorQueue);
  // B-661: account-scoped, no FK to anything pushed above (v1 rows are
  // account-wide, pet_id NULL), so its position is free — last, after the
  // pet-scoped queues.
  await syncPendingNotificationPreferences();
  // CUL-2704: a food capture's photos queued offline. LAST on purpose: up to twenty
  // serial uploads on a weak link must never hold up the queues above (EN-4's
  // re-checks among them), and nothing above depends on it (every food-referencing
  // drain pre-syncs its own food row). Its own pre-sync puts the food row up first,
  // which the bucket's owner policy needs before it takes the upload.
  await syncPendingFoodPhotos();
}

export async function syncNow(): Promise<void> {
  if (syncCycleInFlight) return;
  syncCycleInFlight = true;
  try {
    await pushAllQueues();
    // Pull down.
    await hydrateFromCloud();
    // B-369 — reap dead 'Extracting…' captures BEFORE the catalog pull, so a
    // deleted orphan is neither re-hydrated into the cache nor re-shown as a
    // phantom library tile.
    await reapStalePendingFoods();
    await refreshFoodCache();
    await refreshMedicationCache();
  } finally {
    syncCycleInFlight = false;
  }
}

// B-430 — drain the push queues before a DELIBERATE sign-out, so the wipe that
// follows destroys nothing that could have been saved.
//
// The gap this closes: `wipeLocalSession()` clears local SQLite unconditionally,
// including rows still at synced = 0. So signing out has always silently
// destroyed every offline capture that had not yet reached the server — the meals
// logged in a basement flat, the symptom event photographed in the car park. On a
// household sharing one credential across two phones, sign-out is a routine act,
// not a rare one.
//
// WHY FLUSH RATHER THAN QUARANTINE-ACROSS-THE-WIPE: retaining unsynced rows past
// sign-out would put this in direct conflict with FR-9, the Trust & Safety gate
// the wipe exists for — the whole point is that a shared or borrowed device does
// not leak the prior account's health record to whoever signs in next, and a
// retained "quarantine" of meal logs, symptom events and photos is exactly that
// leak wearing a durability label. Flushing keeps the wipe absolute and moves the
// problem to where it belongs: send what can be sent, then tell the owner the
// truth about what could not.
//
// Returns what is STILL unsent after the attempt, so the caller can ask before
// destroying it. Deliberately does NOT sign out, wipe, or prompt — the decision
// belongs to the UI, the mechanism belongs here.
//
// This covers the deliberate path only. An INVOLUNTARY sign-out (a revoked or
// expired session — B-280's D6b eviction) cannot push: the JWT is already gone,
// every writer's getSession() guard returns early, and there is no owner present
// to ask. That case still loses the queue, and no client-side mechanism can fix
// it without breaking FR-9.
//
// Shares syncNow's in-flight guard, so a flush that collides with a background
// cycle is a no-op. The caller then reads a queue the in-flight cycle is about to
// drain and may warn about rows that were never really at risk — a false warning,
// which is the direction to fail in.
//
// This comment used to justify that by naming the alternative as "double-sent
// rows". Since CUL-622 that is no longer what dropping the guard would buy —
// serializeQueuePush makes two concurrent drains over one queue impossible, so
// pushAllQueues would simply QUEUE behind the background cycle rather than race it.
// The remaining reason to keep the guard is the plainer one: two cycles would each
// pull and reconcile, and the second would do it over rows the first just wrote.
export async function flushPendingForSignOut(): Promise<void> {
  if (syncCycleInFlight) return;
  syncCycleInFlight = true;
  try {
    await pushAllQueues();
  } finally {
    syncCycleInFlight = false;
  }
}
