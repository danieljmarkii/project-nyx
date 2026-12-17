// Pins a suite's wall clock to one instant (CUL-3259, after CUL-831 and CUL-832).
//
// A fixture written as a literal date ("a recheck around Oct 28, 2026") rendered by a
// formatter that drops the year only inside the current year passes every day of that
// year, then fails on Jan 1 with nothing changed. These suites pin "now" so the year the
// fixture was written in stays the current one on any calendar, and the weekly Clock
// skew job proves it.
//
// Only Date is faked. Every timer, microtask and animation frame stays real, so `findBy`,
// `waitFor` and the suites' own awaited promises run exactly as before. The pin is armed
// before each test and dropped after it: a test that installs its own fake timers mid-way
// (and restores real ones in its `finally`) never leaks the loss of the pin into the next.
//
// The default instant is local noon on the day these suites were last green on the real
// clock (2026-12-17): every relative fixture they hold was written against a 2026 "now",
// and a local instant keeps the day the same in every CI timezone leg (C-29).

/** Local noon, 2026-12-17: "now" for a suite whose fixtures are written in 2026. */
export const FIXTURE_NOW_2026 = new Date(2026, 11, 17, 12, 0);

const REAL_TIMERS: FakeableAPI[] = [
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'setTimeout',
  'clearTimeout',
];

type FakeableAPI = NonNullable<Parameters<typeof jest.useFakeTimers>[0]> extends infer C
  ? C extends { doNotFake?: ReadonlyArray<infer A> } ? A : never
  : never;

/** Fakes Date alone at `at` for every test in the enclosing describe (or file). */
export function pinSuiteClock(at: Date = FIXTURE_NOW_2026): void {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date(at.getTime()), doNotFake: REAL_TIMERS });
  });
  afterEach(() => {
    jest.useRealTimers();
  });
}
