import { currentSignOutEpoch } from './signOutEpoch';

// The entries behind the last gap read, per pet, so a screen whose own check fails still draws the
// warning they raise (CUL-3653). Home and Record each run `useGapWarning` and both stay mounted.
//
// A WARNING GOES ONLY WHEN THE ENTRIES NO LONGER RAISE IT (CUL-3665). So what is kept is the entries,
// never the sentence, and they are kept whether or not that read raised one. Every write that adds,
// moves or deletes an entry says so here (`noteGapEntry`), and the hook asks the detector about them,
// as of now, each time it draws (`gapWarningFrom`, lib/signalWatching.ts). A write that skips this
// leaves a warning standing or missing until the next read that answers.
//
// Entries that raise nothing are drawn as nothing, never as good news. Memory only, and wiped at
// sign-out.

/** The look's event type, the one row that is never coverage: not a log here, nor in `readLogs`. */
export const LOOK_EVENT_TYPE = 'check_in';
/** The one type the gap lane counts (`TIMING_SYMPTOM_TYPE`, held equal by test: importing it here
 *  would pull the readers into every write path). */
export const GAP_SYMPTOM_TYPE = 'vomit';

export interface LoggedAt {
  id: string;
  ms: number;
}

export interface GapEntry extends LoggedAt {
  confidence: 'witnessed' | 'estimated' | 'window' | null;
}

/** What one read saw: the vomits, and every log, vomits included (`loggedHoursSince`). */
export interface GapRows {
  vomits: readonly GapEntry[];
  logs: readonly LoggedAt[];
}

/** Taken when a read STARTS: two screens can be reading the same pet at once. */
export interface GapReadStart {
  order: number;
  epoch: number;
}

export interface KeptGapAnswer {
  order: number;
  rows: GapRows;
  /** The latest read that found no warning: no sentence from a read asked before it may stand. */
  noneOrder: number;
}

/** Whose entry it is and of what type. Without it, an entry no read has seen cannot be added. */
export interface LoggedAs {
  petId: string;
  type: string;
}

export interface GapEntryNote {
  id: string;
  /** Null: it left the record. */
  occurredAt: string | null;
  as?: LoggedAs;
  /** `nextGapOrder` at the write, where it is noted later: a newer write of the same entry stands. */
  order?: number;
}

interface Written {
  order: number;
  ms: number | null;
  as?: LoggedAs;
  /** The last write that said whose entry it is (an add, or anything a sync brings), or 0. */
  asOrder: number;
}

const kept = new Map<string, KeptGapAnswer>();
/** Every write noted, for a read that began before it and answers after. */
const written = new Map<string, Written>();
const listeners = new Set<() => void>();
let order = 0;

/** The next place in the one order reads and writes share. */
export function nextGapOrder(): number {
  order += 1;
  return order;
}

export function beginGapRead(): GapReadStart {
  return { order: nextGapOrder(), epoch: currentSignOutEpoch() };
}

/** Keep what a read saw. One asked before the answer in hand changes nothing, and one that began
 *  before a sign-out is dropped. */
export function keepGapAnswer(petId: string, rows: GapRows, began: GapReadStart, foundNone = false): void {
  if (began.epoch !== currentSignOutEpoch()) return;
  const was = kept.get(petId);
  if ((was?.order ?? 0) > began.order) return;
  const since = new Map([...written].filter(([, w]) => w.order > began.order));
  const noneOrder = foundNone ? began.order : (was?.noneOrder ?? 0);
  kept.set(petId, { order: began.order, rows: withWrites(rows, petId, since), noneOrder });
  tell();
}

/**
 * An entry was added, left the record (null) or had its time written: call it once that write has
 * LANDED, never inside a transaction that can still roll back. Safe for any event, and a repeat
 * changes nothing. An ADDED entry needs `as`.
 */
export function noteGapEntry(id: string, occurredAt: string | null, as?: LoggedAs): void {
  noteGapEntries([{ id, occurredAt, as }]);
}

/** The same for many at once: one pass over what is kept, and one redraw (a first sync). */
export function noteGapEntries(notes: readonly GapEntryNote[]): void {
  const now = new Map<string, Written>();
  for (const { id, occurredAt, as, order: at = nextGapOrder() } of notes) {
    const ms = occurredAt === null ? null : Date.parse(occurredAt);
    if (ms !== null && !Number.isFinite(ms)) continue;
    const last = written.get(id);
    const w = afterWrite(last, { order: at, ms, as, asOrder: as === undefined ? 0 : at });
    if (w === last) continue;
    written.set(id, w);
    now.set(id, w);
  }
  let changed = false;
  for (const [petId, answer] of kept) {
    const rows = withWrites(answer.rows, petId, now);
    if (rows === answer.rows) continue;
    kept.set(petId, { ...answer, rows });
    changed = true;
  }
  if (changed) tell();
}

/**
 * An entry's state after one more write, which a sync may note after a newer one. An edit made here
 * knows only the time, and saves over an entry another device has deleted: that never brings it back,
 * whichever is noted first.
 */
function afterWrite(last: Written | undefined, w: Written): Written {
  if (last === undefined) return w;
  if (last.ms === null && w.ms !== null && w.as === undefined) return last;
  if (last.order < w.order) return w.as === undefined ? { ...w, as: last.as, asOrder: last.asOrder } : w;
  if (last.asOrder > w.order) return last;
  if (w.ms === null) return { ...last, ms: null };
  return w.as === undefined ? last : { ...last, as: w.as, asOrder: w.asOrder };
}

/** The same rows with these writes made: the same object, and the same lists, where none counts. */
function withWrites(rows: GapRows, petId: string, writes: ReadonlyMap<string, Written>): GapRows {
  const vomits = withWritten<GapEntry>(rows.vomits, writes, petId, (t) => t === GAP_SYMPTOM_TYPE, (e) => ({ ...e, confidence: null }));
  const logs = withWritten<LoggedAt>(rows.logs, writes, petId, (t) => t !== LOOK_EVENT_TYPE, (e) => e);
  return vomits === rows.vomits && logs === rows.logs ? rows : { vomits, logs };
}

function withWritten<T extends LoggedAt>(
  list: readonly T[],
  writes: ReadonlyMap<string, Written>,
  petId: string,
  counts: (type: string) => boolean,
  added: (e: LoggedAt) => T,
): readonly T[] {
  const belongs = (as: LoggedAs) => as.petId === petId && counts(as.type);
  const seen = new Set<string>();
  const next: T[] = [];
  let changed = false;
  for (const e of list) {
    const w = writes.get(e.id);
    if (w === undefined) {
      next.push(e);
      continue;
    }
    seen.add(e.id);
    if (w.ms === null || (w.as !== undefined && !belongs(w.as))) {
      changed = true;
    } else {
      if (w.ms !== e.ms) changed = true;
      next.push(w.ms === e.ms ? e : { ...e, ms: w.ms });
    }
  }
  for (const [id, { ms, as }] of writes) {
    if (seen.has(id) || ms === null || as === undefined || !belongs(as)) continue;
    changed = true;
    next.push(added({ id, ms }));
  }
  return changed ? next : list;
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
  written.clear();
  tell();
}

function tell(): void {
  listeners.forEach((heard) => heard());
}
