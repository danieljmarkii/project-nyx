import { currentSignOutEpoch } from './signOutEpoch';

// The gap warning any screen last found, per pet, so a screen whose own check fails still draws it
// (CUL-3653). Home and Record each run `useGapWarning` and both stay mounted.
//
// WHAT IS KEPT IS THE ENTRIES, never the sentence: `keptGapText` (lib/signalWatching.ts) asks them
// again each time they are drawn. So the warning goes when its days do, and a vomit deleted or moved
// since (`noteGapEntry`) changes what it says or ends it. Only the vomits it was built from are
// followed: a new log, or a meal deleted or moved, waits for the next read that answers.
//
// A read that answered with no warning is kept as that alone: it takes an earlier warning down, and
// nothing may read it as calm. Memory only, and wiped at sign-out.

export interface GapEntry {
  id: string;
  ms: number;
  confidence: 'witnessed' | 'estimated' | 'window' | null;
}

/** What one read saw: the vomits, and every log's instant (`loggedHoursSince`). */
export interface GapRows {
  vomits: readonly GapEntry[];
  loggedMs: readonly number[];
}

/** Taken when a read STARTS: two screens can be reading the same pet at once. */
export interface GapReadStart {
  order: number;
  epoch: number;
  atMs: number;
}

export interface KeptGapAnswer {
  order: number;
  /** When it was asked, or the time a vomit was since moved to where that is later: before it the
   *  rows would read that vomit as still to come. */
  atMs: number;
  /** Null when that read found no warning. */
  rows: GapRows | null;
  /** The latest read that found none: no warning asked for before it may be drawn again. */
  noneOrder: number;
}

const kept = new Map<string, KeptGapAnswer>();
/** Vomits deleted (null) or written since, for a read that began before the write and answers after. */
const moved = new Map<string, { order: number; ms: number | null }>();
const listeners = new Set<() => void>();
let order = 0;

export function beginGapRead(): GapReadStart {
  order += 1;
  return { order, epoch: currentSignOutEpoch(), atMs: Date.now() };
}

/** Keep what a read answered. One asked before the answer in hand changes nothing, and one that
 *  began before a sign-out is dropped. */
export function keepGapAnswer(petId: string, rows: GapRows | null, began: GapReadStart): void {
  if (began.epoch !== currentSignOutEpoch()) return;
  if ((kept.get(petId)?.order ?? 0) > began.order) return;
  let now = rows;
  let atMs = began.atMs;
  if (now !== null) {
    for (const [id, m] of moved) {
      if (m.order <= began.order) continue;
      const next = withEntry(now, id, m.ms);
      if (next !== now) atMs = Math.max(atMs, m.ms ?? 0);
      now = next;
    }
  }
  const noneOrder = rows === null ? began.order : (kept.get(petId)?.noneOrder ?? 0);
  kept.set(petId, { order: began.order, atMs, rows: now, noneOrder });
  tell();
}

/**
 * A vomit left the record (null) or its time was written: call it once that write has LANDED, never
 * inside a transaction that can still roll back. Safe for any event: one no kept warning was built
 * from, or one whose time did not change, moves nothing.
 */
export function noteGapEntry(eventId: string, occurredAt: string | null): void {
  const at = occurredAt === null ? null : Date.parse(occurredAt);
  if (at !== null && !Number.isFinite(at)) return;
  order += 1;
  moved.set(eventId, { order, ms: at });
  let changed = false;
  for (const [petId, answer] of kept) {
    if (answer.rows === null) continue;
    const rows = withEntry(answer.rows, eventId, at);
    if (rows === answer.rows) continue;
    kept.set(petId, { ...answer, rows, atMs: Math.max(answer.atMs, at ?? 0) });
    changed = true;
  }
  if (changed) tell();
}

/** The same rows with one vomit gone or moved. It is a log too, so its cut on the logged clock goes
 *  with it. */
function withEntry(rows: GapRows, id: string, ms: number | null): GapRows {
  const was = rows.vomits.find((v) => v.id === id);
  if (was === undefined || was.ms === ms) return rows;
  const cut = rows.loggedMs.indexOf(was.ms);
  const loggedMs = rows.loggedMs.filter((_, i) => i !== cut);
  return ms === null
    ? { vomits: rows.vomits.filter((v) => v !== was), loggedMs }
    : { vomits: rows.vomits.map((v) => (v === was ? { ...v, ms } : v)), loggedMs: [...loggedMs, ms] };
}

export function keptGapAnswer(petId: string): KeptGapAnswer | undefined {
  return kept.get(petId);
}

export function onGapAnswerKept(heard: () => void): () => void {
  listeners.add(heard);
  return () => listeners.delete(heard);
}

/** Sign-out (`wipeLocalSession`): these are the signing-out account's entries. */
export function clearGapWarnings(): void {
  kept.clear();
  moved.clear();
  tell();
}

function tell(): void {
  listeners.forEach((heard) => heard());
}
