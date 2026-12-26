// The clue shelf: what an owner sees under the warnings, night after night.
//
// THE ONE RULE. Warnings are made elsewhere and handed through untouched. This file is told two things
// about them: is tonight a night to call the vet, and is any warning up. The first can only make it show
// LESS of its own list. The second can only make it say that the warning comes first. It cannot read a
// warning's words, change one, hide one, or hold one back.
//
// A CLUE KEEPS SCORE. The night a clue first shows is remembered, and every time it is tested after
// that is counted in the open: "since we first showed this on Aug 24, right 3 times, wrong once". A
// clue the next logs go against is taken down, and the shelf says so.

import { dateOf, n, readClues, type Clue } from './clues.ts'
import { DAY, type Known } from './clueRecord.ts'

export interface ShelfClue extends Clue {
  label: string
  /** What happened since it was first shown, in words. Null until it has been tested once. */
  score: string | null
}
/** `news`: what the clue last had to say, and `newsAt`: when it first said that. */
export type ShelfMemory = Record<string, { first: number; title: string; trail: { at: number; fit: boolean }[]; news: string; newsAt: number }>
/** What the shelf is allowed to know about the Signal above it. */
export interface Above { call: boolean; warning: boolean }
export interface Shelf { /** Said once, over the clues, while any warning is up. */ first: string | null; clues: ShelfClue[]; /** Behind "more clues". */ rest: ShelfClue[]; dropped: string[]; memory: ShelfMemory }

/** At most this many on Home, under the warnings. The rest sit behind "more clues". */
export const SHELF_CAP = 2
/** Said once, under the clues, every time any are shown. */
export const SHELF_NOTE = 'Clues can be wrong. Ask your vet before you change a food or a medicine because of one.'
/** A clue with nothing new to say for this long steps behind the others. The same alert every night stops
 *  being read; two weeks is the "back to normal" the live cards already use to go quiet. */
export const STALE_DAYS = 14

const LABEL: Record<Clue['points']['way'], string> = {
  comes_first: 'Early clue. Not confirmed', fewer: 'Early clue. Not confirmed', more: 'Early clue. Not confirmed', new_before: 'Early clue. Not confirmed', started: 'Early clue. Not confirmed',
  same: 'Four week check', cannot_tell: 'Four week check', too_soon: 'Medicine check', unseen: 'A blind spot', unweighed: 'A blind spot', too_many: 'Why we can\'t tell',
}

/** A side effect, then things that will not wait, then what has kept coming true, then the rest. */
function rank(c: Clue): number {
  if (c.points.way === 'more') return 0
  if (c.kind === 'what_was_new' || c.kind === 'new_kind') return 1
  if (c.kind === 'cannot_see_eating' || c.kind === 'no_weight') return 2
  if (c.strength === 'firm') return 3
  if (c.points.way === 'fewer' || c.points.way === 'comes_first') return 4
  if (c.points.way === 'too_soon') return 6
  return 5
}

export function shelfFor(k: Known, memory: ShelfMemory, above: Above): Shelf {
  const found = readClues(k, new Set(Object.keys(memory)))
  const next: ShelfMemory = {}
  const clues = found.map((c): ShelfClue => {
    const was = memory[c.key]
    const first = was?.first ?? k.now
    const news = `${c.title}|${c.strength}|${c.trail.length}`
    next[c.key] = { first, title: c.title, trail: c.trail, news, newsAt: was && was.news === news ? was.newsAt : k.now }
    const since = c.trail.filter((t) => t.at > first)
    const right = since.filter((t) => t.fit).length
    const wrong = since.length - right
    return {
      ...c,
      label: c.strength === 'firm' ? 'Keeps coming true. Still not proof' : LABEL[c.points.way],
      score: since.length === 0 ? null : `Since we first showed this on ${dateOf(first, k.rec.tz)}: right ${n(right, 'time')}, wrong ${n(wrong, 'time')}.`,
    }
  })
  // A clue that was tested again and failed is taken down out loud. One that just went quiet is not.
  const dropped = Object.entries(memory).flatMap(([key, m]) => {
    if (next[key] || (key !== 'right_after' && !key.startsWith('day_before:'))) return []
    const last = m.trail[m.trail.length - 1]
    const recent = k.bouts(key === 'right_after' ? 'vomit' : key.split(':')[1]).some((b) => last && b.at > last.at)
    return recent ? [`We took down "${m.title}". The latest ones did not fit it.`] : []
  })
  const stale = (c: Clue): number => (k.now - next[c.key].newsAt > STALE_DAYS * DAY ? 10 : 0)
  clues.sort((a, b) => rank(a) + stale(a) - rank(b) - stale(b))
  if (above.call) return { first: null, clues: [], rest: [], dropped: [], memory: next }
  return {
    first: above.warning && clues.length > 0 ? 'The advice above comes first. Nothing here changes it.' : null,
    clues: clues.slice(0, SHELF_CAP), rest: clues.slice(SHELF_CAP), dropped, memory: next,
  }
}

/** What Home gets: the Signal exactly as it was made, and the shelf beside it. */
export function withClues<S>(signal: S, shelf: Shelf): { signal: S; shelf: Shelf } {
  return { signal, shelf }
}
