// When a warning on Record counts entries this phone does not hold (CUL-3609).
//
// The warnings are the server's and the entries are the phone's own copy, so a warning can come
// first: another person logged the entries, or this phone is new and still filling. Read alone, the
// page then denied its own warning ("no cough logged" under five days of coughing).
//
// THE COMPARISON is with what the warning itself counted: its window, ending when the server built
// it, with repeats folded as the engine folds them (`generate-signal/detection.ts`, by detector).
// So a phone holding every entry is never behind. A warning carries counts, never ids: whether the
// phone holds FEWER can be known, which ones it lacks cannot. Its days are the server's timezone's, so
// they are compared by the reading that spreads the entries over the most days; its earlier week is
// not compared. A field an older saved warning lacks asks for one entry.
//
// WHILE ANY WARNING IS SHORT every absence on the page says "on this phone" (`hereWords`), which is
// true whichever entries they are, and one line says why.
//
// REMOVED IS NOT ON ITS WAY. A removed entry stays in the local table marked removed, another
// phone's included. With one of those inside the warning's window, or an entry changed since the
// build, the line claims nothing is coming. Neither line says the warning may be wrong.

import { EVENT_TYPES } from '../constants/eventTypes';
import { analyticsMealOfBowl, detectIntakeDeclineRelative } from './analytics';
import { getDb } from './db';
import { isFreeFedIntakeMeal, type FreeFedIntakeSpan } from './freeFedIntake';
import { INTAKE_SCORE } from './intakeEvidence';
import { filterNoun, type HistoryTypeKey, type PopulationRow } from './historyDays';
import { DEFAULT_MEAL_TIMING_CONFIG, collapseEpisodes } from './mealTiming';
import { liveWarnings } from './recordWarning';
import type { CachedFinding, IncidentRedFlagFinding, IntakeDeclineFinding, SignalCacheRow, WeightLossFinding } from './signal';
import { localDayIndexOf, toLocalDayKey } from './utils';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The engine folds a repeat of one vomit inside this (`INCIDENT_RELOG_DEDUP_MS`), measured from the
 *  first. */
// same-minute-ok: the engine's repeat window for a burden count, not History's same-minute rule.
export const RELOG_MS = 60_000;
/** The engine's lookbacks for the warnings that do not carry their own. */
export const EATING_DAYS = 14;
export const GAP_DAYS = 180;
/** An edit this long before the build may have reached the server after it. */
const EDIT_SLACK_DAYS = 1;
/** An entry logged later than this after the build was not in it. The slack is for a phone's clock
 *  that runs ahead; one further ahead reads as short, never as whole. */
const LOGGED_SLACK_MS = 5 * 60_000;

type Row = Pick<PopulationRow, 'eventType' | 'occurredAt' | 'intakeRating' | 'foodType' | 'foodItemId' | 'foodLabel' | 'bowl' | 'hasPhoto' | 'createdAt'>;

/** What this phone holds: the record's own facts (`RecordFacts`). */
export interface Held {
  population: readonly Row[];
  freeFedSpans?: readonly FreeFedIntakeSpan[];
}

/** A warning that counts more than this phone holds. */
export interface ShortWarning {
  /** What it counts, as the page names it. */
  noun: string;
  /** About one entry, named by its time. */
  one: boolean;
  /** Short of photos alone: a photo can be taken off an entry and leave no trace here, so nothing is
   *  ever said to be on its way. */
  photos?: true;
  /** This phone could not tell whether anything is missing. */
  unsure?: true;
  /** Matched as a whole card, so an entry too many here breaks it as one too few does. */
  whole?: true;
  types: readonly string[];
  /** Where its window starts, and when it was built (null when the row does not say). */
  fromMs: number;
  builtMs: number | null;
}

interface Need {
  types: readonly string[];
  fromMs: number;
  /** True when the phone holds what this part of the warning counts. */
  held: boolean;
  one?: true;
  photos?: true;
  unsure?: true;
  whole?: true;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const instant = (v: unknown): number | null => {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

/** On how many days these fall, by the clock that spreads them the most: this phone's, or any other
 *  the server may have counted by. So a phone holding them all is never short of a day. */
function mostDays(times: readonly number[]): number {
  let most = new Set(times.map((ms) => toLocalDayKey(new Date(ms)))).size;
  for (let quarter = -48; quarter <= 56; quarter++) most = Math.max(most, new Set(times.map((ms) => Math.floor((ms + quarter * (HOUR / 4)) / DAY))).size);
  return most;
}

function relogsFolded(times: readonly number[]): number {
  let n = 0;
  let anchor = -Infinity;
  for (const ms of [...times].sort((a, b) => a - b)) {
    if (ms - anchor <= RELOG_MS) continue;
    n += 1;
    anchor = ms;
  }
  return n;
}

function needsOf(f: CachedFinding, { population: rows, freeFedSpans = [] }: Held, toMs: number): Need[] {
  const timesOf = (types: readonly string[]): number[] =>
    rows.filter((r) => types.includes(r.eventType)).map((r) => Date.parse(r.occurredAt)).filter((ms) => Number.isFinite(ms));
  const episodes = (sign: string, days: number, count: unknown, onDays?: unknown): Need => {
    const fromMs = toMs - days * DAY;
    // Folded over everything held, then cut to the window, as the engine does.
    const held = collapseEpisodes(timesOf([sign]).map((ms) => ({ ms })), DEFAULT_MEAL_TIMING_CONFIG.episodeGapHours).flatMap((e) => (e.ms >= fromMs && e.ms <= toMs ? [e.ms] : []));
    return { types: [sign], fromMs, held: held.length >= Math.max(1, num(count) ?? 1) && mostDays(held) >= (num(onDays) ?? 0) };
  };

  // The engine emits it and this build's types do not list it (`gapWarnings`).
  const { type } = f.finding as { type: string };
  if (type === 'gap_shortening') {
    const gap = f.finding as unknown as { symptomType?: unknown; episodeCount?: unknown; recentGapsHours?: unknown };
    const named = Array.isArray(gap.recentGapsHours) ? gap.recentGapsHours.length + 1 : 1;
    return [episodes(typeof gap.symptomType === 'string' ? gap.symptomType : 'vomit', GAP_DAYS, gap.episodeCount ?? named)];
  }
  const { finding } = f;
  switch (finding.type) {
    case 'symptom_worsening':
      return [episodes(finding.symptomType, num(finding.windowDays) ?? 7, finding.currentCount, finding.currentDays)];
    case 'symptom_chronicity':
      return [episodes(finding.symptomType, num(finding.windowDays) ?? 56, finding.episodeCount, finding.symptomDays)];
    case 'symptom_burden': {
      const fromMs = toMs - (num(finding.windowDays) ?? 7) * DAY;
      const times = timesOf([finding.symptomType]).filter((ms) => ms >= fromMs && ms <= toMs);
      return [{ types: [finding.symptomType], fromMs, held: relogsFolded(times) >= Math.max(1, num(finding.count) ?? 1) && mostDays(times) >= (num(finding.days) ?? 0) }];
    }
    case 'incident_red_flag':
      return photoNeeds(finding, rows, timesOf, toMs);
    case 'intake_decline':
      return eatingNeeds(finding, rows, freeFedSpans, toMs, episodes);
    case 'weight_loss':
      return weightNeeds(finding, timesOf(['weight_check']), toMs);
    default:
      return [];
  }
}

function photoNeeds(f: IncidentRedFlagFinding, rows: readonly Row[], timesOf: (types: readonly string[]) => number[], toMs: number): Need[] {
  const types = f.incidentType === 'stool' ? ['stool_normal', 'diarrhea'] : ['vomit'];
  const times = timesOf(types);
  const fromMs = toMs - (num(f.windowDays) ?? 14) * DAY;
  const needs: Need[] = [f.mostRecentFlaggedIso, f.tierIso]
    .map(instant)
    .filter((ms) => ms !== null)
    .map((ms) => ({ types, fromMs: Math.min(fromMs, ms), held: times.includes(ms), one: true }));
  const count = Math.max(1, num(f.flaggedIncidentCount) ?? 1);
  needs.push({ types, fromMs, held: times.filter((ms) => ms >= fromMs).length >= count });
  const photographed = rows.filter((r) => r.hasPhoto && types.includes(r.eventType) && Date.parse(r.occurredAt) >= fromMs).length;
  needs.push({ types, fromMs, held: photographed >= count, photos: true });
  return needs;
}

const MEALS: readonly string[] = ['meal'];
/** Every whole hour (POSIX signs) and the zones between them. */
const OTHER_CLOCKS: readonly string[] = [
  'UTC',
  ...Array.from({ length: 27 }, (_, i) => i - 14).filter((h) => h !== 0).map((h) => `Etc/GMT${h > 0 ? '+' : ''}${h}`),
  'Asia/Kolkata', 'Asia/Kathmandu', 'Asia/Tehran', 'Asia/Yangon', 'Australia/Adelaide', 'Australia/Darwin', 'America/St_Johns', 'Pacific/Chatham',
];
/** One day's ratings for every average that up to four meals can have: the detector reads a low day by
 *  its average alone. */
const DAYS_OF_MEALS: readonly (readonly string[])[] = (() => {
  const byAverage = new Map<string, string[]>();
  const add = (day: string[]): void => {
    if (day.length > 0) {
      const average = (day.reduce((n, rating) => n + INTAKE_SCORE[rating], 0) / day.length).toFixed(6);
      if (!byAverage.has(average)) byAverage.set(average, day);
    }
    if (day.length < 4) for (const rating of Object.keys(INTAKE_SCORE)) if (day.length === 0 || INTAKE_SCORE[rating] >= INTAKE_SCORE[day[day.length - 1]]) add([...day, rating]);
  };
  add([]);
  return [...byAverage.values()];
})();
const POOR: ReadonlySet<string> = new Set(['refused', 'picked', 'some']);

/**
 * Whether this phone's meals give the very card the server gave, by the phone's own copy of the
 * engine's detector (`lib/intakeDeclineParity.test.ts` holds the two together): the same normal, the
 * same low days, the same refused food, over as many meals. A count of poor meals cannot say it: one refused yesterday would
 * stand in for today's, and "Nothing logged yet today" would sit under "refused every meal today".
 *
 * By this phone's days, which the server's nearly always are. Another clock can give the same card
 * too (an owner who travelled, two people on one account), but one can also cut the days so that
 * yesterday's refusal is a day by itself, so a card only another clock gives is not known either way.
 *
 * Nor is one a meal today would leave as it is. With no meal here on the build's day the low days are
 * read a day back, and over a day nobody rated they can give the card today's meals gave. So the
 * question is put again with the meals today could have had (`DAYS_OF_MEALS`).
 */
function sameCard(f: IntakeDeclineFinding, rows: readonly Row[], freeFedSpans: readonly FreeFedIntakeSpan[], toMs: number): Pick<Need, 'held' | 'unsure' | 'whole'> {
  const { baselineScore, recentScore } = f as { baselineScore?: unknown; recentScore?: unknown };
  const same = (saved: unknown, here: number): boolean => num(saved) === null || Math.abs((num(saved) as number) - here) < 1e-9;
  const meals = rows
    .filter((r) => r.eventType === 'meal' && Date.parse(r.occurredAt) <= toMs && Date.parse(r.occurredAt) >= toMs - EATING_DAYS * DAY)
    .map((r) => {
      const ms = Date.parse(r.occurredAt);
      if (r.bowl) return analyticsMealOfBowl(ms, r.intakeRating, r.bowl);
      return { ms, foodItemId: r.foodItemId, foodLabel: r.foodLabel ?? null, foodType: r.foodType, primaryProtein: null, intakeRating: r.intakeRating };
    });
  const words = (label: unknown): string => (typeof label === 'string' ? label.trim().replace(/\s+/g, ' ') : '');
  const gives = (timeZone?: string, more: typeof meals = []): boolean => {
    const here = detectIntakeDeclineRelative({ species: f.species, nowMs: toMs, meals: [...meals, ...more], freeFedSpans, timeZone });
    return here.status === 'watch' && here.flags.some((h) => h.trigger === f.trigger && words(h.refusedFoodLabel) === words(f.refusedFoodLabel) && h.ratedMealsConsidered === f.ratedMealsConsidered && same(baselineScore, h.baselineScore) && same(recentScore, h.recentScore));
  };
  if (gives()) {
    const day = toLocalDayKey(new Date(toMs));
    const ratedToday = meals.some((m) => m.foodType === 'meal' && m.intakeRating !== null && toLocalDayKey(new Date(m.ms)) === day && !isFreeFedIntakeMeal(m.foodItemId, m.ms, freeFedSpans));
    // A refused food's card counts its meals, today's too, so one missing already breaks the match.
    const eitherWay = !ratedToday && f.trigger === 'consecutive_low'
      && DAYS_OF_MEALS.some((ratings) => gives(undefined, ratings.map((intakeRating) => ({ ms: toMs, foodItemId: null, foodLabel: null, foodType: 'meal', primaryProtein: null, intakeRating }))));
    return eitherWay ? { held: false, unsure: true } : { held: true };
  }
  return OTHER_CLOCKS.some((clock) => gives(clock)) ? { held: false, unsure: true } : { held: false, whole: true };
}

function eatingNeeds(f: IntakeDeclineFinding, rows: readonly Row[], freeFedSpans: readonly FreeFedIntakeSpan[], toMs: number, episodes: (sign: string, days: number, count: unknown) => Need): Need[] {
  const ratedAll = rows
    .filter((r) => r.eventType === 'meal' && r.intakeRating !== null)
    .map((r) => ({ ms: Date.parse(r.occurredAt), rating: r.intakeRating as string, treat: r.foodType === 'treat' || r.foodType === 'other' }))
    .filter((r) => Number.isFinite(r.ms));
  const rated = ratedAll.filter((r) => !r.treat);
  const need = (fromMs: number, endMs: number, count: number, which: (rating: string) => boolean = () => true): Need => ({
    types: MEALS,
    fromMs,
    held: rated.filter((r) => r.ms >= fromMs && r.ms <= endMs && which(r.rating)).length >= Math.max(1, count),
  });
  const refused = (rating: string): boolean => rating === 'refused';
  const out: Need[] = [];
  const window = toMs - EATING_DAYS * DAY;
  if (f.trigger === 'sustained_refusal' && f.sustainedRefusal) {
    const { firstIso, endIso, meals } = f.sustainedRefusal;
    out.push(need(instant(firstIso) ?? window, instant(endIso) ?? toMs, num(meals) ?? 1, (r) => POOR.has(r)));
  } else if (f.trigger === 'consecutive_low' || f.trigger === 'refused_normal_food') {
    out.push({ types: MEALS, fromMs: window, ...sameCard(f, rows, freeFedSpans, toMs) });
  } else if (f.trigger !== 'refused_then_vomited') {
    out.push(need(window, toMs, 1));
  }
  // The card's claim, or its extra line. Each vomit has a refusal of its own just before it, and a
  // refused treat is one: the engine times a vomit from anything offered.
  const after = f.refusedThenVomited;
  if (after) {
    const vomits = num(after.episodeCount) ?? 1;
    const first = (instant(after.firstIso) ?? window) - (num(after.windowMinutes) ?? 30) * 60_000;
    out.push(episodes('vomit', EATING_DAYS, vomits), {
      types: MEALS,
      fromMs: first,
      held: ratedAll.filter((r) => r.ms >= first && r.ms <= toMs && refused(r.rating)).length >= vomits,
    });
  }
  return out;
}

function weightNeeds(f: WeightLossFinding, times: readonly number[], toMs: number): Need[] {
  // Each reading's own time, when it was saved with one: a weigh-in the day before is not it.
  const at = [f.latest, f.highBefore].map((p) => instant((p as { occurredAt?: unknown } | undefined)?.occurredAt)).filter((ms) => ms !== null);
  if (at.length === 2) return at.map((ms) => ({ types: ['weight_check'], fromMs: Math.min(ms, toMs), held: times.includes(ms) }));
  const held = times.map((ms) => localDayIndexOf(toLocalDayKey(new Date(ms)))).filter((d) => d !== null);
  const days = [f.latestDay, f.highBeforeDay].map((day) => (typeof day === 'string' ? localDayIndexOf(day) : null)).filter((d) => d !== null);
  if (days.length === 0) return [{ types: ['weight_check'], fromMs: 0, held: held.length > 0 }];
  // The days are the owner's by the server's timezone, which can be a day off this phone's.
  return days.map((day) => ({ types: ['weight_check'], fromMs: Math.min(toMs, (day - 1) * DAY), held: held.some((d) => Math.abs(d - day) <= 1) }));
}

/** The page's own noun, or a plain one for a sign this build has no name for. */
const nounOf = (type: string): string => (type in EVENT_TYPES ? filterNoun({ kind: 'type', type: type as HistoryTypeKey }, 2) : 'entries');

/** The live warnings that count more than these entries hold. */
export function shortWarningsOf(row: SignalCacheRow | null | undefined, held: Held, nowMs: number): ShortWarning[] {
  if (!row) return [];
  const isGap = (f: CachedFinding | null | undefined): boolean => (f?.finding as { type?: unknown } | null | undefined)?.type === 'gap_shortening';
  const live = [...liveWarnings(row.findings, nowMs).said, ...row.findings.filter(isGap)];
  return live.flatMap((f) => {
    // One carried over from an earlier build counted what that build saw.
    const builtMs = instant((f.finding as { carriedFrom?: unknown }).carriedFrom) ?? instant(f.builtAt) ?? instant(row.generatedAt);
    // One logged since then was not counted, and would stand in for one that was.
    const population = held.population.filter((r) => builtMs === null || !(Date.parse(r.createdAt ?? '') > builtMs + LOGGED_SLACK_MS));
    const lacking = needsOf(f, { ...held, population }, builtMs ?? nowMs).filter((n) => !n.held);
    if (lacking.length === 0) return [];
    const types = [...new Set(lacking.flatMap((n) => n.types))];
    const photos = lacking.every((n) => n.photos);
    const unsure = lacking.every((n) => n.unsure);
    return [{
      ...(photos ? { photos } : {}),
      ...(unsure ? { unsure } : {}),
      ...(lacking.some((n) => n.whole) ? { whole: true as const } : {}),
      noun: photos ? 'photos' : types.length === 1 ? nounOf(types[0]) : 'entries',
      one: lacking.some((n) => n.one),
      types,
      fromMs: Math.min(...lacking.map((n) => n.fromMs)),
      builtMs,
    }];
  });
}

/** Whether an entry this warning may have counted was removed, or changed since it was built; and for
 *  a card matched whole, whether one is here that the server may not have had. */
async function touchedHere(petId: string, w: ShortWarning): Promise<boolean> {
  const types = w.types.map(() => '?').join(', ');
  const built = new Date(w.builtMs ?? Date.now()).toISOString();
  const hit = await getDb().getFirstAsync<{ found: number }>(
    `SELECT 1 AS found FROM events e LEFT JOIN meals m ON m.event_id = e.id
      WHERE e.pet_id = ? AND e.event_type IN (${types})
        AND (${w.whole ? '(e.deleted_at IS NULL AND (e.synced = 0 OR m.synced = 0)) OR ' : ''}(e.deleted_at IS NOT NULL AND julianday(e.occurred_at) >= julianday(?))
          OR (e.deleted_at IS NULL AND julianday(e.created_at) < julianday(?)
              AND MAX(julianday(e.updated_at), COALESCE(julianday(m.updated_at), 0)) > MAX(julianday(?) - ${EDIT_SLACK_DAYS}, julianday(e.created_at) + 1.0 / 1440)))
      LIMIT 1`,
    [petId, ...w.types, new Date(w.fromMs).toISOString(), built, built],
  );
  return hit !== null;
}

/** For each, whether its entries may be said to be on their way. No when that could not be read. */
export function readArriving(petId: string, short: readonly ShortWarning[]): Promise<boolean[]> {
  return Promise.all(
    short.map((w) =>
      touchedHere(petId, w).then((touched) => !touched && w.photos === undefined, (e: unknown) => {
        console.warn('[record] could not check for removed entries:', e);
        return false;
      }),
    ),
  );
}

export function behindLine({ noun, one, unsure, whole }: Pick<ShortWarning, 'noun' | 'one' | 'unsure' | 'whole'>, arriving: boolean): string {
  if (unsure || (whole && !arriving)) return `This phone may not have all the ${noun} the warning above counts.`;
  if (one) {
    return arriving
      ? "The warning above is about an entry that hasn't reached this phone yet."
      : "The entry behind the warning above was removed or changed, or isn't on this phone.";
  }
  return arriving ? `The warning above counts ${noun} that haven't reached this phone yet.` : `The warning above counts ${noun} that were removed or changed, or aren't on this phone.`;
}
