import { keepTrialWarnings, type TrialCardInput } from './dietTrialCard';
import { currentSignOutEpoch } from './signOutEpoch';

// The last trial read per pet, for one purpose (CUL-3554): when a later read fails in part, the
// refusal or decline this phone already found stays up. In memory only. After a restart nothing
// is known, and the screens say what could not be read instead. A read that finds no trial leaves
// it alone: the refusal is matched on its trial, and the decline is the pet's.
const lastRead = new Map<string, { input: TrialCardInput; order: number }>();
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

/** Note a read; one that failed in part keeps what it could not check. Dropped: a read that began
 *  before the one already held (it knows less), or before a sign-out. */
export function rememberTrialWarnings(petId: string, input: TrialCardInput, began: TrialReadStart): void {
  if (began.epoch !== currentSignOutEpoch() || began.order < (lastRead.get(petId)?.order ?? 0)) return;
  lastRead.set(petId, { input: withKnownTrialWarnings(petId, input), order: began.order });
}

/** The input as a screen should draw it: with the warnings this read could not check. */
export function withKnownTrialWarnings(petId: string, input: TrialCardInput): TrialCardInput {
  return keepTrialWarnings(lastRead.get(petId)?.input ?? null, input);
}

/** Sign-out teardown, wired into `wipeLocalSession`. */
export function clearTrialWarnings(): void {
  lastRead.clear();
}
