// A trial card's own numbers, checked before a screen that draws it prints one or places it on a calendar
// (CUL-3599). `InsightCard`'s own face, which no screen draws, still prints some as saved.
//
// `ai_signals.findings` is a column its owner can write. A day count that is missing, text or huge
// threw on the way to a date and took down the page holding the card, or printed as "day null".
// A number this cannot read is null: the caller leaves it out and keeps the card. Pure.
import type { TrialResponseFinding } from './signal';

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
 * a whole one is judged by its rates.
 */
export function damagedTrialWent(f: TrialResponseFinding): 'rise' | 'fall' | 'unknown' {
  const [trial, baseline] = [episodesOf(f.pooledTrialCount), episodesOf(f.pooledBaselineCount)];
  const savedAsFall = f.comparisonDirection === 'fewer_during_trial';
  // Nothing falls from none: under a saved fall whose own count was lost, that none is damage and proves nothing.
  const overNone = baseline === 0 && (trial === null ? !savedAsFall : trial > 0);
  if (savedAsRise(f) || overNone) return 'rise';
  return savedAsFall || trial === 0 ? 'fall' : 'unknown';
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
