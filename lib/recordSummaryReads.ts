// The phone's own entries, in the shape the written summary was counted from (CUL-3339;
// docs/nyx-record-requirements.md §9 criterion 20): the twin of the server's
// `summarize-record/sources.ts` `entryOf`, over this phone's tables.
//
// A DIFFERENCE HERE COSTS THE SUMMARY, NEVER A FACT. Where the two read a row differently the
// counts differ, and the page is then the plain one (`lib/recordSummary.ts`). When the last meal was
// is not a count, so a meal that may be a treat says so (`mealUnsure`, CUL-3489).
//
// Looks are never read (T-8): their parent entry is excluded in the query, as on the server.
// Rejects on a failed read: an unread record is not an empty one (C-12).

import { getDb } from './db';
import { parseTs } from './hydration';
import { isFreeFedIntakeMeal, parseFreeFedIntakeSpans } from './freeFedIntake';
import { bowlFoodType, loadMealBowls } from './mealBowls';
import { examDaysOf } from './recordChapters';
import { drugKeyOf, type Entry, type RecordContext } from './recordSummaryEntries';
import { LOOK_EVENT_TYPE } from './monthReads';
import { readVisitsForHistory } from './vetVisits';

/** An entry, and when it was last touched, logged or changed: a late one can sit before an answer,
 *  and so can an old meal marked refused today. */
export interface SummaryEntry extends Entry {
  touchedMs: number;
  /** It reads as a meal here, and this phone can't show that it is one: another phone's new treat,
   *  say, of which the entry has come and its meal, its foods or part of its bowl has not. */
  mealUnsure?: true;
}

interface Row {
  id: string;
  event_type: string;
  occurred_at: string;
  created_at: string | null;
  updated_at: string | null;
  meal_updated_at: string | null;
  dose_updated_at: string | null;
  notes: string | null;
  meal_row_id: string | null;
  food_item_id: string | null;
  food_row_id: string | null;
  food_type: string | null;
  brand: string | null;
  product_name: string | null;
  intake_rating: string | null;
  medication_id: string | null;
  medication_item_id: string | null;
  adherence: string | null;
  drug_name: string | null;
  course_item_id: string | null;
  generic_name: string | null;
  weight_kg: number | null;
}

/** Parameters: pet, the look's parent type. */
export const SUMMARY_ENTRIES_SQL = `
  SELECT e.id, e.event_type, e.occurred_at, e.created_at, e.updated_at, m.updated_at AS meal_updated_at, ma.updated_at AS dose_updated_at, e.notes,
         m.id AS meal_row_id, m.food_item_id, f.id AS food_row_id, f.food_type, f.brand, f.product_name, m.intake_rating,
         ma.medication_id, ma.medication_item_id, ma.adherence,
         c.drug_name, c.medication_item_id AS course_item_id, i.generic_name, w.weight_kg
    FROM events e
    LEFT JOIN meals m ON m.event_id = e.id
    LEFT JOIN food_items_cache f ON f.id = m.food_item_id
    LEFT JOIN medication_administrations ma ON ma.event_id = e.id
    LEFT JOIN medications c ON c.id = ma.medication_id
    LEFT JOIN medication_items_cache i ON i.id = ma.medication_item_id
    LEFT JOIN weight_checks w ON w.event_id = e.id
   WHERE e.pet_id = ? AND e.deleted_at IS NULL AND e.event_type <> ?`;

const BOWLS_SQL = `
  SELECT food_item_id, active_from, active_until, created_at, ended_at
    FROM feeding_arrangements
   WHERE pet_id = ? AND method = 'free_choice' AND deleted_at IS NULL`;

/** The latest of its stamps, and never before it happened. */
function touched(r: Row, ms: number): number {
  return Math.max(ms, ...[r.created_at, r.updated_at, r.meal_updated_at, r.dose_updated_at].map((at) => parseTs(at) ?? ms));
}

export async function readSummaryEntries(petId: string): Promise<SummaryEntry[]> {
  const db = getDb();
  const [rows, out] = await Promise.all([
    db.getAllAsync<Row>(SUMMARY_ENTRIES_SQL, [petId, LOOK_EVENT_TYPE]),
    db.getAllAsync<{ food_item_id: string | null; active_from: string | null; active_until: string | null; created_at: string | null; ended_at: string | null }>(BOWLS_SQL, [petId]),
  ]);
  const spans = parseFreeFedIntakeSpans(
    out.map((b) => ({ foodItemId: b.food_item_id, activeFrom: b.active_from, activeUntil: b.active_until, createdAt: b.created_at, endedAt: b.ended_at })),
  );
  const bowls = await loadMealBowls(rows.filter((r) => r.event_type === 'meal').map((r) => r.id), db);
  return rows.map((r): SummaryEntry => {
    const ms = Date.parse(r.occurred_at);
    if (!Number.isFinite(ms)) throw new Error('an entry has no readable time');
    const e: SummaryEntry = { id: r.id, type: r.event_type, ms, note: r.notes, touchedMs: touched(r, ms) };
    if (r.event_type === 'meal') {
      const bowl = bowls.get(r.id);
      // Shown by what is here, never by what is missing: each row is pulled in its own step. A
      // bowl's parts must be the ones its meal counts, or they may be from before it was changed.
      const sure = bowl
        ? bowl.status === 'mix' && bowl.consistent && bowl.components.some((c) => c.foodItemId === null || (c.food !== null && c.food.foodType !== 'treat'))
        : r.meal_row_id !== null && (r.food_item_id === null || r.food_row_id !== null);
      e.meal = bowl
        ? {
            foods: bowl.components.map((c) => ({ key: c.foodItemId ?? c.foodKey, name: c.foodLabel || null })),
            treat: bowlFoodType(bowl.components.map((c) => c.food?.foodType)) === 'treat',
            rating: r.intake_rating,
            freeFed: false,
          }
        : {
            foods: r.food_item_id ? [{ key: r.food_item_id, name: `${r.brand ?? ''} ${r.product_name ?? ''}`.trim() || null }] : [],
            treat: r.food_type === 'treat',
            rating: r.intake_rating,
            freeFed: isFreeFedIntakeMeal(r.food_item_id, ms, spans),
          };
      if (!sure && !e.meal.treat) e.mealUnsure = true;
    } else if (r.event_type === 'medication') {
      const drug = r.drug_name ?? r.generic_name ?? null;
      e.dose = { drugKey: drugKeyOf(drug, r.medication_id ?? r.medication_item_id ?? r.id), drug, adherence: r.adherence, items: [r.medication_item_id, r.course_item_id].filter((i) => i !== null) };
    } else if (r.event_type === 'weight_check') {
      const kg = Number(r.weight_kg);
      if (Number.isFinite(kg) && kg > 0) e.kg = kg;
    }
    return e;
  });
}

/** As the server reads a trial: an end counts whatever the status beside it says. */
const TRIALS_SQL = `
  SELECT started_at, COALESCE(ended_at, completed_at) AS ended_at, target_duration_days
    FROM diet_trials
   WHERE pet_id = ?`;

/** The visits and trials a summary speaks from, the twin of the server's `readRecord`. Rejects like
 *  the entries do: visits nobody could read are not visits that stayed put (C-12). */
export async function readSummaryContext(petId: string): Promise<RecordContext> {
  const [visits, trials] = await Promise.all([
    readVisitsForHistory(petId),
    getDb().getAllAsync<{ started_at: string; ended_at: string | null; target_duration_days: number | null }>(TRIALS_SQL, [petId]),
  ]);
  return {
    exams: examDaysOf(visits),
    trials: trials.map((t) => ({ startedAt: t.started_at, endedAt: t.ended_at, targetDurationDays: t.target_duration_days })),
  };
}
