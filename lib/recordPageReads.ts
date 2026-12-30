// What Record reads (CUL-3327; docs/nyx-record-requirements.md §8). Two reads, both from the
// phone's own database.
//
// THE RECORD, once per refresh: History's facts over every day the pet has, and the few small
// tables the chart draws beside them. It is one answer, so the icons, the chart, the caption,
// the chapters and the list's days cannot come from two moments.
//
// THE ROWS, a stretch of days at a time: History's own whole-day read, for the days a view
// shows. The timing lane and the photo reads are read for exactly those rows, by the functions
// History's store reads them with.
//
// LEFT OUT ON PURPOSE. The same-minute sweep (`historyFactsFor`) is the read's dearest step on
// a long record and only the count line needs it, so the count line asks for it.
//
// Both reject on a failed read: a record that could not be read is never drawn as an empty one
// (C-12).

import { allowlistFlagNow } from '../hooks/useAppConfig';
import { vetContactsOnNow } from '../hooks/useVetContacts';
import {
  EMPTY_TIMING,
  historyVisitRows,
  readAnalysis,
  readTiming,
  type HistoryTiming,
  type ReadAnswer,
} from '../store/historyListStore';
import { getDb } from './db';
import { getActiveArrangementsForPet, getBoundaryMarkers, type ActiveArrangementView } from './feedingArrangements';
import { dateOnlyItemsOf, preRecordItemsOf, type DateOnlyItem, type HistoryCourse, type PreRecordDay } from './historyDays';
import { windowTrialOf } from './historyWindows';
import { readHistoryCourses, readLookRows, readRecordFacts, readRecordStartDay, readWholeDays, type HistoryRow, type RecordFacts } from './historyQueries';
import { loadLookDays } from './looks';
import type { LookDayRow } from './lookDayCounts';
import { notEatingFact } from './dietTrialCard';
import { loadDietTrialFacts, type DietTrialFactsPet } from './dietTrialFacts';
import { loadLookWithheldFacts, lookWithheld } from './lookWithheld';
import { drugDisplayName } from './medications';
import { examDaysOf, recordChaptersOf, type ChapterInput, type ChapterTrial, type RecordChapter } from './recordChapters';
import { dayKeysOf, type RecordSection } from './recordList';
import { actsAs, recordViewsOf, type RecordView } from './recordViews';
import { recordWeeksOf, type RecordWeek } from './recordWeeks';
import { carryRosesAcrossFailedLook } from './readState';
import type { SpineAnalysisRow } from './spineNode';
import { withKnownTrialWarnings } from './trialWarningMemory';
import { trialTargetProtein } from './trialProtein';
import { proteinTrialLabel } from './trialProteinPicker';
import { readCallsForHistory, type HistoryCallRow } from './vetCallReads';
import { readVisitsForHistory } from './vetVisits';
import { getWeightHistory, type WeightReading } from './weight';

export interface RecordPageData {
  petId: string;
  /** The local day all of it was read for. */
  today: string;
  facts: RecordFacts;
  views: readonly RecordView[];
  weeks: readonly RecordWeek[];
  chapters: readonly RecordChapter[];
  /** What the chapters and the date sheet are cut from. */
  chapterInput: ChapterInput;
  /** Weigh-ins only, oldest first: a weight typed at setup is not one. */
  weighIns: readonly WeightReading[];
  /** When each weigh-in whose number has not reached this phone was taken. */
  weighInsUnread: readonly string[];
  looks: readonly LookDayRow[];
  /** The calm looks may be drawn (`readLooksOpen`). */
  looksOpen: boolean;
  medicineNames: ReadonlyMap<string, string>;
  /** Visits, course starts and bowl changes by day. */
  items: ReadonlyMap<string, DateOnlyItem[]>;
  /** The same, dated before the first entry. */
  preRecord: readonly PreRecordDay[];
  arrangements: readonly ActiveArrangementView[];
  /** A diet trial is running today, by the shared rule (`windowTrialOf`): the door to the foods
   *  outside its diet shows. */
  trialRunning: boolean;
  courses: readonly HistoryCourse[];
}

/** Every weigh-in, never the trend card's window of twelve. */
const ALL_WEIGH_INS = 100_000;

const TRIALS_SQL = `
  SELECT id, started_at, target_duration_days, target_protein, status, ended_at AS typed_end,
         CASE WHEN status = 'active' THEN NULL ELSE COALESCE(ended_at, completed_at) END AS ended_at
    FROM diet_trials
   WHERE pet_id = ?
   ORDER BY started_at, id`;

/** The order the trial's own card takes them in (`ALLOWED_SET_SQL`), so a trial has one name. */
const TRIAL_FOODS_SQL = `
  SELECT tf.diet_trial_id, f.primary_protein
    FROM diet_trial_foods tf
    JOIN diet_trials t ON t.id = tf.diet_trial_id
    LEFT JOIN food_items_cache f ON f.id = tf.food_item_id
   WHERE t.pet_id = ? AND tf.deleted_at IS NULL AND tf.role = 'primary_diet'
   ORDER BY tf.allowed_from, tf.id`;

async function readTrials(petId: string, today: string): Promise<{ trials: ChapterTrial[]; running: boolean }> {
  const db = getDb();
  const [trials, foods] = await Promise.all([
    db.getAllAsync<{ id: string; started_at: string; target_duration_days: number | null; target_protein: string | null; status: string | null; typed_end: string | null; ended_at: string | null }>(TRIALS_SQL, [petId]),
    db.getAllAsync<{ diet_trial_id: string; primary_protein: string | null }>(TRIAL_FOODS_SQL, [petId]),
  ]);
  const running = trials.some((t) => {
    const trial = windowTrialOf(
      { startedAt: t.started_at, targetDurationDays: t.target_duration_days, status: t.status, endedAt: t.typed_end },
      { exposureRange: null },
      today,
    );
    return trial.running && trial.startDay !== null && trial.startDay <= today;
  });
  const chapterTrials = trials.map((t) => ({
    startedAt: t.started_at,
    endedAt: t.ended_at,
    targetDurationDays: t.target_duration_days,
    label: proteinTrialLabel(
      trialTargetProtein(
        { target_protein: t.target_protein },
        foods.filter((f) => f.diet_trial_id === t.id).map((f) => ({ primaryProtein: f.primary_protein })),
      ).protein,
    ),
  }));
  return { trials: chapterTrials, running };
}

/** A medicine's name by its library item and by its regimen: the regimen's own words first,
 *  then the library's (`resolveCourseName`'s order). */
async function readMedicineNames(petId: string): Promise<Map<string, string>> {
  const db = getDb();
  const [items, regimens] = await Promise.all([
    db.getAllAsync<{ id: string; generic_name: string | null; brand_name: string | null }>('SELECT id, generic_name, brand_name FROM medication_items_cache'),
    db.getAllAsync<{ id: string; medication_item_id: string | null; drug_name: string | null }>('SELECT id, medication_item_id, drug_name FROM medications WHERE pet_id = ?', [petId]),
  ]);
  const out = new Map<string, string>();
  for (const item of items) {
    const name = drugDisplayName(item.generic_name, item.brand_name);
    if (name) out.set(item.id, name);
  }
  for (const r of regimens) {
    const name = r.drug_name?.trim();
    if (!name) continue;
    out.set(r.id, name);
    if (r.medication_item_id && !out.has(r.medication_item_id)) out.set(r.medication_item_id, name);
  }
  return out;
}

/** A weigh-in's entry arrives before its number does, and until then it is in no reading. */
async function readWeighInsUnread(petId: string): Promise<string[]> {
  const rows = await getDb().getAllAsync<{ occurred_at: string }>(
    `SELECT e.occurred_at FROM events e LEFT JOIN weight_checks wc ON wc.event_id = e.id
      WHERE e.pet_id = ? AND e.event_type = 'weight_check' AND e.deleted_at IS NULL AND wc.weight_kg IS NULL`,
    [petId],
  );
  return rows.map((r) => r.occurred_at);
}

const earliest = (...days: (string | null)[]): string => days.filter((d): d is string => d !== null).sort()[0];

/**
 * Whether the looks that say all is well may be drawn: the predicate Home and Patterns read
 * (`lookWithheld`), over the trial register they read (`notEatingFact`), so the three agree on
 * one record. True only when every part answered and none says the pet is not eating. It never
 * rejects: a part that could not be read holds the words, and the record is still drawn.
 */
export async function readLooksOpen(pet: DietTrialFactsPet): Promise<boolean> {
  try {
    const trialNotEating = await loadDietTrialFacts({ pet, rethrowUnreadable: true })
      .then((input) => notEatingFact(withKnownTrialWarnings(pet.id, input)))
      .catch((e: unknown) => {
        console.warn('[record] trial eating read failed:', e);
        return null;
      });
    return !lookWithheld(pet, await loadLookWithheldFacts(pet, trialNotEating));
  } catch (e) {
    console.warn('[record] eating read failed:', e);
    return false;
  }
}

/** Everything the page draws but the rows, for one pet on one local day. Without the pet itself
 *  nothing can say it is eating, so the calm looks stay held. */
export async function readRecordPage(petId: string, today: string, pet?: DietTrialFactsPet): Promise<RecordPageData> {
  const [recordStart, looks] = await Promise.all([readRecordStartDay(petId), loadLookDays(petId)]);
  // From the first look when it came before the first entry: Noticed reaches back to it.
  const firstLook = looks.reduce<string | null>((first, l) => (first === null || l.localDay < first ? l.localDay : first), null);
  const range = { fromDay: earliest(recordStart, firstLook, today), toDay: today };
  const [facts, visits, bowls, arrangements, courses, calls, trials, weighIns, weighInsUnread, medicineNames, looksOpen] = await Promise.all([
    readRecordFacts(petId, range),
    readVisitsForHistory(petId),
    getBoundaryMarkers(petId),
    getActiveArrangementsForPet(petId),
    readHistoryCourses(petId),
    allowlistFlagNow('engines_v3_en14') ? readCallsForHistory(petId) : Promise.resolve([] as HistoryCallRow[]),
    readTrials(petId, today),
    getWeightHistory(petId, ALL_WEIGH_INS),
    readWeighInsUnread(petId),
    readMedicineNames(petId),
    pet?.id === petId ? readLooksOpen(pet) : Promise.resolve(false),
  ]);
  const chapterInput: ChapterInput = { examDays: examDaysOf(visits), trials: trials.trials };
  const shownVisits = historyVisitRows(visits, vetContactsOnNow());
  return {
    petId,
    today,
    facts,
    views: recordViewsOf(facts, today),
    weeks: recordWeeksOf(facts, today),
    chapters: recordChaptersOf(facts, chapterInput, today),
    chapterInput,
    weighIns,
    weighInsUnread,
    looks,
    looksOpen,
    medicineNames,
    items: dateOnlyItemsOf({ visits: shownVisits, courses, bowls, calls, range }),
    preRecord: preRecordItemsOf({ visits: shownVisits, courses, bowls, calls, recordStart: facts.firsts.record, today }),
    arrangements,
    trialRunning: trials.running,
    courses,
  };
}

// ── The rows ─────────────────────────────────────────────────────────────────────

/** The rows read so far for the stretch on screen, and what each one's line needs. */
export interface RecordRows {
  /** Every row of each day, whatever the view: a view only hides (R-2 of History's spec). */
  days: ReadonlyMap<string, readonly HistoryRow[]>;
  /** Each day's answered looks. */
  looks: ReadonlyMap<string, readonly HistoryRow[]>;
  timing: HistoryTiming;
  analysis: ReadonlyMap<string, SpineAnalysisRow>;
  answered: ReadonlySet<string>;
}

export const NO_RECORD_ROWS: RecordRows = {
  days: new Map(),
  looks: new Map(),
  timing: EMPTY_TIMING,
  analysis: new Map(),
  answered: new Set(),
};

/**
 * The rows behind a stretch of sections. `have` is what an earlier read of the SAME record
 * holds: only the days it lacks are read. The photo reads are not read here: the caller looks
 * (`readPhotoAnswer`) and draws them (`withPhotoReads`), so one place decides which answer is
 * the newest.
 */
export async function readRecordRows(
  petId: string,
  view: RecordView,
  sections: readonly RecordSection[],
  have: RecordRows,
): Promise<RecordRows> {
  const wanted = dayKeysOf(sections);
  if (wanted.length === 0) return { ...have, timing: EMPTY_TIMING };
  const span = { fromDay: wanted[wanted.length - 1], toDay: wanted[0] };
  const noticed = actsAs(view) === 'noticed';
  const withLooks = noticed || actsAs(view) === 'all';
  const missing = noticed ? [] : wanted.filter((day) => !have.days.has(day));
  const [read, looks, timing] = await Promise.all([
    readWholeDays(petId, missing),
    withLooks ? readLookRows(petId, span) : Promise.resolve(have.looks),
    noticed ? Promise.resolve(EMPTY_TIMING) : readTiming(petId, span),
  ]);
  const days = new Map(have.days);
  // A day that answered with no rows is answered: it is never asked for again.
  for (const day of missing) days.set(day, read.get(day) ?? []);
  return { days, looks, timing, analysis: have.analysis, answered: have.answered };
}

/** What the phone holds now for the photos among these rows. */
export function readPhotoAnswer(rows: RecordRows): Promise<ReadAnswer> {
  return readAnalysis(rows.days);
}

/** Every photo read the page has been told, whatever its list holds now: a call outlives a list
 *  that was emptied, and a view with no entries in it (CUL-3439). */
export interface KnownReads {
  analysis: ReadonlyMap<string, SpineAnalysisRow>;
  answered: ReadonlySet<string>;
  /** When each entry's answer was asked for (a ticket: higher is later). */
  askedAt: ReadonlyMap<string, number>;
  /** When the last look that failed for it was asked. */
  failedAt: ReadonlyMap<string, number>;
}

export const NO_KNOWN_READS: KnownReads = { analysis: new Map(), answered: new Set(), askedAt: new Map(), failedAt: new Map() };

/**
 * A look's answer, kept. Entry by entry, the newest question wins whichever answer comes back
 * last. An entry it answered takes its answer, a missing row included ("no read on this phone").
 * One a FAILED look asked about keeps a call or a pending read and nothing else, never a calm
 * (`carryRosesAcrossFailedLook`, CUL-1585). An answer asked for before that failure and back after
 * it is held to the same rule: its calm may be from before the call the failed look went for.
 */
export function keepPhotoAnswer(known: KnownReads, answer: ReadAnswer, ticket: number): KnownReads {
  const notOlder = (id: string): boolean => ticket >= (known.askedAt.get(id) ?? 0);
  const answered = new Set(known.answered);
  const rows = new Map(known.analysis);
  const askedAt = new Map(known.askedAt);
  const failedAt = new Map(known.failedAt);
  const unsure: string[] = [];
  for (const id of answer.answered) {
    if (!notOlder(id)) continue;
    askedAt.set(id, ticket);
    answered.add(id);
    const row = answer.rows.get(id);
    if (row) rows.set(id, row);
    else rows.delete(id);
    if (ticket < (failedAt.get(id) ?? 0)) unsure.push(id);
  }
  for (const id of answer.failed) {
    if (!notOlder(id)) continue;
    failedAt.set(id, Math.max(ticket, failedAt.get(id) ?? 0));
    unsure.push(id);
  }
  const kept = carryRosesAcrossFailedLook({ answered, rows }, unsure);
  return { analysis: kept.rows, answered: kept.answered, askedAt, failedAt };
}

/** These rows with what is known of their photos. */
export function withPhotoReads(rows: RecordRows, known: KnownReads): RecordRows {
  const analysis = new Map<string, SpineAnalysisRow>();
  const answered = new Set<string>();
  for (const day of rows.days.values()) {
    for (const { id } of day) {
      if (known.answered.has(id)) answered.add(id);
      const row = known.analysis.get(id);
      if (row) analysis.set(id, row);
    }
  }
  return { ...rows, analysis, answered };
}

/** Whether two answers say the same thing, so a look that found nothing new draws nothing. */
export function samePhotoReads(a: RecordRows, b: RecordRows): boolean {
  if (a.answered.size !== b.answered.size || a.analysis.size !== b.analysis.size) return false;
  for (const id of a.answered) if (!b.answered.has(id)) return false;
  for (const [id, row] of a.analysis) if (JSON.stringify(row) !== JSON.stringify(b.analysis.get(id))) return false;
  return true;
}
