// What a saved visit may claim (Correct the visit, CUL-2821; spec §4.5 D3 as widened by O1).
//
// THE LINK IS A CLINICAL CLAIM. `medications.vet_visit_id` and `diet_trials.vet_visit_id`
// say where a course or trial CAME FROM, and the vet report prints it (CUL-2770: a
// contact's "Started:" list, a course's source line). Until this row the link was written
// once, by the chips, at the visit itself. Letting an owner attach afterwards opens the
// failure After the visit R3 existed to prevent: an old visit claiming a newer
// prescription. This module is the one place that rule is decided.
//
// PURE, AND IMPORTS NOTHING. The sheet's disabled rows, the *Move* picker and the three
// writers all call `visitClaim`, so what a list offers and what a write accepts cannot
// disagree (C-4's shape, on a rule rather than a count). The writers re-run it inside
// their transaction against the rows as they stand, never against what a screen read.
//
// THE RULE. An item may be attached to a visit when ALL hold:
//   1. it is tied to no other LIVE visit (a link to a deleted visit is no tie);
//   2. it began on or after the visit's local day, OR it began earlier and was running on
//      that day (O1: what the chips write, so no new kind of claim);
//   3. it began before the pet's NEXT live visit's day. This is the bound that stops the
//      August visit claiming the course that began after the November one.
// Checked at attach and move only, never retroactively (§4.5): a link that exists is not
// re-judged when a later visit is logged.
//
// EVERY LIVE `vet_visits` ROW COUNTS, calls, texts and emails included (team call on
// CUL-2821, Data Scientist lens). Clinic visits only would let a clinic visit claim a
// course a later phone call started. Counting all refuses more, which is the safe side.
//
// DAYS ARE LOCAL DAY KEYS ('YYYY-MM-DD'), compared as text: fixed width, one spelling,
// which is the one comparison C-40 allows. The caller converts an instant to a day once.

export type ClaimItemKind = 'course' | 'trial';

export interface ClaimItem {
  kind: ClaimItemKind;
  id: string;
  /** The item's start as a local day, or null when the record's value cannot be read. */
  startedOn: string | null;
  /** The item's end as a local day; null when it has none on record. */
  endedOn: string | null;
  /** True while the item is running (`status = 'active'`). */
  active: boolean;
  /** The visit the item names now, if any. */
  vetVisitId: string | null;
}

/** One of the pet's visits, live or deleted, as the rule needs it. */
export interface ClaimVisit {
  id: string;
  /** 'YYYY-MM-DD'. */
  day: string;
  deleted: boolean;
}

export type ClaimRefusal =
  /** It names another live visit (`otherDay` is that visit's day). */
  | { reason: 'on_other_visit'; otherDay: string }
  /** It names a visit this phone does not hold. Never overwritten: it may be real. */
  | { reason: 'on_unknown_visit' }
  /** It began before the visit and had ended before the visit's day. */
  | { reason: 'ended_before'; startedOn: string }
  /** It began before the visit, is no longer running, and has no end date on record. */
  | { reason: 'ended_undated'; startedOn: string }
  /** It began on or after a later visit's day (`afterDay`, the latest such visit). */
  | { reason: 'started_after_visit'; startedOn: string; afterDay: string }
  /** The record's start cannot be read as a day. */
  | { reason: 'start_unreadable' }
  /** The visit is not on the record (missing or deleted). */
  | { reason: 'visit_gone' };

export type ClaimVerdict =
  | { allowed: true; how: 'started_on_or_after' | 'running_on'; startedOn: string }
  | ({ allowed: false } & ClaimRefusal);

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * May `visitId` claim this item?
 *
 * `visits` is every `vet_visits` row for the item's pet, deleted ones INCLUDED: a link to
 * a deleted visit is not a tie (rule 1), and that can only be told apart from a link to a
 * visit this phone has not received when the deleted row is in the list. A link to a visit
 * that is not in the list at all is refused: it may be a real visit another phone logged,
 * and overwriting it would move a report line on a guess.
 *
 * `ignoreLinkTo` is the *Move* case: the item is tied to that visit now and the question
 * is whether the target could claim it once it is not.
 */
export function visitClaim(
  item: ClaimItem,
  visitId: string,
  visits: ReadonlyArray<ClaimVisit>,
  opts: { ignoreLinkTo?: string } = {},
): ClaimVerdict {
  const visit = visits.find((v) => v.id === visitId);
  if (!visit || visit.deleted || !DAY.test(visit.day)) return { allowed: false, reason: 'visit_gone' };

  // 1. Tied to no other live visit.
  const linked = item.vetVisitId;
  if (linked && linked !== visitId && linked !== opts.ignoreLinkTo) {
    const other = visits.find((v) => v.id === linked);
    if (!other) return { allowed: false, reason: 'on_unknown_visit' };
    if (!other.deleted) return { allowed: false, reason: 'on_other_visit', otherDay: other.day };
  }

  const startedOn = item.startedOn;
  if (!startedOn || !DAY.test(startedOn)) return { allowed: false, reason: 'start_unreadable' };

  if (startedOn >= visit.day) {
    // 3. Before the pet's next live visit. A visit on the SAME day is not a next visit: a
    // start on a day with two visits is eligible for both (§4.5, the critique's PMD-4).
    // An unreadable day on another visit bounds nothing: it cannot be ordered.
    let afterDay: string | null = null;
    for (const v of visits) {
      if (v.deleted || v.id === visitId || !DAY.test(v.day)) continue;
      if (v.day > visit.day && v.day <= startedOn && (afterDay === null || v.day > afterDay)) afterDay = v.day;
    }
    if (afterDay !== null) return { allowed: false, reason: 'started_after_visit', startedOn, afterDay };
    return { allowed: true, how: 'started_on_or_after', startedOn };
  }

  // 2 (O1). It began before the visit: it must have been running on the visit's day. The
  // next-visit bound holds by construction (it began before this visit, so before any later one).
  const endedOn = item.endedOn && DAY.test(item.endedOn) ? item.endedOn : null;
  if (endedOn !== null) {
    if (endedOn < visit.day) return { allowed: false, reason: 'ended_before', startedOn };
    return { allowed: true, how: 'running_on', startedOn };
  }
  // No readable end. A running item has none by design. An item that is NOT running and
  // carries no end cannot be shown to have been running on the day, so it is refused: the
  // claim would rest on a date the record does not hold.
  if (!item.active) return { allowed: false, reason: 'ended_undated', startedOn };
  return { allowed: true, how: 'running_on', startedOn };
}

/**
 * The line under a row in *Add to this visit* (CV-05.1): why it can be attached, or why
 * not. Never hidden, always the reason. `formatDay` is the surface's own day formatter
 * (`formatVisitDate`), passed in so this module stays free of imports.
 */
export function claimLine(
  verdict: ClaimVerdict,
  visitDay: string,
  formatDay: (day: string) => string,
): string {
  if (verdict.allowed) {
    if (verdict.how === 'running_on') {
      return `Started ${formatDay(verdict.startedOn)} · running on ${formatDay(visitDay)}`;
    }
    return verdict.startedOn === visitDay
      ? `Started ${formatDay(verdict.startedOn)}, the day of this visit`
      : `Started ${formatDay(verdict.startedOn)}, after this visit`;
  }
  switch (verdict.reason) {
    case 'on_other_visit':
      return `On the ${formatDay(verdict.otherDay)} visit`;
    case 'on_unknown_visit':
      return 'On another visit';
    case 'ended_before':
      return `Started ${formatDay(verdict.startedOn)}, ended before this visit`;
    case 'ended_undated':
      return `Started ${formatDay(verdict.startedOn)}, ended with no date on record`;
    case 'started_after_visit':
      return verdict.startedOn === verdict.afterDay
        ? `Started ${formatDay(verdict.startedOn)}, the day of the ${formatDay(verdict.afterDay)} visit`
        : `Started ${formatDay(verdict.startedOn)}, after the ${formatDay(verdict.afterDay)} visit`;
    case 'start_unreadable':
      return 'No start date on record';
    case 'visit_gone':
      return 'This visit is no longer on the record';
  }
}
