// The warning at the top of Record (CUL-3333; docs/nyx-record-requirements.md §4, §9 criteria
// 14 and 15): the Signal's safety findings in order, what each says, and what it opens.
// Pure. The reading is `components/record/WarningStrip.tsx`.
//
// THE WORDS ARE HOME'S. Each comes from the module Home's row (`SignalRow`) takes it from, over
// the finding's fields. The stored sentence (`CachedFinding.text`) is never read: the server may
// have had a model phrase it, and no model writes on this strip. `WarningStrip.test.tsx` draws
// both over one set of fixtures and compares what they say, so a change to Home's row that is
// not made here fails there.
//
// A finding Home has no words for has none here either, and is
// reported as `unsaid`: the page then holds a warning it does not show, and the written summary
// stays away (§4).

import {
  bookedVisitRowLine,
  careBackLine,
  careStateBody,
  careStateViewOf,
  CARE_WATCHED_LINE,
  CARE_WATCHED_TAG,
  type CareStateView,
} from './careState';
import { dayOfInstant, filterNoun } from './historyDays';
import { ALL_TIME } from './historyWindows';
import type { CachedFinding, SignalFinding, SignalSymptomType } from './signal';
import { isCallOnlyFinding, symptomWord, watchingGapRowFromHours } from './signalCopy';
import { foldIdentity } from './signalFold';
import { askStandalone, signalHomeLabel, signalHomeLine, signalHomeLineFromScreen } from './signalHomeLine';
import type { SignalRowScreen } from './signalLead';
import { ALL_TYPES, filterFromTypeParam, type HistoryDoorRequest } from '../store/historyScopeStore';

export interface LiveWarnings {
  /** Every safety finding the strip says, most urgent first (PM, 2026-12-29: A, CUL-3473). */
  said: CachedFinding[];
  /** The Signal holds a warning these words do not say, so the page's warnings are not all known:
   *  a safety finding with no words here, one that cannot be read, or the server's own gap finding
   *  (said by `gapWarnings`, and no safety finding: the summary has never been read against it). */
  unsaid: boolean;
}

/** Every safety type the client knows. One stored as an insight is unreadable, not calm. */
const SAFETY_TYPES: Record<Extract<SignalFinding, { priorityClass: 'safety' }>['type'], true> = {
  incident_red_flag: true,
  intake_decline: true,
  symptom_burden: true,
  symptom_chronicity: true,
  symptom_worsening: true,
  weight_loss: true,
};

/** How soon a warning's own ask is, most urgent first. */
const URGENCY = { call: 0, asks: 1, vetKnows: 2 } as const;
type Read = 'not a warning' | 'unsaid' | { urgency: number };

function urgencyOf(ask: string | null | undefined): number {
  if (ask == null) return URGENCY.vetKnows;
  return /\bcall\b.*\b(now|today)\b/i.test(ask) ? URGENCY.call : URGENCY.asks;
}

/** One stored entry. The column is a cache a client can write, so its shape is not assumed. */
function readOf(entry: CachedFinding | null | undefined, nowMs: number): Read {
  const finding = entry?.finding as SignalFinding | null | undefined;
  const type: unknown = finding?.type;
  if (!finding || typeof type !== 'string' || type === 'gap_shortening') return 'unsaid';
  // A class that is neither of the two is unreadable, whatever the type: this build may not know it.
  if (finding.priorityClass === 'insight') return type in SAFETY_TYPES ? 'unsaid' : 'not a warning';
  if (finding.priorityClass !== 'safety') return 'unsaid';
  try {
    foldIdentity(finding);
    if (warningWords(finding, null, nowMs) === null) return 'unsaid';
    return { urgency: urgencyOf(signalHomeLine(finding, null, nowMs)?.ask) };
  } catch (e) {
    console.warn('[record-warning] a safety finding could not be read:', e);
    return 'unsaid';
  }
}

/**
 * The findings the strip shows, most urgent first (R-10): those that say to call now or today, then
 * those that ask for less, then those the vet already knows about. Home's order inside each. The
 * server's rank is by kind of finding, and one kind, meals refused and then vomiting, can say "call
 * your vet today" from below a card that says "worth booking a vet visit".
 */
export function liveWarnings(findings: readonly CachedFinding[], nowMs: number): LiveWarnings {
  const reads = findings.map((f) => ({ f, read: readOf(f, nowMs) }));
  const said = reads
    .flatMap(({ f, read }) => (typeof read === 'object' ? [{ f, urgency: read.urgency }] : []))
    .sort((a, b) => a.urgency - b.urgency || a.f.rank - b.f.rank)
    .map((s) => s.f);
  return { said, unsaid: reads.some((r) => r.read === 'unsaid') };
}

export interface WarningWords {
  /** Small lines above: why it is back, the photo's date, or *Your vet knows*. */
  above: string[];
  /** The claim, in bold. */
  headline: string;
  /** The count and the ask, each a sentence, after the claim. */
  rest: string[];
  /** Small lines below: a booked visit, or what the vet was told. */
  below: string[];
  spoken: string;
}

const sentence = (s: string): string => (/[.?]$/.test(s) ? s : `${s}.`);
const present = (lines: (string | null | undefined)[]): string[] => lines.filter((l): l is string => !!l);

/** A concern the owner said the vet knows about: Home's `WatchedRow`, word for word. */
function watchedWords(care: CareStateView): WarningWords {
  const sign = symptomWord(care.sign);
  const headline = sign.charAt(0).toUpperCase() + sign.slice(1);
  const below = present([careStateBody(care), care.state === 'with_vet' ? CARE_WATCHED_LINE : null]);
  return { above: [CARE_WATCHED_TAG], headline, rest: [], below, spoken: [`${headline}, your vet knows.`, ...below].join(' ') };
}

/**
 * What the strip says for a safety finding. `screen` is the finding's own screen, read as Home's
 * row reads it, so the count is the one the record holds now; until it answers, or when it does
 * not, the finding's own count and ask stand (the ask never waits on a read).
 */
export function warningWords(finding: SignalFinding, screen: SignalRowScreen | null, nowMs: number): WarningWords | null {
  const base = signalHomeLine(finding, null, nowMs);
  if (base === null) return null;
  const care = careStateViewOf(finding);
  if (care !== null && (care.state === 'with_vet' || care.state === 'recheck_booked')) return watchedWords(care);
  const line =
    screen?.kind === 'ready'
      ? signalHomeLineFromScreen(finding, base, screen)
      : screen?.kind === 'set_aside'
        ? { ...base, count: screen.keptLine }
        : base;
  const back = care === null ? null : careBackLine(care);
  const booked = bookedVisitRowLine(finding, line.ask)?.text;
  const said = present([back, signalHomeLabel(line), booked]).join(' ');
  return {
    above: present([back, line.eyebrow]),
    headline: line.headline,
    rest: present([line.count, line.ask === null ? null : askStandalone(line.ask)]).map(sentence),
    below: present([booked]),
    // A finding that asks nothing is not announced as a warning.
    spoken: line.ask === null ? said : `Warning. ${said}`,
  };
}

/** The entries behind a finding: where on this page they are, and how VoiceOver says so. */
export interface WarningDoor {
  request: HistoryDoorRequest;
  hint: string;
}

/**
 * A photo's finding opens the day of the entry it names; every other finding opens its view:
 * the symptom, the weigh-ins, or the meals when it is about eating. A call that came from a later read than the
 * photo still opens the photo's day: the claim in bold is the photo's.
 */
export function warningDoor(finding: SignalFinding): WarningDoor {
  if (finding.type === 'incident_red_flag') {
    // The date the strip prints above the claim is this same entry's.
    const day = dayOfInstant(isCallOnlyFinding(finding) ? (finding.tierIso ?? finding.mostRecentFlaggedIso) : finding.mostRecentFlaggedIso);
    if (day !== null) return { request: { filter: ALL_TYPES, window: ALL_TIME, landOn: day }, hint: 'Opens that day' };
  }
  // Meals refused and then vomiting is about both, so it opens everything.
  const eating = finding.type === 'intake_decline' ? (finding.trigger === 'refused_then_vomited' ? null : 'meal') : undefined;
  const type = finding.type === 'weight_loss' ? 'weight_check' : eating !== undefined ? eating : 'symptomType' in finding ? finding.symptomType : null;
  return viewDoor(type);
}

function viewDoor(type: string | null): WarningDoor {
  const filter = filterFromTypeParam(type);
  return { request: { filter, window: ALL_TIME }, hint: `Opens the ${filterNoun(filter, 2)}` };
}

/**
 * Home's warnings that the gaps between episodes are getting shorter. The phone reads vomiting's
 * (`useGapWarning`); the server's finding can be about another sign, and then both are said, or
 * about vomits another phone logged that have not arrived here. The server's is said from its hours
 * in the words Home uses for the phone's, not Home's copy of the server's sentence: stored text is
 * never read here. When the hours cannot be read it is said with no numbers. Neither carries an ask, on Home either.
 */
export function gapWarnings(phoneText: string | null, findings: readonly CachedFinding[]): { sign: string; words: WarningWords; door: WarningDoor }[] {
  const said = (sign: string, text: string) => ({ sign, words: { above: [], headline: text, rest: [], below: [], spoken: `Warning. ${text}` }, door: viewDoor(sign) });
  const out = phoneText === null ? [] : [said('vomit', phoneText)];
  for (const f of findings) {
    const gap = f?.finding as { type?: unknown; symptomType?: unknown; recentGapsHours?: unknown } | null | undefined;
    if (gap?.type !== 'gap_shortening') continue;
    const sign = typeof gap.symptomType === 'string' ? gap.symptomType : 'vomit';
    if (out.some((o) => o.sign === sign)) continue;
    const word = symptomWord(sign as SignalSymptomType);
    const hours = gap.recentGapsHours;
    const readable = Array.isArray(hours) && hours.length > 1 && hours.every((h) => typeof h === 'number' && Number.isFinite(h) && h > 0);
    out.push(said(sign, readable ? watchingGapRowFromHours(word, hours) : `Gaps between ${word} episodes are getting shorter.`));
  }
  return out;
}
