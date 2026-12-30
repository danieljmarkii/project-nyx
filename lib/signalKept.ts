// What `keepAnswer` (`lib/signal.ts`) asks of two answers about one pet's Signal (CUL-3501). Pure.
//
// The server keeps one saved Signal per pet and orders its builds by when they started
// (`save_ai_signal`, migrations 138 and 139), so the phone shows one row whole. Until it knows which,
// and beside a row that could not be read in full, the other's warnings are put next to its own, and no
// warning is ever worded from two builds.
import { findingIdentity } from './findingIdentity';
import type { CachedFinding, IncidentRedFlagFinding, SignalCacheRow, SignalFinding } from './signal';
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

const flagsOf = (f: IncidentRedFlagFinding): readonly string[] => (Array.isArray(f.flags) ? f.flags : []);

/** When a photo's call was said. One with no read time is never dated (`lib/signalCopy.ts`), so it
 *  counts as said now. */
const saidAt = (f: IncidentRedFlagFinding): number => {
  const ms = Date.parse(f.tierReadIso ?? '');
  return Number.isFinite(ms) ? ms : Infinity;
};

/** True when showing `a` instead of `b` loses nothing: it asks as soon and, for a photo, names every
 *  flag and was said no earlier. A call now goes over to a dated line after its first day, so an older
 *  one never stands in for a newer card. */
function covers(a: SignalFinding, b: SignalFinding, nowMs: number): boolean {
  if (askOf(a, nowMs) > askOf(b, nowMs)) return false;
  if (a.type !== 'incident_red_flag' || b.type !== 'incident_red_flag') return true;
  return flagsOf(b).every((flag) => flagsOf(a).includes(flag)) && (incidentAskLevel(b) === 0 || saidAt(a) >= saidAt(b));
}

/** How far `row` is known to be the newer of the two: `newer`, whole; `damaged`, but with a part it
 *  lost; `either`, not at all. */
export type Standing = 'newer' | 'damaged' | 'either';

/** Whether a row's own card stands for `theirs`, held by both. The newer card does. In a damaged row
 *  only a photo's card can have lost part of what it says: any other with a lost tier already asks at
 *  its loudest (`lib/signalEntry.ts`). */
function stands(ours: CachedFinding, theirs: CachedFinding, standing: Standing, nowMs: number): boolean {
  if (!raises(ours)) return false;
  if (standing === 'newer' || (standing === 'damaged' && ours.finding.type !== 'incident_red_flag')) return true;
  return covers(ours.finding, theirs.finding, nowMs);
}

/** Warnings first, the most urgent ask leading, in the engine's order inside each. */
function place({ finding }: CachedFinding, nowMs: number): number {
  const order = safetyLeadOrder(finding, nowMs);
  return order === UNKNOWN_KIND && finding.priorityClass === 'insight' ? 1000 : order + 100 * warningUrgency(finding, nowMs);
}

/**
 * `row` with the warnings of the other beside it, where either may be what the server holds or `row`
 * lost a part (CUL-3471). Each is drawn exactly as its own row said it: no card is worded from two.
 * A card both hold is drawn once when one of the two says all of it, and as two cards when neither
 * does (`sharedFoldIdentities`). `row` itself when nothing is added.
 *
 * `own` is `row` as the server sent it: a card put beside it before is an older one, and is not taken
 * for its answer.
 */
export function withWarningsBeside(row: SignalCacheRow, other: SignalCacheRow, standing: Standing, own: SignalCacheRow = row, nowMs = Date.now()): SignalCacheRow {
  const sent = new Set(own.findings.filter(raises).map((f) => findingIdentity(f.finding)));
  let findings = row.findings;
  for (const theirs of readEntries(other.findings, nowMs).findings.filter(raises)) {
    const key = findingIdentity(theirs.finding);
    const same = (f: CachedFinding) => findingIdentity(f.finding) === key;
    if (findings.some((f) => same(f) && stands(f, theirs, sent.has(key) ? standing : 'either', nowMs))) continue;
    findings = [...findings.filter((f) => !same(f) || (raises(f) && !covers(theirs.finding, f.finding, nowMs))), theirs];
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

/** Of several photo cards about one sign, the one that asks soonest now: a live call before one gone
 *  over to its dated line, a call now before a call today. Null when they are not all photo cards. */
export function soonestPhotoCard(cards: readonly CachedFinding[], nowMs: number): CachedFinding | null {
  if (cards.length === 0 || cards.some((c) => c.finding.type !== 'incident_red_flag')) return null;
  return [...cards].sort((a, b) =>
    warningUrgency(a.finding, nowMs) - warningUrgency(b.finding, nowMs)
    || safetyLeadOrder(a.finding, nowMs) - safetyLeadOrder(b.finding, nowMs)
    || askOf(a.finding, nowMs) - askOf(b.finding, nowMs)
    || a.rank - b.rank)[0];
}
