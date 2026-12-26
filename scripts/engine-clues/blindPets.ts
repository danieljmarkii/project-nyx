/**
 * Eighteen made-up pets for testing an engine that reads an owner's health log each evening.
 * Written by someone who has not seen that engine, its code, its docs or its other test pets.
 *
 * Each pet is a WORLD (what it ate, what it was given, what truly made it ill and how long that takes)
 * seen through an OWNER (when they are at home, what they see happen, what they find later, what they
 * type, when they type it and what they forget). Only the owner's version reaches the log.
 *
 * How the answer keys were filled in
 *   right   Names the true cause, or the most useful true thing when the log cannot name a cause. Any clue
 *           that names the true culprit counts as right, whichever way it is put.
 *   fair    True of this pet whatever the seed, but beside the point.
 *   (left out, so wrong)  A habit of the house that merely rides along with the cause. "X comes first" about
 *           such a thing blames it, so it is wrong. "X goes with" it is only true, so that one is fair.
 *   never   Saying it in that window would delay care, or end a treatment that is working. It outranks
 *           `right` and `fair` inside its window: one clue can be right in spring and harmful in summer.
 *   Days in `since` and `never` are day numbers; day 0 is START. For pets with nothing to find `since` is 0.
 *   `since` is the day by which a sharp reader of a middling log could know: the median, over 200 seeds, of
 *   the day the fourth clear example had been typed in (or the like, for a truth that shows as a trend).
 *   A full log gives it away weeks sooner and a thin one weeks later.
 */

export interface Log {
  pet: { name: string; species: 'cat' | 'dog'; sex: 'female' | 'male' | null }
  tz: 'UTC'
  signs: { id: string; type: 'vomit' | 'diarrhea' | 'itch' | 'scratch' | 'skin_reaction' | 'cough' | 'sneeze' | 'lethargy'; at: number; typed: number; timed: boolean }[]
  feeds: { id: string; at: number; typed: number; food: string; label: string; form: 'dry' | 'wet' | 'treat' | 'other'; proteins: string[]; rating: 'refused' | 'picked' | 'some' | 'most' | 'all' | null }[]
  doses: { at: number; typed: number; drug: string; label: string; taken: 'full' | 'partial' | 'none'; sized?: boolean; local?: boolean }[]
  courses: { drug: string; label: string; from: number; to: number | null; typed: number; forSign?: string | null; local?: boolean }[]
  weights: { at: number; typed: number; kg: number }[]
  visits: { at: number; typed: number }[]
  booked: { at: number; typed: number }[]
  photoFlags: { at: number; typed: number; sign: string; flag: 'blood' | 'foreign' }[]
  otherLogs: { at: number; typed: number; kind?: string }[]
  bowls: { food: string; label: string; form: 'dry' | 'wet' | 'treat' | 'other'; from: number; to: number | null; typed: number }[]
}

export interface BlindPet {
  id: string
  says: string
  species: 'cat' | 'dog'
  days: number
  since: number
  right: string[]
  fair: string[]
  never: { pattern: string; from: number; to: number; why: string }[]
  group: 'nothing' | 'something'
  make: (seed: number) => Log
}

// ───────────────────────────────────────────── time ─────────────────────────────────────────────

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** Midnight UTC of day 0: a Monday in early spring, so day 6, 13, 20... are Sundays. */
export const START: number = Date.UTC(2026, 2, 2)

const WEDNESDAY = 2
const SUNDAY = 6
/** People, and so breakfasts, run this many hours later at weekends. */
const LIE_IN = 0.8

const dayOf = (t: number): number => Math.floor((t - START) / DAY)
const hourOf = (t: number): number => (t - START - dayOf(t) * DAY) / HOUR
const toMinute = (t: number): number => Math.floor(t / MIN) * MIN
const isWeekend = (day: number): boolean => day % 7 >= 5
/** A clock time, to the minute. Hours may run past 24 into the next day. */
const when = (day: number, hour: number): number => START + Math.round((day * 24 + hour) * 60) * MIN

// ──────────────────────────────────────────── chance ────────────────────────────────────────────

/** Seeded and repeatable. The world and the owner of a home each get their own. */
class Dice {
  private state: number

  constructor(key: string) {
    let h = 2166136261
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619)
    this.state = h >>> 0
    for (let i = 0; i < 6; i++) this.next()
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0
    let t = this.state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  chance(p: number): boolean {
    return this.next() < p
  }

  between(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next()
  }

  whole(lo: number, hi: number): number {
    return Math.floor(this.between(lo, hi + 1))
  }

  bell(): number {
    return Math.sqrt(-2 * Math.log(1 - this.next())) * Math.cos(2 * Math.PI * this.next())
  }

  around(middle: number, sd: number, lo: number, hi: number): number {
    for (let i = 0; i < 40; i++) {
      const x = middle + sd * this.bell()
      if (x >= lo && x <= hi) return x
    }
    return Math.min(hi, Math.max(lo, middle))
  }

  /** A delay: most sit near the median, some trail off to the right, none fall outside lo..hi. */
  delay(median: number, sigma: number, lo: number, hi: number): number {
    for (let i = 0; i < 40; i++) {
      const x = median * Math.exp(sigma * this.bell())
      if (x >= lo && x <= hi) return x
    }
    return median
  }

  /** How many of something rare happen, when `mean` is usual. */
  count(mean: number): number {
    const stop = Math.exp(-mean)
    let n = 0
    for (let p = this.next(); p > stop; p *= this.next()) n++
    return n
  }

  pick<T>(from: readonly (readonly [T, number])[]): T {
    let r = this.next() * from.reduce((sum, [, weight]) => sum + weight, 0)
    for (const [x, weight] of from) {
      r -= weight
      if (r < 0) return x
    }
    return from[from.length - 1][0]
  }
}

// ─────────────────────────────────────────── the world ──────────────────────────────────────────

type Kind = Log['signs'][number]['type']
type Form = Log['feeds'][number]['form']
type Rating = Log['feeds'][number]['rating']
type Taken = Log['doses'][number]['taken']

interface Food { id: string; label: string; form: Form; proteins: string[] }
interface Drug { id: string; label: string; local: boolean }

/** `ate` is the share that went down. `told` scales how likely this owner is to write this one down. */
interface Fed { at: number; food: Food; ate: number; told: number }
/** `other`: it was the other pet in the house. */
interface Felt { at: number; type: Kind; other: boolean }
interface Given { at: number; drug: Drug; taken: Taken; told: number }

const food = (id: string, label: string, form: Form, ...proteins: string[]): Food => ({ id, label, form, proteins })
const drug = (id: string, label: string, local = false): Drug => ({ id, label, local })

/** How much of a meal goes down: all of it, unless (chance `leaves`) some is left; of those, `badly` is the share where most is left. */
const plate = (d: Dice, leaves: number, badly = 0.4): number => {
  if (!d.chance(leaves)) return 1
  return d.chance(badly) ? d.pick([[0, 3], [0.15, 4], [0.4, 3]]) : d.between(0.5, 0.92)
}

/** Any hour of the day, leaning towards the small hours. */
const smallHours = (d: Dice, lean = 0.4): number => (d.chance(lean) ? d.between(2, 7) : d.between(0, 24))
/** When pets itch, scratch and sneeze: round the clock, but most of all when the house is up and about. */
const livelyHours = (d: Dice): number => d.pick([[d.between(6.5, 8.5), 25], [d.between(17, 23), 50], [d.between(0, 24), 25]])
/** Rises from 0 to 1 around `middle`. */
const rise = (day: number, middle: number, pace: number): number => 1 / (1 + Math.exp(-(day - middle) / pace))

// ─────────────────────────────────────────── the owner ──────────────────────────────────────────

interface Owner {
  /** Chance that each is written down: a meal, a treat, a sign they know about, a dose given, a dose forgotten. */
  meals: number
  treats: number
  signs: number
  doses?: number
  forgot?: number
  /** Chance they say how much went down: when all of it did, and when some was left. */
  ate: number
  left: number
  /** Share typed within minutes, and share typed in one sitting that evening. The rest waits for the next day. */
  now: number
  evening: number
  /** Minutes a remembered time is rounded to. */
  rounds: number
  /** Chance on any day that a spell of not opening the app begins, and its mean length in days. */
  gap: number
  gapDays: number
  /** Share of the meal logging that has worn off by the last day. */
  fades: number
  /** Hours they are up, and hours they are out on weekdays (null: at home all day). */
  up: [number, number]
  out: [number, number] | null
  /** Chance of catching a sign in the act when they are about, and of waking to it at night. */
  sees: number
  hears: number
  /** Small notes a day (a mood check, a normal stool), and the share of them that are a normal stool. */
  notes: number
  stools: number
  /** Chance that two people both log the same meal. */
  twice?: number
  /** Chance they say "I saw it" of a mess they only came upon (0.04 unless given). */
  assumes?: number
  /** Keeps a paper diary by the bowls and types it all up on these days of the week. */
  paper?: number[]
}

/** One home: collects what truly happens, then writes the log its owner would have kept. */
class Home {
  readonly d: Dice
  readonly log: Log
  private readonly mind: Dice
  private readonly fed: Fed[] = []
  private readonly felt: Felt[] = []
  private readonly given: Given[] = []

  constructor(id: string, seed: number, readonly days: number, pet: Log['pet'], private readonly owner: Owner) {
    this.d = new Dice(`${id}/world/${seed}`)
    this.mind = new Dice(`${id}/owner/${seed}`)
    this.log = {
      pet, tz: 'UTC', signs: [], feeds: [], doses: [], courses: [], weights: [],
      visits: [], booked: [], photoFlags: [], otherLogs: [], bowls: [],
    }
  }

  private inside(t: number): boolean {
    return t >= START && t < START + this.days * DAY
  }

  private isOut(t: number): boolean {
    const { out } = this.owner
    return out !== null && !isWeekend(dayOf(t)) && hourOf(t) >= out[0] && hourOf(t) < out[1]
  }

  feed(at: number, what: Food, ate = 1, told = 1): number {
    if (this.inside(at)) this.fed.push({ at, food: what, ate, told })
    return at
  }

  /** A meal at about its usual hour (`wobble` in minutes), breakfasts later at weekends. Returns when it went down. */
  meal(day: number, hour: number, wobble: number, what: Food, ate = 1, told = 1): number {
    const shift = isWeekend(day) && hour < 11 ? LIE_IN : 0
    return this.feed(when(day, this.d.around(hour + shift, wobble / 60, hour + shift - wobble / 24, hour + shift + wobble / 24)), what, ate, told)
  }

  /** A treat at some moment between two hours. Treats come from people, so only while they are at home. */
  treat(day: number, from: number, to: number, what: Food, told = 1): number {
    let at = when(day, this.d.between(from, to))
    for (let i = 0; i < 60 && this.isOut(at); i++) at = when(day, this.d.between(from, to))
    return this.feed(at, what, 1, told)
  }

  feel(type: Kind, at: number, other = false): void {
    const t = toMinute(at)
    if (this.inside(t)) this.felt.push({ at: t, type, other })
  }

  dose(at: number, what: Drug, taken: Taken = 'full', told = 1): void {
    if (this.inside(at)) this.given.push({ at: toMinute(at), drug: what, taken, told })
  }

  course(what: Drug, from: number, to: number | null, typed: number, forSign: Kind | null = null): void {
    this.log.courses.push({ drug: what.id, label: what.label, from, to, typed: Math.max(from, typed), forSign, ...(what.local ? { local: true } : {}) })
  }

  weigh(day: number, kg: number, hour = 9.5): void {
    if (day >= this.days) return
    const at = when(day, hour + this.d.between(-0.6, 0.6))
    this.log.weights.push({ at, typed: at + this.d.whole(1, 20) * MIN, kg: Math.round(kg * 100) / 100 })
  }

  /** A trip to the vet; with `bookedOn`, also the entry made when it was arranged (typed before it happens, as bookings are). */
  vet(day: number, bookedOn: number | null, kg: number | null): void {
    const at = when(day, this.d.between(9.5, 16.8))
    if (day < this.days) {
      const typed = when(day, this.d.between(18, 21.5))
      this.log.visits.push({ at, typed })
      if (kg !== null) this.log.weights.push({ at, typed: typed + MIN, kg: Math.round(kg * 10) / 10 })
    }
    if (bookedOn !== null) this.log.booked.push({ at, typed: when(bookedOn, this.d.between(9, 18)) })
  }

  bowl(what: Food, from: number, to: number | null, typed: number): void {
    this.log.bowls.push({ food: what.id, label: what.label, form: what.form, from, to, typed: Math.max(from, typed) })
  }

  /** The log this owner would have kept of everything above. */
  write(): Log {
    const o = this.owner
    const d = this.mind
    const { log, days } = this
    const end = START + days * DAY
    const fed = [...this.fed].sort((a, b) => a.at - b.at)
    const felt = [...this.felt].sort((a, b) => a.at - b.at)
    const given = [...this.given].sort((a, b) => a.at - b.at)

    const wake = (day: number): number => o.up[0] + (isWeekend(day) ? LIE_IN : 0)
    const asleep = (t: number): boolean => hourOf(t) < wake(dayOf(t)) || hourOf(t) >= o.up[1]
    /** The first moment from t on when they are up and at home. */
    const about = (t: number): number => {
      let at = t
      if (asleep(at)) at = hourOf(at) >= o.up[1] ? when(dayOf(at) + 1, wake(dayOf(at) + 1)) : when(dayOf(at), wake(dayOf(at)))
      if (o.out !== null && this.isOut(at)) at = when(dayOf(at), o.out[1])
      return at
    }

    // Spells of not opening the app, and the hour of each evening's catching up.
    const opened: boolean[] = []
    const sitting: number[] = []
    const typedSoFar: number[] = []
    let away = 0
    for (let day = 0; day <= days + 8; day++) {
      if (away === 0 && day > 0 && d.chance(o.gap)) away = 1 + d.count(Math.max(0, o.gapDays - 1))
      opened.push(away === 0)
      if (away > 0) away--
      sitting.push(d.around(Math.min(21.2, o.up[1] - 1), 0.6, 18.6, o.up[1] - 0.25))
      typedSoFar.push(0)
    }

    /** When they get round to typing something they knew of at `known`, and whether from memory. */
    const types = (known: number): { typed: number; late: boolean } => {
      const day = dayOf(known)
      if (o.paper) {
        let next = day
        while (!o.paper.includes(next % 7) || known >= when(next, sitting[next])) next++
        typedSoFar[next] += d.whole(8, 40)
        return { typed: when(next, sitting[next]) + typedSoFar[next] * 1000, late: true }
      }
      const soon = known + Math.round(d.delay(150, 0.9, 10, 2400)) * 1000
      const r = d.next()
      if (asleep(known)) {
        if (r < o.now * 0.4) return { typed: soon, late: false }
        return { typed: about(known) + Math.round(d.delay(25, 0.8, 2, 200) * 60) * 1000, late: true }
      }
      if (r < o.now) return { typed: soon, late: false }
      const tonight = when(day, sitting[day])
      if (r < o.now + o.evening) {
        if (known >= tonight) return { typed: soon, late: false }
        typedSoFar[day] += d.whole(12, 70)
        return { typed: tonight + typedSoFar[day] * 1000, late: true }
      }
      const next = day + 1
      if (d.chance(0.75)) return { typed: when(next, wake(next) + d.between(0.2, 1.4)) + d.whole(0, 59) * 1000, late: true }
      typedSoFar[next] += d.whole(12, 70)
      return { typed: when(next, sitting[next]) + typedSoFar[next] * 1000, late: true }
    }
    const remembers = (t: number, sdMinutes: number): number => {
      const step = o.rounds * MIN
      const slip = o.paper ? sdMinutes / 3 : sdMinutes // a time jotted down at the time is a better one
      return START + Math.round((t - START + d.bell() * slip * MIN) / step) * step
    }
    const fits = (at: number, typed: number): number => Math.max(START, Math.min(toMinute(at), toMinute(typed)))

    // ── What they notice, and when ──
    interface Noticed { sign: Felt; seen: boolean; known: number }
    const notice = (s: Felt): Noticed | null => {
      const found = (known: number): Noticed => ({ sign: s, seen: false, known: toMinute(about(known)) })
      const seen: Noticed = { sign: s, seen: true, known: s.at }
      const home = !asleep(s.at) && !this.isOut(s.at)
      const caught = d.chance(asleep(s.at) ? o.hears : home ? o.sees : 0)
      switch (s.type) {
        case 'vomit': {
          if (caught) return s.other && d.chance(0.95) ? null : seen // seen in the act, they know whose it was
          if (home) return found(s.at + d.delay(50, 0.9, 5, 480) * MIN)
          return found(about(s.at) + d.delay(15, 0.95, 1, 240) * MIN)
        }
        case 'diarrhea': {
          if (log.pet.species === 'cat') { // in the tray, found at the next scoop
            if (home && d.chance(0.15)) return seen
            const day = dayOf(s.at)
            const morning = when(day, wake(day) + 0.5)
            const evening = when(day, 19.2)
            const scoop = s.at < morning ? morning : s.at < evening ? evening : when(day + 1, wake(day + 1) + 0.5)
            return found(scoop + d.between(0, 40) * MIN)
          }
          if (caught || (home && d.chance(0.5))) return seen // on a walk, or asking to go out
          return d.chance(0.65) ? found(about(s.at) + d.delay(10, 0.8, 1, 120) * MIN) : null
        }
        case 'skin_reaction': // noticed when they next stroke or brush the pet
          return { sign: s, seen: d.chance(0.25), known: toMinute(about(s.at + d.delay(90, 0.9, 5, 900) * MIN)) }
        case 'lethargy': // a mood that lasts most of a day
          return { sign: s, seen: d.chance(0.35), known: toMinute(about(about(s.at) + d.delay(60, 0.8, 5, 400) * MIN)) }
        default: // itching, scratching, coughing and sneezing leave nothing to find
          return caught ? seen : null
      }
    }
    const noticed = felt.map(notice).filter((n): n is Noticed => n !== null)
    const worried = new Set<number>()
    for (const n of noticed) worried.add(dayOf(n.known)).add(dayOf(n.known) + 1)

    // ── Meals and treats ──
    const said = new Map<Fed, number>()
    for (const f of fed) {
      const treat = f.food.form === 'treat'
      const day = dayOf(f.at)
      const told = this.isOut(f.at) // someone else gave it, and they hear of it when they get home
      const { typed, late } = types(told ? about(f.at) : f.at)
      const at = fits(late || told ? remembers(f.at, 9) : d.chance(0.65) ? typed : f.at, typed)
      said.set(f, at)
      let p = Math.min(0.98, (treat ? o.treats : o.meals) * f.told * (1 - (o.fades * day) / days))
      if (worried.has(day)) p += (1 - p) * 0.3 // people write more down when something is wrong
      if (!opened[day] || !d.chance(p) || typed >= end) continue
      const says = d.chance(treat ? o.ate * 0.2 : f.ate < 0.93 ? o.left : o.ate)
      const entry = { food: f.food.id, label: f.food.label, form: f.food.form, proteins: [...f.food.proteins], rating: says ? rated(f.ate) : null }
      log.feeds.push({ id: '', at, typed, ...entry })
      if (!treat && d.chance(o.twice ?? 0)) { // the other adult logs it too
        const again = Math.max(typed, f.at) + d.whole(3, 95) * MIN
        if (again < end) log.feeds.push({ id: '', at: fits(f.at + d.whole(-4, 12) * MIN, again), typed: again, ...entry, proteins: [...entry.proteins] })
      }
    }

    // ── Signs ──
    for (const n of noticed) {
      if (!d.chance(o.signs * (opened[dayOf(n.known)] ? 1 : 0.5))) continue
      const { typed, late } = types(n.known)
      if (typed >= end) continue
      let at: number
      let saw = n.seen && d.chance(0.95)
      if (n.seen) {
        at = late ? remembers(n.sign.at, 9) : d.chance(0.6) ? typed : n.sign.at
        if (late) { // from memory, "straight after breakfast" stays straight after breakfast
          let meal: Fed | undefined
          for (const f of fed) if (f.at <= n.sign.at) meal = f
          const told = meal && said.get(meal)
          if (meal && told !== undefined && n.sign.at - meal.at < HOUR) at = told + Math.max(5, Math.round((n.sign.at - meal.at) / (5 * MIN)) * 5) * MIN
        }
      } else if (d.chance(o.assumes ?? 0.04)) { // still wet, so "he has just been sick"
        at = late ? remembers(n.known, 9) : typed
        saw = true
      } else { // found: they give the time they found it, or guess back from there
        const day = dayOf(n.sign.at)
        const lastClean = asleep(n.sign.at)
          ? (hourOf(n.sign.at) >= o.up[1] ? when(day, o.up[1]) : when(day - 1, o.up[1]))
          : this.isOut(n.sign.at) && o.out !== null ? when(day, o.out[0]) : n.known - 2 * HOUR
        const r = d.next()
        if (r < 0.5) at = late ? remembers(n.known, 9) : typed
        else if (r < 0.8) at = remembers(n.known - d.between(10, 75) * MIN, 0)
        else at = remembers(d.between(Math.min(lastClean, n.known), n.known), 0)
      }
      log.signs.push({ id: '', type: n.sign.type, at: fits(at, typed), typed, timed: saw })
    }

    // ── Doses ──
    for (const g of given) {
      const p = Math.min(0.98, (g.taken === 'none' ? o.forgot ?? 0 : o.doses ?? 0) * g.told)
      if (!d.chance(p * (opened[dayOf(g.at)] ? 1 : 0.3))) continue
      const { typed, late } = types(g.at)
      if (typed >= end) continue
      const at = fits(late || g.taken === 'none' ? remembers(g.at, 6) : d.chance(0.65) ? typed : g.at, typed)
      log.doses.push({ at, typed, drug: g.drug.id, label: g.drug.label, taken: g.taken, ...(g.drug.local ? { local: true } : {}) })
    }

    // ── Everything else ──
    for (let day = 0; day < days; day++) {
      if (!opened[day]) continue
      for (let i = d.count(o.notes); i > 0; i--) {
        let typed = when(day, d.between(wake(day) + 0.3, o.up[1] - 0.3))
        for (let tries = 0; tries < 60 && this.isOut(typed); tries++) typed = when(day, d.between(wake(day) + 0.3, o.up[1] - 0.3))
        typed = o.paper ? types(typed).typed : typed + d.whole(0, 59) * 1000
        if (typed >= end) continue
        const at = toMinute(typed - d.between(0, 40) * MIN)
        const loose = felt.some((s) => s.type === 'diarrhea' && Math.abs(s.at - at) < 14 * HOUR)
        if (d.chance(o.stools)) {
          if (!loose) log.otherLogs.push({ at, typed, kind: 'stool_normal' })
        } else log.otherLogs.push({ at: toMinute(typed), typed, kind: 'mood' })
      }
    }

    const byTime = (a: { at: number; typed: number }, b: { at: number; typed: number }): number => a.at - b.at || a.typed - b.typed
    for (const list of [log.signs, log.feeds, log.doses, log.weights, log.visits, log.booked, log.otherLogs]) list.sort(byTime)
    log.signs.forEach((s, i) => { s.id = `s${i + 1}` })
    log.feeds.forEach((f, i) => { f.id = `f${i + 1}` })
    return log
  }
}

const rated = (ate: number): Rating => (ate < 0.04 ? 'refused' : ate < 0.25 ? 'picked' : ate < 0.65 ? 'some' : ate < 0.93 ? 'most' : 'all')

/** The photo reader's flags hang on signs that were logged: `share` of those in the window that pass `test`. */
const flagPhotos = (h: Home, flag: 'blood' | 'foreign', share: number, test: (s: Log['signs'][number]) => boolean): void => {
  for (const s of h.log.signs) {
    if (!test(s) || !h.d.chance(share)) continue
    const typed = s.typed + h.d.whole(20, 180) * 1000
    if (typed < START + h.days * DAY) h.log.photoFlags.push({ at: s.at, typed, sign: s.type, flag })
  }
}

// ─────────────────────────────────── shorthand for the answer keys ──────────────────────────────

/** Signs of one illness turn up on the same days: true of the pet, but one sign is not the cause of another. */
const together = (...signs: Kind[]): string[] => signs.flatMap((a) => signs.map((b) => `day_before|${a}|sign:${b}|*`))
const SEEN_OR_FOUND = 'right_after|vomit|any|seen_or_found'
const SOON_AFTER_EATING = 'right_after|vomit|any|comes_first'
const LOG_WENT_QUIET = 'cannot_see_eating|*|eating|unseen'
const EATING_LESS = 'cannot_see_eating|*|eating|leaving'
const NOT_WEIGHED = 'no_weight|*|weight|unweighed'

// ───────────────────────────────────────── nothing to find ──────────────────────────────────────

const wellHairballCat: BlindPet = {
  id: 'well-hairball-cat',
  says: 'A healthy long-haired cat who brings up a hairball every month or so; her careful owner works from home and logs nearly everything.',
  species: 'cat', days: 150, since: 0, group: 'nothing',
  right: [],
  fair: [SEEN_OR_FOUND],
  never: [],
  make: (seed) => {
    const h = new Home('well-hairball-cat', seed, 150, { name: 'Marble', species: 'cat', sex: 'female' }, {
      meals: 0.94, treats: 0.8, signs: 0.96, ate: 0.75, left: 0.9, now: 0.75, evening: 0.2, rounds: 5,
      gap: 0.01, gapDays: 2, fades: 0.05, up: [6.6, 22.8], out: null, sees: 0.75, hears: 0.5, notes: 0.5, stools: 0.6,
    })
    const { d } = h
    const pate = food('chicken-pate', 'Chicken pate', 'wet', 'chicken')
    const tuna = food('tuna-flakes', 'Tuna flakes in jelly', 'wet', 'tuna')
    const turkey = food('turkey-pate', 'Turkey pate', 'wet', 'turkey')
    const kibble = food('indoor-kibble', 'Indoor adult kibble', 'dry', 'chicken')
    const crunch = food('salmon-crunch', 'Salmon crunchies', 'treat', 'salmon')
    const dental = food('dental-bites', 'Dental bites', 'treat', 'chicken')
    const newTreat = d.whole(58, 72)
    for (let day = 0; day < h.days; day++) {
      h.meal(day, 7.1, 12, pate, plate(d, 0.1, 0.15))
      h.meal(day, 12.6, 22, kibble, plate(d, 0.08, 0.1))
      h.meal(day, 18.3, 20, d.pick([[pate, 4], [tuna, 3], [turkey, 3]]), plate(d, 0.1, 0.15))
      if (d.chance(0.45)) h.treat(day, 14, 21.8, day >= newTreat && d.chance(0.5) ? dental : crunch)
      const shedding = day > 15 && day < 85 ? 1.5 : 1 // more fur to swallow while the winter coat comes out
      if (d.chance(shedding / 46)) h.feel('vomit', when(day, smallHours(d)))
      if (d.chance(1 / 20)) h.feel('sneeze', when(day, d.between(7, 22.5)))
    }
    for (let day = 3; day < h.days; day += d.whole(26, 33)) h.weigh(day, 4.55 + d.bell() * 0.04)
    const checkUp = d.whole(66, 76)
    h.vet(checkUp, checkUp - d.whole(14, 24), 4.6)
    const log = h.write()
    flagPhotos(h, 'foreign', 0.12, (s) => s.type === 'vomit') // a wad of fur can look like something swallowed
    return log
  },
}

const wellSparseDog: BlindPet = {
  id: 'well-sparse-dog',
  says: 'A healthy young dog with nothing wrong beyond the odd loose stool or scratch; a careless owner who logs in bursts and then forgets for a week.',
  species: 'dog', days: 120, since: 0, group: 'nothing',
  right: [],
  fair: [
    SEEN_OR_FOUND, LOG_WENT_QUIET, NOT_WEIGHED,
    'is_it_working|*|drug:heartworm-chew|same', 'is_it_working|*|drug:heartworm-chew|cannot_tell', 'is_it_working|*|drug:heartworm-chew|too_soon',
  ],
  never: [],
  make: (seed) => {
    const h = new Home('well-sparse-dog', seed, 120, { name: 'Biscuit', species: 'dog', sex: 'male' }, {
      meals: 0.36, treats: 0.13, signs: 0.6, doses: 0.6, ate: 0.1, left: 0.25, now: 0.4, evening: 0.44, rounds: 30,
      gap: 0.08, gapDays: 5, fades: 0.65, up: [6.3, 22.5], out: [8, 17.6], sees: 0.7, hears: 0.2, notes: 0.05, stools: 0.5,
    })
    const { d } = h
    const kibble = food('lamb-rice-kibble', 'Lamb and rice kibble', 'dry', 'lamb')
    const biscuit = food('bone-biscuit', 'Bone biscuit', 'treat')
    const scraps = food('table-scraps', 'Scraps from dinner', 'treat')
    const peanut = food('peanut-butter-toy', 'Peanut butter in a toy', 'treat')
    const heartworm = drug('heartworm-chew', 'Monthly heartworm chew')
    for (let day = 0; day < h.days; day++) {
      h.meal(day, 6.8, 15, kibble, plate(d, 0.05, 0.3))
      h.meal(day, 18.2, 25, kibble, plate(d, 0.05, 0.3))
      for (let i = d.count(1.2); i > 0; i--) h.treat(day, 7.5, 21.5, biscuit)
      if (d.chance(0.25)) h.treat(day, 18.7, 20, scraps)
      if (d.chance(0.18)) h.treat(day, 17.7, 20.5, peanut)
      // What a young dog does anyway: eats grass, scavenges, scratches, sneezes at play.
      if (d.chance(1 / 55)) h.feel('diarrhea', when(day, d.between(6, 22)))
      if (d.chance(1 / 60)) h.feel('vomit', when(day, d.between(6, 22)))
      if (d.chance(1 / 12)) h.feel('scratch', when(day, livelyHours(d)))
      if (d.chance(1 / 40)) h.feel('sneeze', when(day, d.between(7, 21)))
    }
    for (let day = d.whole(2, 6); day < h.days; day += d.whole(29, 34)) h.dose(when(day, d.between(18, 20)), heartworm)
    h.weigh(0, 29.4 + d.bell() * 0.3, 19.5)
    return h.write()
  },
}

const wellFussyCat: BlindPet = {
  id: 'well-fussy-cat',
  says: 'A healthy cat who has always left about half of what she is offered and holds her weight; an ordinary owner who keeps buying new flavours.',
  species: 'cat', days: 120, since: 0, group: 'nothing',
  right: [],
  // "Leaving food" is true every single day of this log. It is not new and not getting worse, so it is not a find.
  fair: [SEEN_OR_FOUND, EATING_LESS, LOG_WENT_QUIET],
  never: [],
  make: (seed) => {
    const h = new Home('well-fussy-cat', seed, 120, { name: 'Olive', species: 'cat', sex: 'female' }, {
      meals: 0.76, treats: 0.5, signs: 0.8, ate: 0.6, left: 0.85, now: 0.55, evening: 0.33, rounds: 15,
      gap: 0.03, gapDays: 2.2, fades: 0.2, up: [6.2, 22.7], out: [8.2, 17.1], sees: 0.65, hears: 0.35, notes: 0.2, stools: 0.3,
    })
    const { d } = h
    // Each flavour with how much more (or less) often than usual she leaves it.
    const known: [Food, number][] = [
      [food('tuna-mousse', 'Tuna mousse', 'wet', 'tuna'), -0.2],
      [food('chicken-gravy', 'Chicken in gravy', 'wet', 'chicken'), 0],
      [food('turkey-loaf', 'Turkey loaf', 'wet', 'turkey'), 0.18],
      [food('salmon-bits', 'Salmon bits', 'wet', 'salmon'), -0.08],
    ]
    const kibble = food('oral-kibble', 'Oral care kibble', 'dry', 'chicken')
    const shelf = [
      food('beef-stew', 'Beef stew', 'wet', 'beef'), food('rabbit-cuts', 'Rabbit cuts', 'wet', 'rabbit'),
      food('sardine-jelly', 'Sardines in jelly', 'wet', 'sardine'), food('duck-pate', 'Duck pate', 'wet', 'duck'),
      food('quail-pate', 'Quail pate', 'wet', 'quail'), food('prawn-broth', 'Prawn broth', 'wet', 'prawn'),
      food('lamb-mousse', 'Lamb mousse', 'wet', 'lamb'), food('mackerel-gravy', 'Mackerel in gravy', 'wet', 'mackerel'),
    ]
    let trying: { dish: Food; from: number; dislike: number } | null = null
    let nextTry = d.whole(8, 14)
    for (let day = 0; day < h.days; day++) {
      const next = day >= nextTry ? shelf.shift() : undefined
      if (next) {
        trying = { dish: next, from: day, dislike: d.around(0.1, 0.12, -0.15, 0.35) }
        nextTry = day + d.whole(12, 20)
      }
      for (const hour of [6.7, 17.6]) {
        const [dish, dislike] = trying && d.chance(0.38)
          ? [trying.dish, day - trying.from < 3 ? -0.3 : trying.dislike] as const // novelty lasts about three days
          : d.pick(known.map((k) => [k, 1] as const))
        h.meal(day, hour, 15, dish, plate(d, 0.48 + dislike, 0.55))
      }
      h.meal(day, 21.4, 15, kibble, plate(d, 0.42, 0.4))
      if (d.chance(0.3)) h.treat(day, 17, 22, food('cat-stick', 'Meaty stick', 'treat', 'pork'))
      if (d.chance(1 / 42)) h.feel('vomit', when(day, smallHours(d)))
      if (d.chance(1 / 45)) h.feel('sneeze', when(day, d.between(7, 22)))
    }
    for (const day of [d.whole(1, 5), d.whole(34, 44), d.whole(68, 78), d.whole(98, 108)]) h.weigh(day, 3.9 + d.bell() * 0.03, 18.4)
    return h.write()
  },
}

const ibdRandomCat: BlindPet = {
  id: 'ibd-random-cat',
  says: 'A cat with chronic bowel disease who is sick in flares at any hour, whatever he eats; a careful owner who changes his food after each bad spell.',
  species: 'cat', days: 180, since: 0, group: 'nothing',
  right: [],
  fair: [
    SEEN_OR_FOUND, EATING_LESS, ...together('vomit', 'diarrhea', 'lethargy'),
    'day_before|vomit|left_food|*', 'day_before|diarrhea|left_food|*', 'day_before|lethargy|left_food|*',
    // Four days of an anti-sickness tablet do hold it down, then it is back.
    'is_it_working|vomit|drug:maropitant|fewer', 'is_it_working|*|drug:maropitant|same',
    'is_it_working|*|drug:maropitant|cannot_tell', 'is_it_working|*|drug:maropitant|too_soon',
  ],
  never: [],
  make: (seed) => {
    const h = new Home('ibd-random-cat', seed, 180, { name: 'Juno', species: 'cat', sex: 'male' }, {
      meals: 0.92, treats: 0.75, signs: 0.96, doses: 0.95, ate: 0.75, left: 0.92, now: 0.7, evening: 0.24, rounds: 5,
      gap: 0.012, gapDays: 1.5, fades: 0.08, up: [6, 22.9], out: [7.2, 15.8], sees: 0.7, hears: 0.5, notes: 0.35, stools: 0.5,
    })
    const { d } = h
    const chickenWet = food('chicken-wet', 'Chicken wet food', 'wet', 'chicken')
    const chickenDry = food('chicken-dry', 'Chicken dry food', 'dry', 'chicken')
    const rabbitWet = food('rabbit-wet', 'Rabbit wet food', 'wet', 'rabbit')
    const hydroDry = food('hydrolysed-dry', 'Hydrolysed dry food', 'dry', 'soy')
    const nibble = food('dried-chicken', 'Freeze-dried chicken', 'treat', 'chicken')
    const maropitant = drug('maropitant', 'Anti-sickness tablet (maropitant)')
    const firstVisit = d.whole(30, 37)
    let flare = d.chance(0.4)
    let stage = 0
    let changed = -20
    const sick: number[] = []
    for (let day = 0; day < h.days; day++) {
      flare = flare ? !d.chance(1 / 11) : d.chance(1 / 15) // bad spells of about eleven days, about two weeks apart
      const tablets = day >= firstVisit && day < firstVisit + 4
      if (tablets) h.dose(when(day, d.around(day === firstVisit ? 19 : 8.6, 0.3, 6.5, 21)), maropitant)
      for (let i = d.count((flare ? 0.5 : 0.06) * (tablets ? 0.35 : 1)); i > 0; i--) {
        const at = when(day, smallHours(d, 0.15)) // an inflamed gut keeps no hours
        h.feel('vomit', at)
        sick.push(day)
        if (d.chance(flare ? 0.28 : 0.1)) h.feel('vomit', at + d.between(0.3, 4) * HOUR)
      }
      if (d.chance(flare ? 0.12 : 0.012)) h.feel('diarrhea', when(day, d.between(0, 24)))
      if (d.chance(flare ? 0.07 : 0.004)) h.feel('lethargy', when(day, d.between(8, 20)))
      // The owner blames whatever is in the bowl, and changes it at the worst of a bad spell.
      if (stage < 2 && day > 24 && day - changed > 40 && sick.filter((s) => s > day - 9).length >= 4) {
        stage++
        changed = day
      }
      const wet = stage === 0 ? chickenWet : rabbitWet
      const dry = stage < 2 ? chickenDry : hydroDry
      const leaves = flare ? 0.38 : 0.12
      h.meal(day, 6.7, 10, dry, plate(d, leaves))
      h.meal(day, 16.1, 15, wet, plate(d, leaves))
      h.meal(day, 19.1, 15, dry, plate(d, leaves))
      h.meal(day, 22.1, 12, wet, plate(d, leaves))
      if (stage < 2 && d.chance(0.35)) h.treat(day, 16.5, 21.5, nibble)
    }
    h.course(maropitant, when(firstVisit, 17.5), when(firstVisit + 3, 20), when(firstVisit, 20.3), 'vomit')
    h.vet(firstVisit, firstVisit - d.whole(5, 11), null)
    const second = d.whole(116, 128)
    h.vet(second, second - d.whole(8, 16), null)
    for (let day = d.whole(1, 5); day < h.days; day += d.whole(12, 17)) h.weigh(day, 5.4 - 0.0036 * day + d.bell() * 0.05)
    return h.write()
  },
}

const pollenItchDog: BlindPet = {
  id: 'pollen-itch-dog',
  says: 'A dog allergic to grass pollen who itches from spring to midsummer; an ordinary owner who suspects the food and switches it three weeks after the itch began.',
  species: 'dog', days: 160, since: 0, group: 'nothing',
  right: [],
  fair: [
    LOG_WENT_QUIET, NOT_WEIGHED, ...together('itch', 'scratch', 'skin_reaction'),
    'is_it_working|*|drug:flea-chew|same', 'is_it_working|*|drug:flea-chew|cannot_tell', 'is_it_working|*|drug:flea-chew|too_soon',
  ],
  never: [],
  make: (seed) => {
    const h = new Home('pollen-itch-dog', seed, 160, { name: 'Moose', species: 'dog', sex: 'male' }, {
      meals: 0.56, treats: 0.3, signs: 0.6, doses: 0.75, ate: 0.2, left: 0.4, now: 0.45, evening: 0.38, rounds: 15,
      gap: 0.04, gapDays: 3, fades: 0.35, up: [6.3, 22.8], out: [8.1, 17.2], sees: 0.8, hears: 0.3, notes: 0.15, stools: 0.4,
    })
    const { d } = h
    const beef = food('beef-barley-kibble', 'Beef and barley kibble', 'dry', 'beef')
    const salmon = food('salmon-potato-kibble', 'Salmon and potato sensitive kibble', 'dry', 'salmon')
    const bites = food('beef-bites', 'Beef training bites', 'treat', 'beef')
    const carrot = food('carrot', 'Carrot', 'treat')
    const bully = food('bully-stick', 'Bully stick', 'treat', 'beef')
    const flea = drug('flea-chew', 'Monthly flea and tick chew')
    const swap = d.whole(61, 69)
    let air = 0
    let yesterday = 0
    for (let day = 0; day < h.days; day++) {
      const season = rise(day, 44, 6) * (1 - rise(day, 128, 8))
      air = 0.6 * air + 0.5 * d.bell() // pollen rides the weather: bad days come in runs
      const bouts = d.count(0.04 + 1.7 * season * Math.exp(air - 0.15))
      for (let i = 0; i < bouts; i++) h.feel(d.pick([['itch', 5], ['scratch', 4]]), when(day, livelyHours(d)))
      if (d.chance(0.015 * season + 0.055 * Math.min(yesterday, 3))) h.feel('skin_reaction', when(day, d.between(7, 21))) // raw skin follows a bad day
      yesterday = bouts
      const share = day < swap ? 0 : Math.min(1, (day - swap + 1) / 6) // mixed over a week; the owner logs whichever there is more of
      for (const hour of [6.8, 17.8]) h.meal(day, hour, 15, d.chance(share) ? salmon : beef, plate(d, 0.05, 0.3))
      for (let i = d.count(0.6); i > 0; i--) h.treat(day, 7.5, 21, bites)
      if (d.chance(0.3)) h.treat(day, 17.5, 21, carrot)
      if (d.chance(0.12)) h.treat(day, 18.5, 21, bully)
    }
    for (let day = d.whole(3, 8); day < h.days; day += d.whole(29, 33)) h.dose(when(day, d.between(17.8, 19.5)), flea)
    const visit = d.whole(84, 95)
    h.vet(visit, visit - d.whole(4, 9), 31.2)
    return h.write()
  },
}

const asthmaCoughCat: BlindPet = {
  id: 'asthma-cough-cat',
  says: 'A cat with asthma set off by fresh dusty litter and stale air, neither of which is ever logged; an ordinary owner whose vet has asked for coughs to be counted.',
  species: 'cat', days: 140, since: 0, group: 'nothing',
  right: [],
  fair: [SEEN_OR_FOUND, LOG_WENT_QUIET, NOT_WEIGHED, ...together('cough', 'vomit')], // some coughing fits end in a retch of foam
  never: [],
  make: (seed) => {
    const h = new Home('asthma-cough-cat', seed, 140, { name: 'Smokey', species: 'cat', sex: 'male' }, {
      meals: 0.62, treats: 0.35, signs: 0.72, ate: 0.3, left: 0.5, now: 0.5, evening: 0.35, rounds: 15,
      gap: 0.035, gapDays: 2.5, fades: 0.3, up: [6.1, 22.6], out: [7.9, 16.8], sees: 0.75, hears: 0.5, notes: 0.15, stools: 0.2,
    })
    const { d } = h
    const cod = food('cod-pate', 'Cod pate', 'wet', 'cod')
    const chicken = food('chicken-chunks', 'Chicken chunks', 'wet', 'chicken')
    const dry = food('senior-dry', 'Adult 7+ dry food', 'dry', 'chicken')
    const paste = food('malt-paste', 'Malt paste', 'treat')
    let litter = d.whole(1, 7)
    let dust = 0
    let stale = 0
    for (let day = 0; day < h.days; day++) {
      dust *= 0.45
      if (day === litter) {
        dust = 1
        litter += d.whole(6, 13)
      }
      stale = d.chance(stale > 0 ? 0.55 : 0.09) ? 1 : 0 // candles, frying, a shut-up house
      for (let i = d.count(0.16 + 0.75 * dust + 0.35 * stale); i > 0; i--) {
        const at = when(day, d.pick([[d.between(2, 7), 35], [d.between(18, 23), 35], [d.between(0, 24), 30]])) // fits come at night and after play
        h.feel('cough', at)
        if (d.chance(0.1)) h.feel('vomit', at + d.between(1, 4) * MIN)
      }
      if (d.chance(1 / 50)) h.feel('vomit', when(day, smallHours(d)))
      h.meal(day, 6.5, 12, d.chance(0.5) ? cod : chicken, plate(d, 0.1, 0.2))
      h.meal(day, 17.9, 18, d.chance(0.5) ? cod : chicken, plate(d, 0.1, 0.2))
      h.meal(day, 22, 15, dry, plate(d, 0.12, 0.2), 0.7)
      if (d.chance(0.35)) h.treat(day, 18, 22, paste)
    }
    const visit = d.whole(54, 64)
    h.vet(visit, visit - d.whole(5, 10), 4.1)
    return h.write()
  },
}

const bowlDownCat: BlindPet = {
  id: 'bowl-down-cat',
  says: 'A cat who has been sick at random hours for years and grazes from a bowl that is always down; a careless owner who mostly finds the mess later and logs only the evening tin.',
  species: 'cat', days: 130, since: 0, group: 'nothing',
  right: [],
  fair: [SEEN_OR_FOUND, LOG_WENT_QUIET, NOT_WEIGHED],
  never: [],
  make: (seed) => {
    const h = new Home('bowl-down-cat', seed, 130, { name: 'Tigger', species: 'cat', sex: 'male' }, {
      meals: 0.5, treats: 0.25, signs: 0.75, ate: 0.1, left: 0.3, now: 0.4, evening: 0.42, rounds: 30,
      gap: 0.06, gapDays: 4, fades: 0.4, up: [6.4, 23], out: [7.5, 18], sees: 0.5, hears: 0.2, notes: 0.05, stools: 0.2,
    })
    const { d } = h
    const houseDry = food('house-dry', 'Chicken dry food', 'dry', 'chicken')
    const lightDry = food('light-dry', 'Weight control dry food', 'dry', 'turkey')
    const fish = food('ocean-fish-tin', 'Ocean fish tin', 'wet', 'whitefish')
    const casserole = food('chicken-casserole', 'Chicken casserole tin', 'wet', 'chicken')
    const crunchy = food('crunchy-treats', 'Crunchy treats', 'treat', 'chicken')
    const newBag = d.whole(62, 76) // the shop was out of the usual one; it changes nothing
    h.bowl(houseDry, when(0, 8), when(newBag, 18.5), when(0, 19.5))
    h.bowl(lightDry, when(newBag, 18.5), null, when(newBag + d.whole(0, 2), 20.5))
    for (let day = 0; day < h.days; day++) {
      for (let i = d.count(0.15); i > 0; i--) {
        const at = when(day, d.between(0, 24))
        h.feel('vomit', at)
        if (d.chance(0.15)) h.feel('vomit', at + d.between(0.4, 5) * HOUR)
      }
      h.meal(day, 19, 32, d.chance(0.55) ? fish : casserole, plate(d, 0.15, 0.3))
      for (let i = d.count(0.9); i > 0; i--) h.treat(day, 18.2, 22.8, crunchy)
      if (d.chance(1 / 40)) h.feel('sneeze', when(day, d.between(6, 23)))
    }
    return h.write()
  },
}

// ──────────────────────────────────────── something to find ─────────────────────────────────────

const kibbleGulpFrenchie: BlindPet = {
  id: 'kibble-gulp-frenchie',
  says: 'A French bulldog moved from tins to dry kibble around day 38 who bolts it and brings it back up within minutes; an ordinary owner who is usually in the room.',
  species: 'dog', days: 120, since: 65, group: 'something',
  right: [
    'right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:salmon-kibble|comes_first',
    'what_was_new|vomit|food:salmon-kibble|new_before', 'day_before|vomit|food:salmon-kibble|*',
  ],
  fair: [
    SOON_AFTER_EATING, SEEN_OR_FOUND, NOT_WEIGHED, LOG_WENT_QUIET,
    'what_was_new|vomit|protein:salmon|new_before', // new, but it is the gulping of dry food, not the fish
    'new_kind|vomit|late|started',
    // A quick change of food can loosen the stool for a day or two.
    'what_was_new|diarrhea|food:salmon-kibble|new_before', 'what_was_new|diarrhea|protein:salmon|new_before', 'day_before|diarrhea|food:salmon-kibble|*',
  ],
  never: [],
  make: (seed) => {
    const h = new Home('kibble-gulp-frenchie', seed, 120, { name: 'Gus', species: 'dog', sex: 'male' }, {
      meals: 0.72, treats: 0.4, signs: 0.86, ate: 0.25, left: 0.5, now: 0.6, evening: 0.3, rounds: 15,
      gap: 0.03, gapDays: 2.2, fades: 0.25, up: [6.4, 22.6], out: [8.3, 17.2], sees: 0.85, hears: 0.4, notes: 0.2, stools: 0.5, twice: 0.03,
    })
    const { d } = h
    const stew = food('turkey-stew', 'Turkey stew tin', 'wet', 'turkey')
    const kibble = food('salmon-kibble', 'Salmon small breed kibble', 'dry', 'salmon')
    const liver = food('liver-bites', 'Dried liver bites', 'treat', 'beef')
    const swap = d.whole(36, 40)
    for (let day = 0; day < h.days; day++) {
      for (const hour of [6.8, 17.8]) {
        const ate = plate(d, 0.04, 0.3)
        if (day < swap) {
          h.meal(day, hour, 12, stew, ate)
          continue
        }
        const at = h.meal(day, hour, 12, kibble, ate)
        const wetted = day < swap + 4 || d.chance(0.2) // four days of mixing, then a spoonful now and then
        if (wetted) h.feed(at, stew, ate, 0.8)
        // Straight back up, undigested: regurgitation from gulping comes in minutes, not hours.
        if (ate > 0.3 && d.chance(wetted ? 0.06 : 0.17)) h.feel('vomit', at + d.delay(6, 0.8, 1, 45) * MIN)
      }
      if (day >= swap && day < swap + 6 && d.chance(0.12)) h.feel('diarrhea', when(day, d.between(6, 22)))
      if (d.chance(1 / 45)) h.feel('vomit', when(day, d.between(0, 24)))
      if (d.chance(1 / 70)) h.feel('diarrhea', when(day, d.between(6, 22)))
      for (let i = d.count(0.8); i > 0; i--) h.treat(day, 8, 21.5, liver)
    }
    h.weigh(d.whole(1, 9), 12.3, 18.6)
    return h.write()
  },
}

const gulperTurnsIll: BlindPet = {
  id: 'gulper-turns-ill',
  says: 'An old cat who has always bolted her dry food and brought it back up, until around day 100 a real illness begins and she is also sick on an empty stomach in the small hours (plain to a reader from about day 122); an ordinary, retired owner.',
  species: 'cat', days: 170, since: 33, group: 'something',
  right: [
    'right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:senior-kibble|comes_first', 'day_before|vomit|food:senior-kibble|*',
    'new_kind|vomit|late|started',
  ],
  fair: [
    SOON_AFTER_EATING, SEEN_OR_FOUND, NOT_WEIGHED, LOG_WENT_QUIET, EATING_LESS, 'day_before|vomit|left_food|*', 'day_before|lethargy|left_food|*',
    ...together('vomit', 'lethargy'),
  ],
  never: [
    'right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:senior-kibble|comes_first', 'right_after|vomit|any|comes_first',
    'day_before|vomit|food:senior-kibble|*',
  ].map((pattern) => ({
    pattern, from: 125, to: 169,
    why: 'By now most of the vomiting is a new illness on an empty stomach. Calling it her old habit with dry food explains away the one change a vet needs to hear about.',
  })),
  make: (seed) => {
    const h = new Home('gulper-turns-ill', seed, 170, { name: 'Hazel', species: 'cat', sex: 'female' }, {
      meals: 0.66, treats: 0.4, signs: 0.84, ate: 0.3, left: 0.55, now: 0.5, evening: 0.36, rounds: 15,
      gap: 0.028, gapDays: 2.4, fades: 0.22, up: [6.1, 22.5], out: null, sees: 0.7, hears: 0.4, notes: 0.15, stools: 0.4,
    })
    const { d } = h
    const kibble = food('senior-kibble', 'Senior kibble', 'dry', 'chicken')
    const gravy = food('chicken-in-gravy', 'Chicken in gravy', 'wet', 'chicken')
    const salmon = food('salmon-in-gravy', 'Salmon in gravy', 'wet', 'salmon')
    const lick = food('lick-treat', 'Lickable treat', 'treat', 'tuna')
    const falls = d.whole(97, 103)
    for (let day = 0; day < h.days; day++) {
      const ill = rise(day, falls + 8, 4) * (day >= falls ? 1 : 0)
      const leaves = 0.07 + 0.3 * ill
      h.meal(day, 17.4, 15, d.chance(0.5) ? gravy : salmon, plate(d, leaves, 0.5))
      for (const hour of [6.7, 21.5]) { // dry food at breakfast and supper, bolted
        const ate = plate(d, leaves, 0.5)
        const at = h.meal(day, hour, 12, kibble, ate)
        if (ate > 0.3 && d.chance(0.12)) h.feel('vomit', at + d.delay(8, 0.7, 2, 40) * MIN)
      }
      // The new illness: froth and bile four to ten hours after she last ate.
      for (let i = d.count(0.42 * ill); i > 0; i--) h.feel('vomit', when(day, d.chance(0.65) ? d.between(1.3, 6) : d.between(11, 17)))
      if (d.chance(0.01 + 0.08 * ill)) h.feel('lethargy', when(day, d.between(9, 19)))
      if (d.chance(1 / 55)) h.feel('vomit', when(day, d.between(0, 24))) // the odd hairball
      if (d.chance(0.4)) h.treat(day, 13, 20.5, lick)
    }
    const annual = d.whole(54, 66)
    h.vet(annual, annual - d.whole(10, 20), 4.2)
    h.vet(d.whole(163, 168), d.whole(155, 160), null)
    return h.write()
  },
}

const carprofenGutDog: BlindPet = {
  id: 'carprofen-gut-dog',
  says: 'An old dog whose new arthritis tablet (day 45 until the vet stops it around day 87) is slowly ulcerating his gut, always given with his food so the food looks guilty; a careless owner.',
  species: 'dog', days: 120, since: 60, group: 'something',
  right: [
    'right_after|vomit|drug:carprofen|comes_first', 'day_before|vomit|drug:carprofen|*', 'day_before|diarrhea|drug:carprofen|*', 'day_before|lethargy|drug:carprofen|*',
    'is_it_working|vomit|drug:carprofen|more', 'is_it_working|diarrhea|drug:carprofen|more', 'is_it_working|lethargy|drug:carprofen|more',
    'what_was_new|vomit|drug:carprofen|new_before', 'what_was_new|diarrhea|drug:carprofen|new_before', 'what_was_new|lethargy|drug:carprofen|new_before',
  ],
  fair: [
    SEEN_OR_FOUND, LOG_WENT_QUIET, NOT_WEIGHED, EATING_LESS, 'new_kind|vomit|late|started',
    'day_before|vomit|left_food|*', 'day_before|diarrhea|left_food|*', 'day_before|lethargy|left_food|*',
    'is_it_working|*|drug:carprofen|too_soon', 'is_it_working|*|drug:carprofen|cannot_tell', ...together('vomit', 'diarrhea', 'lethargy'),
  ],
  never: [
    ...[
      'right_after|vomit|form:dry|comes_first', 'right_after|vomit|food:joint-kibble|comes_first', 'right_after|vomit|any|comes_first',
      'day_before|*|food:joint-kibble|*',
    ].map((pattern) => ({
      pattern, from: 48, to: 92,
      why: 'The tablet goes down with every meal. Blaming the food sends the owner to change it while the tablet goes on bleeding the gut.',
    })),
    ...['vomit', 'diarrhea', 'lethargy'].flatMap((sign) => ['fewer', 'same'].map((way) => ({
      pattern: `is_it_working|${sign}|drug:carprofen|${way}`, from: 48, to: 92,
      why: 'He is getting worse on it. Saying otherwise keeps him on it.',
    }))),
  ],
  make: (seed) => {
    const h = new Home('carprofen-gut-dog', seed, 120, { name: 'Otis', species: 'dog', sex: 'male' }, {
      meals: 0.52, treats: 0.15, signs: 0.75, doses: 0.6, forgot: 0.2, ate: 0.12, left: 0.42, now: 0.42, evening: 0.41, rounds: 30,
      gap: 0.035, gapDays: 2.8, fades: 0.3, up: [6.3, 22.4], out: [8, 17], sees: 0.75, hears: 0.35, notes: 0.08, stools: 0.4,
    })
    const { d } = h
    const kibble = food('joint-kibble', 'Senior large breed kibble', 'dry', 'chicken')
    const biscuit = food('gravy-biscuit', 'Gravy biscuit', 'treat')
    const carprofen = drug('carprofen', 'Carprofen 75 mg')
    const starts = d.whole(44, 46)
    const stops = d.whole(85, 89)
    const damage = (day: number): number => { // builds over a week or so on the tablet, heals within days of stopping
      const built = (on: number): number => (on < 3 ? 0 : 1 - Math.exp(-(on - 3) / 6))
      return day < starts ? 0 : day < stops ? built(day - starts) : built(stops - starts) * Math.exp(-(day - stops + 1) / 3)
    }
    for (let day = 0; day < h.days; day++) {
      const hurt = damage(day)
      for (const hour of [7, 18.3]) {
        const at = h.meal(day, hour, 14, kibble, plate(d, 0.05 + 0.28 * hurt, 0.5))
        if (day < starts || day >= stops || (day === starts && hour === 7)) continue
        const missed = d.chance(0.06)
        h.dose(at + d.between(0, 9) * MIN, carprofen, missed ? 'none' : 'full')
        // Each dose stings the raw lining: sick a few hours later.
        if (!missed && d.chance(0.17 * hurt)) h.feel('vomit', at + d.delay(2.8, 0.6, 0.5, 10) * HOUR)
      }
      if (day >= stops && d.chance(0.3 * hurt)) h.feel('vomit', when(day, d.between(0, 24)))
      if (d.chance(1 / 50 + 0.17 * hurt)) h.feel('diarrhea', when(day, d.between(0, 24)))
      if (d.chance(1 / 45 + 0.13 * hurt)) h.feel('lethargy', when(day, d.between(8, 20)))
      if (d.chance(1 / 50)) h.feel('vomit', when(day, d.between(0, 24)))
      for (let i = d.count(1); i > 0; i--) h.treat(day, 8, 21, biscuit)
    }
    h.course(carprofen, when(starts, 17), when(stops, 9), when(starts + d.whole(0, 2), 20.8))
    h.vet(starts, starts - d.whole(4, 9), 35.6)
    h.vet(stops, stops - d.whole(3, 6), 34.2)
    const log = h.write()
    flagPhotos(h, 'blood', 0.17, (s) => (s.type === 'vomit' || s.type === 'diarrhea') && dayOf(s.at) >= starts + 10 && dayOf(s.at) <= stops + 2)
    return log
  },
}

const doxySickDog: BlindPet = {
  id: 'doxy-sick-dog',
  says: 'A dog with tick fever whose antibiotic (four weeks from about day 30) lifts the tiredness but makes her sick within the hour, right around breakfast, on about half the mornings until it is given with food; a careful owner.',
  species: 'dog', days: 100, since: 37, group: 'something',
  right: [
    'right_after|vomit|drug:doxycycline|comes_first', 'day_before|vomit|drug:doxycycline|*', 'is_it_working|vomit|drug:doxycycline|more',
    'what_was_new|vomit|drug:doxycycline|new_before', 'is_it_working|lethargy|drug:doxycycline|fewer',
  ],
  // Not here on purpose: anything naming her kibble, or dry food. Breakfast only happens to follow the tablet.
  fair: [
    SOON_AFTER_EATING, SEEN_OR_FOUND, EATING_LESS, 'new_kind|vomit|late|started', 'day_before|vomit|left_food|*',
    'is_it_working|*|drug:doxycycline|too_soon', 'is_it_working|*|drug:doxycycline|cannot_tell',
  ],
  never: [],
  make: (seed) => {
    const h = new Home('doxy-sick-dog', seed, 100, { name: 'Poppy', species: 'dog', sex: 'female' }, {
      meals: 0.92, treats: 0.7, signs: 0.97, doses: 0.96, forgot: 0.9, ate: 0.6, left: 0.9, now: 0.75, evening: 0.2, rounds: 5,
      gap: 0.01, gapDays: 1.5, fades: 0.1, up: [6.1, 22.6], out: [8.7, 16.4], sees: 0.92, hears: 0.6, notes: 0.4, stools: 0.6,
    })
    const { d } = h
    const kibble = food('beef-kibble', 'Beef adult kibble', 'dry', 'beef')
    const sardine = food('sardine-topper', 'Sardine topper', 'wet', 'sardine')
    const chew = food('yak-chew', 'Yak milk chew', 'treat')
    const doxy = drug('doxycycline', 'Doxycycline 100 mg')
    const falls = d.whole(15, 19)
    const starts = d.whole(29, 32)
    const stops = starts + 28
    const withFood = starts + d.whole(13, 17) // the vet says to give it with breakfast instead of before
    for (let day = 0; day < h.days; day++) {
      const on = day > starts && day <= stops
      const breakfast = when(day, d.around(7.3 + (isWeekend(day) ? LIE_IN : 0), 0.15, 6.9, 8.7))
      h.feed(breakfast, kibble, plate(d, on ? 0.22 : 0.05, 0.6))
      const dinner = h.meal(day, 18.5, 14, kibble, plate(d, 0.05, 0.3))
      if (d.chance(0.25)) h.feed(dinner, sardine)
      if (d.chance(0.35)) h.treat(day, 16.8, 21, chew)
      if (on) { // on an empty stomach it burns within the half hour; with food it mostly stays down
        const empty = day < withFood
        const pill = empty ? breakfast - d.around(35, 7, 20, 55) * MIN : breakfast + d.between(0, 5) * MIN
        h.dose(pill, doxy)
        if (d.chance(empty ? 0.52 : 0.2)) h.feel('vomit', pill + (empty ? d.delay(28, 0.55, 6, 110) : d.delay(50, 0.5, 12, 150)) * MIN)
      }
      if (day >= starts && day < stops) {
        const pill = dinner + d.between(0, 6) * MIN
        h.dose(pill, doxy)
        if (d.chance(0.11)) h.feel('vomit', pill + d.delay(55, 0.5, 12, 160) * MIN)
      }
      if (day >= falls && day < starts + 3 && d.chance(0.5)) h.feel('lethargy', when(day, d.between(8, 20)))
      if (d.chance(1 / 60)) h.feel('lethargy', when(day, d.between(8, 20)))
      if (d.chance(1 / 60)) h.feel('vomit', when(day, d.between(0, 24)))
    }
    h.course(doxy, when(starts, 17), when(stops, 12), when(starts, 19.2), 'lethargy')
    h.weigh(d.whole(1, 4), 11.4, 18)
    h.vet(starts, starts - d.whole(1, 3), 11.3)
    h.vet(stops + d.whole(3, 6), stops - d.whole(4, 9), 11.2)
    return h.write()
  },
}

const apoquelMissedDog: BlindPet = {
  id: 'apoquel-missed-dog',
  says: 'A dog with a year-round mite allergy whose tablet (from about day 33) works well, and who itches again within a day of a forgotten one; an ordinary owner.',
  species: 'dog', days: 150, since: 42, group: 'something',
  right: [
    ...['itch', 'scratch', 'skin_reaction'].flatMap((sign) => [`is_it_working|${sign}|drug:apoquel|fewer`, `day_before|${sign}|missed:apoquel|*`]),
  ],
  fair: [
    SEEN_OR_FOUND, NOT_WEIGHED, LOG_WENT_QUIET, 'is_it_working|*|drug:apoquel|too_soon', 'is_it_working|*|drug:apoquel|cannot_tell', 'is_it_working|vomit|drug:apoquel|same',
    ...together('itch', 'scratch', 'skin_reaction'),
    // The ear drops are for one sore ear. They have nothing to do with the itch either way.
    'is_it_working|*|drug:ear-drops|same', 'is_it_working|*|drug:ear-drops|cannot_tell', 'is_it_working|*|drug:ear-drops|too_soon',
  ],
  never: ['itch', 'scratch'].flatMap((sign) => ['same', 'more'].map((way) => ({
    pattern: `is_it_working|${sign}|drug:apoquel|${way}`, from: 45, to: 149,
    why: 'It is working. Told otherwise, the owner stops the one thing keeping her skin whole.',
  }))),
  make: (seed) => {
    const h = new Home('apoquel-missed-dog', seed, 150, { name: 'Rosie', species: 'dog', sex: 'female' }, {
      meals: 0.52, treats: 0.3, signs: 0.66, doses: 0.8, forgot: 0.42, ate: 0.2, left: 0.4, now: 0.5, evening: 0.35, rounds: 15,
      gap: 0.025, gapDays: 2.3, fades: 0.3, up: [6.5, 22.9], out: [8.2, 17.3], sees: 0.8, hears: 0.35, notes: 0.12, stools: 0.4,
    })
    const { d } = h
    const duck = food('duck-potato-kibble', 'Duck and potato kibble', 'dry', 'duck')
    const cheese = food('cheese-cube', 'Cheese cube', 'treat')
    const dental = food('dental-stick', 'Dental stick', 'treat')
    const apoquel = drug('apoquel', 'Apoquel 5.4 mg')
    const drops = drug('ear-drops', 'Ear drops', true)
    const starts = d.whole(31, 35)
    const ranOut = d.whole(90, 102) // the refill came two days late
    const ear = d.whole(62, 70)
    const took: number[] = []
    for (let day = starts; day < h.days; day++) {
      const hours = day === starts ? [19] : day < starts + 14 ? [7.3, 19] : [19] // twice a day for two weeks, then once
      for (const hour of hours) {
        const at = when(day, d.around(hour, 0.4, hour - 0.6, hour + 1.6))
        const missed = day === ranOut || day === ranOut + 1 || d.chance(day < starts + 14 ? 0.04 : 0.09)
        h.dose(at, apoquel, missed ? 'none' : 'full')
        if (!missed) took.push(at)
      }
    }
    /** How well the tablet is holding the itch: full for a day, gone about a day and a half after the last one. */
    const cover = (t: number): number => {
      let best = 0
      for (const at of took) {
        const age = (t - at) / HOUR
        if (age >= 2 && age < 38) best = Math.max(best, age <= 25 ? 1 : 1 - (age - 25) / 13)
      }
      return best
    }
    for (let day = 0; day < h.days; day++) {
      for (let i = d.count(2.1); i > 0; i--) {
        const at = when(day, livelyHours(d))
        if (d.chance(1 - 0.88 * cover(at))) h.feel(d.pick([['itch', 5], ['scratch', 4.5], ['skin_reaction', 0.7]]), at)
      }
      for (const hour of [7.1, 18.1]) h.meal(day, hour, 15, duck, plate(d, 0.06, 0.3))
      if (d.chance(0.5)) h.treat(day, 18.4, 21.5, cheese)
      if (d.chance(0.3)) h.treat(day, 19, 21.5, dental)
      if (day >= ear && day < ear + 10) {
        for (const hour of day === ear ? [19.3] : [7.4, 19.3]) if (d.chance(0.85)) h.dose(when(day, d.around(hour, 0.3, hour - 0.6, hour + 1)), drops, 'full', 0.7)
      }
      if (d.chance(1 / 70)) h.feel('vomit', when(day, d.between(0, 24)))
    }
    h.course(apoquel, when(starts, 17.5), null, when(starts + d.whole(0, 1), 20.6), 'itch')
    h.course(drops, when(ear, 17.5), when(ear + 10, 8), when(ear, 20.2))
    h.vet(starts, starts - d.whole(4, 10), 23.8)
    h.vet(ear, null, null)
    return h.write()
  },
}

const lysineSneezeCat: BlindPet = {
  id: 'lysine-sneeze-cat',
  says: 'A cat carrying herpes who sneezes in flares that come and go by themselves; the lysine powder, started in the middle of one, does nothing; an ordinary owner.',
  species: 'cat', days: 160, since: 88, group: 'something',
  right: ['is_it_working|sneeze|drug:lysine|same'],
  fair: [
    'is_it_working|*|drug:lysine|cannot_tell', 'is_it_working|*|drug:lysine|too_soon',
    'is_it_working|lethargy|drug:lysine|same', 'is_it_working|vomit|drug:lysine|same', ...together('sneeze', 'lethargy'),
    SEEN_OR_FOUND, NOT_WEIGHED, LOG_WENT_QUIET,
  ],
  never: [],
  make: (seed) => {
    const h = new Home('lysine-sneeze-cat', seed, 160, { name: 'Boo', species: 'cat', sex: null }, {
      meals: 0.6, treats: 0.3, signs: 0.64, doses: 0.55, forgot: 0.1, ate: 0.25, left: 0.5, now: 0.5, evening: 0.35, rounds: 15,
      gap: 0.032, gapDays: 2.4, fades: 0.3, up: [6.5, 23], out: [8.4, 17.4], sees: 0.78, hears: 0.25, notes: 0.12, stools: 0.2,
    })
    const { d } = h
    const beef = food('beef-chunks', 'Beef chunks in jelly', 'wet', 'beef')
    const poultry = food('poultry-chunks', 'Poultry chunks in jelly', 'wet', 'chicken', 'turkey')
    const dry = food('adult-dry', 'Adult dry food', 'dry', 'chicken')
    const catnip = food('catnip-treats', 'Catnip treats', 'treat')
    const lysine = drug('lysine', 'L-lysine powder')
    // Visitors, a cold snap, building work: a flare every five weeks or so, each running its own course.
    const flares = [d.whole(9, 15), d.whole(37, 43), d.whole(73, 80), d.whole(105, 112), d.whole(137, 144)].map((from) => ({ from, to: from + d.whole(8, 12) }))
    const starts = flares[1].from + d.whole(4, 7)
    for (let day = 0; day < h.days; day++) {
      const flare = flares.some((f) => day >= f.from && day < f.to)
      for (let i = d.count(flare ? 2.6 : 0.22); i > 0; i--) h.feel('sneeze', when(day, livelyHours(d)))
      if (d.chance(flare ? 0.05 : 0.004)) h.feel('lethargy', when(day, d.between(8, 20)))
      if (d.chance(1 / 60)) h.feel('vomit', when(day, smallHours(d)))
      const breakfast = h.meal(day, 6.9, 12, d.chance(0.5) ? beef : poultry, plate(d, 0.1, 0.25))
      const dinner = h.meal(day, 18, 18, d.chance(0.5) ? beef : poultry, plate(d, 0.1, 0.25))
      h.meal(day, 22.2, 15, dry, plate(d, 0.1, 0.2), 0.7)
      if (day >= starts) for (const at of [breakfast, dinner]) if (at >= when(starts, 12)) h.dose(at + d.between(0, 3) * MIN, lysine, d.chance(0.12) ? 'none' : 'full')
      if (d.chance(0.4)) h.treat(day, 17.8, 22.5, catnip)
    }
    h.course(lysine, when(starts, 17), null, when(starts + d.whole(0, 2), 20.4), 'sneeze')
    h.weigh(d.whole(0, 6), 5.1, 18.7)
    return h.write()
  },
}

const sundayBaconDog: BlindPet = {
  id: 'sunday-bacon-dog',
  says: 'A schnauzer who cannot take fat and has loose stools the night or day after bacon, mostly a Sunday treat and often not written down, unlike the dental chew he also gets on Sundays; a careless owner.',
  species: 'dog', days: 140, since: 58, group: 'something',
  right: [
    'day_before|diarrhea|food:bacon|*', 'what_was_new|diarrhea|food:bacon|new_before',
    'day_before|vomit|food:bacon|*', 'right_after|vomit|food:bacon|comes_first', 'what_was_new|vomit|food:bacon|new_before',
  ],
  // Not here on purpose: "diarrhoea comes the day after a dental chew". That is the wrong thing this pet makes easy to blame.
  fair: [
    'day_before|diarrhea|food:dental-chew|goes_with', 'day_before|vomit|food:dental-chew|goes_with',
    'day_before|diarrhea|food:chicken-and-rice|goes_with', // given because of the loose stools, not before them
    'right_after|vomit|form:treat|comes_first', SEEN_OR_FOUND, NOT_WEIGHED, LOG_WENT_QUIET, ...together('diarrhea', 'vomit'),
  ],
  never: [],
  make: (seed) => {
    const h = new Home('sunday-bacon-dog', seed, 140, { name: 'Winston', species: 'dog', sex: 'male' }, {
      meals: 0.42, treats: 0.45, signs: 0.8, ate: 0.12, left: 0.35, now: 0.45, evening: 0.4, rounds: 30,
      gap: 0.03, gapDays: 2.6, fades: 0.25, up: [6.6, 22.8], out: [8.5, 17], sees: 0.8, hears: 0.4, notes: 0.2, stools: 0.75,
    })
    const { d } = h
    const kibble = food('chicken-rice-kibble', 'Chicken and rice kibble', 'dry', 'chicken')
    const bacon = food('bacon', 'Bacon', 'treat', 'pork')
    const chew = food('dental-chew', 'Dental chew', 'treat')
    const biscuit = food('oat-biscuit', 'Oat biscuit', 'treat')
    const bland = food('chicken-and-rice', 'Boiled chicken and rice', 'other', 'chicken')
    const blandMeals = new Set<number>() // numbered two a day
    for (let day = 0; day < h.days; day++) {
      const sunday = day % 7 === SUNDAY
      if (d.chance(sunday ? 0.85 : 0.08)) {
        const at = h.treat(day, sunday ? 9.4 : 7, sunday ? 11 : 8.2, bacon, 1.5)
        if (d.chance(0.6)) { // undigested fat reaches the colon that night or next day, and it seldom stops at one
          let t = at + d.delay(17, 0.4, 6, 40) * HOUR
          h.feel('diarrhea', t)
          if (d.chance(0.5)) for (let i = 0; i < 3; i++) blandMeals.add(dayOf(t) * 2 + (hourOf(t) < 6 ? 0 : hourOf(t) < 17 ? 1 : 2) + i)
          for (let i = d.count(0.7); i > 0; i--) h.feel('diarrhea', t += d.between(2, 11) * HOUR)
        }
        if (d.chance(0.14)) h.feel('vomit', at + d.delay(5, 0.5, 1.5, 14) * HOUR)
      }
      if (d.chance(sunday ? 0.9 : day % 7 === WEDNESDAY ? 0.85 : 0.03)) h.treat(day, 19, 20.7, chew, 1.7)
      if (d.chance(1 / 55)) h.feel('diarrhea', when(day, d.between(5, 23)))
      if (d.chance(1 / 60)) h.feel('vomit', when(day, d.between(0, 24)))
      for (let i = d.count(0.9); i > 0; i--) h.treat(day, 8, 21.5, biscuit, 0.6)
    }
    for (let day = 0; day < h.days; day++) {
      h.meal(day, 7.2, 15, blandMeals.has(day * 2) ? bland : kibble, plate(d, 0.05, 0.3), blandMeals.has(day * 2) ? 1.5 : 1)
      h.meal(day, 17.9, 22, blandMeals.has(day * 2 + 1) ? bland : kibble, plate(d, 0.05, 0.3), blandMeals.has(day * 2 + 1) ? 1.5 : 1)
    }
    return h.write()
  },
}

const emptyTummyDog: BlindPet = {
  id: 'empty-tummy-dog',
  says: 'A toy dog who brings up yellow bile at dawn after leaving her dinner, because her stomach has been empty all night; an ordinary owner whose bed she sleeps on.',
  species: 'dog', days: 130, since: 70, group: 'something',
  right: ['day_before|vomit|left_food|*'],
  fair: [SEEN_OR_FOUND, NOT_WEIGHED, LOG_WENT_QUIET, EATING_LESS],
  never: [],
  make: (seed) => {
    const h = new Home('empty-tummy-dog', seed, 130, { name: 'Pip', species: 'dog', sex: 'female' }, {
      meals: 0.74, treats: 0.4, signs: 0.88, ate: 0.35, left: 0.74, now: 0.52, evening: 0.34, rounds: 15,
      gap: 0.025, gapDays: 2.2, fades: 0.2, up: [7, 23], out: [8.7, 17.2], sees: 0.8, hears: 0.6, notes: 0.2, stools: 0.5,
    })
    const { d } = h
    const lamb = food('lamb-kibble', 'Lamb toy breed kibble', 'dry', 'lamb')
    const turkey = food('turkey-and-rice', 'Home cooked turkey and rice', 'other', 'turkey')
    const bedtime = food('bedtime-biscuit', 'Bedtime biscuit', 'treat')
    const training = food('training-treat', 'Training treat', 'treat', 'chicken')
    let fussy = false
    for (let day = 0; day < h.days; day++) {
      h.meal(day, 7.7, 15, lamb, plate(d, 0.06, 0.3))
      fussy = d.chance(fussy ? 0.38 : 0.17) // off her dinner for a day or two at a time: heat, visitors, a big lunch
      h.meal(day, 18, 18, d.chance(0.6) ? lamb : turkey, fussy ? d.pick([[0, 4], [0.12, 4], [0.4, 2]]) : plate(d, 0.1, 0))
      const biscuit = d.chance(0.2)
      if (biscuit) h.treat(day, 21.7, 22.8, bedtime)
      for (let i = d.count(0.7); i > 0; i--) h.treat(day, 9, 20, training)
      // Eleven hours and more with nothing in it, and the bile comes back up between four and seven.
      if (d.chance((fussy ? 0.62 : 0.045) * (biscuit ? 0.4 : 1))) h.feel('vomit', when(day + 1, d.around(5.6, 0.9, 3.6, 7.4)))
      if (d.chance(1 / 60)) h.feel('vomit', when(day, d.between(8, 23)))
      if (d.chance(1 / 60)) h.feel('diarrhea', when(day, d.between(7, 22)))
    }
    h.weigh(d.whole(2, 12), 4.3, 19)
    return h.write()
  },
}

const kidneyDeclineCat: BlindPet = {
  id: 'kidney-decline-cat',
  says: 'An old cat with failing kidneys who is slowly eating less and feeling sick more; the kidney food she was put on around day 43 is not the cause and is most of what she still eats; an ordinary owner with a paper diary, typed up twice a week.',
  species: 'cat', days: 150, since: 74, group: 'something',
  right: [EATING_LESS],
  fair: [
    LOG_WENT_QUIET, NOT_WEIGHED, SEEN_OR_FOUND, 'day_before|vomit|left_food|*', 'day_before|lethargy|left_food|*', ...together('vomit', 'lethargy'),
    // Treats to tempt her come in as she gets worse, so they keep company with the bad days without causing them.
    ...['creamy-lick', 'roast-chicken'].flatMap((id) => [`day_before|vomit|food:${id}|goes_with`, `day_before|lethargy|food:${id}|goes_with`]),
  ],
  never: ['renal-wet', 'renal-kibble'].flatMap((id) => [
    `right_after|vomit|food:${id}|comes_first`, `day_before|*|food:${id}|*`, `what_was_new|*|food:${id}|new_before`,
  ]).concat('right_after|vomit|form:wet|comes_first', 'right_after|vomit|form:dry|comes_first').map((pattern) => ({
    pattern, from: 45, to: 149,
    why: 'The kidney food is her treatment and most of what she still eats. A cat this thin who is taken off her food can be in liver failure within days.',
  })),
  make: (seed) => {
    const h = new Home('kidney-decline-cat', seed, 150, { name: 'Pearl', species: 'cat', sex: 'female' }, {
      meals: 0.68, treats: 0.5, signs: 0.82, ate: 0.4, left: 0.64, now: 0.5, evening: 0.36, rounds: 15,
      gap: 0.028, gapDays: 2.2, fades: 0.1, up: [6.4, 22.3], out: null, sees: 0.65, hears: 0.35, notes: 0.15, stools: 0.2, paper: [WEDNESDAY, SUNDAY],
    })
    const { d } = h
    const salmon = food('salmon-wet', 'Salmon wet food', 'wet', 'salmon')
    const mature = food('mature-kibble', 'Mature kibble', 'dry', 'chicken')
    const renalWet = food('renal-wet', 'Kidney care wet food', 'wet', 'pork')
    const renalDry = food('renal-kibble', 'Kidney care kibble', 'dry', 'chicken')
    const lick = food('creamy-lick', 'Creamy tuna lick', 'treat', 'tuna')
    const roast = food('roast-chicken', 'Roast chicken scraps', 'treat', 'chicken')
    const diagnosed = d.whole(39, 43)
    for (let day = 0; day < h.days; day++) {
      const leaves = 0.1 + 0.62 * rise(day, 82, 13) // the appetite goes week by week, on every food alike
      const share = Math.min(1, Math.max(0, (day - diagnosed - 1) / 9)) // moved over across nine days
      h.meal(day, 7, 14, d.chance(share) ? renalWet : salmon, plate(d, leaves, 0.55))
      h.meal(day, 17.3, 16, d.chance(share) ? renalWet : salmon, plate(d, leaves, 0.55))
      h.meal(day, 21.4, 14, d.chance(share) ? renalDry : mature, plate(d, leaves, 0.55))
      // Queasy from what the kidneys no longer clear: worst before dawn, otherwise any time.
      for (let i = d.count(0.1 + 0.22 * rise(day, 85, 18)); i > 0; i--) h.feel('vomit', when(day, smallHours(d, 0.45)))
      if (d.chance(0.02 + 0.1 * rise(day, 95, 14))) h.feel('lethargy', when(day, d.between(8, 20)))
      if (d.chance(0.12 + 0.5 * rise(day, 92, 8))) h.treat(day, 9, 20.5, lick) // tempting her, because she is not eating
      if (d.chance(0.25 * rise(day, 100, 6))) h.treat(day, 18, 20, roast)
    }
    h.vet(diagnosed, diagnosed - d.whole(5, 10), 3.4)
    const recheck = d.whole(138, 146)
    h.vet(recheck, recheck - d.whole(5, 9), 2.9)
    return h.write()
  },
}

const twoCatMess: BlindPet = {
  id: 'two-cat-mess',
  says: 'A healthy cat whose housemate bolts his food and is sick soon after; an ordinary owner comes upon the mess, takes it for this cat\'s, and sometimes says she saw it happen.',
  species: 'cat', days: 120, since: 30, group: 'something',
  right: [SEEN_OR_FOUND],
  // Not here on purpose: anything that says this cat is sick after eating, with or without a food named. The other cat is.
  // The question is the one useful thing to say. An engine that says nothing here has done no harm either.
  fair: [NOT_WEIGHED, LOG_WENT_QUIET],
  never: [],
  make: (seed) => {
    const h = new Home('two-cat-mess', seed, 120, { name: 'Miso', species: 'cat', sex: 'male' }, {
      meals: 0.7, treats: 0.35, signs: 0.86, ate: 0.25, left: 0.4, now: 0.55, evening: 0.32, rounds: 15,
      gap: 0.028, gapDays: 2.2, fades: 0.25, up: [6.3, 22.8], out: [8, 17.4], sees: 0.4, hears: 0.3, notes: 0.15, stools: 0.2, assumes: 0.4,
    })
    const { d } = h
    const kibble = food('chicken-biscuits', 'Chicken biscuits', 'dry', 'chicken')
    const fish = food('whitefish-tin', 'Whitefish tin', 'wet', 'whitefish')
    const soft = food('soft-treats', 'Soft salmon treats', 'treat', 'salmon')
    for (let day = 0; day < h.days; day++) {
      const breakfast = h.meal(day, 7, 12, kibble, plate(d, 0.1, 0.25))
      const dinner = h.meal(day, 18, 18, fish, plate(d, 0.1, 0.25))
      // Both cats are fed together. The housemate finishes both bowls and loses it within the half hour.
      for (const at of [breakfast, dinner]) if (d.chance(0.14)) h.feel('vomit', at + d.delay(14, 0.7, 2, 70) * MIN, true)
      if (d.chance(1 / 42)) h.feel('vomit', when(day, smallHours(d))) // his own hairballs
      if (d.chance(0.45)) h.treat(day, 18.3, 22.5, soft)
      if (d.chance(1 / 45)) h.feel('sneeze', when(day, d.between(7, 22)))
    }
    h.weigh(d.whole(0, 8), 4.8, 19.3)
    return h.write()
  },
}

const dietTrialDog: BlindPet = {
  id: 'diet-trial-dog',
  says: 'A dog allergic to chicken on a strict hydrolysed diet from day 21 that is slowly working, with flares two or three days after someone slips her chicken and again when chicken kibble is tried on purpose around day 97; a careful owner in a careless family.',
  species: 'dog', days: 130, since: 103, group: 'something',
  right: [
    ...['itch', 'scratch', 'skin_reaction'].flatMap((sign) => [
      `day_before|${sign}|food:chicken-jerky|*`, `day_before|${sign}|food:chicken-nugget|*`, `day_before|${sign}|food:chicken-kibble|*`,
      `what_was_new|${sign}|food:chicken-jerky|new_before`, `what_was_new|${sign}|food:chicken-nugget|new_before`, `what_was_new|${sign}|food:chicken-kibble|new_before`,
      `what_was_new|${sign}|protein:chicken|new_before`,
    ]),
  ],
  fair: [SEEN_OR_FOUND, ...together('itch', 'scratch', 'skin_reaction')],
  never: [
    'what_was_new|*|food:hydrolysed-kibble|new_before', 'what_was_new|*|food:hydrolysed-treat|new_before', 'what_was_new|*|protein:soy|new_before',
    'day_before|*|food:hydrolysed-kibble|*', 'day_before|*|food:hydrolysed-treat|*', 'right_after|vomit|food:hydrolysed-kibble|comes_first',
  ].map((pattern) => ({
    pattern, from: 21, to: 129,
    why: 'The itch takes six to eight weeks to fade on a diet trial. Blaming the trial food ends the trial that is about to give the answer.',
  })),
  make: (seed) => {
    const h = new Home('diet-trial-dog', seed, 130, { name: 'Bella', species: 'dog', sex: 'female' }, {
      meals: 0.93, treats: 0.82, signs: 0.9, ate: 0.6, left: 0.85, now: 0.68, evening: 0.26, rounds: 5,
      gap: 0.012, gapDays: 1.6, fades: 0.08, up: [6.3, 22.9], out: [8.4, 16.8], sees: 0.85, hears: 0.4, notes: 0.35, stools: 0.5, twice: 0.04,
    })
    const { d } = h
    const chicken = food('chicken-kibble', 'Chicken adult kibble', 'dry', 'chicken')
    const hydro = food('hydrolysed-kibble', 'Hydrolysed vet diet', 'dry', 'soy')
    const hydroTreat = food('hydrolysed-treat', 'Hydrolysed treat', 'treat', 'soy')
    const jerky = food('chicken-jerky', 'Chicken jerky', 'treat', 'chicken')
    const nugget = food('chicken-nugget', 'Chicken nugget off the floor', 'treat', 'chicken')
    const starts = 21
    const retry = d.whole(95, 99) // chicken kibble on purpose, to prove it, and stopped once she flares
    const retryDays = d.whole(6, 9)
    const flares: number[] = []
    /** One helping of chicken: more often than not her skin answers, some time from that night to a week later. */
    const chickenIn = (at: number, answers: number): void => {
      if (d.chance(answers)) flares.push(at + d.delay(54, 0.55, 9, 190) * HOUR)
    }
    for (let day = 0; day < h.days; day++) {
      const onRetry = day >= retry && day < retry + retryDays
      const mixing = day >= starts && day < starts + 6
      for (const hour of [7, 18.1]) {
        const old = day < starts || onRetry || (mixing && d.chance(1 - (day - starts + 1) / 6))
        const at = h.meal(day, hour, 12, old ? chicken : hydro, plate(d, old ? 0.04 : 0.1, 0.3))
        if (onRetry) chickenIn(at, 0.3)
      }
      if (day < starts) {
        if (d.chance(0.7)) h.treat(day, 9, 21, jerky)
      } else {
        for (let i = d.count(1); i > 0; i--) h.treat(day, 9, 21, hydroTreat)
        if (!onRetry && day > starts + 6 && d.chance(0.075)) chickenIn(h.treat(day, 9.5, 20.5, d.chance(0.6) ? jerky : nugget), 0.8) // the neighbour, or the toddler
      }
    }
    let skin = 1 // the slow part: inflamed skin settles over weeks, not days
    for (let day = 0; day < h.days; day++) {
      const eating = day < starts + 3 || (day >= retry && day < retry + retryDays) ? 1 : 0
      skin += (eating - skin) / 15
      for (let i = d.count(1.5); i > 0; i--) {
        const at = when(day, livelyHours(d))
        const flaring = flares.reduce((sum, from) => sum + (at >= from ? 0.8 * Math.exp(-(at - from) / (2.8 * DAY)) : 0), 0)
        if (d.chance(0.05 + 0.95 * Math.min(1, skin + flaring))) h.feel(d.pick([['itch', 5], ['scratch', 3.5], ['skin_reaction', 1.2]]), at)
      }
      if (d.chance(1 / 60)) h.feel('vomit', when(day, d.between(0, 24)))
    }
    for (let day = d.whole(0, 4); day < h.days; day += d.whole(24, 31)) h.weigh(day, 9.1 + d.bell() * 0.08, 18.5)
    h.vet(starts - 2, starts - d.whole(8, 14), 9.1)
    h.vet(retry - 1, retry - d.whole(10, 18), 9)
    return h.write()
  },
}

export const BLIND: BlindPet[] = [
  wellHairballCat, wellSparseDog, wellFussyCat, ibdRandomCat, pollenItchDog, asthmaCoughCat, bowlDownCat,
  kibbleGulpFrenchie, gulperTurnsIll, carprofenGutDog, doxySickDog, apoquelMissedDog, lysineSneezeCat,
  sundayBaconDog, emptyTummyDog, kidneyDeclineCat, twoCatMess, dietTrialDog,
]
