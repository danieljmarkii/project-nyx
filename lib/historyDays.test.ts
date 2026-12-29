// History v2's numbers, as table tests over one fixture record (CUL-1161 / HV-4; spec §7
// AC 1–4, 10, 11 and 30, the pure halves). The rules are asserted over DATA, never through
// a list (C-41): a gap line's rule lands wherever the scroll puts it.
//
// Instants are built from LOCAL components and days are local keys (B-514), so the
// non-UTC CI job decides nothing here: every row sits on the local day the fixture names,
// in every zone. The same-minute pair across midnight is built the same way.

// lib/analytics reaches lib/supabase (an import-time env guard) through
// feedingArrangements and sync; nothing here reads a table.
jest.mock('./supabase', () => ({ supabase: {} }));
jest.mock('./sync', () => ({
  syncPendingFeedingArrangements: jest.fn(),
  syncPendingEvents: jest.fn(),
  ensureEventAttachmentsSynced: jest.fn(),
}));

import { SYMPTOM_TYPES } from '../constants/eventTypes';
import type { BoundaryMarker } from './feedingArrangements';
import { deriveMedicationCourses, type MedicationHistoryRegimen } from './medicationHistory';
import type { AttributableDose } from './medications';
import type { HistoryVisitRow } from './vetVisits';
import { stripMarkOf, type StripWindow } from './stripMarks';
import { filterLabelOf } from './historyControls';
import {
  HISTORY_TYPE_KEYS,
  absenceText,
  buildDayFacts,
  claimsFromOf,
  countLineOf,
  courseDaysOf,
  courseKeysOf,
  dateOnlyItemsOf,
  preRecordItemsOf,
  dayCountFor,
  dayFactsOn,
  dayHeaderOf,
  duplicateCountsOf,
  duplicatesFor,
  filterNoun,
  firstDaysOf,
  gapLineText,
  historyCourseOf,
  listSectionsOf,
  mealSplitParts,
  notGivenInFullText,
  notInFullOf,
  unconfirmedOf,
  unconfirmedText,
  typeSheetCountsOf,
  unloggedDaysOf,
  windowTotalOf,
  type CountLine,
  type CountLineWindow,
  type DayRange,
  type HistoryDateFormat,
  type HistoryFacts,
  type HistoryFilter,
  type HistorySection,
  type PopulationRow,
  type TypeFirsts,
} from './historyDays';
import type { FreeFedIntakeSpan } from './freeFedIntake';

// ── The fixture record ─────────────────────────────────────────────────────────

const TODAY = '2026-09-21';
const PET = 'pet-1';

/** An instant from LOCAL components (B-514): the row lands on `day` in every zone. */
function localIso(day: string, time: string): string {
  const [y, mo, d] = day.split('-').map(Number);
  const [h, mi, s = 0] = time.split(':').map(Number);
  return new Date(y, mo - 1, d, h, mi, s).toISOString();
}

function row(id: string, day: string, time: string, eventType: string, extra: Partial<PopulationRow> = {}): PopulationRow {
  return {
    id,
    eventType,
    occurredAt: localIso(day, time),
    foodItemId: null,
    foodType: null,
    intakeRating: null,
    isDose: false,
    medicationId: null,
    medicationItemId: null,
    adherence: null,
    hasPhoto: false,
    hasNote: false,
    ...extra,
  };
}

const meal = (id: string, day: string, time: string, food: string, rating: string | null, foodType = 'meal') =>
  row(id, day, time, 'meal', { foodItemId: food, foodType, intakeRating: rating });

const dose = (id: string, day: string, time: string, extra: Partial<PopulationRow>) =>
  row(id, day, time, 'medication', { isDose: true, ...extra });

// The record starts Sep 1. Sep 2, Sep 8 and Sep 11–14 / 16–19 hold nothing; Sep 5 holds only
// a look and Sep 7 only a vet visit, so both are unlogged days for every count.
const ROWS: PopulationRow[] = [
  meal('m-0901', '2026-09-01', '08:00', 'kibble', 'all'),
  row('v-0901', '2026-09-01', '13:00', 'vomit', { hasPhoto: true }),
  meal('m-0903', '2026-09-03', '08:00', 'kibble', 'some'),
  meal('treat-0903', '2026-09-03', '12:00', 'cookie', 'refused', 'treat'),
  row('c-0903', '2026-09-03', '20:00', 'cough'),
  row('dup-a', '2026-09-04', '08:00:00', 'vomit'),
  row('dup-b', '2026-09-04', '08:00:30', 'vomit'),
  dose('d-0904', '2026-09-04', '09:00', { medicationId: 'reg-pred', medicationItemId: 'item-pred', adherence: 'given' }),
  dose('d-0906', '2026-09-06', '09:00', { medicationId: 'reg-pred', medicationItemId: 'item-pred', adherence: 'partial' }),
  meal('bowl-0906', '2026-09-06', '18:00', 'bowl-food', 'picked'),
  row('o-0906', '2026-09-06', '19:00', 'other', { hasNote: true }),
  dose('d-0909a', '2026-09-09', '09:00', { medicationItemId: 'item-cet', adherence: 'refused' }),
  dose('d-0909b', '2026-09-09', '21:00', { adherence: null }),
  meal('m-0909', '2026-09-09', '07:00', 'kibble', 'refused'),
  row('s-0910', '2026-09-10', '07:00', 'stool_normal'),
  row('dia-0910', '2026-09-10', '12:00', 'diarrhea', { hasPhoto: true }),
  row('w-0910', '2026-09-10', '08:00', 'weight_check', { hasNote: true }),
  meal('m-0915', '2026-09-15', '08:00', 'kibble', 'most'),
  // A medication event whose dose row never landed: a medication, never a dose of a course.
  row('med-nochild', '2026-09-15', '12:00', 'medication'),
  // A same-minute pair ACROSS MIDNIGHT: 30s apart, the same food, two local days.
  meal('m-0920', '2026-09-20', '23:59:40', 'kibble', null),
  meal('m-0921', TODAY, '00:00:10', 'kibble', null),
  row('v-0921', TODAY, '10:00', 'vomit'),
];

const LOOK_DAYS = ['2026-09-05', '2026-09-12'];
const FREE_FED: FreeFedIntakeSpan[] = [{ foodItemId: 'bowl-food', fromMs: -Infinity, untilMs: Infinity }];
const REGIMENS: MedicationHistoryRegimen[] = [
  {
    id: 'reg-pred', medication_item_id: 'item-pred', drug_name: 'Prednisone', dose_amount: null, route: null,
    doses_per_day: 1, schedule_notes: null, started_at: '2026-09-04', target_duration_days: null,
    target_duration_doses: null, status: 'active', ended_at: null,
  },
  {
    id: 'reg-old', medication_item_id: 'item-old', drug_name: 'Metronidazole', dose_amount: null, route: null,
    doses_per_day: 2, schedule_notes: null, started_at: '2026-08-01', target_duration_days: 14,
    target_duration_doses: null, status: 'completed', ended_at: '2026-08-14',
  },
];

function firstsFrom(rows: readonly PopulationRow[], lookDays: readonly string[]) {
  const byType = new Map<string, TypeFirsts>();
  const min = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b));
  for (const r of rows) {
    const ms = Date.parse(r.occurredAt);
    const t = byType.get(r.eventType) ?? { eventType: r.eventType, firstMs: null, firstPhotoMs: null, firstNoteMs: null };
    t.firstMs = min(t.firstMs, ms);
    if (r.hasPhoto) t.firstPhotoMs = min(t.firstPhotoMs, ms);
    if (r.hasNote) t.firstNoteMs = min(t.firstNoteMs, ms);
    byType.set(r.eventType, t);
  }
  return firstDaysOf([...byType.values()], [...lookDays].sort()[0] ?? null);
}

function factsFor(range: DayRange, rows: readonly PopulationRow[] = ROWS): HistoryFacts {
  return {
    petId: PET,
    range,
    days: buildDayFacts({ rows, lookDays: LOOK_DAYS, range, freeFedSpans: FREE_FED, regimens: REGIMENS }),
    firsts: firstsFrom(rows, LOOK_DAYS),
    duplicates: duplicateCountsOf(rows, range),
  };
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DATES: HistoryDateFormat = {
  day: (k) => `${MON[Number(k.slice(5, 7)) - 1]} ${Number(k.slice(8, 10))}`,
  weekday: (k) => `Day, ${MON[Number(k.slice(5, 7)) - 1]} ${Number(k.slice(8, 10))}`,
  range: (a, b) =>
    a.slice(0, 7) === b.slice(0, 7)
      ? `${MON[Number(a.slice(5, 7)) - 1]} ${Number(a.slice(8, 10))} – ${Number(b.slice(8, 10))}`
      : `${DATES.day(a)} – ${DATES.day(b)}`,
};

const WINDOWS: Record<string, CountLineWindow> = {
  all: { longName: 'All time', anchorDay: null, isAllTime: true, isTrial: false, recordFrom: null, pastPlannedEnd: false, range: { fromDay: '2026-09-01', toDay: TODAY } },
  last7: { longName: 'Last 7 days', anchorDay: null, isAllTime: false, isTrial: false, recordFrom: null, pastPlannedEnd: false, range: { fromDay: '2026-09-15', toDay: TODAY } },
  trial: { longName: 'Since the trial started', anchorDay: '2026-09-03', isAllTime: false, isTrial: true, recordFrom: null, pastPlannedEnd: false, range: { fromDay: '2026-09-03', toDay: TODAY } },
  // A window reaching back before the record: nothing before Sep 1 may be claimed.
  wide: { longName: 'Last 30 days', anchorDay: null, isAllTime: false, isTrial: false, recordFrom: null, pastPlannedEnd: false, range: { fromDay: '2026-08-23', toDay: TODAY } },
  august: { longName: 'August', anchorDay: null, isAllTime: false, isTrial: false, recordFrom: null, pastPlannedEnd: false, range: { fromDay: '2026-08-01', toDay: '2026-08-31' } },
};

const COURSE_KEYS = ['reg-pred', 'item:item-cet', 'item:unspecified'];

const FILTERS: HistoryFilter[] = [
  { kind: 'all' },
  { kind: 'symptoms' },
  ...HISTORY_TYPE_KEYS.map((type): HistoryFilter => ({ kind: 'type', type })),
  ...COURSE_KEYS.map((courseKey): HistoryFilter => ({ kind: 'course', courseKey })),
  { kind: 'photographed' },
  { kind: 'noted' },
];

/** The number a count line leads with, read back off its words. */
function countLineNumber(line: CountLine): number {
  if (line.kind !== 'count') throw new Error(`not a count form: ${line.kind}`);
  // Meal speaks its count as two kinds, "30 meals and 12 treats on 20 days" (CUL-1243): the
  // number is their sum, so it still agrees with every other count of the filter.
  let n = 0;
  for (const part of line.line1.strong.split(' on ')[0].split(' and ')) {
    const m = /^([\d,]+) /.exec(part);
    if (m) n += Number(m[1].replace(/,/g, ''));
  }
  return n;
}

/** A day header's filtered count: the leading parts before the day's total, summed (Meal
 *  names meals and treats apart, CUL-1243; every other filter leads with one number). */
function headerCountOf(parts: readonly { text: string; tone: string }[]): number {
  let n = 0;
  for (const p of parts) {
    if (p.tone === 'dayTotal' || p.tone === 'unfinished') break;
    const m = /^([\d,]+) /.exec(p.text);
    if (m) n += Number(m[1].replace(/,/g, ''));
  }
  return n;
}

function typeSheetCountFor(counts: ReturnType<typeof typeSheetCountsOf>, filter: HistoryFilter): number {
  switch (filter.kind) {
    case 'all': return counts.all;
    case 'symptoms': return counts.symptoms;
    case 'type': return counts.byType[filter.type];
    case 'course': return counts.courses[filter.courseKey]?.logged ?? 0;
    case 'photographed': return counts.photographed;
    case 'noted': return counts.noted;
    case 'linked': return counts.linked;
    case 'noticed':
    case 'entries': throw new Error(`${filter.kind} is not on the sheet`);
  }
}

// ── The day's facts ─────────────────────────────────────────────────────────────

describe('buildDayFacts — one day, one population', () => {
  const facts = factsFor(WINDOWS.all.range);

  it('counts every row but a look, per known type, with photos and notes', () => {
    expect(dayFactsOn(facts.days, '2026-09-01')).toMatchObject({
      total: 2, byType: { meal: 1, vomit: 1 }, photographed: 1, noted: 0, looked: false,
    });
    expect(dayFactsOn(facts.days, '2026-09-10')).toMatchObject({
      total: 3, byType: { stool_normal: 1, diarrhea: 1, weight_check: 1 }, photographed: 1, noted: 1,
    });
  });

  it('a look-only day holds nothing but the look: total 0, looked', () => {
    expect(dayFactsOn(facts.days, '2026-09-05')).toMatchObject({ total: 0, looked: true, byType: {} });
  });

  it('a meal not finished is the intake lens\'s: rated below Most, never a treat, never free-fed', () => {
    // Sep 3: kibble at Some counts; the refused treat does not.
    expect(dayFactsOn(facts.days, '2026-09-03').mealsNotFinished).toBe(1);
    // Sep 6: the free-fed bowl rated Picked at does not count.
    expect(dayFactsOn(facts.days, '2026-09-06').mealsNotFinished).toBe(0);
    // Sep 9: kibble refused counts. Sep 15: Most is finished. Sep 20: unrated never counts.
    expect(dayFactsOn(facts.days, '2026-09-09').mealsNotFinished).toBe(1);
    expect(dayFactsOn(facts.days, '2026-09-15').mealsNotFinished).toBe(0);
    expect(dayFactsOn(facts.days, '2026-09-20').mealsNotFinished).toBe(0);
  });

  it('a refused meal is counted apart, by the month\'s predicate, inside "not finished" (CUL-1559)', () => {
    // Sep 9: the kibble refused. Sep 3: the refused TREAT is never a qualifying meal.
    expect(dayFactsOn(facts.days, '2026-09-09')).toMatchObject({ mealsNotFinished: 1, refusedMeals: 1 });
    expect(dayFactsOn(facts.days, '2026-09-03')).toMatchObject({ mealsNotFinished: 1, refusedMeals: 0 });
    // Sep 6: a free-fed bowl is out of the intake read altogether.
    expect(dayFactsOn(facts.days, '2026-09-06').refusedMeals).toBe(0);
    // Under Meal, the header names the refusal in the month's words, never "not finished".
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-09'), { kind: 'type', type: 'meal' }).filter((p) => p.tone === 'unfinished')).toEqual([
      { text: '1 meal refused', tone: 'unfinished' },
    ]);
  });

  it('the header splits a day of one refused and one picked meal, refused first', () => {
    const rows = [meal('a', '2026-09-02', '08:00', 'kibble', 'refused'), meal('b', '2026-09-02', '18:00', 'kibble', 'picked')];
    const f = dayFactsOn(buildDayFacts({ rows, lookDays: [], range: WINDOWS.all.range, freeFedSpans: [], regimens: [] }), '2026-09-02');
    expect(f).toMatchObject({ mealsNotFinished: 2, refusedMeals: 1 });
    expect(dayHeaderOf(f, { kind: 'all' }).map((p) => p.text)).toEqual(['2 logged', '1 meal refused', '1 meal not finished']);
  });

  it('doses key by course, count every row whatever its chip, and "not in full" / "unconfirmed" only as recorded', () => {
    expect(dayFactsOn(facts.days, '2026-09-04').doses).toEqual({ 'reg-pred': { logged: 1, notInFull: 0, unconfirmed: 0 } });
    expect(dayFactsOn(facts.days, '2026-09-06').doses).toEqual({ 'reg-pred': { logged: 1, notInFull: 1, unconfirmed: 0 } });
    expect(dayFactsOn(facts.days, '2026-09-09').doses).toEqual({
      'item:item-cet': { logged: 1, notInFull: 1, unconfirmed: 0 },
      'item:unspecified': { logged: 1, notInFull: 0, unconfirmed: 1 },
    });
  });

  it('a medication event with no dose row is a medication, never a dose of any course', () => {
    const f = dayFactsOn(facts.days, '2026-09-15');
    expect(f.byType.medication).toBe(1);
    expect(f.doses).toEqual({});
  });

  it('keeps only the range\'s days: slack rows either side are read and never counted', () => {
    const last7 = factsFor(WINDOWS.last7.range);
    expect([...last7.days.keys()].sort()).toEqual(['2026-09-15', '2026-09-20', TODAY]);
  });

  it('counts a bout across midnight on the days its rows were logged (the strip roses each, CUL-1530)', () => {
    const rows = [
      row('n1', '2026-09-20', '23:10', 'vomit'),
      row('n2', TODAY, '00:40', 'vomit'),
      row('n3', TODAY, '02:15', 'vomit'),
      row('n4', TODAY, '19:00', 'vomit'),
    ];
    const f = buildDayFacts({ rows, lookDays: [], range: WINDOWS.all.range, freeFedSpans: [], regimens: [] });
    expect(dayFactsOn(f, '2026-09-20').byType.vomit).toBe(1);
    expect(dayFactsOn(f, TODAY).byType.vomit).toBe(3);
    // A bout that began before the window still counts its rows inside it.
    const inside = buildDayFacts({ rows: rows.slice(0, 3), lookDays: [], range: { fromDay: TODAY, toDay: TODAY }, freeFedSpans: [], regimens: [] });
    expect(dayFactsOn(inside, TODAY).byType.vomit).toBe(2);
  });

  it('a stored type this build does not know counts in the total only (the §8 contract)', () => {
    const f = buildDayFacts({
      rows: [row('future', '2026-09-02', '09:00', 'a_future_leaf')],
      lookDays: [], range: WINDOWS.all.range, freeFedSpans: [], regimens: [],
    });
    expect(dayFactsOn(f, '2026-09-02')).toMatchObject({ total: 1, byType: {} });
  });

  it('an instant that does not parse sits on no day and is counted nowhere', () => {
    const f = buildDayFacts({
      rows: [{ ...row('bad', '2026-09-02', '09:00', 'vomit'), occurredAt: 'not a date' }],
      lookDays: [], range: WINDOWS.all.range, freeFedSpans: [], regimens: [],
    });
    expect(f.size).toBe(0);
  });
});

// ── AC 30 — the course grain ────────────────────────────────────────────────────

describe('AC 30 — the course counts key on the vet report\'s course grain', () => {
  const doseRows = ROWS.filter((r) => r.isDose);
  const attributable: AttributableDose[] = doseRows.map((r) => ({
    medication_id: r.medicationId,
    medication_item_id: r.medicationItemId,
    adherence: r.adherence,
    deleted_at: null,
    occurred_at: r.occurredAt,
  }));
  const courses = deriveMedicationCourses({ regimens: REGIMENS, doses: attributable });
  const keys = courseKeysOf(
    doseRows.map((r) => ({ id: r.id, medicationId: r.medicationId, medicationItemId: r.medicationItemId, adherence: r.adherence, occurredAt: r.occurredAt })),
    REGIMENS,
  );

  it('every dose\'s key is a key deriveMedicationCourses gives a course holding doses', () => {
    const withDoses = courses
      .filter((c) => c.tally.given + c.tally.partial + c.tally.missed + c.tally.refused + c.tally.unrated > 0)
      .map((c) => c.key)
      .sort();
    expect([...new Set(keys.values())].sort()).toEqual(withDoses);
  });

  it('a course\'s count is every dose row, whatever its chip, and equals the derivation\'s tally', () => {
    const counts = typeSheetCountsOf(factsFor(WINDOWS.all.range).days).courses;
    for (const c of courses) {
      const tallied = c.tally.given + c.tally.partial + c.tally.missed + c.tally.refused + c.tally.unrated;
      expect(counts[c.key]?.logged ?? 0).toBe(tallied);
    }
    // Refused and unrated doses are rows the sheet counts, where Dose X of Y does not.
    expect(counts['item:item-cet']?.logged).toBe(1);
    expect(counts['item:unspecified']?.logged).toBe(1);
  });

  it('a course\'s "not given in full" is the derivation\'s own Partial + Missed + Refused, never an unrated dose', () => {
    const counts = typeSheetCountsOf(factsFor(WINDOWS.all.range).days).courses;
    for (const c of courses) {
      expect(counts[c.key]?.notInFull ?? 0).toBe(c.tally.partial + c.tally.missed + c.tally.refused);
    }
    // Non-vacuity: the fixture holds a partial, a refused and an unrated dose.
    expect(counts['reg-pred']).toEqual({ logged: 2, notInFull: 1, unconfirmed: 0 });
    expect(counts['item:item-cet']).toEqual({ logged: 1, notInFull: 1, unconfirmed: 0 });
    expect(counts['item:unspecified']).toEqual({ logged: 1, notInFull: 0, unconfirmed: 1 });
  });

  it('a course\'s "unconfirmed" is the derivation\'s own unrated, and the named subsets subtract to its Given (CUL-1209)', () => {
    const counts = typeSheetCountsOf(factsFor(WINDOWS.all.range).days).courses;
    for (const c of courses) {
      const d = counts[c.key] ?? { logged: 0, notInFull: 0, unconfirmed: 0 };
      expect(d.unconfirmed).toBe(c.tally.unrated);
      // The ruling's point: "logged" minus what the line names is exactly the doses given.
      expect(d.logged - d.notInFull - d.unconfirmed).toBe(c.tally.given);
    }
  });

  it('every chip: Partial, Missed and Refused are not in full, Given and unrated are not, as the derivation tallies them', () => {
    const chips = ['given', 'partial', 'missed', 'refused', null] as const;
    const rows = chips.map((adherence, i) =>
      dose(`chip-${i}`, '2026-09-04', `0${i + 1}:00`, { medicationId: 'reg-pred', medicationItemId: 'item-pred', adherence }));
    const days = buildDayFacts({ rows, lookDays: [], range: WINDOWS.all.range, freeFedSpans: [], regimens: REGIMENS });
    const tally = deriveMedicationCourses({
      regimens: REGIMENS,
      doses: rows.map((r) => ({
        medication_id: r.medicationId, medication_item_id: r.medicationItemId, adherence: r.adherence, deleted_at: null, occurred_at: r.occurredAt,
      })),
    }).find((c) => c.key === 'reg-pred')!.tally;
    // Non-vacuity: the derivation saw one of each short chip.
    expect([tally.partial, tally.missed, tally.refused]).toEqual([1, 1, 1]);
    expect(typeSheetCountsOf(days).courses['reg-pred']).toEqual({
      logged: 5,
      notInFull: tally.partial + tally.missed + tally.refused,
      unconfirmed: tally.unrated,
    });
    expect(tally.unrated).toBe(1);
    expect(notInFullOf(days, { kind: 'type', type: 'medication' })).toBe(3);
    expect(unconfirmedOf(days, { kind: 'type', type: 'medication' })).toBe(1);
    expect(unconfirmedOf(days, { kind: 'all' })).toBeNull();
  });

  it('under Medication, every course short on the same day is counted, as the derivation tallies it', () => {
    // Three courses, each short once, on one day: a sum that stopped at the day's first
    // course would still pass every single-course fixture above.
    const rows = [
      dose('mc-1', '2026-09-06', '08:00', { medicationId: 'reg-pred', medicationItemId: 'item-pred', adherence: 'partial' }),
      dose('mc-2', '2026-09-06', '09:00', { medicationItemId: 'item-cet', adherence: 'refused' }),
      dose('mc-3', '2026-09-06', '10:00', { adherence: 'missed' }),
      dose('mc-4', '2026-09-06', '11:00', { medicationItemId: 'item-cet', adherence: 'given' }),
    ];
    const facts = factsFor(WINDOWS.all.range, rows);
    const derived = deriveMedicationCourses({
      regimens: REGIMENS,
      doses: rows.map((r) => ({
        medication_id: r.medicationId, medication_item_id: r.medicationItemId, adherence: r.adherence, deleted_at: null, occurred_at: r.occurredAt,
      })),
    });
    const short = derived.reduce((n, c) => n + c.tally.partial + c.tally.missed + c.tally.refused, 0);
    expect(short).toBe(3);
    expect(Object.keys(dayFactsOn(facts.days, '2026-09-06').doses)).toHaveLength(3);
    const medication: HistoryFilter = { kind: 'type', type: 'medication' };
    expect(notInFullOf(facts.days, medication)).toBe(short);
    const line = countLineOf({ filter: medication, filterLabel: 'Not read without a search', search: null, window: WINDOWS.all, facts, course: null, trialRange: null, today: TODAY, dates: DATES });
    expect(line).toMatchObject({ kind: 'count', line1: { strong: '4 logged on 1 day' } });
    expect(line.kind === 'count' ? line.line2 : null).toMatch(/^3 not given in full( · |$)/);
  });

  it('names the ones not given in full, and nothing when none were recorded short (CUL-1193)', () => {
    expect(notGivenInFullText(3)).toBe('3 not given in full');
    expect(notGivenInFullText(1094)).toBe('1,094 not given in full');
    // Never "0 not given in full": an unrated dose is not "given".
    expect(notGivenInFullText(0)).toBeNull();
    // The unrated ones have their own word, and nothing at zero (CUL-1209).
    expect(unconfirmedText(2)).toBe('2 unconfirmed');
    expect(unconfirmedText(1094)).toBe('1,094 unconfirmed');
    expect(unconfirmedText(0)).toBeNull();
  });

  it('a course with no dose in the window is not a sheet option', () => {
    const counts = typeSheetCountsOf(factsFor(WINDOWS.last7.range).days).courses;
    expect(counts).toEqual({});
  });

  it('course days: an unended regimen runs on; an ended one closes; doses alone span their doses', () => {
    const byKey = new Map(courses.map((c) => [c.key, c]));
    expect(courseDaysOf(byKey.get('reg-pred')!)).toEqual({ fromDay: '2026-09-04', toDay: null });
    expect(courseDaysOf(byKey.get('reg-old')!)).toEqual({ fromDay: '2026-08-01', toDay: '2026-08-14' });
    expect(courseDaysOf(byKey.get('item:item-cet')!)).toEqual({ fromDay: '2026-09-09', toDay: '2026-09-09' });
    expect(historyCourseOf(byKey.get('reg-pred')!, 'Prednisone')).toMatchObject({
      key: 'reg-pred', name: 'Prednisone', startedDay: '2026-09-04', days: { fromDay: '2026-09-04', toDay: null },
    });
    expect(historyCourseOf(byKey.get('item:item-cet')!, 'Cetirizine HCl').startedDay).toBeNull();
  });

  it('a dose linked to an ended regimen after its end stretches the span, never hides the dose', () => {
    const late = deriveMedicationCourses({
      regimens: REGIMENS,
      doses: [{ medication_id: 'reg-old', medication_item_id: 'item-old', adherence: 'given', deleted_at: null, occurred_at: localIso('2026-08-20', '09:00') }],
    }).find((c) => c.key === 'reg-old')!;
    expect(courseDaysOf(late)).toEqual({ fromDay: '2026-08-01', toDay: '2026-08-20' });
  });
});

// ── AC 1 — one population behind every number ──────────────────────────────────

describe('AC 1 — the count line, the type sheet and every day header agree, every window × filter', () => {
  const cases = Object.entries(WINDOWS).flatMap(([name, window]) =>
    FILTERS.map((filter) => [name, JSON.stringify(filter), window, filter] as const),
  );

  it.each(cases)('%s × %s', (_name, _label, window, filter) => {
    const facts = factsFor(window.range);
    const perDay = [...facts.days.values()].map((f) => dayCountFor(f, filter) ?? 0);
    const summed = perDay.reduce((a, b) => a + b, 0);
    const course = filter.kind === 'course' ? { name: 'Course', days: { fromDay: '2026-09-01', toDay: null } } : null;
    const line = countLineOf({ filter, filterLabel: 'Not read without a search', search: null, window, facts, course, trialRange: null, today: TODAY, dates: DATES });

    expect(countLineNumber(line)).toBe(summed);
    expect(windowTotalOf(facts.days, filter)?.count).toBe(summed);
    expect(typeSheetCountFor(typeSheetCountsOf(facts.days), filter)).toBe(summed);
    // The ones not given in full (CUL-1193): named only under a dose filter, only when some
    // were, and always a subset of the rows the count counts.
    const notInFull = notInFullOf(facts.days, filter);
    const named = line.kind === 'count' ? /(?:^| · )([\d,]+) not given in full(?: · |$)/.exec(line.line2 ?? '') : null;
    if (notInFull === null) expect(named).toBeNull();
    else {
      expect(notInFull).toBeLessThanOrEqual(summed);
      expect(named === null ? 0 : Number(named[1].replace(/,/g, ''))).toBe(notInFull);
      if (filter.kind === 'course') {
        expect(typeSheetCountsOf(facts.days).courses[filter.courseKey]?.notInFull ?? 0).toBe(notInFull);
      }
    }
    // Every day header under the filter leads with the same day count.
    for (const f of facts.days.values()) {
      const n = dayCountFor(f, filter) ?? 0;
      const parts = dayHeaderOf(f, filter);
      const [lead] = parts;
      // A look-only day under All types is a card drawing its looks: the date alone (CUL-1244).
      if (f.total === 0 && filter.kind === 'all' && f.looked) expect(parts).toEqual([]);
      else if (f.total === 0) expect(lead.text).toBe('nothing logged');
      else if (filter.kind === 'all') expect(lead.text).toBe(`${n} logged`);
      else if (filter.kind === 'type' && filter.type === 'meal' && n > 0) expect(headerCountOf(parts)).toBe(n);
      else if (n > 0) expect(lead.text.startsWith(`${n} `)).toBe(true);
      else expect(lead.text).toBe(absenceText(filter));
    }
    // The strip speaks the same day counts (HV-12's §7 walk found it outside this table):
    // every logged day's cell says the day's total, and under a filter it is quiet exactly
    // when the header's count is zero, and otherwise speaks that count.
    const strip: StripWindow = {
      fromDay: window.range.fromDay,
      toDay: window.range.toDay,
      recordStart: facts.firsts.record,
      petName: 'Nyx',
      courseName: null,
      claimsFrom: claimsFromOf(facts.firsts, filter, course?.days ?? null),
    };
    let spoken = 0;
    for (const f of facts.days.values()) {
      if (f.total === 0 || facts.firsts.record === null || f.day < facts.firsts.record || f.day > TODAY) continue;
      const mark = stripMarkOf(f, filter, strip, TODAY);
      expect(mark.label).toContain(`, ${f.total} logged in all`);
      spoken += 1;
      if (filter.kind === 'all') continue;
      const n = dayCountFor(f, filter) ?? 0;
      if (n === 0) expect(mark.state).toBe('quiet');
      else {
        expect(mark.state).not.toBe('quiet');
        // Meal speaks the header's own split (CUL-1243): its parts sum to the day's count.
        if (filter.kind === 'type' && filter.type === 'meal') {
          const spokenParts = mealSplitParts(n, f.treats).join(' and ');
          expect(mark.label).toContain(`, ${spokenParts} logged`);
        } else expect(mark.label).toMatch(new RegExp(`, ${n} [^,]*logged`));
      }
    }
    if (window.range.toDay >= '2026-09-02' && window.range.fromDay <= TODAY && facts.days.size > 0) expect(spoken).toBeGreaterThan(0);
  });

  it('the fixture is not vacuous: most filters count something in some window', () => {
    const nonZero = FILTERS.filter((filter) => (windowTotalOf(factsFor(WINDOWS.all.range).days, filter)?.count ?? 0) > 0);
    expect(nonZero.length).toBeGreaterThanOrEqual(12);
  });

  it('under Noticed nothing is counted: no day count, no total, the one link', () => {
    const facts = factsFor(WINDOWS.all.range);
    expect(dayCountFor(dayFactsOn(facts.days, '2026-09-05'), { kind: 'noticed' })).toBeNull();
    expect(windowTotalOf(facts.days, { kind: 'noticed' })).toBeNull();
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-05'), { kind: 'noticed' })).toEqual([]);
    expect(
      countLineOf({ filter: { kind: 'noticed' }, filterLabel: 'Not read without a search', search: null, window: WINDOWS.all, facts, course: null, trialRange: null, today: TODAY, dates: DATES }),
    ).toEqual({ kind: 'noticed', door: { key: 'noticed-patterns', label: 'What you noticed is on Patterns ›' } });
  });
});

// ── AC 2 — coverage ─────────────────────────────────────────────────────────────

describe('AC 2 — "N days unlogged": on or after the record, before today, only where true', () => {
  it('counts the days with nothing in the population, a look-only and a visit-only day included', () => {
    const facts = factsFor(WINDOWS.all.range);
    const unlogged = unloggedDaysOf({ days: facts.days, range: WINDOWS.all.range, recordStartDay: facts.firsts.record, today: TODAY });
    expect(unlogged).toEqual([
      '2026-09-19', '2026-09-18', '2026-09-17', '2026-09-16',
      '2026-09-14', '2026-09-13', '2026-09-12', '2026-09-11',
      '2026-09-08', '2026-09-07', '2026-09-05', '2026-09-02',
    ]);
  });

  it('never counts a day before the pet\'s first record, however far back the window reaches', () => {
    const facts = factsFor(WINDOWS.wide.range);
    const unlogged = unloggedDaysOf({ days: facts.days, range: WINDOWS.wide.range, recordStartDay: facts.firsts.record, today: TODAY });
    expect(unlogged.every((d) => d >= '2026-09-01')).toBe(true);
    expect(unlogged).toHaveLength(12);
  });

  it('today is never unlogged, even when nothing is logged yet today', () => {
    const withoutToday = ROWS.filter((r) => r.id !== 'm-0921' && r.id !== 'v-0921');
    const facts = factsFor(WINDOWS.last7.range, withoutToday);
    const unlogged = unloggedDaysOf({ days: facts.days, range: WINDOWS.last7.range, recordStartDay: '2026-09-01', today: TODAY });
    expect(unlogged).not.toContain(TODAY);
  });

  it('a fully covered window says nothing', () => {
    const facts = factsFor({ fromDay: '2026-09-20', toDay: TODAY });
    const unlogged = unloggedDaysOf({ days: facts.days, range: { fromDay: '2026-09-20', toDay: TODAY }, recordStartDay: '2026-09-01', today: TODAY });
    expect(unlogged).toEqual([]);
    const line = countLineOf({
      filter: { kind: 'all' }, filterLabel: 'Not read without a search', search: null, facts, course: null, trialRange: null, today: TODAY, dates: DATES,
      window: { longName: 'Last 2 days', anchorDay: null, isAllTime: false, isTrial: false, recordFrom: null, pastPlannedEnd: false, range: { fromDay: '2026-09-20', toDay: TODAY } },
    });
    // Coverage says nothing; the other clause still speaks (the pair across midnight).
    expect(line).toMatchObject({ kind: 'count', line2: '1 possible repeat within a minute' });
  });

  it('a course\'s coverage is over the course\'s own days (a course that started mid-window)', () => {
    const facts = factsFor(WINDOWS.all.range);
    const unlogged = unloggedDaysOf({
      days: facts.days, range: WINDOWS.all.range, recordStartDay: facts.firsts.record, today: TODAY,
      within: { fromDay: '2026-09-04', toDay: '2026-09-09' },
    });
    expect(unlogged).toEqual(['2026-09-08', '2026-09-07', '2026-09-05']);
  });

  it('a record with no events claims nothing', () => {
    expect(unloggedDaysOf({ days: new Map(), range: WINDOWS.all.range, recordStartDay: null, today: TODAY })).toEqual([]);
  });
});

// ── AC 3 — every form of the count line ─────────────────────────────────────────

describe('AC 3 — the count line, form by form (§3.2)', () => {
  const lineFor = (window: CountLineWindow, filter: HistoryFilter, extra: Partial<Parameters<typeof countLineOf>[0]> = {}) =>
    countLineOf({ filter, filterLabel: filterLabelOf(filter, []), search: null, window, facts: factsFor(window.range), course: null, trialRange: null, today: TODAY, dates: DATES, ...extra });

  it('All types, All time: the total, the record\'s start, coverage and duplicates', () => {
    expect(lineFor(WINDOWS.all, { kind: 'all' })).toEqual({
      kind: 'count',
      line1: { lead: 'All time · ', strong: '22 logged', tail: ' since Sep 1' },
      line2: '12 days with nothing logged · 2 possible repeats within a minute',
      doors: [],
    });
  });

  it('All types, another window: no "since", the same clauses over the window', () => {
    expect(lineFor(WINDOWS.last7, { kind: 'all' })).toEqual({
      kind: 'count',
      line1: { lead: 'Last 7 days · ', strong: '5 logged', tail: '' },
      line2: '4 days with nothing logged · 1 possible repeat within a minute',
      doors: [],
    });
  });

  it('One type under the trial window: its days, the window\'s start date, the compare door', () => {
    expect(lineFor(WINDOWS.trial, { kind: 'type', type: 'vomit' })).toEqual({
      kind: 'count',
      line1: { lead: 'Since the trial started, Sep 3 · ', strong: '3 vomits on 2 days', tail: '' },
      line2: '11 days with nothing logged · 1 possible repeat within a minute',
      doors: [{ key: 'trial-compare', label: 'The trial so far ›' }],
    });
  });

  it('All symptoms outside the trial window: the other compare door', () => {
    expect(lineFor(WINDOWS.all, { kind: 'symptoms' })).toMatchObject({
      line1: { strong: '6 symptoms on 5 days', tail: ' since Sep 1' },
      doors: [{ key: 'symptom-compare', label: 'Symptoms on Patterns ›' }],
    });
    // One symptom's door names the metric it opens, in the occurrence form (HV-12).
    expect(lineFor(WINDOWS.all, { kind: 'type', type: 'vomit' })).toMatchObject({
      doors: [{ key: 'symptom-compare', label: 'Vomiting over time ›' }],
    });
    expect(lineFor(WINDOWS.all, { kind: 'type', type: 'lethargy' })).toMatchObject({
      doors: [{ key: 'symptom-compare', label: 'Lethargy over time ›' }],
    });
  });

  it('A course: every dose row "logged", its name and span, the ones not given in full, coverage over its own days (CUL-1193)', () => {
    // A Partial is named; a Given is not.
    expect(
      lineFor(WINDOWS.all, { kind: 'course', courseKey: 'reg-pred' }, {
        course: { name: 'Prednisone', days: { fromDay: '2026-09-04', toDay: null } },
      }),
    ).toEqual({
      kind: 'count',
      line1: { lead: 'All time · ', strong: '2 logged on 2 days', tail: '' },
      line2: 'Prednisone · since Sep 4 · 1 not given in full · 11 days with nothing logged',
      doors: [],
    });
    // A Refused is named.
    expect(
      lineFor(WINDOWS.all, { kind: 'course', courseKey: 'item:item-cet' }, {
        course: { name: 'Cetirizine HCl', days: { fromDay: '2026-09-09', toDay: '2026-09-09' } },
      }),
    ).toMatchObject({ line1: { strong: '1 logged on 1 day' }, line2: 'Cetirizine HCl · Sep 9 · 1 not given in full' });
    // An unrated dose is counted, never named as not given, and named unconfirmed (CUL-1209).
    expect(
      lineFor(WINDOWS.all, { kind: 'course', courseKey: 'item:unspecified' }, {
        course: { name: 'Medication · no medicine named', days: { fromDay: '2026-09-09', toDay: '2026-09-09' } },
      }),
    ).toMatchObject({ line1: { strong: '1 logged on 1 day' }, line2: 'Medication · no medicine named · Sep 9 · 1 unconfirmed' });
  });

  it('Medication: every medication row "logged", and every course\'s ones not given in full (CUL-1193)', () => {
    // Five medication rows on four days: four doses (a Given, a Partial, a Refused, an
    // unrated) and one medication event whose dose row never landed.
    expect(lineFor(WINDOWS.all, { kind: 'type', type: 'medication' })).toEqual({
      kind: 'count',
      line1: { lead: 'All time · ', strong: '5 logged on 4 days', tail: ' since Sep 1' },
      line2: '2 not given in full · 1 unconfirmed · 12 days with nothing logged',
      doors: [],
    });
    // A window holding only the Given dose names nothing.
    expect(lineFor({ ...WINDOWS.all, isAllTime: false, longName: 'Sep 4', range: { fromDay: '2026-09-04', toDay: '2026-09-04' } }, { kind: 'type', type: 'medication' }))
      .toMatchObject({ line1: { strong: '1 logged on 1 day' }, line2: null });
  });

  it('a dose filter\'s header reads "logged" and names the doses not given in full, with their noun', () => {
    // CUL-1193 ruled "logged" for a dose count, because a vet reads "2 doses" as two given.
    // HV-12's adversarial pass showed why the header needs it too: a dose left unconfirmed
    // in a refused meal carries no not-in-full, so "1 dose" beside a day that names one
    // read as given. With "in all" on the total, "2 logged" no longer collides with it.
    const facts = factsFor(WINDOWS.all.range);
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-06'), { kind: 'course', courseKey: 'reg-pred' })).toEqual([
      { text: '1 logged', tone: 'neutral' },
      { text: '3 in all', tone: 'dayTotal' },
      { text: '1 dose not given in full', tone: 'unfinished' },
    ]);
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-09'), { kind: 'type', type: 'medication' }).map((p) => p.text))
      .toEqual(['2 logged', '3 in all', '1 dose not given in full', '1 dose unconfirmed']);
    // Only under a dose filter: All types never names a dose's chip in the header.
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-06'), { kind: 'all' }).map((p) => p.text).join(' ')).not.toMatch(/not given/);
    // And never the retired noun, on any day of the fixture (the ruled word, CUL-1193).
    for (const f of facts.days.values()) {
      for (const filter of [{ kind: 'type', type: 'medication' } as const, { kind: 'course', courseKey: 'reg-pred' } as const]) {
        expect(dayHeaderOf(f, filter).map((p) => p.text).join(' · ')).not.toMatch(/\d+ doses?(?! not given| unconfirmed)/);
      }
    }
  });

  it('Photographed and With a note: their rows and days, coverage, never a duplicates clause', () => {
    expect(lineFor(WINDOWS.all, { kind: 'photographed' })).toMatchObject({
      line1: { strong: '2 with a photo on 2 days' },
      line2: '12 days with nothing logged',
    });
    expect(lineFor(WINDOWS.all, { kind: 'noted' })).toMatchObject({
      line1: { strong: '2 with a note on 2 days' },
      line2: '12 days with nothing logged',
    });
  });

  it('A month with nothing logged reads "nothing logged", never 0; a filter\'s zero is about the record', () => {
    expect(lineFor(WINDOWS.august, { kind: 'all' })).toMatchObject({ line1: { lead: 'August · ', strong: 'nothing logged' }, line2: null });
    // "no vomits" would say the pet did not vomit on days nobody watched; this says what the
    // record holds (PMD-10), and the coverage clause beside it scopes it.
    expect(lineFor(WINDOWS.august, { kind: 'type', type: 'vomit' })).toMatchObject({ line1: { strong: 'no vomit logged' } });
    expect(lineFor(WINDOWS.last7, { kind: 'type', type: 'cough' })).toMatchObject({
      line1: { strong: 'no cough logged' },
      line2: '4 days with nothing logged',
    });
    expect(lineFor(WINDOWS.last7, { kind: 'course', courseKey: 'reg-pred' }, {
      course: { name: 'Prednisone', days: { fromDay: '2026-09-04', toDay: null } },
    })).toMatchObject({ line1: { strong: 'no dose logged' } });
  });

  it('Today with nothing logged says "yet", as the card below it does; a closed day never does', () => {
    // A day in the fixture with nothing logged, taken as "today".
    const quiet = '2026-09-19';
    const todayOnly: CountLineWindow = { ...WINDOWS.all, longName: 'Today', isAllTime: false, range: { fromDay: quiet, toDay: quiet } };
    expect(lineFor(todayOnly, { kind: 'all' }, { today: quiet })).toMatchObject({ line1: { lead: 'Today · ', strong: 'nothing logged yet' } });
    expect(lineFor(todayOnly, { kind: 'type', type: 'vomit' }, { today: quiet })).toMatchObject({
      line1: { strong: 'no vomit logged yet' },
    });
    // The same single day seen from a later today is closed: no "yet".
    expect(lineFor(todayOnly, { kind: 'all' })).toMatchObject({ line1: { strong: 'nothing logged' } });
  });

  it('a stale read never prints under a new window\'s name: pending until the facts answer it', () => {
    const facts = factsFor(WINDOWS.all.range);
    expect(
      countLineOf({ filter: { kind: 'all' }, filterLabel: 'Not read without a search', search: null, window: WINDOWS.last7, facts, course: null, trialRange: null, today: TODAY, dates: DATES }),
    ).toEqual({ kind: 'pending' });
  });

  it('Search: the word, the window, and that it never counts', () => {
    expect(lineFor(WINDOWS.all, { kind: 'all' }, { search: '  rabbit ' })).toEqual({
      kind: 'search',
      line1: { lead: 'Searching for ', strong: '“rabbit”', tail: ' · All time' },
      line2: 'No count here, because search reads names and notes, not ingredients.',
    });
  });

  // ── CUL-1189's two rulings (spec §3.2, AC 40 / 41: "the count line's copy is HV-7's") ──

  it('an anchored window before the record names where the record starts; coverage counts from the record (CUL-1189 · 1)', () => {
    // The visit is Aug 26, the record starts Sep 1: HV-3 starts the window at the record
    // and hands its first day over. The unlogged count is over the record's days only.
    const visit: CountLineWindow = {
      longName: 'Since the last vet visit', anchorDay: '2026-08-26', isAllTime: false, isTrial: false,
      recordFrom: '2026-09-01', pastPlannedEnd: false, range: { fromDay: '2026-09-01', toDay: TODAY },
    };
    expect(lineFor(visit, { kind: 'all' })).toEqual({
      kind: 'count',
      line1: { lead: 'Since the last vet visit, Aug 26 · record from Sep 1 · ', strong: '22 logged', tail: '' },
      line2: '12 days with nothing logged · 2 possible repeats within a minute',
      doors: [],
    });
  });

  it('a trial past its planned end says so, before the count (CUL-1189 · 2)', () => {
    const past: CountLineWindow = { ...WINDOWS.trial, pastPlannedEnd: true };
    expect(lineFor(past, { kind: 'type', type: 'vomit' })).toMatchObject({
      line1: { lead: 'Since the trial started, Sep 3 · past its planned end · ', strong: '3 vomits on 2 days' },
    });
  });

  it('both at once read in one order: where the record starts, then the planned end', () => {
    const both: CountLineWindow = {
      ...WINDOWS.trial, anchorDay: '2026-08-20', recordFrom: '2026-09-01', pastPlannedEnd: true,
      range: { fromDay: '2026-09-01', toDay: TODAY },
    };
    expect(lineFor(both, { kind: 'all' })).toMatchObject({
      line1: { lead: 'Since the trial started, Aug 20 · record from Sep 1 · past its planned end · ' },
    });
  });

  it('a search names the window with its qualifiers: they describe the window, not a count', () => {
    // The old food searched inside the grace reads as after the planned end, and a search
    // under a bound before the record never seems to cover days nobody logged.
    const past: CountLineWindow = { ...WINDOWS.trial, pastPlannedEnd: true };
    expect(lineFor(past, { kind: 'all' }, { search: 'chicken' })).toMatchObject({
      kind: 'search',
      line1: { tail: ' · Since the trial started, Sep 3 · past its planned end' },
    });
    const early: CountLineWindow = {
      longName: 'Since the last vet visit', anchorDay: '2026-08-26', isAllTime: false, isTrial: false,
      recordFrom: '2026-09-01', pastPlannedEnd: false, range: { fromDay: '2026-09-01', toDay: TODAY },
    };
    expect(lineFor(early, { kind: 'all' }, { search: 'chicken' })).toMatchObject({
      kind: 'search',
      line1: { tail: ' · Since the last vet visit, Aug 26 · record from Sep 1' },
    });
    const both: CountLineWindow = {
      ...WINDOWS.trial, anchorDay: '2026-08-20', recordFrom: '2026-09-01', pastPlannedEnd: true,
      range: { fromDay: '2026-09-01', toDay: TODAY },
    };
    expect(lineFor(both, { kind: 'all' }, { search: 'rabbit' })).toMatchObject({
      kind: 'search',
      line1: { tail: ' · Since the trial started, Aug 20 · record from Sep 1 · past its planned end' },
    });
  });

  it('neither qualifier appears on a window that carries neither', () => {
    for (const w of Object.values(WINDOWS)) {
      const line = lineFor(w, { kind: 'all' });
      const lead = line.kind === 'count' ? line.line1.lead : '';
      expect(lead).not.toMatch(/record from|past its planned end/);
    }
  });

  it('A new account: no count line at all', () => {
    const facts: HistoryFacts = {
      petId: PET, range: WINDOWS.all.range, days: new Map(), firsts: firstDaysOf([], null), duplicates: { total: 0, byType: {} },
    };
    expect(countLineOf({ filter: { kind: 'all' }, filterLabel: 'Not read without a search', search: null, window: WINDOWS.all, facts, course: null, trialRange: null, today: TODAY, dates: DATES }))
      .toEqual({ kind: 'none' });
  });

  it('Outside the trial diet ›: under All types and Meal, only while the trial overlaps the window', () => {
    const trial = { fromDay: '2026-09-03', toDay: TODAY };
    expect(lineFor(WINDOWS.all, { kind: 'all' }, { trialRange: trial })).toMatchObject({
      doors: [{ key: 'outside-trial-diet', label: 'Outside the trial diet ›' }],
    });
    expect(lineFor(WINDOWS.all, { kind: 'type', type: 'meal' }, { trialRange: trial })).toMatchObject({
      doors: [{ key: 'outside-trial-diet' }],
    });
    expect(lineFor(WINDOWS.august, { kind: 'all' }, { trialRange: trial })).toMatchObject({ doors: [] });
    expect(lineFor(WINDOWS.all, { kind: 'type', type: 'weight_check' }, { trialRange: trial })).toMatchObject({ doors: [] });
  });

  it('and under a symptom filter, after the symptom\'s own door (CUL-1264, PM-ruled (a))', () => {
    const trial = { fromDay: '2026-09-03', toDay: TODAY };
    // Jordan's next question after "N vomits on N days since the trial started".
    expect(lineFor(WINDOWS.trial, { kind: 'type', type: 'vomit' }, { trialRange: trial })).toMatchObject({
      doors: [
        { key: 'trial-compare', label: 'The trial so far ›' },
        { key: 'outside-trial-diet', label: 'Outside the trial diet ›' },
      ],
    });
    expect(lineFor(WINDOWS.all, { kind: 'symptoms' }, { trialRange: trial })).toMatchObject({
      doors: [{ key: 'symptom-compare' }, { key: 'outside-trial-diet' }],
    });
    // Only while the trial overlaps the window, and never on a non-symptom filter it did not name.
    expect(lineFor(WINDOWS.august, { kind: 'type', type: 'vomit' }, { trialRange: trial })).toMatchObject({
      doors: [{ key: 'symptom-compare' }],
    });
    expect(lineFor(WINDOWS.trial, { kind: 'type', type: 'vomit' })).toMatchObject({ doors: [{ key: 'trial-compare' }] });
    expect(lineFor(WINDOWS.all, { kind: 'type', type: 'stool_normal' }, { trialRange: trial })).toMatchObject({ doors: [] });
  });
});

// ── AC 4 — same-minute duplicates, by the report's rule ─────────────────────────

describe('AC 4 — duplicates are the report\'s rule, disclosed per filter', () => {
  it('a vomit logged twice, and a meal pair ACROSS MIDNIGHT, are each one duplicate', () => {
    const d = duplicateCountsOf(ROWS, WINDOWS.all.range);
    expect(d).toEqual({ total: 2, byType: { vomit: 1, meal: 1 } });
  });

  it('a pair straddling the window\'s first midnight: the in-window row survives, nothing counts', () => {
    // Today's window starts at midnight; the pair's first half sits in yesterday's slack.
    const today = { fromDay: TODAY, toDay: TODAY };
    expect(duplicateCountsOf(ROWS, today)).toEqual({ total: 0, byType: {} });
  });

  it('the slack decides the pairing: a row just outside the window can anchor a cluster', () => {
    // 23:59:50 (outside), 00:00:40 and 00:01:00 (inside). Anchored on the outside row, the
    // 00:00:40 row pairs with it and the 00:01:00 row stands alone: no in-window duplicate.
    const rows = [
      row('out', '2026-09-20', '23:59:50', 'cough'),
      row('in-1', TODAY, '00:00:40', 'cough'),
      row('in-2', TODAY, '00:01:00', 'cough'),
    ];
    const today = { fromDay: TODAY, toDay: TODAY };
    expect(duplicateCountsOf(rows, today).total).toBe(0);
    // Without the slack row the two in-window coughs would pair: the read must carry it.
    expect(duplicateCountsOf(rows.slice(1), today).total).toBe(1);
  });

  it('discloses per filter: by type, All symptoms; never under Photographed, With a note or Noticed', () => {
    const d = duplicateCountsOf(ROWS, WINDOWS.all.range);
    expect(duplicatesFor(d, { kind: 'all' })).toBe(2);
    expect(duplicatesFor(d, { kind: 'type', type: 'meal' })).toBe(1);
    expect(duplicatesFor(d, { kind: 'type', type: 'cough' })).toBe(0);
    expect(duplicatesFor(d, { kind: 'symptoms' })).toBe(1);
    expect(duplicatesFor(d, { kind: 'course', courseKey: 'reg-pred' })).toBe(0);
    expect(duplicatesFor(d, { kind: 'photographed' })).toBeNull();
    expect(duplicatesFor(d, { kind: 'noted' })).toBeNull();
    expect(duplicatesFor(d, { kind: 'noticed' })).toBeNull();
  });

  it('All symptoms sums only the client\'s symptom types (a normal stool is not one)', () => {
    const rows = [row('s1', '2026-09-02', '09:00:00', 'stool_normal'), row('s2', '2026-09-02', '09:00:20', 'stool_normal')];
    const d = duplicateCountsOf(rows, WINDOWS.all.range);
    expect(d.total).toBe(1);
    expect(duplicatesFor(d, { kind: 'symptoms' })).toBe(0);
    expect(SYMPTOM_TYPES.has('stool_normal')).toBe(false);
  });
});

// ── The day header ──────────────────────────────────────────────────────────────

describe('the day header (rule C)', () => {
  const facts = factsFor(WINDOWS.all.range);

  it('All types: the total, each symptom kind in rose, other entries, meals not finished in grey', () => {
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-03'), { kind: 'all' })).toEqual([
      { text: '3 logged', tone: 'total' },
      { text: '1 cough', tone: 'symptom' },
      { text: '1 meal not finished', tone: 'unfinished' },
    ]);
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-06'), { kind: 'all' })).toEqual([
      { text: '3 logged', tone: 'total' },
      { text: '1 other entry', tone: 'neutral' },
    ]);
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-04'), { kind: 'all' })).toEqual([
      { text: '3 logged', tone: 'total' },
      { text: '2 vomits', tone: 'symptom' },
    ]);
  });

  it('a filter: its count first, then the day\'s total "in all" (never "logged", which read as more rows)', () => {
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-04'), { kind: 'type', type: 'vomit' })).toEqual([
      { text: '2 vomits', tone: 'symptom' },
      { text: '3 in all', tone: 'dayTotal' },
    ]);
    // "Stool" is the formed one: "no stool logged" on a loose-stool day read as none at all.
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-10'), { kind: 'type', type: 'stool_normal' })).toEqual([
      { text: '1 formed stool', tone: 'neutral' },
      { text: '3 in all', tone: 'dayTotal' },
    ]);
    expect(absenceText({ kind: 'type', type: 'stool_normal' })).toBe('no formed stool logged');
    expect(filterNoun({ kind: 'type', type: 'weight_check' }, 3)).toBe('weigh-ins');
    expect(absenceText({ kind: 'photographed' })).toBe('no photo logged');
    expect(absenceText({ kind: 'noted' })).toBe('no note logged');
  });

  it('All symptoms names each kind instead of one sum, then the day\'s total', () => {
    const f = dayFactsOn(facts.days, '2026-09-04');
    const parts = dayHeaderOf(f, { kind: 'symptoms' });
    expect(parts).toEqual([
      { text: '2 vomits', tone: 'symptom' },
      { text: '3 in all', tone: 'dayTotal' },
    ]);
    // The kinds named sum to the filter's one count (R-1): the header never disagrees with it.
    const named = parts.filter((p) => p.tone === 'symptom').reduce((n, p) => n + Number(p.text.split(' ')[0]), 0);
    expect(named).toBe(dayCountFor(f, { kind: 'symptoms' }));
  });

  it('a search shows the date only', () => {
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-04'), { kind: 'all' }, { search: true })).toEqual([]);
  });

  it('a day with nothing logged says only that, under any filter; today says not yet', () => {
    const visitOnly = dayFactsOn(facts.days, '2026-09-07');
    expect(dayHeaderOf(visitOnly, { kind: 'type', type: 'vomit' })).toEqual([{ text: 'nothing logged', tone: 'neutral' }]);
    expect(dayHeaderOf(visitOnly, { kind: 'all' }, { isToday: true })).toEqual([{ text: 'nothing logged yet', tone: 'neutral' }]);
  });

  it('a day whose only content is a visit shows the date alone: no claim the strip and coverage would contradict', () => {
    // "nothing logged" contradicted the visit under it; "nothing else logged" called the
    // visit a log, which the strip and the coverage clause (a visit is no event) do not
    // (HV-12's adversarial pass). The card's items speak for the day.
    const visitOnly = dayFactsOn(facts.days, '2026-09-07');
    expect(dayHeaderOf(visitOnly, { kind: 'all' }, { hasItems: true })).toEqual([]);
    expect(dayHeaderOf(visitOnly, { kind: 'all' }, { hasItems: true, isToday: true })).toEqual([]);
    // A logged day's header is the same with or without an item.
    const logged = dayFactsOn(facts.days, '2026-09-04');
    expect(dayHeaderOf(logged, { kind: 'all' }, { hasItems: true })).toEqual(dayHeaderOf(logged, { kind: 'all' }));
  });

  it('under Meal the meals not finished stay: a refusal never reads as routine (§1, H-2)', () => {
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-03'), { kind: 'type', type: 'meal' })).toEqual([
      // One meal and one treat: named apart, so the number over the rows is the rows'
      // (CUL-1243, PM-ruled (a)); "not finished" still counts the meal alone (H-2).
      { text: '1 meal', tone: 'neutral' },
      { text: '1 treat', tone: 'neutral' },
      { text: '3 in all', tone: 'dayTotal' },
      { text: '1 meal not finished', tone: 'unfinished' },
    ]);
    // Only under Meal: a vomit filter's header does not carry the intake word.
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-03'), { kind: 'type', type: 'cough' })).toEqual([
      { text: '1 cough', tone: 'symptom' },
      { text: '3 in all', tone: 'dayTotal' },
    ]);
  });
});

// ── AC 10 + AC 11 — gap lines and date-only items ───────────────────────────────

describe('AC 10 / AC 11 — the list\'s sections', () => {
  const facts = factsFor(WINDOWS.all.range);
  const visits: HistoryVisitRow[] = [
    { id: 'visit-1', petId: PET, visitedAt: '2026-09-07', sortMs: 0, reason: 'Recheck', where: 'Riverside' },
  ];
  const bowls: BoundaryMarker[] = [
    { id: 'bowl-1:start', kind: 'started', date: '2026-09-06', sortMs: 0, foodLabel: 'Royal Canin · SO' },
  ];
  const courses = deriveMedicationCourses({ regimens: REGIMENS, doses: [] })
    .map((c) => historyCourseOf(c, c.drugName ?? 'Medication'));
  const items = dateOnlyItemsOf({ visits, courses, bowls, range: WINDOWS.all.range });
  const itemDays = new Set(items.keys());
  const sections = (filter: HistoryFilter, span: DayRange = WINDOWS.all.range, course = null as null | { fromDay: string | null; toDay: string | null }) =>
    listSectionsOf({ span, facts, filter, course, itemDays, today: TODAY });

  it('date-only items: the visit, the regimen\'s start, the bowl, each on its own day, in order', () => {
    expect([...items.entries()]).toEqual([
      ['2026-09-04', [{ kind: 'course-start', day: '2026-09-04', courseKey: 'reg-pred', name: 'Prednisone' }]],
      ['2026-09-06', [{ kind: 'bowl', day: '2026-09-06', id: 'bowl-1:start', change: 'started', foodLabel: 'Royal Canin · SO', toFoodLabel: null }]],
      ['2026-09-07', [{ kind: 'visit', day: '2026-09-07', id: 'visit-1', reason: 'Recheck', where: 'Riverside' }]],
    ]);
  });

  it('before the record (CUL-1242): only the days strictly before its first day, newest first', () => {
    // The record's first day is the visit's: its own card holds it, so only the earlier days
    // are the list's foot, the Aug 1 regimen start no window holds included.
    expect(preRecordItemsOf({ visits, courses, bowls, recordStart: '2026-09-07', today: TODAY }).map((d) => d.day)).toEqual([
      '2026-09-06',
      '2026-09-04',
      '2026-08-01',
    ]);
    expect(preRecordItemsOf({ visits, courses, bowls, recordStart: '2026-09-04', today: TODAY }).map((d) => d.day)).toEqual([
      '2026-08-01',
    ]);
    expect(items.has('2026-08-01')).toBe(false);
  });

  it('before the record, with nothing logged yet: every item up to today, never one after it', () => {
    const later: HistoryVisitRow = { id: 'visit-next', petId: PET, visitedAt: '2099-01-02', sortMs: 0, reason: null, where: '' };
    const all = preRecordItemsOf({ visits: [...visits, later], courses, bowls, recordStart: null, today: TODAY });
    expect(all.map((d) => d.day)).toEqual(['2026-09-07', '2026-09-06', '2026-09-04', '2026-08-01']);
    expect(all[0].items).toEqual([{ kind: 'visit', day: '2026-09-07', id: 'visit-1', reason: 'Recheck', where: 'Riverside' }]);
  });

  it('All types: cards for logged or item days, runs of nothing logged, today\'s own card', () => {
    const expected: HistorySection[] = [
      { kind: 'day', day: TODAY },
      { kind: 'day', day: '2026-09-20' },
      { kind: 'unlogged', fromDay: '2026-09-16', toDay: '2026-09-19', days: 4 },
      { kind: 'day', day: '2026-09-15' },
      { kind: 'unlogged', fromDay: '2026-09-13', toDay: '2026-09-14', days: 2 },
      // A look-only day is a card drawing its look, never "nothing logged" (CUL-1244, PM-ruled
      // (b)), though coverage still counts it unlogged (R-1).
      { kind: 'day', day: '2026-09-12' },
      { kind: 'unlogged', fromDay: '2026-09-11', toDay: '2026-09-11', days: 1 },
      { kind: 'day', day: '2026-09-10' },
      { kind: 'day', day: '2026-09-09' },
      { kind: 'unlogged', fromDay: '2026-09-08', toDay: '2026-09-08', days: 1 },
      // A visit-only day is a day (§3.5), though coverage still counts it unlogged.
      { kind: 'day', day: '2026-09-07' },
      { kind: 'day', day: '2026-09-06' },
      { kind: 'day', day: '2026-09-05' },
      { kind: 'day', day: '2026-09-04' },
      { kind: 'day', day: '2026-09-03' },
      { kind: 'unlogged', fromDay: '2026-09-02', toDay: '2026-09-02', days: 1 },
      { kind: 'day', day: '2026-09-01' },
    ];
    expect(sections({ kind: 'all' })).toEqual(expected);
  });

  it('today with nothing logged yet keeps its own card and never joins yesterday\'s gap', () => {
    const quiet = factsFor(WINDOWS.all.range, ROWS.filter((r) => r.id !== 'm-0921' && r.id !== 'v-0921' && r.id !== 'm-0920'));
    const out = listSectionsOf({ span: WINDOWS.last7.range, facts: quiet, filter: { kind: 'all' }, course: null, itemDays: new Set(), today: TODAY });
    expect(out.slice(0, 2)).toEqual([
      { kind: 'today-open', day: TODAY },
      { kind: 'unlogged', fromDay: '2026-09-16', toDay: '2026-09-20', days: 5 },
    ]);
  });

  it('a filter: no-match runs span only closed, logged days, split at an unlogged day; never today', () => {
    const out = sections({ kind: 'type', type: 'cough' });
    expect(out).toEqual([
      // Today is logged but not a cough, and open: nothing, not a gap.
      { kind: 'no-match', fromDay: '2026-09-20', toDay: '2026-09-20', days: 1 },
      { kind: 'unlogged', fromDay: '2026-09-16', toDay: '2026-09-19', days: 4 },
      { kind: 'no-match', fromDay: '2026-09-15', toDay: '2026-09-15', days: 1 },
      { kind: 'unlogged', fromDay: '2026-09-11', toDay: '2026-09-14', days: 4 },
      { kind: 'no-match', fromDay: '2026-09-09', toDay: '2026-09-10', days: 2 },
      { kind: 'unlogged', fromDay: '2026-09-08', toDay: '2026-09-08', days: 1 },
      // The visit-only day keeps its item and names no absence: nothing was logged that day.
      { kind: 'items-only', day: '2026-09-07', statesAbsence: false },
      // The bowl's day was logged, so its line may say "no cough logged".
      { kind: 'items-only', day: '2026-09-06', statesAbsence: true },
      { kind: 'unlogged', fromDay: '2026-09-05', toDay: '2026-09-05', days: 1 },
      { kind: 'items-only', day: '2026-09-04', statesAbsence: true },
      // The first cough: nothing before it, not even the record's first day.
      { kind: 'day', day: '2026-09-03' },
    ]);
  });

  it('never claims an absence before the type\'s first row, and keeps the items there (AC 11)', () => {
    const out = sections({ kind: 'type', type: 'weight_check' });
    const gaps = out.filter((s) => s.kind === 'unlogged' || s.kind === 'no-match');
    expect(gaps.every((s) => 'fromDay' in s && s.fromDay >= '2026-09-10')).toBe(true);
    // The drug start, the bowl and the visit all predate the first weigh-in: all three stay,
    // none with an absence beside it.
    expect(out.filter((s) => s.kind === 'items-only')).toEqual([
      { kind: 'items-only', day: '2026-09-07', statesAbsence: false },
      { kind: 'items-only', day: '2026-09-06', statesAbsence: false },
      { kind: 'items-only', day: '2026-09-04', statesAbsence: false },
    ]);
  });

  it('a date-only item before the record\'s first day is still drawn, and nothing is claimed there', () => {
    const early = new Set([...itemDays, '2026-08-28']);
    const out = listSectionsOf({
      span: { fromDay: '2026-08-25', toDay: TODAY }, facts, filter: { kind: 'all' }, course: null, itemDays: early, today: TODAY,
    });
    expect(out[out.length - 1]).toEqual({ kind: 'day', day: '2026-08-28' });
    expect(out.filter((s) => s.kind === 'unlogged').every((s) => 'fromDay' in s && s.fromDay >= '2026-09-01')).toBe(true);
  });

  it('a day after today is never claimed; a row on it still shows', () => {
    const future = factsFor({ fromDay: '2026-09-01', toDay: '2026-09-30' }, [...ROWS, row('late', '2026-09-25', '09:00', 'meal')]);
    const out = listSectionsOf({
      span: { fromDay: '2026-09-15', toDay: '2026-09-30' }, facts: future, filter: { kind: 'all' }, course: null, itemDays: new Set(), today: TODAY,
    });
    expect(out).toEqual([
      { kind: 'day', day: '2026-09-25' },
      { kind: 'day', day: TODAY },
      { kind: 'day', day: '2026-09-20' },
      { kind: 'unlogged', fromDay: '2026-09-16', toDay: '2026-09-19', days: 4 },
      { kind: 'day', day: '2026-09-15' },
    ]);
  });

  it('a course filter whose course has not loaded shows its rows and claims nothing', () => {
    const out = listSectionsOf({
      span: WINDOWS.all.range, facts, filter: { kind: 'course', courseKey: 'reg-pred' }, course: null, itemDays, today: TODAY,
    });
    expect(out).toEqual([
      { kind: 'items-only', day: '2026-09-07', statesAbsence: false },
      { kind: 'day', day: '2026-09-06' },
      { kind: 'day', day: '2026-09-04' },
    ]);
  });

  it('a course: starts at the course\'s start and ends with the course', () => {
    const out = listSectionsOf({
      span: WINDOWS.all.range, facts, filter: { kind: 'course', courseKey: 'reg-pred' },
      course: { fromDay: '2026-09-04', toDay: '2026-09-09' }, itemDays, today: TODAY,
    });
    expect(out).toEqual([
      { kind: 'no-match', fromDay: '2026-09-09', toDay: '2026-09-09', days: 1 },
      { kind: 'unlogged', fromDay: '2026-09-08', toDay: '2026-09-08', days: 1 },
      { kind: 'items-only', day: '2026-09-07', statesAbsence: false },
      { kind: 'day', day: '2026-09-06' },
      { kind: 'unlogged', fromDay: '2026-09-05', toDay: '2026-09-05', days: 1 },
      { kind: 'day', day: '2026-09-04' },
    ]);
  });

  it('today\'s date-only item stays under a filter, with no absence beside it', () => {
    const todayItems = new Set([TODAY]);
    const out = listSectionsOf({
      span: { fromDay: TODAY, toDay: TODAY }, facts, filter: { kind: 'type', type: 'cough' }, course: null, itemDays: todayItems, today: TODAY,
    });
    expect(out).toEqual([{ kind: 'items-only', day: TODAY, statesAbsence: false }]);
  });

  it('Noticed: the days with a look and the item lines; never a gap line, never a miss', () => {
    expect(sections({ kind: 'noticed' })).toEqual([
      { kind: 'day', day: '2026-09-12' },
      { kind: 'items-only', day: '2026-09-07', statesAbsence: false },
      { kind: 'items-only', day: '2026-09-06', statesAbsence: false },
      { kind: 'day', day: '2026-09-05' },
      { kind: 'items-only', day: '2026-09-04', statesAbsence: false },
    ]);
  });

  it('a search lists its matched days and nothing else', () => {
    const out = listSectionsOf({
      span: WINDOWS.all.range, facts, filter: { kind: 'all' }, course: null, itemDays, today: TODAY,
      searchDays: ['2026-09-03', '2026-09-15', '2026-09-03', '2026-08-01'],
    });
    expect(out).toEqual([{ kind: 'day', day: '2026-09-15' }, { kind: 'day', day: '2026-09-03' }]);
  });

  it('only the loaded span is laid out: a page\'s span, not the window', () => {
    const out = sections({ kind: 'all' }, { fromDay: '2026-09-15', toDay: TODAY });
    expect(out.map((s) => s.kind)).toEqual(['day', 'day', 'unlogged', 'day']);
  });

  it('a filter with no row ever lays out nothing (the screen\'s empty state)', () => {
    expect(sections({ kind: 'type', type: 'sneeze' })).toEqual([]);
  });

  it('gap lines say what the record holds, the date first, a day with its weekday, a run with its range', () => {
    const vomit: HistoryFilter = { kind: 'type', type: 'vomit' };
    expect(gapLineText({ kind: 'unlogged', fromDay: '2026-09-20', toDay: '2026-09-20', days: 1 }, vomit, DATES)).toBe('Day, Sep 20 · nothing logged');
    expect(gapLineText({ kind: 'unlogged', fromDay: '2026-09-13', toDay: '2026-09-16', days: 4 }, vomit, DATES)).toBe('Sep 13 – 16 · nothing logged');
    expect(gapLineText({ kind: 'no-match', fromDay: '2026-09-18', toDay: '2026-09-19', days: 2 }, vomit, DATES)).toBe('Sep 18 – 19 · no vomit logged');
    expect(gapLineText({ kind: 'no-match', fromDay: '2026-09-18', toDay: '2026-09-18', days: 1 }, { kind: 'course', courseKey: 'reg-pred' }, DATES, 'Prednisone'))
      .toBe('Day, Sep 18 · no Prednisone dose logged');
    expect(gapLineText({ kind: 'no-match', fromDay: '2026-09-18', toDay: '2026-09-19', days: 2 }, { kind: 'noticed' }, DATES)).toBeNull();
    expect(gapLineText({ kind: 'day', day: '2026-09-18' }, vomit, DATES)).toBeNull();
    expect(absenceText({ kind: 'noticed' })).toBeNull();
  });

  it('a record with no events lays out nothing (the new-account state)', () => {
    const empty: HistoryFacts = { petId: PET, range: WINDOWS.all.range, days: new Map(), firsts: firstDaysOf([], null), duplicates: { total: 0, byType: {} } };
    expect(listSectionsOf({ span: WINDOWS.all.range, facts: empty, filter: { kind: 'all' }, course: null, itemDays, today: TODAY })).toEqual([]);
  });
});

// ── CUL-1243 — under Meal, meals and treats are named apart ─────────────────────

describe('CUL-1243 (PM-ruled (a)) — Meal names meals and treats apart, in the header and the count line', () => {
  const MEAL: HistoryFilter = { kind: 'type', type: 'meal' };
  // Round 5's own Jun 18 (the pm-feature-review walk): two meals rated Some, eight treats.
  const jun18 = [
    meal('a', '2026-09-18', '08:00', 'kibble', 'some'),
    meal('b', '2026-09-18', '18:00', 'kibble', 'some'),
    ...Array.from({ length: 8 }, (_, i) => meal(`t${i}`, '2026-09-18', `${10 + i}:00`, 'cookie', null, 'treat')),
  ];
  const range: DayRange = { fromDay: '2026-09-18', toDay: '2026-09-18' };
  const facts = (rows: readonly PopulationRow[]): HistoryFacts => ({
    petId: PET,
    range,
    days: buildDayFacts({ rows, lookDays: [], range, freeFedSpans: [], regimens: [] }),
    firsts: firstsFrom(rows, []),
    duplicates: { total: 0, byType: {} },
  });
  const window: CountLineWindow = { longName: 'Sep 18', anchorDay: null, isAllTime: false, isTrial: false, recordFrom: null, pastPlannedEnd: false, range };
  const strongOf = (rows: readonly PopulationRow[]): string => {
    const line = countLineOf({ filter: MEAL, filterLabel: 'Not read without a search', search: null, window, facts: facts(rows), course: null, trialRange: null, today: TODAY, dates: DATES });
    return line.kind === 'count' ? line.line1.strong : '';
  };

  it('the day header: "2 meals · 8 treats · 10 in all · 2 meals not finished", every number the rows\'', () => {
    const f = dayFactsOn(facts(jun18).days, '2026-09-18');
    expect(f.treats).toBe(8);
    expect(dayHeaderOf(f, MEAL).map((p) => p.text)).toEqual(['2 meals', '8 treats', '10 in all', '2 meals not finished']);
    // Never "10 meals" over two meals and eight treats.
    expect(dayHeaderOf(f, MEAL).some((p) => p.text === '10 meals')).toBe(false);
  });

  it('the count line names the two kinds and their days', () => {
    expect(strongOf(jun18)).toBe('2 meals and 8 treats on 1 day');
    expect(strongOf(jun18.filter((r) => r.foodType !== 'treat'))).toBe('2 meals on 1 day');
    expect(strongOf(jun18.filter((r) => r.foodType === 'treat'))).toBe('8 treats on 1 day');
  });

  it('a treat-only day says treats, and "not finished" never counts a treat (H-2)', () => {
    const treats = [meal('t', '2026-09-18', '09:00', 'cookie', 'refused', 'treat')];
    expect(dayHeaderOf(dayFactsOn(facts(treats).days, '2026-09-18'), MEAL).map((p) => p.text)).toEqual(['1 treat', '1 in all']);
  });

  it('a meal with no food, or a food typed other, is a meal: the row says Meal (`mealRowLabel`)', () => {
    const rows = [meal('x', '2026-09-18', '09:00', 'kibble', null, 'other'), row('y', '2026-09-18', '10:00', 'meal')];
    expect(dayHeaderOf(dayFactsOn(facts(rows).days, '2026-09-18'), MEAL)[0].text).toBe('2 meals');
  });

  it('only Meal splits: All types and other filters keep their words', () => {
    const f = dayFactsOn(facts(jun18).days, '2026-09-18');
    expect(dayHeaderOf(f, { kind: 'all' })[0].text).toBe('10 logged');
    expect(dayHeaderOf(f, { kind: 'photographed' })[0].text).toBe('no photo logged');
  });

  it('mealSplitParts: zeros drop, singulars read singular, grouping holds', () => {
    expect(mealSplitParts(0, 0)).toEqual([]);
    expect(mealSplitParts(1, 0)).toEqual(['1 meal']);
    expect(mealSplitParts(1, 1)).toEqual(['1 treat']);
    expect(mealSplitParts(1095, 1)).toEqual(['1,094 meals', '1 treat']);
  });
});

// ── CUL-1244 — an answered look is drawn under All types, never counted ──────────

describe('CUL-1244 (PM-ruled (b)) — a look-only day is a card whose header is the date alone', () => {
  const facts = factsFor(WINDOWS.all.range);

  it('the look-only day\'s header drops "nothing logged", today included', () => {
    const lookOnly = dayFactsOn(facts.days, '2026-09-12');
    expect(lookOnly.looked).toBe(true);
    expect(lookOnly.total).toBe(0);
    expect(dayHeaderOf(lookOnly, { kind: 'all' })).toEqual([]);
    expect(dayHeaderOf(lookOnly, { kind: 'all' }, { isToday: true })).toEqual([]);
    // A day with nothing at all still says so.
    expect(dayHeaderOf(dayFactsOn(facts.days, '2026-09-13'), { kind: 'all' })).toEqual([{ text: 'nothing logged', tone: 'neutral' }]);
  });

  it('a look is never counted: coverage still calls the look-only days unlogged (R-1)', () => {
    const unlogged = unloggedDaysOf({ days: facts.days, range: WINDOWS.all.range, recordStartDay: '2026-09-01', today: TODAY });
    expect(unlogged).toContain('2026-09-12');
    expect(unlogged).toContain('2026-09-05');
    expect(windowTotalOf(facts.days, { kind: 'all' })?.count).toBe(ROWS.length);
  });

  it('under a filter a look-only day is still held by the gap lines, never a card (looks show under All types only)', () => {
    const out = listSectionsOf({ span: WINDOWS.all.range, facts, filter: { kind: 'type', type: 'cough' }, course: null, itemDays: new Set(), today: TODAY });
    expect(out.some((s) => s.kind === 'day' && s.day === '2026-09-12')).toBe(false);
  });

  it('today with only a look is a card under All types, not today\'s open line', () => {
    const quiet = buildDayFacts({
      rows: ROWS.filter((r) => r.id !== 'm-0921' && r.id !== 'v-0921'),
      lookDays: [TODAY],
      range: WINDOWS.all.range,
      freeFedSpans: FREE_FED,
      regimens: REGIMENS,
    });
    const out = listSectionsOf({
      span: WINDOWS.last7.range,
      facts: { ...facts, days: quiet },
      filter: { kind: 'all' },
      course: null,
      itemDays: new Set(),
      today: TODAY,
    });
    expect(out[0]).toEqual({ kind: 'day', day: TODAY });
    expect(dayHeaderOf(dayFactsOn(quiet, TODAY), { kind: 'all' }, { isToday: true })).toEqual([]);
  });
});

describe('CUL-1244 — the week strip agrees with the list about a look-only day', () => {
  const facts = factsFor(WINDOWS.all.range);
  const strip = (filter: HistoryFilter): StripWindow => ({
    fromDay: WINDOWS.all.range.fromDay,
    toDay: WINDOWS.all.range.toDay,
    recordStart: facts.firsts.record,
    petName: 'Nyx',
    courseName: null,
    claimsFrom: claimsFromOf(facts.firsts, filter, null),
  });

  it('under All types its cell is a door to the card, and still says what coverage says (nothing logged)', () => {
    const lookOnly = dayFactsOn(facts.days, '2026-09-12');
    const all: HistoryFilter = { kind: 'all' };
    const sections = listSectionsOf({ span: WINDOWS.all.range, facts, filter: all, course: null, itemDays: new Set(), today: TODAY });
    expect(sections).toContainEqual({ kind: 'day', day: '2026-09-12' });
    const mark = stripMarkOf(lookOnly, all, strip(all), TODAY);
    expect(mark.tappable).toBe(true);
    expect(mark.label).toContain('nothing logged');
  });

  it('a look-only TODAY under All types is a door too, where the open day otherwise is not one before the claims', () => {
    const today = { ...dayFactsOn(facts.days, TODAY), total: 0, byType: {}, looked: true };
    const all: HistoryFilter = { kind: 'all' };
    const early: StripWindow = { ...strip(all), claimsFrom: null };
    expect(stripMarkOf(today, all, early, TODAY).tappable).toBe(true);
    expect(stripMarkOf({ ...today, looked: false }, all, early, TODAY).tappable).toBe(false);
  });
});
