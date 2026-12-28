// The clue shelf: what an owner sees under the warnings, night after night.
//
// THE ONE RULE. Warnings are made elsewhere and handed through untouched. This file is told two things
// about them: is tonight a night to call the vet, and does any card up there send her to the vet. The first
// can only make it show LESS of its own list. The second makes it say that the advice comes first, and holds
// back any clue whose message is to wait. It cannot read a warning's words, change one, hide one, or hold one
// back. It is also told when a call was last asked for, so a quiet evening after one does not read as over.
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
export type ShelfMemory = Record<string, { /** When it was first shown saying this. Null while it has only been found on nights that showed no clues. */ first: number | null; title: string; /** The food, medicine or thing it named, and what it said about it. */ at: string; way: string; trail: { at: number; fit: boolean }[]; news: string; newsAt: number }>
/** What the shelf is allowed to know about the Signal above it. */
export interface Above { call: boolean; /** Any card up there is a warning or sends her to the vet. */ warning: boolean; /** The last evening a card asked for a call. */ calledFor?: number | null }
export interface Shelf { /** Said once, over the clues, while the advice above still stands. */ first: string | null; clues: ShelfClue[]; /** Behind "more clues". */ rest: ShelfClue[]; dropped: string[]; memory: ShelfMemory }

/** At most this many on Home, under the warnings. The rest sit behind "more clues". */
export const SHELF_CAP = 2
/** Said once, under the clues, every time any are shown. */
export const SHELF_NOTE = 'Clues can be wrong. Keep food and medicine the same until you have asked your vet.'
/** While a card above sends her to the vet. */
export const FIRST_ABOVE = "The advice above comes first. A clue is never a reason to wait."
/** A clue with nothing new to say for this long steps behind the others. The same alert every night stops
 *  being read; two weeks is the "back to normal" the live cards already use to go quiet. */
export const STALE_DAYS = 14
/** How long after a night that asked for a call the shelf keeps saying so, unless a visit is logged: the week
 *  the live vomiting warning counts over. */
export const CALL_STANDS_DAYS = 7

const LABEL: Record<Clue['points']['way'], string> = {
  comes_first: 'Early clue. Not confirmed', goes_with: 'Early clue. Not confirmed', seen_or_found: 'One question first', fewer: 'Early clue. Not confirmed', more: 'Early clue. Not confirmed', new_before: 'Early clue. Not confirmed', started: 'Early clue. Not confirmed',
  same: 'Four week check', cannot_tell: 'Medicine check', too_soon: 'Medicine check', unseen: 'A blind spot', leaving: 'Please look at this', not_since: 'Please look at this', unweighed: 'A blind spot', too_many: 'Why we can\'t tell',
}

/** A clue that tells her something is wrong now: worse on a medicine, sick just after one, food turned down. It
 *  never steps back for being old. */
const pressing = (c: Clue): boolean => c.points.way === 'more' || c.points.way === 'leaving' || c.points.way === 'not_since' || c.facts.worse === 1 || (c.kind === 'right_after' && c.points.at.startsWith('drug:'))
/** A clue that asks for more time. Under a warning that is the wrong thing to read. */
const asksToWait = (c: Clue): boolean => c.points.way === 'too_soon' && !pressing(c)
/** A clue whose headline is good news, whoever gets the credit for it. */
const goodNews = (c: Clue): boolean => c.points.way === 'fewer' || ['together', 'eased_first', 'stayed_low'].includes(String(c.facts.why ?? ''))

/** Food turned down or a side effect, then things that will not wait, then what has kept coming true, then the rest. */
function rank(c: Clue): number {
  if (pressing(c)) return 0
  if (c.kind === 'what_was_new' || c.kind === 'new_kind') return 1
  if (c.kind === 'cannot_see_eating' || c.kind === 'no_weight') return 2
  if (c.strength === 'firm') return 3
  if (c.points.way === 'fewer' || c.points.way === 'comes_first') return 4
  if (c.points.way === 'too_soon') return 6
  return 5
}

/** It named one food or medicine and now names none, or another of the same sort. Going from "dry food" to one
 *  dry food is not a change of mind. Going from a medicine to anything else always is. */
function changedItsMind(was: string, now: string): boolean {
  if (was === 'any' || was.startsWith(now) || now.startsWith(was)) return false
  return now === 'any' || was.startsWith('drug:') || was.split(':')[0] === now.split(':')[0]
}

/**
 * What is said when a clue comes down. A food is said out loud, since she may have changed something because of it.
 * Food left, a missed pill and a sign that came before go quietly: "don't act on it" would take back "if she leaves
 * most of it, call your vet". A medicine is never taken back either. Whatever the newer logs say, it is still worth
 * telling the vet.
 */
function takenDown(m: ShelfMemory[string]): string[] {
  if (m.way === 'seen_or_found') return [] // it was only a question
  if (m.at.startsWith('drug:')) return [`Newer logs don't line up with "${m.title}". It is still worth telling your vet. Ask before you stop or change it.`]
  if (m.at === 'any' || m.at.startsWith('food:') || m.at.startsWith('form:')) return [`We took down "${m.title}". Newer logs don't fit it. If you changed anything because of it, tell your vet.`]
  return []
}

/** The shelf, or nothing at all. The clue tier runs after the Signal has been made and saved, and nothing that goes
 *  wrong in here may reach it: a clock it can't read, a row it did not expect. */
export function shelfOrNothing(read: () => Known, memory: ShelfMemory, above: Above): Shelf {
  try {
    return shelfFor(read(), memory, above)
  } catch {
    return { first: null, clues: [], rest: [], dropped: [], memory }
  }
}

export function shelfFor(k: Known, memory: ShelfMemory, above: Above): Shelf {
  // Only a clue she has been shown is held on to as it fades. One found on a call night and not shown has to pass
  // the bar again on the first night that shows clues.
  const found = readClues(k, new Set(Object.entries(memory).filter(([, m]) => m.first !== null).map(([key]) => key)))
  const next: ShelfMemory = {}
  const clues = found.map((c): ShelfClue => {
    const was = memory[c.key]
    // A clue found on a call night is not shown, so its score and its age start on the first night it is. They start
    // again when it comes to say something else: "sick after eating" being right is not "after dry food" being right.
    const same = was !== undefined && was.at === c.points.at && was.way === c.points.way
    const first = (same ? was.first : null) ?? (above.call ? null : k.now)
    // Twice as many bouts on a medicine, or since its last dose, is news, even under the same headline.
    const more = c.kind === 'is_it_working' ? Math.floor(Math.log2(1 + Number(c.facts.on ?? c.facts.soFar ?? 0) + Number(c.facts.since ?? 0))) : 0
    const news = `${c.title}|${c.strength}|${c.trail.length}|${more}`
    next[c.key] = { first, title: c.title, at: c.points.at, way: c.points.way, trail: c.trail, news, newsAt: was && was.first !== null && was.news === news ? was.newsAt : k.now }
    const since = first === null ? [] : c.trail.filter((t) => t.at > first)
    const right = since.filter((t) => t.fit).length
    const wrong = since.length - right
    return {
      ...c,
      settle: above.warning && c.above ? c.above : c.settle,
      label: c.strength === 'firm' ? 'Keeps coming true. Still not proof' : LABEL[c.points.way],
      score: first === null || since.length === 0 ? null : `Since we first showed this on ${dateOf(first, k.rec.tz)}: ${right === 0 ? 'not right yet' : `right ${n(right, 'time')}`}, ${wrong === 0 ? 'not wrong yet' : `wrong ${n(wrong, 'time')}`}.`,
    }
  })
  // A clue that was tested again and failed is taken down out loud, and so is a food or medicine it no longer
  // names. One that just went quiet is not. On a call night it waits, and is said on the next night that shows clues.
  const dropped: string[] = []
  for (const [key, m] of Object.entries(memory)) {
    if (key !== 'right_after' && !key.startsWith('day_before:')) continue
    const now = found.find((c) => c.key === key)
    const last = m.trail[m.trail.length - 1]
    const tested = k.bouts(key === 'right_after' ? 'vomit' : key.split(':')[1]).some((b) => last && b.timed && b.at > last.at)
    const gone = m.first !== null && (now ? changedItsMind(m.at, now.points.at) : tested)
    if (!gone) continue
    if (above.call) next[key] = m
    else dropped.push(...takenDown(m))
  }
  if (above.call) return { first: null, clues: [], rest: [], dropped: [], memory: next }

  const old = (c: Clue): boolean => !pressing(c) && k.now - next[c.key].newsAt > STALE_DAYS * DAY
  // Kept one tap away: a gap in the log, a "can't tell", or a rise that began before the medicine did, once it has said
  // the same thing for two weeks. It is still on the vet list. Never one that says fewer meals are going in: a pet eating
  // less for a month is worse news than for a day. And "less of it on this medicine" while a card above still sends her
  // to the vet, since read together the second takes the edge off the first.
  const fewerMeals = (c: Clue): boolean => c.facts.dropped === 1 || c.facts.unlogged === 1
  // Two weeks of the same headline and a clue gives its place to a newer one. Not that one, for the same reason.
  const tired = (c: Clue): boolean => old(c) && !fewerMeals(c)
  const aside = (c: Clue): boolean => (old(c) && !fewerMeals(c) && (c.points.way === 'unseen' || c.points.way === 'unweighed' || (c.points.way === 'cannot_tell' && (!c.facts.why || c.facts.why === 'came_first')))) || (above.warning && goodNews(c))
  const shown = clues.filter((c) => !(above.warning && asksToWait(c))).sort((a, b) => rank(a) + (tired(a) ? 10 : 0) - rank(b) - (tired(b) ? 10 : 0))
  const home = shown.filter((c) => !aside(c)).slice(0, SHELF_CAP)
  const called = above.calledFor ?? null
  const stands = called !== null && k.now - called <= CALL_STANDS_DAYS * DAY && !k.visits.some((v) => k.day(v.at) >= k.day(called))
  const any = shown.length > 0 || dropped.length > 0
  return {
    first: !any ? null : stands ? `On ${dateOf(called, k.rec.tz)} we asked you to call your vet. If you haven't yet, that comes first.` : above.warning ? FIRST_ABOVE : null,
    clues: home, rest: shown.filter((c) => !home.includes(c)), dropped, memory: next,
  }
}

/** What Home gets: the Signal exactly as it was made, and the shelf beside it. */
export function withClues<S>(signal: S, shelf: Shelf): { signal: S; shelf: Shelf } {
  return { signal, shelf }
}
