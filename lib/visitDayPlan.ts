import AsyncStorage from '@react-native-async-storage/async-storage';
import type { TrialStopReason } from './dietTrialCompletion';
import type { PendingTrialPlan } from './visitDaySave';

// What the owner chose for the trial on the Today face, kept until Save (Correct the visit
// row 11, CUL-2929; spec §4.5, CV-11.4).
//
// HELD, NOT WRITTEN. CV-11.4 says the plan chips write only at *Save*, so a choice is not a
// fact about the trial yet. But it is still something the owner said, and one of the things
// she can say is why a diet ended ("wouldn't eat it", the intake signal the vet report
// prints). Held in React state alone, leaving the page or a kill in the car park dropped it
// without a word (adversarial pass 1, B1). So the choice rests here, beside the notes draft
// and the paperwork pointers, and the face restores it for the trial it was made about.
//
// IT IS NEVER APPLIED FROM HERE. Only *Save* writes a trial, and only for the trial this
// names: the face drops a choice whose trial is no longer the running one, and says so.
//
// The store is the paperwork store's shape (`lib/visitPaperwork.ts`): one key, booking id →
// value, pruned to the most recently touched, best-effort on write, wiped at sign-out by name.

export const VISIT_DAY_PLAN_STORAGE_KEY = 'nyx.visitDayPlan';

/** How many bookings' choices are kept: a device that never saves cannot grow this unboundedly. */
const MAX_TRACKED_BOOKINGS = 20;

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The only reasons an ending may carry: the six stopped-early tokens and `completed`. The
 * column is free TEXT that a vet reads and the report routes on (`refused` turns on its
 * refusal lines), and `endActiveTrial` takes what it is handed, so a stored value outside
 * this set is dropped here rather than written (adversarial pass 2). Typed as a full record
 * so a token added to `TrialStopReason` fails the build until it is decided here.
 */
const END_REASONS: Record<TrialStopReason | 'completed', true> = {
  refused: true,
  cost: true,
  too_hard: true,
  vet_advised: true,
  symptoms_resolved: true,
  other: true,
  completed: true,
};
function isEndReason(value: unknown): value is TrialStopReason | 'completed' {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(END_REASONS, value);
}

/** A stored value, or null when it is not a plan this build can write (dropped, never guessed at). */
export function parsePendingPlan(value: unknown): PendingTrialPlan | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.trialId !== 'string' || v.trialId.length === 0) return null;
  switch (v.verdict) {
    case 'keep':
    case 'switched':
      return { verdict: v.verdict, trialId: v.trialId };
    case 'extended':
      if (typeof v.totalDays !== 'number' || !Number.isInteger(v.totalDays) || v.totalDays <= 0) return null;
      return {
        verdict: 'extended',
        trialId: v.trialId,
        totalDays: v.totalDays,
        endDayKey: typeof v.endDayKey === 'string' && DAY_KEY.test(v.endDayKey) ? v.endDayKey : null,
      };
    case 'ended':
      // An ending with no day or no reason is never written (CUL-1090), so it is never restored.
      if (typeof v.endOn !== 'string' || !DAY_KEY.test(v.endOn)) return null;
      if (!isEndReason(v.reason)) return null;
      return { verdict: 'ended', trialId: v.trialId, endOn: v.endOn, reason: v.reason };
    default:
      return null;
  }
}

/**
 * The store, and whether the read answered. A read that threw is NOT an empty store
 * (CUL-2975, the shape of `lib/visitHeldSwitch.ts`): a write built on it would erase every
 * other booking's held choice, and one of them can carry why a diet ended.
 */
async function readStore(): Promise<{ store: Record<string, PendingTrialPlan>; answered: boolean }> {
  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(VISIT_DAY_PLAN_STORAGE_KEY);
  } catch (e) {
    // A reader sees nothing held, so the row rests unanswered, which claims nothing; a writer does not write.
    console.warn('[visitDayPlan] read failed:', e);
    return { store: {}, answered: false };
  }
  return { store: parseStore(raw), answered: true };
}

function parseStore(raw: string | null): Record<string, PendingTrialPlan> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, PendingTrialPlan> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const plan = parsePendingPlan(value);
      if (plan) out[key] = plan;
    }
    return out;
  } catch {
    console.warn('[visitDayPlan] store was not valid JSON, read as empty');
    return {};
  }
}

/** Whether the write landed: the face tells the owner when a choice is not held past the screen. */
async function writeStore(store: Record<string, PendingTrialPlan>): Promise<boolean> {
  try {
    await AsyncStorage.setItem(VISIT_DAY_PLAN_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch (e) {
    // The choice is still on screen, and Save writes from the screen; the caller says so.
    console.warn('[visitDayPlan] write failed:', e);
    return false;
  }
}

// One write at a time: two chip taps in a row are two read-modify-writes of one key.
let chain: Promise<unknown> = Promise.resolve();
function queued<T>(op: () => Promise<T>): Promise<T> {
  const run = chain.then(op, op);
  chain = run.catch(() => undefined);
  return run;
}

/** The choice held for this booking, or null. */
export async function readDayPlan(bookingId: string): Promise<PendingTrialPlan | null> {
  await chain;
  return (await readStore()).store[bookingId] ?? null;
}

/**
 * Hold this choice for the booking, replacing the last one. Resolves false when it did not
 * land: over a read that threw it does not write, so no other booking is erased, but this
 * booking keeps whatever it held before, which a relaunch would restore. The face says so.
 */
export function rememberDayPlan(bookingId: string, plan: PendingTrialPlan): Promise<boolean> {
  return queued(async () => {
    const { store, answered } = await readStore();
    if (!answered) return false;
    // Delete before set, so the touched booking moves to the end and the prune drops the oldest.
    delete store[bookingId];
    store[bookingId] = plan;
    const keys = Object.keys(store);
    for (const stale of keys.slice(0, Math.max(0, keys.length - MAX_TRACKED_BOOKINGS))) delete store[stale];
    return writeStore(store);
  });
}

/**
 * Drop the booking's choice: it was written by Save, taken back, or no longer applies.
 * Resolves false when the store could not be read or the write failed: a choice held
 * before may still be there, and the face says so when the owner took it back.
 */
export function forgetDayPlan(bookingId: string): Promise<boolean> {
  return queued(async () => {
    const { store, answered } = await readStore();
    if (!answered) return false;
    if (!(bookingId in store)) return true;
    delete store[bookingId];
    return writeStore(store);
  });
}

/**
 * Sign-out wipe, wired into `wipeLocalSession` by name (`lib/session.ts`): a held choice
 * names the previous owner's trial and can carry why it ended, and a shared device must
 * not hand it to the next account.
 */
export async function clearVisitDayPlans(): Promise<void> {
  await queued(async () => {
    try {
      await AsyncStorage.removeItem(VISIT_DAY_PLAN_STORAGE_KEY);
    } catch (e) {
      console.warn('[visitDayPlan] wipe failed:', e);
    }
  });
}
