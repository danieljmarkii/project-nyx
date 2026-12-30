// What `keepAnswer` (`lib/signal.ts`) asks of two answers about one pet's Signal (CUL-3501). Pure.
//
// The server keeps one saved Signal per pet and orders its builds by when they started
// (`save_ai_signal`, migrations 138 and 139), so the phone shows one row whole. Only a row that could
// not be read in full, or one of two the starts cannot order, has the other's warnings put beside its
// own, and no warning is ever worded from two builds.
import { findingIdentity } from './findingIdentity';
import type { CachedFinding, SignalCacheRow, SignalFinding } from './signal';
import { raises, readEntries } from './signalEntry';
import { incidentAskLevel, safetyAskLevel, safetyLeadOrder, warningUrgency } from './signalCopy';
import { UNKNOWN_KIND } from './warningClock';

const FRACTION = /\.(\d+)/;

/** Whether build `a` started after `b` (above 0) or before it (below 0), and 0 when neither can be
 *  said: equal, or a start that cannot be read. To the last digit the server wrote: it orders by the
 *  microsecond, and `Date.parse` stops at the millisecond. */
export function compareStarts(a: string | null, b: string | null): number {
  const parts = (iso: string | null) => {
    const text = typeof iso === 'string' ? iso : '';
    return { second: Date.parse(text.replace(FRACTION, '')), rest: Number((FRACTION.exec(text)?.[1] ?? '').padEnd(9, '0').slice(0, 9)) };
  };
  const [x, y] = [parts(a), parts(b)];
  if (!Number.isFinite(x.second) || !Number.isFinite(y.second)) return 0;
  return x.second - y.second || x.rest - y.rest;
}

/** A start this far ahead of the phone's clock is not taken to order anything: the server replaces a
 *  row dated over five minutes ahead with one that started earlier. Shorter than its five, because
 *  the phone looks later than the save did. A phone whose clock runs slow sees fresh rows as ahead, and
 *  only asks the server once more. */
const AHEAD_MS = 60_000;
export const startsAhead = (iso: string | null, nowMs = Date.now()): boolean => Date.parse(iso ?? '') > nowMs + AHEAD_MS;

/** How soon one warning asks, lowest first: its urgency, then how firmly it asks inside that. Every
 *  photo has one urgency, so "call your vet now" and "call today" differ only by the second. */
const askOf = (f: SignalFinding, nowMs: number): number =>
  10 * warningUrgency(f, nowMs) - (f.type === 'incident_red_flag' ? incidentAskLevel(f) : safetyAskLevel(f, nowMs));

const UNREAD = 900;
const CALM = 990;

/** How soon a row asks for something, lowest first: its most urgent warning, then one it could not
 *  read, then nothing at all. */
export function rowAsk(row: SignalCacheRow, nowMs = Date.now()): number {
  return Math.min(row.findingsUnreadable ? UNREAD : CALM, ...row.findings.filter(raises).map((f) => askOf(f.finding, nowMs)));
}

/** True when the row holds a warning, or something it could not read that may be one. */
export const holdsWarning = (row: SignalCacheRow): boolean => row.findingsUnreadable === true || row.findings.some(raises);

/** A line about things going well, or gone quiet: never said beside a warning its build did not see. */
const reassures = ({ finding }: CachedFinding): boolean =>
  finding.type === 'stood_down' || finding.type === 'reflection' || (finding.type === 'trial_response' && finding.comparisonDirection !== 'more_during_trial');

const flagsOf = (f: SignalFinding): readonly string[] => (f.type === 'incident_red_flag' && Array.isArray(f.flags) ? f.flags : []);

/** True when showing `a` instead of `b` loses nothing: it asks as soon, and names every flag. */
const covers = (a: CachedFinding, b: CachedFinding, nowMs: number): boolean =>
  !raises(b) || (raises(a) && askOf(a.finding, nowMs) <= askOf(b.finding, nowMs) && flagsOf(b.finding).every((flag) => flagsOf(a.finding).includes(flag)));

/** Warnings first, the most urgent ask leading, in the engine's order inside each. */
function place({ finding }: CachedFinding, nowMs: number): number {
  const order = safetyLeadOrder(finding, nowMs);
  return order === UNKNOWN_KIND && finding.priorityClass === 'insight' ? 1000 : order + 100 * warningUrgency(finding, nowMs);
}

/**
 * A row with the warnings of another beside it: what a damaged row lost may be the very one in hand
 * (CUL-3471), and of two rows no start can order, either may be the one the server holds. Each is
 * drawn exactly as its own row said it. Held by both, `row`'s stands unless it asks for less or names
 * fewer flags; when neither covers the other, both are drawn, which every list of cards can do
 * (`sharedFoldIdentities`). `row` itself when nothing is added.
 */
export function withWarningsBeside(row: SignalCacheRow, kept: SignalCacheRow, nowMs = Date.now()): SignalCacheRow {
  let findings = row.findings;
  for (const theirs of readEntries(kept.findings, nowMs).findings.filter(raises)) {
    const key = findingIdentity(theirs.finding);
    const same = (f: CachedFinding) => findingIdentity(f.finding) === key;
    if (findings.some((f) => same(f) && covers(f, theirs, nowMs))) continue;
    findings = [...findings.filter((f) => !same(f) || !covers(theirs, f, nowMs)), theirs];
  }
  if (findings === row.findings) return row;
  return {
    ...row,
    findings: findings
      .filter((f) => !reassures(f))
      .sort((a, b) => place(a, nowMs) - place(b, nowMs) || a.rank - b.rank)
      .map((f, rank) => ({ ...f, rank })),
  };
}
