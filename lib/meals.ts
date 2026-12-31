// Single owner of the meal-write side-effects (B-059).
//
// A meal can be logged from three entry points — the full log flow
// (app/log.tsx), the quick-log FAB (components/log/FAB.tsx), and the photo
// capture flow (app/food-capture.tsx). Each used to hand-write the same
// event+meal INSERTs, the food_items_cache touch, the sync push, AND remember
// to fire the AI-Signal regen. They drifted: only app/log.tsx fired the regen,
// so meals logged from the FAB or photo paths left the home Signal stale until
// the 24h cache expiry (the bug that made a B-052 deploy verification look like
// a no-op). This helper owns all of those side-effects so a new entry point
// physically cannot forget one.
//
// Scope (deliberate): the durable writes + the two fire-and-forget freshness
// side-effects. The in-memory store update (prependEvent) and the post-log
// toast stay with the caller — they are UI concerns that legitimately differ
// per surface, and keeping them out keeps lib/ free of a store dependency. Each
// caller still calls prependEvent with the ids this helper returns.

import { noteGapEntry } from './gapWarningMemory';
import { getDb, getEventPetId, updateMealIntake } from './db';
import { syncPendingEvents, syncPendingMeals } from './sync';
import { triggerSignalRegenDebounced } from './signal';
import { uuid } from './utils';
import { floorOnNow, insertFloorMarker, kickFloorChecks, writeOwingFloorCheck } from './incidentFloorQueue';
import { useSyncStore } from '../store/syncStore';
import { assertMixableFoods, writeMealComponentsTx } from './mealComponents';
import type { ComponentInput } from './mealComposition';

export interface InsertMealParams {
  petId: string;
  foodId: string;
  // The meal's occurrence time (seeded from EXIF, the time picker, or now()).
  occurredAt: Date;
  // Provenance of occurredAt for the audit/attribution trail.
  occurredAtSource: 'manual' | 'exif' | 'now';
  // WSAVA 5-point intake, when the owner named it BEFORE the meal was written.
  //
  // OPTIONAL, AND `null` IS THE DEFAULT ON PURPOSE. Every path that existed before the
  // intake door (the picker, the FAB, photo capture) writes the row first and asks
  // afterwards on the completion card, which patches it through `updateMealIntake`.
  // That order is right for those paths — the log stays one tap (Principle 1) and the
  // rating is optional there.
  //
  // The intake door inverts it: the owner arrives having already said *she didn't eat*,
  // names the arm, and the arm IS the save (§4.5). Passing the rating here rather than
  // UPDATEing it a moment later is not a tidiness preference — an INSERT-then-UPDATE
  // leaves a window in which the record holds an ordinary, unrated meal for a bowl the
  // owner came through a door to report she refused, and a throw (or a kill) inside that
  // window makes the window permanent. That row is the mis-record §4.5 was written
  // against. One transaction, one row, rated or not by the caller's own knowledge.
  //
  // The union is spelled out rather than imported, exactly as `updateMealIntake`
  // (`lib/db.ts`) spells it out one file over: `IntakeRating` is declared beside the
  // chip row that edits it, and `lib/` reaching into `components/` to borrow a type
  // would drag React Native into every consumer of this module (C-26 — a shared
  // module's boundary is what imports it).
  intakeRating?: 'refused' | 'picked' | 'some' | 'most' | 'all' | null;
  /** A MIXED BOWL in one write (Mixed meals row 5, the FAB's mix pill): two or more foods,
   *  position 0 first. `foodId` must be position 0's. The event, the meal and its
   *  components land in ONE transaction, so the bowl can never be saved as its first food
   *  alone. Absent for a plain meal, which writes exactly as before. */
  components?: readonly ComponentInput[];
}

export interface InsertMealResult {
  eventId: string;
  mealId: string;
  // ISO occurred_at written to the row — use this for prependEvent/toast so the
  // store mirrors the DB exactly.
  occurredAtIso: string;
  // ISO created_at/updated_at written to the rows.
  now: string;
}

// Write a meal (its parent event + the meal row), touch the food's recency,
// push it to Supabase, and refresh the AI Signal. Throws if a local write
// fails so the caller's existing guard (try/catch or finally) can react; the
// sync push + regen are fire-and-forget and never block or throw into the
// caller.
export async function insertMeal(params: InsertMealParams): Promise<InsertMealResult> {
  const { petId, foodId, occurredAt, occurredAtSource, intakeRating = null, components } = params;
  const db = getDb();
  const mix = components && components.length > 1 ? components : null;
  if (mix) {
    if (mix[0].foodItemId !== foodId) throw new Error('insertMeal: foodId must be the bowl’s first food');
    await assertMixableFoods(db, mix);
  }
  const now = new Date().toISOString();
  const occurredAtIso = occurredAt.toISOString();
  const eventId = uuid();
  const mealId = uuid();
  const owesCheck = floorOnNow();

  // Both rows in ONE transaction so the meal is atomic (B-126): a meal is an
  // event + its 1:1 child, and a half-write (event lands, child INSERT throws)
  // would sync an orphaned event_type='meal' row to Supabase with no food, no
  // quantity and no intake rating — a meal the record asserts happened but can
  // say nothing about, which is worse for a diet trial than no row at all.
  // withTransactionAsync rolls both back on any throw. Closes the gap
  // insertMedicationDose and insertWeightCheck already document and close.
  await db.withTransactionAsync(async () => {
    // Event row. Meals are inherently witnessed — you see yourself put the bowl
    // down, so the B-010 "found" path never applies. confidence is therefore
    // always 'witnessed' with no window bounds. Previously only app/log.tsx set
    // this; the FAB + photo paths left occurred_at_confidence NULL — owning it
    // here makes every meal entry point write the same honest confidence.
    await db.runAsync(
      `INSERT INTO events
         (id, pet_id, event_type, occurred_at, severity, notes, source, occurred_at_source,
          occurred_at_confidence, occurred_at_earliest, occurred_at_latest,
          created_at, updated_at, synced)
       VALUES (?, ?, 'meal', ?, NULL, NULL, 'manual', ?, 'witnessed', NULL, NULL, ?, ?, 0)`,
      [eventId, petId, occurredAtIso, occurredAtSource, now, now],
    );

    // Meal row. updated_at is stamped ISO (not SQLite's local-time datetime())
    // so cross-device last-write-wins compares correctly (B-055).
    await db.runAsync(
      `INSERT INTO meals
         (id, event_id, pet_id, food_item_id, quantity, intake_rating, created_at, updated_at, synced)
       VALUES (?, ?, ?, ?, 'unknown', ?, ?, ?, 0)`,
      [mealId, eventId, petId, foodId, intakeRating, now, now],
    );
    // Engines v3 PR-28b (CUL-1436, §8.4): a meal re-checks the vomits around it (a refusal
    // can raise one through the intake flag), so it owes a marker, in this transaction.
    if (mix) await writeMealComponentsTx(db, eventId, mix, new Date(now));
    if (owesCheck) await insertFloorMarker(db, eventId, petId);
  });
  // CUL-3665: the kept gap warning follows a new entry, so a failed check does not miss it.
  noteGapEntry(eventId, occurredAtIso, { petId, type: 'meal' });
  // CUL-3197 — the meal is committed above, so nothing from here down may reject this
  // function: a rejection reads to the caller as "nothing saved" (the log screen says
  // "Couldn't save that" and reopens the tile), and the owner's retry writes the bowl
  // twice. Each synchronous tail step is caught and logged, as insertSimpleEvent's are
  // (CUL-3177).
  if (owesCheck) {
    try {
      kickFloorChecks();
    } catch (e) {
      console.error('[insertMeal] saved, but the floor re-check failed to start:', e);
    }
  }

  // A rated insert (the intake door) is a rating too: Home re-reads, so its row says what
  // the record says even where a caller's optimistic mirror left the rating off (History
  // v2 HV-6's adversarial pass, B1: the day row folds an unrated bowl into a run).
  if (intakeRating !== null) notifyIntakeChanged();

  // Deliberately OUTSIDE the transaction, AND swallowed: last_used_at is a
  // local-only recency stamp for the picker's ordering, with no server column and
  // no bearing on the health record. Excluding it from the transaction stops a
  // cosmetic failure from rolling back a real meal — but that is only half the
  // job, because everything below this line is the meal's follow-through. Left
  // unguarded, a failed stamp would throw past the sync push and the Signal regen
  // for a meal that IS durably committed, and surface to the caller's catch as a
  // failed log the owner would reasonably re-enter. Log and carry on: the
  // ordering self-heals on the next log of that food.
  try {
    for (const id of mix ? new Set(mix.map((c) => c.foodItemId)) : [foodId]) {
      await db.runAsync(
        `UPDATE food_items_cache SET last_used_at = ? WHERE id = ?`,
        [now, id],
      );
    }
  } catch (e) {
    console.warn('[insertMeal] last_used_at touch failed (ordering only):', e);
  }

  // Push immediately (events before meals — meals FK → events.id) so the meal
  // reaches Supabase without waiting for the next foreground/reconnect.
  // Fire-and-forget.
  try {
    syncPendingEvents()
      .then(() => syncPendingMeals())
      .catch((e) => console.error('[insertMeal] sync push failed:', e));
  } catch (e) {
    console.error('[insertMeal] saved, but the sync push failed to start:', e);
  }

  // Freshness (§2): a new meal can change the cached insight set, so refresh
  // the AI Signal. Debounced so a meal + a symptom logged in one sitting
  // collapse into a single regen. Fire-and-forget — home re-reads cache on focus.
  try {
    triggerSignalRegenDebounced(petId);
  } catch (e) {
    console.error('[insertMeal] saved, but the Signal regen failed to start:', e);
  }

  return { eventId, mealId, occurredAtIso, now };
}

// A rating also decides what counts as eating (CUL-1122): a bowl rated Refused is never the
// meal a vomit is timed from, so Home's timing line has to re-read the feedings after one. The
// card re-reads on `hydrationTick` and is otherwise keyed on today's event ids, which a rating
// does not change (and last night's bowl, inside the lookback, is not among today's rows at
// all), so a rating given after the vomit left "5 min after eating" standing over a refused
// bowl. The move the trial and medication writes already make (`notifyTrialChanged` in
// lib/dietTrialSetup.ts): a local write counts as a hydration, here in the write path, so no
// screen that rates a meal has to know Home exists.
function notifyIntakeChanged(): void {
  try {
    useSyncStore.getState().bumpHydrationTick();
  } catch (e) {
    // The rating is saved; a refresh-signal failure must not fail it.
    console.warn('[rateMealIntake] hydration tick failed:', e);
  }
}

// Rate (or clear) a logged meal's intake after the fact: the ONE write path for a
// rating given on the completion card, the meal's own screen or the edit screen
// (CUL-1087). The same freshness rule as `insertMeal`, for the same reason: all three
// wrote the rating and none refreshed the Signal, so a rating that turned a cat's
// breakfast into a decline stayed off Home until something else rebuilt it.
// `lib/meals.test.ts` fails the build on a file outside this module that names
// `updateMealIntake`.
//
// Throws only when the WRITE fails, so a caller's revert still means "not saved". The
// push and the regen are fire-and-forget after it. The regen is for the pet on the
// row, looked up rather than passed in: every caller is a record screen that may be
// showing a pet who is not the active one (C-9).
export async function rateMealIntake(
  eventId: string,
  rating: Parameters<typeof updateMealIntake>[1],
): Promise<void> {
  // A later rating re-checks the vomits around the meal (§8.3); its marker is written in
  // the same transaction as the rating, and only under the floor's keys.
  await writeOwingFloorCheck(eventId, () => updateMealIntake(eventId, rating));
  notifyIntakeChanged();
  syncPendingMeals().catch((e) => console.error('[rateMealIntake] sync push failed:', e));
  getEventPetId(eventId)
    .then((petId) => {
      if (petId) triggerSignalRegenDebounced(petId);
    })
    .catch((e) => console.warn('[rateMealIntake] pet lookup failed; Signal not refreshed:', e));
}
