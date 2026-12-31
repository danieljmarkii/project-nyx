// A trial card's own numbers, checked before a screen that draws it prints one or places it on a calendar
// (CUL-3599). `InsightCard`'s own face, which no screen draws, still prints some as saved.
//
// `ai_signals.findings` is a column its owner can write. A day count that is missing, text or huge
// threw on the way to a date and took down the page holding the card, or printed as "day null".
// A number this cannot read is null: the caller leaves it out and keeps the card. Pure.
import type { TrialResponseFinding } from './signal';
import { TRIAL_RESPONSE_COUNTS_DEFAULTS } from './trialResponseCounts';

/** Ten years: past any trial the app can run, so a longer one was not counted. */
export const MAX_DAYS = 3650;
const MAX_EPISODES = 9999;

const whole = (n: unknown, min: number, max: number): number | null =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : null;

/** A whole number of days, from 1, or null. */
export const daysOf = (n: unknown): number | null => whole(n, 1, MAX_DAYS);

/** A whole number of episodes, from 0, or null. */
export const episodesOf = (n: unknown): number | null => whole(n, 0, MAX_EPISODES);

export interface TrialNumbers {
  day: number | null;
  target: number | null;
  baselineDays: number | null;
  trial: number | null;
  baseline: number | null;
}

/**
 * Which way a card that lost a number went. Something over none is a rise whatever was saved, and none in
 * the trial is never one. Else the saved direction answers. Where that was lost too nobody can say: the two
 * windows differ in length, so more episodes can still be fewer a day. Only for a card that lost a number;
 * `trialWent` answers for every card.
 */
export function damagedTrialWent(f: TrialResponseFinding): 'rise' | 'fall' | 'unknown' {
  const [trial, baseline] = [episodesOf(f.pooledTrialCount), episodesOf(f.pooledBaselineCount)];
  const savedAsFall = f.comparisonDirection === 'fewer_during_trial';
  // Nothing falls from none: under a saved fall whose own count was lost, that none is damage and proves nothing.
  const overNone = baseline === 0 && (trial === null ? !savedAsFall : trial > 0);
  if (savedAsRise(f) || overNone) return 'rise';
  return savedAsFall || trial === 0 ? 'fall' : 'unknown';
}

/**
 * Which way a trial card went, the one answer for every reader (CUL-3618). A saved direction that can be read
 * is the answer. Where it was lost, the card's numbers answer when they prove it. `unknown` may be a fall, so
 * it is withheld where a fall is and is no proven warning; it may be a rise, so it keeps its count.
 */
export function trialWent(f: TrialResponseFinding): 'rise' | 'fall' | 'unknown' {
  if (savedAsRise(f)) return 'rise';
  if (f.comparisonDirection === 'fewer_during_trial') return 'fall';
  const went = damagedTrialWent(f);
  if (went !== 'unknown') return went;
  const { day, baselineDays, trial, baseline } = trialNumbersOf(f);
  if (trial !== null && baseline !== null) {
    // The engine writes the trial's length twice, and the stretch before one is always one length.
    const during = loggedRange(f.trialLoggedDays, Math.max(day ?? 0, daysOf(f.trialWindowDays) ?? 0));
    const before = loggedRange(f.baselineLoggedDays, Math.max(baselineDays ?? 0, TRIAL_RESPONSE_COUNTS_DEFAULTS.baselineDays));
    if (trial / during.most > baseline / before.least) return 'rise';
    if (trial / during.least < baseline / before.most) return 'fall';
  }
  // The engine never writes a fall over two windows logged unlike each other.
  return f.densityComparable === false ? 'rise' : 'unknown';
}

/**
 * The days a window was logged on. The engine compares episodes per LOGGED day (`detectTrialResponse`), so a
 * thinly logged rise can be a fall by the calendar. It never compares over fewer than its floor, so a count or
 * a window under that was lost, and a count over its window means one of them was. A lost part only ever widens
 * the range, so damage can cost the answer and never turn it round.
 */
function loggedRange(logged: unknown, window: number): { least: number; most: number } {
  const least = TRIAL_RESPONSE_COUNTS_DEFAULTS.minLoggingDaysPerWindow;
  const longest = window < least ? MAX_DAYS : window;
  const days = whole(logged, least, MAX_DAYS);
  if (days === null) return { least, most: longest };
  return days > longest ? { least, most: MAX_DAYS } : { least: days, most: days };
}

/** True when a number the card compares by could not be read. */
export function trialNumberLost(f: TrialResponseFinding): boolean {
  const { day, baselineDays, trial, baseline } = trialNumbersOf(f);
  return day === null || baselineDays === null || trial === null || baseline === null;
}

const savedAsRise = (f: TrialResponseFinding): boolean => f.comparisonDirection === 'more_during_trial';

export function trialNumbersOf(f: TrialResponseFinding): TrialNumbers {
  const trial = episodesOf(f.pooledTrialCount);
  return {
    day: daysOf(f.trialDayNumber),
    target: daysOf(f.targetDurationDays),
    baselineDays: daysOf(f.baselineWindowDays),
    // Nothing rises to none, so a rise that says 0 has lost its count.
    trial: trial === 0 && savedAsRise(f) ? null : trial,
    baseline: episodesOf(f.pooledBaselineCount),
  };
}
