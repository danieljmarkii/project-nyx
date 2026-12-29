// How far each weigh-in is from the one before it, on Record's rows (CUL-3353;
// docs/nyx-weight-log-requirements.md §3, LT-4; docs/nyx-record-requirements.md §3). Pure.
//
// CLINICAL GUARDRAIL. A row says two facts, how much and since when, and stops: no percent, no
// arrow, no colour, no word on whether a change is wanted. A gain and a loss are one sentence
// with one word changed. When a drop needs saying louder than that, the Signal says it (LT-8).
//
// THE DIFFERENCE IS BETWEEN THE NUMBERS ON SCREEN: each weight is rounded to the tenth of a pound
// its own row shows, then subtracted, so 8.1 under 8.2 is always 0.1.
//
// WHICH WEIGH-INS. `getWeightHistory`'s: the ones the chart draws. One replaced within its minute
// (CUL-3380) keeps its row and says nothing, and no other row is measured from it. A weight typed
// at setup is not a weigh-in, so nothing here takes one.

import type { DayNode } from './dayNodes';
import { dayOfInstant, type PopulationRow } from './historyDays';
import type { HistoryRow } from './historyQueries';
import { recordDay } from './recordDates';
import type { WeightReading } from './weight';
import { formatTime } from './utils';
import { SAME_WEIGH_IN_MS, compareWeighIns } from './weightStory';
import { kgToLbs, kgToLbsNum } from './weightUnits';

/** One reading, however its instants are spelled (C-40), and only with the number it held. */
function readingKey(occurredAt: string, createdAt: string | undefined, kg: number): string {
  return `${Date.parse(occurredAt)}|${createdAt === undefined ? '' : Date.parse(createdAt)}|${kg}`;
}

/** '0.1 lb less than on Sep 16', 'Same as on Sep 16', '0.2 lb more than the one before'.
 *  `rowBetween`: another row stands between the two, so 'the one before' would point at it and
 *  the time is named instead. */
export function weighInDifference(now: WeightReading, before: WeightReading, today: string, rowBetween = false): string | null {
  const day = dayOfInstant(before.occurredAt);
  if (day === null) return null;
  const date = recordDay(day, today);
  if (date === null) return null;
  // Two on one day: the date would name both.
  const sameDay = day === dayOfInstant(now.occurredAt);
  const than = !sameDay ? `on ${date}` : rowBetween ? `at ${formatTime(new Date(before.occurredAt))}` : 'the one before';
  const tenths = Math.round((kgToLbsNum(now.weightKg) - kgToLbsNum(before.weightKg)) * 10);
  if (tenths === 0) return `Same as ${than}`;
  return `${(Math.abs(tenths) / 10).toFixed(1)} lb ${tenths < 0 ? 'less' : 'more'} than ${than}`;
}

/**
 * Each weigh-in's difference, by reading. The first has none.
 *
 * `rows` are the weigh-ins loaded so far; `entries` is every entry in the record. A weigh-in whose
 * number has not reached this phone may be the correction of one beside it, so a reading is
 * measured only when everything under a minute from it is loaded with its number.
 */
function differencesOf(weighIns: readonly WeightReading[], rows: readonly HistoryRow[], entries: readonly PopulationRow[], today: string): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  const valued = new Set(rows.flatMap((r) => (r.weight_kg == null ? [] : [r.id])));
  const entered = entries.flatMap((e) => (e.eventType === 'weight_check' ? [{ id: e.id, ms: Date.parse(e.occurredAt) }] : []));
  const unsure = (w: WeightReading) => {
    const beside = entered.filter((e) => Math.abs(e.ms - Date.parse(w.occurredAt)) < SAME_WEIGH_IN_MS);
    return beside.length > 1 && beside.some((e) => !valued.has(e.id));
  };
  const rowBetween = (a: WeightReading, b: WeightReading) =>
    rows.some((r) => {
      const row = { occurredAt: r.occurred_at, createdAt: r.created_at };
      return compareWeighIns(a, row) < 0 && compareWeighIns(row, b) < 0;
    });
  const sorted = [...weighIns].sort(compareWeighIns);
  sorted.forEach((now, i) => {
    const before = sorted[i - 1];
    if (before === undefined || unsure(now) || unsure(before)) return;
    const text = weighInDifference(now, before, today, rowBetween(before, now));
    if (text !== null) out.set(readingKey(now.occurredAt, now.createdAt, now.weightKg), text);
  });
  return out;
}

/**
 * The days' nodes with Record's words on their weigh-ins: the value in *lb*, the unit the chart
 * above uses (LT-9), and in the Weight view the difference. It goes on the row's second line
 * (`carries`), so it is part of the one button and of what VoiceOver reads for it.
 */
export function withWeighInWords(input: {
  nodes: ReadonlyMap<string, DayNode[]>;
  rows: ReadonlyMap<string, readonly HistoryRow[]>;
  weighIns: readonly WeightReading[];
  entries: readonly PopulationRow[];
  /** The Weight view: only there are the weigh-ins next to each other. */
  differences: boolean;
  today: string;
}): Map<string, DayNode[]> {
  const { nodes, rows, weighIns, today } = input;
  const weighed = [...rows.values()].flat().filter((r) => r.event_type === 'weight_check');
  const differences = input.differences ? differencesOf(weighIns, weighed, input.entries, today) : null;
  const out = new Map<string, DayNode[]>();
  for (const [day, list] of nodes) {
    const byId = new Map((rows.get(day) ?? []).filter((r) => r.event_type === 'weight_check').map((r) => [r.id, r]));
    out.set(
      day,
      byId.size === 0
        ? list
        : list.map((node) => {
            const row = node.kind === 'event' ? byId.get(node.id) : undefined;
            if (node.kind !== 'event' || row === undefined || row.weight_kg == null) return node;
            const difference = differences?.get(readingKey(row.occurred_at, row.created_at, row.weight_kg)) ?? null;
            return { ...node, detail: `${kgToLbs(row.weight_kg)} lb`, carries: difference };
          }),
    );
  }
  return out;
}

/** The weight typed at setup as the empty view says it, or null when there is none to say: 0 is
 *  what the edit form can still store for "not known" (CUL-765). */
export function setupWeightText(kg: number | null | undefined): string | null {
  return kg != null && kg > 0 ? kgToLbs(kg) : null;
}
