import { endActiveTrial, extendTrial, TrialEndRefused, TrialWindowRefused } from './dietTrialSetup';
import type { TrialStopReason } from './dietTrialCompletion';
import { getDb } from './db';
import { linkVetDocumentVisit } from './vetDocumentLibrary';
import { extendedTrialLine } from './vetVisitPlan';
import { forgetPaperwork } from './visitPaperwork';
import {
  formatVisitDate,
  linkTrialToVisit,
  localDateKey,
  logVisitFromAppointment,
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
  /** The visit is saved and the trial linked; the host opens the trial setup next. */
  | { kind: 'switch_pending' }
  | { kind: 'extend_refused'; refusal: TrialWindowRefused }
  | { kind: 'end_refused'; refusal: TrialEndRefused; ownerReason: TrialStopReason | 'completed' }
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
    const rows = await getDb()
      .getAllAsync<{ vet_visit_id: string | null }>(
        'SELECT vet_visit_id FROM vet_appointments WHERE id = ? AND deleted_at IS NULL LIMIT 1',
        [appointment.id],
      )
      .catch(() => []);
    const existing = rows[0]?.vet_visit_id;
    if (existing) throw new DaySaveAlreadyLogged(existing);
    throw err;
  }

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

  return { visitId, plan: await applyPlan(plan, visitId), paperworkUnlinked };
}

async function applyPlan(plan: PendingTrialPlan | null, visitId: string): Promise<DayPlanOutcome> {
  if (!plan) return { kind: 'none' };
  try {
    // The link first, for every verdict: the trial was talked about at this visit.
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
 * The line under the chips once one is chosen: what Save will write, in the future tense,
 * because nothing has been written yet. Null at rest.
 */
export function pendingPlanLine(plan: PendingTrialPlan | null, now: Date = new Date()): string | null {
  if (!plan) return null;
  switch (plan.verdict) {
    case 'keep':
      return 'Continuing. Saved with the visit.';
    case 'extended':
      return `${extendedTrialLine(plan.endDayKey, now)}. Saved with the visit.`;
    case 'ended':
      return plan.endOn === localDateKey(now)
        ? 'Ends today. Saved with the visit.'
        : `Ends ${formatVisitDate(plan.endOn, now)}. Saved with the visit.`;
    case 'switched':
      return 'You’ll set up the new trial right after you save.';
  }
}
