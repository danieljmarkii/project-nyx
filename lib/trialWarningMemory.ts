import { cardSaysWarning, keepTrialWarnings, trialRowUnread, vomitingRose, type TrialCardInput } from './dietTrialCard';
import { currentSignOutEpoch } from './signOutEpoch';

// The last trial read per pet, for one purpose (CUL-3554): when a later read fails in part, the
// refusal or decline this phone already found stays up, and so do the trial food's note and a rise
// in vomiting (CUL-3636, CUL-3637). In memory only. After a restart nothing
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

/** `next` over `earlier`, for the read after. A read that never counts vomiting (the widget's) leaves
 *  `trialResponse` undefined: it says nothing about a rise, so the counts held for that trial stay. */
function noted(earlier: TrialCardInput | null, next: TrialCardInput): TrialCardInput {
  const out = keepTrialWarnings(earlier, next, true);
  const uncounted = out.trialResponse === undefined && out.trial?.status === 'active' && out.trial.id === earlier?.trial?.id;
  return uncounted && earlier?.trialResponse ? { ...out, trialResponse: earlier.trialResponse } : out;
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
      ? { input: noted(input, held.input), order: held.order }
      : { input: noted(held?.input ?? null, input), order: began.order },
  );
}

/** Note that a read answered: this pet has no trial. */
export function rememberNoTrial(petId: string, began: TrialReadStart): void {
  if (began.epoch !== currentSignOutEpoch()) return;
  noTrialAt.set(petId, Math.max(began.order, noTrialAt.get(petId) ?? 0));
}

/**
 * What to draw when the trial's own row could not be read (CUL-3574): the last trial known, with
 * every part of it unread, or null unless its card then says a warning, the trial food's note or a
 * rise in vomiting. A refusal the pet has eaten past is held but says none, and a calm trial is never
 * drawn from memory. `today` is that read's
 * base input with what the eating check said, asked by itself. Callers lay the held warnings over
 * it as over any read in part, so it carries nothing else from before.
 */
export function knownOverUnreadTrial(petId: string, today: TrialCardInput): TrialCardInput | null {
  const held = lastRead.get(petId);
  if (!held || !held.input.trial || (noTrialAt.get(petId) ?? 0) > held.order) return null;
  const unread: TrialCardInput = { ...today, trial: held.input.trial, unreadParts: ['trial'] };
  const laid = withEveryKnownTrialWarning(petId, unread);
  return laid.keptNote || laid.keptRise || cardSaysWarning(laid) ? unread : null;
}

/** The trial's row failed and nothing is known to draw in its place (CUL-3637). `today` is what that read
 *  did answer, the eating check, for a screen that already shows the trial. */
export class TrialRowUnreadError extends Error {
  constructor(readonly reason: unknown, readonly today: TrialCardInput) {
    super(reason instanceof Error ? reason.message : String(reason));
    this.name = 'TrialRowUnreadError';
  }
}

/** A screen's own trial after a reload that failed (CUL-3637): what it shows, with the row marked unread
 *  so it says it could not refresh. `error` is the loader's; any other says nothing about eating. */
export function shownAfterFailedRead(petId: string, shown: TrialCardInput, error: unknown): TrialCardInput {
  const today: TrialCardInput = error instanceof TrialRowUnreadError
    ? error.today
    : { ...shown, intakeDeclineHeadline: null, intakeDeclineFacts: undefined, intakeDeclineUnknown: true };
  return withKnownTrialWarnings(petId, overShownTrial(shown, { ...today, trial: shown.trial, unreadParts: ['trial'] }));
}

/** Without the note and the rise: they are one trial's, and another read just said it is not this one. */
export function withoutHeldFindings(input: TrialCardInput): TrialCardInput {
  return {
    ...input,
    ...(input.keptNote ? { standingNote: null, keptNote: undefined } : {}),
    ...(input.keptRise ? { trialResponse: null, keptRise: undefined } : {}),
  };
}

/**
 * `next` as a screen already showing `shown` should draw it (CUL-3574). When only the trial's row
 * failed, the bare trial would take a vomiting rise or an off-diet count off the screen, so what it
 * shows of that trial stays. Its warnings, note and rise are laid again from the memory, marked, and
 * it no longer says the record is clean.
 */
export function overShownTrial(shown: TrialCardInput | null, next: TrialCardInput): TrialCardInput {
  if (!trialRowUnread(next) || !shown?.trial || shown.trial.id !== next.trial?.id) return next;
  const running = shown.trial.status === 'active';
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
    // From the memory alone, so a later read elsewhere that found neither is not contradicted here.
    ...(running ? { standingNote: null, keptNote: undefined } : {}),
    ...(running && (shown.keptRise || vomitingRose(shown.trialResponse)) ? { trialResponse: null, keptRise: undefined } : {}),
    unreadParts: next.unreadParts,
  };
}

/** The input as a screen should draw it: with the warnings this read could not check. */
export function withKnownTrialWarnings(petId: string, input: TrialCardInput): TrialCardInput {
  const held = lastRead.get(petId);
  const out = keepTrialWarnings(held?.input ?? null, input);
  // A newer read found no trial, so its note and its rise are not this pet's any more.
  return held && (noTrialAt.get(petId) ?? 0) > held.order ? withoutHeldFindings(out) : out;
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
