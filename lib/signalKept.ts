// Which warnings stay when two rows of one pet's Signal disagree (CUL-3465).
//
// A row is stamped when its build STARTED, and the server keeps whichever build WROTE last. When
// two builds overlap, the server's last word can be the one stamped earlier, so the stamp alone
// can refuse a warning the server is holding. `lib/signal.ts` decides which row is the base and
// when the other one still counts; this decides what the two say together. Pure.
//
// It only ever adds a warning or makes one louder. The price is one that has since been resolved
// staying up until another row lands: the loud way to be wrong.
import { careStateQuietsAsk } from './careState';
import { findingIdentity } from './findingIdentity';
import type { CachedFinding, SignalCacheRow, SignalFinding } from './signal';
import { incidentAskLevel, incidentCallNowDated, safetyAskLevel, safetyLeadOrder } from './signalCopy';

/** A finding that raises something: a warning, or one of the two rises ranked with the insights. */
export function raises(cached: CachedFinding): boolean {
  const f = cached?.finding;
  if (f?.type === 'trial_response') return f.comparisonDirection === 'more_during_trial';
  // The engine emits `gap_shortening` and this build's types do not list it (`lib/signalTitle.ts`).
  const type: string | undefined = f?.type;
  return f?.priorityClass === 'safety' || type === 'gap_shortening';
}

const readable = (cached: CachedFinding): boolean => typeof cached?.finding?.type === 'string';

const UNPLACED = 9;

/** `raises`, a safety type stored without its class, and any class this build does not know: each
 *  may be a warning, so none is dropped. */
const mayWarn = (cached: CachedFinding): boolean =>
  raises(cached) || cached.finding.priorityClass !== 'insight' || safetyLeadOrder(cached.finding, undefined) < UNPLACED;

/** A line about things going well, or gone quiet. It never sits in a mixed row beside a warning
 *  its own build did not see. */
function reassures({ finding }: CachedFinding): boolean {
  return finding.type === 'stood_down' || finding.type === 'reflection' || (finding.type === 'trial_response' && finding.comparisonDirection !== 'more_during_trial');
}

/** How loud one finding is against another of the SAME identity; the lanes share no scale. */
function loudness(finding: SignalFinding, nowMs: number): number {
  if (careStateQuietsAsk(finding)) return -1;
  if (finding.type !== 'incident_red_flag') return safetyAskLevel(finding);
  const level = incidentAskLevel(finding);
  // A call now still in its first day is louder than one that has become "on Oct 3, the read said".
  return level === 2 && !incidentCallNowDated(finding, nowMs) ? 3 : level;
}

/** Warnings first, in the engine's order, one that asks ahead of one the vet knows about. */
function place(cached: CachedFinding, nowMs: number): number {
  const { finding } = cached;
  const order = safetyLeadOrder(finding, nowMs);
  if (order === UNPLACED && finding.priorityClass === 'insight') return 200;
  return order + (careStateQuietsAsk(finding) ? 100 : 0);
}

/** True when the row holds anything `withWarningsOf` would carry. */
export function holdsWarning(row: SignalCacheRow): boolean {
  return row.findingsUnreadable === true || row.findings.some((f) => !readable(f) || mayWarn(f));
}

/** `base` with every warning of `other` it lacks, or holds in quieter words. `base` itself when
 *  there is none, so a repeated read changes nothing. */
export function withWarningsOf(base: SignalCacheRow, other: SignalCacheRow, nowMs = Date.now()): SignalCacheRow {
  const held = base.findings.filter(readable);
  let changed = false;
  for (const theirs of other.findings) {
    if (!readable(theirs) || !mayWarn(theirs)) continue;
    const key = findingIdentity(theirs.finding);
    const at = held.findIndex((f) => findingIdentity(f.finding) === key);
    if (at >= 0 && mayWarn(held[at]) && loudness(held[at].finding, nowMs) >= loudness(theirs.finding, nowMs)) continue;
    if (at >= 0) held[at] = theirs;
    else held.push(theirs);
    changed = true;
  }
  // A warning that cannot be read is still one: the page may not say its warnings are all known.
  const unreadable = other.findingsUnreadable === true || !other.findings.every(readable);
  if (!changed && (!unreadable || base.findingsUnreadable)) return base;

  const findings = held
    .filter((f) => !reassures(f))
    .sort((a, b) => place(a, nowMs) - place(b, nowMs) || a.rank - b.rank)
    .map((f, rank) => ({ ...f, rank }));
  return {
    ...base,
    findings,
    // Whichever runs out first, so the rebuild that settles the two is never put off.
    expiresAt: Date.parse(base.expiresAt) <= Date.parse(other.expiresAt) ? base.expiresAt : other.expiresAt,
    ...(unreadable || base.findingsUnreadable || !base.findings.every(readable) ? { findingsUnreadable: true as const } : {}),
  };
}
