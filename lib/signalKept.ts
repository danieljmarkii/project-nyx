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
import type { CachedFinding, IncidentRedFlagFinding, SignalCacheRow, SignalFinding } from './signal';
import { incidentAskLevel, incidentCallNowDated, laterCallTodayIsoOf, safetyAskLevel, safetyLeadOrder } from './signalCopy';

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

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const instant = (v: unknown, unread: number): number => {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? ms : unread;
};

/** A red flag's call: one still said as "now", a dated one with a call today after it, a call
 *  today, a dated one alone ("on Oct 3, the read said"), and no call. */
function callOf(f: IncidentRedFlagFinding, nowMs: number): number {
  const level = incidentAskLevel(f);
  if (level < 2) return level === 1 ? 2 : 0;
  if (!incidentCallNowDated(f, nowMs)) return 4;
  return laterCallTodayIsoOf(f) !== null ? 3 : 1;
}

/** What one finding says, against another of the SAME identity: the ask first, then the facts that
 *  make it worse or will soon change its ask. Compared left to right; the higher is the louder. */
function loudness(f: SignalFinding, nowMs: number): number[] {
  if (careStateQuietsAsk(f)) return [-1];
  switch (f.type) {
    case 'incident_red_flag':
      return [callOf(f, nowMs), laterCallTodayIsoOf(f) === null ? 0 : 1, instant(f.tierReadIso, Infinity), Array.isArray(f.flags) ? f.flags.length : 0, num(f.flaggedIncidentCount), instant(f.mostRecentFlaggedIso, 0)];
    case 'intake_decline':
      // The longer since a good meal, the sooner the ask becomes a call today; unread is the longest.
      return [safetyAskLevel(f), f.allRefused === true ? 1 : 0, f.refusedThenVomited ? 1 : 0, -instant(f.lastGoodMealIso, -Infinity), num(f.daysBelowBaseline)];
    case 'symptom_burden':
      return [safetyAskLevel(f), num(f.count), num(f.runDays)];
    case 'symptom_chronicity':
      return [safetyAskLevel(f), num(f.episodeCount), -num(f.daysSinceLastEpisode)];
    case 'symptom_worsening':
      return [safetyAskLevel(f), num(f.currentCount), num(f.currentDays)];
    default:
      return [safetyAskLevel(f)];
  }
}

/** Whether `theirs` is the one to say. A tie over different facts goes to it: the server may be
 *  holding it, and the base's is no louder. */
function saysMore(theirs: SignalFinding, ours: SignalFinding, nowMs: number): boolean {
  const [a, b] = [loudness(theirs, nowMs), loudness(ours, nowMs)];
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) return a[i] > b[i];
  return JSON.stringify(theirs) !== JSON.stringify(ours);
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
    if (at >= 0 && mayWarn(held[at]) && !saysMore(theirs.finding, held[at].finding, nowMs)) continue;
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
