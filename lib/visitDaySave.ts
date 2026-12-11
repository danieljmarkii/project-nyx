import {
  endActiveTrial,
  extendTrial,
  getActiveTrialForPet,
  TrialEndRefused,
  TrialWindowRefused,
} from './dietTrialSetup';
import type { TrialStopReason } from './dietTrialCompletion';
import { linkVetDocumentVisit } from './vetDocumentLibrary';
import { trialStartDayKey } from './trialWindowDates';
import { extendedTrialLine } from './vetVisitPlan';
import { forgetDayPlan } from './visitDayPlan';
import { holdSwitch } from './visitHeldSwitch';
import { forgetPaperwork } from './visitPaperwork';
import {
  formatVisitDate,
  linkTrialToVisit,
  localDateKey,
  logVisitFromAppointment,
  readAppointmentById,
  visitLoggedFrom,
  type AppointmentDetail,
} from './vetVisits';

// *Save {pet}'s visit* on the one page's Today face (Correct the visit row 11, CUL-2929;
// spec §4.5, CV-11.2 and CV-11.4).
//
// ONE WRITE POINT. On the day nothing about the plan is written at the tap: a chip records
// what the vet decided and Save writes it, after the visit it belongs to exists. That is
// what lets the owner change an answer in the room, and it is why every verdict here
// carries what the tap already collected (the total for *Extended*, the day and the reason
// for *Ended*): Save asks nothing.
//
// THE ORDER IS THE SHIPPED ONE (`app/vet-visits/after.tsx`): the visit, then the link, then
// the window or the ending. A crash between two steps leaves a running trial named at this
// visit, never an ended or moved one with no visit behind it.
//
// THE VISIT IS THE SAVE. Once `logVisitFromAppointment` has committed, nothing after it can
// fail the save: a paperwork link or a trial write that does not land is reported back as
// an outcome for the host to say, and the visit stays.
//
// ONLY THE TRIAL THE CHOICE WAS MADE ABOUT (adversarial pass 1). A chip names one trial. If
// that trial is no longer the pet's running one by Save (ended on another phone, or from
// the Pet tab), nothing is linked and nothing is moved: *Ended* still asks the record, so
// the owner hears the first ending and that her reason was not the one saved (CUL-2012),
// and every other verdict comes back as `trial_changed` for the host to say. The link is
// provenance, and an ended trial this visit never discussed must not gain it.
//
// THE PLAN BEFORE THE PAPERWORK. The plan is the clinical half, so it is applied the moment
// the visit exists; the document links, which are best-effort, follow.
//
// EXEMPT FROM D3 ON THE DAY (CV-11.4). The chips record what the vet decided at this visit
// about the trial running today, so the link is first-wins as everywhere else and no claim
// window is consulted.

/** What a chip on the Today face recorded, complete enough for Save to write unasked. */
export type PendingTrialPlan =
  | { verdict: 'keep'; trialId: string }
  | { verdict: 'extended'; trialId: string; totalDays: number; endDayKey: string | null }
  | {
      verdict: 'ended';
      trialId: string;
      /** 'YYYY-MM-DD', the day the confirm or the reason sheet named. */
      endOn: string;
      reason: TrialStopReason | 'completed';
    }
  | { verdict: 'switched'; trialId: string };

/** What became of the plan. `none` when no chip was chosen. */
export type DayPlanOutcome =
  | { kind: 'none' }
  | { kind: 'kept' }
  | { kind: 'extended' }
  | { kind: 'ended' }
  /** The visit is saved and the trial linked where the visit may claim it (CUL-3055); the host opens the trial setup next. */
  | { kind: 'switch_pending' }
  | { kind: 'extend_refused'; refusal: TrialWindowRefused }
  | { kind: 'end_refused'; refusal: TrialEndRefused; ownerReason: TrialStopReason | 'completed' }
  /** The trial the choice named is not the pet's running trial any more. Nothing was written. */
  | { kind: 'trial_changed' }
  /** The choice does not fit the trial as it stands (an end day outside it). Nothing was written. */
  | { kind: 'not_written' }
  /** A write threw for a reason the record cannot name. The trial is as it was. */
  | { kind: 'failed' };

export interface DaySaveInput {
  /** The booking ROW: the visit takes its pet from here, never the active pet (CV-02.7). */
  appointment: Pick<
    AppointmentDetail,
    'id' | 'pet_id' | 'scheduled_at' | 'clinic_name' | 'vet_name' | 'reason' | 'notes_draft'
  >;
  /** The notes as they stand on screen, so a keystroke the debounce still holds is saved. */
  notes: string;
  /** Vet Files groups photographed on this booking, filed under the visit here. */
  paperwork: ReadonlyArray<string>;
  plan: PendingTrialPlan | null;
  newId?: () => string;
  now?: Date;
}

export interface DaySaveResult {
  visitId: string;
  plan: DayPlanOutcome;
  /** How many paperwork groups could not be filed under the visit (they stay in Vet Files). */
  paperworkUnlinked: number;
}

/**
 * The booking already has its visit (saved on another screen or another phone). Nothing was
 * written by this call, the plan included: the host turns the page to that visit.
 */
export class DaySaveAlreadyLogged extends Error {
  readonly visitId: string;
  constructor(visitId: string) {
    super('saveVisitOnTheDay: the booking is already logged');
    this.name = 'DaySaveAlreadyLogged';
    this.visitId = visitId;
  }
}

/** The visit's local day: the booking's own, so a booking answered late keeps its date. */
export function bookingVisitDay(scheduledAt: string, now: Date = new Date()): string {
  const d = new Date(scheduledAt);
  return localDateKey(Number.isNaN(d.getTime()) ? now : d);
}

export async function saveVisitOnTheDay(input: DaySaveInput): Promise<DaySaveResult> {
  const { appointment, plan } = input;
  let visitId: string;
  try {
    visitId = await logVisitFromAppointment({
      appointment,
      visitedAt: bookingVisitDay(appointment.scheduled_at, input.now),
      notes: input.notes,
      now: input.now,
      newId: input.newId,
    });
  } catch (err) {
    // The writer refuses a booking that is gone or already logged, and rolls its own INSERT
    // back. Asked of the record, so "already saved" is told apart from a write that failed.
    // Through the one reader of the booking (`guards/visitReaders.test.ts`).
    const row = await readAppointmentById(appointment.id).catch(() => null);
    const existing = row ? visitLoggedFrom(row) : null;
    if (existing) throw new DaySaveAlreadyLogged(existing);
    throw err;
  }

  const planOutcome = await applyPlan(plan, visitId, appointment.pet_id, input.now);
  // *Switched* is the one choice Save cannot finish: the trial setup ends the old trial and
  // starts the new one. So it is held for the VISIT, awaited before the booking's entry is
  // dropped, and the visit page names it until a trial starts (CUL-2951, ruling (a)). A kill
  // between the two leaves both held, never neither.
  // A hold that did not land keeps the booking's choice instead: the visit page then says
  // on its next open that it was not written, never nothing (adversarial pass).
  const switchHeld =
    planOutcome.kind === 'switch_pending' && plan ? await holdSwitch(visitId, { trialId: plan.trialId }) : true;
  // The choice is written, held for the visit, or its outcome is in hand for the host to say.
  if (switchHeld) forgetDayPlan(appointment.id).catch(console.error);

  // Best-effort per document, through Vet Files' own writer: the document is already filed
  // under the pet either way, and a link that fails must not take the visit with it.
  let paperworkUnlinked = 0;
  for (const groupId of input.paperwork) {
    try {
      await linkVetDocumentVisit(groupId, visitId);
    } catch (e) {
      paperworkUnlinked += 1;
      console.warn('[visit-day-save] paperwork link failed:', e);
    }
  }
  if (input.paperwork.length > 0) forgetPaperwork(appointment.id).catch(console.error);

  return { visitId, plan: planOutcome, paperworkUnlinked };
}

/**
 * Could this choice be written to a trial that began on `startedAt`? Only *Ended* carries a
 * date, and it must fall inside the trial's life so far: on or after its first day, and not
 * after today. The tap always produces one that does; this is for a choice restored from
 * the store, which may be days old or damaged (adversarial pass 2).
 */
export function planFitsTrial(plan: PendingTrialPlan, startedAt: string, now: Date = new Date()): boolean {
  if (plan.verdict !== 'ended') return true;
  return plan.endOn >= trialStartDayKey(startedAt) && plan.endOn <= localDateKey(now);
}

async function applyPlan(
  plan: PendingTrialPlan | null,
  visitId: string,
  petId: string,
  now: Date = new Date(),
): Promise<DayPlanOutcome> {
  if (!plan) return { kind: 'none' };
  try {
    const running = await getActiveTrialForPet(petId);
    if (running?.id !== plan.trialId) {
      if (plan.verdict !== 'ended') return { kind: 'trial_changed' };
      // Asked of the record without a link: the refusal carries the first ending, so the
      // owner is told her reason is not the one on file.
      try {
        await endActiveTrial({ trialId: plan.trialId, reason: plan.reason, endedOn: plan.endOn });
      } catch (e) {
        if (e instanceof TrialEndRefused) return { kind: 'end_refused', refusal: e, ownerReason: plan.reason };
        throw e;
      }
      return { kind: 'ended' };
    }
    // A choice that does not fit the trial is never written, link included: an end day
    // before the trial began or after today would put an impossible date on a clinical page.
    if (!planFitsTrial(plan, running.startedAt, now)) return { kind: 'not_written' };
    // The link first, for every verdict: the trial was talked about at this visit. It lands
    // only where the visit may claim the trial and nothing linked it first (CUL-3055).
    await linkTrialToVisit(plan.trialId, visitId);
    switch (plan.verdict) {
      case 'keep':
        return { kind: 'kept' };
      case 'switched':
        return { kind: 'switch_pending' };
      case 'extended':
        try {
          await extendTrial({ trialId: plan.trialId, targetDurationDays: plan.totalDays, vetDirected: true });
        } catch (e) {
          if (e instanceof TrialWindowRefused) return { kind: 'extend_refused', refusal: e };
          throw e;
        }
        return { kind: 'extended' };
      case 'ended':
        try {
          await endActiveTrial({ trialId: plan.trialId, reason: plan.reason, endedOn: plan.endOn });
        } catch (e) {
          if (e instanceof TrialEndRefused) return { kind: 'end_refused', refusal: e, ownerReason: plan.reason };
          throw e;
        }
        return { kind: 'ended' };
    }
  } catch (err) {
    console.warn('[visit-day-save] plan write failed:', err);
    return { kind: 'failed' };
  }
}

/**
 * Said after every held choice. It names the button and the tense: a first draft read
 * "Saved with the visit." beside the notes' "Saved as you type", and an owner who believed
 * it left without saving (adversarial pass 1; pm-feature-review, Jordan).
 */
export const WRITTEN_AT_SAVE = 'Written when you save the visit.';

/**
 * The line under the chips once one is chosen: what Save will write, in the future tense,
 * because nothing has been written yet. Null at rest.
 */
export function pendingPlanLine(plan: PendingTrialPlan | null, now: Date = new Date()): string | null {
  if (!plan) return null;
  switch (plan.verdict) {
    case 'keep':
      return `Keeps going. ${WRITTEN_AT_SAVE}`;
    case 'extended':
      return `${extendedTrialLine(plan.endDayKey, now)}. ${WRITTEN_AT_SAVE}`;
    case 'ended':
      return plan.endOn === localDateKey(now)
        ? `Ends today. ${WRITTEN_AT_SAVE}`
        : `Ends ${formatVisitDate(plan.endOn, now)}. ${WRITTEN_AT_SAVE}`;
    case 'switched':
      return 'You’ll set up the new trial right after you save the visit.';
  }
}
