// The R1 "named card" register (CUL-606, docs/nyx-app-polish-requirements.md §5).
//
// What a completion surface needs to know about the record it just wrote, and the
// two things it derives from that: the SENTENCE it speaks, and what a "Change time"
// edit is allowed to write.
//
// ── THE SENTENCE RULE, AND WHY IT LIVES HERE ────────────────────────────────
// §5: "a beat never says a bare 'Logged' where logCopy can compose the sentence
// (History-parity derivation — the same describeOccurredAt path, so a beat can
// never over-claim)."
//
// The enforcement is the SHAPE, not the discipline: `LoggedRecord` carries the
// record's structured fields, never a pre-composed display string, so no caller
// can hand THIS card a literal "Logged" — there is no parameter to put it in. The
// composition happens once, here, through lib/logCopy, which itself derives the
// window wording from describeOccurredAt: the same function the History row and
// the vet report use. So the card's sentence and the row the owner will find in
// History tomorrow cannot drift, and the card cannot claim more certainty than
// the stored confidence carries.
//
// THE CLAIM IS NOW APP-WIDE (CUL-614 closed the scope note that stood here). Both
// registers speak the record: R1 through this module's `summarizeLoggedRecord`, and
// R2 — `components/log/SheetLogBeat.tsx` — through the same function, because its
// `title` lost its 'Logged' default and became REQUIRED. Same enforcement in a
// different shape: a card that cannot be handed a display string, and a beat that
// cannot be left without one. Neither has a fallback that says nothing.
//
// Same reasoning as the commit haptic living inside momentStore's present()
// (CUL-604) rather than at its call sites: a future log path should inherit the
// rule by virtue of showing a card at all.

import { kgToLbs } from './weight';
import { summarizeSimpleEvent } from './logCopy';
import { describeOccurredAt, type OccurredConfidence } from './utils';
import { formatRecordDate, formatRecordWhen } from './recordWhen';
import { resolveRecordPetName, usePetStore } from '../store/petStore';
import { isLookRow } from './lookDisplay';
import { EVENT_TYPES, type EventTypeKey } from '../constants/eventTypes';
import { theme } from '../constants/theme';
import { facingReach } from './tapTarget';

// What the just-written record IS. Structured on purpose (see the header).
//
// 'event'  — a symptom or simple event: the type's label plus its stored B-010
//            confidence + window bounds, so the sentence renders the window the
//            row actually holds ("Vomit · found by 5:33 PM").
// 'weight' — a weight check: the sentence names the VALUE, not the time. The
//            number is the thing the owner just typed and the thing the old
//            white takeover never echoed back at them.
export type LoggedRecord =
  | {
      kind: 'event';
      /** EVENT_TYPES[type].label — "Vomit", "Loose stool", "Lethargy", … */
      typeLabel: string;
      /** The stored B-010 confidence. null = unclassified (migration 012: NOT a
       *  claim either way) and renders as a plain point, never as "seen". */
      confidence: OccurredConfidence | null;
      /** ISO window bounds as stored; both null for a witnessed point. */
      earliest: string | null;
      latest: string | null;
    }
  | { kind: 'weight'; weightKg: number };

// The card's sentence. `occurredAtIso` is the row's canonical point (the same
// value written to events.occurred_at).
//
// The unit string is "lbs", matching WeightTrendCard and WeightCard — the two
// places an owner already reads a weight in this app. The round-2 mock drew
// "12.4 lb"; a mock abbreviation does not outrank the app's own shipped unit,
// and a completion beat that spelled the unit differently from the trend card it
// feeds would read as a different app talking.
export function summarizeLoggedRecord(
  record: LoggedRecord,
  occurredAtIso: string,
  now?: Date,
): string {
  if (record.kind === 'weight') return `Weight · ${kgToLbs(record.weightKg)} lbs`;
  const occurredAt = new Date(occurredAtIso);
  if (record.confidence === null) {
    // An unclassified row is "NOT a claim either way" (migration 012), so it
    // renders as History renders it — a bare point, through describeOccurredAt —
    // NOT through the witnessed branch. Defaulting to 'witnessed' here would have
    // printed the day-asserting form ("today at 5:33 PM") over a row that makes
    // no such claim: the display flattening B-527 fixed on the edit screen, whose
    // ruling was that an absence must render as an absence. Unreachable from
    // today's two call sites (buildTimeFields never returns null) — but the type
    // permits it, so the first caller that supplies one gets the honest form
    // rather than a silent promotion in the display register.
    return `${record.typeLabel} · ${describeOccurredAt({
      confidence: null,
      occurredAt: occurredAtIso,
      earliest: record.earliest,
      latest: record.latest,
    }).primary}`;
  }
  return summarizeSimpleEvent({
    typeLabel: record.typeLabel,
    confidence: record.confidence,
    occurredAt,
    earliest: record.earliest ? new Date(record.earliest) : null,
    latest: record.latest ? new Date(record.latest) : null,
    now,
  });
}

// ── "Change time" ───────────────────────────────────────────────────────────
// What the card's time picker is allowed to write for a given record, or null
// when it may not offer one at all.
//
// THE TRAP THIS EXISTS TO CLOSE. The meal card's picker re-asserts
// `confidence: witnessed` on save, which is right for a meal — you see yourself
// put the bowl down, and the B-010 "found it" path never applies. Copying that
// onto this card would be a silent over-claim: a "Vomit · found by 5:33 PM" row
// is confidence='window' with latest=discovery, and stamping 'witnessed' over it
// asserts the owner SAW it happen. That is the same falsely-precise direction
// B-448 caught an edit form moving rows in, and the vet report reads the
// difference (`seen` vs `approximate`).
//
// So the write splits by what the record actually holds:
//
//   witnessed / estimated / unclassified
//     → move the point; OMIT the confidence key so the three B-010 columns keep
//       exactly what is stored (B-448's optional-by-omission contract). The
//       confidence CLASS is not what the owner is editing here.
//
//   window, open-ended (earliest === null — the "found by X" case)
//     → the point IS the discovery bound (deriveOccurredAt reduces a latest-only
//       window to latest), so moving one without the other would leave the row
//       self-contradictory and the card's own sentence false. Move BOTH: write
//       the window back with the new latest.
//
//   window, bounded ("between 2:00 PM and 5:33 PM")
//     → NO picker. One datetime control cannot express two bounds, and every
//       single-value interpretation silently discards or invents an edge. The
//       card renders without the affordance; the full Saw-it/Found-it control on
//       the event's edit screen is where a two-sided window gets changed.
//       Withholding an affordance is cheap; a lying one is not.
export interface NamedTimeEdit {
  occurredAtIso: string;
  /** Present only when the edit legitimately restates the B-010 columns. */
  confidence?: { value: OccurredConfidence; earliest: string | null; latest: string | null };
}

/**
 * The QUESTION the time picker must ask for this record — it names the field
 * `resolveNamedTimeEdit` will actually write, and the two must not drift.
 *
 * For an open-ended window the stored value is the DISCOVERY bound, so asking
 * "when did this happen?" invites an answer about occurrence and records it as
 * discovery: the found-at time is destroyed, the window narrows, and occurred_at
 * moves earlier — toward the preceding meal, which is the correlation engine's
 * independent variable. Found by the `adversarial-reviewer`; the confidence class
 * never changes in that sequence, which is exactly why the class-based guards
 * could not see it.
 *
 * Returns null when no picker may be offered (see canChangeTime), so a caller
 * cannot render a control without a question.
 */
export function timeEditPrompt(record: LoggedRecord): string | null {
  if (!canChangeTime(record)) return null;
  if (record.kind === 'event' && record.confidence === 'window') return 'When did you find it?';
  return 'When did this happen?';
}

export function canChangeTime(record: LoggedRecord): boolean {
  // A WEIGHT CHECK gets no picker, for two reasons that compound.
  //
  // The card's sentence names the VALUE ("Weight · 12.4 lbs") and no time at all,
  // so a time control here edits a field the owner can see neither before nor
  // after — there is nothing on screen to catch a mis-set date against.
  //
  // And a back-date desynchronises the record: handleConfirmWeight repoints the
  // pets.weight_kg snapshot at log time, and moving occurred_at behind an
  // existing reading leaves the profile chip and the next weigh-in's pre-fill on
  // a value the trend card no longer shows. app/edit-event.tsx reconciles that on
  // the same edit; a completion card is not the place to grow a second copy of
  // that logic. Withholding costs nothing against the surface this replaced —
  // the white takeover offered no time edit at all.
  if (record.kind === 'weight') return false;
  if (record.confidence !== 'window') return true;
  return record.earliest === null;
}

export function resolveNamedTimeEdit(record: LoggedRecord, next: Date): NamedTimeEdit | null {
  if (!canChangeTime(record)) return null;
  const iso = next.toISOString();
  if (record.kind === 'event' && record.confidence === 'window') {
    // Open-ended window only (canChangeTime already rejected the bounded case).
    // earliest stays null — the record never held a lower bound and this edit is
    // not the place to invent one.
    //
    // `value: record.confidence`, NOT a 'window' literal, and that is not a
    // stylistic preference: B-448's guard (lib/occurredAtConfidence.guard.test.ts)
    // holds that a found-it classification is a claim only the owner can make, so
    // it reaches the DB through a variable and never through a literal. This
    // branch does not DECIDE the row was discovered — it reads back a
    // classification the owner already asserted through the Saw-it/Found-it
    // control and moves its bound. Sourcing the value from the record is what
    // makes that provable rather than merely intended. TypeScript has narrowed it
    // to 'window' here, so the write is identical and the provenance is not.
    return { occurredAtIso: iso, confidence: { value: record.confidence, earliest: null, latest: iso } };
  }
  return { occurredAtIso: iso };
}

// The record's confidence + bounds AFTER an edit, for re-deriving the card's
// sentence without a round-trip to the DB. Returns the record unchanged when the
// edit did not restate the columns (the omit path), so the two can never disagree
// about what was written.
export function applyNamedTimeEdit(record: LoggedRecord, edit: NamedTimeEdit): LoggedRecord {
  if (record.kind === 'weight' || !edit.confidence) return record;
  return {
    ...record,
    confidence: edit.confidence.value,
    earliest: edit.confidence.earliest,
    latest: edit.confidence.latest,
  };
}

// ── THE REMOVAL LINE (CUL-612) ──────────────────────────────────────────────
// What the card says once Undo has landed. Composed here rather than inline in
// three components for the same reason the sentence is: one place to hold the
// wording to, and one place a test can read it from.
//
// It is a deliberate MIRROR of "Saved to {pet}'s record" — the same grammar,
// reversed — so the owner reads the undo as the exact inverse of the thing they
// just saw, not as a new kind of message.
//
// TWO THINGS IT DOES NOT SAY, both load-bearing:
//
//   · It never claims nothing was written. A dose logged through the meal card's
//     combo line keeps its own row when the meal is undone (see lib/undoLog.ts),
//     so "nothing was saved" would be false on the one path where it matters
//     most — a medication.
//   · It never congratulates or reassures. Removing a symptom log is not good
//     news; it is a correction. The line states the outcome and stops
//     (nyx-voice Patterns 4 and 6).
export interface RemovedNotice {
  title: string;
  detail: string;
  /** One announcement for a screen reader, not two orphan lines. */
  a11yLabel: string;
}

export function removedNoticeCopy(petName: string, linksGone = 0): RemovedNotice {
  const title = 'Removed';
  // CUL-3264 (PM ruling (b), 2026-12-21): a link-only log's Undo no longer asks first, so
  // the line it lands on says the link went too. The owner learns it after, not before,
  // because a link is recreatable (the clip still lives at its host); zero reads as before.
  const gone = linksGone <= 0 ? ''
    : linksGone === 1 ? ' Its link went with it.' : ` Its ${linksGone} links went with it.`;
  const detail = `Taken out of ${petName}’s record${gone ? `.${gone}` : ''}`;
  return { title, detail, a11yLabel: `${title}. ${detail}` };
}


// ── THE ACTION PAIR'S TOUCH TARGETS (CUL-612) ───────────────────────────────
// Undo and Change time sit ~8pt apart on all three cards. A symmetric hitSlop
// wide enough to make each label comfortable (12pt) reaches 12pt into an 8pt
// gap from BOTH sides, so the expanded rectangles overlap and a tap near the
// boundary resolves to whichever view wins — non-deterministically.
//
// That is tolerable between two corrections. It is not tolerable here, because
// Undo has no confirming dialog: the tap IS the destructive confirm (§5.6), so a
// mistouch aimed at "Change time" silently removes the log instead. Recoverable
// through History, but an unintended data-affecting action reached by ordinary
// use is not something to leave to z-order.
//
// The fix is ASYMMETRY rather than a wider gap: each control keeps its generous
// vertical and outward reach — which is what carries the 44pt floor alongside
// `minHeight` — and gives up only the edge that faces its neighbour. Half the
// gap each, so they meet at the midpoint and never cross. Costs no layout width,
// which matters on the meal card where the cluster already competes with the
// food name.
//
// Applied to the OUTER member of the pair even when it renders alone (a combo
// dose, where Change time is withheld): a control whose hit area changes shape
// depending on its sibling is a harder thing to keep right than one that does not.
//
// The facing edge is computed from the pair's gap (lib/tapTarget, CUL-658), and the
// three R1 cards lay their Undo | Change time row out with ACTION_PAIR_GAP itself, so
// retuning the gap moves the yielded edge with it rather than leaving a stale half
// behind. REACH is comfort, not the floor: each box is pinned at the floor by
// `minHeight`, so the floor's own reach (verticalReachTo) is zero here and this is
// everything above it.
export const ACTION_PAIR_GAP = theme.space1;
const PAIR_GAP_HALF = facingReach(ACTION_PAIR_GAP);
const REACH = 12;

/** The LEFT member of the action pair — Undo. Yields its right edge. */
export const HITSLOP_ACTION_LEFT = {
  top: REACH, bottom: REACH, left: REACH, right: PAIR_GAP_HALF,
} as const;

/** The RIGHT member — Change time. Yields its left edge. */
export const HITSLOP_ACTION_RIGHT = {
  top: REACH, bottom: REACH, left: PAIR_GAP_HALF, right: REACH,
} as const;


/** The RIGHT member's geometry when it renders ALONE — the in-sheet beat's Undo,
 *  which has no sibling to face (CUL-964).
 *
 *  Symmetric, deliberately, and not a re-use of HITSLOP_ACTION_LEFT: that constant
 *  yields its right edge to a neighbour, and applying it here would hand the beat's
 *  only control a clipped side for a Change time that is not on this surface and is
 *  explicitly out of scope. C-5's rule is about two touchables facing each other;
 *  with one there is nothing to collide with, so the reach is even on all four sides
 *  and the 44pt floor is carried by `minHeight` at the call site, as on the cards. */
export const HITSLOP_ACTION_SOLO = {
  top: REACH, bottom: REACH, left: REACH, right: REACH,
} as const;

/** A removal confirm's title when it cannot name the record's type (the sheet's beat). */
const REMOVE_TITLE = 'Remove this log?';

/**
 * The record's type as a word in a sentence (CUL-1909 P5): "vomit", "loose stool", and
 * for a look, whose label is "Noticed", "what you noticed". Also the event editor's title
 * and its Remove row, so the three say the same thing.
 */
export function recordTypeWord(eventType: string): string {
  return TYPE_WORD[eventType] ?? (EVENT_TYPES[eventType as EventTypeKey]?.label ?? 'event').toLowerCase();
}

// Labels written as nouns for a picker that do not read as one mid-sentence ("Remove this
// other?"). nyx-voice: the plain word an owner would say.
const TYPE_WORD: Readonly<Record<string, string>> = {
  check_in: 'what you noticed',
  other: 'entry',
  itch: 'itch',
};

/** "Remove this vomit?" / "Remove what you noticed?" */
function removeTitleFor(eventType: string): string {
  const word = recordTypeWord(eventType);
  return eventType === 'check_in' ? `Remove ${word}?` : `Remove this ${word}?`;
}

/** What the Undo confirm says, or `null` when this record needs no confirm.
 *
 * ── WHY A CONFIRM AT ALL (CUL-645, widened by CUL-869) ──────────────────────
 * Undo is one tap because the tap IS the destructive confirm (§5.6), and that holds
 * for everything a completion surface can remove EXCEPT a record carrying something
 * the owner cannot make again. The event itself is re-loggable — they still know what
 * they saw — but the photo is of the thing itself, at 2am, and the note is the
 * sentence they wrote about it. No surface in the app exposes a soft-deleted event, so
 * an accidental tap is the last time either is reachable.
 *
 * The dialog is not friction bought for its own sake. The mistouch mechanism is closed
 * by the hitSlop geometry above; what is left is a COMPREHENSION failure — an owner
 * reversing a mis-logged event with no idea the photo goes too. The body's job is to
 * say the one thing they do not know, and the extra tap is the price of delivering it.
 *
 * COMPOSED, NEVER BRANCHED. A record carrying both names both: a body that silently
 * drops one of two facts is the defect this gate exists to prevent. Phrases are
 * lower-case and the sentence capitalises its own first letter, so joining two never
 * produces "…and The note…" mid-sentence.
 *
 * It lives here, beside the removal line it leads to, because two surfaces now raise
 * it — the R1 named card and the R2 in-sheet beat — and two copies of a safety string
 * are two copies to keep in step.
 */
export function undoGateCopy(
  record: { hasAttachment?: boolean; hasNote?: boolean; record?: LoggedRecord },
  // CUL-3256: the log's live videos and links, read by the caller at the Undo tap
  // (`readRemovableLinkCounts`), because a link can land on a just-written log while its
  // Undo is up (Log it now, Share to Culprit). Named with Remove's own phrase; null is a
  // failed read, said hedged; absent or zero reads exactly as before links existed.
  linkCounts?: RemovableLinkCounts | null,
): { title: string; body: string } | null {
  const clause = takesWithItClause({
    hasAttachment: record.hasAttachment,
    hasNote: record.hasNote,
    ...(linkCounts === undefined ? {} : { linkCounts }),
  });
  if (!clause) return null;
  // CUL-3264 (PM ruling (b), 2026-12-21): links alone never raise the confirm. A pasted
  // address is recreatable (the clip still lives at its host), and C-21 earns the one-tap
  // Undo by exactly that; the Removed line names them instead (`undoLinksGone`). A phone
  // clip is not (Culprit's trimmed copy is the only one), and an unread count may hide one,
  // so either still asks. When the gate does fire its body names every item, links too.
  if (undoLinksGone(record, linkCounts) > 0) return null;
  // The named card's record carries its type label; the sheet's beat carries none, and
  // keeps the generic title rather than guessing one.
  const label = record.record?.kind === 'event' ? record.record.typeLabel : null;
  return {
    title: label ? `Remove this ${label.toLowerCase()}?` : REMOVE_TITLE,
    body: clause,
  };
}

/**
 * The links a one-tap Undo takes without asking (CUL-3264): the log's live links when they
 * are ALL it carries beyond the event itself (no photo, no note, no phone clip, and a count
 * that was read). Zero whenever `undoGateCopy` asks first, so the Removed line names links
 * only on the path where no confirm already did.
 */
export function undoLinksGone(
  record: { hasAttachment?: boolean | null; hasNote?: boolean },
  linkCounts?: RemovableLinkCounts | null,
): number {
  // An unread photo (null) may be there, so it takes nothing silently, as an unread count.
  if (!linkCounts || record.hasAttachment !== false && record.hasAttachment !== undefined) return 0;
  if (record.hasNote || linkCounts.videos > 0) return 0;
  return Math.max(0, linkCounts.links);
}

/**
 * What goes with a removed log beyond its photo and note (CUL-3244): its live phone clips
 * (videos) and pasted addresses (links), counted by `lib/removeLinkCounts.ts`. Declared HERE,
 * not imported from the reader, so this module's import closure never reaches the links
 * module: the banned readers in `guards/eventLinksReaders.test.ts` may import this file.
 */
export interface RemovableLinkCounts {
  videos: number;
  links: number;
}

/**
 * The log's live videos and links, named as one phrase (CUL-3244; spec §5.2, last bullet:
 * *…and its 2 videos and links.*). A phone clip is a video and a pasted address is a link,
 * by the item's source, so a log holding only links never says it holds videos. `null`: the
 * count could not be read, so the phrase says any go, never nothing (C-12). Zero of both:
 * no phrase, and the confirm reads as it did before links existed.
 */
function linksPhrase(counts: RemovableLinkCounts | null): { text: string; plural: boolean } | null {
  if (counts === null) return { text: 'any videos or links on it', plural: true };
  const { videos, links } = counts;
  const total = videos + links;
  if (total <= 0) return null;
  if (videos > 0 && links > 0) return { text: `its ${total} videos and links`, plural: true };
  const noun = videos > 0 ? 'video' : 'link';
  return total === 1 ? { text: `its ${noun}`, plural: false } : { text: `its ${total} ${noun}s`, plural: true };
}

/** "The photo you attached and the note you wrote go with it.", or null with nothing. */
function takesWithItClause(record: {
  hasAttachment?: boolean | null;
  hasNote?: boolean;
  /** Absent: the caller counted nothing, and no phrase is added (the Undo gate before CUL-3256). */
  linkCounts?: RemovableLinkCounts | null;
}): string | null {
  // null: the photo could not be checked. The confirm then says any photo goes, never
  // nothing: silence would read as "no photo" (C-12) over one that may be there.
  const links = record.linkCounts === undefined ? null : linksPhrase(record.linkCounts);
  // Neither the photo nor the items could be read: one hedge, never "any … on it" twice.
  const bothUnread = record.hasAttachment === null && record.linkCounts === null;
  const takesWithIt = [
    bothUnread ? 'any photo, videos or links on it'
      : record.hasAttachment ? 'the photo you attached' : record.hasAttachment === null ? 'any photo on it' : null,
    record.hasNote ? 'the note you wrote' : null,
    links && !bothUnread ? links.text : null,
  ].filter((x): x is string => x !== null);
  if (takesWithIt.length === 0) return null;
  // "A and B", "A, B and C": three facts joined by "and" twice read as a run-on.
  const clause = takesWithIt.length > 1
    ? `${takesWithIt.slice(0, -1).join(', ')} and ${takesWithIt[takesWithIt.length - 1]}`
    : takesWithIt[0];
  // A lone plural phrase ("its 2 videos and links") is plural too: never "…links goes".
  const verb = takesWithIt.length > 1 || ((links?.plural || bothUnread) && takesWithIt.length === 1) ? 'go' : 'goes';
  return `${clause.charAt(0).toUpperCase()}${clause.slice(1)} ${verb} with it.`;
}

/** A record a Remove confirm is about: its type, and the two columns a note can live in. */
export interface RemovableRecord {
  event_type: string;
  notes?: string | null;
  look_note?: string | null;
  /** The record's own pet, so the confirm names whose record goes (C-9). */
  pet_id?: string | null;
  occurred_at?: string | null;
  /** As stored: a TEXT column, read for its two non-witnessed values only. */
  occurred_at_confidence?: string | null;
}

/**
 * Does this record carry words the owner wrote? (CUL-1125)
 *
 * An event's own `notes` (the log sheet's note field, the editor's, a weigh-in's), or a
 * look's `look_note`: a look's note lives on its child, and the parent's `notes` is NULL
 * by CHECK (T-22). Both columns are read rather than one chosen by type, because the
 * question is whether any text goes with the record, and whichever column holds it,
 * it does. Whitespace is not a note.
 */
export function eventHasNote(record: RemovableRecord): boolean {
  return !!(record.notes?.trim() || record.look_note?.trim());
}

/**
 * What a Remove confirm says: the record screen's and today's History's (CUL-1125).
 *
 * The first sentence names the record; the second IS the Undo gate's body, so one act
 * reads the same from every door out of a record (C-21: the card's Undo, the sheet's
 * beat, both Removes). Before this the two Removes named a look's note and nothing else,
 * so a meal whose note the owner typed went with no word about it, and History named no
 * photo at all.
 *
 * `hasAttachment` is REQUIRED, and the caller must ASK THE RECORD for it (the record
 * screen's CUL-825 re-check; History's read): a default here would decide the disclosure
 * for every caller that forgot (C-37). The note needs no read, because both of its
 * columns arrive on the row the confirm is about.
 *
 * The SUBJECT is named per type because the sentence was written for noun labels and a
 * look's is "Noticed" (CUL-869): "the Noticed" is not English, so a look is "what you
 * noticed" and every other type reads as it always has.
 */
export function removeConfirmCopy(
  record: RemovableRecord,
  // `hasAttachment` null: the record could not be asked (a failed read). Said, hedged.
  // `linkCounts` is REQUIRED for the same reason (CUL-3244): the caller asks the record
  // (`readRemovableLinkCounts`) at the tap, and null is a failed read, said hedged.
  facts: { hasAttachment: boolean | null; linkCounts: RemovableLinkCounts | null; petName?: string },
): { title: string; body: string } {
  // CUL-1909 P5: the confirm names which record goes, by its pet, its type and its time.
  // The pet is the RECORD's (C-9), resolved from its own pet id when the caller has not
  // already resolved it; a blank resolves to "your pet", never to the active pet.
  const pet = facts.petName?.trim()
    || resolveRecordPetName(usePetStore.getState().pets, record.pet_id ?? null);
  // A guessed or ranged time keeps to its date: a clock time would claim a precision the
  // record does not hold (C-10).
  const at = record.occurred_at ? new Date(record.occurred_at) : null;
  const when = at && Number.isFinite(at.getTime())
    ? record.occurred_at_confidence === 'estimated' || record.occurred_at_confidence === 'window'
      ? formatRecordDate(at)
      : formatRecordWhen(at)
    : null;
  const lead = isLookRow(record)
    ? `What you noticed about ${pet}${when ? ` on ${when}` : ''} leaves the history.`
    : `${pet.charAt(0).toUpperCase()}${pet.slice(1)}’s ${recordTypeWord(record.event_type)}${when ? ` from ${when}` : ''} leaves the history.`;
  const clause = takesWithItClause({
    hasAttachment: facts.hasAttachment,
    hasNote: eventHasNote(record),
    linkCounts: facts.linkCounts,
  });
  return {
    title: removeTitleFor(isLookRow(record) ? 'check_in' : record.event_type),
    body: clause ? `${lead} ${clause}` : lead,
  };
}
