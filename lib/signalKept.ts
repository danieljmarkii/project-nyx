// Which warnings stay when two rows of one pet's Signal disagree (CUL-3465).
//
// A row is stamped when its build STARTED, and the server keeps whichever build WROTE last. When
// two builds overlap, the server's last word can be the one stamped earlier, so the stamp alone
// can refuse a warning the server is holding. `lib/signal.ts` decides which row is the base and
// when the other one still counts; this decides what the two say together. Pure.
//
// It adds a warning, or joins two forms of one, and never takes one away. The price is one that has since been resolved
// staying up until another row lands: the loud way to be wrong.
import { careStateQuietsAsk } from './careState';
import { findingIdentity } from './findingIdentity';
import type { CachedFinding, IncidentRedFlagFinding, IntakeDeclineFinding, SignalCacheRow, SignalFinding } from './signal';
import { incidentAskLevel, incidentCallOf, safetyAskLevel, safetyLeadOrder, warningUrgency } from './signalCopy';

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

const latest = (values: unknown[]): string | undefined =>
  values.filter((v): v is string => Number.isFinite(instant(v, NaN))).sort((a, b) => Date.parse(b) - Date.parse(a))[0];

/** What one finding says, against another of the SAME identity: the ask first, then the counts
 *  that make it worse. Compared left to right; the higher is the louder. */
function loudness(f: SignalFinding): number[] {
  if (careStateQuietsAsk(f)) return [-1];
  switch (f.type) {
    case 'intake_decline': {
      const r = f.sustainedRefusal;
      return [safetyAskLevel(f), f.allRefused === true ? 1 : 0, num(r?.refused) / Math.max(1, num(r?.meals)), num(r?.refused), num(f.daysBelowBaseline)];
    }
    case 'symptom_burden':
      return [safetyAskLevel(f), num(f.count), num(f.runDays)];
    case 'symptom_chronicity':
      return [safetyAskLevel(f), num(f.episodeCount), -num(f.daysSinceLastEpisode)];
    case 'symptom_worsening':
      return [safetyAskLevel(f), num(f.currentCount), num(f.currentDays), -num(f.priorCount), -num(f.priorDays)];
    case 'weight_loss': {
      const [now, before] = [num(f.latest?.kg), num(f.highBefore?.kg)];
      return [safetyAskLevel(f), now > 0 && before > 0 ? 1 - now / before : 0];
    }
    case 'trial_response':
      return [0, num(f.pooledTrialCount)];
    default:
      return [safetyAskLevel(f), -num((f as { latestGapHours?: unknown }).latestGapHours)];
  }
}

function louder(theirs: SignalFinding, ours: SignalFinding): boolean {
  const [a, b] = [loudness(theirs), loudness(ours)];
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** `lead` is the form whose own sentence goes with the finding. */
interface Joined {
  lead: SignalFinding;
  finding: SignalFinding;
}

/** Two cards about one family's photos, read as the engine reads two reads (`detectIncidentRedFlags`):
 *  the most urgent call leads, a call today said after it stays as its own clause, and every flag
 *  either card saw is named. So neither card's call is ever swapped for the other's. */
function oneRedFlag(ours: IncidentRedFlagFinding, theirs: IncidentRedFlagFinding): Joined {
  const both = [ours, theirs];
  const said = (f: IncidentRedFlagFinding) => instant(f.tierReadIso, Infinity); // no stamp: never dated
  const [mine, other] = [incidentAskLevel(ours), incidentAskLevel(theirs)];
  const seen = (f: IncidentRedFlagFinding) => (Array.isArray(f.flags) ? f.flags.length : 0);
  const later = said(theirs) > said(ours) || (said(theirs) === said(ours) && seen(theirs) > seen(ours));
  const lead = other > mine || (other === mine && later) ? theirs : ours;
  const flagged = both.filter((f) => f.callOnly !== true);
  const photos = flagged.length === 0 ? {} : {
    flags: [...new Set(flagged.flatMap((f) => (Array.isArray(f.flags) ? f.flags : [])))],
    flaggedIncidentCount: Math.max(...flagged.map((f) => num(f.flaggedIncidentCount))),
    mostRecentFlaggedIso: latest(flagged.map((f) => f.mostRecentFlaggedIso)) ?? lead.mostRecentFlaggedIso,
    callOnly: undefined,
  };
  const joined: IncidentRedFlagFinding = { ...lead, ...photos };
  if (incidentCallOf(lead) === 'call_now') {
    const event = instant(lead.tierIso, -Infinity);
    const today = both.filter((f) => incidentCallOf(f) === 'call_today');
    const after = today.map((f) => (instant(f.tierIso, -Infinity) > event ? f.tierIso : instant(f.tierReadIso, -Infinity) > said(lead) ? f.tierReadIso : undefined));
    const kept = both.map((f) => f.laterCallTodayIso).filter((iso) => instant(iso, -Infinity) > Math.min(event, said(lead)));
    joined.laterCallTodayIso = latest([...after, ...kept]);
    joined.callTodaySaidIso = latest([...both.map((f) => f.callTodaySaidIso), ...today.map((f) => f.tierReadIso ?? f.tierIso)]);
  }
  // The server's local days name its own instants, and the phone dates from the instants.
  if (joined.mostRecentFlaggedIso !== lead.mostRecentFlaggedIso) joined.mostRecentFlaggedLocalDay = undefined;
  if (joined.laterCallTodayIso !== lead.laterCallTodayIso) joined.laterCallTodayLocalDay = undefined;
  return { lead, finding: joined };
}

/** One warning held in two forms, said once. The later built row's form stands unless the other
 *  is louder, and what would make the ask louder later comes with it from either. */
function oneFinding(ours: SignalFinding, theirs: SignalFinding): Joined {
  if (ours.type === 'incident_red_flag' && theirs.type === 'incident_red_flag') return oneRedFlag(ours, theirs);
  const lead = louder(theirs, ours) ? theirs : ours;
  if (lead.type !== 'intake_decline' || ours.type !== 'intake_decline' || theirs.type !== 'intake_decline') return { lead, finding: lead };
  // The longer since a good meal, the sooner a cat's ask becomes a call today; unread is the longest.
  const waited = (f: IntakeDeclineFinding) => instant(f.lastGoodMealIso, -Infinity);
  const since = waited(theirs) < waited(ours) ? theirs : ours;
  const joined: IntakeDeclineFinding = { ...lead, lastGoodMealIso: since.lastGoodMealIso };
  if (ours.noGoodMeal24h || theirs.noGoodMeal24h) joined.noGoodMeal24h = true;
  const vomited = lead.refusedThenVomited ?? ours.refusedThenVomited ?? theirs.refusedThenVomited;
  if (vomited) joined.refusedThenVomited = vomited;
  return { lead, finding: joined };
}

/** Warnings first, the most urgent ask leading, in the engine's order inside each. */
function place(cached: CachedFinding, nowMs: number): number {
  const { finding } = cached;
  const order = safetyLeadOrder(finding, nowMs);
  if (order === UNPLACED && finding.priorityClass === 'insight') return 1000;
  return order + 100 * warningUrgency(finding, nowMs);
}

/** True when the row holds anything `withWarningsOf` would carry. */
export function holdsWarning(row: SignalCacheRow): boolean {
  return row.findingsUnreadable === true || row.findings.some((f) => !readable(f) || mayWarn(f));
}

/** `base` with every warning of `other` it lacks, or holds in quieter form. `base` itself when
 *  there is none, so a repeated read changes nothing. */
export function withWarningsOf(base: SignalCacheRow, other: SignalCacheRow, nowMs = Date.now()): SignalCacheRow {
  const held = base.findings.filter(readable);
  let changed = false;
  for (const theirs of other.findings) {
    if (!readable(theirs) || !mayWarn(theirs)) continue;
    const key = findingIdentity(theirs.finding);
    const at = held.findIndex((f) => findingIdentity(f.finding) === key);
    if (at < 0) held.push(theirs);
    else if (!mayWarn(held[at])) held[at] = theirs;
    else {
      const ours = held[at];
      const { lead, finding } = oneFinding(ours.finding, theirs.finding);
      if (JSON.stringify(finding) === JSON.stringify(ours.finding)) continue;
      held[at] = { ...ours, text: lead === theirs.finding ? theirs.text : ours.text, finding };
    }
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
