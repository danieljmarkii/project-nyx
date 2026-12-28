// What the clue engine reads: one pet's log, as it stood on one evening.
//
// It differs from the live engine's rows in one way that matters: every row keeps the time it was
// TYPED IN beside the time it says it happened. The live Signal never reads the first, so it cannot
// tell a meal logged before a vomit from a meal logged because of it. Round 3 showed that trap makes
// a false food link in a third to most of the pets it touches.
//
// Pure: no imports from the app, no clock, no network. Times are epoch milliseconds.

import { localDayIndex } from '../../lib/utils.ts'

export const MIN = 60_000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR
export const LOOKBACK_DAYS = 180

export type Species = 'cat' | 'dog'
export type Form = 'dry' | 'wet' | 'treat' | 'other'
export type Rating = 'refused' | 'picked' | 'some' | 'most' | 'all'

export interface ClueSign { id: string; type: string; at: number; typed: number; /** Someone can say when it happened (seen, or a fair guess). A found one cannot be timed. */ timed: boolean }
export interface ClueFeed { id: string; at: number; typed: number; food: string; label: string; form: Form; proteins: string[]; rating: Rating | null; /** Logged as a treat, whatever it is made of. */ treat?: boolean }
/** Kibble given as a treat is still dry food to a clue about what comes before a vomit. It is not one of her meals. */
export const isMeal = (f: ClueFeed): boolean => f.form !== 'treat' && !f.treat
export interface ClueDose { at: number; typed: number; drug: string; label: string; taken: 'full' | 'partial' | 'none'; /** A dose size was written down. */ sized?: boolean; /** Ear, eye or skin: it is not judged on what the gut or chest does. */ local?: boolean }
export interface ClueCourse { drug: string; label: string; from: number; to: number | null; typed: number; /** The sign the owner said it is for, when that is a sign the app logs. */ forSign?: string | null; local?: boolean }
export interface ClueWeight { at: number; typed: number; kg: number }
export interface ClueVisit { at: number; typed: number }
export interface CluePhotoFlag { at: number; typed: number; sign: string; flag: 'blood' | 'foreign' }
/** A bowl left down all day. It is never logged as meals, so while it is there nobody can say what was eaten last. */
export interface ClueBowl { food: string; label: string; form: Form; from: number; to: number | null; typed: number }
/** The owner answered "did you see these come up, or find them?". Whatever is still marked as seen by then, she saw. */
export interface ClueAnswer { typed: number; to: 'seen_or_found' }

export interface ClueRecord {
  pet: { name: string; species: Species; sex?: 'female' | 'male' | null; units?: 'lb' | 'kg' }
  tz: string
  signs: ClueSign[]
  feeds: ClueFeed[]
  doses: ClueDose[]
  courses: ClueCourse[]
  weights: ClueWeight[]
  visits: ClueVisit[]
  photoFlags: CluePhotoFlag[]
  /** Everything else the owner logged (looks, check ins, notes): only proof that they were logging. */
  otherLogs: { at: number; typed: number; kind?: string }[]
  /** A visit on the calendar, as of `typed`. */
  booked: { at: number; typed: number }[]
  bowls?: ClueBowl[]
  answers?: ClueAnswer[]
}

/** A sitting: feeds put down within ten minutes of each other. */
export interface Sitting { start: number; end: number; typed: number; /** Every feed in it was typed in within ten minutes of being given. */ live: boolean; forms: Set<Form>; foods: Set<string>; hour: number }

/** The record as it stood at T, with what every clue needs worked out once. */
export interface Known {
  rec: ClueRecord
  now: number
  today: number
  signs: ClueSign[]
  feeds: ClueFeed[]
  doses: ClueDose[]
  courses: ClueCourse[]
  /** Every weight ever logged, however old: "no weight" has to be true. */
  weights: ClueWeight[]
  photoFlags: CluePhotoFlag[]
  visits: ClueVisit[]
  booked: { at: number; typed: number } | null
  /** Bowls she had been told about by now. */
  bowls: ClueBowl[]
  /** When the owner last said which vomits she saw. Everything typed in before it is settled. */
  answeredAt: number
  sittings: Sitting[]
  /** Local days with anything logged other than the sign being asked about: `covered(type)`. */
  covered: (type: string) => Set<number>
  day: (ms: number) => number
  bouts: (type: string) => ClueSign[]
  label: Map<string, string>
}

const SITTING_GAP = 10 * MIN
const LIVE_LAG = 10 * MIN
/** Entries within three hours of the first are one bout. Counted from the first, never from the last: a pet sick every
 *  two hours for two days is not one bout. (The live engine chains from the last, and counts entries where it matters.) */
const BOUT_HOURS = 3 * HOUR

export function knownAt(rec: ClueRecord, T: number): Known {
  const from = T - LOOKBACK_DAYS * DAY
  const see = <R extends { at: number; typed: number }>(rows: R[], back = from): R[] =>
    rows.filter((r) => r.typed <= T && r.at <= T && r.at >= back).sort((a, b) => a.at - b.at || a.typed - b.typed) // at one instant, the one typed in last stands
  const day = dayIn(rec.tz)
  const signs = see(rec.signs)
  const feeds = see(rec.feeds)
  const doses = see(rec.doses)
  const others = see(rec.otherLogs)
  const courses = rec.courses.filter((c) => c.typed <= T && c.from <= T)
  const label = new Map(feeds.map((f) => [f.food, f.label]))

  const sittings: Sitting[] = []
  for (const f of feeds) {
    if (f.rating === 'refused') continue // nothing went in
    const last = sittings[sittings.length - 1]
    if (last && f.at - last.end <= SITTING_GAP) {
      last.end = f.at
      last.typed = Math.max(last.typed, f.typed)
      last.live = last.live && f.typed - f.at <= LIVE_LAG
      last.forms.add(f.form)
      last.foods.add(f.food)
    } else {
      sittings.push({ start: f.at, end: f.at, typed: f.typed, live: f.typed - f.at <= LIVE_LAG, forms: new Set([f.form]), foods: new Set([f.food]), hour: hourOf(f.at, rec.tz) })
    }
  }

  const boutCache = new Map<string, ClueSign[]>()
  const bouts = (type: string): ClueSign[] => {
    const hit = boutCache.get(type)
    if (hit) return hit
    const out: ClueSign[] = []
    let first = -Infinity
    for (const s of signs) {
      if (s.type !== type || s.at - first <= BOUT_HOURS) continue
      out.push(s)
      first = s.at
    }
    boutCache.set(type, out)
    return out
  }

  const coverCache = new Map<string, Set<number>>()
  const covered = (type: string): Set<number> => {
    const hit = coverCache.get(type)
    if (hit) return hit
    const out = new Set<number>()
    for (const f of feeds) out.add(day(f.at))
    for (const d of doses) out.add(day(d.at))
    for (const e of others) out.add(day(e.at))
    for (const s of signs) if (s.type !== type) out.add(day(s.at))
    coverCache.set(type, out)
    return out
  }

  return { rec, now: T, today: day(T), signs, feeds, doses, courses, weights: see(rec.weights, -Infinity), photoFlags: see(rec.photoFlags), visits: rec.visits.filter((v) => v.typed <= T && v.at <= T).sort((a, b) => a.at - b.at), booked: rec.booked.filter((b) => b.typed <= T && b.at > T).sort((a, b) => a.at - b.at)[0] ?? null,
    bowls: (rec.bowls ?? []).filter((b) => b.typed <= T && b.from <= T), answeredAt: Math.max(-Infinity, ...(rec.answers ?? []).filter((a) => a.typed <= T).map((a) => a.typed)), sittings, covered, day, bouts, label }
}

const dayCache = new Map<string, Map<number, number>>()
/** The local calendar day of an instant, remembered: the formatter behind it is slow. */
function dayIn(tz: string): (ms: number) => number {
  if (tz === 'UTC') return (ms) => Math.floor(ms / DAY)
  let c = dayCache.get(tz)
  if (!c) {
    c = new Map()
    dayCache.set(tz, c)
  }
  const cache = c
  return (ms) => {
    let d = cache.get(ms)
    if (d === undefined) {
      d = localDayIndex(ms, tz)
      cache.set(ms, d)
    }
    return d
  }
}

const hourFmt = new Map<string, Intl.DateTimeFormat>()
export function hourOf(ms: number, tz: string): number {
  if (tz === 'UTC') return Math.floor((ms % DAY) / HOUR)
  let f = hourFmt.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' })
    hourFmt.set(tz, f)
  }
  return Number(f.format(ms))
}
