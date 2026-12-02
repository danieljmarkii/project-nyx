import AsyncStorage from '@react-native-async-storage/async-storage';

// *Switched*, held past Save until a new trial starts (CUL-2951; PM ruling (a), 2026-12-02).
//
// WHY A SECOND STORE. A choice on the Today face rests in `lib/visitDayPlan.ts`, keyed by the
// booking, until Save writes it. *Switched* is the one verdict Save cannot finish: it links
// the running trial to the visit (what *Keep* writes too) and hands off to the trial setup,
// which ends the old trial and starts the new one in one action. A kill in the setup, or a
// setup closed early, used to leave nothing behind, so the old trial read as *Keep* and the
// vet report showed it running with no stop reason. So the switch is held here, keyed by
// the VISIT it was decided at (the booking's entry is dropped at Save), until the setup
// reports a started trial, and the visit page names it on every open until then.
//
// IT IS NEVER APPLIED FROM HERE. Nothing in this file ends or starts a trial: the setup does
// both, on the owner's tap, as everywhere else. This only remembers that it was asked for.
//
// The store is `lib/visitDayPlan.ts`'s shape: one key, visit id → value, pruned to the most
// recently touched, best-effort, wiped at sign-out by name (`lib/session.ts`).

export const VISIT_HELD_SWITCH_STORAGE_KEY = 'nyx.visitHeldSwitch';

/** How many visits' switches are kept: a device that never finishes one cannot grow this unboundedly. */
const MAX_TRACKED_VISITS = 20;

export interface HeldSwitch {
  /** The trial the vet said to switch away from: the one the visit was linked to. */
  trialId: string;
}

/** A stored value, or null when it is not one this build can name (dropped, never guessed at). */
export function parseHeldSwitch(value: unknown): HeldSwitch | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.trialId !== 'string' || v.trialId.length === 0) return null;
  return { trialId: v.trialId };
}

async function readStore(): Promise<Record<string, HeldSwitch>> {
  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(VISIT_HELD_SWITCH_STORAGE_KEY);
  } catch (e) {
    // Read as nothing held: the page then says nothing, which claims nothing.
    console.warn('[visitHeldSwitch] read failed:', e);
    return {};
  }
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, HeldSwitch> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const held = parseHeldSwitch(value);
      if (held) out[key] = held;
    }
    return out;
  } catch {
    console.warn('[visitHeldSwitch] store was not valid JSON, read as empty');
    return {};
  }
}

async function writeStore(store: Record<string, HeldSwitch>): Promise<void> {
  try {
    await AsyncStorage.setItem(VISIT_HELD_SWITCH_STORAGE_KEY, JSON.stringify(store));
  } catch (e) {
    // Best-effort: the setup is open on screen when this is written.
    console.warn('[visitHeldSwitch] write failed:', e);
  }
}

// One write at a time: a hold and a forget in one frame are two read-modify-writes of one key.
let chain: Promise<void> = Promise.resolve();
function queued(op: () => Promise<void>): Promise<void> {
  chain = chain.then(op, op);
  return chain;
}

/** The switch held for this visit, or null. */
export async function readHeldSwitch(visitId: string): Promise<HeldSwitch | null> {
  await chain;
  return (await readStore())[visitId] ?? null;
}

/** Hold a switch for the visit, replacing any before it. */
export function holdSwitch(visitId: string, held: HeldSwitch): Promise<void> {
  return queued(async () => {
    const store = await readStore();
    // Delete before set, so the touched visit moves to the end and the prune drops the oldest.
    delete store[visitId];
    store[visitId] = held;
    const keys = Object.keys(store);
    for (const stale of keys.slice(0, Math.max(0, keys.length - MAX_TRACKED_VISITS))) delete store[stale];
    await writeStore(store);
  });
}

/** Drop the visit's switch: a trial started, the owner took it back, or the visit is gone. */
export function forgetHeldSwitch(visitId: string): Promise<void> {
  return queued(async () => {
    const store = await readStore();
    if (!(visitId in store)) return;
    delete store[visitId];
    await writeStore(store);
  });
}

/**
 * Sign-out wipe, wired into `wipeLocalSession` by name (`lib/session.ts`): a held switch
 * names the previous owner's trial, and a shared device must not hand it to the next account.
 */
export async function clearHeldSwitches(): Promise<void> {
  await queued(async () => {
    try {
      await AsyncStorage.removeItem(VISIT_HELD_SWITCH_STORAGE_KEY);
    } catch (e) {
      console.warn('[visitHeldSwitch] wipe failed:', e);
    }
  });
}

/**
 * What the visit page does with a held switch, given the pet's running trial as read now.
 * `name`: the trial it named is still running, or none is, so no new trial has started; the
 * owner is told. `forget`: a different trial is running, so one has started (from the setup
 * here, or the Pet tab), and the switch is done. A read that did not answer is never passed
 * here: the switch stays held and nothing is said (C-12).
 */
export function heldSwitchAction(held: HeldSwitch, runningTrialId: string | null): 'name' | 'forget' {
  return runningTrialId !== null && runningTrialId !== held.trialId ? 'forget' : 'name';
}

/**
 * The one alert that names a held switch, on a setup closed early and on every later open of
 * the visit page. `oldStillRunning` false means the old trial was ended elsewhere and no new
 * one is running: the switch is still not on the record.
 */
export function heldSwitchNotice(petName: string, oldStillRunning: boolean): { title: string; body: string } {
  return {
    title: 'The new trial isn’t set up',
    body: oldStillRunning
      ? `You said the vet switched ${petName}’s diet. Until the new trial is set up, the current one keeps running and the switch isn’t on the record.`
      : `You said the vet switched ${petName}’s diet. No new trial is running yet, so the switch isn’t on the record.`,
  };
}
