// The maths behind a clue: a bet against luck.
//
// A clue starts with a stake of 1. Each time something informative happens, the stake is multiplied
// by how much better the clue predicted it than luck did. If nothing is really there, the stake is a
// fair game: on average it never grows, so the chance it EVER passes 5 is at most 1 in 5, and the
// chance it ever passes 20 is at most 1 in 20, however many evenings the engine looks (Ville's
// inequality). That is the property a nightly engine needs and an ordinary p value does not have.
//
// Several ideas can be bet on at once by splitting the stake between them, so looking at twenty foods
// costs exactly what it should.

/** How many times likelier the clue says the thing is. Each gets an equal part of the stake. */
export const TIMES_LIKELIER = [3, 6, 12] as const

/** One idea's stake, kept apart for each `TIMES_LIKELIER`. */
export type Stake = number[]
export const newStake = (): Stake => TIMES_LIKELIER.map(() => 1)
export const worth = (s: Stake): number => s.reduce((a, b) => a + b, 0) / s.length

/** `share`: how often luck alone would have put the thing there. `hit`: whether it was. */
export function play(s: Stake, share: number, hit: boolean): Stake {
  return s.map((v, i) => {
    const x = TIMES_LIKELIER[i]
    const base = x * share + 1 - share
    return v * (hit ? x / base : 1 / base)
  })
}

/** How many more hits in a row take the stake from where it is to `target`. */
export function hitsTo(s: Stake, share: number, target: number, weight = 1): number {
  let cur = s
  for (let n = 1; n <= 40; n += 1) {
    cur = play(cur, share, true)
    if (worth(cur) * weight >= target) return n
  }
  return 40
}

/** How many misses in a row take it down to `floor`. */
export function missesTo(s: Stake, share: number, floor: number, weight = 1): number {
  let cur = s
  for (let n = 1; n <= 40; n += 1) {
    cur = play(cur, share, false)
    if (worth(cur) * weight <= floor) return n
  }
  return 40
}

/**
 * How often would the same block of days, slid anywhere else along the record, look at least this
 * good? `mark[i]` is 1 on a day in the block, -1 on a day left out (the run up to it), 0 otherwise,
 * and `count[i]` is that day's bouts; both run over the same logged days in order. Sliding keeps bad
 * weeks together, which a plain count of days does not: a sign that comes in runs makes almost any
 * block look special. `per[i]` is what that day counts for: 1 to count by the day, or its meals to count
 * by the meal.
 */
export function slideShare(mark: readonly number[], count: readonly number[], per?: readonly number[]): { fewer: number; more: number } {
  const n = mark.length
  const nOn = mark.filter((m) => m === 1).length
  const nOff = mark.filter((m) => m === 0).length
  const at = (k: number): number => {
    let on = 0
    let off = 0
    let dOn = per ? 0 : nOn
    let dOff = per ? 0 : nOff
    for (let i = 0; i < n; i += 1) {
      const j = (i + k) % n
      const c = count[j]
      if (per && mark[i] === 1) dOn += per[j]
      else if (per && mark[i] === 0) dOff += per[j]
      if (c === 0) continue
      if (mark[i] === 1) on += c
      else if (mark[i] === 0) off += c
    }
    return (on + 0.5) / Math.max(1, dOn) / ((off + 0.5) / Math.max(1, dOff))
  }
  const seen = at(0)
  let fewer = 1
  let more = 1
  let slides = 1
  for (let k = 5; k <= n - 5; k += 1) {
    const s = at(k)
    slides += 1
    if (s <= seen + 1e-9) fewer += 1
    if (s >= seen - 1e-9) more += 1
  }
  return { fewer: fewer / slides, more: more / slides }
}

/** P(X >= k) for a Poisson count with this mean. */
export function atLeast(k: number, mean: number): number {
  let term = Math.exp(-mean)
  let below = 0
  for (let i = 0; i < k; i += 1) {
    below += term
    term *= mean / (i + 1)
  }
  return Math.max(0, 1 - below)
}

/** P(X >= k) when each of `n` has the same chance `p`. */
export function atLeastOf(k: number, n: number, p: number): number {
  let term = Math.pow(1 - p, n)
  let below = 0
  for (let i = 0; i < k; i += 1) {
    below += term
    term *= ((n - i) / (i + 1)) * (p / (1 - p))
  }
  return Math.max(0, 1 - below)
}

/**
 * Has something started to come more often? A bet that it now comes twice, or five times, as often as it did.
 * `mean` is how many there would be by now at the old pace. For a pet whose pace has not changed it is worth 4
 * at most 1 time in 4, and 20 at most 1 time in 20, however many evenings are looked at. Holding each evening to a
 * plain 1 in 50 found luck in most long courses.
 */
export const jumped = (count: number, mean: number): number => (Math.exp(-mean) * 2 ** count + Math.exp(-4 * mean) * 5 ** count) / 2
