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
import { dayOfInstant } from './historyDays';
import type { HistoryRow } from './historyQueries';
import { recordDay } from './recordDates';
import type { WeightReading } from './weight';
import { compareWeighIns } from './weightStory';
import { kgToLbs, kgToLbsNum } from './weightUnits';

/** One reading, however its instants are spelled (C-40), and only with the number it held. */
function readingKey(occurredAt: string, createdAt: string | undefined, kg: number): string {
  return `${Date.parse(occurredAt)}|${createdAt === undefined ? '' : Date.parse(createdAt)}|${kg}`;
}

/** '0.1 lb less than on Sep 16', 'Same as on Sep 16', '0.2 lb more than the one before'. */
export function weighInDifference(now: WeightReading, before: WeightReading, today: string): string | null {
  const day = dayOfInstant(before.occurredAt);
  if (day === null) return null;
  // Two on one day: the date would name both.
  const date = recordDay(day, today);
  if (date === null) return null;
  const than = day === dayOfInstant(now.occurredAt) ? 'the one before' : `on ${date}`;
  const tenths = Math.round((kgToLbsNum(now.weightKg) - kgToLbsNum(before.weightKg)) * 10);
  if (tenths === 0) return `Same as ${than}`;
  return `${(Math.abs(tenths) / 10).toFixed(1)} lb ${tenths < 0 ? 'less' : 'more'} than ${than}`;
}

/** Each weigh-in's difference, by reading. The first has none. */
function differencesOf(weighIns: readonly WeightReading[], today: string): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  const sorted = [...weighIns].sort(compareWeighIns);
  sorted.forEach((now, i) => {
    const text = i === 0 ? null : weighInDifference(now, sorted[i - 1], today);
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
  /** The Weight view: only there are the weigh-ins next to each other. */
  differences: boolean;
  today: string;
}): Map<string, DayNode[]> {
  const { nodes, rows, weighIns, today } = input;
  const differences = input.differences ? differencesOf(weighIns, today) : null;
  const out = new Map<string, DayNode[]>();
  for (const [day, list] of nodes) {
    const weighed = new Map<string, HistoryRow>();
    for (const r of rows.get(day) ?? []) if (r.event_type === 'weight_check') weighed.set(r.id, r);
    out.set(
      day,
      weighed.size === 0
        ? list
        : list.map((node) => {
            const row = node.kind === 'event' ? weighed.get(node.id) : undefined;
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
