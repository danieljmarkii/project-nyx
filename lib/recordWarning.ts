// The warning at the top of Record (CUL-3333; docs/nyx-record-requirements.md §4, §9 criteria
// 14 and 15): which of the Signal's safety findings leads, what it says, and what it opens.
// Pure. The reading is `useSignal`, Home's own hook, in `components/record/WarningStrip.tsx`.
//
// THE WORDS ARE HOME'S. Each comes from the module Home's row (`SignalRow`) takes it from, over
// the finding's fields. The stored sentence (`CachedFinding.text`) is never read: the server may
// have had a model phrase it, and no model writes on this strip. `WarningStrip.test.tsx` draws
// both over one set of fixtures and compares what they say, so a change to Home's row that is
// not made here fails there.
//
// A finding Home has no words for (`weight_loss` until CUL-1414) has none here either, and is
// reported as `unsaid`: the page then holds a warning it cannot show, and the written summary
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
import type { CachedFinding, SignalFinding } from './signal';
import { isCallOnlyFinding, symptomWord } from './signalCopy';
import { askStandalone, signalHomeLabel, signalHomeLine, signalHomeLineFromScreen } from './signalHomeLine';
import type { SignalRowScreen } from './signalLead';
import { visibleFindings } from './signalVisible';
import { ALL_TYPES, filterFromTypeParam, type HistoryDoorRequest } from '../store/historyScopeStore';

export interface LeadingWarning {
  lead: CachedFinding | null;
  /** The Signal holds a safety finding this build has no words for. */
  unsaid: boolean;
}

/**
 * The finding the strip shows: the first safety finding in Home's order, one that still asks
 * ahead of one the vet already knows about. The server ranks them that way too; choosing it here
 * means a row that says "your vet knows" can never stand in for one that says to call.
 */
export function leadingWarning(findings: CachedFinding[], nowMs: number): LeadingWarning {
  // `true` drops falling vomit pairs, which are never safety findings: it cannot drop one here.
  const safety = visibleFindings(findings, true, nowMs).filter((f) => f.finding.priorityClass === 'safety');
  const said = safety.flatMap((f) => {
    const line = signalHomeLine(f.finding, null, nowMs);
    return line === null ? [] : [{ f, asks: line.ask !== null }];
  });
  return { lead: (said.find((s) => s.asks) ?? said[0])?.f ?? null, unsaid: said.length < safety.length };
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
 * the symptom, or the meals when it is about eating.
 */
export function warningDoor(finding: SignalFinding): WarningDoor {
  if (finding.type === 'incident_red_flag') {
    // The date the strip prints above the claim is this same entry's.
    const day = dayOfInstant(isCallOnlyFinding(finding) ? (finding.tierIso ?? finding.mostRecentFlaggedIso) : finding.mostRecentFlaggedIso);
    if (day !== null) return { request: { filter: ALL_TYPES, window: ALL_TIME, landOn: day }, hint: 'Opens that day' };
  }
  const type = finding.type === 'intake_decline' ? 'meal' : 'symptomType' in finding ? finding.symptomType : null;
  const filter = filterFromTypeParam(type);
  return { request: { filter, window: ALL_TIME }, hint: `Opens the ${filterNoun(filter, 2)}` };
}
