// The Record fixture (CUL-3325): one record with a trial, two visits, unlogged weeks and a
// year boundary, read by every lib/record*.test.ts. Instants are built from LOCAL parts and
// alternate between the two spellings a phone holds (B-514, C-40).
//
// symptom-list-ok: test data, one record holding every kind; it decides no membership.

import { buildDayFacts, duplicateCountsOf, firstDaysOf, shiftDay, type DayRange, type HistoryFacts, type PopulationRow } from '../historyDays';
import type { RecordFacts } from '../historyQueries';
import type { ChapterInput } from '../recordChapters';
import { dayKeyToLocalDate, toLocalDayKey } from '../utils';

export const TODAY = '2027-01-20';
export const START = '2026-05-14';
export const RABBIT = { startedAt: '2026-07-26', endedAt: '2026-10-20', targetDurationDays: 84, label: 'Rabbit trial' };
export const CHAPTER_INPUT: ChapterInput = { examDays: ['2026-11-14', '2026-09-16'], trials: [RABBIT] };
/** Two whole weeks and a third with nothing logged; the middle one holds a look. */
export const UNLOGGED: readonly DayRange[] = [
  { fromDay: '2026-08-09', toDay: '2026-08-22' },
  { fromDay: '2027-01-03', toDay: '2027-01-09' },
];
export const LOOK_DAYS = ['2026-08-18', '2026-12-01'];

export interface FixtureEntry {
  id: string;
  type: string;
  at: Date;
  foodType?: 'meal' | 'treat';
  dose?: 'given' | 'partial' | null;
}

export const at = (day: string, h: number, m = 0): Date => {
  const d = dayKeyToLocalDate(day)!;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m);
};

export const spell = (d: Date, i: number): string => (i % 2 === 0 ? d.toISOString() : d.toISOString().replace(/\.\d{3}Z$/, '+00:00'));

/** A population row, for a record built by hand. */
export function row(id: string, type: string, when: Date, more: Partial<PopulationRow> = {}): PopulationRow {
  return {
    id, eventType: type, occurredAt: when.toISOString(), foodItemId: null, foodType: null, intakeRating: null,
    isDose: false, medicationId: null, medicationItemId: null, adherence: null, hasPhoto: false, hasNote: false, ...more,
  };
}

/** What `readRecordFacts` + `historyFactsFor` give over All time, from rows. */
export function factsOf(rows: readonly PopulationRow[], today: string, lookDays: readonly string[] = []): RecordFacts & HistoryFacts {
  // One line per type, as the SQL groups them: a line per row would leave each type's last day.
  const firstMs = new Map<string, number>();
  for (const r of rows) firstMs.set(r.eventType, Math.min(firstMs.get(r.eventType) ?? Infinity, Date.parse(r.occurredAt)));
  const firsts = firstDaysOf([...firstMs].map(([eventType, ms]) => ({ eventType, firstMs: ms, firstPhotoMs: null, firstNoteMs: null })), lookDays[0] ?? null);
  const range = { fromDay: firsts.record !== null && firsts.record < today ? firsts.record : today, toDay: today };
  return {
    petId: 'pet-1', range, firsts, population: rows,
    days: buildDayFacts({ rows, lookDays, range, freeFedSpans: [], regimens: [] }),
    duplicates: duplicateCountsOf(rows, range),
  };
}

/** Meals on every day of a span but the skipped ones: what makes a day logged. */
export function mealDays(fromDay: string, toDay: string, skip: (day: string, i: number) => boolean = () => false): PopulationRow[] {
  const out: PopulationRow[] = [];
  for (let day = fromDay, i = 0; day <= toDay; day = shiftDay(day, 1), i++) {
    if (!skip(day, i)) out.push(row(`meal-${day}`, 'meal', at(day, 8)));
  }
  return out;
}

export function fixtureEntries(): FixtureEntry[] {
  const out: FixtureEntry[] = [];
  const add = (type: string, day: string, h: number, m = 0, more: Partial<FixtureEntry> = {}) =>
    out.push({ id: `${type}-${day}-${h}-${m}-${out.length}`, type, at: at(day, h, m), ...more });
  let i = 0;
  for (let day = START; day <= TODAY; day = shiftDay(day, 1), i++) {
    if (UNLOGGED.some((r) => day >= r.fromDay && day <= r.toDay)) continue;
    // Both edges of the day: a row placed by its UTC day would move in every zone but one.
    add('meal', day, 0, 0, { foodType: 'meal' });
    if (i % 3 === 0) add('meal', day, 23, 59, { foodType: 'treat' });
    if (i % 5 === 0) add('vomit', day, 23, 59);
    if (i % 11 === 2) add('cough', day, 9);
    if (i % 23 === 4) add('sneeze', day, 10);
    if (i % 31 === 1) add('diarrhea', day, 11);
    if (day >= '2026-09-21' && day <= '2026-10-05') add('medication', day, 20, 0, { dose: i % 4 === 0 ? 'partial' : i % 7 === 0 ? null : 'given' });
  }
  add('itch', '2026-06-01', 12);
  add('itch', '2026-06-02', 12); // two, long ago: no icon
  add('lethargy', '2027-01-10', 12); // one, inside two weeks: an icon
  add('weight_check', '2026-06-15', 12);
  add('weight_check', '2026-11-14', 12);
  add('vomit', '2026-12-20', 7);
  add('vomit', '2026-12-20', 7); // a same-minute pair
  add('itch', '2027-02-01', 12); // dated after today: in no window
  return out;
}

export const fixtureDayOf = (e: FixtureEntry): string => toLocalDayKey(e.at);

export function fixtureFacts(): RecordFacts & HistoryFacts {
  return factsOf(
    fixtureEntries().map((e, k) =>
      row(e.id, e.type, e.at, { occurredAt: spell(e.at, k), foodType: e.foodType ?? null, foodItemId: e.foodType ? `food-${e.foodType}` : null, isDose: e.dose !== undefined, adherence: e.dose ?? null }),
    ),
    TODAY,
    LOOK_DAYS,
  );
}
