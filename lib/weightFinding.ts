// The words of a stored weight warning on Home's row and Record's strip (EN-8, CUL-1414;
// docs/nyx-weight-lane-requirements.md §6.1, W3 on CUL-1390: pounds, no percentage).
//
// Pure, and composed from the finding's fields, the ones the server's sentence is composed from
// (`templateWeightLoss` in generate-signal/phrasing.ts), so the row never says a number the
// sentence does not. `signalHomeLine.test.ts` renders that template and compares.
//
// NOTHING HERE IS ASSUMED PRESENT. The finding is read back from a cache, and one stored before a
// field existed lacks it. A part that cannot be read is left out; the claim and the ask never are.

import type { SignalFinding, WeightLossFinding, WeightReadingPoint, WeightRecheckFinding } from './signal';
import { kgToLbsNum } from './weightUnits';

/** The claim when the two readings cannot both be named. */
export const WEIGHT_DROP_UNREAD = 'A drop in weight between two weigh-ins';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SOURCE_WORDS: Record<string, string> = { clinic: 'at the vet', home_scale: 'on a home scale' };

/** "Nov 14, 2026". The year always: the row can stand for a year, and it has no clock to tell
 *  this November from last (C-19). The server's sentence prints it too. */
function dayWords(key: unknown): string | null {
  const m = typeof key === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(key) : null;
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${month} ${Number(m[3])}, ${m[1]}` : null;
}

function poundsOf(p: WeightReadingPoint | null | undefined): string | null {
  const kg = p?.kg;
  return typeof kg === 'number' && Number.isFinite(kg) && kg > 0 ? kgToLbsNum(kg).toFixed(1) : null;
}

function sourceOf(p: WeightReadingPoint | null | undefined): string | null {
  const s = p?.source;
  return typeof s === 'string' && Object.prototype.hasOwnProperty.call(SOURCE_WORDS, s) ? SOURCE_WORDS[s] : null;
}

/** "Weighed 8.1 lb on Nov 14, 2026, down from 9.7 lb on Jun 15, 2026". */
export function weightHeadline(finding: WeightLossFinding | WeightRecheckFinding): string {
  const latest = poundsOf(finding.latest);
  const high = poundsOf(finding.highBefore);
  // Two values that print the same, or the wrong way round, would deny the drop the engine found.
  if (latest === null || high === null || Number(high) <= Number(latest)) return WEIGHT_DROP_UNREAD;
  const on = (key: unknown) => {
    const d = dayWords(key);
    return d === null ? '' : ` on ${d}`;
  };
  return `Weighed ${latest} lb${on(finding.latestDay)}, down from ${high} lb${on(finding.highBeforeDay)}`;
}

/**
 * Where each reading was taken, which one is a single reading, when one was typed in long after
 * its date, and, while no other reading backs the latest, the request for another weigh-in. That
 * request sits beside the vet ask and never makes it wait: it says nothing about checking first. The
 * readings are "the later one" and "the earlier one": the headline already printed their days. Never
 * "the latest": a warning stays until the weight is regained, so a newer weigh-in can exist (CUL-3547).
 */
export function weightDetail(finding: WeightLossFinding): string | null {
  const latestSource = sourceOf(finding.latest);
  const highSource = sourceOf(finding.highBefore);
  const out: string[] = [];

  if (latestSource !== null && latestSource === highSource) {
    out.push(`Both ${latestSource}`);
  } else {
    const each = [
      latestSource === null ? null : `the later one ${latestSource}`,
      highSource === null ? null : `the earlier one ${highSource}`,
    ].filter((s): s is string => s !== null);
    if (each.length > 0) out.push(capitalize(each.join(', ')));
  }

  const highNotes = [
    finding.highBefore?.confirmed === false ? 'a single reading' : null,
    enteredWords(finding.highBeforeEnteredDay),
  ].filter((s): s is string => s !== null);
  if (highNotes.length > 0) out.push(`The earlier one was ${highNotes.join(', ')}`);

  const latestEntered = enteredWords(finding.latestEnteredDay);
  if (latestEntered !== null) out.push(`The later one was ${latestEntered}`);
  // Never "one reading so far": the flag also reads false over a steady fall, where every weigh-in
  // is lower than the last, and there the count would be untrue and would play the loss down.
  if (finding.latest?.confirmed === false) out.push('Weigh again this week');
  if (finding.planned === true) out.push('Faster or further than the weight plan allows');
  return out.length > 0 ? out.join('. ') : null;
}

/**
 * The plain row's line (CUL-3463; W5's words in docs/clinical-ruling-sheet-2026-10-b.md Q4): one
 * reading so far, where it was taken, and the request for a second. "Weigh again", never "weigh her
 * again": the pet's sex may be unknown, and the raised row says it this way. No vet ask (W5).
 */
export function weightRecheckDetail(finding: WeightRecheckFinding): string {
  const latestSource = sourceOf(finding.latest);
  const highSource = sourceOf(finding.highBefore);
  const out: string[] = [];
  // Said only when the engine says it is true: over a steady fall it would play the loss down.
  if (finding.loneLow === true) out.push(['One reading so far', latestSource].filter(Boolean).join(', '));
  else if (latestSource !== null) out.push(`The latest was ${latestSource}`);
  const high = [
    highSource !== latestSource ? highSource : null,
    finding.highBefore?.confirmed === false ? 'a single reading' : null,
    enteredWords(finding.highBeforeEnteredDay),
  ].filter((s): s is string => s !== null);
  if (high.length > 0) out.push(`The earlier one was ${high.join(', ')}`);
  const latestEntered = enteredWords(finding.latestEnteredDay);
  if (latestEntered !== null) out.push(`The latest was ${latestEntered}`);
  out.push('Weigh again this week to check');
  return out.join('. ');
}

/** Either weight row: both open the list of readings, which is the screen that shows them. */
export function isWeightFinding(finding: SignalFinding): finding is WeightLossFinding | WeightRecheckFinding {
  return finding.type === 'weight_loss' || finding.type === 'weight_recheck';
}

/** The tier's own ask. A tier this build cannot read asks at the louder of the two. */
export function weightAsk(finding: WeightLossFinding): string {
  return finding.tier === 'soft' ? 'worth raising with your vet' : 'worth booking a vet visit';
}

function enteredWords(key: unknown): string | null {
  const day = dayWords(key);
  return day === null ? null : `typed in on ${day}`;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
