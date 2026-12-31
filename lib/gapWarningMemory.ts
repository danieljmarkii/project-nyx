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

interface Written {
  order: number;
  ms: number | null;
  as?: LoggedAs;
}

/** What a read saw, and the same with every write since, worked out when asked for. */
interface Kept {
  read: KeptGapAnswer;
  now: KeptGapAnswer;
  version: number;
}

const kept = new Map<string, Kept>();
/** The last write noted of each entry. A read asked before it has not seen it. */
const written = new Map<string, Written>();
const listeners = new Set<() => void>();
let order = 0;
let version = 0;

export function beginGapRead(): GapReadStart {
  order += 1;
  return { order, epoch: currentSignOutEpoch() };
}

/** Keep what a read saw. One asked before the answer in hand changes nothing, and one that began
 *  before a sign-out is dropped. */
export function keepGapAnswer(petId: string, rows: GapRows, began: GapReadStart, foundNone = false): void {
  if (began.epoch !== currentSignOutEpoch()) return;
  const was = kept.get(petId)?.read;
  if ((was?.order ?? 0) > began.order) return;
  const read = { order: began.order, rows, noneOrder: foundNone ? began.order : (was?.noneOrder ?? 0) };
  kept.set(petId, { read, now: read, version: -1 });
  tell();
}

/**
 * An entry was added, left the record (null) or had its time written: call it as soon as that write has
 * LANDED, never inside a transaction that can still roll back, and never saved up for later: an edit
 * noted in between would read as the older one. Safe for any event, and a repeat changes nothing. An
 * ADDED entry needs `as`. `redraw: 'soon'` is for a run of them (a sync): what is kept is right at once,
 * and the screens are told on the first and then at most every `REDRAW_MS`.
 */
export function noteGapEntry(id: string, occurredAt: string | null, as?: LoggedAs, redraw: 'now' | 'soon' = 'now'): void {
  const ms = occurredAt === null ? null : Date.parse(occurredAt);
  if (ms !== null && !Number.isFinite(ms)) return;
  const last = written.get(id);
  // An edit saved over an entry another device deleted leaves it deleted. Only a write that says whose
  // entry it is (a sync) brings one back.
  if (last?.ms === null && ms !== null && as === undefined) return;
  order += 1;
  version += 1;
  written.set(id, { order, ms, as: as ?? last?.as });
  if (redraw === 'soon') {
    tellSoon();
    return;
  }
  const before = [...kept].map(([petId, k]) => [petId, k.now] as const);
  if (before.some(([petId, was]) => keptGapAnswer(petId) !== was)) tell();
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

/** The same object until something it holds has changed. */
export function keptGapAnswer(petId: string): KeptGapAnswer | undefined {
  const k = kept.get(petId);
  if (k !== undefined && k.version !== version) {
    k.version = version;
    const rows = withWrites(k.read.rows, petId, new Map([...written].filter(([, w]) => w.order > k.read.order)));
    if (!sameRows(rows, k.now.rows)) k.now = { ...k.read, rows };
  }
  return k?.now;
}

function sameRows(a: GapRows, b: GapRows): boolean {
  const same = (x: readonly LoggedAt[], y: readonly LoggedAt[]) =>
    x === y || (x.length === y.length && x.every((e, i) => e.id === y[i].id && e.ms === y[i].ms));
  return same(a.vomits, b.vomits) && same(a.logs, b.logs);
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

const REDRAW_MS = 250;
let resting = false;
let owed = false;

function tellSoon(): void {
  owed = true;
  if (resting) return;
  owed = false;
  resting = true;
  setTimeout(() => {
    resting = false;
    if (owed) tellSoon();
  }, REDRAW_MS);
  tell();
}
