// Single owner of the weight-check write side-effects (B-186 PR 2) — the weight
// analog of lib/meals.ts (insertMeal) and lib/medicationDose.ts. Kept OUT of
// lib/db.ts for the same reason those are: it imports from lib/sync.ts (the
// push), and lib/db.ts must stay sync-free to avoid a db↔sync import cycle.
//
// A weight check is the meal/dose pattern exactly: a parent `events` row
// (event_type='weight_check') + a 1:1 `weight_checks` child carrying the
// measured value (migration 024). This helper owns both local writes and the
// fire-and-forget push so any future entry point physically cannot write one
// without the other.
//
// NOT fired here (deliberately): the AI-Signal regen. Like a medication dose, a
// weight reading has no Signal consumer yet (Trend zone = symptoms; the engine
// has no weight lane). Firing a regen would recompute an identical signal and
// falsely imply weight→signal wiring exists. When a weight lane is built, add
// triggerSignalRegenDebounced(petId) here.
//
// CLINICAL GUARDRAIL inherited by every consumer (carried from migration 024): a
// weight TREND must never reassure. A stable or rising weight is NOT wellness (a
// rising line can be fluid/edema); weight LOSS is the danger signal. Nothing in
// this file renders a verdict — it only stores the number — but the rule travels
// with the data so the trend/report surfaces (PR 3+) honour it.

import { noteGapEntry } from './gapWarningMemory';
import { getDb } from './db';
import { supabase } from './supabase';
import { syncPendingEvents, syncPendingWeightChecks } from './sync';
import { formatTime, localDayIndex, uuid } from './utils';
import { COUNTED_WEIGH_IN_SQL, LATEST_WEIGHING_QUERY, LATEST_WEIGHT_KG_QUERY, NEWEST_WEIGH_IN_FIRST_SQL } from './weightQueries';
import { collapseWeighIns, compareWeighIns } from './weightStory';
import { usePetStore } from '../store/petStore';
import { kgToLbs, kgToLbsNum, lbsToKg, parseTypedLbs } from './weightUnits';

// ── Unit conversion ─────────────────────────────────────────────────────────
// The three converters live in `lib/weightUnits.ts`, a module with no imports, so a
// pure pipeline (the shared day row's `lib/spineNode.ts`, History v2 HV-6) can name a
// weight without pulling this file's database, sync and Supabase imports along.
// Re-exported here so every existing import keeps working.
export { kgToLbs, kgToLbsNum, lbsToKg };

// Largest plausible pet weight, in pounds. A guard against a fat-fingered entry
// ("9999") — not a clinical limit. Two reasons it matters: (1) it stops an absurd
// value from polluting the trend line, and (2) it keeps the local write from
// out-running the server: weight_checks.weight_kg is NUMERIC(5,2) (max 999.99 kg
// ≈ 2204 lb), so a value above that would write locally, then 23514 on the
// upsert and sit in the sync queue forever (synced=0) with nothing surfaced to
// the owner. 500 lb clears any domestic species (the heaviest dogs reach ~120 kg
// ≈ 265 lb) while staying well under the column's ceiling.
export const MAX_WEIGHT_LBS = 500;

// Parse a free-text lbs input into a stored kg value, or null if it isn't a
// usable weight. A weight check is the ONE event where the value IS the entry
// (Principle 1's confirm-don't-enter can't apply — there's no value to confirm),
// so the number is mandatory and must be real: reject empty, non-numeric, zero,
// negative, or implausibly-large input rather than storing a value that would
// corrupt a trend line or wedge the sync queue (the DB CHECK (weight_kg > 0) +
// NUMERIC(5,2) range are the server backstops; this is the client gate that keeps
// the Log button honest). Returns kg, ready for the write.
//
// The zero guard is on the CONVERTED value, not only the input, and both checks
// are load-bearing (CUL-698). `lbsToKg` rounds to 2 dp, so a positive pound value
// small enough to round to 0 kg — 0.01 lb — cleared an input-side `lbs <= 0` as a
// POUND while reaching the write as a ZERO KILOGRAM — the value this gate exists
// to refuse: it enters `computeWeightTrend` as a real point,
// `weight_checks.CHECK (weight_kg > 0)` (migration 024) refuses the child row on
// every sync cycle forever, and `pets.weight_kg` — which carries no such CHECK —
// renders `0 lbs` on the Profile chip. Guard the number you are about to store,
// not the string it came from; the input check stays because it is what rejects
// unreadable text and the fat-fingered `9999` before any conversion happens.
//
// Scope, so this is not read as more than it is: calling this function is what
// protects a path, and every path that writes a WEIGH-IN does (`lib/weightLog.ts` for
// the value and the Log button alike, `app/edit-event.tsx`), and so does Edit profile's
// check on an edited weight (`isEditedWeightInvalid`, CUL-1286).
// A future writer of either column inherits nothing by being nearby; it inherits
// this only by calling it.
export function parseWeightLbsToKg(input: string): number | null {
  const lbs = parseTypedLbs(input);
  if (lbs == null || lbs <= 0 || lbs > MAX_WEIGHT_LBS) return null;
  const kg = lbsToKg(lbs);
  return kg > 0 ? kg : null;
}

export interface InsertWeightCheckParams {
  petId: string;
  // The measured weight in KILOGRAMS (already converted from the owner's lbs
  // input via parseWeightLbsToKg). Must be > 0 — the caller validates before
  // calling; the DB CHECK is the backstop.
  weightKg: number;
  // When the pet was weighed. Defaults to now() on the one-tap path, but a
  // back-dated reading (e.g. a number from a recent vet visit) is supported via
  // the time picker — occurred_at lives on the parent event, like every event.
  occurredAt: Date;
  // Provenance of occurredAt for the audit trail ('now' = auto-stamped, 'manual'
  // = the owner touched the time picker). EXIF never applies — a weight isn't a
  // photo — but the column is shared with the other paths, so keep the union.
  occurredAtSource: 'manual' | 'exif' | 'now';
  // Optional owner note. Written to the parent events.notes (where it renders),
  // not the weight_checks child — see the INSERT comment below.
  notes?: string | null;
}

export interface InsertWeightCheckResult {
  eventId: string;
  weightCheckId: string;
  // ISO occurred_at written to the event row — use for prependEvent so the store
  // mirrors the DB exactly.
  occurredAtIso: string;
  // ISO created_at/updated_at written to both rows.
  now: string;
}

// Write a weight check (its parent event + the weight_checks child) and push it
// to Supabase. Throws if a local write fails so the caller's guard can react;
// the sync push is fire-and-forget and never blocks or throws into the caller.
export async function insertWeightCheck(
  params: InsertWeightCheckParams,
): Promise<InsertWeightCheckResult> {
  const { petId, weightKg, occurredAt, occurredAtSource, notes = null } = params;
  const db = getDb();
  const now = new Date().toISOString();
  const occurredAtIso = occurredAt.toISOString();
  const eventId = uuid();
  const weightCheckId = uuid();

  // Both rows in ONE transaction so the check is atomic: a weight check is an
  // event + its 1:1 child, and a half-write (event lands, child INSERT throws)
  // would sync an orphaned event_type='weight_check' row with no value — a
  // silently-dirty server state. withTransactionAsync rolls both back on any
  // throw (the same tightening insertMedicationDose applies to a dose).
  await db.withTransactionAsync(async () => {
    // Event row. A weight check is inherently witnessed — you read the scale — so
    // confidence is always 'witnessed' with no window bounds (the B-010 "found"
    // path never applies, exactly like a meal/dose). The owner's optional note
    // lands on the EVENT (events.notes), not the child: that's where every
    // existing reader (History row, event-detail screen) already shows a note, so
    // the note renders today with zero special-casing. weight_checks.notes stays
    // NULL — it's a forward-compatible column for a future per-reading annotation,
    // not the owner's free-text note here.
    await db.runAsync(
      `INSERT INTO events
         (id, pet_id, event_type, occurred_at, severity, notes, source, occurred_at_source,
          occurred_at_confidence, occurred_at_earliest, occurred_at_latest,
          created_at, updated_at, synced)
       VALUES (?, ?, 'weight_check', ?, NULL, ?, 'manual', ?, 'witnessed', NULL, NULL, ?, ?, 0)`,
      [eventId, petId, occurredAtIso, notes, occurredAtSource, now, now],
    );

    // Weight child. The log weigh-in is a home-scale reading by its entry path
    // (EN-8 spec WG-2, migration 081); stated here rather than left to the local
    // default, which is 'legacy' and means "labelled by rule, not by the writer".
    // The owner corrects it after the save (PR-37), never at the scale.
    // updated_at is stamped ISO (not SQLite's local-time
    // datetime()) so cross-device last-write-wins compares correctly (B-055).
    await db.runAsync(
      `INSERT INTO weight_checks
         (id, event_id, pet_id, weight_kg, notes, source, source_basis, created_at, updated_at, synced)
       VALUES (?, ?, ?, ?, NULL, 'home_scale', 'entry', ?, ?, 0)`,
      [weightCheckId, eventId, petId, weightKg, now, now],
    );
  });
  // CUL-3665: the kept gap warning follows a new entry, so a failed check does not miss it.
  noteGapEntry(eventId, occurredAtIso, { petId, type: 'weight_check' });

  // Push immediately: events before weight_checks (the child FK→events.id), so
  // the reading reaches Supabase without waiting for the next foreground.
  // Fire-and-forget. CUL-3197 — the reading is committed above, so a synchronous throw
  // here is caught: a rejection would read to the caller as "nothing saved" and the
  // owner's retry would write the reading twice.
  try {
    syncPendingEvents()
      .then(() => syncPendingWeightChecks())
      .catch((e) => console.error('[insertWeightCheck] sync push failed:', e));
  } catch (e) {
    console.error('[insertWeightCheck] saved, but the sync push failed to start:', e);
  }

  return { eventId, weightCheckId, occurredAtIso, now };
}

// The most-recent weight reading for a pet, in kg, or null if none — read from
// the local mirror (joins weight_checks→events for occurred_at + the soft-delete
// filter, since deletedness lives on the parent event). Used to keep the
// pets.weight_kg snapshot pointed at the latest reading: ordering by occurred_at
// (not insertion order) means a back-dated entry never wrongly overwrites a newer
// reading's snapshot.
export async function getLatestWeightKg(petId: string): Promise<number | null> {
  return (await latestReading(petId))?.weight_kg ?? null;
}

function latestReading(petId: string): Promise<{ event_id: string; weight_kg: number } | null> {
  return getDb().getFirstAsync<{ event_id: string; weight_kg: number }>(LATEST_WEIGHT_KG_QUERY, [petId]);
}

/** Is this weigh-in the pet's latest? The only kind that may replace a typed profile weight. */
export async function isLatestWeighIn(petId: string, eventId: string): Promise<boolean> {
  return (await latestReading(petId))?.event_id === eventId;
}

// The latest reading with the day it was taken, null when the pet was never weighed, or
// undefined when there is a latest weigh-in whose value this phone does not hold yet (the
// log form's hint, below, then says nothing).
export async function getLatestWeighing(
  petId: string,
): Promise<{ weightKg: number; occurredAt: string } | null | undefined> {
  const db = getDb();
  const row = await db.getFirstAsync<{ weight_kg: number | null; occurred_at: string }>(LATEST_WEIGHING_QUERY, [petId]);
  if (!row) return null;
  return row.weight_kg == null ? undefined : { weightKg: row.weight_kg, occurredAt: row.occurred_at };
}

// The line under the weight log's empty field (weight log spec §2.2, CUL-3351). The field
// used to open with the last number in it, so saving it untouched recorded a weight nobody
// took; the number is now said beside the field, with where it came from, never in it.
//
// `last` keeps "not known" apart from "never weighed" (C-12): `undefined` is a read that has
// not answered or could not, and says nothing, so this never claims a first weigh-in, or
// calls a number the profile's, over a record it has not seen. `null` is a read that
// answered with no reading.
//
// A profile weight that is not a weight (0 or less, which EditPetModal still accepts,
// CUL-765) is not offered as one.
export function weightHint(input: {
  petName: string;
  last: { weightKg: number; occurredAt: string } | null | undefined;
  profileKg: number | null | undefined;
}): string | null {
  const { petName, last, profileKg } = input;
  if (last === undefined) return null;
  if (last) return `Last: ${kgToLbs(last.weightKg)} lb on ${formatWeightDate(last.occurredAt)}`;
  if (profileKg != null && profileKg > 0) return `From ${petName}’s profile: ${kgToLbs(profileKg)} lb`;
  return `${petName}’s first weigh-in`;
}

// The line that takes the hint's place when the typed number is a long way from the last
// weigh-in: over one and a half times it, or under two thirds of it (weight log spec §2.2,
// LT-5, CUL-3352). It asks for a check and never stops a save.
//
// A low number may be the start of a longer one: the "8" of "80.5" is a tenth of the last
// reading for one keystroke. So a low one waits until it holds a decimal digit, or until the
// typing has paused (`settled`, the caller's clock). A high one is already wrong as typed.
//
// Null for a number the save would refuse: "log it if it's right" beside a button that is off
// would not be true. Read against the last WEIGH-IN only, never a weight typed at setup.
export function weightFarOffLine(input: {
  typed: string;
  last: { weightKg: number; occurredAt: string } | null | undefined;
  settled: boolean;
}): string | null {
  const { typed, last, settled } = input;
  if (!last || parseWeightLbsToKg(typed) == null) return null;
  const lbs = parseTypedLbs(typed);
  if (lbs == null) return null;
  const lastLbs = kgToLbsNum(last.weightKg);
  const high = lbs * 2 > lastLbs * 3;
  const low = lbs * 3 < lastLbs * 2 && (settled || /[.,]\d/.test(typed));
  if (!high && !low) return null;
  return `That’s a long way from ${kgToLbs(last.weightKg)} lb on ${formatWeightDate(last.occurredAt)}. `
    + 'Check the number, or log it if it’s right.';
}

// "today, 9:41 PM" · "yesterday, 7:02 AM" · "Nov 14, 10:30 AM", on LOCAL days. The day
// matters here more than on other logs: a weight is often written down well after the scale.
export function weighInWhen(at: Date, now: Date = new Date()): string {
  const days = localDayIndex(now.getTime()) - localDayIndex(at.getTime());
  const day = days === 0 ? 'today' : days === 1 ? 'yesterday' : formatWeightDate(at.toISOString());
  return `${day}, ${formatTime(at)}`;
}

/**
 * Where a weigh-in lands in its minute, so the entry made last is the later reading there. The
 * picker sets minutes and no surface shows a second, so one minute is one instant to the owner,
 * and of two readings under a minute apart only the one entered last counts.
 *
 * It goes a second past the last reading entered before it, never past one entered after it and
 * never into the next minute: with no whole second to take, it ties the earlier-entered one and
 * `created_at` decides (`compareWeighIns`). A SECOND, not a millisecond: once synced the two read `…:00+00:00` and
 * `…:00.001+00:00`, and a build already installed sorts that text, dot first (CUL-3352, pass 2).
 */
function placeInMinute(at: Date, enteredBefore: number[], enteredAfter: number[]): Date {
  const minute = Math.floor(at.getTime() / 60_000);
  const inMinute = (ms: number) => Math.floor(ms / 60_000) === minute;
  const limit = Math.min(...enteredAfter.filter(inMinute), Infinity);
  const from = Math.min(at.getTime(), limit);
  const last = Math.max(...enteredBefore.filter((ms) => inMinute(ms) && ms >= from), -Infinity);
  if (last === -Infinity) return new Date(from);
  const next = last + 1000;
  return new Date(next < limit && inMinute(next) ? next : last);
}

/**
 * The instant to store a NEW weigh-in at: `at`, or a second past any reading this pet already
 * has from there to the end of that minute. *At the vet* gives every weight of a visit the
 * booking's one instant, and a tie has no "later": the report kept the first entry and dropped
 * the correction, so a 16% loss read as 1% (adversarial pass, CUL-3352). The whole minute, not
 * the one instant: after an undo the instant is free again while the wrong weight sits a second
 * past it (CUL-3378).
 */
export async function freeWeighInInstant(petId: string, at: Date): Promise<Date> {
  const rows = await getDb().getAllAsync<{ occurred_at: string }>(
    `SELECT occurred_at FROM events WHERE pet_id = ? AND event_type = 'weight_check' AND deleted_at IS NULL`,
    [petId],
  );
  // Parsed, never matched as text (C-40).
  return placeInMinute(at, (rows ?? []).map((r) => new Date(r.occurred_at).getTime()), []);
}

/**
 * The same for a weigh-in whose time is being EDITED (CUL-3378), which may be older than what it
 * lands beside: stepped blindly, the old wrong number would follow its own correction.
 */
export async function freeWeighInInstantForEdit(eventId: string, at: Date): Promise<Date> {
  const rows = (await getDb().getAllAsync<{ id: string; occurred_at: string; created_at: string }>(
    `SELECT id, occurred_at, created_at FROM events
      WHERE pet_id = (SELECT pet_id FROM events WHERE id = ?)
        AND event_type = 'weight_check' AND deleted_at IS NULL`,
    [eventId],
  )) ?? [];
  const own = rows.find((r) => r.id === eventId);
  if (!own) return at;
  const enteredMs = new Date(own.created_at).getTime();
  const others = rows.filter((r) => r.id !== eventId);
  const isBefore = (r: { created_at: string }) => new Date(r.created_at).getTime() < enteredMs;
  const taken = (rs: typeof rows) => rs.map((r) => new Date(r.occurred_at).getTime());
  return placeInMinute(at, taken(others.filter(isBefore)), taken(others.filter((r) => !isBefore(r))));
}

// ── The profile weight's one writer (CUL-3352, CUL-3379) ─────────────────────
//
// `pets.weight_kg` holds either a copy of a weigh-in or a number the owner typed in Edit
// profile, and it is never the source of a weigh-in. THE RULE: a typed number stays until a
// newer weigh-in replaces it. So every change to the column goes through here, and each one
// a weigh-in makes is a MOVE: from the values it replaces, to the new one.
//
// A move is written down on the phone before it is sent, and struck off once the server has
// answered it. One that failed is therefore retried as itself (`sendOwedProfileWeights`, each
// sync cycle). The retries this replaced re-derived the value from the newest weigh-in: they
// could not know a displaced number, and wrote over a typed one.
//
// Writes for one pet go one at a time: `lib/weightLog.ts` calls a weigh-in saved once it is on
// the phone, so an Undo can arrive while its write is still in flight.
interface OwedMove {
  to: number | null;
  /** What the server may hold if the moves before this one never landed. */
  from: (number | null)[];
  /** A newer weigh-in: it replaces whatever the server holds. Otherwise only a `from`. */
  newer: boolean;
  /** Weigh-in numbers since corrected: `weight_checks` no longer holds them, the server may. */
  corrected?: number[];
}

// Rows in the sync layer's local key and value table, beside the cold start marker
// (lib/coldStart.ts): sign-out wipes it and its write fence covers it.
const OWED_KEY = 'profile_weight_owed:';

const profileWriteInFlight = new Map<string, Promise<void>>();

/** A move unanswered this long is given up and stays owed. The next write waits for that, so a
 *  stalled request holds no later weight up. One the server already has cannot be recalled. */
export const SNAPSHOT_WAIT_MS = 10_000;

/** Run `write` behind this pet's in-flight profile weight write. */
function inProfileQueue<T>(petId: string, write: () => Promise<T>): Promise<T> {
  const run = (profileWriteInFlight.get(petId) ?? Promise.resolve()).then(write);
  const settled = run.then(() => undefined, () => undefined);
  profileWriteInFlight.set(petId, settled);
  void settled.then(() => {
    if (profileWriteInFlight.get(petId) === settled) profileWriteInFlight.delete(petId);
  });
  return run;
}

// Changes to the owed rows, one at a time: each reads the row it then replaces.
let owedLedger: Promise<void> = Promise.resolve();
function inOwedLedger(change: () => Promise<void>): Promise<void> {
  const run = owedLedger.then(change);
  owedLedger = run.catch(() => undefined);
  return run;
}

async function readOwed(petId: string): Promise<{ text: string; move: OwedMove } | null> {
  const [row] = (await getDb().getAllAsync<{ watermark: string }>(
    'SELECT watermark FROM sync_watermarks WHERE table_name = ?', [OWED_KEY + petId],
  )) ?? [];
  return row ? { text: row.watermark, move: JSON.parse(row.watermark) as OwedMove } : null;
}

/** Record a move, merged with one still owed, and send it. Never throws. */
async function moveProfileWeight(
  petId: string,
  next: (owed: OwedMove | null) => OwedMove,
): Promise<void> {
  const recorded = inOwedLedger(async () => {
    const owed = (await readOwed(petId))?.move ?? null;
    const move = next(owed);
    if (move === owed) return;
    await getDb().runAsync(
      `INSERT INTO sync_watermarks (table_name, watermark) VALUES (?, ?)
       ON CONFLICT(table_name) DO UPDATE SET watermark = excluded.watermark`,
      [OWED_KEY + petId, JSON.stringify({ ...move, from: [...new Set(move.from)] })],
    );
  });
  try {
    await inProfileQueue(petId, async () => { await recorded; await sendOwed(petId); });
  } catch (e) {
    console.warn('[weight] profile weight write threw:', e);
  }
}

/** Send this pet's owed move, and strike it off once the server has answered. Returns the move
 *  when nothing newer was recorded meanwhile. */
async function sendOwed(petId: string): Promise<OwedMove | null> {
  const owed = await readOwed(petId);
  if (!owed) return null;
  // With no session the update matches no row and reports no error, which would strike off a
  // move that never landed.
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;

  const { to, from, newer } = owed.move;
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), SNAPSHOT_WAIT_MS);
  const update = supabase.from('pets').update({ weight_kg: to }).eq('id', petId).abortSignal(giveUp.signal);
  // The database answers "does the profile still hold what this move replaces?" in the write
  // that depends on it, so a stale copy on this phone can never overwrite a typed weight.
  const kgs = from.filter((kg): kg is number => kg != null);
  const { error } = await (newer ? update
    : kgs.length === from.length ? update.in('weight_kg', kgs)
      : update.or(`weight_kg.is.null,weight_kg.in.(${kgs.join(',')})`)).then(
    (r) => { clearTimeout(timer); return r; },
    (e: unknown) => { clearTimeout(timer); throw e; },
  );
  if (error) {
    console.warn('[weight] profile weight update failed, still owed:', error.message);
    return null;
  }
  // By its text: a move recorded while this one was in flight is a different one, still owed.
  return (await strikeOff(petId, owed.text)) ? owed.move : null;
}

async function strikeOff(petId: string, text: string): Promise<boolean> {
  const { changes } = await getDb().runAsync(
    'DELETE FROM sync_watermarks WHERE table_name = ? AND watermark = ?', [OWED_KEY + petId, text],
  );
  return changes > 0;
}

/** The pets with a move still owed. */
async function petsOwed(): Promise<string[]> {
  const rows = (await getDb().getAllAsync<{ table_name: string }>(
    'SELECT table_name FROM sync_watermarks WHERE substr(table_name, 1, ?) = ?', [OWED_KEY.length, OWED_KEY],
  )) ?? [];
  return rows.map((r) => r.table_name.slice(OWED_KEY.length));
}

/** Bring the phone's copy up to a move the copy it loaded from the server does not show. */
function showMove(petId: string, move: OwedMove): void {
  const held = usePetStore.getState().pets.find((p) => p.id === petId)?.weight_kg;
  if (held !== undefined && move.from.some((kg) => sameWeightOrNone(kg, held))) {
    usePetStore.getState().patchPetById(petId, { weight_kg: move.to });
  }
}

/** Called when the pets load (`usePet`). They come from the server, so a pet with a move still
 *  owed arrives with its old number, which would read as one the owner typed. */
export async function showOwedProfileWeights(): Promise<void> {
  try {
    for (const petId of await petsOwed()) {
      const owed = await readOwed(petId);
      if (owed) showMove(petId, owed.move);
    }
  } catch (e) {
    console.warn('[weight] owed profile weights not shown:', e);
  }
}

/** Retry every profile weight move the server has not answered. Each sync cycle calls it. */
export async function sendOwedProfileWeights(): Promise<void> {
  for (const petId of await petsOwed()) {
    if (profileWriteInFlight.has(petId)) continue; // Being sent now.
    try {
      const sent = await inProfileQueue(petId, () => sendOwed(petId));
      if (sent) showMove(petId, sent);
    } catch (e) {
      console.warn('[weight] owed profile weight retry threw:', e);
    }
  }
}

/** Point the profile at a newer weigh-in. `previousKg` is what it held. */
export function pushWeightSnapshot(petId: string, weightKg: number, previousKg: number | null): Promise<void> {
  return moveProfileWeight(petId, (owed) => (
    { to: weightKg, from: [...(owed?.from ?? []), ...(owed ? [owed.to] : []), previousKg], newer: true, corrected: owed?.corrected }
  ));
}

/** The owner's own typing (Edit profile). It takes its turn behind a weigh-in's write, and
 *  once it lands, what was owed when the owner saved it is not. A weigh-in logged since is
 *  newer and stays owed: `newerWeighIn` tells the caller its number is not the profile's. */
export function writeTypedProfileWeight<R extends { error: unknown }>(
  petId: string,
  send: () => PromiseLike<R>,
): Promise<R & { newerWeighIn: boolean }> {
  // Read now, behind the moves already being recorded, not when this write's turn comes.
  const owedAtSave = owedLedger.then(() => readOwed(petId)).catch(() => null);
  return inProfileQueue(petId, async () => {
    const before = await owedAtSave;
    const result = await send();
    let newerWeighIn = false;
    try {
      if (before && !result.error) await strikeOff(petId, before.text);
      const since = await readOwed(petId);
      newerWeighIn = since != null && since.text !== before?.text && since.move.newer;
    } catch (e) {
      console.warn('[weight] profile weight saved, but an older move may still be owed:', e);
    }
    return { ...result, newerWeighIn };
  });
}

// ── Edit side (B-197) ─────────────────────────────────────────────────────────

// Read the stored weight (kg) for a weight_check event's child, or null when the
// event has no child (a non-weight event, or a row not yet hydrated). Lets the
// edit screen pre-fill the field with the current value so an edit is an
// adjustment, not a from-scratch re-entry. (A NEW weigh-in opens empty: see weightHint.)
export async function getWeightKgForEvent(eventId: string): Promise<number | null> {
  const db = getDb();
  const row = await db.getFirstAsync<{ weight_kg: number }>(
    `SELECT weight_kg FROM weight_checks WHERE event_id = ?`,
    [eventId],
  );
  return row?.weight_kg ?? null;
}

// Update a weight check's measured value — the edit-side twin of insertWeightCheck
// (B-197: the value was un-editable; the edit screen could change time/notes but
// not the number). The event's time/notes are edited through the shared updateEvent
// path (like a meal's parent fields); this owns ONLY the child value + the
// denormalized snapshot, mirroring how insertWeightCheck splits the write.
//
// Steps: bump the child (weight_kg + updated_at, synced=0 so it re-pushes under
// last-write-wins — updated_at is ISO for cross-device LWW, B-055), then point the profile
// weight at the LATEST reading by occurred_at, when it may move (CUL-3379): the profile holds
// a weigh-in's value, or `movedFrom` (when the reading was taken before this edit) says the
// edit made this reading the newest. Correcting a number is not a newer weigh-in, so a typed
// profile weight stays. Returns { petId, snapshotKg } so the caller can sync the in-memory pet
// store (screens own store writes); `snapshotKg` is null when the phone's copy stays as it is.
// Returns null when the event has no weight child (nothing was written — the caller should
// treat that as a failure).
//
// Does NOT push the child to Supabase — the CALLER must, AFTER its event push
// (the child's sync gate requires the parent event synced=1). This matches the
// meal-edit path (updateMealFood/Intake also don't self-sync; edit-event batches
// one ordered push at the end). The snapshot write is best-effort (never throws).
export async function updateWeightCheck(
  eventId: string,
  weightKg: number,
  movedFrom?: string,
): Promise<{ petId: string; snapshotKg: number | null } | null> {
  const db = getDb();
  const now = new Date().toISOString();
  const row = await db.getFirstAsync<{ pet_id: string }>(
    `SELECT pet_id FROM weight_checks WHERE event_id = ?`,
    [eventId],
  );
  if (!row) return null;
  // Read before the write, so the number being corrected is one of them. Removed ones count:
  // what one left behind is still a copy.
  const readingKgs = await everyReadingKg(row.pet_id);

  await db.runAsync(
    // Leaves source / source_basis alone on purpose (migration 081): a new value is still
    // the same reading, taken the same way. Only the owner's correction (PR-37) moves it.
    `UPDATE weight_checks SET weight_kg = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL WHERE event_id = ?`,
    [weightKg, now, eventId],
  );

  const latest = await latestReading(row.pet_id);
  let snapshotKg: number | null = null;
  if (latest) {
    const becameNewest = movedFrom != null && latest.event_id === eventId
      && await wasNotLatestAt(row.pet_id, eventId, movedFrom);
    // The phone's copy and the server's are asked separately: they may differ.
    const heldKg = usePetStore.getState().pets.find((p) => p.id === row.pet_id)?.weight_kg;
    if (becameNewest || (heldKg != null && isIn(readingKgs, heldKg))) {
      snapshotKg = latest.weight_kg;
    }
    void moveProfileWeight(row.pet_id, (owed) => {
      // An Undo still owes the server the number the owner typed. A correction leaves it.
      if (owed && !becameNewest && !isIn(readingKgs, owed.to)) return owed;
      return {
        to: latest.weight_kg,
        from: [...(owed?.from ?? []), ...readingKgs],
        newer: becameNewest || (owed?.newer ?? false),
        corrected: [...new Set([...(owed?.corrected ?? []), ...readingKgs])],
      };
    });
  }

  // No sync push here (deliberate). The caller's updateEvent just marked this
  // event synced=0, and syncPendingWeightChecks only flushes a child whose PARENT
  // is already synced=1 (lib/sync.ts) — so a push fired now would deterministically
  // no-op and the edit would sit unsynced until the next full cycle. Instead the
  // edit screen batches ONE ordered push at the end of the save (events → then
  // meals + weight_checks), exactly as it already does for a meal edit; that
  // ordering is what lets the child land right after its re-synced parent.
  return { petId: row.pet_id, snapshotKg };
}

/** Every weight ever read for this pet, removed ones too. */
async function everyReadingKg(petId: string): Promise<number[]> {
  const rows = await getDb().getAllAsync<{ weight_kg: number }>(
    'SELECT DISTINCT weight_kg FROM weight_checks WHERE pet_id = ?', [petId],
  );
  return (rows ?? []).map((r) => r.weight_kg);
}

/** With this weigh-in back at `iso`, was another one the pet's latest? Asked over the readings
 *  and by the rule that pick the latest (`latestReading`): an earlier entry 42 seconds on never
 *  was, nor one whose value has not reached this phone (CUL-3380). */
async function wasNotLatestAt(petId: string, eventId: string, iso: string): Promise<boolean> {
  const rows = (await getDb().getAllAsync<{ id: string; occurred_at: string; created_at: string }>(
    `SELECT e.id AS id, e.occurred_at AS occurred_at, e.created_at AS created_at
       FROM events e JOIN weight_checks wc ON wc.event_id = e.id
      WHERE e.pet_id = ? AND e.event_type = 'weight_check' AND e.deleted_at IS NULL`,
    [petId],
  )) ?? [];
  const counted = collapseWeighIns(rows.map((r) => (
    { id: r.id, occurredAt: r.id === eventId ? iso : r.occurred_at, createdAt: r.created_at }
  )));
  return counted.length > 0 && counted[counted.length - 1].id !== eventId;
}

// ── Delete side (CUL-641) ────────────────────────────────────────────────────
//
// The write side points `pets.weight_kg` at a new latest reading (`saveWeight`,
// lib/weightLog.ts) and so does the edit side (updateWeightCheck above). No
// DELETE path had a counterpart, so the snapshot sat on the deleted reading
// indefinitely.
//
// What that costs is worst on UNDO, which is the affordance §5 built to catch a
// mis-typed weight: the owner types 12.4 as 124, reads "Weight · 124 lbs" on the
// card, taps Undo — and the Profile chip, the next weigh-in's hint and
// EditPetModal all go on offering 124 for good. The reading itself drops out of
// every soft-delete-filtered read correctly, so the chip ends up contradicting
// WeightTrendCard on the same screen, whose own prop comment says the two agree
// by construction.
//
// ── THE RULE, IN ONE SENTENCE ────────────────────────────────────────────────
// A delete may only ever undo the snapshot write THIS reading made. So: if the
// snapshot is not this reading's value, leave it entirely alone; if it is, it
// becomes the value this reading displaced when the caller knows it and it was the
// owner's own typing (CUL-3352), else the latest REMAINING reading, else the displaced
// value, else null.
//
// ── WHY THE GATE, AND WHY THE FIRST DRAFT WITHOUT IT WAS WRONG ───────────────
// The first version had no gate: it re-pointed at the latest remaining reading
// whenever one existed, and otherwise "left the snapshot alone" — justified as
// protecting the owner's onboarding / Edit-profile weight, which also lives in
// this column and has no other home. The adversarial pass falsified BOTH halves.
//
//   · "Leaving it loses nothing" was FALSE on the ordinary path. Onboarding 5.0
//     kg, then a first-ever weigh-in of 4.2 — the WRITE side already destroyed
//     the 5.0 at log time. Remove that reading from History an hour later and
//     "leave it alone" preserves 4.2: the deleted reading itself, not a profile
//     weight. `WeightTrendCard` then renders it captioned "From {pet}'s
//     profile." — an affirmative, false provenance claim about a weigh-in the
//     owner removed — and `EditPetModal` pre-fills it and writes it back on
//     Save, laundering the corpse into a genuine owner-entered profile weight,
//     permanently indistinguishable.
//   · And re-pointing UNCONDITIONALLY introduced a new destruction vector for
//     the very value the rule claimed to protect: type a vet-measured 18.0 into
//     Edit profile, then remove some unrelated OLDER weigh-in, and the snapshot
//     is re-pointed to the latest reading — the owner's 18.0 gone, destroyed by
//     a delete of a different row.
//
// One gate closes both, because both are the same mistake: acting on a snapshot
// this reading did not set. Comparing the deleted reading's own `weight_kg` to
// the snapshot tells "this number is the corpse" from "this number is the
// owner's" at zero schema cost.
//
// STATED LIMIT, because identity-by-value is not identity: a snapshot that merely
// EQUALS this reading passes the gate. A pet re-weighed at the same 12.0 lb months
// apart, whose owner then types that same 12.0 into Edit profile, has an
// owner-entered value the gate cannot tell from the corpse — deleting the older
// reading re-points it. Ordinary enough to name, rare enough not to buy a schema
// column for; CUL-694 is where storing the displaced value exactly lives.
//
// Nulling a corpse is then not data loss: the value it displaced was already
// destroyed at write time, so "—" and the card's designed empty state are the
// honest reading of a record that now holds no weigh-in. It also matters at the
// log form's hint (`weightHint` above): with no weigh-in left, a stale phantom would
// read as "From {pet}'s profile", a number the owner never put there. (Until CUL-3351
// that form opened with the snapshot typed in, one tap from being saved as a reading.)
//
// ── WHY ONE HELPER, CALLED UNCONDITIONALLY ───────────────────────────────────
// It decides FOR ITSELF whether the event was a weigh-in, so a delete site never
// has to know what it just removed. Four hand-rolled "was this a weight check?"
// checks is precisely the shape that produced this bug — three delete paths each
// silently missing a side-effect the write path performs.

// Are these the same stored weight? An exact `===` would be reading two DOUBLES as if
// they were the decimal they represent. Both sides are 2 dp by construction
// (`lbsToKg` rounds, the column is NUMERIC(5,2)) but they arrive by different routes —
// the snapshot through PostgREST as a NUMERIC string, the reading out of SQLite REAL —
// and the whole gate turns on the comparison, so it is made at the precision the data
// actually has: half of the last stored digit.
const STORED_WEIGHT_EPSILON_KG = 0.005;

function isSameStoredWeight(a: number, b: number): boolean {
  return Math.abs(a - b) < STORED_WEIGHT_EPSILON_KG;
}

function isIn(kgs: number[], kg: number | null): boolean {
  return kg != null && kgs.some((k) => isSameStoredWeight(k, kg));
}

function sameWeightOrNone(a: number | null, b: number | null): boolean {
  return a == null || b == null ? a === b : isSameStoredWeight(a, b);
}

/** Readings undone earlier count too: what one left behind is still a copy, never the owner's
 *  typing. The one being undone NOW does not: the weight was displaced before it existed, so
 *  an owner who typed 4.0 and then logged 4.0 typed it. */
async function isOneOfTheReadings(petId: string, kg: number, undoneEventId: string): Promise<boolean> {
  const row = await getDb().getFirstAsync<{ found: number }>(
    `SELECT 1 AS found FROM weight_checks WHERE pet_id = ? AND event_id != ? AND ABS(weight_kg - ?) < ? LIMIT 1`,
    [petId, undoneEventId, kg, STORED_WEIGHT_EPSILON_KG],
  );
  return row != null;
}

/**
 * Re-point `pets.weight_kg` after an event has been soft-deleted. A no-op for
 * every event that is not a weight check.
 *
 * PRECONDITION: the parent event is ALREADY soft-deleted. The latest-reading read
 * is soft-delete filtered, so calling this first would just re-select the row
 * being removed and change nothing.
 *
 * `restore` is presence-distinguished on purpose: `{ restoreToKg: null }` is a
 * meaningful instruction (put the snapshot back to "no weight on file", which is
 * the correct outcome for a first-ever weigh-in on a pet with no profile weight),
 * and it must not be confusable with "the caller doesn't know".
 *
 * Best-effort by contract — it never throws, mirroring the inline snapshot writes
 * it completes. The LOCAL half (resolve + patch the pet store) is awaited, because
 * that is what the owner sees on this device; the SERVER write is fired without
 * awaiting so an Undo tap never waits on a network round trip to show its removal
 * line — a flaky connection would otherwise leave the card frozen on the state the
 * owner just reversed. One that fails stays owed, and the next sync cycle sends it.
 *
 * RETURNS the value the snapshot is INTENDED to take, never a report of what it
 * now holds — hence `intendedSnapshotKg` rather than `snapshotKg` (CUL-699). Both
 * gates below may refuse and this still returns a number, which is the honest shape
 * rather than a looser one: the server gate's verdict is a row count on a write this
 * function deliberately does not await, so "did anything change?" is not knowable by
 * the time it answers. Returning null on the LOCAL gate's refusal alone would be a
 * different false claim in the other direction — the two gates are independent by
 * design, and a refused store patch says nothing about the server write beside it.
 * A caller that needs the value must therefore treat it as an intent.
 */
export async function reconcileWeightSnapshotAfterDelete(
  eventId: string,
  restore?: { restoreToKg: number | null; writtenKg?: number },
): Promise<{ petId: string; intendedSnapshotKg: number | null } | null> {
  try {
    const db = getDb();
    // The PARENT carries the type; the child carries the value. Reading both is what
    // tells "not a weigh-in" apart from "a weigh-in whose child has not hydrated yet"
    // — on the PULL path `hydrateEvents` completes before `hydrateWeightChecks`, so on
    // a fresh install a weigh-in renders in History with no local child, and a bare
    // child lookup scored it as "this wasn't a weigh-in". That is a logging gap read as
    // an absence, which is the one inference this codebase does not allow itself to
    // make. (The PUSH path has no such window: `insertWeightCheck` writes parent and
    // child in one transaction.)
    const row = await db.getFirstAsync<{
      event_type: string;
      pet_id: string;
      weight_kg: number | null;
    }>(
      `SELECT e.event_type AS event_type, e.pet_id AS pet_id, wc.weight_kg AS weight_kg
         FROM events e
         LEFT JOIN weight_checks wc ON wc.event_id = e.id
        WHERE e.id = ?`,
      [eventId],
    );
    // Not a weigh-in — the common case, since every other event type calls here too.
    if (!row || row.event_type !== 'weight_check') return null;
    if (row.weight_kg == null) {
      // A weigh-in we cannot evaluate, NOT a non-weigh-in. Say so: the snapshot is
      // left as it is, which is the safe direction, but silence here would be the
      // partial-hydration window passing itself off as the common case.
      console.warn(
        '[weight] weight_check %s has no local child row (partial hydration?) — snapshot left as is',
        eventId,
      );
      return null;
    }

    // KNOWN LIMIT (CUL-699/CUL-745), and the mirror image of the child read above:
    // this one reads the LOCAL mirror, where null is ambiguous in a way the deleted
    // reading's own value is not. `hydrateEvents` runs eleven steps ahead of
    // `hydrateWeightChecks` and a failed page skips that table until the next
    // foreground, so on a reinstall or a second device "no reading remains" can mean
    // "this device has not pulled them yet" — and the snapshot is then cleared over a
    // record the server knows is not empty. CUL-575's rule (a read that has not
    // answered is never an empty record) reaching the sync layer. Stated rather than
    // fixed here because lib/weightLog.ts shares the same read, so the discrimination
    // belongs in one place; CUL-694 largely absorbs it by giving the null a stored
    // displaced value to fall through to.
    const latestKg = await getLatestWeightKg(row.pet_id);
    // What the snapshot becomes IF the gates below agree this reading owns it — the
    // INTENT, which is all this function ever returns. The null is honest rather than
    // lossy: the displaced value was already gone before this delete began (header).
    // A displaced weight that is none of this pet's readings was TYPED (Edit profile), after
    // the last weigh-in, and has no other home on the phone, so it goes back as it was. One
    // that matches a reading is a copy of it, perhaps a stale one, and the record answers.
    const displacedKg = restore?.restoreToKg ?? null;
    const typedKg = latestKg != null && displacedKg != null && !(await isOneOfTheReadings(row.pet_id, displacedKg, eventId))
      ? displacedKg : null;
    const intendedSnapshotKg = typedKg ?? latestKg ?? displacedKg;

    // The number the gates look for: what the save WROTE when the caller knows it, else the
    // reading's own. They differ for a weight dated back, whose save points the profile at
    // the newest reading instead (CUL-3352).
    const heldKg = restore?.writtenKg ?? row.weight_kg;

    // ── TWO GATES, because there are two copies of the snapshot ──────────────
    // The identity question — "is the snapshot THIS reading's value?" — has to be
    // asked separately of the local copy and the server row, because they are allowed
    // to disagree and the app knows it: `lib/weightLog.ts` patches the store as the reading
    // lands on the phone and its server write follows, or fails, behind it, and nothing
    // re-reads `pets` except `usePet`'s `[user]` effect. Asking the store and then acting on the
    // server — which is what the first version of this gate did — gets it wrong in
    // both directions, and the adversarial pass found both:
    //
    //   · a stale store REFUSES a correction the server needs, and when no reading
    //     remains nothing ever heals it (an offline weigh-in synced later, then
    //     removed; or an Undo after a pet switch skipped the store patch) — the
    //     headline defect of this very issue, reproduced through its own fix;
    //   · a stale store PERMITS a write the server must not take — a shared-credential
    //     household where the other device typed a profile weight this one has not
    //     seen yet.

    // Gate 1, the LOCAL view: patch the in-memory pet so the chip / hint /
    // EditPetModal are right on this device immediately, including offline. The store
    // is the right oracle for the store. If it is stale the local patch is simply
    // skipped or slightly wrong, and the next `usePet` fetch settles it — a cosmetic
    // cost, never a destroyed value.
    //
    // BY ID, not `updatePet`: that one can only patch the ACTIVE pet, and a record
    // screen is reached by id for ANY pet (the day-summary spine pushes `/event/[id]`
    // for every pet's rows — CUL-574). Guarding on "is it active?" silently skipped
    // the pet the record belonged to, and `selectPet` never refetches, so switching to
    // that pet re-showed the number the owner had just removed.
    const pet = usePetStore.getState().pets.find((p) => p.id === row.pet_id);
    if (pet?.weight_kg != null && isSameStoredWeight(pet.weight_kg, heldKg)) {
      usePetStore.getState().patchPetById(row.pet_id, { weight_kg: intendedSnapshotKg });
    }

    // Gate 2, the SERVER row: the move names the value it replaces, so the database itself
    // answers the identity question, against the authoritative value, atomically, in the
    // write that depends on it. A snapshot that is somebody else's value — an owner-typed
    // profile weight, or a newer reading this delete does not concern — matches zero rows
    // and is left exactly as it is.
    const readingKgs = await everyReadingKg(row.pet_id);
    void moveProfileWeight(row.pet_id, (owed) => {
      // A move still owed for another reading is not this delete's to undo.
      if (owed && !(owed.to != null && isSameStoredWeight(owed.to, heldKg))) return owed;
      // The save's own write may never have landed, so the server may still hold what it
      // replaced. Unless Undo says so, only a weigh-in's number is cleared to nothing: any
      // other may be the owner's.
      const numbersRead = [...readingKgs, ...(owed?.corrected ?? [])];
      const landedOrNot = (owed?.from ?? []).filter((kg) => intendedSnapshotKg != null || restore || isIn(numbersRead, kg));
      return { to: intendedSnapshotKg, from: [...landedOrNot, heldKg], newer: false, corrected: owed?.corrected };
    });

    return { petId: row.pet_id, intendedSnapshotKg };
  } catch (e) {
    console.warn('[weight] snapshot reconcile after delete error:', e);
    return null;
  }
}

// ── Trend read (B-186 PR 3) ──────────────────────────────────────────────────
// One weight reading: the measured value + when it was taken. occurred_at lives on
// the parent event (a weight check is an event + its 1:1 child), so the trend is
// ordered by the EVENT's occurred_at — a back-dated reading sorts into its true
// place on the line, not where it happened to be entered.
export interface WeightReading {
  weightKg: number;
  occurredAt: string; // ISO, from the parent event
  createdAt?: string; // ISO, when it was entered: settles two readings at one instant
}

// The most-recent `limit` weight readings for a pet, returned OLDEST-FIRST (the order
// the sparkline draws). Read from the local mirror (joins weight_checks→events for
// occurred_at + the soft-delete filter, since deletedness lives on the parent), so it
// works offline and reflects a just-logged reading immediately. The query takes the
// most-recent N (newest first, LIMIT) then reverses to chronological — so a long
// history shows its latest window, never an ancient prefix. A weigh-in replaced within its
// minute is left out here (CUL-3380) and stays in the history list and the count that labels it.
export async function getWeightHistory(petId: string, limit = 12): Promise<WeightReading[]> {
  const db = getDb();
  const rows = await db.getAllAsync<{ weight_kg: number; occurred_at: string; created_at: string }>(
    `SELECT wc.weight_kg AS weight_kg, e.occurred_at AS occurred_at, e.created_at AS created_at
       FROM weight_checks wc
       JOIN events e ON e.id = wc.event_id
      WHERE wc.pet_id = ? AND e.deleted_at IS NULL AND ${COUNTED_WEIGH_IN_SQL}
      ORDER BY ${NEWEST_WEIGH_IN_FIRST_SQL}
      LIMIT ?`,
    [petId, limit],
  );
  return (rows ?? [])
    .map((r) => ({ weightKg: r.weight_kg, occurredAt: r.occurred_at, createdAt: r.created_at }))
    .reverse();
}

// One reading as the history SCREEN needs it: the trend's pair plus the parent
// event's id, which is the row's tap target (CUL-223). getWeightHistory deliberately
// does not carry the id — it feeds a sparkline, and a chart point has nowhere to go —
// so the screen gets its own read rather than widening the trend's shape with a field
// only one caller uses.
export interface WeightReadingRow extends WeightReading {
  eventId: string;
  // The parent event's B-010 time-confidence fields. A weight check is witnessed by
  // construction (insertWeightCheck hardcodes it — you read the scale), so these are
  // 'witnessed'/null on every row this app writes. They are carried anyway so the list
  // renders a legacy or hand-edited row through the SAME describeOccurredAt path
  // History and the detail screen use, rather than printing an exact time over a row
  // that doesn't hold one.
  confidence: 'witnessed' | 'estimated' | 'window' | null;
  earliest: string | null;
  latest: string | null;
}

// EVERY reading for a pet, NEWEST-FIRST — the order a history list is read in, and the
// opposite of getWeightHistory's chronological sparkline order.
//
// Deliberately UNLIMITED, unlike the 12-reading trend window. The card's window exists
// so a long history shows its latest shape; this screen exists to answer "which
// readings?", and a list that silently stops at 12 cannot answer it — the reading an
// owner came to correct is exactly as likely to be the oldest one. Weigh-ins are a
// low-volume event type (a handful a year), so the whole set is a small read.
export async function getWeightReadings(petId: string): Promise<WeightReadingRow[]> {
  const db = getDb();
  const rows = await db.getAllAsync<{
    event_id: string;
    weight_kg: number;
    occurred_at: string;
    occurred_at_confidence: 'witnessed' | 'estimated' | 'window' | null;
    occurred_at_earliest: string | null;
    occurred_at_latest: string | null;
  }>(
    `SELECT wc.event_id AS event_id, wc.weight_kg AS weight_kg, e.occurred_at AS occurred_at,
            e.occurred_at_confidence, e.occurred_at_earliest, e.occurred_at_latest
       FROM weight_checks wc
       JOIN events e ON e.id = wc.event_id
      WHERE wc.pet_id = ? AND e.deleted_at IS NULL
      ORDER BY ${NEWEST_WEIGH_IN_FIRST_SQL}`,
    [petId],
  );
  return (rows ?? []).map((r) => ({
    eventId: r.event_id,
    weightKg: r.weight_kg,
    occurredAt: r.occurred_at,
    confidence: r.occurred_at_confidence ?? null,
    earliest: r.occurred_at_earliest ?? null,
    latest: r.occurred_at_latest ?? null,
  }));
}

// How many readings a pet actually has — the whole record, not the trend window.
//
// This exists because the cards render "N readings" as a fact about the RECORD while
// computing it from a window capped at 12 (CUL-223): a pet with 20 weigh-ins read
// "12 readings", and the tap-through this count now labels opens all 20. Same filters
// as the reads above, so the number and the list can never disagree.
export async function getWeightReadingCount(petId: string): Promise<number> {
  const db = getDb();
  const row = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n
       FROM weight_checks wc
       JOIN events e ON e.id = wc.event_id
      WHERE wc.pet_id = ? AND e.deleted_at IS NULL`,
    [petId],
  );
  return row?.n ?? 0;
}

// The trend card's view model — derived purely from a pet's readings.
//
// CLINICAL GUARDRAIL (carried from migration 024 / this file's header): this holds
// only NUMBERS and a DIRECTION, never a verdict. Weight LOSS is the danger signal,
// and a rising or flat line is NOT wellness (rising can be fluid/edema). So `direction`
// is descriptive, never valenced — the card that renders this must stay neutral (no
// wellness colour, no "improving", no reassurance). v1 deliberately ships no loss
// flag; that's a separate spec with a mandatory adversarial pass.
export interface WeightTrend {
  /** How many readings the pet HAS — the whole record, not the shown window.
   *  It is rendered as a fact about the record ("· 12 readings") and now labels a
   *  tap-through to all of them (CUL-223), so it must count what that list will
   *  hold. Falls back to the window's own length when no total is supplied, which
   *  is correct for any caller reading unlimited. */
  readingCount: number;
  seriesLbs: number[]; // oldest-first, rounded 0.1 — the sparkline + delta basis
  latestLbs: number | null;
  latestOccurredAt: string | null;
  earliestOccurredAt: string | null; // first reading in the shown series (the span anchor)
  deltaLbs: number | null; // latestLbs − seriesLbs[0]; null with <2 readings (no trend yet)
  direction: 'up' | 'down' | 'flat' | null;
}

// Reduce a pet's readings into the trend view model. Works in POUNDS (the display
// unit) so the delta equals latest − earliest of the numbers actually drawn — no
// rounding mismatch between the chart points and the caption. Defensive sort: the
// query returns chronological, but a pure fn shouldn't trust its caller.
//
// `totalCount` is how many readings the pet HAS, when the caller read a capped
// window. The two numbers answer different questions and the surface asks both: the
// SERIES is deliberately the latest 12 (a long history shows its current shape, never
// an ancient prefix), while the COUNT is spoken as a fact about the record and now
// labels a tap-through to every reading. Conflating them made a 20-weigh-in pet read
// "12 readings" (CUL-223). Omit it and the window is the record — correct for an
// uncapped caller, and the reason this is a defaulted parameter rather than a required
// one the sparkline's caller would have to invent a value for.
export function computeWeightTrend(readings: WeightReading[], totalCount?: number): WeightTrend {
  const sorted = [...readings].sort(compareWeighIns);
  const seriesLbs = sorted.map((r) => kgToLbsNum(r.weightKg));

  // TWO counts, and keeping them apart is the whole point of `totalCount`. `window`
  // is how many readings were actually READ, so it is the only thing that may index
  // the arrays. `count` is how many the pet HAS, so it is the only thing that may be
  // spoken. Reusing one for both is what produced the defect: as an index a total of
  // 20 over a 12-reading window reads seriesLbs[19] — undefined, and sorted[19]
  // throws — and as a spoken number a window of 12 over 20 readings is a false claim
  // about the record.
  const window = seriesLbs.length;
  // A total can only ever be >= what was read. A smaller one means the two reads
  // raced (a reading logged between them); Math.max keeps the card from printing a
  // count below the list the owner is about to open.
  const count = Math.max(window, totalCount ?? 0);

  // Keyed on the WINDOW, not the count: with nothing read there is no value to show,
  // and a "20 readings" caption over a blank card would be a claim the surface cannot
  // back. The empty state is the honest render of "we have nothing here".
  if (window === 0) {
    return {
      readingCount: 0, seriesLbs: [], latestLbs: null, latestOccurredAt: null,
      earliestOccurredAt: null, deltaLbs: null, direction: null,
    };
  }

  const latestLbs = seriesLbs[window - 1];
  const latestOccurredAt = sorted[window - 1].occurredAt;
  const earliestOccurredAt = sorted[0].occurredAt;

  // A single reading is a point, not a trend — no delta, no direction (n=1 says
  // nothing about movement). The card shows the value and invites another reading.
  // Keyed on the window for the same reason: a delta needs two points IN HAND.
  if (window === 1) {
    return {
      readingCount: count, seriesLbs, latestLbs, latestOccurredAt,
      earliestOccurredAt, deltaLbs: null, direction: null,
    };
  }

  const deltaLbs = Math.round((latestLbs - seriesLbs[0]) * 10) / 10;
  const direction = deltaLbs > 0 ? 'up' : deltaLbs < 0 ? 'down' : 'flat';
  return { readingCount: count, seriesLbs, latestLbs, latestOccurredAt, earliestOccurredAt, deltaLbs, direction };
}

// ── Trend copy (shared by every weight surface) ──────────────────────────────
// These render the trend's owner-facing strings. They live here, pure and tested,
// so the Profile card and the Patterns-dashboard card phrase a trend IDENTICALLY
// and the clinical guardrail can't drift between the two surfaces:
//
//   CLINICAL GUARDRAIL — a weight trend NEVER reassures. The delta line is purely
//   factual ("Down 0.4 lbs since …" / "Up …" / "No change since …"). It must never
//   say "improving", "stable", "steady", "holding", or any word that frames a
//   direction as good — a falling line can be wasting and a rising one can be
//   fluid/edema, so direction stays neutral and the words carry no verdict. The
//   colour/arrow neutrality is the card's job; the WORDS are this function's.

// "Mon D", plus the year when it isn't the current one (an older reading shouldn't
// read as this year's). Local time — occurred_at is converted at the app layer.
export function formatWeightDate(iso: string): string {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString([], sameYear
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
}

// The factual period-delta phrase, or null with fewer than two readings (no trend
// yet — the card shows the value and invites another reading rather than a delta).
// Direction comes from the card (it owns the arrow icon); this owns the WORDS, which
// stay neutral by construction — see the guardrail above.
export function describeWeightDelta(trend: WeightTrend): string | null {
  if (trend.deltaLbs == null || trend.direction == null || !trend.earliestOccurredAt) return null;
  const since = formatWeightDate(trend.earliestOccurredAt);
  const abs = Math.abs(trend.deltaLbs);
  if (trend.direction === 'up') return `Up ${abs} lbs since ${since}`;
  if (trend.direction === 'down') return `Down ${abs} lbs since ${since}`;
  return `No change since ${since}`;
}
