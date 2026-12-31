import { cardSaysWarning, heldRiseCounts, keepTrialWarnings, refusalRank, trialEatingPartUnread, trialReadGap, trialRowUnread, vomitingRose, type TrialCardInput } from './dietTrialCard';
import { currentSignOutEpoch } from './signOutEpoch';

// What the phone's reads of a pet's trial last found, for one purpose (CUL-3554): when a later read
// fails, a warning already found stays up, and so do the trial food's note and a rise in vomiting
// (CUL-3636, CUL-3637). In memory only. After a restart nothing is known, and the screens say what could
// not be read instead.
//
// EACH FACT HAS ITS OWN SLOT, filled by the newest read that answered it. Home, a trial screen and the
// widget read one pet at once, and each read can fail in a different part, so no single read is "the last
// one": sharing one order lost a decline, a refusal, a note or a rise each time it was tried. A slot
// depends on when its reads STARTED, never on which finished first.

/** One read's answer to one question. `order` is when that read started. */
interface Answer<T> {
  value: T;
  order: number;
}
type Note = NonNullable<TrialCardInput['standingNote']>;

/** The trial's own row: a trial, or none. By pet. */
const rows = new Map<string, Answer<TrialCardInput['trial']>>();
/** The eating check. By pet: a decline outlives a change of trial. */
const declines = new Map<string, Answer<Pick<TrialCardInput, 'intakeDeclineHeadline' | 'intakeDeclineFacts'>>>();
/** The rest are one trial's, so they are kept by pet and trial (`keyOf`). */
const counts = new Map<string, Answer<TrialCardInput['trialResponse']>>();
/** `paused` is the note a read can give without the ingredients: the checks are paused. */
const notes = new Map<string, { read?: Answer<Note | null>; paused?: Answer<Note> }>();
/** The refusal as a whole read found it, and as reads missing a part did, the newest at each strength: one
 *  that is missing meals can find a refusal, and can never find that there is none. */
interface Refusal {
  whole?: Answer<TrialCardInput>;
  part: Map<number, Answer<TrialCardInput>>;
}
const refusals = new Map<string, Refusal>();
/** Trials the owner ended on this phone. By trial. */
const endedHere = new Map<string, number>();
let reads = 0;

const keyOf = (petId: string, trialId: string): string => `${petId}|${trialId}`;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function newer<T>(held: Answer<T> | undefined, next: Answer<T>): Answer<T> {
  return held && held.order > next.order ? held : next;
}

/** The owner ended this trial on this phone, so what was found about it goes now, even if every read
 *  after fails, or one begun before it lands late. Its eating warnings stay: they are the pet's. */
export function forgetTrialFindings(trialId: string): void {
  reads += 1;
  endedHere.set(trialId, reads);
}

/** Whether something newer than a read of this trial says it is not the pet's running one any more. */
function isOver(petId: string, trialId: string | undefined): boolean {
  const row = rows.get(petId);
  if (!row) return trialId !== undefined && endedHere.has(trialId);
  return row.value?.id !== trialId || row.value?.status !== 'active' || (endedHere.get(trialId ?? '') ?? 0) > row.order;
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

/** Note a read, as read: each part it answered, and nothing for one it could not. One that began before
 *  a sign-out is dropped. */
export function rememberTrialWarnings(petId: string, input: TrialCardInput, began: TrialReadStart): void {
  if (began.epoch !== currentSignOutEpoch()) return;
  const { order } = began;
  if (!input.intakeDeclineUnknown) {
    const { intakeDeclineHeadline, intakeDeclineFacts } = input;
    declines.set(petId, newer(declines.get(petId), { value: { intakeDeclineHeadline, intakeDeclineFacts }, order }));
  }
  if (!input.trial?.id || trialRowUnread(input)) return;
  rows.set(petId, newer(rows.get(petId), { value: input.trial, order }));
  const key = keyOf(petId, input.trial.id);

  // Undefined is a caller that never counts vomiting (the widget's), which says nothing about it.
  if (input.trialResponse !== undefined && !input.unreadParts?.includes('vomiting')) {
    counts.set(key, newer(counts.get(key), { value: input.trialResponse, order }));
  }

  const note = input.standingNote ?? null;
  const noted = notes.get(key) ?? {};
  if (!input.unreadParts?.includes('ingredients')) notes.set(key, { ...noted, read: newer(noted.read, { value: note, order }) });
  else if (note) notes.set(key, { ...noted, paused: newer(noted.paused, { value: note, order }) });

  const refusal: Refusal = refusals.get(key) ?? { part: new Map() };
  const rank = refusalRank(input);
  if (!trialEatingPartUnread(input)) refusal.whole = newer(refusal.whole, { value: input, order });
  else if (rank > 0) refusal.part.set(rank, newer(refusal.part.get(rank), { value: input, order }));
  refusals.set(key, refusal);
}

/** Note that a read answered: this pet has no trial. */
export function rememberNoTrial(petId: string, began: TrialReadStart): void {
  if (began.epoch !== currentSignOutEpoch()) return;
  rows.set(petId, newer(rows.get(petId), { value: null, order: began.order }));
}

/** The food note to stand on, or null where the last word is that there is none, or undefined with no word.
 *  Something found about the food outranks a later "the checks are paused". */
function noteOf(key: string): Note | null | undefined {
  const { read, paused } = notes.get(key) ?? {};
  if (read?.value) return read.value;
  return paused && paused.order > (read?.order ?? 0) ? paused.value : read?.value;
}

/** The last whole read's refusal, or one as strong or stronger that a later read found while missing a part:
 *  of two as strong, the newer is what the owner would be told now. */
function refusalOf(key: string): TrialCardInput | null {
  const { whole, part }: Partial<Refusal> = refusals.get(key) ?? {};
  const later = [...(part ?? [])].filter(([, a]) => a.order > (whole?.order ?? 0)).sort(([a], [b]) => b - a)[0];
  return later && later[0] >= (whole ? refusalRank(whole.value) : 0) ? later[1].value : whole?.value ?? null;
}

/** The eating warnings held for this input's pet and trial, as the earlier input `keepTrialWarnings` takes. */
function heldWarnings(petId: string, input: TrialCardInput): TrialCardInput {
  const refusal = input.trial?.id ? refusalOf(keyOf(petId, input.trial.id)) : null;
  const decline = declines.get(petId)?.value;
  return {
    ...(refusal ?? { trial: input.trial, nowMs: input.nowMs, petName: input.petName }),
    intakeDeclineHeadline: decline?.intakeDeclineHeadline ?? null,
    intakeDeclineFacts: decline?.intakeDeclineFacts,
  };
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
  const trial = rows.get(petId)?.value;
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
  const key = keyOf(petId, trial.id ?? '');
  const note = noteOf(key);
  if (note !== undefined && (rowUnread || (input.unreadParts?.includes('ingredients') && note && !same(note, input.standingNote)))) {
    out.standingNote = note;
    out.keptNote = note ? true : undefined;
  }
  const last = counts.get(key);
  if (last && (rowUnread || input.unreadParts?.includes('vomiting'))) {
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
  const row = rows.get(petId);
  if (!row) return null;
  const id = row.value?.id ?? null;
  if (id === null || isOver(petId, id)) return { trialId: id, counts: null, note: null };
  const key = keyOf(petId, id);
  const [c, note] = [counts.get(key), noteOf(key)];
  return { trialId: id, ...(c ? { counts: c.value } : {}), ...(note !== undefined ? { note } : {}) };
}

/** The input as a screen should draw it: with the warnings this read could not check. */
export function withKnownTrialWarnings(petId: string, input: TrialCardInput): TrialCardInput {
  return keepTrialWarnings(heldWarnings(petId, input), withFindings(petId, input));
}

/** The same, with a held decline kept even under a refusal read today. For a page that does not draw
 *  the refusal (an ended trial has no row on the page before a visit), so neither goes missing. */
export function withEveryKnownTrialWarning(petId: string, input: TrialCardInput): TrialCardInput {
  return keepTrialWarnings(heldWarnings(petId, input), withFindings(petId, input), true);
}

/** Sign-out teardown, wired into `wipeLocalSession`. */
export function clearTrialWarnings(): void {
  for (const slot of [rows, declines, counts, notes, refusals, endedHere]) slot.clear();
}
