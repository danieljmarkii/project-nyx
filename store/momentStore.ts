import { create } from 'zustand';
import { commitRoutine, commitSymptom, destructiveConfirm, selectChip } from '../lib/haptics';
import { reverseLoggedEvent } from '../lib/undoLog';
import { forgetFlaggedFoodInTrial } from '../lib/trialContaminant';
import { useEventStore } from './eventStore';
import type { IntakeRating } from '../components/log/IntakeChipRow';
import type { DoseAdherence } from '../components/log/AdherenceChipRow';
import type { DoseVehicle, DoubleDoseResult } from '../lib/medications';
import type { LogTimeTrialFlag } from '../lib/trialContaminant';
import type { CardBowl } from '../lib/mixCard';
import type { LoggedRecord } from '../lib/completionCard';
import type { FloorAnnouncement } from '../lib/incidentFloorPreview';
import { recordShownTiers } from '../lib/incidentTierShown';
import { doseCelebrates } from '../lib/commitTone';
import {
  bindCardHideClock,
  bindSnackbarBerth,
  type CardHideClock,
  isSnackbarAssistive,
  SNACKBAR_ASSISTIVE_DWELL_MS,
} from './snackbarStore';

// The earned completion surface, played after a successful log on any path so
// the fastest taps get the same closure as the full flow (B-063). One store
// drives two presentations (B-064):
//
//   - 'named' — the R1 NAMED CARD (CUL-606): the warmed bottom card, over a
//     dimmed Home, for every full-screen commit that isn't a meal or a dose —
//     symptom logs and weight checks. It speaks the record's own sentence
//     ("Vomit · found by 5:33 PM", "Weight · 12.4 lbs") derived through
//     lib/completionCard, plus "Saved to {pet}'s record", and carries Change
//     time. Tone-aware per the Designer decision (2026-06-07):
//       · 'celebrate' — the warm-gold beat. For routine / non-symptom logs,
//         where confirming the act of tracking is a small reward.
//       · 'calm' — the same mark WITHOUT the festive gold, for symptom logs
//         (every SYMPTOM_TYPES leaf), an unclassified Other (CUL-1632,
//         `commitToneOf`) and weight checks: we acknowledge
//         the log quietly and never celebrate a worrying event, and a weight is
//         never a number to congratulate (Principle 4; the Calm/Oura bar).
//     Rendered by <NamedCompletionCard/>.
//
//     THIS REPLACED THE FULL-SCREEN WHITE TAKEOVER (the old 'beat' payload +
//     <CompletionMoment/>, retired 2026-08-23). That surface flashed the entire
//     screen solid white for 1.4s and blocked input — a camera flash for the
//     owner logging a 2am vomit one-handed in a dark bedroom, and the single
//     worst moment in Jordan's capture brief. It also threw away the sentence:
//     the app knew exactly what it had saved and said "Logged".
//
//   - 'meal' — a NON-BLOCKING warmed bottom card that carries the same gold
//     warmth PLUS the meal follow-ups: the optional WSAVA intake chip row and a
//     subtle "Change time" affordance. This replaces the old standalone post-log
//     toast so a meal log is ONE warm surface, not a full-screen beat chased by a
//     separate toast (B-064). Rendered by <MealCompletionCard/>.
//
//   - 'medication' — the dose sibling of 'meal' (B-117 PR 3): the same warmed
//     bottom card carrying the adherence chip row (given / partial / missed /
//     refused) as the confirm-over-entry follow-up to a one-tap dose log.
//     Rendered by <MedicationCompletionCard/>.
//
// All three presentations are interactive bottom cards; none of them takes the screen.
// "Intake is not preference" is preserved end to end — intake stays optional,
// default-null, never pre-stamped, captured at peak recall. B-064 changed the
// carrier surface, NOT the capture; B-014's three Designer conditions carry over
// unchanged (skippable, default-null, visually subordinate to the logged act).
export type MomentTone = 'celebrate' | 'calm';

export interface NamedPayload {
  kind: 'named';
  tone: MomentTone;
  eventId: string;
  // The pet this record was written for, captured at log time (immutable) — the
  // same reason MealPayload carries it. The card names THIS pet in "Saved to
  // {pet}'s record", never a re-read active pet: a queue-then-switch would
  // otherwise print another animal's name on a card about this one.
  petId: string;
  // ISO UTC of the logged event's occurred_at.
  occurredAt: string;
  // What was written — structured, never a pre-composed display string, so no
  // log path can hand this card a bare "Logged". The sentence is derived from it
  // through lib/completionCard → lib/logCopy → describeOccurredAt (§5's sentence
  // rule; see that module's header for why the shape is the enforcement).
  record: LoggedRecord;
  // WEIGHT ONLY (CUL-641) — the `pets.weight_kg` snapshot this reading displaced
  // when it was written, captured at the log site from the write-time pet.
  //
  // It lives here and NOT on `LoggedRecord` deliberately: that type is the
  // sentence source and carries only what the ROW says (CUL-606's shape rule), and
  // a displaced denormalized snapshot is a side-effect ledger, not part of the
  // record. Putting it there would also make it reachable by
  // `summarizeLoggedRecord`, which has no business knowing it.
  //
  // Undo needs it because on a first-ever weigh-in there is no remaining reading
  // to reconcile to, and the profile weight this log overwrote is the only correct
  // answer. ABSENT and `null` mean different things — absent is "nobody knows",
  // `null` is "it was genuinely unset" — so this is read with an explicit
  // `undefined` check, never `?? null`.
  previousSnapshotKg?: number | null;
  // CUL-3352 — what the save moved the profile weight to (`SavedWeight.snapshotWrittenKg`).
  snapshotWrittenKg?: number;
  // CUL-645 — whether this record carries a photo, so the card can gate Undo
  // behind a confirm that NAMES what is about to go (§ the ruling on this issue).
  //
  // Here and not on `LoggedRecord`, for the same reason `previousSnapshotKg` is:
  // that type is the SENTENCE source and carries only what the row says (CUL-606's
  // shape rule). An attachment is not part of the sentence — "Vomit · found by
  // 5:33 PM" is the same sentence with or without a photo — and putting it there
  // would make it reachable by `summarizeLoggedRecord`, which has no business
  // knowing it.
  //
  // Optional because only ONE log path can produce it. A weigh-in has no attach
  // affordance, and neither does the meal or dose card's path (food-capture and
  // medication-capture shoot to `nyx-food-photos` / drug-label extraction, never
  // `event_attachments`), so absent and `false` mean the same thing here — unlike
  // `previousSnapshotKg`, where the key's PRESENCE is itself the fact.
  hasAttachment?: boolean;
  // CUL-869 — whether this record carries a NOTE, so the card can gate Undo behind
  // a confirm that names it (T-22, C-21). The exact sibling of `hasAttachment`, one
  // field over, and here rather than on `LoggedRecord` for the identical reason:
  // that type is the SENTENCE source and carries only what the row says. "Mochi ·
  // off, didn't want the walk · 7:12" is the same sentence with or without a note,
  // and `summarizeLoggedRecord` has no business knowing about one.
  //
  // The look is why the field exists (the full log form's symptom, Other and weight
  // paths pass it too since CUL-2197): a look's note is the owner's own words about her animal, written in a moment she
  // will not reconstruct, and nothing in the app surfaces a removed one. The event
  // itself is re-loggable from what she saw; the sentence she wrote about it is not.
  // Optional, and absent means the same as `false` — every path that cannot carry a
  // note simply omits it.
  hasNote?: boolean;
  // Engines v3 PR-28b (CUL-1436; spec §6 item 3, §8.5) — a vomit read this log raised to a
  // call: the log's own read (a vomit), or an earlier one in its bout (a lethargy log, a
  // third vomit). Set at show time from the phone's preview, or patched in when the
  // server's re-check lands (`patchFloorLine`). Absent means nothing to say, and is never
  // an all-clear: the floor is raise-only and says nothing calm.
  floorLine?: FloorAnnouncement | null;
  // CUL-1835, frame D0 — a photographed vomit or stool logged while the owner has not
  // answered the AI question. The card offers the read ("Photo saved. Want an AI to
  // describe it?") and opens the record, where the question is asked; the card never asks
  // it. Absent means no offer. A floor line outranks it: a call keeps the card's one slot.
  offerRead?: boolean;
}

export interface MealPayload {
  kind: 'meal';
  eventId: string;
  // The pet this meal was logged for, captured at log time (immutable). Carried so
  // the "+ gave a med with this" combo (B-156 PR B2b) can bind its linked dose to the
  // SAME pet as the meal — the migration-023 same-pet trigger requires it — using the
  // meal's pet rather than a re-read active pet that could have been switched (the
  // multi-pet wrong-pet guard, queue-then-switch edge).
  petId: string;
  // ISO UTC of the logged event's occurred_at.
  occurredAt: string;
  // food_items.food_type of the just-logged food, or null if unclassified.
  // Drives whether the intake chip row renders — 'meal' and 'treat' get it
  // (B-014; treats added 2026-05-23). 'other' and null opt out.
  foodType: 'meal' | 'treat' | 'other' | null;
  // Brand + product of the just-logged food, surfaced as a one-glance reminder
  // of what was logged. Optional/nullable: unnamed foods fall back to "Logged".
  foodBrand?: string | null;
  foodProductName?: string | null;
  // B-568 — food_items.format of the just-logged food. Brand + product do NOT identify
  // a food: a prescription line stocked wet and dry shares both, so the confirmation
  // could not name which one it had just recorded. Optional/nullable like the pair above.
  foodFormat?: string | null;
  // In-flight intake rating. Starts null; updated optimistically via
  // patchIntakeRating when the owner taps a chip.
  intakeRating: IntakeRating | null;
  // B-351 slice 4 / B-693 — the Tier-2 log-time trial heads-up, resolved by
  // evaluateMealLogTimeFlag AFTER the meal was committed and patched in at show
  // time. One of two kinds (the union): the CONTENTS flag ("this has chicken")
  // stays passive prose, and the MEMBERSHIP flag ("this isn't on the trial list",
  // B-693) adds one affordance — the "+ Add to the trial list" line into the
  // shipped confirm sheet. Absent/null means nothing to say, which is NEVER an
  // all-clear: the evaluator returns null for every uncertainty too (offline,
  // unread panel, no trial, stale trial), so the card must not — and does not —
  // render any negative form. Neither kind ever gates the log (Principle 1 — the
  // log stays one tap; the meal is already saved before this resolves).
  trialFlag?: LogTimeTrialFlag | null;
  // Engines v3 PR-28b — a meal re-checks the vomits around it, and a raise the server
  // finds is said here (NamedPayload's field, same meaning).
  floorLine?: FloorAnnouncement | null;
  // Mixed meals row 5 (CUL-2054) — set when this meal is a MIXED BOWL: the foods and shares
  // just written, so the title names the bowl and the mixing slot becomes the stepper.
  // Absent on a plain meal, which renders exactly as before.
  bowl?: CardBowl | null;
}

export interface MedicationPayload {
  kind: 'medication';
  eventId: string;
  // The pet + drug this dose was written for, captured at log time (immutable) — the
  // same reason MealPayload carries petId. Both are needed to RE-RUN the §6.4
  // double-dose check when the owner changes adherence ON the card: a downgrade to
  // missed or refused must be able to CLEAR a note the card is already showing, rather
  // than leave it standing over a dose the owner just said did not go in.
  // medicationItemId is null for a typed-in course's dose; since CUL-572 the check reads
  // the dose's own course off its row, so it still fires there.
  petId: string;
  medicationItemId: string | null;
  // ISO UTC of the logged dose's occurred_at.
  occurredAt: string;
  // The OWNER-FACING drug name for the card's "Logged · {drug}" line — a one-glance
  // reminder of what was logged. Resolved at the call site through drugDisplayName
  // (B-171: brand when present, generic otherwise), so this field carries a
  // display-ready string, exactly like pairedFoodName below — the card renders it and
  // never re-derives a name.
  drugName: string;
  // In-flight adherence. Unlike intake (which starts null), a one-tap dose log
  // starts 'given' — the owner's affirmative tap = "I gave this dose." Updated
  // optimistically via patchAdherence when the owner downgrades on the card.
  adherence: DoseAdherence | null;
  // In-flight dose vehicle (B-156 Slice B). Starts null — the one-tap path doesn't
  // ask, and an unrecorded vehicle is a clean NULL (it's descriptive, never inferred).
  // Optionally set via patchHowGiven when the owner taps the card's vehicle chips.
  // For a combo dose (B-156 PR B2b) it starts at the vehicle inferred from the food
  // (in_food / in_treat), pre-selected on the card for the owner to confirm or change.
  howGiven: DoseVehicle | null;
  // B-156 Slice C (the combo) — when this dose was logged WITH a meal/treat (the
  // "+ gave a med with this" path), the co-logged food's display name, so the
  // completion card frames it as "Logged together · {drug} · with {food}" — the link
  // made legible. Absent/null for a standalone dose, which renders the normal
  // "Logged · {drug}" header. Display-only context; the authoritative link lives on
  // the dose's paired_event_id (written by insertMedicationDose), not here.
  pairedFoodName?: string | null;
  // B-156 PR B3 — the linked vehicle's intake rating at log time (the WSAVA scale,
  // refused/picked/some/most/all), or null for a standalone dose / unrated vehicle.
  // Typed loosely as the stored TEXT (not the IntakeRating union) because it's a raw
  // snapshot of meals.intake_rating, consumed only through the garbage-safe
  // isComboDoseInDoubt — a stray/legacy value can never fabricate an in-doubt state.
  // The card derives the IN-DOUBT state from this + adherence: a refused/picked vehicle
  // with a null adherence sharpens the prompt to "Did {pet} still get it?" and never
  // pre-lights a 'given'. Authoritative vehicle truth is re-read live at the resurface
  // surfaces (History row + detail note); this is the snapshot the card uses.
  vehicleIntake?: string | null;
  // B-157 (CUL-284) — the §6.4 double-dose check for THIS dose, resolved by
  // getDoubleDoseFlag AFTER the dose was committed and patched onto the card that is
  // already showing (the meal card's trialFlag shape). Absent/null means the check
  // has not resolved, or found nothing — which is NEVER an all-clear: the detector
  // deliberately UNDER-fires (a wide-gap double on a sparse schedule is not flagged;
  // see lib/medications.ts), so the card must not — and does not — render any
  // negative "no repeat" form. Purely informational and non-blocking: the dose is
  // already saved, the note asks nothing, and its durable home is the dose's detail
  // screen, which recomputes it on every focus.
  doubleDose?: DoubleDoseResult | null;
  // CUL-1691 §2.3 — the log-time double-dose check has finished, whatever it found
  // (a conflict, nothing, a failure, a result dropped because the owner changed the
  // answer). The one read the gold waits on: a given dose's halo never mounts before
  // this, so a conflict landing a beat later cannot take back gold the card just gave.
  // Absent means "not yet", which fails toward calm.
  doubleDoseSettled?: boolean;
}

export interface LookPayload {
  kind: 'look';
  eventId: string;
  // The pet the look was written FOR, captured at the first chip tap (T-11) and
  // carried here so nothing downstream re-reads `activePet`. The card's own two-pet
  // test pins the capture; this field is what makes the beat and the Undo describe
  // the same animal the write did.
  petId: string;
  // ISO UTC of the look's occurred_at.
  occurredAt: string;
  // What was written, in the same shape `looks` holds it: the outcome decides the
  // phrase (an observed-absence row is the one thing that may read "nothing
  // unusual", §5.6) and the words are the record's own, in the order chosen.
  outcome: 'observed' | 'nothing_unusual';
  words: readonly string[];
  // CUL-869's sibling field on NamedPayload, here for the same reason: a look
  // carrying a note is not recreatable, so N-4b's Undo confirms and names it. Absent
  // means the same as false — N-4a writes no notes, so no path here sets it yet.
  hasNote?: boolean;
}

export interface SheetBeatPayload {
  kind: 'sheetBeat';
  // The R2 beat's own tone split — the same two values R1 carries, for the same
  // reason: a symptom log is acknowledged, never congratulated (Principle 4). Read
  // by playCommitHaptic, so the sheet's beat inherits §5.6 from the register
  // instead of re-implementing it (it used to fire its own).
  tone: MomentTone;
  eventId: string;
  // ISO UTC of the logged event's occurred_at. The value the beat's sentence was
  // composed from at commit time, carried so this payload is the same shape as its
  // four siblings and `patchOccurredAt` has something true to patch.
  occurredAt: string;
  // CUL-645 / CUL-869 — what this removal would take with it that the owner cannot
  // make again. Same two fields, same meaning and the same absent-means-false, as on
  // NamedPayload; the sheet confirm is the one path that can produce BOTH (it offers
  // a photo and a note on the same screen), so the gate composes them rather than
  // branching (`undoGateCopy`).
  hasAttachment?: boolean;
  hasNote?: boolean;
  // Engines v3 PR-28b — NamedPayload's field, for the sheet's own vomit and lethargy logs.
  floorLine?: FloorAnnouncement | null;
  // CUL-1835, frame D0 — NamedPayload's field: the sheet is the default symptom path.
  offerRead?: boolean;
  // CUL-3352, a weight — NamedPayload's field, with its meaning: absent is "nobody knows",
  // `null` is "it was genuinely unset". The profile weight the save replaced, for Undo.
  previousSnapshotKg?: number | null;
  // CUL-3352 — what the save moved the profile weight to (`SavedWeight.snapshotWrittenKg`).
  snapshotWrittenKg?: number;
  // CUL-3352 — this beat draws a door beside Undo (*See it in History*), so there is a
  // choice to read, not only a receipt: it takes the named card's window.
  hasDoor?: boolean;
}

export type MomentPayload =
  | NamedPayload | MealPayload | MedicationPayload | LookPayload | SheetBeatPayload;

interface ShowOpts {
  delayMs?: number;
  durationMs?: number;
}

/**
 * What `undo()` did, so a card can tell a real failure from a no-op.
 *
 * 'removed'  — the event is soft-deleted; the card is showing its removal line.
 * 'failed'   — the local write threw. The card is unchanged and the caller owes
 *              the owner a word (a silent no-op here would read as "removed").
 * 'ignored'  — nothing to undo (no card, already removed, a second tap racing
 *              the first). NOT a failure, and must never surface an error.
 */
export type UndoResult = 'removed' | 'failed' | 'ignored';

interface MomentState {
  visible: boolean;
  payload: MomentPayload | null;
  // CUL-612 — the card has been undone and is showing its removal line instead of
  // its confirmation. Reset by present(), so it describes THIS card only.
  removed: boolean;
  // CUL-1691 §2.3 — the record an Undo has been tapped on, from the tap (set in the
  // same synchronous block as the in-flight latch, before its await) until the next
  // card or a failed reversal. While it names the card's record, the card is inert:
  // every write and door returns early, and nothing visual changes, because a
  // reversal is never shown before it has happened (CUL-612). `removed` takes over
  // once it has.
  undoing: string | null;
  // CUL-3161 — a card asked for and not yet revealed (the picker path reveals ~450ms late,
  // behind its dismissing modal). Set by present() at the call, cleared by its reveal, a
  // superseding present() or hide(). Home's Today card holds this record out of the day
  // from the call, so its row never shows before the card and then disappears under it.
  incoming: MomentPayload | null;
  // CUL-1691 §2.5 — re-arm the "Removed" dwell from the frame the line LANDS. Refused
  // unless this exact card is visible and undone: the store decides from the `removed`
  // fact, never from a flag the caller passes (B-157). Arms through `armHide` directly,
  // never `rescheduleHide`, whose double-dose (7s) and floor-line (8s) floors would hold
  // a 2.4s "Removed" far past the log it reversed.
  armRemovedDwell: (eventId: string) => void;
  // The R1 named card (CUL-606) — symptom logs + weight checks. Takes the
  // RECORD, not a sentence: the card derives what it says (§5's sentence rule).
  showNamed: (payload: Omit<NamedPayload, 'kind'>, opts?: ShowOpts) => void;
  // Warmed bottom card carrying intake + "Change time" (meal / treat logs, B-064).
  showMeal: (payload: Omit<MealPayload, 'kind'>, opts?: ShowOpts) => void;
  // Warmed bottom card carrying the adherence chip row (dose logs, B-117 PR 3).
  showMedication: (payload: Omit<MedicationPayload, 'kind'>, opts?: ShowOpts) => void;
  // The daily look's beat (CUL-871 / N-4a) — and the one presentation in this store
  // that renders NO bottom card. Deliberate, and the reason is the spec's, not a
  // shortcut: R14 puts the look's arrival INSIDE the Noticed card, as the day's
  // newest entry in its own today list, with Undo holding where the row's chevron
  // will be. A bottom card over Home would be a second surface describing a row the
  // owner is already looking at — the same argument that makes the med strip's
  // confirm an in-place beat (§5 R2).
  //
  // What it is here FOR is everything the register owns and a card in `components/`
  // must not re-implement: the five-second dwell, the staleness guard on Undo, the
  // `removed` swap, and `undo()`'s single route through `reverseLoggedEvent` (C-20).
  // `LookCard` renders off `payload` + `removed`; the three root cards each gate on
  // their own kind, so nothing else paints.
  showLook: (payload: Omit<LookPayload, 'kind'>, opts?: ShowOpts) => void;
  // The R2 IN-SHEET BEAT (CUL-964) — the log sheet's mint check, and the second
  // presentation here that paints no root card. It cannot use one: every card in
  // `components/ui/` is mounted at the app root, which renders UNDER the sheet's
  // <Modal>, so `components/log/SheetLogBeat.tsx` draws it inside the sheet and
  // reads `payload` + `removed` the way `LookCard` does (C-33 — what varies is who
  // paints it, never who owns the reversal).
  //
  // WHY IT IS HERE AT ALL, having managed without for three PRs: the beat had no
  // Undo, and at GA the sheet is the DEFAULT symptom path — so the register's house
  // rule ("Undo renders unconditionally; an affordance that disappears on the records
  // that need it most is not a safety net") was about to stop holding on the path most
  // owners use. `undo()` refuses on `!payload`, so reaching the one shared reversal
  // (C-20) means being a presentation of this store, not a component with its own
  // soft-delete. It inherits the dwell clock, the pause, the staleness guard and the
  // commit haptic with it — four rules the beat was re-deriving or missing.
  showSheetBeat: (payload: Omit<SheetBeatPayload, 'kind'>, opts?: ShowOpts) => void;
  hide: () => void;
  // CUL-1635 — clear the FAB's corner because the owner just opened the FAB. See
  // isCornerCardUp for the why. 'clear': nothing was there. 'dismissed': a card was, and
  // is gone. 'held': a card is there that must not go yet (an unread safety note, or an
  // Undo mid-write), so the fan must not open over it either.
  dismissCornerCard: () => CornerResult;
  // CUL-612 — reverse the log this card is announcing: soft-delete the event, drop
  // it from Today, and swap the card to its removal line for a short read.
  //
  // It lives HERE rather than in the three cards for the same reason the commit
  // haptic lives in present(): a future log path should inherit Undo by virtue of
  // showing a card at all, and the invariants below should be stated once.
  //
  // TAKES THE EVENT ID THE CARD RENDERED, and refuses if it is no longer the one
  // on screen — the same contract patchTrialFlag and patchDoubleDose carry, for
  // the same reason, and this is the action that most needs it. `present()` swaps
  // the payload IN PLACE, so a second log completing between the paint the owner
  // is looking at and the touch-up that fires would otherwise delete the row that
  // replaced it: an irreversible action against a record the owner never saw.
  // Found by the access-control red-team, which noted this was the only unguarded
  // action in a store that guards every patch. The cards' own "Change time" save
  // was the same hole one layer out — it read `payload.eventId` live at save time
  // against a draft seeded from the previous payload — and carries the same guard
  // since CUL-709 (`pickerFor` on the meal and dose cards).
  undo: (eventId: string) => Promise<UndoResult>;
  // Mutates the in-flight card's occurredAt after a "Change time" edit so the
  // card reflects the new time before dismissing. All three cards carry a
  // "Change time" backfill affordance (the dose card gained it to match the meal
  // card; the named card gained it when it replaced the takeover, which offered
  // none at all).
  patchOccurredAt: (occurredAt: string) => void;
  // Re-states the NAMED card's record after a time edit that legitimately moved
  // the B-010 columns. No-op on the other payloads.
  patchRecord: (record: LoggedRecord) => void;
  // Mutates the in-flight MEAL card's intakeRating after a chip tap. Pair with
  // rescheduleHide() for a visible confirmation window. No-op on a beat payload.
  patchIntakeRating: (rating: IntakeRating | null) => void;
  // B-351 slice 4 — land the trial-contaminant heads-up on a card that is ALREADY
  // showing. The card fires the instant the meal is written; the check (which may
  // need one network round-trip on a cold cache) patches in when it resolves, so
  // nothing about the log path ever waits on it. Guarded by eventId: a second log
  // during the wait replaces the payload, and a late answer for the PREVIOUS meal
  // must not decorate the new one. Returns whether it landed, so the caller only
  // spends rule 3's one-per-food budget on a heads-up actually rendered. Takes
  // either kind of the log-time union (contents or membership, B-693).
  patchTrialFlag: (eventId: string, flag: LogTimeTrialFlag) => boolean;
  // Mixed meals row 5 (CUL-2086) — the heads-up after a BOWL EDIT on a showing card. Unlike
  // patchTrialFlag it may REPLACE what the card shows, in exactly two cases: the shown
  // flag's food has left the bowl, or the re-run's flag is stronger (contents over
  // membership). A null flag with the shown food gone clears the stale line. Returns what
  // landed and what it displaced, so the caller gives the displaced food its warning back
  // and spends the new one only when it is on screen.
  patchBowlTrialFlag: (
    eventId: string,
    flag: LogTimeTrialFlag | null,
    bowlFoodIds: readonly string[],
  ) => BowlFlagPatch;
  // Engines v3 PR-28b (CUL-1436) — land a raised read's sentence on the card of the log
  // that raised it, when the server's re-check answers after the card appeared. The
  // patchTrialFlag guards: the card for THIS event, visible, not undone. Holds the card
  // for FLOOR_LINE_DWELL_MS (a floor on every later reschedule, like the double-dose
  // note's). Returns whether it landed, so the caller records the tier as said only then.
  patchFloorLine: (eventId: string, line: FloorAnnouncement) => boolean;
  // Mixed meals row 5 — the stepper's optimistic write: the card's bowl moves the moment
  // the owner taps, and the caller reverts it if the write fails. Same guards as every
  // patch: this meal's card, visible, not undone. Returns whether it landed.
  patchMealBowl: (eventId: string, bowl: CardBowl, opts: { tick: boolean }) => boolean;
  // Mutates the in-flight MEDICATION card's adherence after a chip tap. Pair with
  // rescheduleHide() for a visible confirmation window. No-op on other payloads.
  patchAdherence: (adherence: DoseAdherence | null) => void;
  // Mutates the in-flight MEDICATION card's vehicle (how_given) after a chip tap.
  // null clears it (optional row). Pair with rescheduleHide(). No-op on other payloads.
  patchHowGiven: (howGiven: DoseVehicle | null) => void;
  // B-157 (CUL-284) — land the §6.4 double-dose check on a medication card that is
  // ALREADY showing (the patchTrialFlag shape). Takes the WHOLE result, not just a
  // conflict, because this is also the CLEAR path: re-running the check after the
  // owner downgrades adherence off 'given' returns a no-conflict result, and patching
  // that is what retires a note the card is already showing. Extends the dwell itself
  // on a conflict — see MEDICATION_FLAGGED_DURATION_MS. Returns whether it landed.
  //
  // THREE preconditions, all of them load-bearing:
  //   • eventId — a late answer for the PREVIOUS dose must never decorate the dose
  //     that replaced it.
  //   • visible — a dismissed card is not patched (no safety prose during the fade).
  //   • computedForAdherence — the adherence the result was computed AGAINST must
  //     still be the one on the card. Every caller fires an independent async read, so
  //     two quick chip taps have two rechecks in flight with no ordering guarantee
  //     between them; without this, a Given→Missed pair whose reads resolve out of
  //     order leaves the CONFLICT note standing over a dose the owner just marked
  //     missed — a false claim about the record, and the exact staleness this whole
  //     recompute path exists to prevent. Rejecting the mismatch is safe because the
  //     tap that caused it fired its own recheck, and that one carries the truth.
  patchDoubleDose: (
    eventId: string,
    result: DoubleDoseResult,
    computedForAdherence: DoseAdherence | null,
  ) => boolean;
  // Reschedules the hide timer to fire `durationMs` from now — used to hold the
  // meal card open ~1.5s after a chip tap so the selection is confirmed visibly.
  // While the dwell is PAUSED this banks the duration instead of arming a timer
  // (see pauseDwell), so a chip's confirm hold cannot restart the clock under the
  // owner's own finger.
  // CUL-1691 §2.3 — the log-time double-dose check reports it has finished, on every
  // exit path. Refused unless this dose's card is visible and not undone, as the
  // conflict patch is.
  markDoubleDoseSettled: (eventId: string) => void;
  rescheduleHide: (durationMs: number) => void;
  // CUL-614 / §5 "Dwell" — the auto-dismiss stops while the owner is touching the
  // card, and any interaction resets it. Called from the card's root touch handlers,
  // never from a press handler: the point is to cover the whole gesture, including
  // the reading pause between two chip taps.
  pauseDwell: () => void;
  resumeDwell: () => void;
}

// Named-card dwell. The retired white takeover held 1.4s — right for a terminal,
// non-interactive flash, wrong for this card: it carries a sentence to read and a
// "Change time" affordance to reach, so it takes the meal card's interactive
// window. The two numbers are the same for the same reason, and neither is a
// "moment" cap any more — the 2s earned-moment ceiling governed a surface that
// OWNED the screen. This one doesn't (see NamedCompletionCard: the scrim is
// pointerEvents="none", Home stays live underneath), so the dwell is sized by
// what there is to do, not by how long the app may hold the owner hostage.
const NAMED_DURATION_MS = 5000;
// Meal-card dwell: longer because it's interactive — the owner needs time to
// read the five WSAVA labels and tap deliberately before it auto-dismisses
// (mirrors the retired toast's 5s window).
const MEAL_DURATION_MS = 5000;
// Meal-card dwell when a B-351 trial-contaminant heads-up is riding along: the
// same card now carries two more lines of prose that the owner has not seen
// before and cannot get back by tapping (the note is passive by design). 7s reads
// them at a calm pace without turning a completion beat into a modal. Applied in
// showMeal rather than at each call site so a future meal-entry path cannot ship
// a flagged card that flashes past — the same can't-forget reasoning that puts
// every meal path through showMeal in the first place.
export const MEAL_FLAGGED_DURATION_MS = 7000;
// Medication-card dwell: same rationale as the meal card — interactive (the
// adherence chip row needs reading + a deliberate tap before auto-dismiss).
const MEDICATION_DURATION_MS = 5000;
// The look's dwell — "the completion system's dwell (five seconds)" (§3.1a, T-15),
// named against the same constant the other three carry rather than a number typed
// into the card. It is the window in which *Undo* holds the slot the row's chevron
// takes afterwards, so it is the whole reversal window an owner gets on this surface:
// the same five seconds every other completion offers, no shorter for being quieter.
export const LOOK_DWELL_MS = 5000;
// The in-sheet beat's dwell (CUL-614's number, now owned here — CUL-964). It is the
// ONE dwell in this store that is not the interactive 5s, and the reason is the
// surface: this beat renders inside an RN <Modal>, so unlike the three bottom cards
// — whose scrim is `pointerEvents="none"` and leaves Home live underneath — it holds
// the owner's screen for as long as it stays. That is what keeps it under the ≤2s
// earned-moment cap (`docs/design-system-migration-plan.md` §6) even now that it
// carries a control to reach: 1800ms reads the record's sentence at a calm pace, and
// an owner who wants longer TOUCHES the beat, which pauses the clock and then hands
// back a full interactive window on release (TOUCH_RESET_DWELL_MS). PM-ruled
// 2026-09-14 against raising the base.
export const SHEET_BEAT_DWELL_MS = 1800;
/** The beat's window: its own, or the named card's when it carries a door to choose. */
export function sheetBeatDwellMs(payload: { hasDoor?: boolean }): number {
  return payload.hasDoor ? NAMED_DURATION_MS : SHEET_BEAT_DWELL_MS;
}
// Medication-card dwell once the B-157 double-dose note is riding along: the card now
// carries a line of safety prose the owner has not seen before and cannot get back by
// tapping (the note is passive by design; its durable home is the dose detail screen).
// 7s reads it at a calm pace without turning a completion beat into a modal — the same
// number, for the same reason, as MEAL_FLAGGED_DURATION_MS.
//
// Applied INSIDE patchDoubleDose rather than at each call site, deliberately: there are
// already two card-showing dose paths (the picker and the regimen card) plus the card's
// own post-downgrade recompute, and a future third could otherwise ship a safety note
// that flashes past in 5s. Same can't-forget reasoning that puts the meal card's
// flagged duration in showMeal instead of its callers.
export const MEDICATION_FLAGGED_DURATION_MS = 7000;
// Engines v3 PR-28b — a card carrying a call it raised (the floor's line) holds at least
// this long, on every presentation, as the double-dose note does: it is a call to a vet the
// owner has not read yet. The sheet's beat included, whose 1.8s base would flash it past.
export const FLOOR_LINE_DWELL_MS = 8000;

/** A floor line is said once a card SHOWS it: record the bout's raised reads then, and only
 *  then (spec §8.7). Fire-and-forget; `recordShownTiers` swallows its own failures. */
function recordFloorLineShown(line: FloorAnnouncement | null | undefined): void {
  if (!line) return;
  void recordShownTiers(
    line.raised.map((r) => ({ eventId: r.eventId, petId: line.petId, tier: r.tier, source: line.device ? 'device' : 'server' })),
  );
}

const FLOOR_RANK = { call_today: 1, call_now: 2 } as const;

// CUL-2086: a contents heads-up names a protein the trial excludes; a membership one says
// only that the food is off the list. The stronger may replace the weaker after a bowl edit.
const TRIAL_FLAG_RANK: Record<LogTimeTrialFlag['kind'], number> = { off_trial_list: 1, off_diet_protein: 2 };

/** What `patchBowlTrialFlag` did: whether the new flag is on screen, and which food's
 *  heads-up it took off the card (null when none). */
export interface BowlFlagPatch {
  landed: boolean;
  displaced: { trialId: string; foodId: string } | null;
}

function carriesFloorLine(payload: MomentPayload | null): boolean {
  if (!payload) return false;
  if (payload.kind === 'named' || payload.kind === 'sheetBeat' || payload.kind === 'meal') return Boolean(payload.floorLine);
  return false;
}
// How long a fire-and-forget flag evaluation waits for the meal card to actually
// appear before giving up (see whenMealCardVisible). Sized well above the picker
// path's ~450ms reveal defer: a card that has not appeared by now was superseded
// by a newer log, and the wait resolves false so the caller skips the patch — and,
// with it, rule 3's ledger spend — rather than hang.
const CARD_REVEAL_WAIT_MS = 3000;

// How long the removal line holds after Undo (CUL-612). Deliberately SHORTER than
// any confirmation dwell: the card is now saying two words about a thing that is
// already gone, and there is nothing left on it to read, tap or answer. Long
// enough to register that the tap took effect, short enough that the reversal
// does not outstay the log it reversed.
export const REMOVED_DURATION_MS = 2400;

// ── The dwell clock (CUL-614 · §5 "Dwell") ──────────────────────────────────
// The auto-dismiss PAUSES while the owner is touching the card, and any interaction
// resets it. The problem it solves is the dose card's: nine chips (four adherence,
// four vehicle, plus the time affordance) inside a 5s window, where each tap re-armed
// only CHIP_CONFIRM_HOLD_MS — so an owner reading the labels before their second tap
// watched the card leave under their finger, and an unanswered adherence row lands
// `unconfirmed` (B-156 G1). That fail-safe is exactly right and is NOT what this
// changes: this buys the owner the time to answer, it does not change what silence
// means.
//
// It lives HERE rather than in each card for the reason the commit haptic does
// (CUL-604): the timer is the store's, so a card that grows a new control inherits
// the pause with it instead of re-deriving a rule about its own dismissal.
//
// Module-scoped, like the timers themselves — none of it is rendered, so putting it
// in the store's state would re-render three cards on every finger-down.
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let showTimer: ReturnType<typeof setTimeout> | null = null;
// The watchdog that force-resumes a pause whose touch-end never arrived (see below).
let pauseCeilingTimer: ReturnType<typeof setTimeout> | null = null;
// Wall-clock deadline of the armed hide, so a pause can bank what was LEFT rather
// than restart from a fixed number. null whenever no hide is armed.
let hideDeadlineAt: number | null = null;
// CUL-3286 — when the live hide was last armed (the card shown, a reschedule, a release after a
// pause). Read-only outside this file, through cardHideClock(): a line waiting on the card counts
// its ceiling from here. Kept through a pause (the card's clock is stopped, not re-armed); a new
// card clears it.
let hideArmedAt: number | null = null;
let dwellPaused = false;
// CUL-3274 — the deadline the hide WOULD have had without the assistive floor. A card that
// holds the FAB's corner for its safety note (dismissCornerCard) holds it only this long, so
// a longer Undo window under VoiceOver never stretches the hold that refuses the next log.
// Equal to hideDeadlineAt whenever assistive tech is off.
let holdDeadlineAt: number | null = null;
// What resumeDwell will arm: the remaining window at pause time, raised by any
// rescheduleHide that arrived while paused (a chip's confirm hold).
let bankedDurationMs = 0;

// What an interaction RESETS the dwell to. All three cards share the same 5s
// interactive dwell, so this is one number rather than a per-kind lookup; a card
// carrying a longer window (the flagged 7s) keeps it, because resumeDwell takes the
// MAX of this and what was banked — the reset is a floor, never a truncation.
const TOUCH_RESET_DWELL_MS = 5000;

// The longest a pause may hold the card open with no touch-end. A touch that begins
// on the card and ends somewhere the card never hears about — a DateTimePicker Modal
// mounting over it mid-gesture, a JS-thread stall that swallows the responder's end
// event — would otherwise strand the card on screen forever, because the hide timer
// is cleared and only resumeDwell re-arms it. Generous enough that no real reading
// pause trips it, short enough that the failure is a card that lingers rather than
// one that never leaves. The pause is a convenience; the dismissal is the contract.
const PAUSE_CEILING_MS = 20000;

function clearPauseCeiling() {
  if (pauseCeilingTimer) { clearTimeout(pauseCeilingTimer); pauseCeilingTimer = null; }
}
// Undo's synchronous re-entry latch (CUL-612). `removed` cannot do this job on its
// own: it is only set AFTER the soft-delete resolves (a reversal must never be shown
// before it has happened), which leaves an await-shaped window in which a second tap
// would issue a second delete. This latches on the first tap instead.
let undoInFlight = false;

function clearTimers() {
  if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  if (showTimer) { clearTimeout(showTimer); showTimer = null; }
  clearPauseCeiling();
  // A new card (or an explicit hide) starts from a clean clock. Without this, a card
  // presented while the previous one was paused would inherit `dwellPaused` and never
  // arm a hide of its own — a finger on a dismissed card silently stranding its
  // successor.
  hideDeadlineAt = null;
  holdDeadlineAt = null;
  hideArmedAt = null;
  dwellPaused = false;
  bankedDurationMs = 0;
}

function clearHideTimer() {
  if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  hideDeadlineAt = null;
  holdDeadlineAt = null;
}

/**
 * Arm the dismiss timer — the ONLY way this module schedules a hide.
 *
 * Two things it does that a bare `hideTimer = setTimeout(...)` did not, both
 * found by the adversarial pass on CUL-612:
 *
 *   1. CLEARS FIRST. `undo()` armed the removal dwell after awaiting the write,
 *      and a chip tap landing DURING that await had already armed its own 1.5s
 *      confirm hold — so two timers ran at once. Every other caller happened to
 *      clear first; the invariant was real but unenforced, and the one path that
 *      broke it was the new one.
 *   2. Nulls the handle ONLY IF IT IS STILL OURS. This is what made (1) escalate
 *      from a redundant timer into a card being killed: the earlier timer fired,
 *      ran `hideTimer = null`, and thereby dropped the module's only reference to
 *      the LATER one. `present()`'s `clearTimers()` then found null and could not
 *      cancel it, so a stray hide from the previous card landed on a brand-new
 *      one ~1s after the owner logged it — the card simply vanished.
 *
 * Both fixes are structural rather than a patch at the call site, so a future
 * scheduling path cannot reintroduce either half.
 *
 * It also records `hideDeadlineAt` (CUL-614), which is what lets `pauseDwell` bank the
 * REMAINING window instead of restarting from a constant. Two PRs extracted this helper
 * independently and each solved a different half; the merged version keeps both, because
 * the CUL-614 half needs a deadline and the CUL-612 half needs the guarded null.
 */
function armHide(
  set: (partial: Partial<MomentState>) => void,
  durationMs: number,
  // What the dwell would be without the assistive floor (CUL-3274); the safety hold's length.
  holdMs: number = durationMs,
) {
  clearHideTimer();
  // An explicit arm SUPERSEDES a pause, and saying so here is what keeps the invariant
  // "a hide is armed ⇒ the dwell is not paused" true by construction rather than by
  // coincidence. It is a no-op on every path but one: `rescheduleHide` banks and
  // returns while paused so it never reaches here, and `present()` has already cleared
  // through `clearTimers()`. The exception is `undo()`, which arms the removal dwell
  // directly — and Undo is a TAP, so `pauseDwell` has already fired on its touch-start
  // and the removal line then unmounts the handler that would have resumed it. Without
  // this, that pause outlives its card, leaving a watchdog to fire ~20s later against a
  // card that is already gone.
  clearPauseCeiling();
  dwellPaused = false;
  bankedDurationMs = 0;
  // CUL-614 — the wall-clock deadline, so `pauseDwell` can bank what was LEFT rather
  // than restart from a fixed number. Set here, in the single place a hide is armed,
  // so it cannot drift from `hideTimer`.
  const now = Date.now();
  hideDeadlineAt = now + durationMs;
  holdDeadlineAt = now + Math.min(holdMs, durationMs);
  hideArmedAt = now;
  const mine: ReturnType<typeof setTimeout> = setTimeout(() => {
    set({ visible: false });
    // The same is-it-still-ours guard as the handle below, for the same reason: a
    // stale timer that nulled the deadline would leave the LIVE hide with no recorded
    // end, and a pause during it would bank 0. That errs toward a longer window (the
    // reset floor still applies), but it is the same class of bug as (2) above and is
    // cheaper to close than to reason about.
    if (hideTimer === mine) { hideTimer = null; hideDeadlineAt = null; holdDeadlineAt = null; }
  }, durationMs);
  hideTimer = mine;
}

// The commit haptic for a payload (CUL-604 · §5.6). Derived from the payload rather
// than passed in by the caller, so a FUTURE log path gets the right haptic by virtue
// of showing a card at all — the same can't-forget reasoning that puts the meal card's
// flagged duration in showMeal rather than at its call sites.
//
// The tone split is the whole point and is not an implementation detail: a 'calm' beat
// is what a symptom log renders, and it takes the SINGLE SOFT TAP, never the success
// double-tap. We acknowledge a 2am vomit log; we never congratulate it (Principle 4 —
// the same rule that withholds the gold glow from that beat).
//
// Dose cards are routine commits by construction, and so is a meal revealed with no
// rating or an eaten one. A meal REVEALED on a refusal is not (CUL-894): the intake
// door (N-3b) writes the owner's "Refused" in its own sheet and reveals this card with
// it lit, so the success double-tap would congratulate her for telling the app her pet
// did not eat — the food-side twin of med-strip §N3 (never a cheery beat over a
// refusal record). 'picked' rides with it: both are the decline arms the intake
// invariant routes toward a health flag, never toward "picky".
//
// Read AT THE REVEAL only. A chip tapped afterwards is a correction on a card whose beat
// already played, and a second buzz would be a second commit that never happened.
function playCommitHaptic(payload: MomentPayload) {
  // T-10 — DONE IS SILENT. Not an oversight and not a tuning choice: a look writes no
  // symptom row, so `commitSymptom` would be a lie about what landed, and
  // `commitRoutine`'s success double-tap would congratulate an owner for telling the
  // app her cat is hiding. Dr. Chen's row 13 (acknowledge, never congratulate) and the
  // PM's expectations-mismatch note (no chip may feel different from another) both
  // land on silence. The chips themselves tick — `selectChip` on every tap, at the
  // call site — so the gesture is heard; the commit is not.
  if (payload.kind === 'look') return;
  // The two tone-bearing payloads, one rule. The R2 in-sheet beat used to fire this
  // split itself, in its own useEffect — a duplicated safety rule with a test on only
  // one of its two implementations, which is how two copies drift. CUL-964 deleted
  // that copy by making the beat a presentation of this store.
  if ((payload.kind === 'named' || payload.kind === 'sheetBeat') && payload.tone === 'calm') commitSymptom();
  else if (payload.kind === 'meal' && isIntakeDecline(payload.intakeRating)) commitSymptom();
  else commitRoutine();
}

/**
 * The intake arms a meal card must not celebrate (CUL-894): a refusal and a picked-at
 * bowl. One predicate for the haptic here and the card's mark + title, so the sound
 * and the picture cannot disagree about which meals are a signal.
 */
export function isIntakeDecline(rating: IntakeRating | null | undefined): boolean {
  return rating === 'refused' || rating === 'picked';
}

// ── THE FAB'S CORNER (CUL-1635) ─────────────────────────────────────────────
// The meal, medication and named cards are root siblings drawn after the Stack, so
// they paint over the FAB's fan, and each sits just above the disc: the meal and dose
// cards' bottom is TAB_HEIGHT + 64 (about 145pt), the fan's lowest pill reaches about
// 144pt. A card still dwelling when the owner opens the fan for the second food of a
// meal puts its Undo and intake chips exactly over that food's pill.
//
// So the fan never opens under one: the FAB's open dismisses it first. The dismissal is
// the owner's explicit gesture, never a timer (the card's Undo window is its safety net,
// C-21), and the meal itself stays reversible from History. The look and the sheet beat
// are not here: neither draws a card in that corner, and hiding the look's beat would
// take its Undo off the Noticed card for nothing.
const CORNER_KINDS: ReadonlySet<MomentPayload['kind']> = new Set(['meal', 'medication', 'named']);

export type CornerResult = 'clear' | 'dismissed' | 'held';

/**
 * The card carries a safety note a gesture must not take away (CUL-1635; the PM ruled
 * the hold over the FAB's open, 2026-10-08): a double-dose conflict, which History has
 * no indicator for, or a trial heads-up, whose one-per-trial budget is spent the moment
 * it renders. Both cards already
 * hold a 7s floor against a shorter timer; this extends that floor to the FAB's tap.
 */
function carriesSafetyNote(payload: MomentPayload): boolean {
  if (carriesFloorLine(payload)) return true;
  if (payload.kind === 'medication') return Boolean(payload.doubleDose?.conflict);
  if (payload.kind === 'meal') return Boolean(payload.trialFlag);
  return false;
}

/**
 * The completion card's tone (CUL-1691 §2.1): whether the mark carries the gold. ONE
 * predicate the cards, the halo beat and the finish all read; no card computes its own.
 *
 * - Meal: celebrate unless the intake was declined (an unrated meal celebrates). A trial
 *   heads-up never changes it (D5): the evaluator returns null when unsure and on a
 *   repeat, and null is never an all-clear, so withholding gold beside a heads-up would
 *   make gold read as "on the diet".
 * - Named: its own `tone`.
 * - Any card carrying a vet-call line is calm (team call, reversible; Dr. Chen confirms
 *   on CUL-1712).
 *
 * - Dose: `doseCelebrates` (`lib/commitTone.ts`): an asserted, given dose with no
 *   double-dose conflict. The card's halo also waits on `doubleDoseSettled`; that wait is
 *   the arrival's, not the tone's.
 */
export function completionTone(payload: MealPayload | NamedPayload | MedicationPayload): MomentTone {
  if (payload.kind === 'medication') {
    return doseCelebrates({
      adherence: payload.adherence,
      isCombo: Boolean(payload.pairedFoodName),
      vehicleIntake: payload.vehicleIntake ?? null,
      doubleDose: payload.doubleDose,
    }) ? 'celebrate' : 'calm';
  }
  if (carriesFloorLine(payload)) return 'calm';
  if (payload.kind === 'meal') return isIntakeDecline(payload.intakeRating) ? 'calm' : 'celebrate';
  return payload.tone;
}

/** The dim behind the named card is up (CUL-1691 R4-2): the scrim's target and the look
 *  chips under it both read this. True through "Removed" (`undo` keeps `visible`), false
 *  on the exit's first frame. Read with `getState()` at a tap, never from a closure. */
export function isNamedDimUp(s: { visible: boolean; payload: MomentPayload | null }): boolean {
  return s.visible && s.payload?.kind === 'named';
}

/**
 * The assistive floor (CUL-3274): with VoiceOver, TalkBack or Switch Access on, a meal,
 * medication or named card whose Undo is still live stays up at least
 * SNACKBAR_ASSISTIVE_DWELL_MS, the toast's number for the same question (CUL-3215): time to
 * hear that a write happened, then find and use Undo. A longer dwell, never focus moved to
 * Undo (#1815's Designer team call). The look has its own screen-reader dwell and the sheet
 * beat lives in a modal, so neither is here; a removed card has no Undo left to reach. With
 * assistive tech off this is 0 and every dwell is exactly what it was.
 */
function assistiveFloorMs(payload: MomentPayload | null, removed: boolean): number {
  if (!payload || removed || !CORNER_KINDS.has(payload.kind)) return 0;
  return isSnackbarAssistive() ? SNACKBAR_ASSISTIVE_DWELL_MS : 0;
}

/** A completion card is on screen in the FAB's corner (CUL-1635). */
export function isCornerCardUp(s: { visible: boolean; payload: MomentPayload | null }): boolean {
  return s.visible && s.payload !== null && CORNER_KINDS.has(s.payload.kind);
}

// Shared present/dismiss scheduling for both presentations. delayMs lets a
// caller dismiss its modal first so the root overlay isn't briefly occluded by
// the still-presented modal on iOS.
function present(
  set: (partial: Partial<MomentState>) => void,
  payload: MomentPayload,
  opts: ShowOpts | undefined,
  defaultDuration: number,
) {
  clearTimers();
  const delay = opts?.delayMs ?? 0;
  // Read at reveal time below, not here: the OS answer may land during a deferred reveal.
  const baseDuration = opts?.durationMs ?? defaultDuration;
  const reveal = () => {
    // Fired WITH the reveal, not with the call: on the picker path the reveal is
    // deferred ~450ms behind the dismissing /log modal, and a buzz half a second
    // ahead of its own card reads as a stray one. It also means a card superseded
    // before it ever appeared (a second log during the delay clears showTimer)
    // plays no haptic at all — one commit, one buzz.
    playCommitHaptic(payload);
    // `removed: false` is not housekeeping — it is what stops a superseded card's
    // removal line leaking onto the next log. A card that was undone keeps its
    // payload through the fade, so a second log arriving during that fade would
    // otherwise render its own confirmation under the word "Removed".
    set({ visible: true, payload, removed: false, undoing: null, incoming: null });
    // Engines v3 PR-28b — a card revealed carrying a floor line has now said it.
    if (payload.kind === 'named' || payload.kind === 'sheetBeat' || payload.kind === 'meal') recordFloorLineShown(payload.floorLine);
    // A new card is a new undo target, so the previous card's in-flight latch must
    // not gate it. (It also keeps the latch from leaking between tests, which a
    // bare module-level flag otherwise does.)
    undoInFlight = false;
    armHide(set, Math.max(baseDuration, assistiveFloorMs(payload, false)), baseDuration);
  };
  if (delay > 0) {
    set({ incoming: payload });
    showTimer = setTimeout(reveal, delay);
  } else reveal();
}

export const useMomentStore = create<MomentState>((set) => ({
  visible: false,
  payload: null,
  removed: false,
  undoing: null,
  incoming: null,
  showNamed: (payload, opts) =>
    present(set, { kind: 'named', ...payload }, opts, payload.floorLine ? FLOOR_LINE_DWELL_MS : NAMED_DURATION_MS),
  showMeal: (payload, opts) =>
    present(
      set,
      { kind: 'meal', ...payload },
      opts,
      payload.floorLine ? FLOOR_LINE_DWELL_MS : payload.trialFlag ? MEAL_FLAGGED_DURATION_MS : MEAL_DURATION_MS,
    ),
  showMedication: (payload, opts) =>
    present(set, { kind: 'medication', ...payload }, opts, MEDICATION_DURATION_MS),
  showLook: (payload, opts) => present(set, { kind: 'look', ...payload }, opts, LOOK_DWELL_MS),
  showSheetBeat: (payload, opts) =>
    present(set, { kind: 'sheetBeat', ...payload }, opts, payload.floorLine ? FLOOR_LINE_DWELL_MS : sheetBeatDwellMs(payload)),
  hide: () => {
    clearTimers();
    // clearTimers() cancelled any pending reveal, so nothing is incoming any more.
    set({ visible: false, incoming: null });
  },
  dismissCornerCard: () => {
    const state = useMomentStore.getState();
    if (!isCornerCardUp(state) || !state.payload) return 'clear';
    // A removed card has already said what it did; its line can go.
    // CUL-3274 — the note holds the corner for today's dwell, never the assistive one: past
    // holdDeadlineAt a sighted owner's card would already be gone, so the FAB's tap dismisses
    // it as it would have. While paused (a finger or an alert on the card) it holds, as today.
    // Read only with assistive tech on: off, a note holds for as long as the card is up,
    // exactly as today, even when a stalled JS thread fires the hide late.
    const noteHolds = carriesSafetyNote(state.payload)
      && (!isSnackbarAssistive() || dwellPaused || holdDeadlineAt === null || Date.now() < holdDeadlineAt);
    if (!state.removed && (undoInFlight || noteHolds)) return 'held';
    // Not hide(): its clearTimers() also cancels a PENDING reveal, and a second log's
    // card (the picker path reveals ~450ms late) would then never show, taking its Undo
    // with it. Only this card's clock stops; the pending one reveals, and the FAB's
    // effect closes the fan for it.
    clearHideTimer();
    clearPauseCeiling();
    dwellPaused = false;
    bankedDurationMs = 0;
    set({ visible: false });
    return 'dismissed';
  },
  undo: async (eventId) => {
    const before = useMomentStore.getState();
    const payload = before.payload;
    // Nothing to reverse, a stale target, or a second tap racing the first.
    // 'ignored', never 'failed' — a card that shows an error for a tap that did
    // nothing wrong teaches the owner that Undo is unreliable.
    if (!payload || !before.visible || before.removed || undoInFlight) return 'ignored';
    // The card that rendered this control must still be the card on screen.
    if (payload.eventId !== eventId) return 'ignored';
    undoInFlight = true;
    // CUL-1691 §2.3 — the card is inert from this tap, before the await below: a chip or
    // a door pressed in the same frame as Undo must not write to a meal being removed.
    set({ undoing: payload.eventId });
    // Rigid, on the tap — because on this surface the tap IS the destructive
    // confirm (§5.6). The History/detail Remove withholds it until the alert's
    // confirm for the opposite reason: there, a live Cancel is still on screen.
    destructiveConfirm();
    // Hold the card open across the write. Without this, a reversal issued in the
    // last few hundred ms of the dwell could land on a card that has already
    // faded, and the owner would never see it take.
    clearHideTimer();
    try {
      // CUL-641 — a reversed weigh-in has to take `pets.weight_kg` with it, or the
      // Profile chip and the next weigh-in's hint go on offering the number the
      // owner just undid. reverseLoggedEvent decides for itself whether this event
      // was a weight check; all this card contributes is the one fact only it holds
      // — what that write displaced. `!== undefined`, not `??`: a payload that
      // carried `null` is saying the pet genuinely had no weight on file, and that
      // is a value to restore, not a missing one.
      // home-write-ok: the SHARED REVERSAL, not a write class (CUL-871 §3.2). Home
      // reaches this only through a completion card whose own write is already in the
      // allow-set, it can only ever REMOVE a row the owner just made, and routing it
      // anywhere else would fork the one reversal C-20 exists to keep single.
      // CUL-639 — `purgePhotos`: an undone log's photo is deleted from the server,
      // not left behind, even when its upload finished inside the dwell (PM ruling
      // (a)). Only this card passes it; the event screen's Remove does not.
      await reverseLoggedEvent(payload.eventId, {
        purgePhotos: true,
        ...((payload.kind === 'named' || payload.kind === 'sheetBeat') && payload.previousSnapshotKg !== undefined
          ? {
            restoreWeightSnapshotToKg: payload.previousSnapshotKg,
            ...(payload.snapshotWrittenKg !== undefined ? { weightSnapshotWrittenKg: payload.snapshotWrittenKg } : {}),
          }
          : {}),
      });
    } catch (e) {
      console.error('[moment] undo failed:', e);
      undoInFlight = false;
      // A failed reversal leaves the card as it was, controls live.
      if (useMomentStore.getState().undoing === payload.eventId) set({ undoing: null });
      // Leave the card exactly as it was — including its controls — and give the
      // owner a fresh window to read the alert and try again. Showing the removal
      // line here would be the one unrecoverable lie this surface can tell: the
      // row is still in the record, and the owner has been told it isn't.
      useMomentStore.getState().rescheduleHide(NAMED_DURATION_MS);
      return 'failed';
    }
    undoInFlight = false;
    // ── GIVE THE TRIAL HEADS-UP BACK ────────────────────────────────────────
    // Rule 3 spends a food's one-per-trial budget when the panel RENDERS, and on
    // this card the panel is what prompts the Undo — the owner reads "Off the
    // trial list", realises they tapped the wrong tile, and reverses it. Leaving
    // the budget spent would mean the food is silently spoken-for on a feeding
    // that never happened, and the real feeding weeks later gets no heads-up.
    // Fire-and-forget in the same direction as the write it reverses.
    if (payload.kind === 'meal' && payload.trialFlag) {
      const { trialId, foodId } = payload.trialFlag;
      forgetFlaggedFoodInTrial(trialId, foodId).catch(console.error);
    }
    // The reversal itself is unconditional — the event is gone and should be.
    // Everything BELOW is about the card, so it only applies if this is still the
    // card that asked. A second log during the write replaced the payload, and
    // stamping 'Removed' on it would describe the wrong row (the same staleness
    // discipline patchDoubleDose applies to its own late answer).
    const after = useMomentStore.getState();
    useEventStore.getState().removeFromToday(payload.eventId);
    if (after.payload?.eventId !== payload.eventId || !after.visible) return 'removed';
    set({ removed: true });
    // armHide, not a bare setTimeout: a chip tap landing during the await above
    // may have armed its own confirm hold, and two live timers here is what the
    // adversarial pass turned into a vanished card (see armHide).
    armHide(set, REMOVED_DURATION_MS);
    return 'removed';
  },
  // ── NO PATCH LANDS ON A REMOVED CARD (CUL-612) ────────────────────────────
  // Stated once, applied to every patch below. Two of them (patchTrialFlag,
  // patchDoubleDose) arrive on their own from an async read and CANNOT be stopped
  // by unmounting a control — a trial heads-up resolving a beat after Undo would
  // decorate a meal that no longer exists, and burn that food's one-per-trial
  // ledger budget on a card nobody can act on. The rest are only reachable from
  // controls the removal line unmounts, and are guarded anyway: an invariant with
  // exceptions is one nobody can check.
  armRemovedDwell: (eventId) => {
    const s = useMomentStore.getState();
    if (!s.visible || !s.removed || s.payload?.eventId !== eventId) return;
    armHide(set, REMOVED_DURATION_MS);
  },
  patchOccurredAt: (occurredAt) =>
    set((state) =>
      state.payload && !state.removed
        ? { payload: { ...state.payload, occurredAt } }
        : {}
    ),
  // The named card's twin of patchOccurredAt for the confidence columns: a
  // "found by" edit moves the discovery bound WITH the point (see
  // resolveNamedTimeEdit), so the card's sentence has to re-derive off the new
  // window or it would keep speaking the old one for the rest of its dwell.
  patchRecord: (record) =>
    set((state) =>
      state.payload?.kind === 'named' && !state.removed
        ? { payload: { ...state.payload, record } }
        : {}
    ),
  patchIntakeRating: (intakeRating) => {
    // The chip tick fires only when the patch actually lands on a meal card — a no-op
    // patch (wrong payload kind) must not buzz. Read outside `set` so the updater
    // stays pure, the way patchTrialFlag/patchDoubleDose already do it.
    const s = useMomentStore.getState();
    if (s.payload?.kind !== 'meal' || s.removed) return;
    selectChip();
    set((state) =>
      state.payload?.kind === 'meal'
        ? { payload: { ...state.payload, intakeRating } }
        : {}
    );
  },
  patchTrialFlag: (eventId, trialFlag) => {
    const state = useMomentStore.getState();
    if (state.payload?.kind !== 'meal' || state.payload.eventId !== eventId) return false;
    // Also require the card to still be visible — patching a dismissed card would
    // burn the food's one heads-up on something nobody saw. Same for an UNDONE one
    // (CUL-612): the meal it would describe is soft-deleted.
    if (!state.visible || state.removed) return false;
    // Never replace a heads-up the card already shows (Mixed meals, CUL-2053, adversarial
    // pass 1): a bowl edited on a showing card re-runs the heads-up, and a replacement would
    // swap a contents flag for a weaker one and leave the first food's budget spent with
    // nothing on the card for Undo to give back. The second food stays unspent, so it
    // speaks the next time it is fed.
    if (state.payload.trialFlag) return false;
    set({ payload: { ...state.payload, trialFlag } });
    return true;
  },
  patchBowlTrialFlag: (eventId, trialFlag, bowlFoodIds): BowlFlagPatch => {
    const state: MomentState = useMomentStore.getState();
    const refused: BowlFlagPatch = { landed: false, displaced: null };
    if (state.payload?.kind !== 'meal' || state.payload.eventId !== eventId) return refused;
    // `undoing` too (CUL-2086, pass 1, R5): Undo captured the flag it will give back
    // BEFORE its write, so a flag swapped in during that write would stay spent on a meal
    // that is gone.
    if (!state.visible || state.removed || state.undoing === eventId) return refused;
    const shown: LogTimeTrialFlag | null = state.payload.trialFlag ?? null;
    if (!shown) {
      if (!trialFlag) return refused;
      set({ payload: { ...state.payload, trialFlag } });
      return { landed: true, displaced: null };
    }
    // The shown food is still in the bowl and nothing louder arrived: keep the line, and
    // keep its budget spent (the CUL-2053 rule, which holds for every other case).
    const shownGone = !bowlFoodIds.includes(shown.foodId);
    const louder = trialFlag !== null && TRIAL_FLAG_RANK[trialFlag.kind] > TRIAL_FLAG_RANK[shown.kind];
    if (!shownGone && !louder) return refused;
    set({ payload: { ...state.payload, trialFlag: trialFlag ?? null } });
    return { landed: trialFlag !== null, displaced: { trialId: shown.trialId, foodId: shown.foodId } };
  },
  patchMealBowl: (eventId, bowl, opts): boolean => {
    const state: MomentState = useMomentStore.getState();
    if (state.payload?.kind !== 'meal' || state.payload.eventId !== eventId) return false;
    if (!state.visible || state.removed || state.undoing === eventId) return false;
    // The stepper's tick plays here, only when the patch lands (patchIntakeRating's shape);
    // a revert after a failed write is silent.
    if (opts.tick) selectChip();
    set({ payload: { ...state.payload, bowl } });
    return true;
  },
  patchFloorLine: (eventId, floorLine) => {
    const state = useMomentStore.getState();
    const p = state.payload;
    if (!p || (p.kind !== 'named' && p.kind !== 'sheetBeat' && p.kind !== 'meal')) return false;
    if (p.eventId !== eventId) return false;
    // Not on a dismissing card (nobody would read it) nor an undone one: the log that
    // raised the read is no longer in the record, and its re-check will lower nothing.
    if (!state.visible || state.removed) return false;
    // Never replace a louder call with a quieter one (the adversarial pass on PR-28b): a
    // card already saying call now keeps it, and an equal call keeps the line it has.
    if (p.floorLine && FLOOR_RANK[p.floorLine.tier] >= FLOOR_RANK[floorLine.tier]) return false;
    set({ payload: { ...p, floorLine } });
    recordFloorLineShown(floorLine);
    useMomentStore.getState().rescheduleHide(FLOOR_LINE_DWELL_MS);
    return true;
  },
  patchAdherence: (adherence) => {
    const s = useMomentStore.getState();
    if (s.payload?.kind !== 'medication' || s.removed) return;
    selectChip();
    set((state) => {
      if (state.payload?.kind !== 'medication') return {};
      // CUL-1691 §2.3 — an answer moving TO 'given' re-arms the gold's wait: the check
      // that settled was computed for the old answer (an in-doubt dose's check cannot
      // flag a repeat), so the gold holds at 0 until the card's own recheck lands.
      // Without this an in-doubt dose answered Given flashed gold for one local read
      // before its conflict arrived.
      const rearm = adherence === 'given' && state.payload.adherence !== 'given';
      return {
        payload: { ...state.payload, adherence, ...(rearm ? { doubleDoseSettled: false } : {}) },
      };
    });
  },
  patchHowGiven: (howGiven) => {
    const s = useMomentStore.getState();
    if (s.payload?.kind !== 'medication' || s.removed) return;
    selectChip();
    set((state) =>
      state.payload?.kind === 'medication'
        ? { payload: { ...state.payload, howGiven } }
        : {}
    );
  },
  patchDoubleDose: (eventId, doubleDose, computedForAdherence) => {
    const state = useMomentStore.getState();
    if (state.payload?.kind !== 'medication' || state.payload.eventId !== eventId) return false;
    // A dismissed card must not be patched — landing a note on it would put safety
    // prose on screen during the fade-out, or nowhere at all. Nor an UNDONE one
    // (CUL-612): a double-dose note over a dose the owner just removed is a claim
    // about a row that is no longer in the record — and the removal is itself the
    // correct response to a double, so the note has nothing left to warn about.
    if (!state.visible || state.removed) return false;
    // The result must describe the dose as it now stands (see the interface note).
    if (state.payload.adherence !== computedForAdherence) return false;
    // A result for the answer on screen is the check settling for it (§2.3).
    set({ payload: { ...state.payload, doubleDose, doubleDoseSettled: true } });
    // Only a CONFLICT buys more time. The clear path (a downgrade off 'given' retiring
    // the note) must leave the chip-tap's own shorter confirm hold alone — extending
    // the dwell to read a note that just disappeared would be the opposite of calm.
    if (doubleDose.conflict) useMomentStore.getState().rescheduleHide(MEDICATION_FLAGGED_DURATION_MS);
    return true;
  },
  markDoubleDoseSettled: (eventId) => {
    const state = useMomentStore.getState();
    if (state.payload?.kind !== 'medication' || state.payload.eventId !== eventId) return;
    if (!state.visible || state.removed || state.payload.doubleDoseSettled === true) return;
    set({ payload: { ...state.payload, doubleDoseSettled: true } });
  },
  rescheduleHide: (durationMs) => {
    // B-157 (CUL-284) — a card carrying an unread safety note has a FLOOR on its dwell,
    // and it is enforced here rather than at the call sites.
    //
    // The adversarial pass broke the first cut on exactly this: patchDoubleDose armed
    // the 7s flagged window, and then a tap on the OPTIONAL "How was it given?" row —
    // a purely descriptive control with no knowledge of the note — called
    // rescheduleHide(1500) unconditionally and dismissed the card ~2s after the note
    // appeared. The note is ~18 words, History carries no double-dose indicator, and
    // the owner has no cue to visit the dose detail screen, so for that owner the flag
    // was simply gone. Putting the 7s inside patchDoubleDose was supposed to stop a
    // safety note flashing past; it did not, because a later, shorter reschedule wins.
    //
    // So the rule is a floor, not a set: a confirm hold may only ever LENGTHEN the
    // window while a conflict is on screen. Bounded — it re-arms from the last tap, and
    // the owner doing the tapping is engaged with the card.
    const state = useMomentStore.getState();
    const floorMs =
      state.payload?.kind === 'medication' && state.payload.doubleDose?.conflict
        ? MEDICATION_FLAGGED_DURATION_MS
        : carriesFloorLine(state.payload)
          ? FLOOR_LINE_DWELL_MS
          : 0;
    // CUL-3274 — and with assistive tech on, a chip's 1.5s confirm hold (or any shorter
    // re-arm) never cuts a live Undo below the assistive floor.
    const base = Math.max(durationMs, floorMs);
    const next = Math.max(base, assistiveFloorMs(state.payload, state.removed));
    // CUL-614 — while the dwell is PAUSED, bank the request instead of arming it.
    // Every chip handler calls rescheduleHide(CHIP_CONFIRM_HOLD_MS) from its onPress,
    // which fires between the card's touch-start and touch-end; arming there would
    // restart a 1.5s clock underneath the owner's own finger, i.e. re-create the exact
    // bug the pause exists to fix. Banking the MAX keeps a conflict floor (or a longer
    // hold) that arrived mid-gesture from being lost at resume.
    // Banked UNFLOORED: resumeDwell routes back through here, which re-applies the floor and
    // keeps the safety hold at today's length.
    if (dwellPaused) {
      bankedDurationMs = Math.max(bankedDurationMs, base);
      return;
    }
    armHide(set, next, base);
  },
  // ── §5 "Dwell": the timer stops while the owner is touching the card ──────────
  //
  // Called from the card root's onTouchStart / onTouchEnd+onTouchCancel, deliberately
  // NOT from press handlers: touch events fire for the WHOLE gesture and bubble from
  // every child, so the pause covers the reading pause between two chip taps — which
  // is where the window was actually being lost — and needs no per-control wiring.
  //
  // ONE FLAG, NOT A TOUCH COUNT — a deliberate choice, not an oversight. With two
  // fingers on the card, the first `onTouchEnd` resumes while the second is still down,
  // so the clock restarts under a resting finger. A counter would model that literally,
  // and would buy a worse failure: a single missed touch-end (the Modal case below)
  // leaks the count permanently, and every later gesture then pauses a card that can
  // never resume — the strand this design is built to avoid, made routine. The flag's
  // error is bounded and points the safe way: the owner still gets a full fresh window
  // from the release, exactly as a one-finger gesture would.
  pauseDwell: () => {
    if (dwellPaused) return; // a second finger down mid-gesture must not re-bank
    // Nothing to pause once the card is dismissing: `visible` is already false while
    // the payload lingers for the fade, and a touch landing then must not revive it.
    if (!useMomentStore.getState().visible) return;
    // The UNFLOORED remainder (CUL-3274): resumeDwell re-applies the assistive floor through
    // rescheduleHide, and banking the floored one would stretch the safety hold past today's.
    // Identical to hideDeadlineAt with assistive tech off.
    bankedDurationMs = Math.max(
      bankedDurationMs,
      holdDeadlineAt !== null ? Math.max(holdDeadlineAt - Date.now(), 0) : 0,
    );
    clearHideTimer();
    dwellPaused = true;
    // See PAUSE_CEILING_MS: a touch-end that never arrives must not strand the card.
    pauseCeilingTimer = setTimeout(() => {
      pauseCeilingTimer = null;
      useMomentStore.getState().resumeDwell();
    }, PAUSE_CEILING_MS);
  },
  resumeDwell: () => {
    if (!dwellPaused) return;
    dwellPaused = false;
    clearPauseCeiling();
    const banked = bankedDurationMs;
    bankedDurationMs = 0;
    // "Any interaction resets it" — the owner gets a full interactive window back from
    // the moment they lift, not the scraps of the one their gesture interrupted. MAX,
    // not assignment, so a flagged 7s window or a banked confirm hold survives; and it
    // routes through rescheduleHide so the double-dose conflict floor still applies.
    useMomentStore.getState().rescheduleHide(Math.max(banked, TOUCH_RESET_DWELL_MS));
  },
}));

/**
 * Resolve once the MEAL card for `eventId` is actually on screen — `true` when it
 * is (now, or after a deferred reveal), `false` if it was superseded or never
 * shown within `timeoutMs`.
 *
 * WHY THIS EXISTS. `patchTrialFlag` only lands on a card that is already visible —
 * that is its whole contract, and it is right: a not-yet-revealed or dismissed
 * card must never be patched, or a heads-up decorates the wrong meal / burns its
 * one-per-trial ledger budget on something nobody saw. The FAB quick-log reveals
 * the card SYNCHRONOUSLY, so its fire-and-forget flag evaluation always patches a
 * live card. The picker path (`app/log.tsx`) defers the reveal behind `delayMs` so
 * the dismissing `/log` modal doesn't occlude the card on iOS — and since B-417
 * PR 2 removed the trial context's network read, the evaluation became an all-LOCAL
 * read that resolves in a few milliseconds, i.e. BEFORE the reveal. A bare patch
 * then hit an invisible card, returned false, and the log-time trial warning was
 * silently dropped on the app's main food-logging path (the FAB never saw it,
 * having no `delayMs`). Callers await this so the patch runs the instant the card
 * is genuinely visible and never before — immediately on the FAB path, ~450ms
 * later on the picker path.
 *
 * Bounded on purpose: a second log during the wait cancels the first card's reveal
 * (`present` clears the show timer), and this must then resolve `false` rather than
 * hang — the caller skips the patch AND `noteTrialFlagShown`, so a warning nobody
 * saw can't be marked shown. `subscribe` fires on every `set`, so the deferred
 * `reveal()`'s `set({ visible: true, payload })` wakes it exactly once.
 */
export function whenMealCardVisible(
  eventId: string,
  timeoutMs = CARD_REVEAL_WAIT_MS,
): Promise<boolean> {
  return whenCardVisible('meal', eventId, timeoutMs);
}

/**
 * The MEDICATION twin of whenMealCardVisible, for B-157's log-time double-dose note
 * (CUL-284). Same contract, same reason: the picker path defers the dose card's reveal
 * behind `delayMs` to clear the dismissing /log modal on iOS, while getDoubleDoseFlag
 * is an all-LOCAL SQLite read that resolves in a few milliseconds — so a bare patch
 * would hit a not-yet-revealed card and the safety note would be silently dropped on
 * the app's main dose-logging path. The regimen-card path (profile.tsx) reveals
 * synchronously and resolves immediately.
 */
export function whenMedicationCardVisible(
  eventId: string,
  timeoutMs = CARD_REVEAL_WAIT_MS,
): Promise<boolean> {
  return whenCardVisible('medication', eventId, timeoutMs);
}

// The shared body of the two waiters above. Kept generic over the payload kind rather
// than duplicated per card: the subtle parts (arm the timeout BEFORE subscribing,
// idempotent finish, never reject) are exactly the parts a copy would get wrong.
function whenCardVisible(
  kind: 'meal' | 'medication',
  eventId: string,
  timeoutMs: number,
): Promise<boolean> {
  const isUp = (s: MomentState) =>
    s.visible && s.payload?.kind === kind && s.payload.eventId === eventId;
  if (isUp(useMomentStore.getState())) return Promise.resolve(true);
  // Never rejects, by construction: the executor has no throwing operations and
  // never calls a reject — it only ever resolves true/false. That is the contract
  // the fire-and-forget callers rely on (they await it without a catch), so keep it.
  return new Promise((resolve) => {
    let settled = false;
    let unsub = () => {};
    function finish(v: boolean) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsub();
      resolve(v);
    }
    // Scheduled before subscribe so the timeout is armed even if a subscribe
    // callback were to fire synchronously (zustand's does not, but finish() is
    // safe either way — it is idempotent and clears whichever fires second).
    const timer = setTimeout(() => finish(false), timeoutMs);
    unsub = useMomentStore.subscribe((s) => {
      if (isUp(s)) finish(true);
    });
  });
}

/**
 * The card's own hide clock, read-only (CUL-3286): when its hide was last armed, when it is due,
 * and whether a touch has it paused. A line waiting on the card follows this rather than a fixed
 * worst case, so a touch late in the dwell keeps the line waiting until the card actually leaves.
 * Reading it changes nothing about the dwell.
 */
export function cardHideClock(): CardHideClock {
  return { armedAt: hideArmedAt, hideAt: hideDeadlineAt, paused: dwellPaused };
}

// The Snackbar shares the cards' berth and draws over them: it yields to every card (CUL-3261).
bindSnackbarBerth(useMomentStore);
bindCardHideClock(cardHideClock);
