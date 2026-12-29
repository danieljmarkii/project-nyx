// What Record's cards count (CUL-3330; docs/nyx-record-requirements.md §2.5).
//
// ONE POPULATION. Every number is counted from the rows the page already holds
// (`data.facts.population`), over the same days, so a card equals the entries listed under it.
// What those rows lack is read beside them: how sure a time is, a food's name, a bowl's foods
// and when a bowl was down. A row such a read does not know is counted as unknown, never dropped.
//
// TIME SINCE FOOD IS NOT COUNTED HERE. It is the shipped lane (`getTimingPanel`), so the card
// and the screen it opens are one answer (Signals v2 G9).
//
// A MEAL WITH NO MARK IS UNKNOWN. It is neither finished nor left, and it is counted as such.

import { isFinishedMeal, isRefusedMeal, qualifyingIntakeMeals, readFreeFedIntakeSpans, type AnalyticsMeal, type FreeFedExclusion } from './analytics';
import { getDb } from './db';
import { foodLabelOf } from './food';
import { dayOfInstant, inRange, type DayRange, type PopulationRow } from './historyDays';
import { FINISHED_SCORE, INTAKE_SCORE } from './intakeEvidence';
import { loadMealBowls, type AppBowl } from './mealBowls';
import { onsetIsTimeEligible, type OnsetConfidence } from './mealTiming';
import { getTimingPanel, type TimingPanelModel } from './patternsTiming';
import { getTrialPanel, type TrialSoFarModel } from './patternsTrial';
import type { RecordPageData } from './recordPageReads';
import type { RecordView } from './recordViews';
import { latestVisitBefore } from './visitWindow';

export type CardKey = 'timeOfDay' | 'timing' | 'foods' | 'notFinished' | 'lastGiven' | 'trial';

/** Fewer entries than this are read off the list; a day's shape needs a few (the mock's floor). */
export const TIME_OF_DAY_MIN_ENTRIES = 5;
/** The most foods named; the rest are counted in words. */
export const TOP_FOODS_SHOWN = 4;

type CardData = Pick<RecordPageData, 'petId' | 'today' | 'facts' | 'chapterInput' | 'medicineNames'>;

/** The page's rows of these types on these days: the count line's own days. */
function rowsIn(data: Pick<CardData, 'facts' | 'today'>, types: readonly string[], range: DayRange): PopulationRow[] {
  return data.facts.population.filter((r) => {
    const day = types.includes(r.eventType) ? dayOfInstant(r.occurredAt) : null;
    return day !== null && inRange(day, range) && day <= data.today;
  });
}

/** Since the last exam, or since the record began when that is later or there was none. Null
 *  for a pet with nothing logged. */
export function sinceVisitRangeOf(data: Pick<CardData, 'facts' | 'today' | 'chapterInput'>): DayRange | null {
  const start = data.facts.firsts.record;
  if (start === null || start > data.today) return null;
  const visit = latestVisitBefore(data.chapterInput.examDays, data.today);
  return { fromDay: visit !== null && visit > start ? visit : start, toDay: data.today };
}

/** The cards a view may hold, in order. Which of them has something to say is known once read. */
export function cardsFor(view: RecordView, data: Pick<CardData, 'facts' | 'today' | 'chapterInput'>): CardKey[] {
  const trial: CardKey[] = data.chapterInput.trials.some((t) => t.endedAt === null) ? ['trial'] : [];
  switch (view.kind) {
    case 'all':
      return trial;
    case 'symptom': {
      const enough = rowsIn(data, view.types, data.facts.range).length >= TIME_OF_DAY_MIN_ENTRIES;
      return [...(enough ? (['timeOfDay'] as const) : []), ...(view.types.includes('vomit') ? (['timing'] as const) : [])];
    }
    case 'eating':
      return ['foods', 'notFinished', ...trial];
    case 'medicine':
      return ['lastGiven'];
    default:
      return [];
  }
}

// ── Time of day ──────────────────────────────────────────────────────────────────

export interface TimeOfDayModel {
  /** Every entry of the view: `timed` and `untimed` are the whole of it. */
  total: number;
  timed: number;
  /** Found later, given a rough time, or with nothing saying how sure the time is. */
  untimed: number;
  /** Entries per local hour, midnight first. */
  hours: readonly number[];
  /** The same by quarter of the day. */
  quarters: readonly number[];
}

export function timeOfDayOf(rows: readonly PopulationRow[], confidence: ReadonlyMap<string, OnsetConfidence | null>): TimeOfDayModel {
  const hours = Array.from({ length: 24 }, () => 0);
  let timed = 0;
  for (const r of rows) {
    if (!onsetIsTimeEligible(confidence.get(r.id))) continue;
    hours[new Date(Date.parse(r.occurredAt)).getHours()] += 1;
    timed += 1;
  }
  const quarters = [0, 6, 12, 18].map((from) => hours.slice(from, from + 6).reduce((a, b) => a + b, 0));
  return { total: rows.length, timed, untimed: rows.length - timed, hours, quarters };
}

async function readTimeOfDay(data: CardData, view: RecordView): Promise<TimeOfDayModel> {
  const read = await getDb().getAllAsync<{ id: string; occurred_at_confidence: OnsetConfidence | null }>(
    `SELECT id, occurred_at_confidence FROM events
      WHERE pet_id = ? AND deleted_at IS NULL AND event_type IN (${view.types.map(() => '?').join(', ')})`,
    [data.petId, ...view.types],
  );
  return timeOfDayOf(rowsIn(data, view.types, data.facts.range), new Map(read.map((r) => [r.id, r.occurred_at_confidence])));
}

// ── Most logged foods ────────────────────────────────────────────────────────────

export interface LoggedFood {
  key: string;
  name: string;
  treat: boolean;
  /** Entries that hold it. */
  count: number;
}

export interface TopFoodsModel {
  range: DayRange;
  /** Every meal and treat they were counted over. */
  entries: number;
  foods: readonly LoggedFood[];
  /** Foods logged and not listed. */
  more: number;
  /** Entries that name no food. */
  unnamed: number;
  /** Some entry held more than one food, so the counts add up to more than the entries. */
  mixed: boolean;
}

export interface FoodName {
  name: string | null;
  treat: boolean;
}

export function topFoodsOf(
  meals: readonly PopulationRow[],
  names: ReadonlyMap<string, FoodName>,
  bowls: ReadonlyMap<string, AppBowl>,
  range: DayRange,
): TopFoodsModel | null {
  const byFood = new Map<string, LoggedFood>();
  let unnamed = 0;
  let mixed = false;
  for (const meal of meals) {
    const bowl = bowls.get(meal.id);
    const held = new Map<string, FoodName>();
    if (bowl) {
      for (const c of bowl.components) {
        held.set(c.foodItemId ?? c.foodKey, { name: foodLabelOf(c.food?.brand, c.food?.productName) ?? foodLabelOf(null, c.foodLabel), treat: c.food?.foodType === 'treat' });
      }
    } else if (meal.foodItemId !== null) {
      held.set(meal.foodItemId, names.get(meal.foodItemId) ?? { name: null, treat: false });
    }
    let named = 0;
    for (const [key, { name, treat }] of held) {
      if (name === null) continue;
      named += 1;
      const food = byFood.get(key);
      if (food) food.count += 1;
      else byFood.set(key, { key, name, treat, count: 1 });
    }
    if (named === 0) unnamed += 1;
    if (named > 1) mixed = true;
  }
  if (byFood.size === 0) return null;
  const foods = [...byFood.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { range, entries: meals.length, foods: foods.slice(0, TOP_FOODS_SHOWN), more: Math.max(0, foods.length - TOP_FOODS_SHOWN), unnamed, mixed };
}

async function readTopFoods(data: CardData): Promise<TopFoodsModel | null> {
  const range = sinceVisitRangeOf(data);
  if (range === null) return null;
  const meals = rowsIn(data, ['meal'], range);
  const db = getDb();
  const [items, bowls] = await Promise.all([
    db.getAllAsync<{ id: string; brand: string | null; product_name: string | null; food_type: string | null }>(
      'SELECT id, brand, product_name, food_type FROM food_items_cache',
    ),
    loadMealBowls(meals.map((m) => m.id), db),
  ]);
  const names = new Map(items.map((f): [string, FoodName] => [f.id, { name: foodLabelOf(f.brand, f.product_name), treat: f.food_type === 'treat' }]));
  return topFoodsOf(meals, names, bowls, range);
}

// ── Not finished ─────────────────────────────────────────────────────────────────

export interface NotFinishedModel {
  range: DayRange;
  refused: number;
  picked: number;
  someLeft: number;
  /** Marked most or all. */
  finished: number;
  /** Meals with no mark: how much was eaten is not known. */
  unmarked: number;
  /** What is in no number above, as in the day header, so it is said: treats, and meals from an
   *  always available bowl, whatever their mark. `left` of the two were refused, picked at or
   *  some left. */
  apart: { treats: number; bowls: number; left: number };
}

/** The day header's own meals (`buildDayFacts`), split by their mark. Null when nothing was
 *  marked as left. */
export function notFinishedOf(meals: readonly PopulationRow[], bowlsDown: FreeFedExclusion, range: DayRange): NotFinishedModel | null {
  const out: NotFinishedModel = { range, refused: 0, picked: 0, someLeft: 0, finished: 0, unmarked: 0, apart: { treats: 0, bowls: 0, left: 0 } };
  for (const row of meals) {
    const meal: AnalyticsMeal = {
      ms: Date.parse(row.occurredAt),
      foodItemId: row.foodItemId,
      foodLabel: null,
      foodType: row.foodType,
      primaryProtein: null,
      intakeRating: row.intakeRating,
    };
    const marked = meal.intakeRating !== null;
    // The one predicate asks for a mark first, so an unmarked meal is placed by a stand-in.
    if (qualifyingIntakeMeals([marked ? meal : { ...meal, intakeRating: 'all' }], bowlsDown).length === 0) {
      out.apart[row.foodType === 'treat' ? 'treats' : 'bowls'] += 1;
      if (marked && (INTAKE_SCORE[row.intakeRating!] ?? FINISHED_SCORE) < FINISHED_SCORE) out.apart.left += 1;
    } else if (!marked) out.unmarked += 1;
    else if (isFinishedMeal(meal)) out.finished += 1;
    else if (isRefusedMeal(meal)) out.refused += 1;
    else if (meal.intakeRating === 'picked') out.picked += 1;
    else out.someLeft += 1;
  }
  return out.refused + out.picked + out.someLeft + out.apart.left === 0 ? null : out;
}

async function readNotFinished(data: CardData): Promise<NotFinishedModel | null> {
  const range = sinceVisitRangeOf(data);
  if (range === null) return null;
  return notFinishedOf(rowsIn(data, ['meal'], range), await readFreeFedIntakeSpans(data.petId), range);
}

// ── Last given ───────────────────────────────────────────────────────────────────

export interface MedicineLastGiven {
  key: string;
  /** Null when nobody named it. */
  name: string | null;
  /** The newest dose that went in, whole or in part, or null when none is marked so. */
  last: { id: string; day: string; partial: boolean } | null;
  /** Logged after it (or at all, when there is none). */
  unconfirmed: number;
  notGiven: number;
}

/** One line per medicine, the chart's own grouping: one name is one line. */
export function lastGivenOf(data: Pick<CardData, 'facts' | 'today' | 'medicineNames'>): MedicineLastGiven[] {
  const { medicineNames: names } = data;
  const byMedicine = new Map<string, { name: string | null; doses: PopulationRow[] }>();
  for (const dose of rowsIn(data, ['medication'], data.facts.range)) {
    const name = (dose.medicationItemId && names.get(dose.medicationItemId)) || (dose.medicationId && names.get(dose.medicationId)) || null;
    const key = name ?? `id:${dose.medicationItemId ?? dose.medicationId ?? ''}`;
    const line = byMedicine.get(key);
    if (line) line.doses.push(dose);
    else byMedicine.set(key, { name, doses: [dose] });
  }
  const at = (r: PopulationRow) => Date.parse(r.occurredAt);
  return [...byMedicine]
    .map(([key, { name, doses }]) => {
      const went = doses.filter((d) => d.adherence === 'given' || d.adherence === 'partial');
      const last = went.reduce<PopulationRow | null>((newest, d) => (newest === null || at(d) > at(newest) || (at(d) === at(newest) && d.adherence === 'partial') ? d : newest), null);
      // Two at one instant: the part dose is the one that has to be said.
      // One logged at the same minute is counted too: it may be a second dose.
      const later = doses.filter((d) => !went.includes(d) && (last === null || at(d) >= at(last)));
      return {
        sort: last === null ? -Infinity : at(last),
        line: {
          key,
          name,
          last: last === null ? null : { id: last.id, day: dayOfInstant(last.occurredAt) ?? '', partial: last.adherence === 'partial' },
          unconfirmed: later.filter((d) => d.adherence === null).length,
          notGiven: later.filter((d) => d.adherence !== null).length,
        },
      };
    })
    .sort((a, b) => (a.sort === b.sort ? (a.line.name ?? '').localeCompare(b.line.name ?? '') : b.sort - a.sort))
    .map(({ line }) => line);
}

// ── The trial ────────────────────────────────────────────────────────────────────

/** The shipped panel, while a trial runs: it also reads one that just ended, which is not this. */
async function readTrial(petId: string): Promise<TrialSoFarModel | null> {
  const running = await getDb().getFirstAsync<{ id: string }>("SELECT id FROM diet_trials WHERE pet_id = ? AND status = 'active' LIMIT 1", [petId]);
  return running ? getTrialPanel(petId) : null;
}

// ── All of a view's ──────────────────────────────────────────────────────────────

export interface CardModels {
  timeOfDay?: TimeOfDayModel | null;
  timing?: TimingPanelModel | null;
  foods?: TopFoodsModel | null;
  notFinished?: NotFinishedModel | null;
  lastGiven?: readonly MedicineLastGiven[] | null;
  trial?: TrialSoFarModel | null;
}

/** Each card's answer: null has nothing to show, and a key in `failed` was not answered. */
export async function readCards(keys: readonly CardKey[], view: RecordView, data: CardData): Promise<{ models: CardModels; failed: CardKey[] }> {
  const models: CardModels = {};
  const failed: CardKey[] = [];
  const reads: { [K in CardKey]: () => Promise<CardModels[K]> } = {
    timeOfDay: () => readTimeOfDay(data, view),
    timing: () => getTimingPanel(data.petId),
    foods: () => readTopFoods(data),
    notFinished: () => readNotFinished(data),
    lastGiven: async () => lastGivenOf(data),
    trial: () => readTrial(data.petId),
  };
  const read = async <K extends CardKey>(key: K): Promise<void> => {
    try {
      models[key] = await (reads[key] as () => Promise<CardModels[K]>)();
    } catch (e) {
      console.error(`[record] the ${key} card failed:`, e);
      failed.push(key);
    }
  };
  await Promise.all(keys.map((key) => read(key)));
  return { models, failed };
}
