// The clue shelf: what an owner sees under the warnings, night after night.
//
// THE ONE RULE. Warnings are made elsewhere and handed through untouched. This file is told one thing
// about them (is tonight a night to call the vet?) and can only use it to show LESS of its own list.
// It cannot read a warning's words, change one, hide one, or hold one back.
//
// A CLUE KEEPS SCORE. The night a clue first shows is remembered, and every time it is tested after
// that is counted in the open: "since we first showed this on Aug 24, right 3 times, wrong once". A
// clue the next logs go against is taken down, and the shelf says so.

import { dateOf, n, readClues, type Clue } from './clues.ts'
import type { Known } from './clueRecord.ts'

export interface ShelfClue extends Clue {
  label: string
  /** What happened since it was first shown, in words. Null until it has been tested once. */
  score: string | null
}
export type ShelfMemory = Record<string, { first: number; title: string; trail: { at: number; fit: boolean }[] }>
export interface Shelf { clues: ShelfClue[]; more: number; dropped: string[]; memory: ShelfMemory }

/** At most this many on Home, under the warnings. The rest sit behind "more clues". */
export const SHELF_CAP = 2

const LABEL: Record<Clue['points']['way'], string> = {
  comes_first: 'Early clue. Not confirmed', fewer: 'Early clue. Not confirmed', more: 'Early clue. Not confirmed', new_before: 'Early clue. Not confirmed', started: 'Early clue. Not confirmed',
  same: 'Four week check', cannot_tell: 'Four week check', too_soon: 'Medicine check', unseen: 'A blind spot',
}

/** A side effect, then things that will not wait, then what has kept coming true, then the rest. */
function rank(c: Clue): number {
  if (c.points.way === 'more') return 0
  if (c.kind === 'what_was_new' || c.kind === 'new_kind') return 1
  if (c.kind === 'cannot_see_eating') return 2
  if (c.strength === 'firm') return 3
  if (c.points.way === 'fewer' || c.points.way === 'comes_first') return 4
  if (c.points.way === 'too_soon') return 6
  return 5
}

export function shelfFor(k: Known, memory: ShelfMemory, callTonight: boolean): Shelf {
  const found = readClues(k, new Set(Object.keys(memory)))
  const next: ShelfMemory = {}
  const clues = found.map((c): ShelfClue => {
    const was = memory[c.key]
    const first = was?.first ?? k.now
    next[c.key] = { first, title: c.title, trail: c.trail }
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
    if (next[key] || !key.startsWith('right_after:') && !key.startsWith('day_before:')) return []
    const last = m.trail[m.trail.length - 1]
    const recent = k.bouts(key.startsWith('right_after:') ? 'vomit' : key.split(':')[1]).some((b) => last && b.at > last.at)
    return recent ? [`We took down "${m.title}". The latest ones did not fit it.`] : []
  })
  clues.sort((a, b) => rank(a) - rank(b))
  return callTonight ? { clues: [], more: 0, dropped: [], memory: next } : { clues: clues.slice(0, SHELF_CAP), more: Math.max(0, clues.length - SHELF_CAP), dropped, memory: next }
}

/** What Home gets: the Signal exactly as it was made, and the shelf beside it. */
export function withClues<S>(signal: S, shelf: Shelf): { signal: S; shelf: Shelf } {
  return { signal, shelf }
}
