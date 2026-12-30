// What `keepAnswer` (`lib/signal.ts`) asks of two answers about one pet's Signal (CUL-3501). Pure.
//
// The server keeps one saved Signal per pet and orders its builds by when they started
// (`save_ai_signal`, migrations 138 and 139), so the phone shows one row whole and never words a
// warning from two. The one row that is added to is one that could not be read in full.
import { findingIdentity } from './findingIdentity';
import type { CachedFinding, SignalCacheRow, SignalFinding } from './signal';
import { raises, readEntries } from './signalEntry';
import { safetyLeadOrder, warningUrgency } from './signalCopy';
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
  return x.second - y.second || x.rest - y.rest || 0;
}

/** A start this far ahead of the phone's clock is not taken to order anything: the server replaces a
 *  row dated over five minutes ahead with one that started earlier. Shorter than its five, because
 *  the phone looks later than the save did. A phone whose clock runs slow only gets the louder row. */
const AHEAD_MS = 60_000;
export const startsAhead = (iso: string | null, nowMs = Date.now()): boolean => Date.parse(iso ?? '') > nowMs + AHEAD_MS;

const UNREAD = 90;
const CALM = 99;

/** How soon a row asks for something, lowest first: its most urgent warning, then one it could not
 *  read, then nothing at all. */
export function rowAsk(row: SignalCacheRow, nowMs = Date.now()): number {
  const asks = row.findings.filter(raises).map((f) => warningUrgency(f.finding, nowMs));
  return Math.min(row.findingsUnreadable ? UNREAD : CALM, ...asks);
}

/** True when the row holds a warning, or something it could not read that may be one. */
export const holdsWarning = (row: SignalCacheRow): boolean => row.findingsUnreadable === true || row.findings.some(raises);

/** A line about things going well, or gone quiet: never said beside a warning its build did not see. */
const reassures = ({ finding }: CachedFinding): boolean =>
  finding.type === 'stood_down' || finding.type === 'reflection' || (finding.type === 'trial_response' && finding.comparisonDirection !== 'more_during_trial');

/** A photo's card whose flags could not be read, which can only say "a possible red flag". */
const lostItsFlags = (f: SignalFinding): boolean =>
  f.type === 'incident_red_flag' && f.callOnly !== true && !(Array.isArray(f.flags) && f.flags.length > 0);

/** Warnings first, the most urgent ask leading, in the engine's order inside each. */
function place({ finding }: CachedFinding, nowMs: number): number {
  const order = safetyLeadOrder(finding, nowMs);
  return order === UNKNOWN_KIND && finding.priorityClass === 'insight' ? 1000 : order + 100 * warningUrgency(finding, nowMs);
}

/**
 * A row that could not be read in full, with the warnings in hand beside it (CUL-3471): what it lost
 * may be the very one. Each is drawn exactly as its own row said it. Held by both, the form that asks
 * sooner stands whole, and the newer one when they ask the same, unless it lost what it saw.
 */
export function besideUnreadable(row: SignalCacheRow, kept: SignalCacheRow, nowMs = Date.now()): SignalCacheRow {
  const findings = [...row.findings];
  let changed = false;
  for (const theirs of readEntries(kept.findings, nowMs).findings.filter(raises)) {
    const key = findingIdentity(theirs.finding);
    const at = findings.findIndex((f) => findingIdentity(f.finding) === key);
    if (at < 0) findings.push(theirs);
    else {
      const ours = findings[at];
      const [mine, other] = [warningUrgency(ours.finding, nowMs), warningUrgency(theirs.finding, nowMs)];
      if (raises(ours) && (mine < other || (mine === other && (!lostItsFlags(ours.finding) || lostItsFlags(theirs.finding))))) continue;
      findings[at] = theirs;
    }
    changed = true;
  }
  if (!changed) return row;
  return {
    ...row,
    findings: findings
      .filter((f) => !reassures(f))
      .sort((a, b) => place(a, nowMs) - place(b, nowMs) || a.rank - b.rank)
      .map((f, rank) => ({ ...f, rank })),
  };
}
