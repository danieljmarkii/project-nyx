import { isAnimalNotEating, keepTrialWarnings, type TrialCardInput } from './dietTrialCard';
import { currentSignOutEpoch } from './signOutEpoch';

// The last trial read per pet, for one purpose (CUL-3554): when a later read fails in part, the
// refusal or decline this phone already found stays up. In memory only. After a restart nothing
// is known, and the screens say what could not be read instead. A read that finds no trial leaves
// it alone: the refusal is matched on its trial, and the decline is the pet's.
// `gone`: a read after it found no trial at all, so its trial is never drawn on its own (CUL-3574).
const lastRead = new Map<string, { input: TrialCardInput; order: number; gone?: true }>();
let reads = 0;

/** Taken when a read STARTS: Home, a trial screen and the widget can read the same pet at once. */
export interface TrialReadStart {
  order: number;
  epoch: number;
}

export function beginTrialRead(): TrialReadStart {
  reads += 1;
  return { order: reads, epoch: currentSignOutEpoch() };
}

/** Note a read; one that failed in part keeps what it could not check. A read that began before the
 *  one already held only fills in what that one could not check. One that began before a sign-out
 *  is dropped. */
export function rememberTrialWarnings(petId: string, input: TrialCardInput, began: TrialReadStart): void {
  if (began.epoch !== currentSignOutEpoch()) return;
  const held = lastRead.get(petId);
  lastRead.set(
    petId,
    held && began.order < held.order
      ? { ...held, input: keepTrialWarnings(input, held.input, true) }
      : { input: keepTrialWarnings(held?.input ?? null, input, true), order: began.order },
  );
}

/** Note that a read answered: this pet has no trial. */
export function rememberNoTrial(petId: string, began: TrialReadStart): void {
  const held = lastRead.get(petId);
  if (held && began.epoch === currentSignOutEpoch() && began.order > held.order) {
    lastRead.set(petId, { ...held, gone: true, order: began.order });
  }
}

/**
 * What to draw when the trial's own row could not be read (CUL-3574): the last trial known, with
 * every part of it unread, or null unless a not-eating warning is known. `today` is that read's
 * base input with what the eating check said, asked by itself. Callers lay the held warnings over
 * it as over any read in part, so it carries nothing else from before.
 */
export function knownOverUnreadTrial(petId: string, today: TrialCardInput): TrialCardInput | null {
  const held = lastRead.get(petId);
  if (!held || held.gone || !held.input.trial) return null;
  const unread: TrialCardInput = { ...today, trial: held.input.trial, unreadParts: ['trial'] };
  return isAnimalNotEating(withEveryKnownTrialWarning(petId, unread)) ? unread : null;
}

/** The input as a screen should draw it: with the warnings this read could not check. */
export function withKnownTrialWarnings(petId: string, input: TrialCardInput): TrialCardInput {
  return keepTrialWarnings(lastRead.get(petId)?.input ?? null, input);
}

/** The same, with a held decline kept even under a refusal read today. For a page that does not draw
 *  the refusal (an ended trial has no row on the page before a visit), so neither goes missing. */
export function withEveryKnownTrialWarning(petId: string, input: TrialCardInput): TrialCardInput {
  return keepTrialWarnings(lastRead.get(petId)?.input ?? null, input, true);
}

/** Sign-out teardown, wired into `wipeLocalSession`. */
export function clearTrialWarnings(): void {
  lastRead.clear();
}
