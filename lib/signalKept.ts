// What `keepAnswer` (`lib/signal.ts`) asks of two answers about one pet's Signal (CUL-3501). Pure.
//
// The server keeps one saved Signal per pet and orders its builds by when they started
// (`save_ai_signal`, migrations 138 and 139), so the phone shows one row whole. Until it knows which,
// and beside a row that could not be read in full, the other's warnings are put next to its own, and no
// warning is ever worded from two builds.
import { careContextLinesOf } from './careContext';
import { bookedVisitOf, careStateBody, careStateValueOf, careStateViewOf } from './careState';
import { findingIdentity } from './findingIdentity';
import { sameWarning, warningCardKey } from './sameDecline';
import type { CachedFinding, IncidentRedFlagFinding, SignalCacheRow, SignalFinding } from './signal';
import { raises, readEntries } from './signalEntry';
import { floorRefusedLast, incidentAskLevel, safetyAskLevel, safetyLeadOrder, WARNING_URGENCY, warningUrgency } from './signalCopy';
import { trialWent } from './trialNumbers';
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
 *  the phone looks later than the save did. A phone whose clock runs slow sees fresh rows as ahead: it
 *  asks the server once more, and until then keeps the form of each warning that asks or says more, or
 *  else the later build's. */
const AHEAD_MS = 60_000;
export const startsAhead = (iso: string | null, nowMs = Date.now()): boolean => Date.parse(iso ?? '') > nowMs + AHEAD_MS;

/** How soon one warning asks, lowest first: its urgency, then how firmly it asks inside that. Every
 *  photo has one urgency, so "call your vet now" and "call today" differ only by the second. */
const askOf = (f: SignalFinding, nowMs: number): number =>
  10 * warningUrgency(f, nowMs) - (f.type === 'incident_red_flag' ? incidentAskLevel(f) : safetyAskLevel(f, nowMs));

/** What the 24 hours without a good meal run from, on a card that does not ask for a call yet and will
 *  when they are up (`intakeMeetsCatFloor`). `Infinity` on every other card. */
const callsAfter = (f: SignalFinding, nowMs: number): number =>
  f.type === 'intake_decline' && f.species !== 'dog' && warningUrgency(f, nowMs) !== WARNING_URGENCY.call ? at(f.lastGoodMealIso, Infinity) : Infinity;

const UNREAD = 900;
const CALM = 990;

/** How soon a row asks for something, lowest first: its most urgent warning, then one it could not
 *  read, then nothing at all. */
export function rowAsk(row: SignalCacheRow, nowMs = Date.now()): number {
  return Math.min(row.findingsUnreadable ? UNREAD : CALM, ...row.findings.filter(raises).map((f) => askOf(f.finding, nowMs)));
}

/** True when the row holds a warning, or something it could not read that may be one. */
export const holdsWarning = (row: SignalCacheRow): boolean => row.findingsUnreadable === true || row.findings.some(raises);

/** A line about things going well, or gone quiet, or a trial card that may be one: never said beside a
 *  warning its build did not see. */
const reassures = ({ finding }: CachedFinding): boolean =>
  finding.type === 'stood_down' || finding.type === 'reflection' || (finding.type === 'trial_response' && trialWent(finding) !== 'rise');

const flagsOf = (f: IncidentRedFlagFinding): readonly string[] => (Array.isArray(f.flags) ? f.flags : []);

/** An instant a photo's card says, or `unsaid` when it says none. */
const at = (iso: unknown, unsaid: number): number => {
  const ms = typeof iso === 'string' ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : unsaid;
};

/** True when a photo's card says all that another does: every flag, as many photos, the same call and
 *  as late a one. A call now goes over to a dated line after its first day and a call today never does,
 *  so neither stands in for the other, and an older call now never stands in for a newer one. A card with no read time is never dated (`lib/signalCopy.ts`), so it
 *  counts as said now. */
function saysAllOf(a: IncidentRedFlagFinding, b: IncidentRedFlagFinding): boolean {
  return flagsOf(b).every((flag) => flagsOf(a).includes(flag))
    && incidentAskLevel(a) === incidentAskLevel(b)
    && at(a.tierReadIso, Infinity) >= at(b.tierReadIso, Infinity)
    && at(a.laterCallTodayIso, -Infinity) >= at(b.laterCallTodayIso, -Infinity)
    && at(a.callTodaySaidIso, -Infinity) >= at(b.callTodaySaidIso, -Infinity)
    && at(a.mostRecentFlaggedIso, -Infinity) >= at(b.mostRecentFlaggedIso, -Infinity)
    && (a.flaggedIncidentCount ?? 0) >= (b.flaggedIncidentCount ?? 0);
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** The month a card says its sign began ("since March"), in UTC as the sentence names it, or `unsaid`. */
const monthOf = (iso: unknown, unsaid: number): number => {
  const d = new Date(at(iso, NaN));
  return Number.isNaN(d.getTime()) ? unsaid : d.getUTCFullYear() * 12 + d.getUTCMonth();
};

/** 1 when the sign came back after the owner said the vet knew ("Back because ..."). */
const cameBack = (f: SignalFinding): number => (careStateValueOf(f) === 'raised_again' ? 1 : 0);

/** When a card began to ask what it asks, a re-raise included: a call to the vet logged before that is
 *  not one about it (`lib/vetContactLine.ts`). With no stamp none is, so that is the latest of all. */
const askedFrom = (f: SignalFinding): number => {
  const { askSinceIso, careState } = f as { askSinceIso?: unknown; careState?: { raisedAgainAt?: unknown } | null };
  return Math.max(at(askSinceIso, Infinity), cameBack(f) ? at(careState?.raisedAgainAt, -Infinity) : -Infinity);
};

/** A count from a partly read record is said as "at least", which is more than the same count said flat
 *  and less than one more. */
const partlyRead = (f: SignalFinding): boolean => (f as { countIsFloor?: unknown }).countIsFloor === true;
const counted = (n: unknown, f: SignalFinding): number => num(n) + (partlyRead(f) ? 0.5 : 0);

/** What a card says that can make its warning worse, higher for worse. Not a ranking: two cards are
 *  compared field by field (`saysMore`), so none of these outweighs another. A detail left out here can
 *  be hidden behind a card that is worse in the rest, so every field a sentence says is read here or
 *  named, with why not, in `lib/signalKeptDetails.test.ts` (CUL-3594). */
function worse(f: SignalFinding): number[] {
  // An intake card's first `INTAKE_COUNTS` are how much was refused and for how long (`worseMeals`).
  switch (f.type) {
    case 'intake_decline': {
      const [r, v] = [f.sustainedRefusal, f.refusedThenVomited];
      return [f.allRefused === true ? 1 : 0, num(r?.refused) / Math.max(1, num(r?.meals)), num(r?.refused),
        r ? num(floorRefusedLast(r)) : 0, num(r?.picked), num(v?.episodeCount), num(v?.dayCount), num(f.daysBelowBaseline),
        num(r?.days), num(r?.windowHours), -at(v?.firstLocalDay, Infinity), askedFrom(f)];
    }
    case 'symptom_burden':
      return [counted(f.count, f), num(f.days), num(f.runDays), f.persistenceArm === true ? 1 : 0, -num(f.daysSinceRunEnd), askedFrom(f)];
    case 'symptom_chronicity':
      // Over a partly read record the sentence drops when it began and the halves; the other says more.
      return [counted(f.episodeCount, f), partlyRead(f) ? 0 : 1, num(f.episodeWeeks ?? f.activeWeeks), f.coughVomitAdjacent ? 1 : 0, -num(f.daysSinceLastEpisode),
        -monthOf(f.firstOnsetIso, Infinity), num(f.compare?.recentCount), cameBack(f), askedFrom(f)];
    case 'symptom_worsening':
      // And here the week before.
      return [counted(f.currentCount, f), partlyRead(f) ? 0 : 1, num(f.currentDays), -num(f.priorCount), -num(f.priorDays), cameBack(f), askedFrom(f)];
    case 'weight_loss': {
      const [now, before] = [num(f.latest?.kg), num(f.highBefore?.kg)];
      return [now > 0 && before > 0 ? 1 - now / before : 0, now > 0 ? -now : -Infinity];
    }
    case 'trial_response':
      // The refused meals as their line says them: a part of the long row, never more than it.
      return [counted(f.pooledTrialCount, f), -num(f.pooledBaselineCount), Math.min(num(f.longAfterRefusal?.trial), num(f.long?.trial)),
        Math.min(num(f.longAfterRefusal?.baseline), num(f.long?.baseline)), num(f.rapid?.trial), num(f.mid?.trial), num(f.long?.trial)];
    default:
      return [-num((f as { latestGapHours?: unknown }).latestGapHours)];
  }
}

const INTAKE_COUNTS = 8;

/** 1 when `x` is nowhere lower than `y` and somewhere higher, -1 the other way round, else 0. */
function higher(x: readonly number[], y: readonly number[]): number {
  const [more, less] = [x.some((v, i) => v > y[i]), x.some((v, i) => v < y[i])];
  return more === less ? 0 : more ? 1 : -1;
}

/** `higher` over two intake cards' meals alone. */
const worseMeals = (a: SignalFinding, b: SignalFinding): number => higher(worse(a).slice(0, INTAKE_COUNTS), worse(b).slice(0, INTAKE_COUNTS));

/** What a card says that is neither better nor worse than another's, only different: why it came back,
 *  what a row the vet knows about counts, what it was counted beside, which food, which visit, what a weigh-in asks or admits. */
function words(f: SignalFinding): unknown[] {
  const care = careStateViewOf(f);
  const visit = bookedVisitOf(f);
  const said: unknown[] = [care?.backLine, ...careContextLinesOf(f), visit && `${visit.on} ${visit.passed}`];
  // The row of a concern the vet knows about is this sentence, count or date included, and little else.
  if (care?.state === 'with_vet' || care?.state === 'recheck_booked') said.push(careStateBody(care));
  if (f.type === 'intake_decline') said.push(f.refusedFoodLabel);
  if (f.type === 'weight_loss') {
    said.push(f.latest?.confirmed === false && 'weigh again', f.planned === true && 'past the plan', f.latestEnteredDay, f.highBeforeEnteredDay && `earlier ${f.highBeforeEnteredDay}`);
  }
  const gaps = (f as { recentGapsHours?: unknown }).recentGapsHours;
  if (Array.isArray(gaps)) said.push(gaps.join());
  return said.filter(Boolean);
}

/** 1 when `a` is at least as bad as `b` in everything it says and worse in something, -1 the other way
 *  round, and 0 when they say the same or each is worse in its own way. A card that says something the
 *  other does not (`words`) is never the one hidden here, and is no worse for it. It holds between two
 *  cards: along a chain of builds landing out of order a milder one can stand until the server answers. */
function saysMore(a: SignalFinding, b: SignalFinding): number {
  // A visit booked no longer is worse than one booked: the card must not go on naming it.
  const [x, y] = [a, b].map((f) => [...worse(f), bookedVisitOf(f) ? 0 : 1]);
  const more = higher(x, y);
  const [stays, goes] = more > 0 ? [words(a), words(b)] : [words(b), words(a)];
  return goes.some((w) => !stays.includes(w)) ? 0 : more;
}

/** Warnings first, the most urgent ask leading, in the engine's order inside each. */
function place({ finding }: CachedFinding, nowMs: number): number {
  const order = safetyLeadOrder(finding, nowMs);
  return order === UNKNOWN_KIND && finding.priorityClass === 'insight' ? 1000 : order + 100 * warningUrgency(finding, nowMs);
}

/**
 * `row` with the warnings of the other beside it, where either may be what the server holds or `row`
 * lost a part (CUL-3471). Each is drawn exactly as its own build said it: no card is worded from two.
 *
 * A warning both hold is the newer one: `row`'s own when `rowIsLater`, else the one whose build started
 * later. With no order between them (`rowIsLater` false, or a start ahead of the clock), it is the one
 * that asks for more. Then, for two cards of a cat not eating whose calls will come at different hours,
 * the later build's, unless the earlier one's call comes sooner and it is the worse about the meals. Then
 * the one that says more in every way (`saysMore`), then the one that started later. Being
 * ahead decides nothing by itself: to a phone whose clock runs slow every fresh build is. A photo's card
 * is about its own photo, and in a damaged row may have lost what it saw, so there both are drawn unless
 * one says all of the other (`sharedFoldIdentities`). Two foods refused are two warnings, and so are a day
 * of nothing but refusals and a dip (`sameWarning`, CUL-3606). `row` itself when nothing is added.
 */
export function withWarningsBeside(row: SignalCacheRow, other: SignalCacheRow, rowIsLater = true, nowMs = Date.now()): SignalCacheRow {
  const built = (c: CachedFinding) => (c.builtAt === undefined ? row.generatedAt : c.builtAt);
  /** Whether `a` stands for `b`, one warning held twice. */
  const standsFor = (a: CachedFinding, b: CachedFinding): boolean => {
    if (!raises(a) || !raises(b)) return raises(a);
    if (a.finding.type === 'incident_red_flag' && b.finding.type === 'incident_red_flag') return saysAllOf(a.finding, b.finding);
    const sooner = askOf(b.finding, nowMs) - askOf(a.finding, nowMs);
    const order = compareStarts(built(a), built(b));
    if (rowIsLater) {
      if (a.builtAt === undefined) return true;
      if (order !== 0 && !startsAhead(built(a), nowMs) && !startsAhead(built(b), nowMs)) return order > 0;
    }
    if (sooner !== 0) return sooner > 0;
    const [mine, others] = [callsAfter(a.finding, nowMs), callsAfter(b.finding, nowMs)];
    if (mine !== others) {
      // The later build stands if its call comes sooner. The earlier one, whose call would, stands only
      // over a card no worse about the meals: the later build may know of a good meal, or of more.
      const later = order >= 0;
      if (later === mine < others) return later;
      const meals = worseMeals(a.finding, b.finding);
      return meals !== 0 ? meals > 0 : later;
    }
    const more = saysMore(a.finding, b.finding);
    return more !== 0 ? more > 0 : order >= 0;
  };
  let findings = row.findings;
  for (const theirs of readEntries(other.findings, nowMs).findings.filter(raises)) {
    const added = theirs.builtAt === undefined ? { ...theirs, builtAt: other.generatedAt } : theirs;
    const same = (f: CachedFinding) => sameWarning(f.finding, added.finding);
    if (findings.some((f) => same(f) && standsFor(f, added))) continue;
    findings = [...findings.filter((f) => !same(f) || !standsFor(added, f)), added];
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

/** The two kinds a row can hold more than one of under one identity, all of them warnings. */
const STANDS_TWICE: ReadonlySet<string> = new Set(['incident_red_flag', 'intake_decline']);

/** Of several warnings under one identity, the one that asks soonest now: a live call before one gone
 *  over to its dated line, a call now before a call today. Null when they are of any other kind. */
function soonestOf(cards: readonly CachedFinding[], nowMs: number): CachedFinding | null {
  if (cards.length === 0 || cards.some((c) => !STANDS_TWICE.has(c.finding.type))) return null;
  return [...cards].sort((a, b) =>
    warningUrgency(a.finding, nowMs) - warningUrgency(b.finding, nowMs)
    || safetyLeadOrder(a.finding, nowMs) - safetyLeadOrder(b.finding, nowMs)
    || askOf(a.finding, nowMs) - askOf(b.finding, nowMs)
    || a.rank - b.rank)[0];
}

const decoded = (key: string): string => {
  try {
    return decodeURIComponent(key);
  } catch {
    return key;
  }
};

/**
 * The card a door names (`warningCardKey`), or null when the row holds none it could mean. The very card
 * when it is there, by its key as sent or as the router hands it over, which decodes twice ("50%25 off").
 * When it is not, an eating warning's door opens the one of its trigger asking soonest: a live warning is
 * never said to be gone, and it names its own food.
 */
export function cardOpenedBy(key: string, findings: readonly CachedFinding[], nowMs: number): CachedFinding | null {
  const sent = findings.filter((f) => warningCardKey(f.finding) === key);
  const named = sent.length > 0 ? sent : findings.filter((f) => decoded(warningCardKey(f.finding)) === key);
  const about = named.length > 0 ? named : findings.filter(({ finding: f }) => f.type === 'intake_decline' && `${key}:`.startsWith(`${findingIdentity(f)}:`));
  return about.length === 1 ? about[0] : soonestOf(about, nowMs);
}
