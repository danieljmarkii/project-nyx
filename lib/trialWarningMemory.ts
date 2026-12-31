import { cardSaysWarning, heldRiseCounts, keepTrialWarnings, trialReadGap, trialRowUnread, vomitingRose, type TrialCardInput } from './dietTrialCard';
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

/** What else a trial read found, each by the newest read that answered it (CUL-3636, CUL-3637): reads
 *  overlap, and one that failed or never counted must not stand in for one that did. */
interface Found<T> {
  trialId: string;
  value: T | null;
  order: number;
}
const notes = new Map<string, Found<NonNullable<TrialCardInput['standingNote']>>>();
const counts = new Map<string, Found<NonNullable<TrialCardInput['trialResponse']>>>();

function found<T>(into: Map<string, Found<T>>, petId: string, next: Found<T>): void {
  if (next.order >= (into.get(petId)?.order ?? 0)) into.set(petId, next);
}

/** The owner ended this trial on this phone, so what was found about it goes now, even if every read
 *  after fails. Its eating warnings stay: they are the pet's. */
export function forgetTrialFindings(trialId: string): void {
  reads += 1;
  for (const into of [notes, counts]) {
    for (const [petId, f] of into) if (f.trialId === trialId) into.set(petId, { trialId, value: null, order: reads });
  }
}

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
  if (!input.trial?.id || trialRowUnread(input)) return;
  const at = { trialId: input.trial.id, order: began.order };
  if (!input.unreadParts?.includes('ingredients')) found(notes, petId, { ...at, value: input.standingNote ?? null });
  // Undefined is a caller that never counts vomiting (the widget's), which says nothing about it.
  if (input.trialResponse !== undefined && !input.unreadParts?.includes('vomiting')) found(counts, petId, { ...at, value: input.trialResponse });
}

/** Note that a read answered: this pet has no trial. */
export function rememberNoTrial(petId: string, began: TrialReadStart): void {
  if (began.epoch !== currentSignOutEpoch()) return;
  noTrialAt.set(petId, Math.max(began.order, noTrialAt.get(petId) ?? 0));
}

/**
 * What to draw when the trial's own row could not be read (CUL-3574): the last trial known, with
 * every part of it unread, or null unless its card then says a warning, the trial food's note or a
 * rise in vomiting. A refusal the pet has eaten past is held but says none, and a calm trial is
 * never drawn from memory. `today` is that read's base input with what the eating check said, asked
 * by itself. Callers lay what was held over it as over any read in part, so it carries nothing else
 * from before.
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

/** Without the held note and rise: they are one trial's, and another read just said it is not this one. */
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
 * shows of that trial stays. What was found is laid again from the memory, marked, and it no longer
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

/**
 * `input` with the trial food's note and the rise in vomiting this phone last found, where this read could
 * not check them, each marked. Only for the running trial they were found on. Over a row that was not
 * read, the memory's word replaces what the screen was showing: it is the newer of the two.
 */
function withFindings(petId: string, input: TrialCardInput): TrialCardInput {
  const { trial } = input;
  if (!trial || trial.status !== 'active' || !trialReadGap(input)) return input;
  const rowUnread = trialRowUnread(input);
  const held = lastRead.get(petId);
  const out: TrialCardInput = { ...input };
  // The last trial read, or a newer read that found none, says this one is over.
  if (rowUnread && held && (held.input.trial?.id !== trial.id || held.input.trial?.status !== 'active' || (noTrialAt.get(petId) ?? 0) > held.order)) {
    return { ...out, standingNote: null, keptNote: undefined, ...(vomitingRose(input.trialResponse) ? { trialResponse: null, keptRise: undefined } : {}) };
  }
  const note = notes.get(petId);
  if (note && note.trialId === trial.id && (rowUnread || input.unreadParts?.includes('ingredients')) && (rowUnread || note.value)) {
    out.standingNote = note.value;
    out.keptNote = note.value ? true : undefined;
  }
  const last = counts.get(petId);
  if (last && last.trialId === trial.id && (rowUnread || input.unreadParts?.includes('vomiting'))) {
    if (last.value && vomitingRose(last.value)) {
      out.trialResponse = heldRiseCounts(last.value);
      out.keptRise = true;
    } else if (vomitingRose(input.trialResponse)) {
      out.trialResponse = null;
      out.keptRise = undefined;
    }
  }
  return out;
}

/** The input as a screen should draw it: with the warnings this read could not check. */
export function withKnownTrialWarnings(petId: string, input: TrialCardInput): TrialCardInput {
  return keepTrialWarnings(lastRead.get(petId)?.input ?? null, withFindings(petId, input));
}

/** The same, with a held decline kept even under a refusal read today. For a page that does not draw
 *  the refusal (an ended trial has no row on the page before a visit), so neither goes missing. */
export function withEveryKnownTrialWarning(petId: string, input: TrialCardInput): TrialCardInput {
  return keepTrialWarnings(lastRead.get(petId)?.input ?? null, withFindings(petId, input), true);
}

/** Sign-out teardown, wired into `wipeLocalSession`. */
export function clearTrialWarnings(): void {
  lastRead.clear();
  noTrialAt.clear();
  notes.clear();
  counts.clear();
}
