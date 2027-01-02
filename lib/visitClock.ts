import type { SignalFinding } from './signal';
import {
  NO_GOOD_MEAL_HOURS,
  STOOD_DOWN_TTL_DAYS,
  intakeMeetsCatFloor,
  isStoodDown,
} from './signalCopy';

// When a visit page left open must rebuild itself (CUL-2954). A focus and a return to the app
// already rebuild it (CUL-2952); a page that simply stays on screen gets neither, and its
// wording moves with the clock: an intake card's softer line is the floor ask once the cat
// passes 24 hours without a good meal, a stood-down line goes at its expiry, a reminder that
// has fired drops off, and at midnight the Booked face is the Today face. So the page arms
// one timer for the EARLIEST of those instants, and a ceiling under them catches any threshold
// this file does not name (the device's own eating check keeps hour windows of its own). A
// spare rebuild is the cheap side: the expensive one is a softer sentence left up.

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** No visit page goes longer than this without a rebuild while it sits open and active. */
export const VISIT_REBUILD_CEILING_MS = 15 * 60_000;

/** A little past each instant, so a timer that fires a hair early still lands after it. */
export const PAST_THE_MARK_MS = 1_000;

/** The next local midnight after `nowMs`. Local, so it is DST-safe. */
export function nextLocalMidnightMs(nowMs: number): number {
  const next = new Date(nowMs);
  next.setHours(24, 0, 0, 0);
  return next.getTime();
}

/**
 * The earliest instant after `nowMs` at which these cached findings would be worded
 * differently, or null when none of them moves on the clock. Read over the findings BEFORE
 * any masking, so a row masked now cannot hide the instant it would come back (a spare
 * rebuild, never a missed one).
 *
 * - An intake card not yet on the floor reaches it `NO_GOOD_MEAL_HOURS` after its last good
 *   meal (`intakeMeetsCatFloor`, the predicate `withIntakeSentencesAt` asks).
 * - A stood-down line goes `STOOD_DOWN_TTL_DAYS` after it was minted (`stoodDownExpired`).
 */
export function worthRaisingChangesAtMs(findings: readonly SignalFinding[] | null | undefined, nowMs: number): number | null {
  if (!findings || !Number.isFinite(nowMs)) return null;
  let earliest: number | null = null;
  const take = (at: number) => {
    if (Number.isFinite(at) && at > nowMs && (earliest === null || at < earliest)) earliest = at;
  };
  for (const f of findings) {
    if (f.type === 'intake_decline') {
      // Already on the floor (or a dog, which never is): nothing on this card gets louder. One there for a
      // meal dated ahead of the clock softens when the clock arrives, and the ceiling catches that.
      if (f.species === 'dog' || intakeMeetsCatFloor(f, nowMs)) continue;
      const anchor = f.lastGoodMealIso ? Date.parse(f.lastGoodMealIso) : Number.NaN;
      take(anchor + NO_GOOD_MEAL_HOURS * HOUR_MS);
    } else if (isStoodDown(f)) {
      take(Date.parse(f.stoodDownAt) + STOOD_DOWN_TTL_DAYS * DAY_MS);
    }
  }
  return earliest;
}

/**
 * When a page open at `nowMs` next rebuilds: the earliest future instant among `marks`, local
 * midnight, and the ceiling, plus `PAST_THE_MARK_MS`. Never more than the ceiling away.
 */
export function nextRebuildAtMs(nowMs: number, marks: readonly (number | null | undefined)[] = []): number {
  let at = Math.min(nextLocalMidnightMs(nowMs), nowMs + VISIT_REBUILD_CEILING_MS);
  for (const m of marks) {
    if (typeof m === 'number' && Number.isFinite(m) && m > nowMs && m < at) at = m;
  }
  return at + PAST_THE_MARK_MS;
}
