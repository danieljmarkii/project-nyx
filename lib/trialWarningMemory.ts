import { keepTrialWarnings, resolveTrialCard, trialRowUnread, type TrialCardInput } from './dietTrialCard';
import { currentSignOutEpoch } from './signOutEpoch';

// The last trial read per pet, for one purpose (CUL-3554): when a later read fails in part, the
// refusal or decline this phone already found stays up. In memory only. After a restart nothing
// is known, and the screens say what could not be read instead. A read that finds no trial leaves
// it alone: the refusal is matched on its trial, and the decline is the pet's.
const lastRead = new Map<string, { input: TrialCardInput; order: number }>();
// The newest read that found no trial at all: a trial read before it is never drawn on its own
// (CUL-3574). Apart from `lastRead`, so it never ages out a warning a slower read still brings.
const noTrialAt = new Map<string, number>();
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
      ? { input: keepTrialWarnings(input, held.input, true), order: held.order }
      : { input: keepTrialWarnings(held?.input ?? null, input, true), order: began.order },
  );
}

/** Note that a read answered: this pet has no trial. */
export function rememberNoTrial(petId: string, began: TrialReadStart): void {
  if (began.epoch !== currentSignOutEpoch()) return;
  noTrialAt.set(petId, Math.max(began.order, noTrialAt.get(petId) ?? 0));
}

/**
 * What to draw when the trial's own row could not be read (CUL-3574): the last trial known, with
 * every part of it unread, or null unless its card then says a warning. A refusal the pet has eaten
 * past is held but says none, and a calm trial is never drawn from memory. `today` is that read's
 * base input with what the eating check said, asked by itself. Callers lay the held warnings over
 * it as over any read in part, so it carries nothing else from before.
 */
export function knownOverUnreadTrial(petId: string, today: TrialCardInput): TrialCardInput | null {
  const held = lastRead.get(petId);
  if (!held || !held.input.trial || (noTrialAt.get(petId) ?? 0) > held.order) return null;
  const unread: TrialCardInput = { ...today, trial: held.input.trial, unreadParts: ['trial'] };
  const card = resolveTrialCard(withEveryKnownTrialWarning(petId, unread));
  return card.lines.some((l) => l.role === 'flag') ? unread : null;
}

/**
 * `next` as a screen already showing `shown` should draw it (CUL-3574). When only the trial's row
 * failed, the bare trial would take a vomiting rise or an off-diet count off the screen, so what it
 * shows of that trial stays. Its warnings are laid again from the memory, marked, and it no longer
 * says the record is clean.
 */
export function overShownTrial(shown: TrialCardInput | null, next: TrialCardInput): TrialCardInput {
  if (!trialRowUnread(next) || !shown?.trial || shown.trial.id !== next.trial?.id) return next;
  return {
    ...shown,
    exposures: shown.exposures ? { ...shown.exposures, mayStateRecordClean: false, mayImplyRecordClean: false } : shown.exposures,
    intakeDeclineHeadline: next.intakeDeclineHeadline,
    intakeDeclineFacts: next.intakeDeclineFacts,
    intakeDeclineUnknown: next.intakeDeclineUnknown,
    trialDietRefusal: null,
    rangeRefusal: null,
    rangeRefusalSpansEpisodes: false,
    recentFinishedFeedings: 0,
    recentRatedFeedings: 0,
    keptWarnings: undefined,
    notEatingToday: undefined,
    unreadParts: next.unreadParts,
  };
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
  noTrialAt.clear();
}
