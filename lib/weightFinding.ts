// The words of a stored weight warning on Home's row and Record's strip (EN-8, CUL-1414;
// docs/nyx-weight-lane-requirements.md §6.1, W3 on CUL-1390: pounds, no percentage).
//
// Pure, and composed from the finding's fields, the ones the server's sentence is composed from
// (`templateWeightLoss` in generate-signal/phrasing.ts), so the row never says a number the
// sentence does not. `signalHomeLine.test.ts` renders that template and compares.
//
// NOTHING HERE IS ASSUMED PRESENT. The finding is read back from a cache, and one stored before a
// field existed lacks it. A part that cannot be read is left out; the claim and the ask never are.

import type { WeightLossFinding, WeightReadingPoint } from './signal';
import { kgToLbsNum } from './weightUnits';

/** The claim when the two readings cannot both be named. */
export const WEIGHT_DROP_UNREAD = 'A drop in weight between two weigh-ins';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SOURCE_WORDS: Record<string, string> = { clinic: 'at the vet', home_scale: 'on a home scale' };

interface Day {
  year: string;
  text: string;
}

function dayOf(key: unknown): Day | null {
  const m = typeof key === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(key) : null;
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? { year: m[1], text: `${month} ${Number(m[3])}` } : null;
}

function poundsOf(p: WeightReadingPoint | null | undefined): string | null {
  const kg = p?.kg;
  return typeof kg === 'number' && Number.isFinite(kg) && kg > 0 ? kgToLbsNum(kg).toFixed(1) : null;
}

function sourceOf(p: WeightReadingPoint | null | undefined): string | null {
  const s = p?.source;
  return typeof s === 'string' && Object.prototype.hasOwnProperty.call(SOURCE_WORDS, s) ? SOURCE_WORDS[s] : null;
}

/** A day as the row prints it: with its year only where the days it stands beside differ in theirs. */
function dayWords(finding: WeightLossFinding): (key: unknown) => string | null {
  const days = [finding.latestDay, finding.highBeforeDay, finding.latestEnteredDay, finding.highBeforeEnteredDay]
    .map(dayOf)
    .filter((d): d is Day => d !== null);
  const years = new Set(days.map((d) => d.year)).size > 1;
  return (key) => {
    const d = dayOf(key);
    return d === null ? null : years ? `${d.text}, ${d.year}` : d.text;
  };
}

/** "Weighed 8.1 lb on Nov 14, down from 9.7 lb on Jun 15". */
export function weightHeadline(finding: WeightLossFinding): string {
  const latest = poundsOf(finding.latest);
  const high = poundsOf(finding.highBefore);
  // Two values that print the same, or the wrong way round, would deny the drop the engine found.
  if (latest === null || high === null || Number(high) <= Number(latest)) return WEIGHT_DROP_UNREAD;
  const day = dayWords(finding);
  const on = (key: unknown) => {
    const d = day(key);
    return d === null ? '' : ` on ${d}`;
  };
  return `Weighed ${latest} lb${on(finding.latestDay)}, down from ${high} lb${on(finding.highBeforeDay)}`;
}

/**
 * Where each reading was taken, which one is a single reading, when one was typed in long after
 * its date, and, while the latest stands alone, the request for another weigh-in. That request
 * sits beside the vet ask and never makes it wait: it says nothing about checking first. The
 * readings are "the latest" and "the earlier one": the headline already printed their days.
 */
export function weightDetail(finding: WeightLossFinding): string | null {
  const day = dayWords(finding);
  const latestSource = sourceOf(finding.latest);
  const highSource = sourceOf(finding.highBefore);
  const out: string[] = [];

  if (latestSource !== null && latestSource === highSource) {
    out.push(`Both ${latestSource}`);
  } else {
    const each = [
      latestSource === null ? null : `the latest ${latestSource}`,
      highSource === null ? null : `the earlier one ${highSource}`,
    ].filter((s): s is string => s !== null);
    if (each.length > 0) out.push(capitalize(each.join(', ')));
  }

  const highNotes = [
    finding.highBefore?.confirmed === false ? 'a single reading' : null,
    enteredWords(day(finding.highBeforeEnteredDay)),
  ].filter((s): s is string => s !== null);
  if (highNotes.length > 0) out.push(`The earlier one was ${highNotes.join(', ')}`);

  const latestEntered = enteredWords(day(finding.latestEnteredDay));
  if (latestEntered !== null) out.push(`The latest was ${latestEntered}`);
  if (finding.latest?.confirmed === false) out.push('One reading so far, so weigh again this week');
  if (finding.planned === true) out.push('Faster or further than the weight plan allows');
  return out.length > 0 ? out.join('. ') : null;
}

/** The tier's own ask. A tier this build cannot read asks at the louder of the two. */
export function weightAsk(finding: WeightLossFinding): string {
  return finding.tier === 'soft' ? 'worth raising with your vet' : 'worth booking a vet visit';
}

function enteredWords(day: string | null): string | null {
  return day === null ? null : `typed in on ${day}`;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
