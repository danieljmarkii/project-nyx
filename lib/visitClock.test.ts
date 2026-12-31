// lib/visitClock.ts — when a visit page left open rebuilds itself (CUL-2954). The boundaries
// are derived from the shipped constants (C-34), and the floor instant is checked against the
// predicate the page's sentence asks (`intakeSentenceAt`), never a restatement of it.

import type { SignalFinding } from './signal';
import { NO_GOOD_MEAL_HOURS, STOOD_DOWN_TTL_DAYS, intakeSentenceAt } from './signalCopy';
import {
  PAST_THE_MARK_MS,
  VISIT_REBUILD_CEILING_MS,
  nextLocalMidnightMs,
  nextRebuildAtMs,
  worthRaisingChangesAtMs,
} from './visitClock';

const HOUR = 3_600_000;
// A pinned local instant (C-29): 08:00 on a Wednesday, well clear of midnight.
const NOW = new Date(2026, 11, 2, 8, 0, 0).getTime();

function intake(lastGoodMealMs: number | null, extra: Record<string, unknown> = {}): SignalFinding {
  return {
    type: 'intake_decline',
    priorityClass: 'safety',
    trigger: 'consecutive_low',
    species: 'cat',
    daysBelowBaseline: 1,
    refusedFoodLabel: null,
    allRefused: false,
    noGoodMeal24h: false,
    lastGoodMealIso: lastGoodMealMs === null ? null : new Date(lastGoodMealMs).toISOString(),
    ...extra,
  } as unknown as SignalFinding;
}

const SOFT = 'Nyx has eaten less than usual today — a word with your vet if it carries on.';

describe('worthRaisingChangesAtMs', () => {
  it('names the instant the soft intake sentence becomes the floor ask', () => {
    const last = NOW - 20 * HOUR;
    const f = intake(last);
    const at = worthRaisingChangesAtMs([f], NOW);
    expect(at).toBe(last + NO_GOOD_MEAL_HOURS * HOUR);
    // The page's own sentence: soft a millisecond before, the floor at the instant.
    expect(intakeSentenceAt(f, 'Nyx', SOFT, (at as number) - 1)).toBe(SOFT);
    expect(intakeSentenceAt(f, 'Nyx', SOFT, at as number)).not.toBe(SOFT);
  });

  it('names nothing for a card already on the floor, a dog, or a card with no anchor', () => {
    expect(worthRaisingChangesAtMs([intake(NOW - 30 * HOUR)], NOW)).toBeNull();
    expect(worthRaisingChangesAtMs([intake(NOW - 20 * HOUR, { species: 'dog' })], NOW)).toBeNull();
    // No anchor already counts as the floor (fails toward it): nothing left to move.
    expect(worthRaisingChangesAtMs([intake(null)], NOW)).toBeNull();
  });

  it('a last good meal ahead of the clock is on the floor already, never a mark a day after it (CUL-3617)', () => {
    const f = intake(NOW + 200 * 24 * HOUR);
    expect(intakeSentenceAt(f, 'Nyx', SOFT, NOW)).not.toBe(SOFT);
    expect(worthRaisingChangesAtMs([f], NOW)).toBeNull();
  });

  it('names a stood-down line’s expiry', () => {
    const minted = NOW - 2 * 86_400_000;
    const marker = { type: 'stood_down', stoodDownAt: new Date(minted).toISOString() } as unknown as SignalFinding;
    expect(worthRaisingChangesAtMs([marker], NOW)).toBe(minted + STOOD_DOWN_TTL_DAYS * 86_400_000);
  });

  it('takes the earliest of several, and null for no findings or an unread cache', () => {
    const a = intake(NOW - 23 * HOUR);
    const b = intake(NOW - 10 * HOUR);
    expect(worthRaisingChangesAtMs([b, a], NOW)).toBe(NOW + HOUR);
    expect(worthRaisingChangesAtMs([], NOW)).toBeNull();
    expect(worthRaisingChangesAtMs(null, NOW)).toBeNull();
  });
});

describe('nextRebuildAtMs', () => {
  it('is the earliest future mark, just past it', () => {
    expect(nextRebuildAtMs(NOW, [NOW + 5 * 60_000, NOW + 9 * 60_000])).toBe(NOW + 5 * 60_000 + PAST_THE_MARK_MS);
  });

  it('never waits longer than the ceiling, and ignores past or missing marks', () => {
    expect(nextRebuildAtMs(NOW, [])).toBe(NOW + VISIT_REBUILD_CEILING_MS + PAST_THE_MARK_MS);
    expect(nextRebuildAtMs(NOW, [NOW - 1, null, undefined, Number.NaN, NOW + 10 * HOUR])).toBe(
      NOW + VISIT_REBUILD_CEILING_MS + PAST_THE_MARK_MS,
    );
  });

  it('lands on local midnight when that comes first', () => {
    const lateEvening = new Date(2026, 11, 2, 23, 55, 0).getTime();
    const midnight = nextLocalMidnightMs(lateEvening);
    expect(new Date(midnight).getHours()).toBe(0);
    expect(new Date(midnight).getDate()).toBe(3);
    expect(nextRebuildAtMs(lateEvening, [])).toBe(midnight + PAST_THE_MARK_MS);
  });
});
