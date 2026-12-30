import { keepTrialWarnings, type TrialCardInput } from './dietTrialCard';
import { currentSignOutEpoch } from './signOutEpoch';

// The last trial read per pet, for one purpose (CUL-3554): when a later read fails in part, the
// refusal or decline the phone already showed stays up. In memory only. After a restart nothing
// is known, and the screens say what could not be read instead.
const lastRead = new Map<string, TrialCardInput>();

/** Note a read. One that failed in part keeps what it could not check. `epoch` is the sign-out
 *  epoch the read began under: one still running when the owner signed out leaves nothing. */
export function rememberTrialWarnings(petId: string, input: TrialCardInput, epoch: number): void {
  if (epoch !== currentSignOutEpoch()) return;
  lastRead.set(petId, withKnownTrialWarnings(petId, input));
}

/** The input as a screen should draw it: with the warnings this read could not check. */
export function withKnownTrialWarnings(petId: string, input: TrialCardInput): TrialCardInput {
  return keepTrialWarnings(lastRead.get(petId) ?? null, input);
}

/** The read answered "no trial". */
export function forgetTrialWarnings(petId: string): void {
  lastRead.delete(petId);
}

/** Sign-out teardown, wired into `wipeLocalSession`. */
export function clearTrialWarnings(): void {
  lastRead.clear();
}
