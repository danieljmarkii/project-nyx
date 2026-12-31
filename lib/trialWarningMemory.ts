import { cardSaysWarning, heldRiseCounts, keepTrialWarnings, trialReadGap, trialRowUnread, vomitingRose, type TrialCardInput } from './dietTrialCard';
import { currentSignOutEpoch } from './signOutEpoch';

// The last trial read per pet, for one purpose (CUL-3554): when a later read fails in part, the
// refusal or decline this phone already found stays up, and so do the trial food's note and a rise
// in vomiting (CUL-3636, CUL-3637). In memory only. After a restart nothing
// is known, and the screens say what could not be read instead. A read that finds no trial leaves
// it alone: the refusal is matched on its trial, and the decline is the pet's.
const lastRead = new Map<string, { input: TrialCardInput; order: number }>();
// What the trial's own row last answered: a trial, or none. Only a read whose row answered writes it, so a
// quick read that failed never makes a replaced trial the last one again (CUL-3574, CUL-3637).
const rowSaid = new Map<string, { trial: TrialCardInput['trial']; order: number }>();
// Trials the owner ended on this phone, and when, in the same order as the reads (CUL-3636).
const endedHere = new Map<string, number>();
let reads = 0;

/** What else a trial read found, each by the newest read that answered it (CUL-3636, CUL-3637): reads
 *  overlap, and one that failed or never counted must not stand in for one that did. */
interface Found<T> {
  trialId: string;
  value: T | null;
  order: number;
  /** Said without the ingredients having been read (the checks are paused), so any read of them outranks it. */
  partial?: boolean;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const notes = new Map<string, Found<NonNullable<TrialCardInput['standingNote']>>>();
const counts = new Map<string, Found<NonNullable<TrialCardInput['trialResponse']>>>();

function found<T>(into: Map<string, Found<T>>, petId: string, next: Found<T>): void {
  if (next.order >= (into.get(petId)?.order ?? 0)) into.set(petId, next);
}

/** The owner ended this trial on this phone, so what was found about it goes now, even if every read
 *  after fails, or one begun before it lands late. Its eating warnings stay: they are the pet's. */
export function forgetTrialFindings(trialId: string): void {
  reads += 1;
  endedHere.set(trialId, reads);
}

/** Whether something newer than a read of this trial says it is not the pet's running one any more. */
function isOver(petId: string, trialId: string | undefined): boolean {
  const row = rowSaid.get(petId);
  if (!row) return trialId !== undefined && endedHere.has(trialId);
  return row.trial?.id !== trialId || row.trial?.status !== 'active' || (endedHere.get(trialId ?? '') ?? 0) > row.order;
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
  const answered = Boolean(input.trial?.id) && !trialRowUnread(input);
  const newestRow = answered && began.order >= (rowSaid.get(petId)?.order ?? 0);
  if (newestRow) rowSaid.set(petId, { trial: input.trial, order: began.order });
  if (!held || began.order >= held.order) {
    lastRead.set(petId, { input: keepTrialWarnings(held?.input ?? null, input, true), order: began.order });
  } else if (newestRow && held.input.trial?.id !== input.trial?.id) {
    // The one held drew an older trial over a row it could not read. This trial is the pet's; only what
    // the eating check found, or was still held from it, is newer there.
    const { intakeDeclineHeadline, intakeDeclineFacts, intakeDeclineUnknown } = held.input;
    const later = intakeDeclineUnknown && !intakeDeclineHeadline ? {} : { intakeDeclineHeadline, intakeDeclineFacts, intakeDeclineUnknown };
    lastRead.set(petId, { input: keepTrialWarnings(held.input, { ...input, ...later }, true), order: held.order });
  } else {
    lastRead.set(petId, { input: keepTrialWarnings(input, held.input, true), order: held.order });
  }
  if (!answered || !input.trial?.id) return;
  const at = { trialId: input.trial.id, order: began.order };
  const note = input.standingNote ?? null;
  const before = notes.get(petId);
  // The loader can say the checks are paused without the ingredients. That stands only where no read of
  // them found something about this food.
  const partial = input.unreadParts?.includes('ingredients') === true;
  if (!partial || (note && !(before?.trialId === at.trialId && before.value && !before.partial))) {
    found(notes, petId, { ...at, value: note, partial });
  }
  // Undefined is a caller that never counts vomiting (the widget's), which says nothing about it.
  if (input.trialResponse !== undefined && !input.unreadParts?.includes('vomiting')) found(counts, petId, { ...at, value: input.trialResponse });
}

/** Note that a read answered: this pet has no trial. */
export function rememberNoTrial(petId: string, began: TrialReadStart): void {
  if (began.epoch !== currentSignOutEpoch()) return;
  if (began.order >= (rowSaid.get(petId)?.order ?? 0)) rowSaid.set(petId, { trial: null, order: began.order });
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
  const trial = rowSaid.get(petId)?.trial;
  if (!trial) return null;
  const unread: TrialCardInput = { ...today, trial, unreadParts: ['trial'] };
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
 * read, the memory's word replaces what the screen was showing: it is as new or newer.
 */
function withFindings(petId: string, input: TrialCardInput): TrialCardInput {
  const { trial } = input;
  if (!trial || trial.status !== 'active' || !trialReadGap(input)) return input;
  const rowUnread = trialRowUnread(input);
  const out: TrialCardInput = { ...input };
  if (isOver(petId, trial.id)) {
    if (!rowUnread) return input;
    return { ...out, standingNote: null, keptNote: undefined, ...(vomitingRose(input.trialResponse) ? { trialResponse: null, keptRise: undefined } : {}) };
  }
  const note = notes.get(petId);
  if (note && note.trialId === trial.id && (rowUnread || (input.unreadParts?.includes('ingredients') && note.value && !same(note.value, input.standingNote)))) {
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

/** What the phone last knew of one trial's food note and vomiting, for a page that keeps an earlier row
 *  (`lib/worthRaisingCarry.ts`). A part never read is absent; both are null where the trial is over. */
export interface LatestFindings {
  trialId: string | null;
  counts?: TrialCardInput['trialResponse'];
  note?: TrialCardInput['standingNote'];
}

export function latestFindings(petId: string): LatestFindings | null {
  const row = rowSaid.get(petId);
  if (!row) return null;
  const id = row.trial?.id ?? null;
  if (id === null || isOver(petId, id)) return { trialId: id, counts: null, note: null };
  const [c, n] = [counts.get(petId), notes.get(petId)];
  return {
    trialId: id,
    ...(c?.trialId === id ? { counts: c.value } : {}),
    ...(n?.trialId === id ? { note: n.value } : {}),
  };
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
  rowSaid.clear();
  endedHere.clear();
  notes.clear();
  counts.clear();
}
