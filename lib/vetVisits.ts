import { getDb } from './db';
import { readClaimVisits, type NewRecordVisitLink } from './vetVisitLink';
import { dayKeyToLocalDate, uuid } from './utils';
import { ANSWER_MAX_LENGTH, readQuestionsRaw } from './visitQuestions';
import {
  claimLine, visitClaim,
  type ClaimItem, type ClaimItemKind, type ClaimRefusal, type ClaimVerdict, type ClaimVisit,
} from './visitClaim';

// The vet-visit companion's read/write model (CUL-900, VV-2; spec §4.1 A1/E1/E2/E3/D3).
//
// Everything the companion's screens compute lives HERE rather than in
// components/vetvisits/. During the beta that was enforced: the flag-off harness
// stubbed every export of that namespace into a null-rendering component, so a
// helper placed there would have been silently wrapped into one. The harness
// retired with the flag at GA (CUL-905); the split stays — the namespace is UI,
// this file is the model.
//
// Two tables, and the split is load-bearing (G3, migration 066): `vet_appointments`
// holds a booking that has NOT happened, `vet_visits` holds one that DID. Three
// shipped readers key off the second meaning without saying so — the rundown's bare
// MAX(visited_at), the Vet Files link picker, and the report's window rung 1 — so a
// booking is unwritable into the table those readers trust.

// ── Row shapes (the local mirrors) ──────────────────────────────────────────────

/** A visit that happened. `visited_at` is a calendar DATE, 'YYYY-MM-DD'. */
export interface LocalVetVisit {
  id: string;
  pet_id: string;
  visited_at: string;
  clinic_name: string | null;
  vet_name: string | null;
  reason: string | null;
  notes: string | null;
  next_visit_at: string | null;
  deleted_at: string | null;
  /** CUL-2765: how the owner heard from the vet. NULL on a row this phone never learned the
   *  channel of (pulled before the column existed); optional so older fixtures still type. */
  channel?: string | null;
  /** The optional time of a contact, a UTC instant (C-10). NULL = day only. */
  contacted_at?: string | null;
}

/** A booking. `scheduled_at` is an INSTANT (ISO/UTC), not a calendar date. */
export interface LocalVetAppointment {
  id: string;
  pet_id: string;
  scheduled_at: string;
  clinic_name: string | null;
  vet_name: string | null;
  reason: string | null;
  vet_visit_id: string | null;
  cancelled_at: string | null;
  deleted_at: string | null;
}

// ── "Time optional" (§8 VV-2 decide-on-the-fly; VV-1 left the mechanism here) ────
//
// `scheduled_at` is TIMESTAMPTZ NOT NULL, and migration 066's header hands this
// file the job: "Time-optional in the UI is a client concern (VV-2 stores a chosen
// hour or a sensible default); the column can always answer."
//
// The booking sheet requires a DATE and offers a time (mock E3: "Optional"), so
// "no time given" needs a representation the readers can tell apart from a real
// one, without a schema change in a UI PR.
//
// LOCAL MIDNIGHT is that representation:
//   • the stored instant's local calendar date is always the date the owner
//     picked, in the owner's own zone — the thing every surface renders;
//   • the one value it cannot represent is a genuine 12:00 am booking, which is
//     not a thing a clinic offers. Local NOON was the alternative (more robust if
//     the owner crosses zones before the visit), and it was rejected because its
//     collision — a real noon appointment silently losing its printed time — is
//     plausible where midnight's is not.
//
// KNOWN LIMIT — the sentinel is read in the READING device's zone, not the one it
// was composed in. `appointmentTimeKnown` re-parses the instant and asks for its
// LOCAL hours, so compose and read agree only while the device's zone does. Change
// the zone between booking and viewing (travel, or a manual change) and a
// no-time booking can render a fabricated clock time, an early-morning one can
// read as no-time, and a large enough offset can shift the DISPLAYED day by one.
//
// This is a different failure from DST, which `Date`'s own offset math handles for
// a fixed zone. It is also structurally invisible to the CI timezone matrix, which
// runs the whole suite at one fixed `TZ` per job — compose and read always agree
// inside a run — so `lib/vetVisits.test.ts` drives the mismatch explicitly rather
// than leaving it to a job that cannot see it.
//
// Accepted for v1, not overlooked: the fix is the `scheduled_time_known` column,
// which is a migration and therefore its own PR, and the blast radius is a
// misprinted time on a booking rather than anything the record computes from.
// Filed as a follow-up on the issue.
export function appointmentTimeKnown(scheduledAt: string): boolean {
  const d = new Date(scheduledAt);
  if (Number.isNaN(d.getTime())) return false;
  // "Is this the first instant of its own local day", not "does it read 00:00".
  //
  // The two agree on every ordinary day and diverge on one: where a DST
  // transition lands ON local midnight, that wall-clock time DOES NOT EXIST, so
  // `new Date(y, m, d, 0, 0, 0, 0)` normalises forward to 01:00 and an
  // hours-based test reports a fabricated "1:00 am" on a booking where the owner
  // gave no time at all. Measured: Santiago, Havana, Cairo and Beirut, one day
  // each per year, and the CI matrix (UTC+14 / +12:45 / −10) cannot see any of
  // them. Asking `startOfLocalDay` instead makes the sentinel survive the skip,
  // because both sides normalise the same way.
  return d.getTime() !== startOfLocalDay(d).getTime();
}

/**
 * Compose the stored instant from the two pickers. `time` null ⇒ local midnight of
 * `day`, per the sentinel above.
 *
 * Both arguments are Dates from the platform picker, which produces them in the
 * device's zone — so the result is built from LOCAL components and never from a
 * UTC literal (C-29: a fixture for a local-day question is never a UTC literal,
 * and neither is production code).
 */
export function composeScheduledAt(day: Date, time: Date | null): string {
  const out = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0, 0);
  if (time) {
    out.setHours(time.getHours(), time.getMinutes(), 0, 0);
    // A real booking that lands exactly on local midnight would read back as
    // "no time". One minute is the smallest honest nudge, and it keeps the
    // sentinel a sentinel; a clinic does not book midnight, so this branch
    // exists to keep the invariant total rather than to serve a real owner.
    if (out.getHours() === 0 && out.getMinutes() === 0) out.setMinutes(1);
  }
  return out.toISOString();
}

/** The two pickers' values, recovered from a stored instant. */
export interface ScheduledParts {
  /** The appointment's own local calendar day, at local midnight. */
  day: Date;
  /** The clock time the owner gave, or null when they gave none. */
  time: Date | null;
}

/**
 * The inverse of `composeScheduledAt` — what the edit screen seeds its pickers from.
 *
 * `time` MUST come back null for a no-time booking, and that is the whole reason
 * this is a function rather than two lines at the call site. The obvious seed is
 * `time: new Date(scheduled_at)`, which for a no-time booking is local midnight —
 * a real Date, indistinguishable at the picker from a chosen one. Save without
 * touching it and `composeScheduledAt` sees a non-null time at 00:00, takes its
 * one-minute nudge branch, and writes 00:01: the sentinel is destroyed and an
 * appointment the owner never gave a time for starts printing "12:01 am" on the
 * Home strip, the Pet-tab card and Get ready. The owner changed the clinic name and
 * the app invented a clock time.
 *
 * So the null comes from `appointmentTimeKnown`, the same predicate every reader
 * uses, and the round trip is property-tested against `composeScheduledAt` rather
 * than asserted on examples (the B-414 lesson: an example list is what let a
 * non-convergent canonicalizer ship under a docstring claiming otherwise).
 */
export function decomposeScheduledAt(scheduledAt: string): ScheduledParts | null {
  const d = new Date(scheduledAt);
  if (Number.isNaN(d.getTime())) return null;
  return {
    // `startOfLocalDay` rather than a fresh `new Date(y, m, d)` for CONSISTENCY
    // with `appointmentTimeKnown`, which normalises the same way one field below —
    // not because the round trip depends on it. It does not, and the mutation says
    // so: swapping in `new Date(y, m, d)` leaves every test in
    // `lib/vetVisits.test.ts` green, because `composeScheduledAt` re-derives from
    // this value's y/m/d components and discards its clock part entirely. Recorded
    // rather than left as a survived mutant someone later reads as a coverage hole.
    day: startOfLocalDay(d),
    time: appointmentTimeKnown(scheduledAt) ? d : null,
  };
}

// ── Dates as the owner reads them ───────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface DayStamp {
  /** '16' — the numeral in the date block. */
  day: string;
  /** 'Sep' — the month under it. */
  month: string;
}

/**
 * A calendar date ('YYYY-MM-DD') as its two display parts.
 *
 * Hand-parsed, the `formatVetDocumentDate` precedent: `new Date('2026-07-26')` is
 * parsed as UTC midnight by spec, so west of Greenwich every visit would render a
 * day early. `visited_at` has no time and no zone; reading its three numbers as
 * local is the only reading that cannot drift.
 */
export function dayStampFromDate(dateOnly: string): DayStamp | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOnly ?? '');
  if (!m) return null;
  const monthIdx = Number(m[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return null;
  return { day: String(Number(m[3])), month: MONTHS[monthIdx] };
}

/** The same two parts for an INSTANT, resolved in the device's zone. */
export function dayStampFromInstant(iso: string): DayStamp | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return { day: String(d.getDate()), month: MONTHS[d.getMonth()] };
}

/** 'Jul 30' this year, 'Dec 19, 2025' otherwise — the sibling surfaces' two forms. */
export function formatVisitDate(dateOnly: string, now: Date = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOnly ?? '');
  if (!m) return '';
  const monthIdx = Number(m[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return '';
  const stem = `${MONTHS[monthIdx]} ${Number(m[3])}`;
  return Number(m[1]) === now.getFullYear() ? stem : `${stem}, ${Number(m[1])}`;
}

/** 'Tuesday, Sep 16' — the visit screen's eyebrow (mock D3). */
export function formatVisitWeekday(dateOnly: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOnly ?? '');
  if (!m) return '';
  // Guarded like its two siblings, which both refuse an out-of-range month while
  // this one silently rolled over — '2026-13-01' became "Friday, Jan 1" (of 2027,
  // with the year hidden) and '2026-02-30' put this screen's eyebrow on Mar 2
  // while the list row's stamp said 30 Feb, for the same record. Two of three
  // refusing and the third fabricating is the worst of the three arrangements.
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return '';
  const d = new Date(Number(m[1]), monthIdx, day);
  if (Number.isNaN(d.getTime()) || d.getMonth() !== monthIdx) return '';
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/**
 * '3:00 pm'. Exported because three surfaces render a chosen clock time and a
 * formatter copied per surface is the C-4 shape: `BookVisitSheet` had a private
 * duplicate of this exact function, and the appointment edit would have been a
 * third. One function, so a change to how the app writes a time cannot land on
 * two of the three screens that show it.
 */
export function formatClockTime(d: Date): string {
  const h24 = d.getHours();
  const suffix = h24 < 12 ? 'am' : 'pm';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(d.getMinutes()).padStart(2, '0')} ${suffix}`;
}

/**
 * The appointment's headline: 'Tuesday' inside the coming week, 'Tue, Oct 28'
 * beyond it, with '· 3:00 pm' only when a time was actually given.
 *
 * A weekday name alone is only unambiguous for about a week — past that "Tuesday"
 * could be any of several, so the date takes over.
 */
export function formatAppointmentWhen(scheduledAt: string, now: Date = new Date()): string {
  const stem = formatAppointmentDay(scheduledAt, now);
  if (!stem) return '';
  return appointmentTimeKnown(scheduledAt)
    ? `${stem} · ${formatClockTime(new Date(scheduledAt))}`
    : stem;
}

/**
 * The DAY half alone — 'Today', 'Tomorrow', 'Tuesday', 'Tue, Oct 28'.
 *
 * Exported because a sentence needs it without the clock time: the Home strip's
 * after-the-day ask reads *"Did Tuesday's visit happen?"*, and built from the full
 * `when` it came out as *"Did Tuesday · 3:00 pm's visit happen?"*. One composer for
 * both, rather than a caller splitting the joined string back apart on its
 * separator.
 */
export function formatAppointmentDay(scheduledAt: string, now: Date = new Date()): string {
  const d = new Date(scheduledAt);
  if (Number.isNaN(d.getTime())) return '';
  const days = localDayDelta(d, now);
  let stem: string;
  if (days === 0) stem = 'Today';
  else if (days === 1) stem = 'Tomorrow';
  else if (days > 1 && days < 7) stem = WEEKDAYS[d.getDay()];
  // Past a week a weekday name is ambiguous, and past a year so is a bare date:
  // the most common veterinary interval is the annual recheck, which `next_visit_at`
  // seeds directly, and "Wed, Sep 15" renders identically twelve months apart.
  // `formatVisitDate` in this same file already stamps the year when it is not
  // this one (C-19: a year-less date is safe only inside a bounded range); this
  // branch is outside any bound, so it does the same.
  else {
    const stamp = `${WEEKDAYS[d.getDay()].slice(0, 3)}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
    stem = d.getFullYear() === now.getFullYear() ? stamp : `${stamp}, ${d.getFullYear()}`;
  }
  return stem;
}

function startOfLocalDay(d: Date): Date {
  const out = new Date(d.getTime());
  out.setHours(0, 0, 0, 0);
  return out;
}

/**
 * Whole LOCAL calendar days from `now`'s day to `when`'s day. Negative in the past.
 *
 * ONE definition, shared by the label above and by the Home strip's window
 * (`resolveStripPhase`), and the sharing is the point rather than the tidiness: the
 * strip renders "Vet visit on Tuesday" from the first and decides whether to render
 * at all from the second. Two copies of this arithmetic could disagree on a DST
 * boundary and put "Today" on a strip that had already left, or drop a strip whose
 * own label still said tomorrow.
 *
 * `Math.round` over two local midnights, not a raw division: a DST transition inside
 * the span makes the difference 23 or 25 hours, and rounding absorbs the hour. Both
 * ends are normalised the same way, so the skip cancels.
 */
function localDayDelta(when: Date, now: Date): number {
  return Math.round(
    (startOfLocalDay(when).getTime() - startOfLocalDay(now).getTime()) / 86_400_000,
  );
}

/** 'Riverside Animal Hospital · Dr. Chen · recheck' — whatever of the three exists. */
export function formatWhereLine(
  parts: { clinicName?: string | null; vetName?: string | null; reason?: string | null },
): string {
  return [parts.clinicName, parts.vetName, parts.reason]
    .map((p) => (typeof p === 'string' ? p.trim() : ''))
    .filter((p) => p.length > 0)
    .join(' · ');
}

// ── The plan a past visit left behind (mock E1) ─────────────────────────────────

/**
 * Four kinds, not three, because two questions are asked of these tags and only
 * one of them is about colour:
 *   • the LIST renders all four as pills — "what this visit left behind";
 *   • the CARD's sentence renders only the three that are a PLAN. A document is
 *     something the visit produced, not something the vet prescribed.
 * `recheck` and `document` share the neutral pill styling; they are separate
 * members so the card can select on meaning rather than on a label string.
 */
export type PlanTagKind = 'med' | 'diet' | 'recheck' | 'document';

/** The kinds that belong after the word "Plan:". */
const PLAN_KINDS: ReadonlySet<PlanTagKind> = new Set<PlanTagKind>(['med', 'diet', 'recheck']);

export interface PlanTag {
  label: string;
  kind: PlanTagKind;
}

/**
 * Per-visit link counts, read from the records themselves.
 *
 * The tags are DERIVED, never typed (§4.1): every one of them is a row that exists
 * somewhere else and names this visit. A visit is a provenance anchor, never a
 * source of numbers (CUL-746) — so these say *what came out of the visit*, and the
 * numbers on each of those things stay the thing's own.
 */
export interface VisitLinks {
  medicationNames: string[];
  trialCount: number;
  documentCount: number;
  hasNextVisit: boolean;
  /** The visit's `next_visit_at`, so the tag can say the date (§4.4 R2). Optional: a
   *  reader that only knows the boolean still gets an honest "Recheck set". */
  nextVisitAt?: string | null;
  /** A later booking exists for this pet (`recheckBookingFor`). Until one does, the
   *  recheck is a date, never an appointment (R2, AC 17). */
  nextVisitBooked?: boolean;
}

/**
 * The recheck tag says only what the record holds (§4.4 R2). A date the vet named is
 * "Recheck around {date}" until a later booking exists; then "Next visit booked", which
 * names no date and no reason, because the booking that clears it may be for anything
 * (the ruling: any later booking for the pet counts) and the booking says its own date
 * wherever it is shown. Without the date in hand, "Recheck set" claims neither.
 */
function recheckTagLabel(links: VisitLinks): string {
  if (links.nextVisitBooked) return 'Next visit booked';
  if (links.nextVisitAt) return `Recheck around ${formatVisitDate(links.nextVisitAt)}`;
  return 'Recheck set';
}

export function derivePlanTags(links: VisitLinks): PlanTag[] {
  const tags: PlanTag[] = [];
  if (links.trialCount > 0) {
    tags.push({ label: links.trialCount === 1 ? 'Trial started' : `${links.trialCount} trials started`, kind: 'diet' });
  }
  for (const name of links.medicationNames) tags.push({ label: name, kind: 'med' });
  if (links.hasNextVisit) tags.push({ label: recheckTagLabel(links), kind: 'recheck' });
  if (links.documentCount > 0) {
    tags.push({
      label: links.documentCount === 1 ? '1 document' : `${links.documentCount} documents`,
      kind: 'document',
    });
  }
  return tags;
}

// ── The list's view model ───────────────────────────────────────────────────────

export interface VisitListRow {
  id: string;
  petId: string;
  /** The raw 'YYYY-MM-DD', for any consumer that needs a date rather than a block. */
  visitedAt: string;
  stamp: DayStamp | null;
  /** The reason, or an honest stand-in — a visit with no reason typed is ordinary. */
  title: string;
  /** Clinic · vet. Empty when neither was recorded. */
  where: string;
  tags: PlanTag[];
  /** CUL-2749 PR-06: the row's channel, when this phone knows it. Absent on a row of unknown
   *  channel and on rows that are not visit records (the Calls section's). */
  channel?: VisitChannel;
  /** A contact with no reason typed: "Call on Nov 9". The list shows it in place of `title`
   *  while the feature is on, so a call never reads "Visit on Nov 9". */
  contactTitle?: string;
}

export interface AppointmentView {
  id: string;
  petId: string;
  /**
   * The row's own `scheduled_at`, unformatted.
   *
   * Every other field here is a STRING this module already derived from it, and the
   * raw value is carried because a consumer sometimes has to ask the instant a new
   * question rather than re-read an answer. CUL-952's confirm is the case: it needs
   * "has this day passed" to choose one word, and the nearest thing already on the
   * view is `isToday`, which is false for a future booking AND for a past one. The
   * list could have leaned on its bucket instead (*Waiting on you* is past by
   * construction) — that is the C-35 shape, a predicate taking its truth from the
   * caller's context rather than from the record, and it survives exactly until
   * someone renders the component somewhere else.
   */
  scheduledAt: string;
  stamp: DayStamp | null;
  /** 'Tuesday · 3:00 pm' */
  when: string;
  /** 'Tuesday' — the day half alone, for a sentence that cannot carry the clock. */
  day: string;
  /** 'Riverside Animal Hospital · Dr. Chen · recheck' */
  where: string;
  /** The reason as typed, or null. Raw, for copy that names the booking (the cancel's
   *  snackbar). Optional: only `buildAppointmentView` fills it, and no drawing reads it. */
  reason?: string | null;
  /**
   * The appointment's day is TODAY — the day its two in-visit doors mean anything
   * (CUL-902).
   *
   * "At the vet" is a room the owner is not in yet, and "How did it go?" is a
   * question about a thing that has not happened. Offering either on a recheck booked
   * six weeks out is a mis-tap that CONSUMES the booking: the save marks the
   * appointment attended, so it leaves Home and *Next* and there is no way back
   * before VV-6's delete (CUL-939). `next` is unbounded into the future, so the doors
   * are gated on this rather than on the list they sit in.
   *
   * Distinct from VV-5's strip window (`resolveStripPhase`), which spans five days
   * either side: that one decides whether Home CARRIES the appointment, this one
   * whether the visit's own doors are live. *Get ready* is the door a future
   * appointment wants, and it is VV-5's.
   */
  isToday: boolean;
  /**
   * The owner has already typed notes for this booking (a non-blank `notes_draft`).
   * The notes door reads *Your notes* instead of *Take notes* when it is true, so
   * someone coming back to a visit they prepared for can see the notes are there
   * and that the door continues them rather than starting over (PM on device,
   * 2026-11-07). False when the caller's read did not carry the draft.
   */
  hasNotes: boolean;
}

export interface VetVisitsHome {
  /**
   * The soonest booking that has not been logged or cancelled, on or after today.
   * "What is next" — the card's question.
   */
  next: AppointmentView | null;
  /**
   * Every OTHER live booking on or after today, soonest first — the rows after
   * `next` (CUL-970).
   *
   * "What else is booked" is a different question from "what is next", and nothing
   * answered it: this read took `upcoming[0]` and dropped the rest, so a recheck in
   * three weeks and the annual in six months — exactly what a vet sends an owner home
   * with — showed as one booking, and the second appeared on no screen at all until
   * the first was logged or cancelled. Nothing stops the owner making it, either:
   * `bookVetAppointment` is a bare INSERT.
   *
   * A slice of the same in-memory split, never a second query, so `next` and `later`
   * cannot disagree about what "live" or "upcoming" means. The LIST renders these
   * under *Next*; the Pet-tab card and Home's strip stay singular on purpose — both
   * answer "what is next", and neither is a list.
   */
  later: AppointmentView[];
  /**
   * Bookings whose DAY HAS PASSED with no visit logged against them, newest first.
   * "What is on file" — the list's question, which is a different one.
   *
   * These exist because the owner made them, and until VV-5's Home ask resolves
   * them (mock A2b) nothing else will. Hiding them was the first draft's answer and
   * it was wrong in a way the database could not see: every VV-2 surface dropped
   * the row the morning after, so the owner's only recovery was to re-type the
   * visit — minting a SECOND row while the original stayed in the record forever,
   * since no cancel control exists yet. A record surface does not hide a row the
   * owner put there.
   *
   * The card deliberately does not render these: leading the Pet tab with a stale
   * booking would answer "what is next" with something that is not.
   */
  awaiting: AppointmentView[];
  visits: VisitListRow[];
}

/** The zero value, so five call sites do not each restate the shape. */
export const EMPTY_VET_VISITS_HOME: VetVisitsHome = { next: null, later: [], awaiting: [], visits: [] };

export function buildVisitListRow(
  visit: LocalVetVisit,
  links: VisitLinks,
  now: Date = new Date(),
): VisitListRow {
  return {
    id: visit.id,
    petId: visit.pet_id,
    visitedAt: visit.visited_at,
    stamp: dayStampFromDate(visit.visited_at),
    // Never "Untitled": a visit with no reason typed is a perfectly ordinary
    // record, and the date is the one thing it always has.
    title: visit.reason?.trim() || `Visit on ${formatVisitDate(visit.visited_at, now)}`,
    where: formatWhereLine({ clinicName: visit.clinic_name, vetName: visit.vet_name }),
    tags: derivePlanTags(links),
    // Spread only when known, so a row of unknown channel is exactly the shipped shape.
    ...channelFields(visit, now),
  };
}

function channelFields(visit: LocalVetVisit, now: Date): Pick<VisitListRow, 'channel' | 'contactTitle'> {
  const channel = channelOf(visit.channel);
  if (!channel) return {};
  if (channel === 'in_clinic' || visit.reason?.trim()) return { channel };
  // Inline rather than imported from lib/vetContacts.ts, which imports this module's formatters.
  const noun = channel === 'phone' ? 'Call' : channel === 'text' ? 'Texts' : 'Email';
  return { channel, contactTitle: `${noun} on ${formatVisitDate(visit.visited_at, now)}` };
}

/** The recheck row's subtitle, shared so the two surfaces cannot drift apart. */
export const NOT_BOOKED_YET = 'Not booked yet';

export function buildAppointmentView(
  // `notes_draft` is optional because most reads of a booking never select it; only
  // the list read below does, and that is the one whose doors show the notes label.
  appointment: LocalVetAppointment & { notes_draft?: string | null },
  now: Date = new Date(),
): AppointmentView {
  const view: AppointmentView = {
    id: appointment.id,
    petId: appointment.pet_id,
    scheduledAt: appointment.scheduled_at,
    stamp: dayStampFromInstant(appointment.scheduled_at),
    when: formatAppointmentWhen(appointment.scheduled_at, now),
    day: formatAppointmentDay(appointment.scheduled_at, now),
    // Compared as LOCAL day keys. The stored value is an instant, so the day is the
    // reading device's calendar day — the same rule `readVetVisitsHome`'s day split
    // uses, and never a text compare of two ISO spellings (C-40).
    isToday: localDateKey(new Date(appointment.scheduled_at)) === localDateKey(now),
    hasNotes: hasNotesDraft(appointment.notes_draft),
    where: formatWhereLine({
      clinicName: appointment.clinic_name,
      vetName: appointment.vet_name,
      reason: appointment.reason,
    }),
    reason: appointment.reason?.trim() || null,
  };
  // STOPGAP (CUL-2793, readers 2 and 3): a booking the old "Set a date" wheel may have
  // written is never drawn as a booked visit. Its time and its clinic line are what say
  // "booked", so both give way to the recheck row's own words (`RecheckRow`): the vet's
  // "around" and *Not booked yet*. The row itself STAYS, with its doors and Home's
  // *Did … happen?* ask, because those are how the owner clears it (*It didn't*) and how
  // a real recheck still gets ready. The louder error, stated: a recheck the owner really
  // booked through *Book it* also reads *Not booked yet*, the same cost `recheckBookingFor`
  // already pays. `day` keeps the booking's own day: it only feeds the passed-day ask.
  if (isPhantomRecheckBooking(appointment)) {
    const d = new Date(appointment.scheduled_at);
    if (!Number.isNaN(d.getTime())) {
      view.when = `Recheck around ${formatVisitDate(localDateKey(d), now)}`;
      // The clinic stays: it is who the owner calls to book. The reason does not, since
      // 'recheck' is now the title's word.
      view.where = [NOT_BOOKED_YET, formatWhereLine({ clinicName: appointment.clinic_name, vetName: appointment.vet_name })]
        .filter(Boolean)
        .join(' · ');
    }
  }
  return view;
}


/** One test for "notes exist", shared by the list doors and Get ready's button. */
export function hasNotesDraft(notesDraft: string | null | undefined): boolean {
  return (notesDraft ?? '').trim().length > 0;
}

// ── The Pet-tab card (mock A1) ──────────────────────────────────────────────────

export interface VetVisitsCardModel {
  /** '2 visits · 3 documents' — absent when there are neither, where a count would be noise. */
  countLabel: string | null;
  next: AppointmentView | null;
  /** 'Last visit Jul 30 — GI follow-up. Plan: hydrolyzed trial, Cerenia.' */
  lastVisitLine: string | null;
  /** '1 booking is waiting on your answer' — a booking whose day has passed, unanswered. */
  awaitingLine: string | null;
  /** The pet's saved documents, for the Files row. */
  documentCount: number;
  /** True when the card renders its add doors in place of the appointment. */
  isEmpty: boolean;
}

/**
 * The one Vet card's model (Correct the visit row 09, CV-09; round 6 §B1).
 *
 * `documentCount` is the pet's saved documents: the card is the door to them too, so they
 * join the count and keep the card out of its empty branch.
 */
export function buildVetVisitsCardModel(
  home: VetVisitsHome,
  now: Date = new Date(),
  documentCount = 0,
): VetVisitsCardModel {
  // CUL-2829 instance 3: the card's "Last visit" line and its "N visits" count both mean
  // an EXAM. A call, text or email (or a row whose channel this phone never learned) is
  // neither, so it never titles the line and never joins the count: "Last visit Nov 9"
  // over a phone call is the claim the report's window was built to refuse (R8).
  const exams = home.visits.filter((v) => v.channel === 'in_clinic');
  const last = exams[0] ?? null;
  const counts = [
    exams.length ? `${exams.length} ${exams.length === 1 ? 'visit' : 'visits'}` : null,
    documentCount > 0 ? `${documentCount} ${documentCount === 1 ? 'document' : 'documents'}` : null,
  ].filter(Boolean);
  const waiting = home.awaiting.length;
  return {
    countLabel: counts.length ? counts.join(' \u00b7 ') : null,
    next: home.next,
    lastVisitLine: last ? lastVisitLine(last, now) : null,
    awaitingLine:
      waiting > 0
        ? `${waiting} ${waiting === 1 ? 'booking is' : 'bookings are'} waiting on your answer`
        : null,
    documentCount,
    // Empty means the RECORD is empty. A booking with no history is not an empty card: it
    // is the card doing its job on day one.
    //
    // A PASSED BOOKING COUNTS (CV-09.3, the CUL-2819 audit). It used not to: the card
    // answered "what is next and what happened last" and a passed booking is neither, so a
    // pet whose only row was a booking waiting on an answer got the two add doors, which
    // say nothing is on file over the one thing that is. The card still never LEADS with
    // it (`next` stays the next upcoming booking); it says so in `awaitingLine` and the
    // vet page shows the row.
    //
    // ANY logged row keeps the card out of its empty branch, a contact included, and so
    // does a saved document: the empty branch tells the owner nothing is on file.
    isEmpty:
      home.visits.length === 0 && home.next === null && home.awaiting.length === 0 && documentCount === 0,
  };
}

/**
 * 'Last visit Jul 30 — GI follow-up. Plan: trial started, Cerenia.'
 *
 * The plan half is omitted rather than filled with "no plan recorded": a visit that
 * left nothing behind in the record is the common case (every visit logged before
 * this track existed), and a card that announces an absence on every one of them
 * would be a permanent complaint about the record's own history.
 *
 * Two things the first draft got wrong, both from lowercasing the whole list:
 *
 *   • A DRUG NAME IS A PROPER NOUN. "Plan: trial started, cerenia" is not how the
 *     owner or the vet writes it, and the design authority (mock A1) reads
 *     "Cerenia". Only the derived phrases — which this file wrote — are lowered
 *     into the sentence; a name that came from the record keeps its own casing.
 *   • A DOCUMENT IS NOT A PLAN. "2 documents" belongs on the list row, where the
 *     pills say what the visit left behind, and not after the word "Plan:", where
 *     it claims the vet prescribed some paperwork.
 */
function lowerFirst(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}

function lastVisitLine(last: VisitListRow, now: Date): string {
  // Built from `formatVisitDate`, not from `stamp`: the stamp is the two-part
  // date BLOCK (a numeral over a month, where the row it sits in supplies the
  // context), and reusing it in a sentence dropped the year — so a 2024 visit
  // read "Last visit Jul 30", indistinguishable from this year's.
  const dated = formatVisitDate(last.visitedAt, now);
  const head = dated ? `Last visit ${dated} — ${last.title}` : `Last visit — ${last.title}`;
  const plan = last.tags
    .filter((t) => PLAN_KINDS.has(t.kind))
    // A recheck tag carries a date ("Recheck around Oct 28"), so only its first letter
    // is lowered: a month is a proper noun, like a drug name.
    .map((t) =>
      t.kind === 'med' ? t.label : t.kind === 'recheck' ? lowerFirst(t.label) : t.label.toLowerCase(),
    );
  if (plan.length === 0) return `${head}.`;
  return `${head}. Plan: ${plan.join(', ')}.`;
}

// ── Reads ───────────────────────────────────────────────────────────────────────

const VISIT_COLUMNS =
  'id, pet_id, visited_at, clinic_name, vet_name, reason, notes, next_visit_at, deleted_at, channel, contacted_at';
const APPOINTMENT_COLUMNS =
  'id, pet_id, scheduled_at, clinic_name, vet_name, reason, vet_visit_id, cancelled_at, deleted_at';

/**
 * What makes a booking LIVE: not deleted, not cancelled, and not already logged.
 *
 * Named once because two reads ask it — the Pet tab's (`readVetVisitsHome`, which
 * needs every row) and Home's (`readHomeAppointment`, which needs at most one). They
 * are two PROJECTIONS of one population, never two definitions of it: a booking that
 * disappeared from Home because the visit was logged must be gone from the Pet tab's
 * *Next* for exactly the same reason, and AC 3's "disappears when the visit is logged
 * or the appointment is cancelled" is this clause and nothing else.
 */
const LIVE_APPOINTMENT_SQL =
  'deleted_at IS NULL AND cancelled_at IS NULL AND vet_visit_id IS NULL';

/**
 * Everything the card and the list need, for ONE pet.
 *
 * `deleted_at IS NULL` on both tables — VV-1 shipped the column ahead of its
 * control, and a reader written without the filter is the thing that makes the
 * control unshippable later.
 */
export async function readVetVisitsHome(petId: string, now: Date = new Date()): Promise<VetVisitsHome> {
  const db = getDb();

  // visit-read: anyContact — the Vet visits card and list show every contact the owner logged.
  const visits = await db.getAllAsync<LocalVetVisit>(
    `SELECT ${VISIT_COLUMNS} FROM vet_visits
      WHERE pet_id = ? AND deleted_at IS NULL
      ORDER BY visited_at DESC, created_at DESC`,
    [petId],
  );

  // Every live booking in ONE read, split in memory rather than by two queries —
  // so "next" and "awaiting" cannot drift apart on their shared conditions (live =
  // not deleted, not cancelled, not already logged).
  //
  // The day bound is the start of the LOCAL day, not `now`: an appointment at 9am
  // today is still today's appointment at 5pm.
  // `notes_draft` rides along so each booking's notes door can say whether notes
  // already exist (*Your notes* vs *Take notes*).
  const appointments = await db.getAllAsync<LocalVetAppointment & { notes_draft: string | null }>(
    `SELECT ${APPOINTMENT_COLUMNS}, notes_draft FROM vet_appointments
      WHERE pet_id = ? AND ${LIVE_APPOINTMENT_SQL}
      ORDER BY scheduled_at ASC`,
    [petId],
  );
  // Compared as INSTANTS, never as ISO text. A local write produces
  // `…T04:00:00.000Z` and the server round-trip produces PostgREST's
  // `…T04:00:00+00:00` — the same instant in two spellings, and `'+'` (0x2B)
  // sorts before `'.'` (0x2E), so a lexical `>=` drops the hydrated row at the
  // exact-equality second. That second is LOCAL MIDNIGHT, which is the no-time
  // sentinel — so the row it dropped was "a booking for today with no time
  // given", the default this sheet's own placeholder steers every owner toward,
  // on the one day the card matters most. After a sync it moved from *Next* to
  // *Waiting on you* and the Pet-tab card reverted to its zero state, all while
  // the row's own label still read "Today".
  //
  // The B-055 class, which this repo has written down three times —
  // `lib/db.ts:1222`, `lib/widgetSnapshot.ts:191`, `lib/widgetSnapshotV2.ts:110`
  // — each mitigating by parsing rather than by comparing text. This did neither
  // until the adversarial pass drove it.
  const dayStart = startOfLocalDay(now).getTime();
  const instantOf = (a: LocalVetAppointment) => new Date(a.scheduled_at).getTime();
  // Re-sorted by INSTANT, not left in the SQL's text order (C-40). The two spellings
  // of one instant agree on their first 19 characters, so the text order was only
  // ever wrong at an exact-second tie — harmless while one row was shown and the
  // rest discarded, and a visible reordering now that `later` renders them. A stable
  // sort, so rows at the same instant keep the order the read gave them.
  const sorted = [...appointments].sort((a, b) => instantOf(a) - instantOf(b));
  const upcoming = sorted.filter((a) => instantOf(a) >= dayStart);
  const past = sorted.filter((a) => instantOf(a) < dayStart);

  const links = await readVisitLinks(visits);

  return {
    next: upcoming[0] ? buildAppointmentView(upcoming[0], now) : null,
    later: upcoming.slice(1).map((a) => buildAppointmentView(a, now)),
    // Newest first: the one that just passed is the one the owner is thinking about.
    awaiting: past.reverse().map((a) => buildAppointmentView(a, now)),
    visits: visits.map((v) => buildVisitListRow(v, links.get(v.id) ?? emptyLinks(v.next_visit_at), now)),
  };
}

function emptyLinks(nextVisitAt: string | null): VisitLinks {
  return {
    medicationNames: [], trialCount: 0, documentCount: 0,
    hasNextVisit: !!nextVisitAt, nextVisitAt, nextVisitBooked: false,
  };
}

// ── The recheck: a date until the owner books it (§4.4 R2, AC 17) ───────────────

/** A booking as the recheck row needs it. */
export interface RecheckBooking {
  id: string;
  scheduledAt: string;
  /** 'Tue, Oct 28 · 9:30 am', the booking's own words for its own time. */
  when: string;
  where: string;
}

/** What `recheckBookingFor` needs of an appointment row. */
export type RecheckCandidate = Pick<LocalVetAppointment, 'id' | 'pet_id' | 'scheduled_at' | 'vet_visit_id' | 'cancelled_at' | 'deleted_at' | 'reason'>;

/**
 * A booking that may be one the OLD "Set a date" wheel wrote, which the owner never made
 * (CUL-2788). STOPGAP: every `reason = 'recheck'` booking, whoever made it.
 *
 * Before PR-03 (#1539) the after-visit row booked a `vet_appointments` row on the wheel's
 * first settle: `reason = 'recheck'`, `scheduled_at` at local midnight. Installed builds
 * keep writing them until they update, so no narrower test holds. Two were tried and
 * broken by the adversarial passes on the stopgap PR:
 *   • the midnight test is judged in the READING device's zone, so a row written in one
 *     zone and read in another shows a clock time;
 *   • a made-on-the-visit-day test misses a spin on a reopened visit, and a cutoff at the
 *     merge instant misses every row an old build writes after it.
 *
 * The cost is the louder error, and it is wide: a recheck the owner books through *Book
 * it* (which seeds the reason 'recheck') also reads "not booked yet", and the row keeps
 * offering *Book it*. The quieter error is the harm: "Booked" for an appointment the
 * clinic never received means nobody calls. Telling the owner's bookings apart needs a
 * mark an old build cannot write, which is the PM's ruling on CUL-2788.
 */
export function isPhantomRecheckBooking(appointment: Pick<RecheckCandidate, 'reason'>): boolean {
  return appointment.reason?.trim().toLowerCase() === 'recheck';
}

/**
 * The booking that answers a visit's recheck, or null.
 *
 * ONE predicate for every reader (the after-visit row, the list's tag, the Pet-tab card),
 * so no two surfaces can disagree about whether a recheck is booked. A booking answers it
 * when it is for the same pet, not deleted, not cancelled, scheduled on a LOCAL day after
 * the visit's, is not the booking this visit was itself logged from, and is not one the
 * old wheel may have written (`isPhantomRecheckBooking`). Logged bookings still count: a
 * recheck that was booked and then happened was booked. The ruling (plan, PR-03): any
 * later booking for the pet clears "not booked yet", so readers print the BOOKING's date,
 * never the recheck's, and never call it a recheck on the booking's behalf.
 *
 * The visit's own `next_visit_at` does not enter it: a booking made on another day than
 * the vet's "around" is still the booking.
 */
export function recheckBookingFor<A extends RecheckCandidate>(
  visit: Pick<LocalVetVisit, 'id' | 'pet_id' | 'visited_at'>,
  appointments: ReadonlyArray<A>,
): A | null {
  let best: A | null = null;
  for (const a of appointments) {
    if (a.pet_id !== visit.pet_id || a.deleted_at || a.cancelled_at) continue;
    if (a.vet_visit_id === visit.id) continue;
    if (isPhantomRecheckBooking(a)) continue;
    const t = new Date(a.scheduled_at).getTime();
    if (Number.isNaN(t)) continue;
    // Local calendar days, both 'YYYY-MM-DD', so the text compare is a day compare.
    if (localDateKey(new Date(t)) <= visit.visited_at) continue;
    if (!best || t < new Date(best.scheduled_at).getTime()) best = a;
  }
  return best;
}

/** A booking the recheck sheet names, with a door to its own *Change* and *Remove*. */
export interface NamedRecheckBooking {
  id: string;
  /** 'Oct 28': the booking's local day. Never its clock, which may be the no-time sentinel. */
  day: string;
  /** 'Riverside Animal Hospital · Dr. Chen', or ''. */
  where: string;
}

/**
 * The bookings a recheck sheet must name beside *Clear the recheck* (CUL-2822, PM ruling
 * 2026-12-01, option 1): clearing the date never cancels a booking, so the sheet says the
 * booking is still there and opens it.
 *
 * Named: every LIVE booking for the pet (not deleted, not cancelled, not yet logged as a
 * visit) that either carries the reason `recheck` (what *Book it* seeds, and what Home
 * draws as "Recheck around …" under the CUL-2788 stopgap) or is the booking that answers
 * the recheck (`recheckBookingFor`, which is on a local day after the visit's). A logged
 * booking is a visit now and drives no ask, so it is not named. Earliest first.
 *
 * A reason-`recheck` booking is named WHATEVER ITS DAY (adversarial pass 1): Home draws it
 * and asks about it by its reason alone, so a visit whose date was corrected to after the
 * booking, or a booking read in a zone west of where it was made, must not fall out of
 * the sheet while Home still asks. Naming one too many is the louder error.
 */
export function recheckBookingsToName<A extends RecheckCandidate>(
  visit: Pick<LocalVetVisit, 'id' | 'pet_id' | 'visited_at'>,
  appointments: ReadonlyArray<A>,
): A[] {
  const answering = recheckBookingFor(visit, appointments);
  const out: A[] = [];
  for (const a of appointments) {
    if (a.pet_id !== visit.pet_id || a.deleted_at || a.cancelled_at || a.vet_visit_id) continue;
    const t = new Date(a.scheduled_at).getTime();
    if (Number.isNaN(t)) continue;
    if (isPhantomRecheckBooking(a) || a.id === answering?.id) out.push(a);
  }
  return out.sort((x, y) => new Date(x.scheduled_at).getTime() - new Date(y.scheduled_at).getTime());
}

/** The recheck sheet's read of `recheckBookingsToName`, in the sheet's words. */
export async function readRecheckBookingsToName(
  visit: Pick<LocalVetVisit, 'id' | 'pet_id' | 'visited_at'>,
  now: Date = new Date(),
): Promise<NamedRecheckBooking[]> {
  const hits = recheckBookingsToName(visit, await readRecheckCandidates([visit.pet_id]));
  return hits.map((a) => ({
    id: a.id,
    day: formatVisitDate(localDateKey(new Date(a.scheduled_at)), now),
    where: formatWhereLine({ clinicName: a.clinic_name, vetName: a.vet_name }),
  }));
}

/** Every appointment row for these pets that `recheckBookingFor` may weigh. */
async function readRecheckCandidates(petIds: ReadonlyArray<string>): Promise<LocalVetAppointment[]> {
  if (petIds.length === 0) return [];
  const db = getDb();
  return db.getAllAsync<LocalVetAppointment>(
    `SELECT ${APPOINTMENT_COLUMNS} FROM vet_appointments
      WHERE pet_id IN (${petIds.map(() => '?').join(', ')})
        AND deleted_at IS NULL AND cancelled_at IS NULL`,
    [...petIds],
  );
}

/** The after-visit row's read: the booking that answers this visit's recheck, or null. */
export async function readRecheckBooking(
  visit: Pick<LocalVetVisit, 'id' | 'pet_id' | 'visited_at'>,
  now: Date = new Date(),
): Promise<RecheckBooking | null> {
  const hit = recheckBookingFor(visit, await readRecheckCandidates([visit.pet_id]));
  if (!hit) return null;
  return {
    id: hit.id,
    scheduledAt: hit.scheduled_at,
    when: formatAppointmentWhen(hit.scheduled_at, now),
    where: formatWhereLine({ clinicName: hit.clinic_name, vetName: hit.vet_name }),
  };
}

/**
 * The link counts behind the plan tags, one query per linked table.
 *
 * Reads the CHILD rows: a course, a trial or a document that names this visit. The
 * visit itself contributes no number — which is the whole of AC 10.
 */
export async function readVisitLinks(
  visits: ReadonlyArray<Pick<LocalVetVisit, 'id' | 'next_visit_at' | 'pet_id' | 'visited_at'>>,
): Promise<Map<string, VisitLinks>> {
  const out = new Map<string, VisitLinks>();
  if (visits.length === 0) return out;
  const db = getDb();
  const visitIds = visits.map((v) => v.id);
  const placeholders = visitIds.map(() => '?').join(', ');

  // `next_visit_at` comes from the row the CALLER already read. The first draft
  // re-queried vet_visits for it — a fourth round trip for a column that was
  // already in hand.
  for (const v of visits) out.set(v.id, emptyLinks(v.next_visit_at));

  const meds = await db.getAllAsync<{ vet_visit_id: string; drug_name: string }>(
    `SELECT vet_visit_id, drug_name FROM medications
      WHERE vet_visit_id IN (${placeholders})
      ORDER BY created_at ASC`,
    visitIds,
  );
  for (const m of meds) out.get(m.vet_visit_id)?.medicationNames.push(m.drug_name);

  const trials = await db.getAllAsync<{ vet_visit_id: string; n: number }>(
    `SELECT vet_visit_id, COUNT(*) AS n FROM diet_trials
      WHERE vet_visit_id IN (${placeholders})
      GROUP BY vet_visit_id`,
    visitIds,
  );
  for (const t of trials) {
    const entry = out.get(t.vet_visit_id);
    if (entry) entry.trialCount = t.n;
  }

  const docs = await db.getAllAsync<{ vet_visit_id: string; n: number }>(
    `SELECT vet_visit_id, COUNT(DISTINCT document_group_id) AS n FROM vet_documents
      WHERE vet_visit_id IN (${placeholders}) AND deleted_at IS NULL
      GROUP BY vet_visit_id`,
    visitIds,
  );
  for (const d of docs) {
    const entry = out.get(d.vet_visit_id);
    if (entry) entry.documentCount = d.n;
  }

  // The recheck's booked / not-booked read, through the one predicate (R2). One read for
  // every pet in hand, only when some visit names a recheck.
  const withRecheck = visits.filter((v) => !!v.next_visit_at);
  if (withRecheck.length > 0) {
    const candidates = await readRecheckCandidates([...new Set(withRecheck.map((v) => v.pet_id))]);
    for (const v of withRecheck) {
      const entry = out.get(v.id);
      if (entry) entry.nextVisitBooked = recheckBookingFor(v, candidates) !== null;
    }
  }

  return out;
}

// ── The History timeline row (CUL-904, VV-6; spec §4.1 History + AC 10) ─────────

/**
 * A visit as it appears in the History stream.
 *
 * NOT an `events` row, and that is the whole of AC 10: it carries no event_type, it
 * is read from `vet_visits` rather than the timeline query, and nothing downstream
 * of History ever sees it. It never enters the correlation engine, a count, a
 * coverage line or a Patterns panel — a visit is a provenance anchor, never a
 * source of numbers (CUL-746).
 */
export interface HistoryVisitRow {
  id: string;
  petId: string;
  /** 'YYYY-MM-DD' — the calendar day the visit happened. */
  visitedAt: string;
  /**
   * LOCAL-midnight epoch of `visitedAt`, so the row interleaves with events (which
   * carry real `occurred_at` instants) at the foot of its own calendar day.
   *
   * The `BoundaryMarker.sortMs` convention verbatim (`lib/feedingArrangements.ts`),
   * for the same reason and through the same primitive: `dayKeyToLocalDate` builds
   * the instant from the key's PARTS. `new Date('2026-07-30')` would parse it as
   * UTC midnight, which is the previous calendar day for every owner behind UTC —
   * so a visit would sort into, and filter as, the wrong day west of Greenwich.
   * The C-40 rule one level up: a bare calendar day and an instant are different
   * things, and the conversion is done once, explicitly, in local terms.
   */
  sortMs: number;
  /** The reason typed, or null. History renders the row without it — see the row. */
  reason: string | null;
  /** 'Riverside Animal Hospital · Dr. Chen'. Empty when neither was recorded. */
  where: string;
  /** CUL-2749 PR-06: the row's channel, when this phone knows it (absent otherwise). */
  channel?: VisitChannel;
}

/**
 * Every live visit for one pet, newest first, ready to merge into History.
 *
 * UNBOUNDED by design, and filtered by the caller — the `getBoundaryMarkers`
 * contract exactly. Two reasons it is not a bounded query:
 *
 *   1. `visited_at` is a calendar DATE and History's scope bounds are ISO
 *      INSTANTS, so a SQL comparison between them is the C-40 trap in its purest
 *      form: '2026-07-30' >= '2026-07-30T00:00:00.000Z' is FALSE as text, and the
 *      row it silently drops is the one sitting exactly on the boundary. The two
 *      sides are parsed and compared as instants, in JS, by the one caller.
 *   2. The row count is a handful per pet over years — `readVetVisitsHome` already
 *      reads them all for the Pet-tab card — so there is nothing to win by
 *      bounding it and a correctness trap to lose.
 *
 * `deleted_at IS NULL` for the reason VV-1 shipped the column ahead of its control:
 * every reader filters from the start, so the delete becomes shippable rather than
 * needing a sweep first.
 */
export async function readVisitsForHistory(petId: string): Promise<HistoryVisitRow[]> {
  const db = getDb();
  // visit-read: anyContact — History lists every contact on its day; it anchors no window.
  const rows = await db.getAllAsync<LocalVetVisit>(
    `SELECT ${VISIT_COLUMNS} FROM vet_visits
      WHERE pet_id = ? AND deleted_at IS NULL
      ORDER BY visited_at DESC, created_at DESC`,
    [petId],
  );

  const out: HistoryVisitRow[] = [];
  for (const v of rows) {
    const day = dayKeyToLocalDate(v.visited_at);
    // A malformed date is DROPPED rather than defaulted. A row with no usable day
    // has no honest place in a chronological stream: sorted to the epoch it would
    // sit silently at the bottom of the owner's whole history, and sorted to `now`
    // it would claim to have happened today. Neither is a visit the owner can act
    // on, and the Vet visits list still holds the row.
    if (!day) continue;
    out.push({
      id: v.id,
      petId: v.pet_id,
      visitedAt: v.visited_at,
      sortMs: day.getTime(),
      reason: v.reason?.trim() || null,
      where: formatWhereLine({ clinicName: v.clinic_name, vetName: v.vet_name }),
      ...(channelOf(v.channel) ? { channel: channelOf(v.channel) as VisitChannel } : {}),
    });
  }
  return out;
}

export interface VetVisitDetail {
  visit: LocalVetVisit;
  links: VisitLinks;
  /** The questions prepared for this visit, read back through the appointment that
   *  names it (CUL-902). Empty for a visit logged with no appointment behind it. */
  questions: AppointmentQuestion[];
  /** `medicationItemId` is the course's drug-library item, or null for a course typed with
   *  none: with the id it mints the Pet tab's med key (`medStripKeyForRegimen`), so the
   *  visit's plan row opens the course it names (CUL-2759). */
  medications: Array<{
    id: string; drugName: string; doseAmount: string | null; status: string; medicationItemId?: string | null;
    /** The course's start as stored (an instant or a day); the date sheet reads it (CV-02.6). */
    startedAt?: string | null;
  }>;
  trials: Array<{ id: string; label: string; status: string; startedAt?: string | null }>;
  documents: Array<{ groupId: string; title: string | null; kind: string; documentDate: string | null }>;
}

/** One visit as written (mock D3). Returns null for a missing or deleted row. */
export async function readVetVisitDetail(visitId: string): Promise<VetVisitDetail | null> {
  const db = getDb();
  // visit-read: anyContact — one row by id, the record's own page, whatever its channel.
  const rows = await db.getAllAsync<LocalVetVisit>(
    `SELECT ${VISIT_COLUMNS} FROM vet_visits WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
    [visitId],
  );
  const visit = rows[0];
  if (!visit) return null;

  const medications = await db.getAllAsync<{
    id: string; drug_name: string; dose_amount: string | null; status: string;
    medication_item_id: string | null; started_at: string | null;
  }>(
    `SELECT id, drug_name, dose_amount, status, medication_item_id, started_at FROM medications
      WHERE vet_visit_id = ? ORDER BY created_at ASC`,
    [visitId],
  );
  const trials = await db.getAllAsync<{
    id: string; food_label: string | null; status: string; started_at: string | null;
  }>(
    `SELECT id, food_label, status, started_at FROM diet_trials
      WHERE vet_visit_id = ? ORDER BY created_at ASC`,
    [visitId],
  );
  // MIN(page_index) is not decoration: SQLite may take each BARE column in a
  // GROUP BY from an arbitrary member row, so an aggregate is what makes the
  // selection deterministic — the convention `lib/vetDocumentLibrary.ts` already
  // documents for the same table. Harmless today (title/kind/document_date are
  // only ever written group-wide) but that is an invariant elsewhere in the code,
  // not a property of this query.
  const documents = await db.getAllAsync<{
    document_group_id: string; title: string | null; kind: string; document_date: string | null;
  }>(
    `SELECT document_group_id, title, kind, document_date, MIN(page_index) AS page_index
       FROM vet_documents
      WHERE vet_visit_id = ? AND deleted_at IS NULL
      GROUP BY document_group_id
      ORDER BY created_at DESC`,
    [visitId],
  );

  // ONE HOME PER VISIT (§4.5): its booking's list when a live booking names it, its own
  // `vet_visits.questions` otherwise (row 03). The booking is picked by `questionsHomeFor`'s
  // own predicate and order, spelled here rather than called so this read stays one indexed
  // query, and `visitQuestionWrites.test` drives both against one fixture so the page and its
  // writers cannot disagree about which list they mean.
  const appointment = await db.getAllAsync<{ questions: string | null }>(
    `SELECT questions FROM vet_appointments
      WHERE vet_visit_id = ? AND deleted_at IS NULL
      ORDER BY created_at ASC, id ASC LIMIT 1`,
    [visitId],
  );
  const questionsRaw =
    appointment.length > 0
      ? appointment[0].questions
      : await readQuestionsRaw({ column: 'vet_visits.questions', visitId });

  return {
    visit,
    questions: parseAppointmentQuestions(questionsRaw ?? null),
    links: {
      medicationNames: medications.map((m) => m.drug_name),
      trialCount: trials.length,
      documentCount: documents.length,
      hasNextVisit: !!visit.next_visit_at,
      nextVisitAt: visit.next_visit_at,
      nextVisitBooked: visit.next_visit_at
        ? recheckBookingFor(visit, await readRecheckCandidates([visit.pet_id])) !== null
        : false,
    },
    medications: medications.map((m) => ({
      id: m.id, drugName: m.drug_name, doseAmount: m.dose_amount, status: m.status,
      medicationItemId: m.medication_item_id ?? null,
      startedAt: m.started_at ?? null,
    })),
    trials: trials.map((t) => ({
      id: t.id, label: t.food_label?.trim() || 'Diet trial', status: t.status, startedAt: t.started_at ?? null,
    })),
    documents: documents.map((d) => ({
      groupId: d.document_group_id, title: d.title, kind: d.kind, documentDate: d.document_date,
    })),
  };
}

export interface VisitPrefill {
  clinicName: string | null;
  vetName: string | null;
  /** The last visit's `next_visit_at`, when it named one — E3's seeded date. */
  suggestedDate: string | null;
}

/**
 * Clinic and vet from the pet's most recent visit, plus the date that visit said
 * to come back on. Booking asks for one thing (a date) because of this read.
 */
export async function readVisitPrefill(petId: string): Promise<VisitPrefill> {
  const db = getDb();
  // visit-read: exam — a booking is an exam by definition (spec §0.3), so it is prefilled from
  // the last exam's clinic, vet and recheck date, never from a call that named no clinic.
  const rows = await db.getAllAsync<LocalVetVisit>(
    `SELECT ${VISIT_COLUMNS} FROM vet_visits
      WHERE pet_id = ? AND deleted_at IS NULL AND channel = 'in_clinic'
      ORDER BY visited_at DESC, created_at DESC LIMIT 1`,
    [petId],
  );
  const last = rows[0];
  if (!last) return { clinicName: null, vetName: null, suggestedDate: null };
  return {
    clinicName: last.clinic_name?.trim() || null,
    vetName: last.vet_name?.trim() || null,
    suggestedDate: last.next_visit_at,
  };
}

// ── The appointments-changed signal (CUL-2727, vet visit reminders §3.4) ─────────
//
// Every local write that can move a reminder (book, edit or cancel an appointment, or log
// a visit FROM an appointment, which takes that booking out of the live set) announces
// itself here, and `hooks/useVetReminders.ts` re-plans the
// schedule. A plain listener set rather than an import of the scheduler, so this model
// file never pulls `expo-notifications` in and the reminder stays a consumer of it.
// Called only AFTER a write has landed; a listener's throw never reaches the writer.

type AppointmentsChangedListener = () => void;
const appointmentsChangedListeners = new Set<AppointmentsChangedListener>();

/** Subscribe to local appointment writes. Returns the unsubscribe. */
export function onAppointmentsChanged(listener: AppointmentsChangedListener): () => void {
  appointmentsChangedListeners.add(listener);
  return () => {
    appointmentsChangedListeners.delete(listener);
  };
}

function appointmentsChanged(): void {
  for (const listener of appointmentsChangedListeners) {
    try {
      listener();
    } catch (e) {
      console.warn('[vetVisits] appointments-changed listener failed:', e);
    }
  }
}

// ── The reminder planner's read (CUL-2727, §3.1) ─────────────────────────────────

export interface ReminderInputs {
  /** Every live appointment, every pet: not deleted, not cancelled, not logged. */
  appointments: LocalVetAppointment[];
}

/**
 * What the vet visit reminder planner (`lib/vetReminders.ts`) needs, read once.
 * Account-wide by design: the pref is account-wide (§5) and the local database holds
 * one account. THROWS on a failed read, so a read error is never mistaken for "no
 * appointments" (the scheduler leaves the schedule as it was and the next trigger retries).
 */
export async function readReminderInputs(): Promise<ReminderInputs> {
  const db = getDb();
  const appointments = await db.getAllAsync<LocalVetAppointment>(
    `SELECT ${APPOINTMENT_COLUMNS} FROM vet_appointments WHERE ${LIVE_APPOINTMENT_SQL}`,
    [],
  );
  // No visit read since mock round 2 D1 (CUL-2728): the lock screen names no date
  // from the record, so the planner needs the bookings alone.
  return { appointments };
}

// ── Writes (local-first; the queue pushes) ──────────────────────────────────────

export interface BookAppointmentInput {
  petId: string;
  /** The composed instant — see `composeScheduledAt`. */
  scheduledAt: string;
  clinicName?: string | null;
  vetName?: string | null;
  reason?: string | null;
  now?: Date;
  newId?: () => string;
}

/**
 * Book an appointment. Local INSERT with `synced = 0`; the queue pushes it.
 *
 * `petId` is the CALLER'S, and every call site passes the record's pet rather than
 * the store's active one (CUL-574 / AC 11): the retired `app/vet-visit.tsx` read
 * `activePet` at save time, which is the bug this whole track must not inherit.
 */
export async function bookVetAppointment(input: BookAppointmentInput): Promise<string> {
  const { newId = uuid, now = new Date() } = input;
  const id = newId();
  const nowIso = now.toISOString();
  await getDb().runAsync(
    `INSERT INTO vet_appointments
       (id, pet_id, scheduled_at, clinic_name, vet_name, reason, created_at, updated_at, synced)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      id,
      input.petId,
      input.scheduledAt,
      trimOrNull(input.clinicName),
      trimOrNull(input.vetName),
      trimOrNull(input.reason),
      nowIso,
      nowIso,
    ],
  );
  appointmentsChanged();
  return id;
}

export interface LogVisitInput {
  petId: string;
  /** 'YYYY-MM-DD', the local calendar day of the visit. */
  visitedAt: string;
  clinicName?: string | null;
  vetName?: string | null;
  reason?: string | null;
  notes?: string | null;
  /** CUL-2765 — how the owner heard from the vet. Omitted = 'in_clinic' (an exam), the
   *  only value a flag-off build ever writes. */
  channel?: VisitChannel;
  /** CUL-2765 — the optional time of the contact, an ISO instant (C-10). Omitted or null
   *  = the day only. */
  contactedAt?: string | null;
  /** CUL-2765 — *Also about* (spec §0.3): one INDEPENDENT row per other pet, same fields,
   *  its own id. Duplicates and the pet itself are dropped. Editing one never edits another. */
  alsoForPetIds?: readonly string[];
  now?: Date;
  newId?: () => string;
}

/** CUL-2765 — the four channels migration 122's CHECK allows. Only 'in_clinic' is an exam. */
export const VISIT_CHANNELS = ['in_clinic', 'phone', 'text', 'email'] as const;
export type VisitChannel = (typeof VISIT_CHANNELS)[number];

/** A stored channel as one of the four, or null: NULL (never learned) and anything the CHECK
 *  would refuse both read as unknown, which every record surface renders as shipped. */
export function channelOf(raw: unknown): VisitChannel | null {
  return typeof raw === 'string' && (VISIT_CHANNELS as readonly string[]).includes(raw) ? (raw as VisitChannel) : null;
}

/**
 * Log a visit that already happened — E2's second door and E3's *Already happened*
 * arm. The same local-first path the appointment takes.
 *
 * This is clinically load-bearing in one specific way the owner is told about: the
 * vet report's window rung 1 is the most recent visit STRICTLY BEFORE today, so a
 * visit logged today moves the window from tomorrow, never from today (§4.1 D2,
 * AC 9). No copy in this track may say "from today".
 */
export async function logVetVisit(input: LogVisitInput): Promise<string> {
  const { newId = uuid, now = new Date() } = input;
  const channel: VisitChannel = input.channel ?? 'in_clinic';
  // A typed caller cannot pass anything else; a value from an untyped edge (a route param)
  // is refused here rather than at the server's CHECK, where it would quarantine the row.
  if (!(VISIT_CHANNELS as readonly string[]).includes(channel)) {
    throw new Error(`logVetVisit: unknown channel ${String(channel)}`);
  }
  const contactedAt = input.contactedAt ?? null;
  if (contactedAt !== null && Number.isNaN(new Date(contactedAt).getTime())) {
    throw new Error('logVetVisit: contactedAt is not an instant');
  }
  const nowIso = now.toISOString();
  const petIds = [input.petId, ...(input.alsoForPetIds ?? []).filter((p) => p !== input.petId)];
  const ids = [...new Set(petIds)].map((petId) => ({ petId, id: newId() }));
  const db = getDb();
  const insertOne = async (petId: string, id: string): Promise<void> => {
    await db.runAsync(
      `INSERT INTO vet_visits
         (id, pet_id, visited_at, clinic_name, vet_name, reason, notes, channel, contacted_at,
          created_at, updated_at, synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        id,
        petId,
        input.visitedAt,
        trimOrNull(input.clinicName),
        trimOrNull(input.vetName),
        trimOrNull(input.reason),
        trimOrNull(input.notes),
        channel,
        contactedAt === null ? null : new Date(contactedAt).toISOString(),
        nowIso,
        nowIso,
      ],
    );
  };
  if (ids.length === 1) {
    await insertOne(ids[0].petId, ids[0].id);
  } else {
    // Every pet's row, or none: a half-written *Also about* would tell the owner both pets
    // were logged when one was not.
    await db.withTransactionAsync(async () => {
      for (const r of ids) await insertOne(r.petId, r.id);
    });
  }
  const id = ids[0].id;
  // No reminder signal: a visit logged on its own links no booking, and since CUL-2728
  // (D1) no reminder names a visit's date.
  return id;
}

function trimOrNull(v: string | null | undefined): string | null {
  const t = typeof v === 'string' ? v.trim() : '';
  return t.length > 0 ? t : null;
}

/**
 * A visit that HAPPENED cannot be in the future, so a seeded date never is.
 *
 * THE SEED IS THE HOLE, not the picker. `AfterVisitBody` carries
 * `maximumDate={new Date()}`, and `maximumDate` constrains a PICK — a date
 * already in state when the screen opens is not re-validated by anything, so an
 * owner who books a six-week recheck, taps *How did it go?* under *Next* and just
 * saves writes `visited_at` 42 days out without ever opening the picker. The report
 * then skips the row (rung 1 ignores today/future-dated visits) for 42 days while
 * the rundown's UNBOUNDED `MAX(visited_at)` adopts it and renders an absence over a
 * window that cannot contain anything — a false all-clear on the surface an owner
 * reads in the exam room.
 *
 * `BookVisitSheet` already writes this lesson down for its own mode transition;
 * VV-4 re-opened it one line above its own bound, and the adversarial pass drove it.
 * Clamped to the START of today rather than to `now`, so the returned value is a
 * calendar day rather than a wall-clock instant the caller has to trim.
 */
export function clampVisitDate(candidate: Date, now: Date = new Date()): Date {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  return localDateKey(candidate) > localDateKey(now) ? today : candidate;
}

/** 'YYYY-MM-DD' for a Date, read in the device's zone (never `toISOString`). */
export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Has the appointment's DAY arrived (today, or already passed)?
 *
 * The notes surface is reachable from the moment a booking exists (CUL-966), which
 * puts a second control in reach that must NOT be: "Done" on that screen routes to
 * "How did it go?", and that save marks the appointment attended and moves the vet
 * report's window with no way back before VV-6's delete. `isToday` is the wrong
 * predicate for it — a booking whose day passed with no visit logged (the list's
 * *Waiting on you* bucket) still wants the finish door — so this asks the wider
 * question the control actually depends on.
 *
 * Both sides go through `localDateKey`, so the comparison is two 'YYYY-MM-DD' keys
 * built by one function and not two spellings of an instant (C-40): a fixed-width
 * day key compares as text, an ISO timestamp does not.
 */
export function appointmentDayReached(scheduledAt: string, now: Date = new Date()): boolean {
  const d = new Date(scheduledAt);
  if (Number.isNaN(d.getTime())) return false;
  return localDateKey(d) <= localDateKey(now);
}

// ── The Home strip (CUL-903 VV-5; spec §4.1 A2 / A2b, mock A2 / A2b) ────────────

/**
 * How long before an appointment Home carries it — five days before, through the
 * day of (six calendar days on screen).
 *
 * The PM ruled "fine anywhere between 3 and 7" (R-window), so this is one tunable
 * constant rather than a number spread across a predicate and a label.
 *
 * It bounds the AFTER-the-day ask too, and deliberately the same number: the
 * Designer's condition on this strip is that it asks once and leaves, "never
 * furniture for a month". A booking whose day passed more than five days ago stops
 * asking on Home and lives only in the visits list's *Waiting on you* bucket (VV-2),
 * which is a surface the owner goes to rather than one that comes to them. The cost
 * is stated: an owner who does not open the app for a week is never asked about that
 * booking on Home. The row is not lost — it is on the list, which is what that bucket
 * was built for.
 */
export const APPOINTMENT_WINDOW_DAYS = 5;

/** `upcoming` — the visit is ahead or today. `after` — its day has passed (mock A2b). */
export type StripPhase = 'upcoming' | 'after';

/**
 * Which face the strip wears for this booking, or null when Home should not carry
 * it at all. Pure and exported so the window is testable without a database.
 */
export function resolveStripPhase(scheduledAt: string, now: Date = new Date()): StripPhase | null {
  const d = new Date(scheduledAt);
  if (Number.isNaN(d.getTime())) return null;
  const delta = localDayDelta(d, now);
  if (delta > APPOINTMENT_WINDOW_DAYS) return null;
  if (delta >= 0) return 'upcoming';
  return delta >= -APPOINTMENT_WINDOW_DAYS ? 'after' : null;
}

export interface HomeAppointment {
  id: string;
  petId: string;
  phase: StripPhase;
  view: AppointmentView;
}

/**
 * The one booking Home should carry for this pet, or null.
 *
 * An UPCOMING booking always wins over a passed one. An owner with both is being
 * asked "what is next" by a surface that has room for one answer, and a visit they
 * are about to have outranks one they may not have had — the passed row keeps its
 * place on the list either way.
 *
 * Instants are compared through `resolveStripPhase`, which PARSES both sides. Never
 * a lexical comparison of the two ISO spellings: a local write produces
 * `…T04:00:00.000Z` and PostgREST hands the same instant back as `…T04:00:00+00:00`,
 * and the second sorts before the first at the exact-equality second — which here is
 * local midnight, the no-time sentinel (C-40, and the bug VV-2's adversarial pass
 * found in `readVetVisitsHome`).
 */
export async function readHomeAppointment(
  petId: string,
  now: Date = new Date(),
): Promise<HomeAppointment | null> {
  const rows = await getDb().getAllAsync<LocalVetAppointment>(
    `SELECT ${APPOINTMENT_COLUMNS} FROM vet_appointments
      WHERE pet_id = ? AND ${LIVE_APPOINTMENT_SQL}
      ORDER BY scheduled_at ASC`,
    [petId],
  );

  const dated = rows
    .map((a) => ({ a, phase: resolveStripPhase(a.scheduled_at, now) }))
    .filter((r): r is { a: LocalVetAppointment; phase: StripPhase } => r.phase !== null);

  // Ascending by `scheduled_at`, so the first `upcoming` is the soonest and the last
  // `after` is the most recently passed — the one the owner is actually thinking about.
  const upcoming = dated.find((r) => r.phase === 'upcoming');
  const chosen = upcoming ?? [...dated].reverse().find((r) => r.phase === 'after');
  if (!chosen) return null;

  return {
    id: chosen.a.id,
    petId: chosen.a.pet_id,
    phase: chosen.phase,
    view: buildAppointmentView(chosen.a, now),
  };
}

/**
 * The clock time of today's booking for this pet, for *At the vet* on the weight sheet
 * (weight log spec §2.1, LT-6, CUL-3352), or null when there is none to offer.
 *
 * A booking whose visit has been LOGGED still answers: an owner who logs the visit first and
 * the weight after it was at the same appointment. A booking with no time does not (the
 * midnight sentinel is not a time), nor one whose time is still to come: a weight can't be
 * dated later than now. With two today, the later one that has passed.
 *
 * Provenance for a time the owner taps, never a count (`guards/visitReaders.test.ts`).
 */
export async function readTodayVisitTime(petId: string, now: Date = new Date()): Promise<Date | null> {
  const rows = await getDb().getAllAsync<{ scheduled_at: string }>(
    `SELECT scheduled_at FROM vet_appointments
      WHERE pet_id = ? AND deleted_at IS NULL AND cancelled_at IS NULL`,
    [petId],
  );
  const today = localDateKey(now);
  const passed = rows
    .filter((r) => appointmentTimeKnown(r.scheduled_at))
    // Parsed, never compared as text (C-40).
    .map((r) => new Date(r.scheduled_at))
    .filter((d) => localDateKey(d) === today && d.getTime() <= now.getTime())
    .sort((a, b) => b.getTime() - a.getTime());
  return passed[0] ?? null;
}

/**
 * An appointment plus its questions.
 *
 * `questions` is off `LocalVetAppointment` deliberately: the card and the list never
 * read it (`APPOINTMENT_COLUMNS` does not select it), and a column on the shared row
 * type that half the reads do not populate is a field every caller has to remember is
 * sometimes a lie. Get ready is the one surface that edits it, so it gets the wider
 * shape.
 */
export interface AppointmentDetail extends LocalVetAppointment {
  /** The raw JSON TEXT — parse with `parseAppointmentQuestions`. */
  questions: string | null;
  /**
   * The C1 in-room draft (CUL-902), off `LocalVetAppointment` for the reason above:
   * the card and the list never read it, and a column the narrow reads leave
   * undefined is a field every caller has to remember is sometimes a lie. "At the
   * vet" and "How did it go?" are the surfaces that edit it, and they read this shape.
   */
  notes_draft: string | null;
}

/**
 * One appointment by id, whether or not its visit has been logged. Null for a missing,
 * deleted or cancelled row. Get ready reads `readEditableAppointment` instead (F4).
 */
export async function readAppointmentById(appointmentId: string): Promise<AppointmentDetail | null> {
  const rows = await getDb().getAllAsync<AppointmentDetail>(
    `SELECT ${APPOINTMENT_COLUMNS}, questions, notes_draft FROM vet_appointments
      WHERE id = ? AND deleted_at IS NULL AND cancelled_at IS NULL LIMIT 1`,
    [appointmentId],
  );
  return rows[0] ?? null;
}

/**
 * One booking by id that is still EDITABLE — the read scoped to exactly what
 * `updateAppointmentDetails` will accept (CUL-952).
 *
 * `readAppointmentById` deliberately does not filter `vet_visit_id`: "Take notes"
 * has to keep working on a booking whose visit was already logged. The edit screen
 * is the opposite case — once a visit exists the booking is no longer a booking, and
 * the write refuses it. Reading through that laxer function left the screen showing
 * a normal editable form whose every Save threw, behind "That didn't save · Try that
 * again in a moment": a dead end that reads as transient and never resolves.
 *
 * So the READ and the WRITE share one clause. A screen asking "may I edit this"
 * gets one answer, rather than composing it from a laxer read plus a column check of
 * its own — which is also why the check lives here and not there: `guards/visitReaders`
 * makes this the one file the companion may name these columns in.
 *
 * GET READY ASKS IT TOO (F4). Every door into Get ready opens a LIVE booking (Home's
 * strip, the visits list, the Pet-tab card and the trial screen all read
 * `LIVE_APPOINTMENT_SQL`), and its own ⋯ opens the edit this read guards. Read through the laxer function, a booking whose visit had
 * just been logged came back on Back looking upcoming, and its *Take notes* led on to
 * a second "How did it go?" for a visit already saved. Through this one it is no longer
 * a booking, and the page falls back to the plain rundown as it does for a cancelled one.
 */
export async function readEditableAppointment(
  appointmentId: string,
): Promise<AppointmentDetail | null> {
  const rows = await getDb().getAllAsync<AppointmentDetail>(
    `SELECT ${APPOINTMENT_COLUMNS}, questions, notes_draft FROM vet_appointments
      WHERE id = ? AND ${LIVE_APPOINTMENT_SQL} LIMIT 1`,
    [appointmentId],
  );
  return rows[0] ?? null;
}

/**
 * The visit this booking was logged as, or null while it is still a booking.
 *
 * Read through here rather than off the row, because `guards/visitReaders` makes this
 * the one file the companion's screens read the link column through. A DOOR, never a
 * number: the after-visit screen uses it to send a booking that is already a visit on
 * to that visit, instead of offering to log it a second time (F4).
 */
export function visitLoggedFrom(appointment: Pick<LocalVetAppointment, 'vet_visit_id'>): string | null {
  return appointment.vet_visit_id;
}

// ── The owner's questions (spec §4.1 B1 "Your questions") ───────────────────────

/**
 * One prepared question. The shape migration 066 documents on the JSONB column:
 * `[{id, text, source, source_ref, asked_at}]`.
 *
 * `source` is `'owner'` on everything v1 writes — the record-derived rows live in
 * "Worth raising" and are DERIVED AT RENDER from their own sources, never copied in
 * here. Copying one would make this column a second, staler home for a claim the
 * record already owns (CUL-746: one population, one owner). The member exists so
 * VV-4's ticks and a future v2 can tell them apart without a migration.
 *
 * `asked_at` is VV-4's — the tick in the exam room. Carried through this module
 * untouched so an edit here can never erase one.
 */
export interface AppointmentQuestion {
  id: string;
  text: string;
  source: 'owner' | 'record';
  source_ref?: string | null;
  asked_at?: string | null;
  /** What the vet said (CUL-2931, CV-03.3). Written from row 04; bounded by `ANSWER_MAX_LENGTH`. */
  answer?: string;
}

/**
 * The per-question and per-list bounds, enforced AT ENTRY.
 *
 * `lib/sync.ts`'s `parseQuestionsForPush` already refuses a list too large for
 * migration 066's `length(questions::text) <= 65536` CHECK — because a CHECK
 * violation is a terminal `23514` that quarantines the whole appointment, losing the
 * scheduled time and the in-room draft along with the questions. Its own header says
 * what is missing: *"When the editor ships it should bound the list at ENTRY too,
 * where the owner can see it happen — a silent drop here is a backstop, never the
 * UX."* This is that bound, and the editor landed here rather than in VV-2.
 *
 * Both numbers come from the column's own documentation ("≤ a dozen strings") and
 * from the control: the sheet is one line. Twelve questions of 280 characters is
 * ~4 KB against a 60,000-character push bound, so the backstop stays unreachable
 * from this door by a wide margin rather than by a hair.
 */
export const QUESTION_MAX_LENGTH = 280;
export const QUESTION_LIST_MAX = 12;

/**
 * How many of the owner's questions were asked, for the visit as written (CUL-902; CV-02.3).
 * Null below one question, where the ratio is noise: never "0 of 0", a score for something
 * the owner never set out to do.
 *
 * OWNER QUESTIONS ONLY. A `record` row is a concern the app offered, not a question the
 * owner wrote, so it enters neither number. Every face builds its label from this one
 * pair (`raisedLabel`), so no two faces can state a different total (C-4).
 */
export interface AskedSummary {
  asked: number;
  total: number;
}

export function askedSummary(questions: ReadonlyArray<AppointmentQuestion>): AskedSummary | null {
  const own = questions.filter((q) => q.source === 'owner');
  if (own.length === 0) return null;
  return { asked: own.filter((q) => !!q.asked_at).length, total: own.length };
}

/** 'Raised · 2 of 2', the section label on every face of the one page. Null with no questions. */
export function raisedLabel(summary: AskedSummary | null): string | null {
  return summary ? `Raised · ${summary.asked} of ${summary.total}` : null;
}

/** The stored TEXT as a list. Anything not this module's shape is dropped, row by row. */
export function parseAppointmentQuestions(raw: string | null | undefined): AppointmentQuestion[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: AppointmentQuestion[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const q = entry as Record<string, unknown>;
    if (typeof q.id !== 'string' || typeof q.text !== 'string') continue;
    if (q.text.trim().length === 0) continue;
    // CUL-2931 (CV-03.3): every writer here reads the list, changes one element and writes
    // the whole list back, so a key this parser drops is a key the next tick erases. Keys it
    // does not know are carried through as they came (a later build's field survives this
    // build's write); the five it knows are normalised over them, as before.
    const { answer, ...carried } = q;
    out.push({
      ...carried,
      id: q.id,
      text: q.text,
      source: q.source === 'record' ? 'record' : 'owner',
      source_ref: typeof q.source_ref === 'string' ? q.source_ref : null,
      // Preserved rather than defaulted: VV-4 writes it, and this module must not be
      // able to un-tick a question the owner ticked in the room.
      asked_at: typeof q.asked_at === 'string' ? q.asked_at : null,
      // Kept only as a non-empty string, and cut at the bound: twelve answers at the bound
      // stay under the push bound, past which the whole list would not send (lib/sync.ts).
      ...(typeof answer === 'string' && answer.length > 0
        ? { answer: answer.slice(0, ANSWER_MAX_LENGTH) }
        : {}),
    });
  }
  return out;
}

/**
 * Write the list. Local-first with `synced = 0`; the queue pushes it.
 *
 * THROWS when the UPDATE matched no row. A local `UPDATE … WHERE id = ?` that matches
 * nothing resolves `{ changes: 0 }` silently, and this surface is an editor over rows
 * read from the same store — so a row deleted on another device between the read and
 * the save would otherwise report a save that never happened (C-39, and the four
 * by-id updates in `lib/db.ts` all throw for the same reason).
 */
export async function saveAppointmentQuestions(
  appointmentId: string,
  questions: AppointmentQuestion[],
  now: Date = new Date(),
): Promise<void> {
  const res = await getDb().runAsync(
    // `sync_attempts = 0, sync_error = NULL` is the B-398 write-path contract, and on
    // THIS table it is the recovery path rather than hygiene: migration 066 puts two
    // CHECKs on `questions`, and a CHECK violation is a terminal `23514` that
    // quarantines the row — taking the scheduled time and the in-room draft with it.
    // An owner-visible edit clearing the quarantine is the only way back in.
    `UPDATE vet_appointments SET questions = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND deleted_at IS NULL`,
    [JSON.stringify(questions), now.toISOString(), appointmentId],
  );
  if (res.changes === 0) {
    throw new Error(`vet_appointments ${appointmentId}: questions update matched no row`);
  }
}

/**
 * Cancel the appointment — the strip's *It didn't* (mock A2b), the vet page's
 * *It didn't happen* and Change's *Remove*.
 *
 * `COALESCE` so a second cancel is a no-op rather than a re-stamp: the timestamp
 * answers "when did the owner say this did not happen", and answering it twice with
 * the later of two taps would be the wrong answer. It also keeps `changes` at 1 on
 * the repeat.
 *
 * REFUSES A BOOKING ALREADY LOGGED AS A VISIT (CV-07.1). `vet_visit_id IS NULL` is in
 * the WHERE, so a row that is both logged and cancelled is never produced from here:
 * the visit happened, and "it didn't" about it is the visit's delete, not this. Zero
 * rows therefore means gone, or no longer a booking; either way it throws (C-39).
 */
export async function cancelVetAppointment(
  appointmentId: string,
  now: Date = new Date(),
): Promise<void> {
  const nowIso = now.toISOString();
  const res = await getDb().runAsync(
    // Clears the quarantine too (B-398). A cancel is often the LAST edit an owner
    // makes to an appointment, so if this one did not clear it, a row quarantined by
    // an earlier bad push would stay quarantined forever — cancelled on this device
    // and still upcoming on every other one.
    `UPDATE vet_appointments SET cancelled_at = COALESCE(cancelled_at, ?), updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND deleted_at IS NULL AND vet_visit_id IS NULL`,
    [nowIso, nowIso, appointmentId],
  );
  if (res.changes === 0) {
    throw new Error(`vet_appointments ${appointmentId}: cancel matched no row`);
  }
  appointmentsChanged();
}

// ── A cancelled booking comes back (CUL-2823; spec §4.5 D4, CV-07) ──────────────

/**
 * What makes a booking one that DIDN'T HAPPEN: cancelled, not deleted, never logged.
 * The complement of `LIVE_APPOINTMENT_SQL` on `cancelled_at` alone, so a booking is in
 * exactly one of the two populations and *Put it back* moves it between them.
 */
const CANCELLED_APPOINTMENT_SQL =
  'deleted_at IS NULL AND cancelled_at IS NOT NULL AND vet_visit_id IS NULL';

/**
 * Put a cancelled booking back — the snackbar's *Undo* and the list's *Put it back*.
 *
 * ONE COLUMN. It clears `cancelled_at` and writes nothing else of the owner's, so the
 * questions and the notes draft come back exactly as they were (CV-07.3). The booking
 * then stands as any other: by its date it is under *Next* or *Waiting on you*, the
 * reminder planner re-plans it (`appointmentsChanged`), and the care state counts it
 * as booked again (PM, 2026-11-29: restore returns it exactly as an uncancelled one).
 *
 * The WHERE is the cancelled population, so zero rows means the row is gone, was
 * logged, or is already back; it throws rather than report a restore that did not
 * happen (C-39). `updated_at` moves, so the push carries this version (C-23).
 */
export async function restoreVetAppointment(
  appointmentId: string,
  now: Date = new Date(),
): Promise<void> {
  const res = await getDb().runAsync(
    `UPDATE vet_appointments SET cancelled_at = NULL, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND ${CANCELLED_APPOINTMENT_SQL}`,
    [now.toISOString(), appointmentId],
  );
  if (res.changes === 0) {
    throw new Error(`vet_appointments ${appointmentId}: restore matched no cancelled row`);
  }
  appointmentsChanged();
}

/** One row of the vet page's *Didn't happen* list. */
export interface CancelledAppointment {
  id: string;
  petId: string;
  scheduledAt: string;
  /** The reason as typed, or 'Appointment' when none was given. Never "Untitled". */
  title: string;
  /** 'Nov 6', with the year only when it is not this one. */
  date: string;
  /** '2 questions and your notes kept', or null when nothing was prepared. */
  kept: string | null;
}

/**
 * What a cancelled booking still holds, in the row's own words — or null.
 *
 * Notes are named only when `hasNotesDraft` says they exist (CV-07.2), and the count
 * is `parseAppointmentQuestions`', the one every other surface speaks (C-4).
 */
export function cancelledKeptLine(questions: string | null, notesDraft: string | null): string | null {
  const count = parseAppointmentQuestions(questions).length;
  const hasNotes = hasNotesDraft(notesDraft);
  const q = count === 0 ? null : count === 1 ? '1 question' : `${count} questions`;
  if (q && hasNotes) return `${q} and your notes kept`;
  if (q) return `${q} kept`;
  return hasNotes ? 'Your notes kept' : null;
}

/** The pet's cancelled bookings for *Didn't happen*, the most recent date first. */
export async function readCancelledAppointments(
  petId: string,
  now: Date = new Date(),
): Promise<CancelledAppointment[]> {
  const rows = await getDb().getAllAsync<AppointmentDetail>(
    `SELECT ${APPOINTMENT_COLUMNS}, questions, notes_draft FROM vet_appointments
      WHERE pet_id = ? AND ${CANCELLED_APPOINTMENT_SQL}`,
    [petId],
  );
  const instantOf = (a: AppointmentDetail) => new Date(a.scheduled_at).getTime();
  return rows
    // A date that does not parse has no row to draw; it is still on the record.
    .filter((a) => !Number.isNaN(instantOf(a)))
    // By INSTANT, never ISO text (C-40).
    .sort((a, b) => instantOf(b) - instantOf(a))
    .map((a) => ({
      id: a.id,
      petId: a.pet_id,
      scheduledAt: a.scheduled_at,
      title: a.reason?.trim() || 'Appointment',
      date: formatVisitDate(localDateKey(new Date(a.scheduled_at)), now),
      kept: cancelledKeptLine(a.questions, a.notes_draft),
    }));
}

/**
 * The snackbar a cancel shows beside *Undo*: 'Didn\u2019t happen · Nov 6 recheck'.
 *
 * `removed` is Change's word for a booking still ahead, where "didn't happen" would
 * describe a day that has not come. Both land in the same list.
 */
export function cancelledSnackCopy(
  kind: 'didnt' | 'removed',
  scheduledAt: string,
  reason: string | null,
  now: Date = new Date(),
): string {
  const head = kind === 'didnt' ? 'Didn\u2019t happen' : 'Removed';
  const d = new Date(scheduledAt);
  const date = Number.isNaN(d.getTime()) ? '' : formatVisitDate(localDateKey(d), now);
  const what = reason?.trim();
  const tail = [date, what ? lowerFirst(what) : null].filter(Boolean).join(' ');
  return tail ? `${head} · ${tail}` : head;
}

/**
 * What the owner prepared for this visit, in one sentence — or null when there is
 * nothing to name (CUL-952).
 *
 * ONE FATE. The edit screen promises the prep SURVIVES a change. The `goes` form this
 * once had (CUL-987 D2) is deleted, not kept beside it: since CUL-2823 a cancelled
 * booking keeps its questions and notes and can be put back, so no surface may say the
 * prep leaves with the appointment (a test pins that no caller does).
 *
 * CONDITIONAL, because the unconditional version named two artifacts a first-time
 * rescheduler has never seen. An owner who has never opened Get ready has no
 * questions and no draft, and "Your questions and notes stay with it" sends her
 * looking for notes that do not exist — answering a question she was not asking and
 * raising one she was.
 *
 * SPECIFIC for the same reason the rest of this app's copy is: "your 4 questions"
 * is a thing she remembers typing; "your questions" is a category.
 */
export function appointmentPrepNote(
  questions: string | null,
  notesDraft: string | null,
): string | null {
  const count = parseAppointmentQuestions(questions).length;
  const hasNotes = hasNotesDraft(notesDraft);
  if (count === 0 && !hasNotes) return null;
  if (count > 0 && hasNotes) return 'Your questions and notes for this visit stay with it.';
  if (hasNotes) return 'Your notes for this visit stay with it.';
  return count === 1
    ? 'Your question for this visit stays with it.'
    : `Your ${count} questions for this visit stay with it.`;
}

/**
 * The edit screen's scope line in a multi-pet account (CUL-987 D3), or null.
 *
 * Booking offers *"Also for Moss"*, which mints a SECOND row under the other pet; an
 * edit touches one row and correctly refuses to carry that. Nothing said so, so an
 * owner moved Pip's recheck and Moss's Home kept leading with the old Tuesday. The
 * line names the pet the change reaches — the record's, never the active one.
 *
 * Keyed on the ACCOUNT, as ruled (D3 (a): "in accounts with more than one pet, and
 * nowhere else"): a single-pet account has no other pet's appointment it could be
 * mistaken for, so the line would warn about nothing. It still renders on a booking
 * that was never paired — there is no link between paired rows to ask (spec §10
 * parks one), so the account is the narrowest honest scope, not a sign that this
 * booking has a twin. `petCount` is the store's `pets` — the non-archived set, the
 * one "Also for" offers from.
 */
export function appointmentEditScopeNote(petName: string, petCount: number): string | null {
  return petCount > 1 ? `This changes ${petName}\u2019s appointment only.` : null;
}

/** The two strings the remove confirm shows. */
export interface RemoveAppointmentCopy {
  title: string;
  body: string;
}

/** The two prep columns the remove confirm needs, raw — both nullable. */
export interface AppointmentPrep {
  questions: string | null;
  notesDraft: string | null;
}

/**
 * Home's confirm before *It didn't* (CUL-952; the kept form, CUL-2823 CV-07.4).
 *
 * HOME'S ALONE NOW. The vet page's *It didn't happen* and Change's *Remove* act at
 * once and offer *Undo* (D4: one safety net each, C-21). Home keeps this confirm and
 * shows no *Undo*, because a restore from Home would be a write class Home does not
 * have (`guards/homeWrites.test.ts`). So the body says where the booking goes and
 * what goes there with it, which is also where it comes back from.
 *
 * 'Remove', never 'Cancel'. On iOS "Cancel" is also the word for backing out of the
 * dialog, so a title and a button using it for opposite meanings is the one place an
 * owner cannot afford ambiguity (the Home strip's original ruling, kept).
 *
 * NEVER "goes with it". The questions and notes are kept; a body saying they leave
 * would be false since the restore exists (a test pins it).
 */
export function removeAppointmentCopy(
  petName: string,
  /**
   * The row's own prep columns, REQUIRED rather than defaulted (C-37: a default on
   * the one argument that makes this confirm honest is the decision to omit it).
   * Every caller reads the row first; a caller with nothing to say passes nulls.
   */
  prep: AppointmentPrep,
): RemoveAppointmentCopy {
  const count = parseAppointmentQuestions(prep.questions).length;
  const hasNotes = hasNotesDraft(prep.notesDraft);
  const q = count === 0 ? null : count === 1 ? 'your question' : `your ${count} questions`;
  // Names only what exists, as `cancelledKeptLine` does on the list it points at.
  const kept = q && hasNotes ? ` with ${q} and your notes` : q ? ` with ${q}` : hasNotes ? ' with your notes' : '';
  return {
    title: 'Remove this appointment?',
    body: `It moves to Didn\u2019t happen on ${petName}\u2019s vet page${kept}.`,
  };
}

/** The fields the appointment edit writes. Optional per key, the `VisitDetailsPatch`
 *  rule: an omitted key leaves the column alone. */
export interface AppointmentDetailsPatch {
  /** The composed instant — always through `composeScheduledAt`, never a raw ISO. */
  scheduledAt?: string;
  clinicName?: string | null;
  vetName?: string | null;
  reason?: string | null;
}

/**
 * Change a booked appointment (CUL-952; mock E4).
 *
 * THE MISSING HALF OF THE LIFECYCLE. `bookVetAppointment` writes the row,
 * `cancelVetAppointment` ends it, and until this there was nothing in between — so
 * the ⋯ item named *Change the appointment* pushed the visits list, where the only
 * control is *Add*, and an owner following the app's own instruction booked a
 * SECOND appointment beside the one they meant to move. Home then led with
 * whichever was earlier.
 *
 * Column-by-column for `updateVisitDetails`' reason: clinic, vet and reason each
 * have three meanings here (unchanged, cleared, set) and a fixed UPDATE list can
 * only express two.
 *
 * THE `WHERE` IS `LIVE_APPOINTMENT_SQL`, not a bare id, and that is a race guard
 * rather than tidiness: this screen is reachable while another device logs the
 * visit against the same booking (`vet_visit_id` set) or cancels it. A bare-id
 * UPDATE would write the owner's reschedule onto a row that is no longer a
 * booking — resurrecting it into *Next* with a new date, after the visit it
 * represents already happened. Zero rows is therefore not always "gone"; it is
 * "not editable any more", which is what the screen says (C-39: a local UPDATE
 * that matches nothing resolves `{ changes: 0 }` in silence, so the throw is the
 * only thing standing between that and a save the owner watched succeed).
 */
export async function updateAppointmentDetails(
  appointmentId: string,
  patch: AppointmentDetailsPatch,
): Promise<void> {
  const sets: string[] = [];
  const args: (string | null)[] = [];
  if (patch.scheduledAt !== undefined) { sets.push('scheduled_at = ?'); args.push(patch.scheduledAt); }
  if (patch.clinicName !== undefined) { sets.push('clinic_name = ?'); args.push(trimOrNull(patch.clinicName)); }
  if (patch.vetName !== undefined) { sets.push('vet_name = ?'); args.push(trimOrNull(patch.vetName)); }
  if (patch.reason !== undefined) { sets.push('reason = ?'); args.push(trimOrNull(patch.reason)); }
  // Nothing to write must not become a bare `SET updated_at`: moving the version of
  // a row nothing changed re-queues it for no reason and, under last-write-wins,
  // lets it beat a real edit from another device (`updateVisitDetails`' own note).
  if (sets.length === 0) return;

  const now = new Date().toISOString();
  const res = await getDb().runAsync(
    `UPDATE vet_appointments
        SET ${sets.join(', ')}, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND ${LIVE_APPOINTMENT_SQL}`,
    [...args, now, appointmentId],
  );
  if (res.changes === 0) {
    throw new Error(`updateAppointmentDetails: no live appointment row matched id ${appointmentId}`);
  }
  appointmentsChanged();
}

// ════════════════════════════════════════════════════════════════════════════════
// VV-4 — the visit itself (CUL-902; spec §4.1 C1/D1/D2/D3)
//
// Everything below serves three screens: "At the vet" (the in-room draft and the
// ticks), "How did it go?" (the record-aware plan rows) and the visit's own Edit.
// It lives HERE for the reason the file header already gives — `guards/visitReaders`
// makes this the one file the companion may read the visit tables through, so
// app/vet-visits/ and components/vetvisits/ name no table at all.
// ════════════════════════════════════════════════════════════════════════════════

/** The appointment a visit was logged from, if there was one — the visit's route to
 *  its prepared questions (see `VisitQuestion`). Null for a visit logged cold. */
export async function readAppointmentForVisit(visitId: string): Promise<AppointmentDetail | null> {
  const rows = await getDb().getAllAsync<AppointmentDetail>(
    `SELECT ${APPOINTMENT_COLUMNS}, questions, notes_draft FROM vet_appointments
      WHERE vet_visit_id = ? AND deleted_at IS NULL LIMIT 1`,
    [visitId],
  );
  return rows[0] ?? null;
}

/**
 * Save the in-room draft (AC 6).
 *
 * A plain local write at `synced = 0`, debounced by the CALLER rather than here: the
 * debounce is a property of the keystroke stream, and a module that owned a timer
 * would make the write untestable without one. The queue pushes it like any other
 * row, so a phone call, a force-quit or a dead battery costs at most the last
 * keystrokes — which is the whole of "saved as you type".
 *
 * `updated_at` MOVES on every save (`syncQueue.test.ts` scans for this), and the
 * quarantine pair is cleared in the same statement so a row a server refusal parked
 * re-arms when the owner types into it (the `updateRegimen` shape).
 */
export async function saveNotesDraft(appointmentId: string, draft: string): Promise<void> {
  const now = new Date().toISOString();
  const db = getDb();
  // ONLY A BOOKING STILL WAITING HOLDS A DRAFT (CV-04.4). Logging the visit MOVES the draft
  // into the visit's notes and nulls it here, and nothing reads `notes_draft` on a logged
  // booking again; a cancelled booking's draft is what *Put it back* restores. A write to
  // either from a stale Take notes screen was accepted and then shown nowhere, under a line
  // saying "Saved as you type". The predicate is in the statement, so the check and the write
  // are one step.
  const res = await db.runAsync(
    `UPDATE vet_appointments
        SET notes_draft = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND deleted_at IS NULL AND vet_visit_id IS NULL AND cancelled_at IS NULL`,
    [draft.length > 0 ? draft : null, now, appointmentId],
  );
  if (res.changes > 0) return;
  // Nothing was written. Say WHY, so the screen can tell the owner where the words belong
  // now; a row that is not there at all keeps the plain zero-row error (C-39).
  const rows = await db.getAllAsync<{ vet_visit_id: string | null; cancelled_at: string | null }>(
    'SELECT vet_visit_id, cancelled_at FROM vet_appointments WHERE id = ? AND deleted_at IS NULL LIMIT 1',
    [appointmentId],
  );
  const row = rows[0];
  if (row?.vet_visit_id) throw new NotesDraftRefused('logged', row.vet_visit_id);
  if (row?.cancelled_at) throw new NotesDraftRefused('cancelled', null);
  throw new Error(`saveNotesDraft: no appointment row matched id ${appointmentId}`);
}

/**
 * `saveNotesDraft` would not write: the booking's visit is saved (`logged`, with the visit's
 * id, where the notes live now), or the booking was marked as not happening (`cancelled`).
 */
export class NotesDraftRefused extends Error {
  readonly reason: 'logged' | 'cancelled';
  readonly visitId: string | null;
  constructor(reason: 'logged' | 'cancelled', visitId: string | null) {
    super(`saveNotesDraft refused: the booking is ${reason}`);
    this.name = 'NotesDraftRefused';
    this.reason = reason;
    this.visitId = visitId;
  }
}

/**
 * Tick or un-tick a prepared question, returning the list as it now stands.
 *
 * Read-modify-write on the JSON column, THROUGH VV-5's reader and writer rather than
 * a second pair of its own. That is the whole convergence: `parseAppointmentQuestions`
 * already preserves `asked_at` "so an edit here can never erase one", and
 * `saveAppointmentQuestions` already carries the bound, the zero-row throw and the
 * quarantine-clearing write. A second parse and a second UPDATE over one column would
 * be exactly the "second, staler home" that module's header refuses.
 *
 * Un-ticking is supported and is not symmetry for its own sake: the tick is a
 * fingertip target in a room where the owner is holding an animal, and a mis-tap that
 * cannot be undone would leave the record asserting a question was asked.
 */
export async function setQuestionAsked(
  appointmentId: string,
  questionId: string,
  asked: boolean,
  now: Date = new Date(),
): Promise<AppointmentQuestion[]> {
  const appointment = await readAppointmentById(appointmentId);
  if (!appointment) {
    throw new Error(`setQuestionAsked: no appointment row matched id ${appointmentId}`);
  }
  const next = parseAppointmentQuestions(appointment.questions).map((q) =>
    q.id === questionId ? { ...q, asked_at: asked ? now.toISOString() : null } : q,
  );
  await saveAppointmentQuestions(appointmentId, next, now);
  return next;
}

// ── The plan rows read the record before they ask (§4.1 D1, CUL-825) ────────────

/**
 * An active course, as the plan row needs it.
 *
 * NO DOSE COUNT AND NO ADHERENCE. A row says what the record HOLDS — the drug, the
 * dose as prescribed, the day it started — and never a number it computed over the
 * course's children; those belong to the course's own surfaces (CUL-746: one
 * population, one owner).
 *
 * The rest of the columns are here for one reason: *Changed* opens the course's own
 * edit rather than a mini-form (§8's ruled default — a second course would split the
 * dose count), and that editor seeds from the whole row. Reading them here is what
 * keeps that a LOCAL read, so the door opens in a clinic car park.
 */
export interface ActiveCourse {
  id: string;
  petId: string;
  medicationItemId: string | null;
  drugName: string;
  doseAmount: string | null;
  route: string | null;
  dosesPerDay: number | null;
  scheduleNotes: string | null;
  indication: string | null;
  prescribedBy: string | null;
  /** 'YYYY-MM-DD'. Rendered as "since {date}", never as a duration (C-19). */
  startedAt: string;
  targetDurationDays: number | null;
  targetDurationDoses: number | null;
  /** The visit this course already names, if any — what makes *Keep* idempotent. */
  vetVisitId: string | null;
}

/**
 * The pet's active courses, from the LOCAL mirror.
 *
 * Local, not PostgREST, and that is the point of VV-3: this screen's whole job
 * happens in a clinic car park. The Pet tab reads the same courses remotely
 * (`profile.tsx`) and is why CUL-938 exists; nothing here inherits that.
 */
export async function readActiveCourses(petId: string): Promise<ActiveCourse[]> {
  const rows = await getDb().getAllAsync<{
    id: string; pet_id: string; medication_item_id: string | null; drug_name: string;
    dose_amount: string | null; route: string | null; doses_per_day: number | null;
    schedule_notes: string | null; indication: string | null; prescribed_by: string | null;
    started_at: string; target_duration_days: number | null; target_duration_doses: number | null;
    vet_visit_id: string | null;
  }>(
    `SELECT id, pet_id, medication_item_id, drug_name, dose_amount, route, doses_per_day,
            schedule_notes, indication, prescribed_by, started_at,
            target_duration_days, target_duration_doses, vet_visit_id
       FROM medications
      WHERE pet_id = ? AND status = 'active'
      ORDER BY started_at DESC, created_at DESC`,
    [petId],
  );
  return rows.map(toActiveCourse);
}

type CourseRow = {
  id: string; pet_id: string; medication_item_id: string | null; drug_name: string;
  dose_amount: string | null; route: string | null; doses_per_day: number | null;
  schedule_notes: string | null; indication: string | null; prescribed_by: string | null;
  started_at: string; target_duration_days: number | null; target_duration_doses: number | null;
  vet_visit_id: string | null;
};

function toActiveCourse(r: CourseRow): ActiveCourse {
  return {
    id: r.id,
    petId: r.pet_id,
    medicationItemId: r.medication_item_id,
    drugName: r.drug_name,
    doseAmount: r.dose_amount,
    route: r.route,
    // SQLite hands NUMERIC back as a number, but a hydrated row round-trips through
    // PostgREST, which serialises it as a string ("1.00") — the coercion
    // `app/(tabs)/profile.tsx` does at its own data boundary, for the same reason:
    // the frequency chip switches on this value.
    dosesPerDay: r.doses_per_day == null ? null : Number(r.doses_per_day),
    scheduleNotes: r.schedule_notes,
    indication: r.indication,
    prescribedBy: r.prescribed_by,
    startedAt: r.started_at,
    targetDurationDays: r.target_duration_days == null ? null : Number(r.target_duration_days),
    targetDurationDoses: r.target_duration_doses == null ? null : Number(r.target_duration_doses),
    vetVisitId: r.vet_visit_id,
  };
}

/** A course or trial this visit is the provenance of, with where it stands now. */
export interface VisitLinkedCourse extends ActiveCourse {
  status: string;
  /** 'YYYY-MM-DD' once ended, else null. */
  endedAt: string | null;
}
export interface VisitLinkedTrial {
  id: string;
  label: string;
  status: string;
  endedAt: string | null;
}

/**
 * What a REOPENED visit's plan is built from (CUL-2754, §4.4 R1/R3): the courses and the
 * trials whose `vet_visit_id` is this visit, active or ended, from the local mirror.
 *
 * Only these. The pet's other active courses are deliberately absent: *Keep* links
 * first-wins, so a chip on a course this visit never started would let an old visit claim
 * a prescription that came from somewhere else (R3). And nothing here says what was
 * DECIDED at the visit, because nothing stores that: a course stopped here that started
 * elsewhere carries no link to this visit and cannot be rebuilt (R3: no per-visit verdict).
 */
export async function readVisitPlanRecord(
  visitId: string,
): Promise<{ courses: VisitLinkedCourse[]; trials: VisitLinkedTrial[] }> {
  const db = getDb();
  const [courseRows, trialRows] = await Promise.all([
    db.getAllAsync<CourseRow & { status: string; ended_at: string | null }>(
      `SELECT id, pet_id, medication_item_id, drug_name, dose_amount, route, doses_per_day,
              schedule_notes, indication, prescribed_by, started_at,
              target_duration_days, target_duration_doses, vet_visit_id, status, ended_at
         FROM medications
        WHERE vet_visit_id = ?
        ORDER BY started_at DESC, created_at DESC`,
      [visitId],
    ),
    db.getAllAsync<{ id: string; food_label: string | null; status: string; ended_at: string | null }>(
      `SELECT id, food_label, status, ended_at FROM diet_trials
        WHERE vet_visit_id = ?
        ORDER BY created_at DESC`,
      [visitId],
    ),
  ]);
  return {
    courses: courseRows.map((r) => ({
      ...toActiveCourse(r),
      status: r.status,
      endedAt: dayKeyOrNull(r.ended_at),
    })),
    trials: trialRows.map((t) => ({
      id: t.id,
      label: t.food_label?.trim() || 'Diet trial',
      status: t.status,
      endedAt: dayKeyOrNull(t.ended_at),
    })),
  };
}

/** A DATE column's day, whichever spelling hydration handed back; null when unreadable. */
function dayKeyOrNull(v: string | null): string | null {
  const day = v?.slice(0, 10) ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/**
 * The fields a reopened visit's *Done* (or leaving it) must write: only those that differ
 * from what the record holds, normalised the way `updateVisitDetails` writes them. An
 * empty patch writes nothing, so a reopen with no change leaves `updated_at` alone and
 * cannot win an LWW race against a real edit from another device (§4.4 AC 16).
 */
export function visitFieldsPatch(
  record: Pick<LocalVetVisit, 'visited_at' | 'clinic_name' | 'vet_name' | 'reason' | 'notes'>,
  fields: { visitedAt: Date; clinicName: string; vetName: string; reason: string; notes: string },
): VisitDetailsPatch {
  const patch: VisitDetailsPatch = {};
  const visitedAt = localDateKey(fields.visitedAt);
  if (visitedAt !== record.visited_at) patch.visitedAt = visitedAt;
  if (trimOrNull(fields.clinicName) !== trimOrNull(record.clinic_name)) patch.clinicName = fields.clinicName;
  if (trimOrNull(fields.vetName) !== trimOrNull(record.vet_name)) patch.vetName = fields.vetName;
  if (trimOrNull(fields.reason) !== trimOrNull(record.reason)) patch.reason = fields.reason;
  if (trimOrNull(fields.notes) !== trimOrNull(record.notes)) patch.notes = fields.notes;
  return patch;
}

// ── The CUL-945 guard: a link is refused on the device, not 25 cycles later ─────

/**
 * Does this visit belong to this pet, on this device?
 *
 * WHY THIS EXISTS AT ALL. Migration 067's `enforce_vet_visit_link_same_pet` raises
 * `23514` for a link across pets or accounts, and `23514` is TERMINAL
 * (`lib/syncQueue.ts`), so the FIRST push quarantines. What is lost is not the link
 * but the WHOLE PRESCRIPTION — drug, dose, schedule, indication — never recorded
 * server-side while it goes on rendering locally on Home, the widget and the
 * rundown. `updateRegimen` cannot clear the column (by design: provenance is set
 * once), so an owner edit re-arms the row and it re-quarantines. Permanently.
 * That is CUL-945, and it is latent only because no caller passed a link until now.
 *
 * So the device answers first. `false` for a visit that is missing, soft-deleted, or
 * another pet's — a missing visit is refused rather than waved through, because the
 * server will refuse it too and the owner is standing here now.
 *
 * KNOWN LIMIT, stated rather than implied: a device that has not yet hydrated a
 * visit another device logged will answer `false` for a link that would in fact be
 * legal. That is the safe direction — it costs a provenance link the owner can set
 * later from the record, where the bricked state costs the prescription.
 */
// The same-pet CHECK and its refusal live in `lib/vetVisitLink.ts`, not here, and
// the reason is measured rather than stylistic: their two callers (`startRegimen`,
// `startDietTrial`) sit inside Home's transitive import closure, so importing this
// model from them pulled every write below into the set `guards/homeWrites.test.ts`
// scans. Re-exported so the companion's own screens still reach them through one
// module — see that file's header.
export { visitIsForPet, VetVisitLinkRefused } from './vetVisitLink';

/**
 * The way OUT of the bricked state (CUL-945's third clause).
 *
 * Clears `vet_visit_id` on this pet's courses and trials that are BOTH quarantined
 * on the same-pet refusal AND carrying a link this device cannot resolve for the
 * pet — then re-arms them, so the next push carries the record without the link.
 *
 * BOTH CONDITIONS, and the first is what makes this safe. "The link does not resolve
 * locally" is true of a perfectly good link on a device that has not hydrated the
 * visit yet, and clearing it there would destroy real provenance. A row the SERVER
 * has already refused ABOUT THIS COLUMN is a different thing: the refusal is the
 * evidence that the link is wrong, and dropping it is strictly a recovery.
 *
 * THE MATCH IS THE TRIGGER'S OWN SENTENCE, NOT THE BARE SQLSTATE, and the adversarial
 * pass is why. `23514` is `check_violation` — not a link code. `medications` carries
 * two other named CHECKs from migration 049, and `lib/medications.ts` says outright
 * that the local mirror does NOT enforce the server's mutual-exclusion one — so a
 * locally-representable row produces a non-link `23514`. Paired with the second arm
 * (true for any visit this device has not hydrated: the household's second phone),
 * matching on the code alone destroys a VALID link, re-arms the row, and it
 * re-quarantines on the real constraint with its provenance gone for good
 * (`updateRegimen` cannot set the column back).
 *
 * So the predicate reads the message migrations 066/067 raise — "vet_visit_id %% must
 * reference a vet visit for the same pet (%%)" — which `formatSyncError` parks after
 * the code ("code first so the column is greppable by failure class"). C-31 keeps that
 * message stable and safe to match: it names only `NEW.*` values, never a field read
 * off another row.
 *
 * Returns how many rows it repaired, so a caller can say so or stay quiet.
 */
export async function repairRefusedVisitLinks(petId: string): Promise<number> {
  const db = getDb();
  const now = new Date().toISOString();
  let repaired = 0;
  for (const table of ['medications', 'diet_trials'] as const) {
    const res = await db.runAsync(
      `UPDATE ${table}
          SET vet_visit_id = NULL, visit_origin = NULL,
              updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
        WHERE pet_id = ?
          AND vet_visit_id IS NOT NULL
          AND sync_error LIKE '23514:%'
          AND sync_error LIKE '%vet_visit_id%must reference a vet visit for the same pet%'
          AND NOT EXISTS (
                -- visit-read: anyContact — link integrity: a course may name any contact.
                SELECT 1 FROM vet_visits v
                 WHERE v.id = ${table}.vet_visit_id
                   AND v.pet_id = ${table}.pet_id
                   AND v.deleted_at IS NULL
              )`,
      [now, petId],
    );
    repaired += res.changes;
  }
  return repaired;
}

// ── Writing the visit (§4.1 D1) ─────────────────────────────────────────────────

export interface VisitFromAppointmentInput {
  /** The appointment ROW — `pet_id` is taken from here and never from the store's
   *  active pet (AC 11). Passing the row rather than an id is the point: a caller
   *  cannot supply a pet and an appointment that disagree. */
  appointment: Pick<AppointmentDetail, 'id' | 'pet_id' | 'clinic_name' | 'vet_name' | 'reason' | 'notes_draft'>;
  /** 'YYYY-MM-DD', the local calendar day of the visit (never `toISOString()` — the
   *  CUL-946 bug on the screen this replaces). */
  visitedAt: string;
  clinicName?: string | null;
  vetName?: string | null;
  reason?: string | null;
  /** The notes as they stand. Defaults to the appointment's draft, which is what
   *  "the draft moves into vet_visits.notes" means. */
  notes?: string | null;
  now?: Date;
  newId?: () => string;
}

/**
 * Create the visit this appointment became, and mark the appointment attended.
 *
 * ONE TRANSACTION, for the reason `startDietTrial` wraps its own: the visit row and
 * the attendance link are a single fact. A throw between them leaves a visit nothing
 * points at and an appointment still sitting on Home asking whether the visit
 * happened — with the owner's notes now in a row they have no door to.
 *
 * The draft is MOVED, not copied: `notes_draft` is nulled in the same transaction so
 * the record holds one copy of what the owner typed.
 *
 * ONCE PER BOOKING. The attendance UPDATE matches only a booking with no visit yet, so
 * a second log of the same appointment rolls its own INSERT back rather than minting a
 * second visit and re-pointing the booking at it, which orphaned the first (F4: Back
 * from the saved visit landed on a Get ready that still looked live, and its Take
 * notes → Done → Save did exactly that). First visit wins, like the course and trial
 * links below.
 */
export async function logVisitFromAppointment(input: VisitFromAppointmentInput): Promise<string> {
  const { newId = uuid, now = new Date() } = input;
  const db = getDb();
  const id = newId();
  const nowIso = now.toISOString();
  const appt = input.appointment;
  const notes = input.notes !== undefined ? input.notes : appt.notes_draft;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO vet_visits
         (id, pet_id, visited_at, clinic_name, vet_name, reason, notes, channel, created_at, updated_at, synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'in_clinic', ?, ?, 0)`,
      [
        id,
        // FROM THE APPOINTMENT. The retired `app/vet-visit.tsx` read `activePet` at
        // save time, and AC 11 is the test that catches that shape.
        appt.pet_id,
        input.visitedAt,
        trimOrNull(input.clinicName !== undefined ? input.clinicName : appt.clinic_name),
        trimOrNull(input.vetName !== undefined ? input.vetName : appt.vet_name),
        trimOrNull(input.reason !== undefined ? input.reason : appt.reason),
        trimOrNull(notes),
        nowIso,
        nowIso,
      ],
    );
    const res = await db.runAsync(
      `UPDATE vet_appointments
          SET vet_visit_id = ?, notes_draft = NULL, cancelled_at = NULL,
              updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
        WHERE id = ? AND vet_visit_id IS NULL`,
      [id, nowIso, appt.id],
    );
    // `cancelled_at = NULL` (CUL-2823 CV-07.1): a booking is never both logged and
    // cancelled. The after-visit screen holds the row it opened with, so a cancel can
    // land under it (another phone, a pull) before Save. The owner saving the visit is
    // the later and better answer to "did it happen", and a row holding both would sit
    // in neither list, refuse a restore, and stop counting as attended for the care
    // state (the quiet side). Clearing it is the louder of the two repairs that keep
    // the save.
    if (res.changes === 0) {
      // Inside the transaction, so the visit INSERT above rolls back with it. Two ways
      // here, and neither may leave a visit behind: an appointment that vanished under
      // the screen (deleted on another device) would leave a half-attended pair, and
      // one ALREADY logged would gain a second visit (see the header).
      throw new Error(`logVisitFromAppointment: no unlogged appointment row matched id ${appt.id}`);
    }
  });

  appointmentsChanged();
  return id;
}

/** The fields the after-visit screen and Edit both write. Every one is optional; an
 *  omitted key leaves the column alone, because these three callers each own a
 *  different subset of the row. */
/** Where a course came from (CUL-2749 PR-06, spec §4.6 D5): the visit or contact it names. */
export interface CourseVisitSource {
  visitId: string;
  /** NULL when this phone never learned the record's channel: the row then says nothing about it. */
  channel: VisitChannel | null;
  visitedAt: string;
}

/**
 * The record each course names through `medications.vet_visit_id`, for a medication page's
 * source row. Keyed by the course (regimen) id; a course naming no record, or a deleted one,
 * is absent, so its page shows no source rather than a door to nothing.
 *
 * PROVENANCE, never a number (the reader bound, CUL-746): it returns a date and a channel to
 * print beside the course and is read by no count, window or engine.
 */
export async function readCourseVisitSources(courseIds: readonly string[]): Promise<Map<string, CourseVisitSource>> {
  const out = new Map<string, CourseVisitSource>();
  if (courseIds.length === 0) return out;
  const marks = courseIds.map(() => '?').join(', ');
  const rows = await getDb().getAllAsync<{ course_id: string; visit_id: string; channel: string | null; visited_at: string }>(
    // visit-read: anyContact — a course's source row names the visit OR the contact that started it.
    `SELECT m.id AS course_id, v.id AS visit_id, v.channel, v.visited_at
       FROM medications m JOIN vet_visits v ON v.id = m.vet_visit_id
      WHERE m.id IN (${marks}) AND v.deleted_at IS NULL AND v.pet_id = m.pet_id`,
    [...courseIds],
  );
  for (const r of rows) {
    out.set(r.course_id, { visitId: r.visit_id, channel: channelOf(r.channel), visitedAt: r.visited_at });
  }
  return out;
}

export interface VisitDetailsPatch {
  visitedAt?: string;
  clinicName?: string | null;
  vetName?: string | null;
  reason?: string | null;
  notes?: string | null;
  /** 'YYYY-MM-DD' — the date the vet said to come back on, or null to clear it. */
  nextVisitAt?: string | null;
  /** CUL-2766 (R12) — a saved contact's channel, edited. Phone to At the clinic makes the
   *  record an exam and the reverse a contact; every exam reader filters when it reads, so
   *  the report window follows the corrected record in both directions. */
  channel?: VisitChannel;
  /** CUL-2766 — the optional time, an ISO instant, or null to clear it. */
  contactedAt?: string | null;
}

/**
 * Update a visit's own fields (D1's Save over a lazily-created row, and D3's Edit).
 *
 * Column-by-column rather than a fixed UPDATE list: `notes` and `next_visit_at` have
 * three distinct meanings here — unchanged, cleared, and set — and a fixed statement
 * can only express two of them. The C-10 rule restated: a field preserves on
 * omission when the caller is not describing it.
 */
export async function updateVisitDetails(visitId: string, patch: VisitDetailsPatch): Promise<void> {
  const sets: string[] = [];
  const args: (string | null)[] = [];
  if (patch.visitedAt !== undefined) { sets.push('visited_at = ?'); args.push(patch.visitedAt); }
  if (patch.clinicName !== undefined) { sets.push('clinic_name = ?'); args.push(trimOrNull(patch.clinicName)); }
  if (patch.vetName !== undefined) { sets.push('vet_name = ?'); args.push(trimOrNull(patch.vetName)); }
  if (patch.reason !== undefined) { sets.push('reason = ?'); args.push(trimOrNull(patch.reason)); }
  if (patch.notes !== undefined) { sets.push('notes = ?'); args.push(trimOrNull(patch.notes)); }
  if (patch.nextVisitAt !== undefined) { sets.push('next_visit_at = ?'); args.push(patch.nextVisitAt); }
  if (patch.channel !== undefined) {
    // Refused here rather than at the server's CHECK, where it would quarantine the row.
    if (!(VISIT_CHANNELS as readonly string[]).includes(patch.channel)) {
      throw new Error(`updateVisitDetails: unknown channel ${String(patch.channel)}`);
    }
    sets.push('channel = ?');
    args.push(patch.channel);
  }
  if (patch.contactedAt !== undefined) {
    if (patch.contactedAt !== null && Number.isNaN(new Date(patch.contactedAt).getTime())) {
      throw new Error('updateVisitDetails: contactedAt is not an instant');
    }
    sets.push('contacted_at = ?');
    args.push(patch.contactedAt === null ? null : new Date(patch.contactedAt).toISOString());
  }
  // Nothing to write is not an error and must not become a bare `SET updated_at`:
  // moving the version of a row nothing changed re-queues it for no reason and,
  // under LWW, lets it win over a real edit from another device.
  if (sets.length === 0) return;

  const now = new Date().toISOString();
  const res = await getDb().runAsync(
    `UPDATE vet_visits
        SET ${sets.join(', ')}, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND deleted_at IS NULL`,
    [...args, now, visitId],
  );
  if (res.changes === 0) {
    throw new Error(`updateVisitDetails: no visit row matched id ${visitId}`);
  }
  // No reminder signal: since CUL-2728 (D1) no reminder names a visit's date.
}

/**
 * *Clear the recheck* (Correct the visit, CUL-2822; CV-06.1): `next_visit_at` to null and
 * nothing else. Returns the date it cleared, which is what *Undo* puts back, or null when
 * the visit named no recheck (another phone cleared it first): nothing was written then,
 * so the row's version does not move for a write that changed nothing.
 *
 * NEVER A BOOKING. A recheck the owner booked through *Book it* is its own
 * `vet_appointments` row with its own *Change* and *Remove*; clearing the vet's "around"
 * leaves it standing (PM, 2026-12-01: cancelling it here could drop a real appointment
 * and its reminder). `recheckBookingsToName` is how the sheet says it is still there.
 */
export async function clearVisitRecheck(visitId: string): Promise<string | null> {
  const db = getDb();
  // visit-read: anyContact — one row by id, the record's own recheck, whatever its channel.
  const [row] = await db.getAllAsync<{ next_visit_at: string | null }>(
    'SELECT next_visit_at FROM vet_visits WHERE id = ? AND deleted_at IS NULL',
    [visitId],
  );
  if (!row) throw new Error(`clearVisitRecheck: no visit row matched id ${visitId}`);
  if (!row.next_visit_at) return null;
  const now = new Date().toISOString();
  // Compare-and-set on the date just read: a *Set* that landed between the read and this
  // write is a newer answer, and it stays.
  const res = await db.runAsync(
    `UPDATE vet_visits
        SET next_visit_at = NULL, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND deleted_at IS NULL AND next_visit_at = ?`,
    [now, visitId, row.next_visit_at],
  );
  return res.changes === 0 ? null : row.next_visit_at;
}

/**
 * *Undo* on a cleared recheck: the date goes back only while the visit still names none.
 * A recheck *Set* since the clear is the newer answer and is never overwritten by the
 * older one. Returns whether the date went back.
 */
export async function restoreVisitRecheck(visitId: string, dayKey: string): Promise<boolean> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) throw new Error('restoreVisitRecheck: not a day key');
  const now = new Date().toISOString();
  const res = await getDb().runAsync(
    `UPDATE vet_visits
        SET next_visit_at = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND deleted_at IS NULL AND next_visit_at IS NULL`,
    [dayKey, now, visitId],
  );
  return res.changes > 0;
}

// ── The three link writers (provenance only — a link never moves a number) ──────

/**
 * *Keep* on a plan row: this course carries on, and — if the record does not already
 * say where it came from — it came from this visit.
 *
 * `started_at` NEVER MOVES, and neither does anything else the course computes from
 * (§4.1 D1, TG-5). The one column written is the link — which is why *Keep* leaves
 * `COUNT(*) WHERE status = 'active'` exactly where it was (AC 7).
 *
 * FIRST PROVENANCE WINS: `WHERE … AND vet_visit_id IS NULL`, so a course prescribed
 * at March's visit and confirmed again in September keeps saying March. The first
 * draft wrote the column unconditionally, and the adversarial pass drove what that
 * costs: tapping *Keep* RELOCATED the link, so March's visit silently stopped listing
 * Cerenia in its plan and September's started. `readVisitLinks`' own header says the
 * visit contributes no number of its own — and the number it renders had just moved
 * between two visits.
 *
 * The diff's argument for *Stopped* was already the argument for this: `vet_visit_id`
 * is where a course CAME FROM, and a course kept here started somewhere else. Returns
 * whether it wrote, so the caller's line can say which of the two happened rather
 * than assert one (CUL-825), and on a claim-rule refusal the verdict, so it can say why
 * (CUL-3061).
 *
 * THE CLAIM RULE HOLDS HERE TOO (CUL-3055). A first-wins write still made a claim: a new
 * visit's plan offers every running course, and its day is the owner's pick, so logging a
 * Sep 16 visit in December and tapping *Keep* tied in a course that began Dec 1, though
 * Nov 14 sat between, and the vet report printed it as started at Sep 16. So the write
 * runs `visitClaim` (`lib/visitClaim.ts`) against the rows as they stand inside its
 * transaction, the attach path's discipline, and leaves the course untied on a refusal.
 * A refusal costs only the link: the verdict the owner tapped is not a link write, and the
 * caller's line says the claim rule's reason (`keepRefusedNote`). The rule also holds the pet:
 * a visit that is not this course's pet's is not in the list the rule reads, so it is
 * refused as gone, beneath the `visitIsForPet` check the caller makes.
 */
export async function linkCourseToVisit(medicationId: string, visitId: string): Promise<KeepLink> {
  return linkFirstIfClaimed('course', medicationId, visitId);
}

/** The same for a running trial: first-wins, and claim-checked, for the same reasons. */
export async function linkTrialToVisit(trialId: string, visitId: string): Promise<KeepLink> {
  return linkFirstIfClaimed('trial', trialId, visitId);
}

/**
 * What a *Keep* chip's link write did (CUL-3061).
 *
 * `refused` is set ONLY when the claim rule turned down an untied item: the one case where
 * the owner is owed a reason, since nothing else holds the link and the vet report will not
 * list the item under this visit. First wins (a link already there, or one made since the
 * read) and a missing item leave it null: those rows read as they always have.
 */
export interface KeepLink {
  linked: boolean;
  refused: { verdict: Extract<ClaimVerdict, { allowed: false }>; visitDay: string } | null;
}

/**
 * The *Keep* chips' write: link an UNTIED item to this visit when D3 allows it. Returns
 * whether it wrote, and D3's verdict when D3 is what refused.
 *
 * FIRST WINS is kept exactly as the old `WHERE vet_visit_id IS NULL` had it: an item with
 * any link, a deleted visit's included, is left alone (only *Add to this visit* re-ties
 * one whose visit was deleted, and says so). Zero rows from the compare-and-set is a link
 * made since the read: also first wins, also not linked, and never `refused`: the item
 * is on a visit, so the claim rule had nothing to say about it.
 *
 * No zero-row throw for a missing item: zero rows is the ORDINARY outcome for an
 * already-linked one, and the callers read the item from the local mirror a moment ago.
 */
async function linkFirstIfClaimed(kind: ClaimItemKind, itemId: string, visitId: string): Promise<KeepLink> {
  let result: KeepLink = { linked: false, refused: null };
  await getDb().withTransactionAsync(async () => {
    const item = await readClaimItem(kind, itemId);
    if (!item || item.vetVisitId !== null) return;
    const visits = await readClaimVisits(item.petId);
    const verdict = visitClaim(item, visitId, visits);
    if (!verdict.allowed) {
      // The verdict leaves with the refusal so the caller can say why (CUL-3061). The day is
      // the visit's own; `visit_gone` has none, and its line does not read one.
      result = { linked: false, refused: { verdict, visitDay: visits.find((v) => v.id === visitId)?.day ?? '' } };
      return;
    }
    result = { linked: (await writeLink(kind, itemId, visitId, null, new Date().toISOString())) > 0, refused: null };
  });
  return result;
}

// ── Attach, take off and move (Correct the visit, CUL-2821; spec §4.5 D3 with O1) ──
//
// The chips above write a link AT the visit, first wins. These four correct one
// AFTERWARDS, and that is the path the rule in `lib/visitClaim.ts` exists for: an attach
// or a move is refused unless `visitClaim` allows it against the rows as they stand
// inside the transaction, so a list read a minute ago cannot authorise a write.
//
// WHAT EVERY ONE OF THEM WRITES: `vet_visit_id`, and the row's sync columns. Nothing the
// course or trial computes from (§4.1 D1, TG-5): no date, no status, no dose. Each moves
// `updated_at` and re-queues (C-23), so the link reaches the server and the vet report,
// which reads the link as it stands there.
//
// ONE LINK COLUMN, SO ONE VISIT. An item cannot name two visits; what can go wrong is the
// link moving under a stale screen, so each write is a compare-and-set on the value the
// transaction read (`vet_visit_id IS ?`). Zero rows means the row changed since: the write
// is refused as `stale` and nothing moves.

/** Why an attach or a move wrote nothing. Never owner-facing text: callers map `reason`. */
export class VisitClaimRefused extends Error {
  constructor(readonly reason: ClaimRefusal['reason'] | 'item_gone' | 'other_pet' | 'stale') {
    super(`visit claim refused: ${reason}`);
    this.name = 'VisitClaimRefused';
  }
}

const LINK_TABLE: Record<ClaimItemKind, 'medications' | 'diet_trials'> = {
  course: 'medications',
  trial: 'diet_trials',
};

interface ClaimItemRow extends ClaimItem {
  petId: string;
  title: string;
  status: string;
}

/** A course or trial as the rule reads it, from the local mirror. Null when it is not here. */
async function readClaimItem(kind: ClaimItemKind, id: string): Promise<ClaimItemRow | null> {
  const titleColumn = kind === 'course' ? 'drug_name' : 'food_label';
  const rows = await getDb().getAllAsync<{
    id: string; pet_id: string; title: string | null; started_at: string | null;
    ended_at: string | null; status: string; vet_visit_id: string | null;
  }>(
    `SELECT id, pet_id, ${titleColumn} AS title, started_at, ended_at, status, vet_visit_id
       FROM ${LINK_TABLE[kind]} WHERE id = ? LIMIT 1`,
    [id],
  );
  const r = rows[0];
  return r ? toClaimItemRow(kind, r) : null;
}

function toClaimItemRow(
  kind: ClaimItemKind,
  r: { id: string; pet_id: string; title: string | null; started_at: string | null;
       ended_at: string | null; status: string; vet_visit_id: string | null },
): ClaimItemRow {
  return {
    kind,
    id: r.id,
    petId: r.pet_id,
    title: r.title?.trim() || (kind === 'course' ? 'Medication' : 'Diet trial'),
    startedOn: startDayOf(r.started_at),
    endedOn: startDayOf(r.ended_at),
    active: r.status === 'active',
    status: r.status,
    vetVisitId: r.vet_visit_id,
  };
}

/**
 * What a visit screen says when a course or trial it started was saved WITHOUT the visit
 * link (CUL-3053): the shipped `claimLine` reason, the same words *Add to this visit* puts
 * under a row it will not attach. Null when the link landed or none was asked for.
 */
export function newRecordNotLinkedCopy(
  link: NewRecordVisitLink | null,
  now: Date = new Date(),
): { title: string; body: string } | null {
  if (!link || link.linked) return null;
  const why = notLinkedReason(link.verdict, link.visitDay, now);
  return {
    title: 'Saved, not linked to this visit',
    body: `${why}, so the ${link.kind === 'course' ? 'medication' : 'diet trial'} is saved on its own. The vet report won’t list it under this visit.`,
  };
}

/**
 * The shipped `claimLine` reason a visit screen gives for a link the claim rule refused.
 * `visit_gone` cannot mean gone on a visit screen (each writer confirmed the visit first):
 * it is a visit whose own day cannot be read, and the owner is looking at it.
 */
function notLinkedReason(verdict: ClaimVerdict, visitDay: string, now: Date): string {
  return !verdict.allowed && verdict.reason === 'visit_gone'
    ? 'This visit has no date on record'
    : claimLine(verdict, visitDay, (day) => formatVisitDate(day, now));
}

/**
 * The row note *How did it go?* writes when *Keep* (or *Changed*, or *Extend the trial*)
 * could not tie the item here because this visit may not claim it (CUL-3061): the reason,
 * in the words *Add to this visit* puts under a row it will not attach. Null when the claim
 * rule did not refuse, so first wins and a written link keep their own lines.
 */
export function keepRefusedNote(link: KeepLink | null, now: Date = new Date()): string | null {
  if (!link?.refused) return null;
  return notLinkedReason(link.refused.verdict, link.refused.visitDay, now);
}

/** CUL-3037 (migration 130): how a course or trial reached its visit from a summary. */
export type VisitOrigin = 'summary_made' | 'summary_added';

/**
 * Every link write here also writes `visit_origin` (CUL-3037): the origin follows the link,
 * as migration 130's trigger makes it on the server. A link moved or taken off with a stale
 * origin left on the phone would ride the NEXT link write up as a changed origin, which the
 * trigger keeps, so a course linked by hand would read as saved from a summary and stop
 * quieting findings it should (S4 split). `guards/visitOriginWriters.test.ts` pins it.
 */
async function writeLink(
  kind: ClaimItemKind,
  itemId: string,
  to: string | null,
  expected: string | null,
  now: string,
  origin: VisitOrigin | null = null,
): Promise<number> {
  const res = await getDb().runAsync(
    `UPDATE ${LINK_TABLE[kind]}
        SET vet_visit_id = ?, visit_origin = ?,
            updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND vet_visit_id IS ?`,
    [to, to === null ? null : origin, now, itemId, expected],
  );
  return res.changes;
}

/** The origin a course or trial holds now (CUL-3037), for an Undo that puts it back. */
export async function readVisitOrigin(kind: ClaimItemKind, itemId: string): Promise<VisitOrigin | null> {
  const row = await getDb().getFirstAsync<{ visit_origin: string | null }>(
    `SELECT visit_origin FROM ${LINK_TABLE[kind]} WHERE id = ?`,
    [itemId],
  );
  const v = row?.visit_origin ?? null;
  return v === 'summary_made' || v === 'summary_added' ? v : null;
}

/**
 * *Attach* on *Add to this visit*: tie a course or trial already on the record to a saved
 * visit, when D3 allows it. Throws `VisitClaimRefused` and writes nothing otherwise.
 *
 * The read and the write share a transaction, and the write is conditional on the link
 * the read saw, so two attaches racing for one item cannot both land and neither can land
 * over a link made in between.
 */
export async function attachToVisit(
  kind: ClaimItemKind,
  itemId: string,
  visitId: string,
  origin: VisitOrigin | null = null,
): Promise<void> {
  const db = getDb();
  await db.withTransactionAsync(async () => {
    const item = await readClaimItem(kind, itemId);
    if (!item) throw new VisitClaimRefused('item_gone');
    const visits = await readClaimVisits(item.petId);
    // A visit that is not this pet's is not in the list, so it reads as gone: the same-pet
    // rule (migration 067) is held here before the server has to refuse it.
    const verdict = visitClaim(item, visitId, visits);
    if (!verdict.allowed) throw new VisitClaimRefused(verdict.reason);
    if (item.vetVisitId === visitId) return; // already here: nothing to write, nothing to re-queue
    const changes = await writeLink(kind, itemId, visitId, item.vetVisitId, new Date().toISOString(), origin);
    if (changes === 0) throw new VisitClaimRefused('stale');
  });
}

/**
 * *Take off this visit*: the link back to empty, and nothing else (CV-05.2). Returns
 * whether it wrote. `false` is the item no longer naming this visit (moved or taken off
 * elsewhere meanwhile): there is nothing to take off and nothing to undo, and the caller
 * says so rather than showing an *Undo* that would attach it.
 */
export async function takeOffVisit(kind: ClaimItemKind, itemId: string, visitId: string): Promise<boolean> {
  return (await writeLink(kind, itemId, null, visitId, new Date().toISOString())) > 0;
}

/**
 * What *Take off this visit* did (CUL-3089). `took` carries the origin it cleared, the one
 * the *Undo* puts back. `gone`: the item no longer named this visit. `syncing`: nothing was
 * written, because the phone cannot know the origin it would clear (see below).
 */
export type TakeOffWithOrigin =
  | { status: 'took'; origin: VisitOrigin | null }
  | { status: 'gone' }
  | { status: 'syncing' };

/** Compare-and-set tries before the take off stops waiting on a moving origin. */
const TAKE_OFF_ORIGIN_TRIES = 3;

/**
 * The re-pull that teaches an upgraded phone `visit_origin` (COLUMN_UPGRADES `rehydrate`):
 * `initDb` deletes the table's watermark on the launch that adds the column, and the hydrate
 * sets it again only after every row, the origin fill included, has been written. No row
 * means the phone may hold a link without the marker the server holds (CUL-3089 instance 1).
 * An account with no row of this kind on the server earns the row too: an empty full pull
 * writes the floor watermark (CUL-3101, `markEmptyFullPull` in lib/sync.ts), since an empty
 * answer proves there is no server marker to miss. Before that it read pending for good.
 *
 * NOT A PROOF THE PHONE HOLDS THE SERVER'S MARKER once a row exists (adversarial pass 1,
 * B1a/B1b): a re-pull can skip a row (a phone clock ahead, an unsynced row) and still set
 * the watermark, and another phone can add the marker after this one's last pull. Only the
 * server can see those; CUL-3100 (migration 132) restores the origin there.
 */
async function visitOriginPullPending(kind: ClaimItemKind): Promise<boolean> {
  const row = await getDb().getFirstAsync<{ one: number }>(
    'SELECT 1 AS one FROM sync_watermarks WHERE table_name = ?',
    [LINK_TABLE[kind]],
  );
  return !row;
}

async function stillNames(table: string, itemId: string, visitId: string): Promise<boolean> {
  const now = await getDb().getFirstAsync<{ vet_visit_id: string | null }>(
    `SELECT vet_visit_id FROM ${table} WHERE id = ?`,
    [itemId],
  );
  return now?.vet_visit_id === visitId;
}

/**
 * *Take off this visit*, keeping the origin it cleared for the *Undo* (CUL-3089).
 *
 * The read and the write are one compare-and-set on the origin: the UPDATE lands only while
 * the row still holds the link AND the origin read. A hydrate fill that teaches the phone the
 * server's marker between the two (instance 2) makes the write miss; it reads again and
 * retries. A single statement cannot do it (SQLite's RETURNING gives the NEW values), and
 * `withTransactionAsync` does not keep the hydrate's statements out of the transaction.
 *
 * REFUSED, NOT UNDO-LESS (PM ruling A2, 2026-12-10). While the origin re-pull is pending and
 * the origin reads NULL, or the origin never holds still, the phone cannot know what it would
 * clear, so it writes nothing and says to try again. Taking it off without an *Undo* was the
 * first plan; its only way back (adding it again) cannot restore `summary_made`, and it left
 * a one-tap take off with no safety net (C-21).
 */
export async function takeOffVisitKeepingOrigin(
  kind: ClaimItemKind,
  itemId: string,
  visitId: string,
): Promise<TakeOffWithOrigin> {
  const table = LINK_TABLE[kind];
  // Read BEFORE the origin: a pull that lands between the two only makes this answer the
  // more careful one.
  const pullPending = await visitOriginPullPending(kind);
  for (let attempt = 0; attempt < TAKE_OFF_ORIGIN_TRIES; attempt++) {
    const origin = await readVisitOrigin(kind, itemId);
    if (origin === null && pullPending) {
      return (await stillNames(table, itemId, visitId)) ? { status: 'syncing' } : { status: 'gone' };
    }
    const res = await getDb().runAsync(
      `UPDATE ${table}
          SET vet_visit_id = NULL, visit_origin = NULL,
              updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
        WHERE id = ? AND vet_visit_id IS ? AND visit_origin IS ?`,
      [new Date().toISOString(), itemId, visitId, origin],
    );
    if (res.changes > 0) return { status: 'took', origin };
    if (!(await stillNames(table, itemId, visitId))) return { status: 'gone' };
    // The link stands and the origin moved under the read: read it again.
  }
  // The origin kept moving (or holds a value the phone does not know): write nothing.
  return { status: 'syncing' };
}

/**
 * The snackbar's *Undo* after a take off: put the same link back.
 *
 * NOT RE-JUDGED BY D3, deliberately. It restores a state the record held seconds ago, and
 * the rule is checked at attach and move only (§4.5): a chip-written link the rule would
 * not admit today must still come back, or *Take off* would be a one-way door with an
 * *Undo* that lies. What it does hold: the item is still untied (so it cannot take a link
 * made since), and the visit is still live and this pet's (so it cannot point at a deleted
 * visit or across pets). Returns whether it wrote.
 */
export async function undoTakeOff(
  kind: ClaimItemKind,
  itemId: string,
  visitId: string,
  origin: VisitOrigin | null = null,
): Promise<boolean> {
  const table = LINK_TABLE[kind];
  // CUL-3037: the origin goes back too, so an Undo restores the state exactly (a course saved
  // from a summary stays one; losing it would let it quiet findings again).
  // visit-read: anyContact — the link goes back to the record it named, whatever its channel.
  const res = await getDb().runAsync(
    `UPDATE ${table} SET vet_visit_id = ?, visit_origin = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
      WHERE id = ? AND vet_visit_id IS NULL
        AND EXISTS (SELECT 1 FROM vet_visits v
                     WHERE v.id = ? AND v.pet_id = ${table}.pet_id AND v.deleted_at IS NULL)`,
    [visitId, origin, new Date().toISOString(), itemId, visitId],
  );
  return res.changes > 0;
}

/**
 * *Move to another visit*: one compare-and-set update (CV-05.3). The target must be a
 * visit D3 allows for the item once it no longer names `fromVisitId`; the write lands only
 * while the item still names `fromVisitId`.
 */
export async function moveToVisit(
  kind: ClaimItemKind,
  itemId: string,
  fromVisitId: string,
  toVisitId: string,
): Promise<void> {
  if (fromVisitId === toVisitId) return;
  const db = getDb();
  await db.withTransactionAsync(async () => {
    const item = await readClaimItem(kind, itemId);
    if (!item) throw new VisitClaimRefused('item_gone');
    if (item.vetVisitId !== fromVisitId) throw new VisitClaimRefused('stale');
    const verdict = visitClaim(item, toVisitId, await readClaimVisits(item.petId), { ignoreLinkTo: fromVisitId });
    if (!verdict.allowed) throw new VisitClaimRefused(verdict.reason);
    const changes = await writeLink(kind, itemId, toVisitId, fromVisitId, new Date().toISOString());
    if (changes === 0) throw new VisitClaimRefused('stale');
  });
}

/** One row of *Add to this visit*: an item on the pet's record and whether it may attach. */
export interface AttachCandidate {
  kind: ClaimItemKind;
  id: string;
  title: string;
  verdict: ClaimVerdict;
  /** The line under the title: why it can be attached, or why not (`claimLine`). */
  line: string;
}

/**
 * The pet's courses and trials that are not on this visit, each with its verdict
 * (CV-05.1). Every one is returned, allowed or not: a refused item is listed with its
 * reason, never hidden, so the owner is not left wondering where a medication went.
 * Allowed rows first, then by start, newest first. Null when the visit is not on the record.
 */
export async function readAttachCandidates(
  visitId: string,
  now: Date = new Date(),
): Promise<{ petId: string; visitDay: string; candidates: AttachCandidate[] } | null> {
  const db = getDb();
  // visit-read: anyContact — one row by id, the page's own visit, whatever its channel.
  const visitRows = await db.getAllAsync<{ id: string; pet_id: string; visited_at: string }>(
    `SELECT id, pet_id, visited_at FROM vet_visits WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
    [visitId],
  );
  const visit = visitRows[0];
  if (!visit) return null;
  const [visits, courses, trials] = await Promise.all([
    readClaimVisits(visit.pet_id),
    db.getAllAsync<Parameters<typeof toClaimItemRow>[1]>(
      `SELECT id, pet_id, drug_name AS title, started_at, ended_at, status, vet_visit_id
         FROM medications WHERE pet_id = ?`,
      [visit.pet_id],
    ),
    db.getAllAsync<Parameters<typeof toClaimItemRow>[1]>(
      `SELECT id, pet_id, food_label AS title, started_at, ended_at, status, vet_visit_id
         FROM diet_trials WHERE pet_id = ?`,
      [visit.pet_id],
    ),
  ]);
  const formatDay = (day: string) => formatVisitDate(day, now);
  const items = [
    ...courses.map((r) => toClaimItemRow('course', r)),
    ...trials.map((r) => toClaimItemRow('trial', r)),
  ].filter((i) => i.vetVisitId !== visitId);
  const candidates = items.map((item) => {
    const verdict = visitClaim(item, visitId, visits);
    return { kind: item.kind, id: item.id, title: item.title, verdict, line: claimLine(verdict, visit.visited_at, formatDay), startedOn: item.startedOn };
  });
  candidates.sort((a, b) =>
    Number(b.verdict.allowed) - Number(a.verdict.allowed)
    || (b.startedOn ?? '').localeCompare(a.startedOn ?? '')
    || a.title.localeCompare(b.title, 'en')
    || a.id.localeCompare(b.id));
  return {
    petId: visit.pet_id,
    visitDay: visit.visited_at,
    candidates: candidates.map(({ startedOn: _startedOn, ...c }) => c),
  };
}

/** A visit an item may be moved to, as the picker lists it. */
export interface MoveTarget {
  visitId: string;
  /** 'YYYY-MM-DD'. */
  day: string;
  /** 'Sep 16' and, when the visit recorded any, ' · Riverside Animal Hospital · Dr. Chen'. */
  label: string;
}

/**
 * The visits *Move to another visit* may offer for an item on `fromVisitId`: only those
 * D3 allows (CV-05.3), newest first. Empty when there is none, which the sheet says.
 */
export async function readMoveTargets(
  kind: ClaimItemKind,
  itemId: string,
  fromVisitId: string,
  now: Date = new Date(),
): Promise<MoveTarget[]> {
  const item = await readClaimItem(kind, itemId);
  if (!item || item.vetVisitId !== fromVisitId) return [];
  const visits = await readClaimVisits(item.petId);
  const allowed = new Set(
    visits
      .filter((v) => v.id !== fromVisitId && visitClaim(item, v.id, visits, { ignoreLinkTo: fromVisitId }).allowed)
      .map((v) => v.id),
  );
  if (allowed.size === 0) return [];
  // visit-read: anyContact — the move picker names each contact the rule allows.
  const rows = await getDb().getAllAsync<LocalVetVisit>(
    `SELECT ${VISIT_COLUMNS} FROM vet_visits
      WHERE pet_id = ? AND deleted_at IS NULL
      ORDER BY visited_at DESC, created_at DESC`,
    [item.petId],
  );
  return rows.filter((v) => allowed.has(v.id)).map((v) => {
    const where = formatWhereLine({ clinicName: v.clinic_name, vetName: v.vet_name });
    const day = formatVisitDate(v.visited_at, now);
    return { visitId: v.id, day: v.visited_at, label: where ? `${day} · ${where}` : day };
  });
}

// ── A date edit that crosses a linked item's start (Correct the visit, CV-02.6) ──

/** A linked course or trial the visit's new date would fall after the start of. */
export interface VisitDateCrossing {
  kind: 'course' | 'trial';
  id: string;
  title: string;
  /** 'YYYY-MM-DD', the item's start in the device's calendar. */
  startedOn: string;
}

/** A stored start as a local day: a day key as written, an instant through the device's zone. */
function startDayOf(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const t = new Date(raw).getTime();
  return Number.isNaN(t) ? null : localDateKey(new Date(t));
}

/**
 * The items a date edit would leave claiming a visit that came after they began.
 *
 * A link says where a course or trial CAME FROM (D3): the visit's day is on or before the
 * item's start. Moving the visit later, past that start, makes the page say a visit started
 * something that was already running. Only the items the edit NEWLY crosses are returned
 * (start on or after the old day, before the new one): the rule is checked when the owner
 * moves something, never retroactively (§4.5), so a link that already predated the visit is
 * not this edit's question. An item whose start cannot be read is not listed: the sheet
 * asks about what the record can show.
 */
export function visitDateCrossings(
  detail: Pick<VetVisitDetail, 'visit' | 'medications' | 'trials'>,
  newDay: string,
): VisitDateCrossing[] {
  const oldDay = detail.visit.visited_at;
  if (newDay <= oldDay) return [];
  const out: VisitDateCrossing[] = [];
  const consider = (kind: VisitDateCrossing['kind'], id: string, title: string, raw: string | null | undefined) => {
    const startedOn = startDayOf(raw);
    if (startedOn && startedOn >= oldDay && startedOn < newDay) out.push({ kind, id, title, startedOn });
  };
  for (const m of detail.medications) consider('course', m.id, m.drugName, m.startedAt);
  for (const t of detail.trials) consider('trial', t.id, t.label, t.startedAt);
  return out;
}

/**
 * Move a visit's date and, in the same transaction, take the named items off it and take
 * back the *Talked about it* answers the move leaves misdated.
 *
 * ONE TRANSACTION, because the halves answer one question the owner was asked ("keep the
 * old date, or take these off"): a date that moved with the links left behind is the state
 * the question exists to prevent, and links cleared under a date that did not move loses
 * provenance for nothing.
 *
 * THE UNLINK clears `vet_visit_id` only, and only where the row still names THIS visit
 * (`WHERE … AND vet_visit_id = ?`), so an item moved elsewhere meanwhile is left alone.
 * The course and the trial keep every date and count they own (§4.1 D1). Zero rows on the
 * visit throws and rolls everything back (C-39); zero rows on an unlink is the ordinary
 * "already off" and is not an error. Each row moves `updated_at` and re-queues (C-23).
 *
 * THE ANSWERS. A care answer is dated (`anchor_on`) to the day the visit had when it was
 * given, and the server judges it by that day alone: it is where the answer's reference
 * window ends, what is compared with a concern's onset, and what releases a concern that
 * came back. So a visit whose date moves, in EITHER direction, leaves an answer the server
 * reads against the wrong day (adversarial pass, CUL-2817: an earlier move slips past the
 * onset and re-raise checks; a later one freezes the reference on an older, busier month
 * and can hold a concern quiet). Every standing answer on the visit whose day is not the
 * new one is therefore RETRACTED here: the concern shows on Home again, the louder side,
 * and the owner answers it there if it still holds. Chosen by SQL from the record inside
 * the transaction, never from a screen's list, so a failed read or a stale page cannot skip
 * it and a stop between the writes cannot leave a moved date beside a stale answer.
 * Append-only: a retraction is a new row naming the old one (082). Returns the signs taken
 * back, so the caller can say so and push the queue.
 *
 * A stopgap for this one writer. The class (an answer this phone does not hold, and any
 * other writer of a visit's date) is the server's to close; filed from CUL-2817.
 */
export async function moveVisitDateTakingOff(
  visitId: string,
  newDay: string,
  takeOff: ReadonlyArray<Pick<VisitDateCrossing, 'kind' | 'id'>>,
  newId: () => string = uuid,
): Promise<string[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newDay)) throw new Error('moveVisitDateTakingOff: newDay must be a local day');
  const db = getDb();
  const now = new Date().toISOString();
  const takenBack: string[] = [];
  await db.withTransactionAsync(async () => {
    // THE DATE FIRST, THEN THE ANSWERS (adversarial pass 2, CUL-2825). The answers to take
    // back are read AFTER the visit holds its new day. An answer another writer lands before
    // this UPDATE is then in that read and is taken back; one that tries after it is refused
    // by its own statement, which requires the visit to still hold the day it was offered
    // for (`answerVisitConcern`). Read first, as this was, an answer landing between the
    // read and the UPDATE stood, dated a day the visit no longer had.
    const res = await db.runAsync(
      `UPDATE vet_visits
          SET visited_at = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
        WHERE id = ? AND deleted_at IS NULL`,
      [newDay, now, visitId],
    );
    if (res.changes === 0) throw new Error(`moveVisitDateTakingOff: no visit row matched id ${visitId}`);
    for (const item of takeOff) {
      const table = item.kind === 'course' ? 'medications' : 'diet_trials';
      await db.runAsync(
        `UPDATE ${table}
            SET vet_visit_id = NULL, visit_origin = NULL,
                updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
          WHERE id = ? AND vet_visit_id = ?`,
        [now, item.id, visitId],
      );
    }
    const standing = await db.getAllAsync<{
      id: string; pet_id: string; symptom_type: string; source: string; anchor_on: string;
      diet_trial_id: string | null; medication_id: string | null;
    }>(
      `SELECT a.id, a.pet_id, a.symptom_type, a.source, a.anchor_on, a.diet_trial_id, a.medication_id
         FROM care_acknowledgements a
        WHERE a.vet_visit_id = ? AND a.retracts IS NULL AND a.anchor_on <> ?
          AND NOT EXISTS (SELECT 1 FROM care_acknowledgements r WHERE r.retracts = a.id)`,
      [visitId, newDay],
    );
    for (const a of standing) {
      await db.runAsync(
        `INSERT INTO care_acknowledgements
           (id, pet_id, symptom_type, source, anchor_on, vet_visit_id, diet_trial_id, medication_id, retracts, created_at, synced)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [newId(), a.pet_id, a.symptom_type, a.source, a.anchor_on, visitId, a.diet_trial_id, a.medication_id, a.id, now],
      );
      if (!takenBack.includes(a.symptom_type)) takenBack.push(a.symptom_type);
    }
  });
  return takenBack;
}

// A document captured in the room is filed under the visit through Vet Files' own
// `linkVetDocumentVisit` (`lib/vetDocumentLibrary.ts`) — the ONE function that
// implements D7's report-window protection rule, regression-tested against a real
// database. A second writer of the same column here would be a second place for
// that rule to be got wrong.

// ── What the save did to the rest of the app (the D2 moment, §4.1 D2 / AC 8–9) ──

/**
 * Where this visit's day sits relative to today.
 *
 * THREE STATES, NOT A BOOLEAN, and the boolean it replaces is the bug the
 * adversarial pass found. `isBeforeToday: false` conflated *dated today* — which
 * becomes the report's anchor TOMORROW, so "starts from this visit" is true — with
 * *dated after today*, which the report's rung 1 skips (`report.ts`: "ignore
 * today/future-dated visits") for as long as the date is in the future. Driven
 * against the real `resolveScope`, a visit dated six weeks out made the moment
 * promise a window the report returned `fallback_90d` for, for 47 days.
 *
 * The seeds that could produce one are clamped (`app/vet-visits/after.tsx`, both its
 * appointment seed and its reopen seed), so the after-visit screen can no longer write a future
 * visit. This type is the second half of that fix rather than a belt on it: a future
 * row can still arrive by sync from a device that wrote one, and the copy must be
 * unable to make the claim when it does.
 */
export type VisitDayRelation = 'before_today' | 'today' | 'after_today';

/** The two record facts the saved moment's consequence lines are derived from. */
export interface VisitConsequence {
  /** No other live visit for this pet is dated on or after this one. */
  isLatest: boolean;
  /** Where the visit's day sits relative to today — see `VisitDayRelation`. */
  dayRelation: VisitDayRelation;
}

/**
 * Ask the record what this visit changed. Both surfaces the moment speaks about —
 * the vet report's window and the rundown's "since the last vet visit" — are anchored
 * on the pet's LATEST visit, and neither is anchored on "the one just saved".
 *
 * That distinction is the whole reason this is a read rather than a constant. A
 * visit logged late (the owner catching up on a visit from March, with April's
 * already on record) changes neither surface, and a moment that told them it had
 * would be describing an app they are not using.
 *
 * Since CUL-1127 the two share one bound: the report's rung 1 is STRICTLY BEFORE today
 * (`generate-report/report.ts` — "ignore today/future-dated visits"), and the rundown
 * takes the same rule through `lib/visitWindow.ts` (H-11). So a visit logged today
 * becomes the anchor of both tomorrow, and `dayRelation` is what lets the moment say
 * so. (Before, the rundown's anchor was an unbounded `MAX(visited_at)` and moved the
 * same day, which is why the moment once carried two differently timed sentences.)
 */
export async function readVisitConsequence(
  visit: Pick<LocalVetVisit, 'id' | 'pet_id' | 'visited_at'>,
  now: Date = new Date(),
): Promise<VisitConsequence> {
  // visit-read: exam — "is this the latest visit" asks whether a later EXAM moved the window.
  const rows = await getDb().getAllAsync<{ later: number }>(
    `SELECT COUNT(*) AS later FROM vet_visits
      WHERE pet_id = ? AND id != ? AND deleted_at IS NULL AND channel = 'in_clinic' AND visited_at >= ?`,
    [visit.pet_id, visit.id, visit.visited_at],
  );
  // Compared as DAY KEYS, both 'YYYY-MM-DD' and both fixed-width, which is the one
  // shape where a string comparison is the right tool (C-40 is about INSTANTS in two
  // spellings; a DATE column has one). `localDateKey` reads the device's own
  // calendar, never `toISOString()`.
  // A contact (or a row whose channel this phone never learned) anchors no window, so it is
  // never "the latest visit" whatever comes after it (adversarial pass 2, CUL-2765): reopening
  // a call must not say that moving its date moves where the report starts.
  // visit-read: anyContact — the subject's OWN channel, read to refuse a contact the exam claim.
  const own = await getDb().getAllAsync<{ channel: string | null }>(
    `SELECT channel FROM vet_visits WHERE id = ? LIMIT 1`,
    [visit.id],
  );
  const isExam = own[0]?.channel === 'in_clinic';
  const todayKey = localDateKey(now);
  return {
    isLatest: isExam && (rows[0]?.later ?? 0) === 0,
    dayRelation:
      visit.visited_at < todayKey ? 'before_today'
      : visit.visited_at === todayKey ? 'today'
      : 'after_today',
  };
}

/** The visit a running trial already names, if any — what makes *Keep* idempotent. */
export async function readTrialVisitLink(trialId: string): Promise<string | null> {
  const rows = await getDb().getAllAsync<{ vet_visit_id: string | null }>(
    `SELECT vet_visit_id FROM diet_trials WHERE id = ? LIMIT 1`,
    [trialId],
  );
  return rows[0]?.vet_visit_id ?? null;
}

/**
 * CUL-2842 (adversarial pass 1): the newest visit for the pet that stopped being an exam or
 * was deleted at or after `sinceIso` less `marginMs`, as `ReadNearBuild` shapes it, or null.
 * Home's Signal asks it with its row's `generated_at`. The visits drain arms a rebuild when such
 * a row lands, but that rebuild is an in-memory timer: an app kill or sign-out inside its
 * debounce, a failed generate-signal call, or a push that committed but lost its response
 * (the next cycle's prior read already shows the new channel) all lose it. This is the
 * backstop: a non-exam or deleted visit that moved after the build is one the build may not
 * have seen, and a "Talked about it" on it may still be holding Home quiet.
 *
 * Only the QUIET direction: a contact or a deletion. A NULL (unknown) channel counts, the
 * louder reading. A new contact logged after the build costs one rebuild (the loud side).
 * Compared on PARSED instants (`julianday`), never as text (C-40); an unparseable instant on
 * either side reads as after. Local only; throws on a local read failure.
 */
export async function visitMovedNearBuild(
  petId: string,
  sinceIso: string,
  marginMs: number,
): Promise<{ updatedAt: string; afterBuild: boolean } | null> {
  const marginDays = marginMs / 86_400_000;
  const after = `(julianday(?) IS NULL OR julianday(updated_at) IS NULL OR julianday(updated_at) >= julianday(?))`;
  const rows = await getDb().getAllAsync<{ updated_at: string; after_build: number }>(
    // visit-read: anyContact — the backstop looks for a visit that STOPPED being an exam (or was deleted) after the Signal was built.
    `SELECT updated_at, ${after} AS after_build
       FROM vet_visits
      WHERE pet_id = ?
        AND (channel IS NULL OR channel != 'in_clinic' OR deleted_at IS NOT NULL)
        AND (${after} OR julianday(updated_at) >= julianday(?) - ?)
      ORDER BY after_build DESC, julianday(updated_at) DESC
      LIMIT 1`,
    [sinceIso, sinceIso, petId, sinceIso, sinceIso, sinceIso, marginDays],
  );
  const r = rows[0];
  return r ? { updatedAt: r.updated_at, afterBuild: r.after_build === 1 } : null;
}
