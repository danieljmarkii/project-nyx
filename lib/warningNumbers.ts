// A warning's own numbers, checked before its screen prints one or places it on a calendar (CUL-3615).
//
// `ai_signals.findings` is a column its owner can write. A window that was missing, text or huge threw on
// the way to a date, and shut the screen of a warning Home still showed. The readers are the trial card's
// (`lib/trialNumbers.ts`): what they refuse is LOST, and only what needs that number goes. The card, the
// engine's sentence and its ask never do. Pure.
import type { SignalFinding } from './signal';
import { daysOf, episodesOf } from './trialNumbers';

type Read = (n: unknown, card: { trigger?: unknown }) => number | null;

/** A count that cannot be none under a card that fired on it. */
const some: Read = (n) => episodesOf(n) || null;

type Warning = Extract<SignalFinding, { priorityClass: 'safety' }>;
/** `weight_loss` has no screen (it opens the readings), and its kilograms are read by `lib/weightFinding.ts`. */
export type ScreenWarning = Exclude<Warning, { type: 'weight_loss' }>;

/** The server's own sentences: never read for their numbers (`lib/careContext.ts`). */
type Unread = 'careContext';
type HoldsNumber<T> = true extends (
  T extends number ? true : T extends readonly (infer U)[] ? HoldsNumber<U> : T extends object ? { [K in keyof T]-?: HoldsNumber<T[K]> }[keyof T] : false
) ? true : false;
/** A reader for every number in `T`, however deep. Numbers in a list have no reader yet, so a list of
 *  them does not compile until it is given one. */
type Readers<T> = {
  [K in keyof T as K extends Unread ? never : HoldsNumber<T[K]> extends true ? K : never]-?: [Extract<T[K], number>] extends [never]
    ? NonNullable<T[K]> extends readonly unknown[] ? never : Readers<NonNullable<T[K]>>
    : Read;
};

/** Typed from the findings, so a number added to one without a reader here does not compile. */
export const WARNING_NUMBERS: { [T in ScreenWarning['type']]: Readers<Extract<ScreenWarning, { type: T }>> } = {
  symptom_chronicity: {
    episodeCount: some,
    spanDays: episodesOf,
    activeWeeks: some,
    episodeWeeks: some,
    symptomDays: some,
    daysSinceLastEpisode: episodesOf,
    windowDays: daysOf,
    compare: { halfDays: daysOf, recentCount: episodesOf, priorCount: episodesOf, recentLoggingDays: episodesOf, priorLoggingDays: episodesOf },
  },
  symptom_worsening: { currentCount: some, priorCount: episodesOf, currentDays: some, priorDays: episodesOf, windowDays: daysOf },
  symptom_burden: { count: some, days: some, runDays: some, daysSinceRunEnd: episodesOf, windowDays: daysOf },
  incident_red_flag: { flaggedIncidentCount: some, windowDays: daysOf },
  intake_decline: {
    // The engine writes none on the cards that never say it.
    daysBelowBaseline: (n, card) => (card.trigger === 'consecutive_low' ? some(n, card) : episodesOf(n)),
    ratedMealsConsidered: episodesOf,
    refusedThenVomited: { episodeCount: some, dayCount: some, windowMinutes: some },
    sustainedRefusal: { meals: some, refused: episodesOf, picked: episodesOf, some: episodesOf, days: some, windowHours: some, refusedRun: episodesOf },
  },
};

type Table = { [field: string]: Read | Table };

/** Optional numbers an older cache never had: absent is not lost. A null reads as absent where the words
 *  already fall back over one (`chronicityWeeks`, `floorRefusedLast`). */
const absent = (field: string, was: unknown): boolean =>
  was === undefined ? ['episodeWeeks', 'some', 'refusedRun'].includes(field) : was === null && ['episodeWeeks', 'refusedRun'].includes(field);

function mark<T extends object>(held: T, table: Table): T {
  let out = held as Record<string, unknown>;
  for (const [field, read] of Object.entries(table)) {
    const was = out[field];
    let now = was;
    if (typeof read === 'function') {
      if (!absent(field, was) && read(was, held) === null) now = NaN;
    } else if (was != null && typeof was === 'object') {
      now = mark(was, read);
    }
    if (!Object.is(now, was)) out = { ...out, [field]: now };
  }
  return out as T;
}

/**
 * The finding with every number that cannot be read set to NaN: no comparison on one holds, and no words
 * built from one can hide it (`saysLost`). A whole finding comes back as itself.
 */
export function withLostMarked<F extends SignalFinding>(finding: F): F {
  const table = Object.hasOwn(WARNING_NUMBERS, finding.type) ? WARNING_NUMBERS[finding.type as ScreenWarning['type']] : null;
  return table ? mark(finding, table as Table) : finding;
}

/** True when something in it was marked lost. */
export function holdsLost(held: object): boolean {
  return Object.values(held).some((v: unknown) => Number.isNaN(v) || (typeof v === 'object' && v !== null && holdsLost(v)));
}

/** True when words built from a marked finding print a number that could not be read, so they are left
 *  out. Asked of the finding too: a pet may be called NaN. */
export function saysLost(finding: SignalFinding, words: string): boolean {
  return /\bNaN\b/.test(words) && holdsLost(finding);
}

/**
 * The lines to read to a clinic without what could not be read: "5 episodes on NaN days" keeps its 5
 * episodes, "NaN episodes on 4 days" its days. A line with nothing left to say goes.
 */
export function factsLessLost<F extends { label: string; value: string }>(finding: SignalFinding, facts: F[]): F[] {
  return facts.flatMap((f) => {
    if (!saysLost(finding, `${f.label} ${f.value}`)) return [f];
    const value = f.value.replace(/ (?:on|across) [^·]*\bNaN\b[^·]*$/, '').replace(/^(?:at least )?NaN \w+ (?=(?:on|across) )/, '');
    return saysLost(finding, `${f.label} ${value}`) ? [] : [{ ...f, value }];
  });
}
