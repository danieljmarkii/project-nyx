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
 * True for a card saved as a rise, and for one whose own counts say so: more in the trial than before
 * it, unless it was saved as a fall (a longer trial can hold more and still be one). Some over none is a
 * rise whatever was saved. Any other card may be a fall.
 */
export function isTrialRise(f: TrialResponseFinding): boolean {
  if (f.comparisonDirection === 'more_during_trial') return true;
  const [trial, baseline] = [episodesOf(f.pooledTrialCount), episodesOf(f.pooledBaselineCount)];
  if (trial === null || baseline === null || trial <= baseline) return false;
  return baseline === 0 || f.comparisonDirection !== 'fewer_during_trial';
}

/** True when a number the card compares by could not be read. */
export function trialNumberLost(f: TrialResponseFinding): boolean {
  const { day, baselineDays, trial, baseline } = trialNumbersOf(f);
  return day === null || baselineDays === null || trial === null || baseline === null;
}

export function trialNumbersOf(f: TrialResponseFinding): TrialNumbers {
  const trial = episodesOf(f.pooledTrialCount);
  return {
    day: daysOf(f.trialDayNumber),
    target: daysOf(f.targetDurationDays),
    baselineDays: daysOf(f.baselineWindowDays),
    // Nothing rises to none, so a rise that says 0 has lost its count.
    trial: trial === 0 && isTrialRise(f) ? null : trial,
    baseline: episodesOf(f.pooledBaselineCount),
  };
}
