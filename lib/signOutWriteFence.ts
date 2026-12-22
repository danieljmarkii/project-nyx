// The sign-out write fence (CUL-2956). No imports, so the storage writers and the session
// teardown can both read it without pulling the database or the Supabase client in.
//
// THE GAP IT CLOSES. The wipe in lib/db.ts holds a transaction that starts while it runs and
// releases it when the wipe has finished (CUL-2953's seal). That keeps the wipe's deletes
// durable, but the held write then lands AFTER the wipe's last read-back: an owner tapping
// Save in the last moment left that row, and the photo it copied, on a phone that had
// "signed out" (rls-privacy-reviewer, instance 4 of CUL-2953's class). A plain statement
// issued after the last read-back lands the same way, unheld.
//
// THE FENCE. `wipeLocalSession` raises it before its first await and lowers it as its last
// step. While it is up, the connection's two write entry points (`runAsync`,
// `withTransactionAsync`) refuse every call and write nothing, and the file writers in
// lib/storage.ts copy nothing. A call refused here is one that started after the sign-out
// began, so what it would have written belongs to the account that is leaving.
//
// WHY THE WIPE IS NOT FENCED OUT WITH IT. The wipe deletes and reads back through
// `execAsync`, `getAllAsync` and `getFirstAsync`, which this fence does not wrap. A change to
// the wipe that moves a delete onto `runAsync` would be refused here and fail open, so
// `signOutWriteFence.test.ts` runs the REAL wipe with the fence up and asserts it still
// empties every table.
//
// WHY IT WRAPS THE CONNECTION FROM HERE. The writers all reach SQLite through the one
// connection `getDb()` returns, so the connection is the one place no writer can miss. Its
// natural home is beside the seal in lib/db.ts; it lives here because that file was held by
// another session when this shipped (CUL-2956's plan names the follow-up).
//
// THE BLIND SPOT, stated so it does not read as coverage: the fence is down once the
// sign-out has finished. A write that STARTS after that and before the next sign-in (a
// screen still mounted under the auth route) is not refused here.

/** A write refused because a sign-out is under way. Carries no row and no path. */
export class SignOutWriteRefusedError extends Error {
  constructor() {
    super('write refused: a sign-out is under way');
    this.name = 'SignOutWriteRefusedError';
  }
}

// A depth, not a flag: two teardowns can overlap (the recovery reconcile and SIGNED_OUT both
// run one), and the first to finish must not lower the fence under the second.
let depth = 0;

/** Raised by `wipeLocalSession` before its first await. */
export function raiseSignOutWriteFence(): void {
  depth++;
}

/** Lowered by `wipeLocalSession` as its last step. Never below zero. */
export function lowerSignOutWriteFence(): void {
  depth = Math.max(0, depth - 1);
}

export function isSignOutWriteFenceUp(): boolean {
  return depth > 0;
}

/** The two write entry points of an expo-sqlite connection, as far as the fence needs them. */
export interface FenceableConnection {
  runAsync?: (...args: never[]) => Promise<unknown>;
  withTransactionAsync?: (task: () => Promise<void>) => Promise<void>;
}

const fenced = new WeakSet<object>();

/**
 * Wraps the connection's write entry points so a call made while the fence is up rejects with
 * `SignOutWriteRefusedError` and reaches the engine not at all. Idempotent per connection. The
 * check runs at CALL time, ahead of the seal's own hold, so a transaction that would have
 * waited for the wipe and committed after it is refused instead. One called BEFORE the fence
 * went up, still waiting its turn when the wipe begins, is refused by the queue in lib/db.ts.
 */
export function fenceConnection(connection: FenceableConnection): void {
  if (fenced.has(connection)) return;
  fenced.add(connection);
  const { runAsync, withTransactionAsync } = connection;
  if (typeof runAsync === 'function') {
    const run = runAsync.bind(connection);
    connection.runAsync = (...args: never[]) =>
      isSignOutWriteFenceUp() ? Promise.reject(new SignOutWriteRefusedError()) : run(...args);
  }
  if (typeof withTransactionAsync === 'function') {
    const transact = withTransactionAsync.bind(connection);
    connection.withTransactionAsync = (task: () => Promise<void>) =>
      isSignOutWriteFenceUp() ? Promise.reject(new SignOutWriteRefusedError()) : transact(task);
  }
}
