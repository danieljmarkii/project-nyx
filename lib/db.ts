import type { AppBowl } from './mealBowls';
import * as SQLite from 'expo-sqlite';
import { VISIT_FIELDS_ALL } from './visitFieldFlags';
import { File } from 'expo-file-system';
import { LOCAL_WIPE_TABLES } from './hydration';
import {
  INBOX_FOOD_ID_RE,
  clearCatalogFlushSkips,
  inboxKeepForCatalogFlush,
  readInboxFoodRefs,
  type InboxFoodRefs,
} from './inboxFoodRefs';
import {
  LIBRARY_FOODS_QUERY,
  ARCHIVED_FOODS_QUERY,
  recentFoodsQuery,
  rotationFoodsQuery,
  RecentFoodsBounds,
} from './foodQueries';
import { EVENT_ATTACHMENT_QUERY, EVENT_ATTACHMENTS_QUERY } from './eventAttachmentQueries';
import {
  MEDICATION_SCHEMA_SQL,
  doubleDoseWindowHours,
  detectDoubleDose,
  doseGroup,
  doseMayHaveGoneIn,
  DOSE_ADHERENCES_THAT_MAY_HAVE_GONE_IN,
  type DoseGroupCourse,
  type DoseGroupItem,
  type NearbyDose,
  type DoubleDoseResult,
  type DoseVehicle,
} from './medications';
import { ACTIVE_REGIMEN_FOR_DRUG_QUERY, LIBRARY_MEDICATIONS_QUERY, recentMedicationsQuery, PAIRED_DOSE_REVERSE_JOIN, ACTIVE_COURSE_ITEM_IDS_QUERY } from './medicationQueries';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { NOTIFICATION_SCHEMA_SQL } from './notificationPreferences';
import {
  BASE_SCHEMA_SQL,
  LOCAL_URI_TABLES_SQL,
  KNOWN_LOCAL_URI_TABLES,
  localUriUnionSql,
  applyColumnUpgrades,
} from './localSchema';
import { pendingStatusSql, quarantineCountSql, recordGapsForAskSql } from './syncQueue';
import { uuid } from './utils';
import { EventTimeMovedError, type EventTimeSnapshot } from './eventTimeEdit';
import { clearTransientFiles, isPhoneClipUri } from './transientFiles';
import { SignOutWriteRefusedError } from './signOutWriteFence';

let db: SQLite.SQLiteDatabase | null = null;

export function getDb(): SQLite.SQLiteDatabase {
  if (!db) {
    db = SQLite.openDatabaseSync('nyx.db');
    queueTransactions(db);
  }
  return db;
}

// ── The sign-out wipe's seal (CUL-2953) ──────────────────────────────────────────────────
//
// expo-sqlite's `withTransactionAsync` is BEGIN / task / COMMIT on the one shared connection
// and is not exclusive: any statement issued on that connection while it is open runs INSIDE
// it. So a sign-out wipe that ran while a transaction was open put its DELETEs in that
// transaction, and a ROLLBACK (a statement in the task throwing, or the app killed before the
// COMMIT) undid every delete the wipe had made, across all tables: the previous account's
// record back on a phone that had "signed out". About twenty writers open one (the trial-food
// pull, and every owner write that saves two rows together), so the seal lives HERE, on the
// connection, where no caller can forget it:
//
//   - every transaction is counted while it is open;
//   - the wipe waits for the open ones to commit or roll back before its first delete;
//   - a transaction that starts while the wipe runs is held until the wipe has finished;
//   - one that was already waiting its turn when the wipe began is refused (below).
//
// The wipe's deletes then run in autocommit with no transaction open, so nothing can roll
// them back and each table is durable the moment it is cleared.
const openTransactions = new Set<Promise<void>>();
let wipeInProgress: Promise<void> | null = null;
/** How many wipes have begun, so a transaction can tell that one began while it waited. */
let wipesBegun = 0;

/** How long the wipe waits for open transactions (PM ruling A, CUL-2953, 2026-12-01). A pull
 *  stops within one statement of a sign-out and an owner write is two or three statements, so
 *  a transaction still open after this is stuck, and a sign-out that never finishes would
 *  leave the WHOLE record on the phone. Past it the wipe goes anyway, and says so; the stuck
 *  transaction is rolled back first (`endAnyOpenTransaction`), or it could undo the wipe. */
export const WIPE_TRANSACTION_WAIT_MS = 5000;

// ── One transaction at a time (CUL-2955) ──────────────────────────────────────────────────
//
// A BEGIN issued while another transaction is open is refused, and expo-sqlite's
// `withTransactionAsync` answers its own refused BEGIN with a ROLLBACK, which ends the OTHER
// transaction: its earlier statements are undone, its later ones autocommit, its COMMIT
// throws. A meal logged during a sync pull could half save, and a course could save, say it
// had not, and be entered twice. So transactions stand in ONE line, here on the connection
// where no caller can miss it: first in, first out, and one that fails rolls back only itself.
//
// WHAT IT DOES NOT DO. A transaction is still not exclusive: a single statement on the
// connection runs inside whichever one is open, and is undone with it if that one fails for
// its own reason.
//
// NEVER OPEN ONE INSIDE ANOTHER'S TASK. It would wait on itself. The ceiling turns that into
// a `TransactionBusyError` that rolls the outer one back, never a hang.
//
// A STUCK ONE IS ENDED (adversarial pass, CUL-2955). While a transaction stays open, every
// plain write on the connection (a cough, a stool) reads as saved and is lost with it if the
// app is killed. The old collision ended a stuck one by accident; `watchForStuck` does it on
// purpose, once it has run far past anything healthy.
//
// A WIPE THAT BEGINS WHILE ONE WAITS (rls-privacy, CUL-2956's class). The write fence checks
// at the call, so a save called before the sign-out has already passed it. Held through the
// wipe it would land on a phone that had signed out, so it is refused instead.

/** How long a transaction waits its turn. A pull's transaction and an owner write are each a
 *  handful of local statements, so past this one is stuck, and the owner hears that the save
 *  failed rather than waiting on it. */
export const TRANSACTION_TURN_WAIT_MS = 5000;

/** Thrown when a transaction's turn did not come within `TRANSACTION_TURN_WAIT_MS`. Nothing
 *  was written and nothing else was rolled back. */
export class TransactionBusyError extends Error {
  constructor() {
    super(`[db] another transaction still open after ${TRANSACTION_TURN_WAIT_MS}ms: nothing was written`);
    this.name = 'TransactionBusyError';
  }
}

/** Thrown to the caller of a transaction that never ended and was rolled back for it. */
export class TransactionEndedError extends Error {
  constructor() {
    super('[db] a transaction never ended and was rolled back');
    this.name = 'TransactionEndedError';
  }
}

interface PlaceInLine {
  /** Its BEGIN has been issued. Only the head of the line ever runs. */
  running: boolean;
  /** Rolled back from outside (stuck, or by a wipe): it may never commit or roll back again. */
  ended: boolean;
  /** Wakes it once it is at the head. */
  wake: () => void;
  /** Rejects its caller, once it runs. */
  fail: (e: Error) => void;
  /** Its task has finished, so a sign-out need not wait for it. */
  over: () => void;
}

const transactionLine: PlaceInLine[] = [];

function leaveLine(place: PlaceInLine): void {
  const at = transactionLine.indexOf(place);
  if (at === -1) return; // the wipe already took it out (`forgetOpenTransactions`)
  transactionLine.splice(at, 1);
  if (at === 0) transactionLine[0]?.wake();
}

/** Takes a running transaction that was rolled back from outside out of the line. */
function endPlace(place: PlaceInLine): void {
  place.ended = true;
  place.fail(new TransactionEndedError());
  leaveLine(place);
}

/**
 * `task`, never handed back to expo-sqlite once its place was ended. A stuck task can come back
 * to life, and expo would then issue its COMMIT or ROLLBACK into whichever transaction is open
 * by then, which is the very collision the line exists to stop. So it is left unsettled; its
 * caller has already heard `TransactionEndedError`. Its own remaining statements still run.
 */
function unlessEnded(place: PlaceInLine, task: () => Promise<void>): () => Promise<void> {
  const never = () => {
    place.over();
    return new Promise<void>(() => undefined);
  };
  return async () => {
    try {
      await task();
    } catch (e) {
      if (place.ended) return never();
      throw e;
    }
    if (place.ended) return never();
  };
}

/** Resolves when `place` reaches the head of the line, or at the ceiling. */
function turnOrCeiling(place: PlaceInLine): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, TRANSACTION_TURN_WAIT_MS);
    place.wake = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}

/** A running transaction is looked at this many times, `TRANSACTION_TURN_WAIT_MS` apart, and is
 *  stuck at the last look (30 seconds; a healthy one is a handful of local statements). Looks
 *  in a chain, never one long timer or a clock: an app frozen in the background fires a single
 *  overdue look on return, so a healthy transaction still gets seconds to finish. */
export const STUCK_TRANSACTION_LOOKS = 6;

/** Rolls `place`'s transaction back if it never ends, and lets the next one run. Returns the
 *  cancel. */
function watchForStuck(database: SQLite.SQLiteDatabase, place: PlaceInLine): () => void {
  let looks = 0;
  let timer: ReturnType<typeof setTimeout>;
  const end = async () => {
    // Before the ROLLBACK, so a task that revives now issues no COMMIT behind it.
    place.ended = true;
    console.warn('[db] a transaction never ended: rolling it back so later saves are not lost with it');
    try {
      await database.execAsync('ROLLBACK');
    } catch (e) {
      console.warn('[db] could not roll the stuck transaction back:', e);
    }
    // Out of the line, but still counted open while its task lives: a sign-out goes on waiting
    // for it, fence up, so a write it makes on coming back is refused and not left behind.
    endPlace(place);
  };
  const look = () => {
    if (transactionLine[0] !== place) return; // the wipe already ended it
    looks += 1;
    if (looks < STUCK_TRANSACTION_LOOKS) timer = setTimeout(look, TRANSACTION_TURN_WAIT_MS);
    else void end();
  };
  timer = setTimeout(look, TRANSACTION_TURN_WAIT_MS);
  return () => clearTimeout(timer);
}

function queueTransactions(database: SQLite.SQLiteDatabase): void {
  // A test double without transactions has nothing to queue.
  if (typeof database.withTransactionAsync !== 'function') return;
  const runTransaction = database.withTransactionAsync.bind(database);
  database.withTransactionAsync = async (task: () => Promise<void>): Promise<void> => {
    const wipesAtCall = wipesBegun;
    const place: PlaceInLine = {
      running: false,
      ended: false,
      wake: () => undefined,
      fail: () => undefined,
      over: () => undefined,
    };
    transactionLine.push(place);
    try {
      // With nobody ahead there is no await at all: the BEGIN goes out in this same tick.
      if (transactionLine[0] !== place) {
        await turnOrCeiling(place);
        if (wipesBegun !== wipesAtCall) throw new SignOutWriteRefusedError();
        if (transactionLine[0] !== place) throw new TransactionBusyError();
      }
      // Called while a wipe runs: held until it has finished. `wipeInProgress` never rejects.
      // A loop, not one await: a second wipe may have begun, and that one refuses it.
      while (wipeInProgress) {
        await wipeInProgress;
        if (wipesBegun !== wipesAtCall) throw new SignOutWriteRefusedError();
      }
      // No await between the checks above and the add below, so the wipe sees this one as open.
      place.running = true;
      const run = runTransaction(unlessEnded(place, task));
      const settled = new Promise<void>((resolve) => (place.over = resolve));
      run.then(place.over, place.over);
      openTransactions.add(settled);
      void settled.then(() => openTransactions.delete(settled));
      const stopWatching = watchForStuck(database, place);
      try {
        await Promise.race([run, new Promise<never>((_, reject) => (place.fail = reject))]);
      } finally {
        stopWatching();
      }
    } finally {
      leaveLine(place);
    }
  };
}

/** The wipe has ended whatever was open (`endAnyOpenTransaction`), so it stops counting: it must
 *  not hold a later wipe to the ceiling, nor the next account's saves behind it. */
function forgetOpenTransactions(): void {
  openTransactions.clear();
  const head = transactionLine[0];
  if (head?.running) endPlace(head);
}

/** Resolves once no transaction is open on the connection, or the ceiling passes. */
async function waitForOpenTransactions(): Promise<void> {
  if (openTransactions.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ceiling = new Promise<'ceiling'>((resolve) => {
    timer = setTimeout(() => resolve('ceiling'), WIPE_TRANSACTION_WAIT_MS);
  });
  try {
    while (openTransactions.size > 0) {
      const outcome = await Promise.race([
        Promise.all([...openTransactions]).then(() => 'settled' as const),
        ceiling,
      ]);
      if (outcome === 'ceiling') {
        console.warn(
          `[wipe] ${openTransactions.size} transaction(s) still open after ${WIPE_TRANSACTION_WAIT_MS}ms: wiping anyway`,
        );
        return;
      }
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Proves no transaction is open on the connection before the wipe deletes, and ends one that
 * is. SQLite refuses a BEGIN inside a transaction, so a BEGIN that succeeds is the proof (it is
 * committed at once, empty). One that is refused means a transaction outlived the wait above
 * (ruling A's ceiling) or was opened around the gate; the wipe ROLLS IT BACK. Deleting inside
 * it instead would read back as empty and still be undone later, by that transaction failing
 * or by the next account's first BEGIN being refused and rolling back (rls-privacy-reviewer,
 * CUL-2953). What is lost is an unfinished write of the account that is leaving.
 */
async function endAnyOpenTransaction(database: SQLite.SQLiteDatabase): Promise<void> {
  try {
    await database.execAsync('BEGIN');
  } catch {
    console.warn('[wipe] a transaction was still open on the connection: rolling it back');
    try {
      await database.execAsync('ROLLBACK');
    } catch (e) {
      console.warn('[wipe] could not roll the open transaction back:', e);
    }
    return;
  }
  try {
    await database.execAsync('COMMIT');
  } catch (e) {
    console.warn('[wipe] could not close the probe transaction:', e);
  }
}

/** Best-effort delete of one captured file. Never throws. */
function deleteLocalFile(localUri: string | null): void {
  if (!localUri) return; // hydrated rows carry '' — no local file to remove
  // Links PR-13 (CUL-3222): a phone clip is never deleted through its row, by either pass of the
  // wipe. It is the only copy, so `clips/` has its own rule, set by the wipe's caller (purge, or
  // hold for the same account on a sign-out the owner did not choose, spec C2), which
  // lib/session.ts applies after the rows are gone (lib/phoneClips.ts `applyClipWipe`).
  if (isPhoneClipUri(localUri)) return;
  try {
    const file = new File(localUri);
    // exists is a best-effort fast-path; delete() also throws if the file
    // is already gone, and the catch handles either way.
    if (file.exists) file.delete();
  } catch {
    // File already gone / not a managed path (e.g. content:// URI) — nothing to clean up.
  }
}

/** The wipe could not read every table back as empty. Carries table NAMES only, never a row. */
export class LocalWipeUnconfirmedError extends Error {
  readonly tables: readonly string[];
  constructor(tables: readonly string[]) {
    super(`local wipe unconfirmed: ${tables.join(', ')}`);
    this.name = 'LocalWipeUnconfirmedError';
    this.tables = tables;
  }
}

/** Delete passes before the wipe gives up confirming (the first, then two more). */
const WIPE_MAX_PASSES = 3;

/** The tables that do not read back as empty. A table that cannot be read is not confirmed. */
async function tablesStillHoldingRows(
  database: SQLite.SQLiteDatabase,
  tables: readonly string[],
): Promise<string[]> {
  const held: string[] = [];
  for (const table of tables) {
    try {
      const row = await database.getFirstAsync<{ held: number }>(
        `SELECT EXISTS (SELECT 1 FROM ${table}) AS held`,
      );
      if (!row || row.held !== 0) held.push(table);
    } catch (e) {
      console.warn(`[wipe] could not read ${table} back:`, e);
      held.push(table);
    }
  }
  return held;
}

/**
 * CUL-2843 (PM ruling A): the only writers of `vet_visits.channel_dirty` / `deleted_dirty`, the
 * local "this phone changed it" flags the visit push reads (lib/sync.ts `visitPushColumns`).
 * Triggers rather than each writer remembering, so the visit delete (CUL-2826) is covered the day
 * its writer lands. Each fires only on an OWNER write, one that queues the row: hydrate and its
 * fill write a synced row, so a pulled value is never mistaken for this phone's change. A new row
 * is wholly this phone's. An update counts only when the value actually moved (IS NOT, null-safe),
 * so a notes edit that re-saves the same channel claims nothing. The time is compared as an
 * INSTANT (C-40): a pulled `+00:00` re-saved by the Edit sheet as `.000Z` is the same time, and
 * the text compare marked it changed, so a stale phone sent its old channel (adversarial pass 1).
 * Text that is not an instant falls back to the text compare, so it counts as changed (louder). Here, not in lib/localSchema.ts,
 * because that module sits in Home's import closure (guards/homeWrites) and this is the write
 * layer. Installed by `installVisitDirtyFlags` (below), never executed bare. `IF NOT EXISTS` never
 * replaces a body: a later change to a condition must DROP the old trigger first.
 */
export const VET_VISIT_DIRTY_TRIGGERS_SQL = `
  CREATE TRIGGER IF NOT EXISTS trg_vet_visits_dirty_insert
    AFTER INSERT ON vet_visits
    WHEN NEW.synced = 0
  BEGIN
    UPDATE vet_visits SET channel_dirty = 1, deleted_dirty = 1 WHERE id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_vet_visits_dirty_channel
    AFTER UPDATE OF channel, contacted_at ON vet_visits
    WHEN NEW.synced = 0
      AND (OLD.channel IS NOT NEW.channel
        OR julianday(OLD.contacted_at) IS NOT julianday(NEW.contacted_at)
        OR (julianday(NEW.contacted_at) IS NULL AND OLD.contacted_at IS NOT NEW.contacted_at))
  BEGIN
    UPDATE vet_visits SET channel_dirty = 1 WHERE id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_vet_visits_dirty_deleted
    AFTER UPDATE OF deleted_at ON vet_visits
    WHEN NEW.synced = 0
      AND OLD.deleted_at IS NOT NEW.deleted_at
  BEGIN
    UPDATE vet_visits SET deleted_dirty = 1 WHERE id = NEW.id;
  END;
`;

/**
 * CUL-2985: the CUL-2843 install's last statement, a trigger that never fires, whose presence says
 * "the three flag triggers exist AND every row queued before them is marked". The recheck's
 * marker (`VET_VISIT_RECHECK_READY_SQL`) for these flags: the install used to mark and then create
 * the triggers, unawaited at launch on the app's one connection, so an owner correction landing
 * between the two was neither marked nor caught by a trigger, and the drain trusted its 0.
 */
export const VET_VISIT_DIRTY_READY_SQL = `
  CREATE TRIGGER IF NOT EXISTS trg_vet_visits_dirty_ready
    AFTER DELETE ON vet_visits
    WHEN 0
  BEGIN
    SELECT 1;
  END;
`;

/**
 * CUL-2843 / CUL-2985: the channel and delete flags' triggers by name, the ready marker last; the
 * push trusts the flags only while all four exist (lib/sync.ts visitDirtyFlagsLive reads this list).
 */
export const VET_VISIT_DIRTY_TRIGGERS = [
  'trg_vet_visits_dirty_insert',
  'trg_vet_visits_dirty_channel',
  'trg_vet_visits_dirty_deleted',
  'trg_vet_visits_dirty_ready',
] as const;

/** The three that write the flags, without the marker: whether this phone was ever covered. */
const VET_VISIT_DIRTY_FLAG_TRIGGERS = VET_VISIT_DIRTY_TRIGGERS.slice(0, 3);

/**
 * CUL-2843: install the visit flags' triggers, once, after the column upgrades. Only when BOTH
 * columns exist: SQLite resolves a trigger body when it fires, so a trigger over a column whose
 * ALTER failed would break every visit write ("no such column"). Whatever fails here, the drain
 * pushes whole rows until all four triggers are present (`visitDirtyFlagsLive`, lib/sync.ts), the
 * push it replaced: a flag nothing writes must never read as "unchanged". Never throws: a failure
 * here must not stop the app opening.
 *
 * CUL-2985, the recheck install's order: the flag triggers first, so an owner write from here on
 * flags itself; then the mark, which covers every row queued before them; the ready marker last.
 * Only a phone that never had ANY of the three flag triggers was never covered, so only it marks.
 * A partial set re-creates the missing one, and a phone with all three gains only the marker,
 * without re-claiming changes the triggers have been tracking (CUL-2843 adversarial pass 2):
 * re-marking would send this phone's stale channel over another phone's newer correction
 * (CUL-2985 adversarial pass 1). A write inside an older build's install gap is not recoverable
 * here: nothing on the row tells it from a real 0.
 */
export async function installVisitDirtyFlags(database: SQLite.SQLiteDatabase): Promise<void> {
  try {
    const cols = await database.getAllAsync<{ name: string }>(
      `SELECT name FROM pragma_table_info('vet_visits')`,
    );
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('channel_dirty') || !names.has('deleted_dirty')) {
      console.warn('[initDb] vet_visits has no dirty-flag columns: visits push whole rows');
      return;
    }
    const installed = await database.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sqlite_master
        WHERE type = 'trigger' AND name IN (${VET_VISIT_DIRTY_TRIGGERS.map(() => '?').join(', ')})`,
      [...VET_VISIT_DIRTY_TRIGGERS],
    );
    if ((installed?.n ?? 0) === VET_VISIT_DIRTY_TRIGGERS.length) return;
    const flagTriggers = await database.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sqlite_master
        WHERE type = 'trigger' AND name IN (${VET_VISIT_DIRTY_FLAG_TRIGGERS.map(() => '?').join(', ')})`,
      [...VET_VISIT_DIRTY_FLAG_TRIGGERS],
    );
    const neverCovered = (flagTriggers?.n ?? 0) === 0;
    await database.withTransactionAsync(async () => {
      await database.execAsync(VET_VISIT_DIRTY_TRIGGERS_SQL);
      if (neverCovered) {
        await database.runAsync(
          `UPDATE vet_visits SET channel_dirty = 1, deleted_dirty = 1
            WHERE synced = 0`,
        );
      }
      await database.execAsync(VET_VISIT_DIRTY_READY_SQL);
    });
  } catch (e) {
    console.warn('[initDb] could not install the visit dirty flags (visits push whole rows):', e);
  }
}

/**
 * CUL-2944: the recheck's "this phone changed it" flag (`vet_visits.recheck_dirty`), written only
 * here, on the same terms as the CUL-2843 flags above: an owner write that queues the row, a new
 * row being wholly this phone's, and an update counting only when the date actually moved. The
 * date is compared as an instant (C-40): the server's DATE `2026-12-13` and a re-saved
 * `2026-12-13` are one day whatever the spelling; text that is not a date falls back to the text
 * compare, so it counts as changed (louder). Its own triggers, not a fourth line in the CUL-2843
 * set, so a phone that already has those is upgraded without re-creating them; installed by
 * `installVisitRecheckFlag`, never executed bare. `IF NOT EXISTS` never replaces a body.
 */
export const VET_VISIT_RECHECK_TRIGGERS_SQL = `
  CREATE TRIGGER IF NOT EXISTS trg_vet_visits_recheck_insert
    AFTER INSERT ON vet_visits
    WHEN NEW.synced = 0
  BEGIN
    UPDATE vet_visits SET recheck_dirty = 1 WHERE id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_vet_visits_recheck_update
    AFTER UPDATE OF next_visit_at ON vet_visits
    WHEN NEW.synced = 0
      AND (julianday(OLD.next_visit_at) IS NOT julianday(NEW.next_visit_at)
        OR (julianday(NEW.next_visit_at) IS NULL AND OLD.next_visit_at IS NOT NEW.next_visit_at))
  BEGIN
    UPDATE vet_visits SET recheck_dirty = 1 WHERE id = NEW.id;
  END;
`;

/**
 * CUL-2944 (adversarial pass 2): the install's last statement, a trigger that never fires, whose
 * presence says "the flag triggers exist AND every row queued before them is marked". The drain
 * reads it BEFORE it reads any rows: the install runs unawaited at launch on the drain's own
 * connection, and a drain that judged the triggers live after reading rows (or between the CREATE
 * and the mark) trusted a 0 nothing had written, and left an offline clear out of its push.
 */
export const VET_VISIT_RECHECK_READY_SQL = `
  CREATE TRIGGER IF NOT EXISTS trg_vet_visits_recheck_ready
    AFTER DELETE ON vet_visits
    WHEN 0
  BEGIN
    SELECT 1;
  END;
`;

/**
 * CUL-2944: the recheck triggers by name, the ready marker last; the push trusts the flag only
 * while all three exist (lib/sync.ts visitRecheckFlagLive reads this list).
 */
export const VET_VISIT_RECHECK_TRIGGERS = [
  'trg_vet_visits_recheck_insert',
  'trg_vet_visits_recheck_update',
  'trg_vet_visits_recheck_ready',
] as const;

/**
 * CUL-2944: install the recheck flag's triggers, once, after the column upgrade. A phone missing
 * either marks every row it still has queued (queued while nothing wrote the flag, so it sends the
 * recheck as before), then creates them, in one transaction. Only when the column exists. Whatever fails, the drain keeps sending the
 * recheck on every push (`visitRecheckFlagLive`, lib/sync.ts). Never throws.
 */
export async function installVisitRecheckFlag(database: SQLite.SQLiteDatabase): Promise<void> {
  try {
    const cols = await database.getAllAsync<{ name: string }>(
      `SELECT name FROM pragma_table_info('vet_visits')`,
    );
    if (!cols.some((c) => c.name === 'recheck_dirty')) {
      console.warn('[initDb] vet_visits has no recheck flag column: visits always send the recheck');
      return;
    }
    const installed = await database.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sqlite_master
        WHERE type = 'trigger' AND name IN (${VET_VISIT_RECHECK_TRIGGERS.map(() => '?').join(', ')})`,
      [...VET_VISIT_RECHECK_TRIGGERS],
    );
    if ((installed?.n ?? 0) === VET_VISIT_RECHECK_TRIGGERS.length) return;
    // Order (adversarial pass 2): the flag triggers first, so an owner write from here on flags
    // itself; then the mark, which covers every row queued before them; the ready marker last.
    await database.withTransactionAsync(async () => {
      await database.execAsync(VET_VISIT_RECHECK_TRIGGERS_SQL);
      // Every install marks the queued rows, a partial set included (adversarial pass 1): a clear
      // made while the update trigger was missing wrote no flag, and re-creating the trigger
      // without marking would let the next push leave that clear out. The cost is the louder
      // one: a queued row may send this phone's own recheck once more.
      await database.runAsync(
        `UPDATE vet_visits SET recheck_dirty = 1
          WHERE synced = 0`,
      );
      await database.execAsync(VET_VISIT_RECHECK_READY_SQL);
    });
  } catch (e) {
    console.warn('[initDb] could not install the visit recheck flag (visits always send the recheck):', e);
  }
}

/**
 * CUL-2978: the field flag's writers, on the CUL-2944 terms: an owner write that queues the row,
 * a new row being wholly this phone's, and an update setting only the bit of each value that
 * actually moved (IS NOT, null-safe). The visit date is compared as a day (C-40): a pulled
 * `2026-09-18` and a re-saved one are the same whatever the spelling, and text that is not a
 * date falls back to the text compare, so it counts as changed (louder). `questions` compares
 * as text, so a list re-serialised differently counts as changed (louder). Installed by
 * `installVisitFieldsFlag`, never executed bare. `IF NOT EXISTS` never replaces a body.
 */
export const VET_VISIT_FIELDS_TRIGGERS_SQL = `
  CREATE TRIGGER IF NOT EXISTS trg_vet_visits_fields_insert
    AFTER INSERT ON vet_visits
    WHEN NEW.synced = 0
  BEGIN
    UPDATE vet_visits SET fields_dirty = 63 WHERE id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_vet_visits_fields_update
    AFTER UPDATE OF notes, clinic_name, vet_name, reason, visited_at, questions ON vet_visits
    WHEN NEW.synced = 0
  BEGIN
    UPDATE vet_visits SET fields_dirty = fields_dirty
      | (CASE WHEN OLD.notes IS NOT NEW.notes THEN 1 ELSE 0 END)
      | (CASE WHEN OLD.clinic_name IS NOT NEW.clinic_name THEN 2 ELSE 0 END)
      | (CASE WHEN OLD.vet_name IS NOT NEW.vet_name THEN 4 ELSE 0 END)
      | (CASE WHEN OLD.reason IS NOT NEW.reason THEN 8 ELSE 0 END)
      | (CASE WHEN julianday(OLD.visited_at) IS NOT julianday(NEW.visited_at)
               OR (julianday(NEW.visited_at) IS NULL AND OLD.visited_at IS NOT NEW.visited_at)
             THEN 16 ELSE 0 END)
      | (CASE WHEN OLD.questions IS NOT NEW.questions THEN 32 ELSE 0 END)
    WHERE id = NEW.id;
  END;
`;

/** CUL-2978: the field flag install's ready marker, the recheck's shape (`VET_VISIT_RECHECK_READY_SQL`). */
export const VET_VISIT_FIELDS_READY_SQL = `
  CREATE TRIGGER IF NOT EXISTS trg_vet_visits_fields_ready
    AFTER DELETE ON vet_visits
    WHEN 0
  BEGIN
    SELECT 1;
  END;
`;

/** CUL-2978: the field flag's triggers by name, the ready marker last (lib/sync.ts visitFieldsFlagLive). */
export const VET_VISIT_FIELDS_TRIGGERS = [
  'trg_vet_visits_fields_insert',
  'trg_vet_visits_fields_update',
  'trg_vet_visits_fields_ready',
] as const;

/**
 * CUL-2978: install the field flag's triggers, in the recheck install's order: triggers, then
 * every queued row marked all-dirty (it was queued under the whole-row push, so it sends what it
 * was queued to send), then the ready marker. Only when `fields_dirty` AND `questions` exist: the
 * update trigger names `questions`, and a trigger over a missing column breaks every visit write.
 * Whatever fails, the drain sends every field (`visitFieldsFlagLive`, lib/sync.ts). Never throws.
 */
export async function installVisitFieldsFlag(database: SQLite.SQLiteDatabase): Promise<void> {
  try {
    const cols = await database.getAllAsync<{ name: string }>(
      `SELECT name FROM pragma_table_info('vet_visits')`,
    );
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('fields_dirty') || !names.has('questions')) {
      console.warn('[initDb] vet_visits has no field flag column: visits send every field');
      return;
    }
    const installed = await database.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sqlite_master
        WHERE type = 'trigger' AND name IN (${VET_VISIT_FIELDS_TRIGGERS.map(() => '?').join(', ')})`,
      [...VET_VISIT_FIELDS_TRIGGERS],
    );
    if ((installed?.n ?? 0) === VET_VISIT_FIELDS_TRIGGERS.length) return;
    await database.withTransactionAsync(async () => {
      await database.execAsync(VET_VISIT_FIELDS_TRIGGERS_SQL);
      await database.runAsync(
        `UPDATE vet_visits SET fields_dirty = ${VISIT_FIELDS_ALL}
          WHERE synced = 0`,
      );
      await database.execAsync(VET_VISIT_FIELDS_READY_SQL);
    });
  } catch (e) {
    console.warn('[initDb] could not install the visit field flag (visits send every field):', e);
  }
}

// Local cache-schema version (SQLite's built-in PRAGMA user_version — unused
// until now, so it reads 0 on every existing install). Bump this to force a
// one-time flush of the catalog caches on the next launch. See
// flushLegacyCatalogCachesIfNeeded.
//
// v1 (B-354 PR 2, FR-5): the catalog went per-account. Before this build,
// refreshFoodCache/refreshMedicationCache pulled the ENTIRE global catalog into
// food_items_cache / medication_items_cache, so a device signed in before the
// per-account migration still holds OTHER accounts' foods + drugs in SQLite. RLS
// (and the new owner filter) stops new foreign rows arriving, but never DELETEs
// the rows already cached — ON CONFLICT DO UPDATE only ever adds/updates. Without
// this flush, strangers' foods linger in the picker indefinitely.
export const CACHE_SCHEMA_VERSION = 1;

// The subset of the expo-sqlite database surface the flush needs — narrowed so
// the real SQLiteDatabase satisfies it AND a node:sqlite adapter can in the unit
// test, letting the production function itself run against a real engine.
interface CacheFlushDb {
  getFirstAsync<T>(sql: string): Promise<T | null>;
  execAsync(sql: string): Promise<void>;
}

// One-time flush of the per-account catalog caches when the local cache-schema
// version lags CACHE_SCHEMA_VERSION (FR-5). Returns whether it flushed. Fires once
// per version bump — user_version persists across the sign-out wipe (a DELETE, not
// a DB drop), so this runs once per build, not once per login (the wipe already
// clears the caches on sign-out). Both caches together: medication_items rides the
// same per-account re-scope (D2). The next refresh*Cache repopulates them with
// only this account's own rows.
//
// NOT a blind truncate. A food/drug captured OFFLINE lives ONLY in its cache row
// until the queued write that references it syncs — its capture-time remote upsert
// is best-effort/fire-and-forget, and the recovery path (syncPendingMeals /
// syncPendingFeedingArrangements / presyncMedicationItems) re-upserts it FROM the
// cache before the dependent row. Dropping such a row would orphan that queued
// write's FK forever (sign-out avoids this only because it wipes the queues AND the
// caches together; this flush wipes just the caches). So we preserve any row still
// referenced by an UNSYNCED local write, and drop the rest — foreign rows are never
// referenced by this account's pending writes, and this account's already-synced
// rows are re-supplied by the server on the next refresh. targetVersion is an
// internal integer constant, safe to interpolate into the PRAGMA (which can't take
// a bound parameter); Math.trunc is belt-and-braces against a non-integer reaching
// the SQL.
//
// CUL-2542: `keepFoodIds` is the widget capture inbox's foods (lib/inboxFoodRefs.ts). A capture
// waiting there is not a row yet, so the unsynced-row keep-set cannot see it, and a food named
// only by it was deleted: the capture then deferred until it aged out. Only ids of the
// extension's uuid shape reach the SQL (the PRAGMA's interpolation reasoning: execAsync takes
// no bound parameters); anything else is left out, never quoted in.
// Whether the flush below would run: the local cache-schema version lags the target.
export async function catalogCacheFlushDue(
  database: CacheFlushDb,
  targetVersion: number = CACHE_SCHEMA_VERSION,
): Promise<boolean> {
  const row = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  return (row?.user_version ?? 0) < Math.trunc(targetVersion);
}

/**
 * initDb's flush step: read the widget inbox only when a flush is due, skip while the inbox
 * cannot be read whole (bounded, CUL-2572), and clear the skip ledger once the flush runs.
 * Returns whether it flushed. `readRefs` is the inbox read, injectable for the test.
 */
export async function runCatalogCacheFlush(
  database: CacheFlushDb,
  readRefs: () => InboxFoodRefs = readInboxFoodRefs,
  now: Date = new Date(),
): Promise<boolean> {
  if (!(await catalogCacheFlushDue(database))) return false;
  const inboxFoods = await inboxKeepForCatalogFlush(readRefs(), CACHE_SCHEMA_VERSION, now);
  if (inboxFoods === null) {
    console.warn('[db] catalog cache flush skipped: widget inbox unreadable');
    return false;
  }
  const flushed = await flushLegacyCatalogCachesIfNeeded(database, CACHE_SCHEMA_VERSION, inboxFoods);
  if (flushed) await clearCatalogFlushSkips();
  return flushed;
}

export async function flushLegacyCatalogCachesIfNeeded(
  database: CacheFlushDb,
  targetVersion: number = CACHE_SCHEMA_VERSION,
  keepFoodIds: readonly string[] = [],
): Promise<boolean> {
  const target = Math.trunc(targetVersion);
  const row = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;
  if (current >= target) return false;
  // An IN list, never a UNION term per id: SQLite caps a compound SELECT at 500 terms, and a
  // flush that throws on every launch never runs (rls-privacy-reviewer).
  const inboxIds = keepFoodIds.filter((id) => INBOX_FOOD_ID_RE.test(id));
  const inboxKeep =
    inboxIds.length === 0 ? '' : `\n         AND id NOT IN (${inboxIds.map((id) => `'${id}'`).join(', ')})`;
  await database.execAsync(
    `DELETE FROM food_items_cache
       WHERE id NOT IN (
         SELECT food_item_id FROM meals WHERE synced = 0 AND food_item_id IS NOT NULL
         UNION
         SELECT food_item_id FROM meal_components WHERE synced = 0 AND food_item_id IS NOT NULL
         UNION
         SELECT food_item_id FROM feeding_arrangements WHERE synced = 0 AND food_item_id IS NOT NULL
       )${inboxKeep};
     DELETE FROM medication_items_cache
       WHERE id NOT IN (
         SELECT medication_item_id FROM medications WHERE synced = 0 AND medication_item_id IS NOT NULL
         UNION
         SELECT medication_item_id FROM medication_administrations WHERE synced = 0 AND medication_item_id IS NOT NULL
       );
     PRAGMA user_version = ${target};`,
  );
  return true;
}

export async function initDb(): Promise<void> {
  const database = getDb();

  await database.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
  `);

  // The base mirror DDL lives in lib/localSchema.ts (BASE_SCHEMA_SQL) rather than
  // inline here, for the same reason MEDICATION_SCHEMA_SQL and DIET_TRIAL_SCHEMA_SQL
  // do: so a test can run THIS EXACT DDL against an in-memory node:sqlite. B-424 is
  // what forced it — the sign-out wipe guard now derives its expected table set from
  // a real sqlite_master built from these three constants, so a new local table that
  // nobody added to LOCAL_WIPE_TABLES fails the build instead of silently never being
  // wiped. Runs on the same connection, so the PRAGMAs above still apply.
  await database.execAsync(BASE_SCHEMA_SQL);

  // B-117 medication local mirror (migration 020). Run as its own execAsync from
  // the lib/medications.ts string constant rather than inlined above — the only
  // reason it's extracted is so medications.test.ts can exercise this exact DDL
  // against an in-memory node:sqlite (the FK CASCADE / UNIQUE(event_id) behaviours
  // are otherwise unverified until on-device). Runs AFTER the block above so its
  // `events(id)` FK target already exists; PRAGMA foreign_keys persists on the
  // connection (getDb returns one shared handle).
  await database.execAsync(MEDICATION_SCHEMA_SQL);

  // B-417 PR 2 diet-trial local mirror (migrations 040 + 041). Same extraction
  // rationale as MEDICATION_SCHEMA_SQL above: the DDL lives in
  // lib/dietTrialMirror.ts as a string so dietTrialMirror.test.ts can exercise
  // THIS EXACT SQL against an in-memory node:sqlite — the dated-membership UNIQUE
  // constraint and the soft-delete round trip are otherwise unverified until
  // on-device. Order is FREE: neither table declares a SQLite FK (deliberately —
  // a child may hydrate before its parent), so this needs no positioning
  // relative to the events block. It runs here, immediately after the medication
  // mirror, purely so the two mirrors read as one section.
  //
  // NO `ALTER TABLE … ADD COLUMN` upgrade path accompanies this, and that is not
  // an omission (§3.4 item 4): both tables are NET-NEW to local SQLite in this
  // build, so `CREATE TABLE IF NOT EXISTS` covers every existing install by
  // construction. Any column added AFTER this ships needs its own ALTER here —
  // CREATE TABLE IF NOT EXISTS will not add one to a device that already ran this.
  await database.execAsync(DIET_TRIAL_SCHEMA_SQL);

  // B-661 PR 2 notification-preferences local mirror (migration 050). Same
  // extraction rationale as the two mirrors above: the DDL lives in
  // lib/notificationPreferences.ts as a string so notificationPreferences.test.ts
  // can exercise THIS EXACT SQL against an in-memory node:sqlite. Order is FREE —
  // the table declares no SQLite FK (account-scoped; its server FKs to auth.users
  // and pets have no local analog), so it needs no positioning relative to the
  // events block; it runs here purely so the mirrors read as one section.
  //
  // NET-NEW to local SQLite in this build, so `CREATE TABLE IF NOT EXISTS` covers
  // every existing install and no ALTER upgrade path is needed for the table's own
  // columns. The one exception is the B-398 quarantine pair (sync_attempts /
  // sync_error): COLUMN_UPGRADES generates an ALTER for it from SYNC_QUEUES, which
  // runs harmlessly below (the columns already exist from the CREATE, so the ALTER
  // no-ops). Any column added AFTER this ships needs its own ALTER — CREATE TABLE
  // IF NOT EXISTS will not add one to a device that already ran this.
  await database.execAsync(NOTIFICATION_SCHEMA_SQL);

  // The column-upgrade path (B-398 made it data — lib/localSchema.ts
  // COLUMN_UPGRADES). `CREATE TABLE IF NOT EXISTS` above gives a FRESH install
  // every column; a device upgrading from an earlier build already has the table,
  // so only an ALTER can add one there. This used to be seventeen near-identical
  // try/catch blocks inline, which had two costs: a column added without its ALTER
  // worked on the simulator and was missing on the owner's phone, and the real
  // runtime schema (constants + these ALTERs) existed nowhere a test could build
  // it — so fixtures hand-mirrored it and drifted. Now both come from one list.
  //
  // Runs AFTER all three CREATE blocks, so the medication/diet-trial tables its
  // entries target already exist.
  const addedColumns = await applyColumnUpgrades((sql) => database.execAsync(sql));

  // CUL-1396 — a column an older build hydrated WITHOUT (`rehydrate` in COLUMN_UPGRADES): that
  // build moved the table's watermark past every row, so clear it, once, on the launch that
  // added the column, and the next hydrate pulls the table in full. Its own try per table:
  // the column is already added, and a failure here only costs the refill, never the schema.
  for (const table of new Set(addedColumns.filter((u) => u.rehydrate).map((u) => u.table))) {
    try {
      await database.runAsync('DELETE FROM sync_watermarks WHERE table_name = ?', [table]);
    } catch (e) {
      console.warn(`[initDb] could not reset the ${table} watermark after its column upgrade:`, e);
    }
  }

  // CUL-2843 — the visit dirty flags' triggers, and the one-time marking of rows queued before.
  await installVisitDirtyFlags(database);
  // CUL-2944 — the recheck's flag, the same way.
  await installVisitRecheckFlag(database);
  // CUL-2978 — the other fields' flag, the same way.
  await installVisitFieldsFlag(database);

  // Backfill in its own try so it still runs if the ADD COLUMN above already
  // happened on a prior launch (a single try/catch would let a transient failure
  // between ADD and UPDATE leave pre-migration rows NULL forever — SQLite gives
  // no DDL+DML transaction guarantee). Idempotent: only touches NULL rows.
  try {
    await database.execAsync(`UPDATE meals SET updated_at = created_at WHERE updated_at IS NULL`);
  } catch {
    // No updated_at column yet (ADD failed for a real reason) — nothing to backfill.
  }

  // B-156 PR B4 — local index on the combo link, mirroring Supabase migration 023's
  // partial index. The reverse-lookup join (PAIRED_DOSE_REVERSE_JOIN) groups
  // medication_administrations BY paired_event_id on every getTimeline / getEventById,
  // so the column wants an index for the meal→dose cross-link reads. Created HERE (not in
  // MEDICATION_SCHEMA_SQL, which runs above at line ~174 BEFORE the ALTER adds the column
  // on an upgrading install — indexing it there would throw on the missing column and
  // abort the whole batch). Runs after the ALTER for every install: a new install's
  // column came from MEDICATION_SCHEMA_SQL's CREATE TABLE (the ALTER no-op'd), an upgrade's
  // from the ALTER just above — either way the column exists now. IF NOT EXISTS = idempotent.
  try {
    await database.execAsync(
      `CREATE INDEX IF NOT EXISTS idx_medication_administrations_paired_event
         ON medication_administrations(paired_event_id)
         WHERE paired_event_id IS NOT NULL`,
    );
  } catch (e) {
    console.warn('[db] paired_event_id index create failed:', e);
  }

  // FR-5 (B-354 PR 2) — one-time flush of the pre-per-account catalog caches.
  // Runs LAST: both food_items_cache (first block above) and medication_items_cache
  // (MEDICATION_SCHEMA_SQL) must already exist, or the DELETEs throw. Guarded by
  // user_version so it fires exactly once per version bump. Best-effort: a failure
  // here must not abort init (the caches self-heal — a stale foreign row is a
  // privacy/UX wart, not a crash; the next successful launch retries the flush
  // because user_version was never bumped).
  //
  // CUL-2542: the widget inbox's foods are kept too. An inbox that cannot be read whole skips
  // the flush for this launch (user_version stays behind, so the next launch retries) rather
  // than delete a food a capture it could not see is waiting on.
  // CUL-2572: but not forever. Skips on five distinct days run it, keeping the inbox foods it
  // could read (lib/inboxFoodRefs.ts). The inbox is read only when a flush is due, so no skip
  // is counted while none is waiting.
  try {
    await runCatalogCacheFlush(database);
  } catch (e) {
    console.warn('[db] catalog cache flush failed:', e);
  }
}

// FR-9 (B-054, Trust & Safety ship gate) — wipe the local copy of the
// account's pet data on sign-out. Now that hydration mirrors the full health
// record into local SQLite, a shared or borrowed device would otherwise leak
// the prior account's data to whoever signs in next. Safe to clear because
// hydration re-pulls everything on the next login.
//
// Best-effort deletes the on-device attachment files first — the captured
// originals now persisted in the app's document directory (B-104); the delete is
// path-agnostic so it cleans them up by local_uri regardless of directory — then
// clears the synced tables in FK-safe order.
// Globally-scoped food_items_cache is cleared too (re-hydrated by
// refreshFoodCache) so a different account starts from a clean view. Errors are
// swallowed per-step — a wipe that half-fails must not block sign-out, and the
// rows being gone is what actually gates data exposure.
//
// SEALED AND CONFIRMED (CUL-2953). The wipe takes the transaction gate above for its whole
// run, and after its deletes it reads every table back: a table that still holds a row is
// cleared again, and one that will not read back empty after WIPE_MAX_PASSES makes this throw
// `LocalWipeUnconfirmedError`. `wipeLocalSession` logs a failed step and carries on, so a
// sign-out is never blocked (PM ruling B, 2026-12-01); what changed is that an unconfirmed
// wipe is no longer silent. The read-back is also what makes the wipe's ORDER irrelevant: a
// write issued just before the sign-out used to land ahead of the deletes only because the
// file reads below happen to come first. For files too: each file-bearing table's delete
// returns the paths it removed.
export async function clearLocalData(): Promise<void> {
  const database = getDb();
  // Taken before the first await, so no transaction can open between here and the deletes.
  let release: () => void = () => undefined;
  const previousWipe = wipeInProgress;
  const thisWipe = new Promise<void>((resolve) => {
    release = resolve;
  });
  wipeInProgress = thisWipe;
  wipesBegun += 1;
  try {
    if (previousWipe) await previousWipe;
    await waitForOpenTransactions();
    await endAnyOpenTransaction(database);
    forgetOpenTransactions();
    await clearLocalDataSealed(database);
  } finally {
    if (wipeInProgress === thisWipe) wipeInProgress = null;
    release();
  }
}

async function clearLocalDataSealed(database: SQLite.SQLiteDatabase): Promise<void> {
  let fileTables: string[] = [];
  // Delete the captured local image files referenced by attachment rows.
  try {
    // B-519 — THE FILE-BEARING TABLE SET IS DERIVED, NOT REMEMBERED.
    //
    // This UNION used to be a hardcoded list of three tables, and it failed open in
    // the nastiest way in the codebase: a new mirror table missing from it would
    // have its ROWS wiped by LOCAL_WIPE_TABLES while its captured FILES stayed on
    // disk — and once the row naming a file is gone, nothing can ever find that
    // file again. Not a leak that a later sweep cleans up; an un-deletable photo of
    // the previous account's pet, on a device now in someone else's hands, with no
    // index left that even knows it is there.
    //
    // B-424 closed exactly this shape for the ROW half by deriving the expected set
    // from a real `sqlite_master`. This is the same fix for the FILE half: ask the
    // database which tables carry a `local_uri` column. A table added tomorrow is
    // covered the moment it is created.
    //
    // The fallback is not a second hardcoded list sneaking back in — it is a
    // last resort for a device where the introspection query fails, and
    // syncQueue.test.ts pins it against the derivation so it cannot silently
    // diverge (a new file-bearing table breaks the build there).
    try {
      const derived = await database.getAllAsync<{ table_name: string }>(LOCAL_URI_TABLES_SQL);
      fileTables = derived.map((t) => t.table_name);
    } catch (e) {
      console.warn('[wipe] local_uri table derivation failed, using known set:', e);
    }
    if (fileTables.length === 0) {
      console.warn('[wipe] no local_uri tables derived — falling back to the known set');
      fileTables = [...KNOWN_LOCAL_URI_TABLES];
    }
    const unionSql = localUriUnionSql(fileTables);
    const files = unionSql
      ? await database.getAllAsync<{ local_uri: string | null }>(unionSql)
      : [];
    for (const f of files) deleteLocalFile(f.local_uri);
  } catch (e) {
    console.warn('[wipe] attachment file cleanup skipped:', e);
  }

  // The row-driven pass above cannot see a file that no row names, and two writers
  // produce exactly that: stageForShare's named copy ("Pixel-lab-result-2026-07-14.pdf",
  // handed to the share sheet) and persistRemoteObject's download temp. Both live in
  // one transient directory so this call can clear them wholesale. Before it existed
  // they survived sign-out AND account deletion (B-478 VF-6, rls-privacy-reviewer).
  // Guarded although it does not throw by design: it runs BEFORE the row deletes, so an
  // escape here would leave the whole local record on the device (fail open).
  try {
    clearTransientFiles();
  } catch (e) {
    console.warn('[wipe] transient file cleanup skipped:', e);
  }

  // Clear the synced tables. FK-safe order (children first) so the deletes
  // never trip a foreign-key constraint regardless of cascade settings.
  // Foreign keys are OFF while the rows go, so a parent's delete never cascades. A photo row
  // that landed after its own table's delete (a write in flight when the sign-out began) used
  // to be removed by `DELETE FROM events` cascading, with its file left on disk and every
  // table reading back empty; a row landing after its parent was gone was refused instead,
  // its file already copied. Now the row stays, the read-back finds it, and the next pass
  // deletes it WITH its file (rls-privacy-reviewer pass 2, CUL-2953). The pragma needs
  // autocommit, which `endAnyOpenTransaction` has just proved, and it is per connection.
  await setForeignKeys(database, false);
  try {
    await deleteRowsUntilConfirmed(database, fileTables);
  } finally {
    await setForeignKeys(database, true);
  }
}

async function setForeignKeys(database: SQLite.SQLiteDatabase, on: boolean): Promise<void> {
  const sql = `PRAGMA foreign_keys = ${on ? 'ON' : 'OFF'}`;
  try {
    await database.execAsync(sql);
  } catch (e) {
    console.warn(`[wipe] ${sql} failed:`, e);
    if (!on) return;
    // Left OFF, every later write on this connection would go unchecked: once more.
    try {
      await database.execAsync(sql);
    } catch (again) {
      console.warn(`[wipe] ${sql} failed twice; foreign keys stay off until the next launch:`, again);
    }
  }
}

async function deleteRowsUntilConfirmed(
  database: SQLite.SQLiteDatabase,
  fileTables: readonly string[],
): Promise<void> {
  let remaining: readonly string[] = LOCAL_WIPE_TABLES;
  for (let pass = 1; pass <= WIPE_MAX_PASSES; pass++) {
    for (const table of remaining) {
      // A file-bearing table hands back the paths of the rows it deletes, in the one
      // statement: a row that landed after the file walk above (a write in flight when the
      // sign-out began) would otherwise lose its row here and keep its photo on disk, where
      // nothing could find it again (the B-519 outcome; rls-privacy-reviewer, CUL-2953).
      if (fileTables.includes(table)) {
        try {
          const late = await database.getAllAsync<{ local_uri: string | null }>(
            `DELETE FROM ${table} RETURNING local_uri`,
          );
          for (const f of late) deleteLocalFile(f.local_uri);
          continue;
        } catch (e) {
          console.warn(`[wipe] could not clear ${table} with its file paths, clearing rows only:`, e);
        }
      }
      try {
        await database.execAsync(`DELETE FROM ${table}`);
      } catch (e) {
        console.warn(`[wipe] failed to clear ${table}:`, e);
      }
    }
    // Always the WHOLE set, not only what this pass deleted: a row that landed in a table
    // already confirmed (a statement in flight when the sign-out began) is caught here.
    remaining = await tablesStillHoldingRows(database, LOCAL_WIPE_TABLES);
    if (remaining.length === 0) return;
    console.warn(`[wipe] pass ${pass}: ${remaining.length} table(s) not empty: ${remaining.join(', ')}`);
  }
  throw new LocalWipeUnconfirmedError(remaining);
}

// B-054 §6 — is the local pet-data store empty? One of the cold-start wait's three
// facts (lib/coldStart.ts): a populated store reconciles silently. Since CUL-1214 an
// empty store alone no longer puts up the wait — an owner who has logged nothing is
// empty too — so the watermark decides whether the record was ever read. Soft-deleted events still count as "has data" — the row
// exists locally, so this isn't a cold start. meals hang off events, so checking
// the two record tables is sufficient.
//
// ⚠ CUL-899 VV-1: this is the ONE reader of vet_visits that deliberately does NOT
// take `deleted_at IS NULL`, and it is exempted in guards/visitReaders.test.ts on
// that basis. It asks "does this device hold any rows at all?", not "what does the
// record say?" — a soft-deleted visit is still a row, so its presence still means
// the store is populated and hydration should reconcile silently rather than block
// behind the cold-start overlay. The rule is the same one the events clause above
// already states; adding a filter here would make a device that had deleted its
// only visit show "Catching up…" as though it were a fresh install.
export async function isLocalDataEmpty(): Promise<boolean> {
  const db = getDb();
  // visit-read: anyContact — "is this phone empty", the cold-start gate; any row is data.
  const row = await db.getFirstAsync<{ total: number }>(
    `SELECT (SELECT COUNT(*) FROM events) + (SELECT COUNT(*) FROM vet_visits) AS total`,
  );
  return (row?.total ?? 0) === 0;
}

// FR-3 — read/write the per-table incremental-hydration watermark. getWatermark
// returns null when the table has never been pulled (cold start → full pull) or
// after a sign-out wipe. setWatermark upserts; the caller persists it only after
// the table's rows have been written, so a mid-write failure leaves the old
// watermark and the next cycle safely re-pulls from there.
export async function getWatermark(table: string): Promise<string | null> {
  const db = getDb();
  const row = await db.getFirstAsync<{ watermark: string }>(
    'SELECT watermark FROM sync_watermarks WHERE table_name = ?',
    [table],
  );
  return row?.watermark ?? null;
}

export async function setWatermark(table: string, value: string): Promise<void> {
  const db = getDb();
  await db.runAsync(
    `INSERT INTO sync_watermarks (table_name, watermark) VALUES (?, ?)
     ON CONFLICT(table_name) DO UPDATE SET watermark = excluded.watermark`,
    [table, value],
  );
}

export interface TimelineRow {
  id: string;
  pet_id: string;
  event_type: string;
  occurred_at: string;
  occurred_at_confidence: string | null;
  occurred_at_earliest: string | null;
  occurred_at_latest: string | null;
  severity: number | null;
  notes: string | null;
  source: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  food_item_id: string | null;
  /** A MIXED BOWL (Mixed meals, CUL-2053): set by the History and Home reads through
   *  `loadMealBowls`; absent on a plain meal and on reads that do not ask (month reads may read a
   *  mix as a meal naming no food, spec §8). Every row surface reads the bowl from here,
   *  never `food_item_id`, which is NULL for a mix (T2). */
  meal_bowl?: AppBowl | null;
  quantity: string | null;
  food_brand: string | null;
  food_product_name: string | null;
  food_type: string | null;
  // The food's physical form (B-568) — 'wet_canned' | 'dry_kibble' | … Carried on
  // every meal row because brand + product alone do NOT identify a food: one
  // prescription line stocked in both wet and dry shares a brand AND a product name,
  // so without this the two render identically on every event surface. NOT NULL on
  // food_items_cache, so it is null here only for a non-meal row or an unresolved join.
  food_format: string | null;
  intake_rating: string | null;
  // Weight reading in kg (B-186 PR 4) — populated only for event_type='weight_check'
  // rows via the weight_checks LEFT JOIN, NULL otherwise. The value IS the event;
  // the History row renders it (converted to lbs) the way a meal renders its food.
  weight_kg: number | null;
  // Medication (dose) join — populated only for event_type='medication' rows via
  // the medication_administrations + medication_items_cache LEFT JOINs (B-117 PR 8).
  // The drug display name comes from the library item (generic/brand); adherence is
  // the dose's offered-vs-given rating (the meals.intake_rating analog). The regimen
  // link + actual dose_amount aren't needed for the timeline; the detail screen reads
  // them via getDoseForEvent.
  medication_item_id: string | null;
  adherence: string | null;
  // B-156 Slice B — the dose vehicle (how_given), for the History read display.
  // NULL on non-medication rows and on doses with no recorded vehicle.
  how_given: string | null;
  // B-156 PR B3 — the combo safety-coupling read fields. paired_event_id is the
  // co-logged meal/treat this dose was given inside (NULL for a standalone dose);
  // paired_vehicle_intake is THAT meal's current intake_rating (joined live, so a
  // later intake edit is reflected); paired_food_name names the vehicle for the
  // resurface copy. Together they let a read surface derive isComboDoseInDoubt
  // (combo + vehicle refused/picked + adherence null) without a second query — the
  // History "Unconfirmed" tag and the dose-detail resurface note both read these.
  // The paired join routes through `events pe ... AND pe.deleted_at IS NULL`, so a
  // SOFT-DELETED vehicle nulls these out → the in-doubt flag cleanly drops (the owner
  // removed the evidence; the dose stays un-given/unrated, never a false 'given'),
  // avoiding a note that points at a meal no longer in History.
  paired_event_id: string | null;
  paired_vehicle_intake: string | null;
  paired_food_name: string | null;
  drug_generic_name: string | null;
  drug_brand_name: string | null;
  // CUL-1124 — the name of the course (the `medications` regimen) the dose was logged
  // against: a dose's second name, after its item's (`doseDrugLabel`). A course typed
  // in by hand has no item, so without this every one of its doses read "Medication"
  // while the vet report named it. NULL on a non-dose row, on a dose with no course,
  // on one whose course has not reached this device, and on one linked to another
  // pet's course: the join never borrows a name across pets.
  regimen_drug_name: string | null;
  // B-156 PR B4 — the REVERSE combo link (vehicle → dose), for the cross-link shown on a
  // MEAL/treat row that carried co-logged dose(s). The forward fields above link a dose to
  // its vehicle; these are the mirror so the combo is legible from BOTH sides without
  // merging the two events (the G2 model). paired_dose_count = how many NON-DELETED doses
  // point at this event via paired_event_id (0 on a non-meal row or a meal with no paired
  // dose); paired_dose_event_id = a representative such dose's event id (the nav target —
  // the single dose when count=1); paired_dose_drug_name = that dose's drug, for the
  // single-dose label. A SOFT-DELETED dose is excluded from the count (the reverse join
  // filters deleted_at IS NULL), so the meal's link drops cleanly when its only paired
  // dose is removed — the mirror of the forward soft-delete drop above.
  paired_dose_count: number;
  paired_dose_event_id: string | null;
  paired_dose_drug_name: string | null;
  // CUL-382 — how many of those doses have NO adherence answer (null). With this meal's
  // own intake it decides whether any dose given inside it is still in doubt
  // (`isAnyPairedDoseInDoubt`). 0 on a row with no paired dose.
  paired_dose_unrated_count: number;
  // The daily look's child (CUL-869 / N-3), NULL on every other row — joined here
  // for exactly the reason `weight_kg` is one line above it: `looks` is a 1:1 child
  // with no `deleted_at` of its own, so the honest read of it is one that already
  // filters the PARENT's. Both queries below carry `e.deleted_at IS NULL`, which
  // makes spec §9 rule 2 structural here rather than restated — a look whose parent
  // was reversed cannot come back through this join at all.
  //
  // `look_words` is the JSON-array TEXT the local column holds; decode it ONLY
  // through `wordsFromLocalText` (lib/lookWordsCodec.ts), never by parsing it at a
  // call site. `look_note` is `looks.notes` — the note lives on the CHILD and the
  // parent's `notes` is NULL by CHECK, so a look's note can only ever arrive here
  // (T-22).
  look_outcome: string | null;
  look_words: string | null;
  look_note: string | null;
}

export async function getTimeline(
  petId: string,
  limit: number,
  offset: number,
  typeFilter: string | null,
  dateAfter: string | null,
  // Exclusive upper bound (B-308). With dateAfter this expresses ONE arbitrary calendar
  // day — `[dayStart, dayEnd)` — which a lone "after" cutoff can't. Powers the History
  // single-day filter and the calendar drill-in's per-day event fetch; both pass UTC-day
  // bounds so the drill-in count, the History list, and the calendar cell agree. Defaults
  // null (no upper bound) so every existing caller is unaffected.
  dateBefore: string | null = null,
): Promise<TimelineRow[]> {
  const db = getDb();
  const params: (string | number)[] = [petId];
  let typeClause = '';
  let dateClause = '';
  let beforeClause = '';
  if (typeFilter) {
    typeClause = 'AND e.event_type = ?';
    params.push(typeFilter);
  }
  if (dateAfter) {
    dateClause = 'AND e.occurred_at >= ?';
    params.push(dateAfter);
  }
  if (dateBefore) {
    beforeClause = 'AND e.occurred_at < ?';
    params.push(dateBefore);
  }
  params.push(limit, offset);
  return db.getAllAsync<TimelineRow>(
    `SELECT e.id, e.pet_id, e.event_type, e.occurred_at,
            e.occurred_at_confidence, e.occurred_at_earliest, e.occurred_at_latest,
            e.severity, e.notes,
            e.source, e.deleted_at, e.created_at, e.updated_at,
            m.food_item_id, m.quantity, m.intake_rating,
            f.brand AS food_brand, f.product_name AS food_product_name, f.food_type,
            f.format AS food_format,
            wc.weight_kg AS weight_kg,
            ma.medication_item_id, ma.adherence, ma.how_given,
            ma.paired_event_id,
            pm.intake_rating AS paired_vehicle_intake,
            pf.product_name AS paired_food_name,
            mi.generic_name AS drug_generic_name, mi.brand_name AS drug_brand_name,
            rx.drug_name AS regimen_drug_name,
            COALESCE(pd.dose_count, 0) AS paired_dose_count,
            pd.rep_event_id AS paired_dose_event_id,
            pdmi.generic_name AS paired_dose_drug_name,
            COALESCE(pd.unrated_count, 0) AS paired_dose_unrated_count,
            lk.outcome AS look_outcome, lk.words AS look_words, lk.notes AS look_note
     FROM events e
     LEFT JOIN meals m ON m.event_id = e.id
     LEFT JOIN food_items_cache f ON f.id = m.food_item_id
     LEFT JOIN weight_checks wc ON wc.event_id = e.id
     LEFT JOIN looks lk ON lk.event_id = e.id
     LEFT JOIN medication_administrations ma ON ma.event_id = e.id
     LEFT JOIN medication_items_cache mi ON mi.id = ma.medication_item_id
     LEFT JOIN medications rx ON rx.id = ma.medication_id AND rx.pet_id = e.pet_id
     LEFT JOIN events pe ON pe.id = ma.paired_event_id AND pe.deleted_at IS NULL
     LEFT JOIN meals pm ON pm.event_id = pe.id
     LEFT JOIN food_items_cache pf ON pf.id = pm.food_item_id
     ${PAIRED_DOSE_REVERSE_JOIN}
     WHERE e.pet_id = ? AND e.deleted_at IS NULL
     ${typeClause} ${dateClause} ${beforeClause}
     -- id breaks the tie (CUL-1078): History pages this by OFFSET, and occurred_at
     -- alone lets a same-minute pair swap across a page seam, one row twice and the
     -- other never.
     ORDER BY e.occurred_at DESC, e.id DESC
     LIMIT ? OFFSET ?`,
    params,
  );
}

export async function getEventById(eventId: string): Promise<TimelineRow | null> {
  const db = getDb();
  const row = await db.getFirstAsync<TimelineRow>(
    `SELECT e.id, e.pet_id, e.event_type, e.occurred_at,
            e.occurred_at_confidence, e.occurred_at_earliest, e.occurred_at_latest,
            e.severity, e.notes,
            e.source, e.deleted_at, e.created_at, e.updated_at,
            m.food_item_id, m.quantity, m.intake_rating,
            f.brand AS food_brand, f.product_name AS food_product_name, f.food_type,
            f.format AS food_format,
            wc.weight_kg AS weight_kg,
            ma.medication_item_id, ma.adherence, ma.how_given,
            ma.paired_event_id,
            pm.intake_rating AS paired_vehicle_intake,
            pf.product_name AS paired_food_name,
            mi.generic_name AS drug_generic_name, mi.brand_name AS drug_brand_name,
            rx.drug_name AS regimen_drug_name,
            COALESCE(pd.dose_count, 0) AS paired_dose_count,
            pd.rep_event_id AS paired_dose_event_id,
            pdmi.generic_name AS paired_dose_drug_name,
            COALESCE(pd.unrated_count, 0) AS paired_dose_unrated_count,
            lk.outcome AS look_outcome, lk.words AS look_words, lk.notes AS look_note
     FROM events e
     LEFT JOIN meals m ON m.event_id = e.id
     LEFT JOIN food_items_cache f ON f.id = m.food_item_id
     LEFT JOIN weight_checks wc ON wc.event_id = e.id
     LEFT JOIN looks lk ON lk.event_id = e.id
     LEFT JOIN medication_administrations ma ON ma.event_id = e.id
     LEFT JOIN medication_items_cache mi ON mi.id = ma.medication_item_id
     LEFT JOIN medications rx ON rx.id = ma.medication_id AND rx.pet_id = e.pet_id
     LEFT JOIN events pe ON pe.id = ma.paired_event_id AND pe.deleted_at IS NULL
     LEFT JOIN meals pm ON pm.event_id = pe.id
     LEFT JOIN food_items_cache pf ON pf.id = pm.food_item_id
     ${PAIRED_DOSE_REVERSE_JOIN}
     WHERE e.id = ? AND e.deleted_at IS NULL`,
    [eventId],
  );
  return row ?? null;
}

export async function softDeleteEvent(eventId: string): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();
  await db.runAsync(
    'UPDATE events SET deleted_at = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL WHERE id = ?',
    [now, now, eventId],
  );
  // Links PR-02 (CUL-3180, spec §7.3 G4): the log's clips and links go with it, in the same
  // reversal, ALREADY EMPTY, so no address outlives its log on this phone. Re-queued with a
  // moved updated_at (C-23): the server's own sweep removes them when the log's tombstone
  // lands, and these land on top as the same empty removals. A clip's file paths stay for
  // PR-13's sweep, which deletes any file no live row names.
  // Per row, so each version MOVES even where a hydrated server stamp sits ahead of this
  // phone's clock: a version that stays put lets a push already in the air mark the
  // tombstone as sent (C-23).
  const links = await db.getAllAsync<{ id: string; updated_at: string }>(
    'SELECT id, updated_at FROM event_links WHERE event_id = ? AND deleted_at IS NULL',
    [eventId],
  );
  for (const link of links) {
    const prev = Date.parse(link.updated_at);
    const version = new Date(Number.isNaN(prev) ? Date.parse(now) : Math.max(Date.parse(now), prev + 1)).toISOString();
    await db.runAsync(
      `UPDATE event_links
          SET deleted_at = ?, url = NULL, title = NULL, label = NULL, site_name = NULL, holder_id = NULL,
              updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
        WHERE id = ? AND deleted_at IS NULL`,
      [now, version, link.id],
    );
  }
}

// B-010 confidence + its window bounds, written as one unit. They are a single
// claim about how well the time is known, and the schema's CHECK constraint ties
// them together (bounds are legal only on 'window'), so they can only be set
// together — never one without the others.
export interface EventConfidenceUpdate {
  value: 'witnessed' | 'estimated' | 'window';
  earliest: string | null;
  latest: string | null;
}

export async function updateEvent(
  eventId: string,
  fields: {
    occurred_at: string;
    // REQUIRED, and deliberately NOT optional-by-omission like the three fields
    // below it (CUL-708). It looks like it belongs to that group and behaves as
    // the opposite of it, so the reason is written down here rather than left to
    // be inferred from the shape.
    //
    // The difference is that `occurred_at` above is written on EVERY call, and
    // this column describes who produced the value being written. `severity`,
    // `notes` and `confidence` are all independent of that — silence can safely
    // mean "leave it alone". Here silence has no safe meaning in either
    // direction:
    //
    //   • Defaulting to 'manual' (what this did until CUL-708, via a `??`)
    //     asserts the OWNER chose this timestamp — on a save where they may have
    //     opened a picker, scrubbed nothing, and confirmed. That is CUL-701,
    //     which is the same defect arriving through a literal rather than
    //     through silence.
    //   • Defaulting to "preserve the stored value" is not the safer mirror of
    //     that, it is a second defect: a caller that omits the key while MOVING
    //     the time leaves a clock-stamped row still claiming 'now' over an
    //     owner-chosen point. That is B-525, and it shipped — see the live row
    //     cited in sourceAfterPointEdit's docstring (lib/eventTimeEdit.ts).
    //
    // So the caller answers. Every one of them writes `occurred_at`, so every
    // one of them HAS an answer by construction, and requiring it costs nothing:
    // all four existing callers already pass it. There is no runtime fallback
    // behind the type on purpose — a default here would be the trapdoor this
    // removed, rebuilt one layer down, and a comment asking the next author not
    // to add one is exactly the enforcement CUL-613 and CUL-701 both record
    // failing. What to pass is `sourceAfterPointEdit`, the one shared predicate.
    occurred_at_source: 'manual' | 'exif' | 'now';
    // OPTIONAL-BY-OMISSION, for the same reason `confidence` below is (CUL-606).
    // These were required, and always written — so a caller that only wanted to
    // move a timestamp had no way to say so and silently wiped the row's note.
    // That is not hypothetical: app/log.tsx writes owner-typed notes on the
    // simple-event and weight paths, and the named completion card's "Change
    // time" is exactly a caller that knows the new time and nothing else. It
    // would have deleted what the owner typed thirty seconds earlier, with no
    // error and nothing on screen to notice.
    //
    // Presence is tested with `in`, not truthiness, so an explicit `null` still
    // clears the column — the four existing callers pass both keys and are
    // unaffected.
    severity?: number | null;
    notes?: string | null;
    // B-010 — re-classifying confidence on edit. OMIT this key to leave the
    // three confidence columns exactly as stored (B-448).
    //
    // It is optional-by-omission rather than a nullable column value because an
    // edit that isn't ABOUT the time must not restate the time's confidence.
    // The previous signature took the three columns flat and always wrote them,
    // `?? null` — so a caller that cared only about notes silently rewrote the
    // row's confidence, in both directions: it wiped a stored 'estimated' to
    // NULL if it passed nothing, and (app/edit-event.tsx) promoted a stored
    // NULL to 'witnessed' if it passed its form default. Migration 012 is
    // explicit that NULL is "NOT a claim either way", and the vet report
    // renders it 'unspecified' precisely so it is not read as more certain than
    // it is — so inventing 'witnessed' for it moved a row in the falsely
    // reassuring direction, one edit at a time.
    confidence?: EventConfidenceUpdate;
    // CUL-2772 — write only if the row's time fields are still the ones the caller
    // read and judged. A hydrate upsert can land between a save's read and this
    // statement, so a check made in JS is not a check on the row being written.
    // With this key the condition rides in the UPDATE itself: zero rows change
    // when any of the four moved, and that is thrown as `EventTimeMovedError`
    // (thrown, not returned, so a caller's transaction rolls back with it). The
    // rule about WHICH rows may be written stays with the caller; this only makes
    // its answer hold. Omit it and the write is unconditional, as before.
    ifTimeStill?: EventTimeSnapshot;
  },
  // Injected for tests (the cacheFlush.test.ts pattern); production passes nothing.
  database: Pick<SQLite.SQLiteDatabase, 'runAsync'> = getDb(),
): Promise<void> {
  const now = new Date().toISOString();
  const sets = ['occurred_at = ?', 'occurred_at_source = ?'];
  const params: (string | number | null)[] = [fields.occurred_at, fields.occurred_at_source];
  // `!== undefined`, NOT `in`. With exactOptionalPropertyTypes off (it is),
  // `{ notes: undefined }` type-checks against `notes?: string | null` — so an
  // `in` test would treat a caller writing `notes: draft.notes` (where draft.notes
  // is optional) as "clear the note", silently deleting exactly what this change
  // was made to protect, in a shape the compiler used to reject. An EXPLICIT null
  // still clears, which is the documented behaviour the edit screen relies on.
  if (fields.severity !== undefined) {
    sets.push('severity = ?');
    params.push(fields.severity);
  }
  if (fields.notes !== undefined) {
    sets.push('notes = ?');
    params.push(fields.notes);
  }
  if (fields.confidence) {
    sets.push('occurred_at_confidence = ?', 'occurred_at_earliest = ?', 'occurred_at_latest = ?');
    params.push(fields.confidence.value, fields.confidence.earliest, fields.confidence.latest);
  }
  // B-398 — an edit is a NEW unsent change, so it clears any quarantine and gets a
  // fresh retry budget. This is what makes an owner-visible fix (correcting a
  // malformed time, re-saving an entry) actually re-queue a parked row instead of
  // leaving it permanently stuck with no way out from inside the app.
  sets.push('updated_at = ?', 'synced = 0', 'sync_attempts = 0', 'sync_error = NULL');
  params.push(now, eventId);
  const guard = fields.ifTimeStill;
  if (!guard) {
    await database.runAsync(`UPDATE events SET ${sets.join(', ')} WHERE id = ?`, params);
    return;
  }
  // `IS`, not `=`: a bound is NULL more often than not. Strings, not instants: this
  // compares the row with itself as it was read a moment ago, so its spelling is
  // the same one (C-40 is about values from two sources). `getEventTimeFields`
  // reads a confidence outside the three values as null, so null matches those too.
  const where = [
    'id = ?',
    'occurred_at IS ?',
    'occurred_at_earliest IS ?',
    'occurred_at_latest IS ?',
    guard.confidence === null
      ? "(occurred_at_confidence IS NULL OR occurred_at_confidence NOT IN ('witnessed', 'estimated', 'window'))"
      : 'occurred_at_confidence IS ?',
  ];
  params.push(guard.occurredAt, guard.earliest, guard.latest);
  if (guard.confidence !== null) params.push(guard.confidence);
  const res = await database.runAsync(`UPDATE events SET ${sets.join(', ')} WHERE ${where.join(' AND ')}`, params);
  if (res.changes === 0) throw new EventTimeMovedError(eventId);
}

// CUL-642 — whose pet is this event? Used by the shared reversal to re-arm that
// pet's Signal regen after a removal, so the cached `ai_signals` row stops being
// computed over an event the owner has taken out of the record.
//
// DELIBERATELY NOT `deleted_at`-filtered, and that is the whole reason this is its
// own function rather than a call to `getEventById`: the caller asks AFTER the
// tombstone is written, so the sibling read — which ends `WHERE e.id = ? AND
// e.deleted_at IS NULL` — would answer `null` every single time. That reuse looks
// right in a diff and produces a side-effect that never fires, which is the CUL-641
// failure shape (a delete path locally complete and quietly missing its half).
//
// Returns null for an id no local row carries — an UNKNOWN pet, never a guess. The
// caller must not fall back to the active pet: a record screen is reached by id for
// any pet (CUL-574), so "the current selection" is a different, confidently-stated
// answer rather than a degraded one.
export async function getEventPetId(
  eventId: string,
  // Injected for tests (the updateEvent / cacheFlush.test.ts pattern); production
  // passes nothing.
  database: Pick<SQLite.SQLiteDatabase, 'getFirstAsync'> = getDb(),
): Promise<string | null> {
  const row = await database.getFirstAsync<{ pet_id: string }>(
    'SELECT pet_id FROM events WHERE id = ?',
    [eventId],
  );
  return row?.pet_id ?? null;
}

export async function getEventSource(eventId: string): Promise<'manual' | 'exif' | 'now'> {
  const db = getDb();
  const row = await db.getFirstAsync<{ occurred_at_source: string }>(
    'SELECT occurred_at_source FROM events WHERE id = ?',
    [eventId],
  );
  const s = row?.occurred_at_source;
  return s === 'exif' || s === 'now' ? s : 'manual';
}

// B-010 — load the stored confidence + window bounds so the edit form can
// reconstruct the "Saw it / Found it" control's state. Returns null confidence
// for legacy/unclassified rows (the form then defaults to witnessed).
export async function getEventTimeFields(eventId: string): Promise<{
  confidence: 'witnessed' | 'estimated' | 'window' | null;
  earliest: string | null;
  latest: string | null;
  /** The row's current occurred_at, so a save can tell a point it moves from one
   *  a sync moved under it (CUL-2199). Absent on a missing row. */
  occurredAt?: string | null;
  /** The row's current provenance, read with the point so an untouched save hands
   *  both back together (CUL-2772). Absent on a missing row. */
  source?: 'manual' | 'exif' | 'now' | null;
}> {
  const db = getDb();
  const row = await db.getFirstAsync<{
    occurred_at_confidence: string | null;
    occurred_at_earliest: string | null;
    occurred_at_latest: string | null;
    occurred_at: string | null;
    occurred_at_source: string | null;
  }>(
    'SELECT occurred_at_confidence, occurred_at_earliest, occurred_at_latest, occurred_at, occurred_at_source FROM events WHERE id = ?',
    [eventId],
  );
  const s = row?.occurred_at_source;
  const c = row?.occurred_at_confidence;
  const confidence = c === 'witnessed' || c === 'estimated' || c === 'window' ? c : null;
  return {
    confidence,
    earliest: row?.occurred_at_earliest ?? null,
    latest: row?.occurred_at_latest ?? null,
    occurredAt: row?.occurred_at ?? null,
    // Narrowed as `getEventSource` narrows it; a missing row has none to hand back.
    source: !row ? null : s === 'exif' || s === 'now' ? s : 'manual',
  };
}

export async function updateMealFood(eventId: string, foodItemId: string): Promise<void> {
  const db = getDb();
  // Stamp updated_at (B-055) so a local meal edit carries a fresh LWW timestamp
  // and isn't clobbered by an older remote copy on the next hydrate. ISO/UTC so
  // parseTs compares it on the same clock as server TIMESTAMPTZ values.
  // Throw on a zero-row UPDATE for the same reason updateMealIntake does: SQLite
  // silently affects zero rows when no meal exists for the event, which would let
  // the caller (app/edit-event.tsx) claim success while persisting nothing.
  const res = await db.runAsync(
    'UPDATE meals SET food_item_id = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL WHERE event_id = ?',
    [foodItemId, new Date().toISOString(), eventId],
  );
  if (res.changes === 0) {
    throw new Error(`No meal row for event ${eventId}`);
  }
}

// WSAVA 5-point intake rating. Pass `null` to clear. Marks the meal
// unsynced so the next sync flush propagates the change to Supabase.
// Throws if no meal row exists for this event — SQLite's UPDATE
// silently affects zero rows in that case, which would let the UI
// claim success while persisting nothing. Callers' existing error
// paths revert optimistic state on the throw.
// B-014. See: docs/research/2026-05-feeding-windows-and-partial-eating.md
export async function updateMealIntake(
  eventId: string,
  rating: 'refused' | 'picked' | 'some' | 'most' | 'all' | null,
): Promise<void> {
  const db = getDb();
  // Stamp updated_at (B-055) — see updateMealFood. intake_rating is the
  // clinically load-bearing field, so a cross-device correction must win by
  // real LWW, not the synced-flag proxy.
  const res = await db.runAsync(
    'UPDATE meals SET intake_rating = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL WHERE event_id = ?',
    [rating, new Date().toISOString(), eventId],
  );
  if (res.changes === 0) {
    throw new Error(`No meal row for event ${eventId}`);
  }
}

export interface EventAttachmentRow {
  id: string;
  local_uri: string;
  storage_path: string;
  mime_type: string;
}

// Both reads order newest-first within a sort_order rank — see
// lib/eventAttachmentQueries.ts for why that ordering is the read half of the
// B-105 fix rather than a cosmetic detail.
export async function getEventAttachment(eventId: string): Promise<EventAttachmentRow | null> {
  const db = getDb();
  return db.getFirstAsync<EventAttachmentRow>(EVENT_ATTACHMENT_QUERY, [eventId]);
}

export async function getEventAttachments(eventId: string): Promise<EventAttachmentRow[]> {
  const db = getDb();
  return db.getAllAsync<EventAttachmentRow>(EVENT_ATTACHMENTS_QUERY, [eventId]);
}

export async function deleteEventAttachmentLocal(attachmentId: string): Promise<void> {
  const db = getDb();
  // Read the file path before dropping the row so we can remove the persisted
  // on-device copy too. B-104 moved captures into the document directory (which
  // the system never reclaims), so detaching a photo must delete the file or it
  // leaks — and a "removed" health photo should not linger on disk (Trust &
  // Safety). Best-effort: a hydrated '' or already-missing file is fine. Row is
  // dropped before the file delete; a process kill in between leaves a stray
  // uuid-named file (no clinical impact, no re-query path) — acceptable residual.
  const row = await db.getFirstAsync<{ local_uri: string | null }>(
    'SELECT local_uri FROM event_attachments WHERE id = ?',
    [attachmentId],
  );
  await db.runAsync('DELETE FROM event_attachments WHERE id = ?', [attachmentId]);
  if (row?.local_uri) {
    try {
      const file = new File(row.local_uri);
      if (file.exists) file.delete();
    } catch {
      // File already gone / not a managed path (e.g. content:// URI) — nothing to clean up.
    }
  }
}

export interface PickerFood {
  id: string;
  brand: string;
  product_name: string;
  format: string;
  food_type: string | null;
  photo_path: string | null;
}

// Per-(brand+product) logged-meal history for ONE pet — how many meals of a food
// the pet has logged and when it was last logged. Keyed on case-folded
// brand+product (LOWER), the SAME collapse getLibraryFoods groups library rows
// on, so a single row maps to its stat even though duplicate captures of the same
// package are distinct food_items_cache ids and a meal may reference any of them.
// Powers the Foods-tab per-pet intake annotation (B-004 PR 4).
export interface FoodIntakeStat {
  brand_key: string;   // LOWER(brand) — grouping key, never displayed
  product_key: string; // LOWER(product_name)
  meal_count: number;  // logged, non-deleted meals of this food for the pet (≥1), mixed bowls included
  last_fed_at: string; // MAX(occurred_at) — most recent logged meal, ISO/UTC
  mix_count: number;   // of meal_count: mixed bowls that held this food (Mixed meals, spec §7.4)
}

// The pet's most-recently-eaten distinct foods, newest first — ordered by this
// pet's actual last meal of each food (MAX(occurred_at)), NOT food_items_cache's
// `last_used_at`. The latter is global across all pets in the household and is a
// LOCAL-ONLY column that refreshFoodCache used to reset to NULL on every sync,
// so ordering by it surfaced an essentially arbitrary set. Pass `daysBack` to
// bound the window (the picker's "recent" section); pass `null` for no time
// bound (the FAB quick-log, which re-offers the last few foods regardless of age).
export async function getRecentFoods(
  petId: string,
  daysBack: number | null,
  limit: number,
  bounds?: RecentFoodsBounds,
): Promise<PickerFood[]> {
  const db = getDb();
  // The SQL lives in ./foodQueries so it runs against a real engine in jest; `bounds`
  // is the FAB's fixed day span (CUL-1647), and every other caller omits it.
  const { sql, params } = recentFoodsQuery(petId, daysBack, limit, bounds);
  return db.getAllAsync<PickerFood>(sql, params);
}

// The picker's rotation shelf's plain foods, with when each was last fed (CUL-2090; the
// SQL and its reasons are in ./foodQueries).
export type RotationFood = PickerFood & { last_fed_jd: number };

export async function getRotationFoods(petId: string, daysBack: number, limit: number): Promise<RotationFood[]> {
  const { sql, params } = rotationFoodsQuery(petId, daysBack, limit);
  return getDb().getAllAsync<RotationFood>(sql, params);
}

// ONE food, in the picker's own shape, by id.
//
// The archived filter is `getRecentFoods`' filter, for `getRecentFoods`' reason: both
// are PICKER reads (they offer a food to log next), and an archived food has been taken
// out of the offer set (B-005). The one caller today is the intake door's trial-diet
// fallback (`lib/intakeFirstMeal.ts`) — a trial whose diet the pet has not eaten yet, so
// there is no meal row to reach it through — and a pre-fill is exactly an offer.
export async function getPickerFoodById(id: string): Promise<PickerFood | null> {
  const db = getDb();
  const row = await db.getFirstAsync<PickerFood>(
    `SELECT f.id, f.brand, f.product_name, f.format, f.food_type, f.photo_path
       FROM food_items_cache f
      WHERE f.id = ? AND f.archived_at IS NULL`,
    [id],
  );
  return row ?? null;
}

// Full catalog, deduplicated by brand+product_name, alpha by brand. The query
// (incl. the B-108 MAX(photo_path) photo-dedup) lives in ./foodQueries so it can
// be exercised against an in-memory SQLite in jest without the expo-sqlite stack.
// A library row = a picker row plus the Tier-1 protein disclosure's inputs
// (B-351 slice 4). The three extra columns ride ONLY on the library read, not on
// PickerFood: the picker grid is a moment-of-event surface and deliberately shows
// no protein line there (Principle 1 / the 10-second test), so widening the
// shared type would carry data to a surface that must not render it.
export interface LibraryFood extends PickerFood {
  /** JSON-array text; decode with proteinsFromCacheText. */
  proteins: string | null;
  ingredients_notes: string | null;
  /** Raw JSON text of the ai_extraction_confidence jsonb. */
  ai_extraction_confidence: string | null;
}

export async function getLibraryFoods(): Promise<LibraryFood[]> {
  const db = getDb();
  return db.getAllAsync<LibraryFood>(LIBRARY_FOODS_QUERY);
}

// One archived (removed-from-library) food per restorable archive-unit — the
// backing read for the Foods-tab Archived section (B-005 PR 3). See
// ARCHIVED_FOODS_QUERY for the grouping/mutual-exclusivity rationale. Each row
// carries `archived_ids` (a comma-joined GROUP_CONCAT of every food_items id in
// the unit) + the `archived_at` stamp, which together let the section rebuild the
// exact ArchiveResult restoreFood needs — no re-derivation of the dedup group in
// the UI. This is a library-management read, so the archive filter belongs here;
// history/analytics/report joins stay unfiltered (the B-005 invariant).
export interface ArchivedFood {
  id: string;                // representative id (React key + descriptor; unused by the revert itself)
  brand: string;
  product_name: string;
  format: string;
  food_type: string | null;
  archived_ids: string;      // GROUP_CONCAT(id) — comma-joined ids of every capture in the unit
  archived_at: string;       // MAX(archived_at) — the uniform stamp for the unit
}

export async function getArchivedFoods(): Promise<ArchivedFood[]> {
  const db = getDb();
  return db.getAllAsync<ArchivedFood>(ARCHIVED_FOODS_QUERY);
}

// Logged-meal history per food for one pet — count + most recent — so the Foods
// tab can annotate each library row with the pet's logged history with it. The
// catalog is global (pet-independent); this annotation is per-pet, joining through
// meals (which carry pet_id) and counting only the given pet's non-deleted meals.
// Grouped on case-folded brand+product to match the library row's own collapse
// (getLibraryFoods) and to sum across duplicate-capture ids — like getLibraryFoods
// it is format-blind (two same-brand+product rows of differing `format` pool into
// one annotation), so the count always matches the single row the user sees.
//
// Intake-is-not-preference: these are raw factual counts + recency, NOT a
// preference or wellness read — no "favorite", no "picky", no rate needing
// statistical sign-off (that's PR 5's positive rate-over-N favorites shelf; the
// AI Signal's detector ② owns decline routing). This only states what was logged.
//
// MIXED BOWLS (Mixed meals row 4, CUL-2053; spec §7.4): a mix counts toward each food it
// held, and the note discloses how many ("· 8 in a mix"). This is recency and a count, not
// a rate, so counting the bowl is honest; every rate keeps it out (§5.4). A mix names no
// food (T2), so the SQL below counts single-food meals only, and every bowl is read
// through the one composition read (`lib/mealBowls.ts`), never by its parent's food.
export const PLAIN_INTAKE_STATS_SQL = `SELECT LOWER(f.brand)        AS brand_key,
            LOWER(f.product_name) AS product_key,
            COUNT(*)              AS meal_count,
            MAX(e.occurred_at)    AS last_fed_at
     FROM meals m
     JOIN events e ON e.id = m.event_id
     JOIN food_items_cache f ON f.id = m.food_item_id
     WHERE m.pet_id = ?
       AND e.deleted_at IS NULL
       AND m.component_count IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM meal_components mc WHERE mc.event_id = m.event_id AND mc.deleted_at IS NULL
       )
     GROUP BY LOWER(f.brand), LOWER(f.product_name)`;

/** The meals that may be bowls: a count, or any live component (§3: components win). */
export const MIX_CANDIDATES_SQL = `SELECT m.event_id, e.occurred_at
     FROM meals m
     JOIN events e ON e.id = m.event_id
     WHERE m.pet_id = ?
       AND e.deleted_at IS NULL
       AND (m.component_count IS NOT NULL OR EXISTS (
         SELECT 1 FROM meal_components mc WHERE mc.event_id = m.event_id AND mc.deleted_at IS NULL
       ))`;

/** SQLite's `LOWER()`: ASCII letters only, so a key built here meets the SQL's own key for
 *  a name with a non-ASCII capital ("Éclair"), rather than splitting one food in two. */
function sqliteLower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** The library foods one bowl held, by the library's case-folded brand+product (the key
 *  `indexIntakeStats` and `foodIntakeKey` meet). A component with no cached food row has
 *  no library row to annotate. The ONE rule both the Foods tab's "in a mix" count and food
 *  detail's "In mixed bowls" section read (CUL-2085), so the two always count one set. */
export function mixedBowlFoodKeys(bowl: Pick<AppBowl, 'components'>): Set<string> {
  const keys = new Set<string>();
  for (const c of bowl.components) {
    const key = componentLibraryKey(c);
    if (key !== null) keys.add(key);
  }
  return keys;
}

/** One component's library key (see `mixedBowlFoodKeys`), or null with no cached food row. */
export function componentLibraryKey(c: AppBowl['components'][number]): string | null {
  if (!c.food || c.food.brand === null || c.food.productName === null) return null;
  return `${sqliteLower(c.food.brand)}\u001F${sqliteLower(c.food.productName)}`;
}

/** Folds each bowl into the stats of every food it held, once per bowl per food
 *  (`mixedBowlFoodKeys`). Instants are compared parsed (C-40). EXPORTED for its test. */
export function mergeMixedBowlStats(
  plain: readonly Omit<FoodIntakeStat, 'mix_count'>[],
  bowls: readonly MixedBowlAt[],
): FoodIntakeStat[] {
  const byKey = new Map<string, FoodIntakeStat>();
  for (const s of plain) byKey.set(`${s.brand_key}\u001F${s.product_key}`, { ...s, mix_count: 0 });
  for (const { occurredAt, bowl } of bowls) {
    for (const key of mixedBowlFoodKeys(bowl)) {
      const [brand_key, product_key] = key.split('\u001F');
      const held = byKey.get(key);
      if (!held) {
        byKey.set(key, { brand_key, product_key, meal_count: 1, last_fed_at: occurredAt, mix_count: 1 });
        continue;
      }
      held.meal_count += 1;
      held.mix_count += 1;
      if (Date.parse(occurredAt) > Date.parse(held.last_fed_at)) held.last_fed_at = occurredAt;
    }
  }
  return [...byKey.values()];
}

/** One mixed (or incomplete) bowl with the instant it was fed. */
export interface MixedBowlAt {
  occurredAt: string;
  bowl: AppBowl;
}

/** Every mixed bowl one pet was fed (live meals only), through the one composition read.
 *  Throws on a failed read: an unread bowl is never "no bowls". */
export async function getMixedBowls(
  petId: string,
  db: Pick<ReturnType<typeof getDb>, 'getAllAsync'> = getDb(),
): Promise<MixedBowlAt[]> {
  const candidates = (await db.getAllAsync<{ event_id: string; occurred_at: string }>(MIX_CANDIDATES_SQL, [petId])) ?? [];
  if (candidates.length === 0) return [];
  // Lazy: `lib/mealBowls.ts` imports this module at runtime (this one imports only its type).
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { loadMealBowls } = require('./mealBowls') as typeof import('./mealBowls');
  const bowls = await loadMealBowls(candidates.map((c) => c.event_id), db);
  return candidates.flatMap((c) => {
    const bowl = bowls.get(c.event_id);
    return bowl ? [{ occurredAt: c.occurred_at, bowl }] : [];
  });
}

export async function getFoodIntakeStats(petId: string): Promise<FoodIntakeStat[]> {
  const db = getDb();
  const [plain, bowls] = await Promise.all([
    db.getAllAsync<Omit<FoodIntakeStat, 'mix_count'>>(PLAIN_INTAKE_STATS_SQL, [petId]).then((r) => r ?? []),
    getMixedBowls(petId, db),
  ]);
  return mergeMixedBowlStats(plain, bowls);
}

/**
 * What the sync badge reads — WIDENED PAST `events` BY B-398.
 *
 * This used to count unsynced `events` and nothing else, which made the badge a
 * liar in the exact situations it exists for. A wedged `meals` queue (the diet
 * owner's whole point), a stuck `medication_administrations` queue, a vet
 * document that never uploaded: all reported zero pending, and SyncBanner —
 * which keys on `oldestPendingAt` — stayed silent while three weeks of the
 * household's record sat on one phone. Now every queue in SYNC_QUEUES is counted,
 * and that set is derived from the schema by the guard test, so a new local queue
 * cannot be added without being counted.
 *
 * `quarantinedCount` is deliberately SEPARATE rather than folded into
 * pendingCount. The two need different copy and different owner action: pending
 * means "waiting for a connection" (the banner's existing line is true), while
 * quarantined means "this will not move until you touch it" — telling that owner
 * to connect to the internet would be a lie of the same family we are removing.
 * Never zero-by-construction: quarantine leaves the row on the device precisely
 * so it can be counted here and surfaced, rather than silently dropped.
 */
export async function getSyncStatus(): Promise<{
  pendingCount: number;
  oldestPendingAt: string | null;
  quarantinedCount: number;
}> {
  const row = await getDb().getFirstAsync<{ count: number; oldest: string | null; quarantined: number }>(
    syncStatusSql(),
  );
  return {
    pendingCount: row?.count ?? 0,
    oldestPendingAt: row?.oldest ?? null,
    quarantinedCount: row?.quarantined ?? 0,
  };
}

/** CUL-2489: the banner's pending and refused counts from ONE statement, so one SQLite snapshot.
 *  Two reads let a drain that re-arms a refused child between them (refused → pending) make both
 *  answer zero while the child is still on this phone (the CUL-2471 hazard `countRecordGaps`
 *  closed for the report). Same two queries as before, joined as derived tables; the banner keeps
 *  the oldest pending time it keys on, which `countRecordGaps` does not carry. */
export function syncStatusSql(): string {
  return (
    'SELECT p.count AS count, p.oldest AS oldest, q.count AS quarantined FROM\n' +
    `(${pendingStatusSql()}) AS p,\n(${quarantineCountSql()}) AS q`
  );
}

/** Q14 (CUL-772) / CUL-2037: rows a Signal rebuild must treat as missing from the server, from
 *  ONE statement (`recordGapsForAskSql`, Ask's): `unsent` a drain will still send, `refused` the
 *  server refused. One read, so a drain re-arming a refused row cannot make both answer no. */
export async function countRecordGaps(): Promise<{ unsent: number; refused: number }> {
  const row = await getDb().getFirstAsync<{ unsent: number; refused: number }>(recordGapsForAskSql());
  return { unsent: row?.unsent ?? 0, refused: row?.refused ?? 0 };
}

export async function getMealForEvent(eventId: string): Promise<{
  food_item_id: string | null;
  food_brand: string | null;
  food_product_name: string | null;
  food_type: string | null;
  food_format: string | null;
  intake_rating: string | null;
} | null> {
  const db = getDb();
  return db.getFirstAsync<{
    food_item_id: string | null;
    food_brand: string | null;
    food_product_name: string | null;
    food_type: string | null;
    food_format: string | null;
    intake_rating: string | null;
  }>(
    `SELECT m.food_item_id, m.intake_rating,
            f.brand AS food_brand, f.product_name AS food_product_name, f.food_type,
            f.format AS food_format
     FROM meals m
     LEFT JOIN food_items_cache f ON f.id = m.food_item_id
     WHERE m.event_id = ?`,
    [eventId],
  );
}

// ── Medication library reads + writes (B-117 PR 3) ───────────────────────────
// The medication twin of PickerFood + getRecentFoods/getLibraryFoods. The drug
// library (medication_items_cache) is the food_items_cache analog: a globally
// shared, pull-refreshed read-through cache with NO `synced` flag — a locally
// added item reaches Supabase via presyncMedicationItems when the first dose
// that references it syncs (lib/sync.ts), not via a queue of its own.

export interface PickerMedication {
  id: string;
  generic_name: string;
  brand_name: string | null;
  strength: string | null;
  form: string | null;
  default_route: string | null;
}

// This pet's most-recently-given distinct drugs, newest first (the picker's
// "Recent" shelf). Mirrors getRecentFoods: pass `daysBack` to bound the window,
// or `null` for no time bound. SQL lives in ./medicationQueries so it can be
// exercised against an in-memory SQLite in jest.
export async function getRecentMedications(
  petId: string,
  daysBack: number | null,
  limit: number,
): Promise<PickerMedication[]> {
  const db = getDb();
  // Params are pushed in the same order their `?` placeholders appear:
  // pet_id, then the optional window cutoff, then the limit.
  const params: (string | number)[] = [petId];
  if (daysBack != null) {
    params.push(new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000).toISOString());
  }
  params.push(limit);
  return db.getAllAsync<PickerMedication>(recentMedicationsQuery(daysBack != null), params);
}

// The full drug library (every medication_items_cache row), alpha by drug then
// brand. Static SQL extracted to ./medicationQueries for the same testability
// reason as getLibraryFoods.
export async function getLibraryMedications(): Promise<PickerMedication[]> {
  const db = getDb();
  return db.getAllAsync<PickerMedication>(LIBRARY_MEDICATIONS_QUERY);
}

// The active regimen a one-tap dose of `medicationItemId` should link to and inherit
// its dose amount from (B-153), or null when the drug has no active regimen (→ the
// dose stays ad-hoc). Reads the LOCALLY-hydrated `medications` table so linking works
// offline, exactly like the dose write itself — never a Supabase round-trip on the
// one-tap path. Thin glue over ACTIVE_REGIMEN_FOR_DRUG_QUERY (most-recently-started
// active regimen wins; one active regimen per drug is the norm). The SQL is unit-
// tested against in-memory SQLite in medicationQueries.test.ts.
export interface ActiveRegimenLink {
  id: string;
  medication_item_id: string | null;
  dose_amount: string | null;
}

export async function getActiveRegimenForDrug(
  petId: string,
  medicationItemId: string,
): Promise<ActiveRegimenLink | null> {
  const db = getDb();
  const row = await db.getFirstAsync<ActiveRegimenLink>(
    ACTIVE_REGIMEN_FOR_DRUG_QUERY,
    [petId, medicationItemId],
  );
  return row ?? null;
}

// The library items this pet has a running course of (CUL-1908 P7, the dose step's
// "{Pet}'s courses" shelf). Local, so it works offline like the dose write it orders for.
export async function getActiveCourseItemIds(petId: string): Promise<string[]> {
  const db = getDb();
  const rows = await db.getAllAsync<{ medication_item_id: string }>(ACTIVE_COURSE_ITEM_IDS_QUERY, [petId]);
  return rows.map((r) => r.medication_item_id);
}

// When an event happened, as stored (ISO UTC), or null for an unknown id. The dose step
// names the meal it rides with by its time (CUL-1908 P8), since two meals of one food on
// one day differ only there.
export async function getEventOccurredAt(eventId: string): Promise<string | null> {
  const db = getDb();
  const row = await db.getFirstAsync<{ occurred_at: string }>('SELECT occurred_at FROM events WHERE id = ?', [eventId]);
  return row?.occurred_at ?? null;
}

// NOTE: the text-first addMedicationItem() helper (B-117 PR 3) was retired in
// PR 5 along with AddMedicationModal. Adding a drug now goes through
// app/medication-capture.tsx (photo-first, with an inline manual fallback), which
// writes medication_items_cache (ON CONFLICT DO UPDATE) and the remote
// medication_items row directly — the food-capture pattern — so a separate
// local-only insert helper is no longer needed.

// Set/clear the adherence rating on a logged dose (the completion-card chip edit
// and the PR 8 retroactive edit). Marks the dose unsynced so the next flush
// propagates it. Stamps ISO/UTC updated_at (B-055) so a cross-device correction
// wins by real last-write-wins, not the synced-flag proxy — adherence is the
// clinically load-bearing field, exactly like meals.intake_rating. Throws on a
// zero-row UPDATE (no dose for this event) for the same reason updateMealIntake
// does: SQLite silently affects zero rows, which would let the UI claim success
// while persisting nothing.
export async function updateDoseAdherence(
  eventId: string,
  adherence: 'given' | 'partial' | 'missed' | 'refused' | null,
): Promise<void> {
  const db = getDb();
  const res = await db.runAsync(
    'UPDATE medication_administrations SET adherence = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL WHERE event_id = ?',
    [adherence, new Date().toISOString(), eventId],
  );
  if (res.changes === 0) {
    throw new Error(`No medication_administration row for event ${eventId}`);
  }
}

// B-156 Slice B (PR A3) — set/clear the dose vehicle (how_given). The descriptive
// twin of updateDoseAdherence: same updated_at + synced=0 LWW write so a vehicle
// edit propagates, and the same throw-on-zero-row guard (SQLite silently affects
// zero rows, which would let the card/detail screen claim success while persisting
// nothing). NULL is a first-class value here — clearing the vehicle is a real edit
// (the owner tapping the active chip), never coerced to a default.
export async function updateDoseHowGiven(
  eventId: string,
  howGiven: DoseVehicle | null,
): Promise<void> {
  const db = getDb();
  const res = await db.runAsync(
    'UPDATE medication_administrations SET how_given = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL WHERE event_id = ?',
    [howGiven, new Date().toISOString(), eventId],
  );
  if (res.changes === 0) {
    throw new Error(`No medication_administration row for event ${eventId}`);
  }
}

// The medication analog of getMealForEvent — the dose child + its drug-library
// display fields, for the event-detail screen (B-117 PR 8). NULL when the event has
// no administration row (a non-medication event, or a dose whose child hasn't
// hydrated yet). adherence is the offered-vs-given rating; the drug name comes from
// the medication_items_cache library item (generic primary, brand/strength below).
export async function getDoseForEvent(eventId: string): Promise<{
  medication_item_id: string | null;
  medication_id: string | null;
  adherence: string | null;
  dose_amount: string | null;
  how_given: string | null;
  drug_generic_name: string | null;
  drug_brand_name: string | null;
  drug_strength: string | null;
} | null> {
  const db = getDb();
  return db.getFirstAsync<{
    medication_item_id: string | null;
    medication_id: string | null;
    adherence: string | null;
    dose_amount: string | null;
    how_given: string | null;
    drug_generic_name: string | null;
    drug_brand_name: string | null;
    drug_strength: string | null;
  }>(
    `SELECT ma.medication_item_id, ma.medication_id, ma.adherence, ma.dose_amount, ma.how_given,
            mi.generic_name AS drug_generic_name, mi.brand_name AS drug_brand_name,
            mi.strength AS drug_strength
     FROM medication_administrations ma
     LEFT JOIN medication_items_cache mi ON mi.id = ma.medication_item_id
     WHERE ma.event_id = ?`,
    [eventId],
  );
}

// B-135 (§6.4) — is this dose part of a same-drug pair logged too close together?
// CUL-572 widened both halves. WHICH doses: the focal dose's own library item AND its
// course, plus every item and course whose drug name matches by case and spacing
// (doseGroup) — so a typed-in course, which has no library item, can pair at last. WHICH
// answers: Given, Some of it and unanswered on both sides (doseMayHaveGoneIn). The focal
// dose's item and course are read off its OWN row by eventId, never trusted from the
// caller, so every door groups the same way whatever it passed (a caller's
// `medicationItemId` is only the fallback for a row that is not on this device).
// The window is the widest that HALF of any candidate schedule gives, clamped by
// doubleDoseWindowHours, and never narrower than B-135's (see the candidate build). Returns "no conflict" cheaply when the dose cannot have
// gone in or has nothing to group on. The load-bearing logic (window, match, group) is
// unit-tested in lib/medications.ts; the grouping SQL runs on real SQLite in
// lib/doubleDoseFlag.test.ts.
export async function getDoubleDoseFlag(params: {
  eventId: string;
  petId: string;
  medicationItemId: string | null;
  occurredAt: string;
  adherence: string | null;
}): Promise<DoubleDoseResult> {
  const NONE: DoubleDoseResult = { conflict: false, otherEventId: null, gapMinutes: null };
  const { eventId, petId, occurredAt, adherence } = params;
  if (!doseMayHaveGoneIn(adherence)) return NONE;
  const focalMs = new Date(occurredAt).getTime();
  if (Number.isNaN(focalMs)) return NONE;

  const db = getDb();
  const focalRow = await db.getFirstAsync<{ medication_item_id: string | null; medication_id: string | null }>(
    `SELECT medication_item_id, medication_id FROM medication_administrations WHERE event_id = ?`,
    [eventId],
  );
  const focalItemId = focalRow?.medication_item_id ?? params.medicationItemId;
  const focalCourseId = focalRow?.medication_id ?? null;
  if (!focalItemId && !focalCourseId) return NONE;

  // Every course of this pet (a pet has a handful) and the local library cache: the name
  // match runs in JS because drugNameKey collapses runs of spaces, which SQLite cannot.
  const courses = await db.getAllAsync<DoseGroupCourse & { doses_per_day: number | null; status: string }>(
    `SELECT id, medication_item_id, drug_name, doses_per_day, status FROM medications WHERE pet_id = ?`,
    [petId],
  );
  const items = await db.getAllAsync<DoseGroupItem>(
    `SELECT id, generic_name, brand_name FROM medication_items_cache`,
  );
  const group = doseGroup({ focalItemId, focalCourseId, courses, items });
  if (!group) return NONE;
  // The caller's item always joins too, as it was B-135's whole group: a row whose item
  // differs from the caller's can only widen the match, never swap it out.
  if (params.medicationItemId && !group.itemIds.includes(params.medicationItemId)) {
    group.itemIds.push(params.medicationItemId);
  }

  // The window is the WIDEST any candidate schedule gives, and never narrower than the
  // window B-135 used (CUL-572, adversarial passes 1 and 2: every cut that derived it
  // from the new, wider group alone found a dense course somewhere in that group and
  // silenced a pair the old check flagged). So B-135's own value always joins: the most
  // recent active course on the CALLER'S library item, else the default (the cap).
  // Then the focal dose's own course, and every active course in the group, can only
  // widen it — a q2h typed course never narrows a gabapentin picker dose's window.
  const candidates: (number | null)[] = [];
  if (params.medicationItemId) {
    const regimen = await db.getFirstAsync<{ doses_per_day: number | null }>(
      `SELECT doses_per_day FROM medications
       WHERE pet_id = ? AND medication_item_id = ? AND status = 'active'
       ORDER BY started_at DESC LIMIT 1`,
      [petId, params.medicationItemId],
    );
    candidates.push(regimen?.doses_per_day ?? null);
  }
  const groupItems = new Set(group.itemIds);
  const groupCourses = new Set(group.courseIds);
  for (const c of courses) {
    const inGroup = groupCourses.has(c.id)
      || (c.medication_item_id !== null && groupItems.has(c.medication_item_id));
    if (c.id === focalCourseId || (inGroup && c.status === 'active')) candidates.push(c.doses_per_day);
  }
  // A typed course whose row is not on this device: nothing to derive a window from.
  if (candidates.length === 0) candidates.push(null);
  const windowHours = Math.max(...candidates.map((dpd) => doubleDoseWindowHours(dpd)));

  // Same-drug doses within ±window of this one (excluding it + soft-deleted) that may have
  // gone in. The SQL bounds are a PREFILTER only — detectDoubleDose applies the
  // authoritative ms-based window below. Buffer the bounds (B-055 class): hydrated rows
  // store occurred_at in offset form (`+00:00`) while these bounds are built with
  // toISOString() (`Z`), so a lexical TEXT compare can drop a dose sitting on the exact
  // boundary second. Widening by a minute guarantees a real in-window dose is never
  // excluded; over-fetching a neighbour or two is harmless (the pure check drops it).
  const windowMs = windowHours * 60 * 60 * 1000;
  const bufferMs = 60 * 1000;
  const since = new Date(focalMs - windowMs - bufferMs).toISOString();
  const until = new Date(focalMs + windowMs + bufferMs).toISOString();
  const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');
  // An empty IN () is a syntax error in SQLite; a never-matching id stands in.
  const itemIds = group.itemIds.length > 0 ? group.itemIds : [''];
  const courseIds = group.courseIds.length > 0 ? group.courseIds : [''];
  const gone = DOSE_ADHERENCES_THAT_MAY_HAVE_GONE_IN;
  const others = await db.getAllAsync<NearbyDose>(
    `SELECT ma.event_id AS eventId, e.occurred_at AS occurredAt, ma.adherence
     FROM medication_administrations ma
     JOIN events e ON e.id = ma.event_id
     WHERE ma.pet_id = ?
       AND (ma.medication_item_id IN (${marks(itemIds.length)})
            OR ma.medication_id IN (${marks(courseIds.length)}))
       AND ma.event_id != ?
       AND (ma.adherence IS NULL OR ma.adherence IN (${marks(gone.length)}))
       AND e.deleted_at IS NULL
       AND e.occurred_at >= ? AND e.occurred_at <= ?`,
    [petId, ...itemIds, ...courseIds, eventId, ...gone, since, until],
  );

  return detectDoubleDose({ focalOccurredAt: occurredAt, focalAdherence: adherence, others, windowHours });
}
