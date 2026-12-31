// Single owner of the medication-dose write side-effects (B-117 PR 3) — the
// medication analog of lib/meals.ts (insertMeal). Kept OUT of lib/db.ts for the
// same reason insertMeal is: it imports from lib/sync.ts (the push), and lib/db.ts
// must stay sync-free to avoid a db↔sync import cycle.
//
// A dose is the meal pattern exactly: a parent `events` row (event_type='medication')
// + a 1:1 `medication_administrations` child (the meals + intake_rating shape). This
// helper owns both local writes and the fire-and-forget push so any future entry
// point physically cannot write one without the other (the drift insertMeal was
// created to prevent).
//
// The AI-Signal regen IS fired here (CUL-1916): the engine reads doses (its
// `medicationWindows` pass, CUL-1099), so a dose logged, re-rated or re-vehicled moves
// what generate-signal counts, and Home's Signal must not wait a day for it. Every write
// below asks for one only once it has landed and only when it changed the row, since an
// unchanged write would spend a unit of the daily cap on an identical read (CUL-1087).
// The pet is always the dose row's own, never the active pet (C-9).

import { noteGapEntry } from './gapWarningMemory';
import { getDb, getDoubleDoseFlag, getEventPetId, updateDoseAdherence, updateDoseHowGiven } from './db';
import { syncPendingEvents, syncPendingMedicationAdministrations } from './sync';
import { triggerSignalRegenDebounced } from './signal';
import { uuid } from './utils';
import type { DoseVehicle } from './medications';
import { useMomentStore, whenMedicationCardVisible } from '../store/momentStore';
import type { NyxEvent } from '../store/eventStore';
import { useSyncStore } from '../store/syncStore';
import type { DoseAdherence } from '../components/log/AdherenceChipRow';

export interface InsertMedicationDoseParams {
  petId: string;
  // The drug product being administered (medication_items_cache.id), or NULL for a
  // dose logged against a FREE-TEXT regimen (B-154) — a regimen with no library item,
  // so there is no medication_item_id to carry. Such a dose is attributed by its
  // medicationId link below; it simply won't appear in the Recent picker (which inner-
  // joins the library), which is correct — there is no library tile to re-pick.
  medicationItemId: string | null;
  // The active regimen this dose belongs to, if any. Populated by the one-tap path's
  // active-regimen resolver (B-153, getActiveRegimenForDrug) and the "Log a dose"
  // card affordance (B-154); NULL only when no active regimen exists for the drug — a
  // genuine ad-hoc one-off dose. Schema-valid: the dose's medication_id is nullable.
  // Carrying it is what lets a regimen (free-text ones especially) accumulate doses.
  medicationId?: string | null;
  // Adherence at log time. The one-tap path passes 'given' (the owner's
  // affirmative tap = "I gave this dose"); the completion card can downgrade it.
  // Nullable for forward-compatibility, but never auto-defaulted to 'given' on a
  // null (the n=1 never-reassures invariant lives in the wire mapper, spec §6).
  adherence: 'given' | 'partial' | 'missed' | 'refused' | null;
  // Actual administered amount, inherited from the active regimen's dose_amount when
  // the dose is logged against one (B-153/B-154). NULL when there is no regimen to
  // default from — and a drug's per-unit strength is NOT the dose, so we never
  // fabricate one. Honest-null over a guessed value.
  doseAmount?: string | null;
  // B-156 Slice B — the vehicle the dose was given in. Optional, defaults to NULL:
  // the one-tap path doesn't ask, so an unset vehicle is a clean NULL, never a
  // fabricated 'direct'. A descriptive fact only — it carries no adherence/safety
  // meaning on its own (the intake→adherence coupling is the gated combo, Phase B),
  // so a null is simply "not recorded", exactly like a null dose_amount. The capture
  // chip that sets it is PR A3; this param is the write path it threads through.
  // Typed as the closed DoseVehicle enum (the dose_route_vehicle members, defined
  // once in lib/medications.ts) — like `adherence` above, the caller-facing write
  // param is a literal union so a stray value is a compile error before it reaches
  // the server enum (which would reject the upsert). The loose sync row-shapes keep
  // `how_given: string | null` to mirror the DB exactly, the same split `adherence`
  // uses (tight on the param, plain TEXT on the row).
  howGiven?: DoseVehicle | null;
  // B-156 Slice C — the co-logged meal/treat event this dose was given INSIDE (the
  // "with food" combo). Optional, defaults to NULL: the standalone-dose paths (one-tap,
  // "Log a dose", the medication quick-log) never set it, so an unlinked dose is a clean
  // NULL, exactly like a null dose_amount. A plain UUID (the meal event's id); the FK +
  // same-pet integrity live server-side (migration 023). THE CALLER MUST PASS AN EVENT
  // FOR THE SAME PET — the combo entry point (a later PR) passes the just-logged meal's
  // id, which is the same pet by construction; the server-side same-pet trigger is the
  // defense-at-rest backstop if a wrong id ever reaches the wire (it rejects the upsert,
  // it never silently mis-links). This is the write-path half of the link; no caller
  // sets a non-null value yet (B2 is the plumbing the combo UI threads through).
  pairedEventId?: string | null;
  // Administration time. The one-tap path passes now() — a dose is witnessed
  // (you see yourself give it), so confidence is always 'witnessed' with no window.
  occurredAt: Date;
}

export interface InsertMedicationDoseResult {
  eventId: string;
  administrationId: string;
  // ISO occurred_at written to the event row — use for prependEvent/card so the
  // store mirrors the DB exactly.
  occurredAtIso: string;
  // ISO created_at/updated_at written to both rows.
  now: string;
}

/** A vehicle's recorded intake as the store row types it; a value this build does not know
 *  reads as none, which is also what the in-doubt predicate makes of it. */
const VEHICLE_INTAKES = ['refused', 'picked', 'some', 'most', 'all'] as const;
function asVehicleIntake(value: string | null | undefined): NyxEvent['paired_vehicle_intake'] {
  return (VEHICLE_INTAKES as readonly string[]).includes(value ?? '')
    ? (value as (typeof VEHICLE_INTAKES)[number])
    : null;
}

/**
 * The optimistic store row for a dose just written, built from the SAME facts the write
 * carried, so the row Home draws before its next read says what the record says. The
 * shared day row (History v2 HV-6) reads the stored pair and the vehicle off it: the dose
 * names the meal it rode in and raises the in-doubt tag, and the meal says "with" the
 * drug. The vehicle's intake the adherence was decided on rides as `paired_vehicle_intake`:
 * the row reads the meal's own row when that meal is on the same day, and this when it is
 * not (a dose added to an earlier day's refused treat from its record, or a combo logged
 * across midnight), so *Unconfirmed* never waits for Home's next read (the HV-6 second
 * adversarial pass). `paired_food_name` stays the timeline read's.
 */
export function optimisticDoseRow(
  write: Pick<InsertMedicationDoseParams, 'petId' | 'adherence' | 'howGiven' | 'pairedEventId'> & {
    drug: { id: string; generic_name: string | null; brand_name: string | null };
    /** The paired meal's intake as the write read it (`handlePickMedication`); absent on a
     *  standalone dose. */
    pairedVehicleIntake?: string | null;
  },
  result: Pick<InsertMedicationDoseResult, 'eventId' | 'occurredAtIso' | 'now'>,
): NyxEvent {
  return {
    id: result.eventId,
    pet_id: write.petId,
    event_type: 'medication',
    occurred_at: result.occurredAtIso,
    occurred_at_confidence: 'witnessed',
    severity: null,
    notes: null,
    source: 'manual',
    deleted_at: null,
    created_at: result.now,
    updated_at: result.now,
    medication_item_id: write.drug.id,
    // Mirrors the dose write: null for a not-finished-vehicle combo (B-156 PR B3).
    adherence: write.adherence,
    how_given: write.howGiven ?? null,
    paired_event_id: write.pairedEventId ?? null,
    paired_vehicle_intake: write.pairedEventId ? asVehicleIntake(write.pairedVehicleIntake) : null,
    drug_generic_name: write.drug.generic_name,
    drug_brand_name: write.drug.brand_name,
  };
}

// Write a dose (its parent event + the administration child) and push it to
// Supabase. Throws if a local write fails so the caller's guard can react; the
// sync push is fire-and-forget and never blocks or throws into the caller.
export async function insertMedicationDose(
  params: InsertMedicationDoseParams,
): Promise<InsertMedicationDoseResult> {
  const { petId, medicationItemId, medicationId = null, adherence, doseAmount = null, howGiven = null, pairedEventId = null, occurredAt } = params;
  const db = getDb();
  const now = new Date().toISOString();
  const occurredAtIso = occurredAt.toISOString();
  const eventId = uuid();
  const administrationId = uuid();

  // Both rows in ONE transaction so the dose is atomic: a dose is an event +
  // its 1:1 child, and a half-write (event row lands, child INSERT throws) would
  // sync an orphaned event_type='medication' row to Supabase with no
  // administration child — a silently-dirty server state with no adherence/dose
  // data. withTransactionAsync rolls both back on any throw. (The meals path has
  // the same latent gap; tightened here because an orphaned medication event is
  // clinically worse than an orphaned meal.)
  await db.withTransactionAsync(async () => {
    // Event row. A dose is inherently witnessed — you see yourself give the pill —
    // so confidence is always 'witnessed' with no window bounds, exactly like a
    // meal (the B-010 "found" path never applies). occurred_at_source 'now' marks
    // the auto-stamped one-tap time.
    await db.runAsync(
      `INSERT INTO events
         (id, pet_id, event_type, occurred_at, severity, notes, source, occurred_at_source,
          occurred_at_confidence, occurred_at_earliest, occurred_at_latest,
          created_at, updated_at, synced)
       VALUES (?, ?, 'medication', ?, NULL, NULL, 'manual', 'now', 'witnessed', NULL, NULL, ?, ?, 0)`,
      [eventId, petId, occurredAtIso, now, now],
    );

    // Dose child. updated_at is stamped ISO (not SQLite's local-time datetime())
    // so cross-device last-write-wins compares correctly (B-055). adherence is
    // written as-passed — never coerced.
    await db.runAsync(
      `INSERT INTO medication_administrations
         (id, event_id, pet_id, medication_id, medication_item_id, adherence, dose_amount,
          how_given, paired_event_id, notes, created_at, updated_at, synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 0)`,
      [administrationId, eventId, petId, medicationId, medicationItemId, adherence, doseAmount, howGiven, pairedEventId, now, now],
    );
  });
  // CUL-3665: the kept gap warning follows a new entry, so a failed check does not miss it.
  noteGapEntry(eventId, occurredAtIso, { petId, type: 'medication' });

  // Push immediately: events before administrations (the dose child FK→events.id),
  // and presyncMedicationItems (inside syncPendingMedicationAdministrations) pushes
  // the referenced library item first so its FK can't reject the row. Fire-and-forget.
  syncPendingEvents()
    .then(() => syncPendingMedicationAdministrations())
    .catch((e) => console.error('[insertMedicationDose] sync push failed:', e));

  // Freshness: a new dose is a new engine input. `petId` is the pet_id the transaction
  // above just wrote to both rows, so this is the dose row's own pet. Debounced, so a
  // meal and its dose logged together collapse into one regen.
  triggerSignalRegenDebounced(petId);

  return { eventId, administrationId, occurredAtIso, now };
}


// ── Re-rating a logged dose (History v2 HV-6) ───────────────────────────────────
// A dose's adherence and its vehicle are what Home's row says about it (the adherence
// chip, *Unconfirmed*, the vehicle's words), and Home draws from a store its own read
// fills, which none of the four screens that re-rate a dose touched: a dose downgraded to
// Refused on its card kept a teal *Given* on Home until the next reload (the HV-6
// adversarial pass, B2). The move `rateMealIntake` makes (CUL-1087, lib/meals.ts): a local
// write counts as a hydration, here in the write path, so no screen that re-rates a dose
// has to know Home exists. `lib/medicationDose.test.ts` fails the build on a file outside
// this module (and the definitions in lib/db.ts) that names either write.
function notifyDoseChanged(): void {
  try {
    useSyncStore.getState().bumpHydrationTick();
  } catch (e) {
    // The rating is saved; a refresh-signal failure must not fail it.
    console.warn('[medication-dose] hydration tick failed:', e);
  }
}

/** The dose row's own pet and the two fields a re-rate can move, read BEFORE the write so
 *  the regen can tell a change from a re-tap. A failed read returns null and never fails
 *  the write; the regen then treats the change as unknown (below). */
async function readDoseRow(
  eventId: string,
): Promise<{ pet_id: string; adherence: string | null; how_given: string | null } | null> {
  try {
    return await getDb().getFirstAsync<{ pet_id: string; adherence: string | null; how_given: string | null }>(
      'SELECT pet_id, adherence, how_given FROM medication_administrations WHERE event_id = ?',
      [eventId],
    );
  } catch (e) {
    console.warn('[medication-dose] dose row read failed; regenerating without the change check:', e);
    return null;
  }
}

/** Ask for a Signal regen after a landed re-rate when it moved the field. When the read
 *  before the write failed, whether it moved is unknown, so it regenerates anyway for the
 *  pet on the dose's event (an extra regen errs loud; a skipped one would leave a stale
 *  read up for a day). Fire-and-forget: a failure here never fails the saved rating. */
function regenIfChanged(
  eventId: string,
  before: { pet_id: string } | null,
  prior: string | null | undefined,
  next: string | null,
): void {
  if (before) {
    if (prior !== next) triggerSignalRegenDebounced(before.pet_id);
    return;
  }
  // Started inside a .then so even a synchronous throw lands in the catch, never in the
  // caller: the rating is already saved.
  Promise.resolve()
    .then(() => getEventPetId(eventId))
    .then((petId) => {
      if (petId) triggerSignalRegenDebounced(petId);
    })
    .catch((e) => console.warn('[medication-dose] pet lookup failed; Signal not refreshed:', e));
}

/** Set a logged dose's adherence: the write, then Home's refresh, then the push, then the
 *  Signal regen when the rating changed. Throws only when the WRITE fails, so a caller's
 *  revert still means "not saved"; the push and the regen are fire-and-forget after it. */
export async function rateDoseAdherence(
  eventId: string,
  adherence: Parameters<typeof updateDoseAdherence>[1],
): Promise<void> {
  const before = await readDoseRow(eventId);
  await updateDoseAdherence(eventId, adherence);
  notifyDoseChanged();
  syncPendingMedicationAdministrations().catch((e) => console.error('[rateDoseAdherence] sync push failed:', e));
  regenIfChanged(eventId, before, before?.adherence, adherence);
}

/** Set or clear a logged dose's vehicle (`how_given`), the same way: the row says it in
 *  words ("directly", "in a pill pocket"), so a stale one contradicts the record. The Signal
 *  rebuilds when it moves, as on every dose write (CUL-1916): today's engine reads the
 *  dose's adherence and pairing rather than its vehicle, so this regen buys the vehicle
 *  coupling the medication revamp adds, at one cap unit per real change. */
export async function recordDoseHowGiven(
  eventId: string,
  howGiven: Parameters<typeof updateDoseHowGiven>[1],
): Promise<void> {
  const before = await readDoseRow(eventId);
  await updateDoseHowGiven(eventId, howGiven);
  notifyDoseChanged();
  syncPendingMedicationAdministrations().catch((e) => console.error('[recordDoseHowGiven] sync push failed:', e));
  regenIfChanged(eventId, before, before?.how_given, howGiven);
}

// ── B-157 (CUL-284): the log-time double-dose note ──────────────────────────────
// The §6.4 check (B-135) shipped correct but reachable from ONE place — the second
// dose's own detail screen. An owner who taps twice and then scans History never sees
// it, which is a discoverability hole in a safety flag, not a detector bug. This puts
// the SAME note (same predicate, same copy) on the medication completion card at the
// moment the second dose is logged.
//
// Deliberately NOT folded into insertMedicationDose, even though that module owns the
// dose write: two of the four dose-write paths (MedStrip's Home one-tap and
// medication-capture's first-dose) show no completion card at all, so a check fired
// from the write would have nowhere to land. It lives here, next to the write, so the
// pairing is greppable — and so a future card-showing path finds it.
//
// Fire-and-forget by design (Principle 1): the dose is already on disk and the card is
// already up before this runs. Every failure mode degrades to SILENCE, which is safe
// here only because silence is not an all-clear on any Nyx surface — the detector
// already under-fires by construction, and the dose detail screen recomputes the check
// on every focus, so a note dropped at log time is never a note lost from the record.
export async function applyLogTimeDoubleDoseCheck(params: {
  eventId: string;
  petId: string;
  medicationItemId: string | null;
  occurredAt: string;
  // Narrower than getDoubleDoseFlag's own `string | null` on purpose: this value is
  // also the store-side precondition (see the patchDoubleDose call below), so it has to
  // be comparable to the card's adherence rather than any stored TEXT.
  adherence: DoseAdherence | null;
}): Promise<void> {
  // CUL-1691 §2.3 — every exit that has an ANSWER reports SETTLED, after the card is up:
  // a given dose's gold waits on this read. A failed read reports nothing, so the gold
  // stays away (an unknown is never a clear check). The store's write is keyed to this
  // dose, so a superseded card (the wait resolves false) is never touched, and the newer
  // dose's own check settles that one.
  const settle = () => useMomentStore.getState().markDoubleDoseSettled(params.eventId);
  let flag;
  try {
    flag = await getDoubleDoseFlag(params);
  } catch (e) {
    // A check failure must never surface as a log failure — the dose is saved and the
    // card is showing. Warn and leave the note off; the detail screen still has it.
    console.warn('[medication-dose] log-time double-dose check failed:', e);
    // NOT settled: an unknown is not a clear check, so the gold stays away (the card's
    // wait fails toward calm; CUL-1713's adversarial pass, a team call).
    return;
  }
  // Wait for the card to actually be on screen before patching. The picker path defers
  // its reveal by ~450ms while this local read resolves in single-digit ms, so a bare
  // patch would land on a not-yet-revealed card and drop the note. `false` means a
  // newer dose superseded this card — skip, rather than decorate the wrong dose.
  if (!(await whenMedicationCardVisible(params.eventId))) return;
  // No conflict → nothing to say, only that the check is done. Note what is NOT done
  // here: there is no "no repeat found" state to render (§6.1 — absence of a flag is
  // never reassurance); `doubleDoseSettled` lets the gold through and renders nothing.
  if (flag.conflict) {
    // The third argument is the precondition: this result was computed against the
    // adherence the dose was WRITTEN with, and the store drops it if the owner has since
    // changed it on the card. That tap fired its own recheck, which carries the truth.
    // The patch lands BEFORE the settle, so the gold can never see "settled" without
    // the conflict that came with it.
    useMomentStore.getState().patchDoubleDose(params.eventId, flag, params.adherence);
  }
  settle();
}
