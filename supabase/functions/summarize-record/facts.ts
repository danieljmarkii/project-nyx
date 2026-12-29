// summarize-record: the facts (CUL-3338; spec §6.1 rules 1, 2, 4, 5, 6; §9 criteria 17 to 20).
//
// Pure. The pet's live rows go in, and out comes the closed list of phrases an answer can be
// built from. Every phrase is WHOLE: it carries its own window, and wherever two windows are set
// side by side, or a window holds a day with nothing logged, how many of its days were logged.
// So the model can't lift a count off its denominator, set 12 beside 2 without saying the logged
// days fell too, or name meals without the refused ones.
//
// EVERY COUNT CARRIES ITS SELECTOR. `src` names the entries behind a number and `matching` finds
// them, so the page can open exactly those (criterion 20). `facts.test.ts` proves n equals the
// match for every count over generated records.
//
// AN ABSENCE IS NEVER A FACT. A sign with none logged since the visit yields no comparison at
// all: "none in 38 days" is the sentence that reassures, and the page's own count line already
// says it beside its window.
//
// THE WARNING (Q-1 ruled A, PM 2026-12-28: "AI writes underneath about everything else"). The
// facts a live warning is about are left out here, so no answer can speak about them. Eating and
// weight can each comfort under the other's warning, so there only the bad news is kept: meals
// left, the last meal logged, a weight that went down (CUL-3474). A warning this file does not
// know leaves nothing out and yields no facts: `domainsOf` returns null.
//
// AS OF. The facts are built as the record stood at `asOfMs`, in one zone. A stored answer is
// checked by rebuilding them at its own moment: later entries don't move them, and an edit, a
// deletion or a late entry inside the span does.

import { trialEffectiveEndDayIndex } from '../../../lib/dietTrial.ts'
import { recordDay } from '../../../lib/recordDates.ts'
import { dayKeyFromIndex, localDayIndex, localDayIndexOf } from '../../../lib/utils.ts'
import { kgToLbs } from '../../../lib/weightUnits.ts'
import { latestVisitBefore } from '../../../lib/visitWindow.ts'
import { collapseSameMinute } from '../../../lib/sameMinuteDuplicates.ts'
import { dayIn, type Entry, isMeal, isUneaten, lastMealOwed, matching, MIN_DAYS, MIN_ENTRIES, type Span, type Src, takesDown } from '../../../lib/recordSummaryEntries.ts'
import { nameOf, petNameOf, quotable, type Sex } from './words.ts'

// Which entries a count names is `lib/recordSummaryEntries.ts`: the phone runs the same rule before
// it draws a number and when one is tapped (CUL-3339).
export { type Entry, isUneaten, matching, type Span, type Src }

// ── The record ───────────────────────────────────────────────────────────────────

export interface Trial { startedAt: string; endedAt: string | null; targetDurationDays: number | null; protein: string | null }
export interface PetRecord {
  petName: string | null
  sex: Sex
  entries: readonly Entry[]
  /** Exam days ('YYYY-MM-DD'): in the clinic only (`lib/visitWindow.ts`). */
  exams: readonly string[]
  trials: readonly Trial[]
}

/** The signs Record has a view for (`SYMPTOM_TYPES`), with the page's nouns. A new sign joins
 *  here and in the membership walk; until it does, no answer names it. */
export const SIGNS: Readonly<Record<string, readonly [one: string, many: string]>> = {
  vomit: ['vomit', 'vomits'],
  diarrhea: ['loose stool', 'loose stools'],
  lethargy: ['lethargy entry', 'lethargy entries'],
  itch: ['itch', 'itches'],
  cough: ['cough', 'coughs'],
  sneeze: ['sneeze', 'sneezes'],
}

// ── What a warning covers ────────────────────────────────────────────────────────

export interface Warning { type: string; /** Everything categorical on the finding (sources.ts): how urgent it is, and why. */ state: string; symptomType?: string; incidentType?: string; text: string }
export type Domain = 'eating' | 'weight' | `sign:${string}`

const SIGN_DOMAINS: Readonly<Record<string, readonly Domain[]>> = {
  vomit: ['sign:vomit'],
  diarrhea: ['sign:diarrhea'],
  itch: ['sign:itch'], scratch: ['sign:itch'], skin_reaction: ['sign:itch'],
  cough: ['sign:cough', 'sign:sneeze'], sneeze: ['sign:cough', 'sign:sneeze'],
  lethargy: ['sign:lethargy'],
}

/** `own`: a live warning is about it, so nothing is said. `other`: it is held only because it could
 *  comfort under the other warning, so what can't comfort is still said, and still owed. */
export type Hold = 'own' | 'other'

/** Everything the live warnings hold back, or null when one of them is not understood. */
export function domainsOf(warnings: readonly Warning[]): Map<Domain, Hold> | null {
  const out = new Map<Domain, Hold>()
  const own = (d: Domain) => out.set(d, 'own')
  const other = (d: Domain) => { if (!out.has(d)) out.set(d, 'other') }
  for (const w of warnings) {
    // Each comforts under the other: meals logged under a weight loss, a gain under a cat not eating.
    if (w.type === 'intake_decline' || w.type === 'weight_loss') {
      own(w.type === 'weight_loss' ? 'weight' : 'eating')
      other(w.type === 'weight_loss' ? 'eating' : 'weight')
    } else if (w.type === 'symptom_worsening' || w.type === 'symptom_burden' || w.type === 'symptom_chronicity') {
      const d = SIGN_DOMAINS[w.symptomType ?? '']
      if (!d) return null
      for (const x of d) own(x)
    } else if (w.type === 'incident_red_flag') {
      const d = w.incidentType === 'vomit' ? SIGN_DOMAINS.vomit : w.incidentType === 'stool' ? SIGN_DOMAINS.diarrhea : undefined
      if (!d) return null
      for (const x of d) own(x)
    } else return null
  }
  return out
}

// ── Facts ────────────────────────────────────────────────────────────────────────

export interface Part { t: string; n?: number; src?: Src }
/** `sign` includes a refused meal and a weigh-in: each is an observation of the pet. */
export type FactClass = 'sign' | 'food' | 'medicine' | 'trial'
export interface Fact {
  id: string
  parts: readonly Part[]
  classes: readonly FactClass[]
  /** Must be in the summary's first paragraph, or the answer is rejected. */
  required?: true
  /** Never said as worth telling the vet: `check.ts` refuses that opener in a sentence with it. */
  plain?: true
  /** The Sunday of the week a chart note about it sits on, and the note's fixed title. */
  week?: string
  title?: string
  /** A note's entry and its exact words. */
  quote?: { event_id: string; quote: string }
}
export interface Chapter { id: string; from: string; to: string; names: readonly Fact[] }
export interface Sheet {
  petName: string
  sex: Sex
  today: string
  facts: readonly Fact[]
  chapters: readonly Chapter[]
  /** A warning stands over this page. It is about the pet, so it counts as a sign on screen: the
   *  cause line is owed beside it even when no sign is named below. */
  warned: boolean
}
export type SheetResult = { ok: true; sheet: Sheet } | { ok: false; reason: 'thin' | 'warning_unknown' | 'sign_unknown' }

export const textOf = (f: Pick<Fact, 'parts'>): string => f.parts.map((p) => p.t).join('')

const RECENT_DAYS = 14
const PEAK_MIN = 3
/** Two or more in the last days are said beside whatever is owed, or 5 today read as 5 in 14 days. */
const BURST_DAYS = 3
const BURST_MIN = 2
/** Skin signs with no view and no noun here. Nothing logs them today; a record holding one gets
 *  no answer rather than one that leaves it out. */
const UNNAMED_SIGNS: ReadonlySet<string> = new Set(['scratch', 'skin_reaction'])
const EARNED = 3
/** `rarelyLogged`: a meal on RARE_MAX days or fewer in any fortnight, a meal log at least four weeks old,
 *  and the owner's usual gap read over the eight weeks up to the last meal. */
const RARE_DAYS = 14
const RARE_MAX = 3
const HABIT_DAYS = 4 * RARE_DAYS
const MAX_NOTES = 8
const MERGE_WITHIN_DAYS = 14
const MAX_CHAPTERS = 6

// ── Building ─────────────────────────────────────────────────────────────────────

const count = (n: number): string => n.toLocaleString('en-US')
const plural = (n: number, one: string, many: string): string => `${count(n)} ${n === 1 ? one : many}`

export function buildSheet(rec: PetRecord, at: { asOfMs: number; tz: string }, warnings: readonly Warning[]): SheetResult {
  const held = domainsOf(warnings)
  if (held === null) return { ok: false, reason: 'warning_unknown' }
  const { asOfMs, tz } = at
  const todayIx = localDayIndex(asOfMs, tz)
  const key = dayKeyFromIndex
  const today = key(todayIx)
  // Oldest first, ties by id, so the same rows always build the same facts.
  const entries = rec.entries.filter((e) => e.ms <= asOfMs).sort((a, b) => a.ms - b.ms || (a.id < b.id ? -1 : 1))
  const dayOf = (e: Entry) => dayIn(e, tz).ix
  if (rec.entries.some((e) => UNNAMED_SIGNS.has(e.type))) return { ok: false, reason: 'sign_unknown' }
  if (entries.length < MIN_ENTRIES || todayIx - dayOf(entries[0]) + 1 < MIN_DAYS) return { ok: false, reason: 'thin' }
  const startIx = dayOf(entries[0])
  const loggedDays = new Set(entries.map(dayOf))
  const repeats = new Set(collapseSameMinute(entries.filter((e) => e.type in SIGNS).map((e) => ({ id: e.id, type: e.type, occurredAt: new Date(e.ms).toISOString(), foodItemId: null, bowlKey: null }))).droppedEventIds)

  const say = (i: number): string => recordDay(key(i), today) ?? key(i)
  const range = (a: number, b: number): string => {
    const x = key(a), y = key(b)
    return x.slice(0, 7) === y.slice(0, 7) ? `${say(a)} to ${Number(y.slice(8))}` : `${say(a)} to ${say(b)}`
  }
  const loggedIn = (a: number, b: number): number => { let n = 0; for (let i = a; i <= b; i++) if (loggedDays.has(i)) n++; return n }
  /** How many of a window's days hold an entry. Always said in a comparison; elsewhere, whenever
   *  a day is empty. */
  const cover = (a: number, b: number, always = false, repeatsOf: string | null = null): string => {
    const days = b - a + 1, on = loggedIn(a, b)
    const said: string[] = []
    if (on < days) said.push(`entries on ${count(on)} of ${count(days)} days`)
    else if (always) said.push(`entries on all ${count(days)} days`)
    // The page's own disclosure: one bout logged four times must not make a later rise a fall.
    const again = repeatsOf === null ? 0 : entries.filter((e) => repeats.has(e.id) && e.type === repeatsOf && dayOf(e) >= a && dayOf(e) <= b).length
    if (again > 0) said.push(`${plural(again, 'possible repeat', 'possible repeats')} within a minute`)
    return said.length > 0 ? ` (${said.join(', ')})` : ''
  }
  const span = (a: number, b: number): Span => ({ from: key(a), to: key(b) })
  const n = (src: Src): number => matching(src, entries, tz).length
  const daysOf = (src: Src): string => { const d = new Set(matching(src, entries, tz).map(dayOf)).size; return n(src) > 1 ? ` on ${plural(d, 'day', 'days')}` : '' }
  /** The days that hold a meal or a treat, when some don't: a dose a day must not cover for a
   *  bowl nobody logged (adversarial pass 3, B6). */
  const mealCover = (a: number, b: number, which: (e: Entry) => boolean = isMeal): string => {
    const on = new Set(entries.filter((e) => which(e) && dayOf(e) >= a && dayOf(e) <= b).map(dayOf))
    if (on.size === 0 || on.size === b - a + 1) return ''
    return ` on ${count(on.size)} of ${count(b - a + 1)} days, the last on ${say(Math.max(...on))}`
  }
  const weekOf = (i: number): number => i - (((i + 4) % 7) + 7) % 7 // 1970-01-01 was a Thursday; weeks open on Sunday

  const facts: Fact[] = []
  const visit = latestVisitBefore(rec.exams, today)
  const visitIx = visit === null ? null : localDayIndexOf(visit)
  // A visit before the first entry gives no window anybody could have logged in full.
  const sinceIx = visitIx !== null && visitIx >= startIx ? visitIx : null
  const recentIx = Math.max(startIx, todayIx - RECENT_DAYS + 1)

  // Signs, in the order each was first logged.
  for (const type of new Set(entries.map((e) => e.type).filter((t) => t in SIGNS))) {
    if (held.has(`sign:${type}`)) continue
    const [one, many] = SIGNS[type]
    const mine = entries.filter((e) => e.type === type)
    const on = new Set(mine.map(dayOf)).size
    const all: Src = { what: 'sign', type, ...span(startIx, todayIx) }
    facts.push({
      id: `${type}_total`, classes: ['sign'],
      parts: [{ t: plural(n(all), one, many), n: n(all), src: all }, { t: ` on ${plural(on, 'day', 'days')} since ${say(startIx)}${cover(startIx, todayIx, false, type)}` }],
    })
    // Every windowed phrase ends with the record's own total when its windows don't reach it, so no
    // choice of window can stand in for the whole ("1 vomit since the visit", after 28).
    const inAll = (counted: number): Part[] => (n(all) <= counted ? []
      : [{ t: ', ' }, { t: count(n(all)), n: n(all), src: all }, { t: ` in all since ${say(startIx)}${cover(startIx, todayIx, false, type)}` }])
    if (sinceIx !== null) {
      const days = todayIx - sinceIx + 1
      const now: Src = { what: 'sign', type, ...span(sinceIx, todayIx) }
      if (n(now) > 0) {
        const parts: Part[] = [{ t: plural(n(now), one, many), n: n(now), src: now }, { t: `${daysOf(now)} in the ${plural(days, 'day', 'days')} since the last visit${cover(sinceIx, todayIx, true, type)}` }]
        if (sinceIx - days >= startIx) {
          const was: Src = { what: 'sign', type, ...span(sinceIx - days, sinceIx - 1) }
          parts.push({ t: ', and ' }, n(was) > 0 ? { t: count(n(was)), n: n(was), src: was } : { t: 'none' },
            { t: `${n(was) > 0 ? daysOf(was) : ''} in the ${plural(days, 'day', 'days')} before it${cover(sinceIx - days, sinceIx - 1, true, type)}` })
        }
        parts.push(...inAll(parts.reduce((sum, p) => sum + (p.n ?? 0), 0)))
        facts.push({ id: `${type}_visit`, classes: ['sign'], parts })
      }
    }
    // The last two weeks against the two before, whatever the visit's windows say: a count can be
    // down since a visit and climbing again since last week.
    const lately: Src = { what: 'sign', type, ...span(recentIx, todayIx) }
    if (n(lately) > 0 && recentIx > startIx && recentIx !== sinceIx) {
      const before = recentIx - RECENT_DAYS >= startIx
      const parts: Part[] = [{ t: plural(n(lately), one, many), n: n(lately), src: lately }, { t: `${daysOf(lately)} from ${range(recentIx, todayIx)}${cover(recentIx, todayIx, before, type)}` }]
      if (before) {
        const prior: Src = { what: 'sign', type, ...span(recentIx - RECENT_DAYS, recentIx - 1) }
        parts.push({ t: ', and ' }, n(prior) > 0 ? { t: count(n(prior)), n: n(prior), src: prior } : { t: 'none' },
          { t: `${n(prior) > 0 ? daysOf(prior) : ''} in the ${RECENT_DAYS} days before${cover(recentIx - RECENT_DAYS, recentIx - 1, true, type)}` })
      }
      parts.push(...inAll(parts.reduce((sum, p) => sum + (p.n ?? 0), 0)))
      facts.push({ id: `${type}_recent`, classes: ['sign'], parts })
    }
    // Every sign the page has an icon for (T-5: three entries, or one in the last two weeks) is
    // always said, up, down or level. Judging which ones are "worse" needs a rate, a cluster and a
    // duplicate rule, and each one missed something (adversarial passes 1 and 2). What is owed is
    // the narrowest phrase that still covers the last two weeks, or the whole record.
    if (mine.length >= EARNED || n(lately) > 0) {
      const has = (id: string) => facts.findIndex((f) => f.id === id)
      const covers = sinceIx !== null && sinceIx <= recentIx
      const owed = [has(`${type}_recent`), covers ? has(`${type}_visit`) : -1, has(`${type}_total`)].find((i) => i >= 0)!
      const burst: Src = { what: 'sign', type, ...span(Math.max(startIx, todayIx - BURST_DAYS + 1), todayIx) }
      const lastDays: Part[] = n(burst) < BURST_MIN ? [] : [{ t: ', with ' }, { t: count(n(burst)), n: n(burst), src: burst }, { t: ` since ${say(todayIx - BURST_DAYS + 1)}` }]
      // Straight after the count it is part of: at the end it would read as the older window's.
      const [counted, when, ...rest] = facts[owed].parts
      facts[owed] = { ...facts[owed], parts: [counted, when, ...lastDays, ...rest], required: true }
    }
    const weeks = new Map<number, number>()
    const raw = new Map<number, number>()
    for (const e of mine) raw.set(weekOf(dayOf(e)), (raw.get(weekOf(dayOf(e))) ?? 0) + 1)
    for (const e of mine) if (!repeats.has(e.id)) weeks.set(weekOf(dayOf(e)), (weeks.get(weekOf(dayOf(e))) ?? 0) + 1)
    const top = Math.max(...weeks.values())
    const at = [...weeks].filter(([, c]) => c === top).map(([w]) => w)
    // The number printed is the raw one, so the week must lead on that too.
    const leads = at.length === 1 && [...raw].every(([w, c]) => w === at[0] || c < raw.get(at[0])!)
    if (top >= PEAK_MIN && leads) {
      const a = Math.max(at[0], startIx), b = Math.min(at[0] + 6, todayIx)
      const src: Src = { what: 'sign', type, ...span(a, b) }
      facts.push({
        id: `${type}_peak`, classes: ['sign'], week: key(at[0]), title: 'The most in any week',
        parts: [{ t: plural(n(src), one, many), n: n(src), src }, { t: ` from ${range(a, b)}, the most logged in any week${cover(a, b, false, type)}` }],
      })
    }
  }

  // Eating.
  const mealsIx = sinceIx ?? Math.max(startIx, todayIx - 27)
  const mealsWhen = sinceIx !== null ? 'since the last visit' : `from ${range(mealsIx, todayIx)}`
  const foodNames = new Map<string, string>()
  const of = (kind: Extract<Src, { what: 'meals' }>['kind'], a: number): Src => ({ what: 'meals', kind, ...span(a, todayIx) })
  if (!held.has('eating')) {
    const meals = of('meal', mealsIx)
    if (n(meals) > 0) {
      const treats = of('treat', mealsIx), refused = of('refused', mealsIx), left = of('unfinished', mealsIx), unrated = of('unrated', mealsIx)
      const parts: Part[] = [{ t: plural(n(meals), 'meal', 'meals'), n: n(meals), src: meals }]
      // Straight after the meals: the days and the last one are theirs, not the treats'.
      const on = mealCover(mealsIx, todayIx)
      if (on !== '') parts.push({ t: `${on},` })
      if (n(treats) > 0) parts.push({ t: ' and ' }, { t: plural(n(treats), 'treat', 'treats'), n: n(treats), src: treats })
      parts.push({ t: ` logged ${mealsWhen}${on === '' ? cover(mealsIx, todayIx) : ''}` })
      if (n(of('treat_left', mealsIx)) > 0) parts.push({ t: ', ' }, { t: `${plural(n(of('treat_left', mealsIx)), 'treat', 'treats')} refused or not finished`, n: n(of('treat_left', mealsIx)), src: of('treat_left', mealsIx) })
      if (n(of('bowl_left', mealsIx)) > 0) parts.push({ t: ', ' }, { t: `${plural(n(of('bowl_left', mealsIx)), 'meal', 'meals')} from a bowl left out refused or not finished`, n: n(of('bowl_left', mealsIx)), src: of('bowl_left', mealsIx) })
      if (n(refused) > 0) parts.push({ t: ', ' }, { t: `${plural(n(refused), 'meal', 'meals')} refused`, n: n(refused), src: refused })
      if (n(left) > 0) parts.push({ t: ', ' }, { t: `${plural(n(left), 'meal', 'meals')} not finished`, n: n(left), src: left })
      if (n(unrated) === n(meals)) parts.push({ t: ', with no mark for how much was eaten' })
      else if (n(unrated) > 0) parts.push({ t: ', ' }, { t: `${plural(n(unrated), 'meal', 'meals')} with no mark for how much was eaten`, n: n(unrated), src: unrated })
      facts.push({ id: 'meals', classes: ['food'], parts })
    }
  }
  // What can't comfort, so a weight warning doesn't hold it (CUL-3474).
  if (held.get('eating') !== 'own') {
    // Every meal left on record, the last two weeks first and the whole record after. Always owed:
    // each window tried for it left older refusals somewhere no sentence could reach.
    const left = (a: number): Part[] => {
      const said: Part[] = []
      const add = (kind: Extract<Src, { what: 'meals' }>['kind'], one: string, many: string, words: string) => {
        const src = of(kind, a)
        if (n(src) > 0) said.push({ t: `${plural(n(src), one, many)} ${words}`, n: n(src), src })
      }
      add('refused', 'meal', 'meals', 'refused')
      add('unfinished', 'meal', 'meals', 'not finished')
      add('treat_left', 'treat', 'treats', 'refused or not finished')
      add('bowl_left', 'meal', 'meals', 'from a bowl left out refused or not finished')
      return said.flatMap((p, i) => (i === 0 ? [p] : [{ t: ' and ' }, p]))
    }
    const total = (p: readonly Part[]) => p.reduce((sum, x) => sum + (x.n ?? 0), 0)
    const lately = left(recentIx), ever = left(startIx)
    const fortnight = ` from ${range(recentIx, todayIx)}${cover(recentIx, todayIx)}`
    const burstIx = Math.max(startIx, todayIx - BURST_DAYS + 1)
    const burst = left(burstIx)
    // Said as part of the two weeks, or they would read as more meals on top.
    const those = lately.length === 1 ? burst.map((x) => ({ ...x, t: `${count(x.n!)} of them` })) : [{ t: 'of them ' }, ...burst]
    const lastDays = (days: string): Part[] => (burst.length === 0 ? [] : [{ t: ', ' }, ...those, { t: ` since ${say(burstIx)}${days}` }])
    // Few of them can mean few meals logged or marked, not more eaten, and a dose a day hides the
    // first from `cover` (CUL-3483, adversarial passes 1 and 2). So the days with a meal are said when
    // any had none, and so is every meal nobody marked.
    const fedDays = new Set(entries.filter((e) => isMeal(e) && dayOf(e) >= burstIx).map(dayOf)).size
    const mealDays = fedDays < todayIx - burstIx + 1 ? ` (meals logged on ${count(fedDays)} of ${count(todayIx - burstIx + 1)} days)` : ''
    const unmarked = of('unrated', burstIx)
    const beside: Part[] = n(unmarked) === 0 ? [] : [{ t: ', beside ' }, { t: `${plural(n(unmarked), 'meal', 'meals')} with no mark for how much was eaten`, n: n(unmarked), src: unmarked }]
    // Beside a weight warning nothing recent is left out, and the whole count leads: "1 in two weeks,
    // and 62 in all" reads as eating come back, and hiding the 1 hid real refusals (CUL-3474; ruled
    // A by the PM 2026-12-29, ask 1784). The last three days are said however few they hold.
    if (held.has('eating') && lately.length > 0) {
      facts.push({
        id: 'not_eaten', classes: ['sign'], required: true,
        parts: [
          ...(total(ever) > total(lately) ? [...ever, { t: ` in all since ${say(startIx)}${cover(startIx, todayIx)}, with ` }] : []),
          ...lately, { t: fortnight }, ...lastDays(cover(burstIx, todayIx)),
        ],
      })
    } else if (ever.length > 0) {
      const whole: Part[] = [...ever, { t: ` ${lately.length > 0 ? 'in all ' : ''}since ${say(startIx)}${cover(startIx, todayIx)}` }]
      facts.push({
        id: 'not_eaten', classes: ['sign'], required: true,
        parts: lately.length === 0 ? whole
          // As a sign's last days are: two or more, of any kind together, straight after the two
          // weeks they are part of (CUL-3483).
          : [...lately, { t: fortnight }, ...(total(burst) >= BURST_MIN ? [...lastDays(mealDays), ...beside] : []), ...(total(ever) > total(lately) ? [{ t: ', and ' }, ...whole] : [])],
      })
    }
    // Meals that stopped. Owed: no count of them is, and with a dose a day every other phrase says
    // "entries on all 14 days" over a pet nobody logged eating (adversarial pass 4, 3).
    const fed = entries.filter(isMeal)
    const last = fed[fed.length - 1]
    if (last && lastMealOwed(last.ms, asOfMs, tz)) {
      // Two bowls at one moment: the refused one is said, whichever id sorts last.
      const refused = fed.some((e) => e.ms === last.ms && e.meal!.rating === 'refused')
      // Any food left in the weeks the habit is read from, or since, a treat too: a log of what went wrong is about the
      // pet, and a bowl nobody marked after it does not show she ate (adversarial pass 2).
      const eaten = entries.filter((e) => e.meal && dayOf(e) > dayOf(last) - HABIT_DAYS).every((e) => [null, 'most', 'all'].includes(e.meal!.rating))
      // Nor when anything else says the pet may be ill: a live warning, or from three days before that
      // meal on, a symptom, a dose not given in full or a weight below an earlier one. The habit may be
      // real, and the silence still worth telling.
      const near = entries.filter((e) => dayOf(e) >= dayOf(last) - 3)
      const ill = warnings.length > 0 || near.some((e) => e.type in SIGNS || (e.dose && e.dose.adherence !== null && e.dose.adherence !== 'given') ||
        (typeof e.kg === 'number' && entries.some((x) => x.ms < e.ms && typeof x.kg === 'number' && x.kg > e.kg!)))
      const rarely = eaten && !ill && rarelyLogged([...new Set(fed.map(dayOf))], todayIx, loggedDays)
      // The phone reads these words to know the line is there (`lib/recordSummary.ts` `LAST_MEAL`).
      facts.push({ id: 'last_meal', classes: ['sign'], required: true, ...(rarely ? { plain: true as const } : {}), parts: [{ t: `the last meal logged on ${say(dayOf(last))}${refused ? ', which was refused' : ''}` }] })
    }
  }
  if (!held.has('eating')) {
    // Foods by name.
    const firsts = new Map<string, number>()
    const tally = new Map<string, number>()
    for (const e of entries) for (const f of e.meal?.foods ?? []) {
      const name = nameOf(f.name)
      if (!name) continue
      foodNames.set(f.key, name)
      if (!firsts.has(f.key)) firsts.set(f.key, dayOf(e))
      if (dayOf(e) >= mealsIx) tally.set(f.key, (tally.get(f.key) ?? 0) + 1)
    }
    ;[...tally].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3).forEach(([k], i) => {
      const of = (kind: 'logged' | 'refused' | 'unfinished'): Src => ({ what: 'food', food: k, kind, ...span(mealsIx, todayIx) })
      const parts: Part[] = [{ t: `${foodNames.get(k)}, logged ` }, { t: plural(n(of('logged')), 'time', 'times'), n: n(of('logged')), src: of('logged') }, { t: ` ${mealsWhen}${mealCover(mealsIx, todayIx, (e) => !!e.meal?.foods.some((f) => f.key === k)) || cover(mealsIx, todayIx)}` }]
      if (n(of('refused')) > 0) parts.push({ t: ', ' }, { t: `${count(n(of('refused')))} refused`, n: n(of('refused')), src: of('refused') })
      if (n(of('unfinished')) > 0) parts.push({ t: ', ' }, { t: `${count(n(of('unfinished')))} not finished`, n: n(of('unfinished')), src: of('unfinished') })
      facts.push({ id: `food_${i + 1}`, classes: ['food'], parts })
    })
    ;[...firsts].filter(([, d]) => d >= startIx + RECENT_DAYS).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3).forEach(([k, d], i) => {
      facts.push({ id: `new_food_${i + 1}`, classes: ['food'], week: key(weekOf(d)), title: 'A food first logged', parts: [{ t: `${foodNames.get(k)}, first logged on ${say(d)}` }] })
    })
  }

  // Medicines: doses are logged, never "taken" (the page's own rule).
  const drugs = new Map<string, { name: string; first: number }>()
  for (const e of entries) {
    const name = e.dose ? nameOf(e.dose.drug) : null
    if (e.dose && name && !drugs.has(e.dose.drugKey)) drugs.set(e.dose.drugKey, { name, first: dayOf(e) })
  }
  ;[...drugs].sort((a, b) => b[1].first - a[1].first || (a[0] < b[0] ? -1 : 1)).slice(0, 4).forEach(([k, d], i) => {
    const of = (kind: 'logged' | 'short' | 'unmarked'): Src => ({ what: 'doses', drug: k, kind, ...span(d.first, todayIx) })
    const parts: Part[] = [{ t: `${d.name}, ` }, { t: `${plural(n(of('logged')), 'dose', 'doses')} logged`, n: n(of('logged')), src: of('logged') }, { t: ` since ${say(d.first)}` }]
    if (n(of('short')) > 0) parts.push({ t: ', ' }, { t: `${count(n(of('short')))} not given in full`, n: n(of('short')), src: of('short') })
    if (n(of('unmarked')) > 0) parts.push({ t: ', ' }, { t: `${count(n(of('unmarked')))} unconfirmed`, n: n(of('unmarked')), src: of('unmarked') })
    facts.push({ id: `medicine_${i + 1}`, classes: ['medicine'], parts })
    facts.push({ id: `medicine_${i + 1}_start`, classes: ['medicine'], week: key(weekOf(d.first)), title: 'A medicine first logged', parts: [{ t: `${d.name}, first logged on ${say(d.first)}` }] })
  })

  // Trials: the app's one rule for when an unclosed trial stops being believed.
  const trials = trialDays(rec.trials, todayIx)
  trials.slice(-2).forEach((t, i) => {
    const when = t.closed ? `from ${range(t.first, t.last!)}` : t.last !== null && t.last < todayIx ? `from ${say(t.first)}, with no end recorded` : `since ${say(t.first)}`
    facts.push({
      id: `trial_${i + 1}`, classes: ['trial'], parts: [{ t: `the ${t.name} ${when}` }],
      ...(t.first >= startIx ? { week: key(weekOf(t.first)), title: 'The trial starts' } : {}),
    })
  })

  // Weight: always the last two together, each with its day, and the highest before them when it
  // stands above both. Without it a loss that has levelled off reads as no change.
  if (held.get('weight') !== 'own') {
    const weighed = entries.filter((e) => e.type === 'weight_check' && typeof e.kg === 'number')
    const [a, b] = weighed.slice(-2)
    if (b) {
      const lb = (e: Entry): Part => ({ t: `${kgToLbs(e.kg!)} lb on ${say(dayOf(e))}`, src: { what: 'entry', id: e.id } })
      const parts: Part[] = [lb(b), { t: ' and ' }, lb(a), { t: ', the last two weigh-ins' }]
      const high = weighed.slice(0, -2).reduce<Entry | null>((m, e) => (m === null || e.kg! > m.kg! ? e : m), null)
      if (high && Number(kgToLbs(high.kg!)) > Math.max(Number(kgToLbs(a.kg!)), Number(kgToLbs(b.kg!)))) parts.push({ t: ', and ' }, lb(high), { t: ', the highest before them' })
      // A loss is owed, whatever its size: below the engine's threshold nothing else says it here.
      const lbs = (e: Entry) => Number(kgToLbs(e.kg!))
      const lost = lbs(b) < lbs(a) || (high !== null && lbs(b) < lbs(high))
      // Under a warning about eating only a loss is said. One partly regained, or level since, is
      // said against the highest alone: the last two together would show the regain (CUL-3474).
      const beside = held.has('weight')
      if (beside && lost && high && lbs(b) >= lbs(a)) parts.splice(0, parts.length, lb(b), { t: ' and ' }, lb(high), { t: ', the highest before it' })
      if (lost || !beside) facts.push({ id: 'weight', classes: ['sign'], parts, ...(lost ? { required: true as const } : {}) })
    }
  }

  // Notes on symptoms, newest first. None under any warning: a note is about whatever the owner
  // was thinking of, not about the entry it hangs on ("Kept it all down", on a meal).
  if (warnings.length === 0) {
    let i = 0
    for (const e of [...entries].reverse()) {
      if (i >= MAX_NOTES) break
      if (!(e.type in SIGNS) || !quotable(e.note)) continue
      const words = e.note.trim()
      const one = SIGNS[e.type][0]
      facts.push({
        id: `note_${++i}`, classes: ['sign'], quote: { event_id: e.id, quote: words },
        parts: [{ t: `“${words}”`, src: { what: 'entry', id: e.id } }, { t: ` about ${e.type === 'lethargy' ? 'lethargy' : `${/^[aeiou]/.test(one) ? 'an' : 'a'} ${one}`} on ${say(dayOf(e))}` }],
      })
    }
  }

  const stretches = chaptersOf(rec.exams, trials, startIx, todayIx, today)
  // Each chapter's one most logged food. Offered as a name only where chapters differ in it: the
  // same food over every chapter names none of them.
  const topFood = stretches.map(([a, b]) => {
    const by = new Map<string, number>()
    for (const e of entries) {
      if (dayOf(e) >= a && dayOf(e) <= b) for (const f of e.meal?.foods ?? []) by.set(f.key, (by.get(f.key) ?? 0) + 1)
    }
    const [first, second] = [...by].sort((x, y) => y[1] - x[1])
    // Ranked over every food: with the real first unnamed, the second must not take its place.
    if (!first || first[1] < 5 || first[1] === second?.[1] || !foodNames.has(first[0])) return null
    // "On X" over a stretch where X was mostly left says she ate it (adversarial pass 3, B1).
    const left = (kind: 'refused' | 'unfinished') => n({ what: 'food', food: first[0], kind, ...span(a, b) })
    const gone = left('refused') + left('unfinished')
    // Against the meals somebody marked: one with no mark is not one she ate (pass 4, 2).
    const marked = entries.filter((e) => dayOf(e) >= a && dayOf(e) <= b && e.meal?.rating && e.meal.foods.some((f) => f.key === first[0])).length
    return gone === 0 || gone * 2 < marked ? first[0] : null
  })
  const foodsDiffer = new Set(topFood.filter((k) => k !== null)).size > 1
  const chapters = stretches.map(([a, b], i): Chapter => {
    const id = `c${i + 1}`
    const names: Fact[] = []
    const food = topFood[i]
    if (foodsDiffer && food !== null) names.push({ id: `${id}_food`, classes: ['food'], parts: [{ t: foodNames.get(food)! }] })
    // Never a medicine: a heading can't say how many doses were given, refused or beside another
    // (adversarial pass 3, B1). Its own fact says all of that.
    const t = trials.find((t) => t.first <= a && (t.last === null || t.last >= b))
    if (t) names.push({ id: `${id}_trial`, classes: ['trial'], parts: [{ t: `the ${t.name}` }] })
    return { id, from: key(a), to: key(b), names }
  })

  return { ok: true, sheet: { petName: petNameOf(rec.petName) ?? 'your pet', sex: rec.sex, today, facts, chapters, warned: warnings.length > 0 } }
}

/** Is "the last meal logged on Dec 3" about the owner's habit and not the pet (CUL-3457)? `days` are
 *  the days with a meal, oldest first. Dropping the opener softens the line, so each of these keeps it
 *  (adversarial passes 1 and 2, and the look after them):
 *  the first meal on record less than four weeks before that one: too little to tell;
 *  any fortnight on record with a meal on more than RARE_MAX days: they were logging, and it thinned out,
 *    as it does when a pet eats less;
 *  two of the last three days up to that meal, or three of the last seven, or no meal in the fortnight
 *    before the last one: tracking had just begun, whatever one old meal says;
 *  a silence longer than their usual gap, so never plain past four weeks. The usual one is the middle of them, the
 *    shorter of a middle two, so one trip, one illness or the time before they took it up is not a habit;
 *    with fewer than two there is none. A gap is as long as its longest run of days that each hold some
 *    entry: a day with nothing logged does not say a meal went unlogged. */
function rarelyLogged(days: readonly number[], todayIx: number, loggedDays: ReadonlySet<number>): boolean {
  const last = days[days.length - 1]
  const within = (end: number, n: number): number => days.filter((d) => d > end - n && d <= end).length
  const gapTo = (from: number, to: number): number => {
    let run = 0, longest = 0
    for (let i = from + 1; i < to; i++) { run = loggedDays.has(i) ? run + 1 : 0; longest = Math.max(longest, run) }
    return longest + 1
  }
  const gaps = days.slice(1).flatMap((d, i) => (days[i] > last - HABIT_DAYS ? [gapTo(days[i], d)] : [])).sort((a, b) => a - b)
  return last - days[0] >= 2 * RARE_DAYS && days.every((d) => within(d, RARE_DAYS) <= RARE_MAX) && within(last, 3) === 1 && within(last, 7) <= 2 &&
    within(last - RARE_DAYS, RARE_DAYS) > 0 && gaps.length >= 2 && todayIx - last <= gaps[Math.floor((gaps.length - 1) / 2)]
}

interface TrialDays { first: number; last: number | null; closed: boolean; name: string }

function trialDays(trials: readonly Trial[], todayIx: number): TrialDays[] {
  const out: TrialDays[] = []
  for (const t of trials) {
    const first = localDayIndexOf(t.startedAt)
    if (first === null || first > todayIx) continue
    // An end after `today` had not happened yet when these facts were true.
    const ended = t.endedAt ? localDayIndexOf(t.endedAt) : null
    const closed = ended !== null && ended <= todayIx
    const last = closed ? ended : trialEffectiveEndDayIndex(t)
    if (last !== null && last < first) continue
    const protein = nameOf(t.protein, 30)
    out.push({ first, last, closed, name: protein ? `${protein.toLowerCase()} trial` : 'diet trial' })
  }
  return out.sort((a, b) => a.first - b.first)
}

/** The page's chapters (`lib/recordChapters.ts`, whose imports this runtime can't load): a break
 *  at each exam, each trial's first day and the day after its last; two within 14 days become
 *  the later; at most six. The page matches a name to a chapter by its two dates and keeps its
 *  plain name on a mismatch, so a drift costs a name and never misplaces one. */
function chaptersOf(exams: readonly string[], trials: readonly TrialDays[], startIx: number, todayIx: number, today: string): [number, number][] {
  const past: number[] = []
  for (let d = latestVisitBefore(exams, today); d !== null; d = latestVisitBefore(exams, d)) past.push(localDayIndexOf(d)!)
  const candidates = [...past, ...trials.map((t) => t.first), ...trials.flatMap((t) => (t.last === null ? [] : [t.last + 1]))]
    .filter((d) => d > startIx && d <= todayIx).sort((a, b) => b - a)
  const breaks: number[] = []
  for (const d of candidates) if (breaks.length === 0 || d + MERGE_WITHIN_DAYS < breaks[0]) breaks.unshift(d)
  const starts = [startIx, ...breaks]
  const out = starts.map((s, i): [number, number] => [s, i + 1 < starts.length ? starts[i + 1] - 1 : todayIx])
  if (out.length <= MAX_CHAPTERS) return out
  const kept = out.slice(-(MAX_CHAPTERS - 1))
  return [[startIx, kept[0][0] - 1], ...kept]
}

// ── Out of date ──────────────────────────────────────────────────────────────────

/** Did something happen after `asOfMs` that an answer written then would now hide? */
export function newerSign(rec: PetRecord, asOfMs: number, nowMs: number): boolean {
  return rec.entries.some((e) => e.ms > asOfMs && e.ms <= nowMs && takesDown(e, (type) => type in SIGNS))
}

/** Does the record now owe a fact that an answer written from `then` was never asked for? Time alone
 *  can do it: a whole day with no meal owes the last one's date, with nothing logged to say so (CUL-3475).
 *  A sign owed under another window is the same sign, and the answer's first part already has it. */
export function owesMore(then: Sheet, now: Sheet): boolean {
  const owed = (s: Sheet) => new Set(s.facts.filter((f) => f.required).map((f) => f.id.replace(/_(total|visit|recent)$/, '')))
  const had = owed(then)
  return [...owed(now)].some((subject) => !had.has(subject))
}

/** Did a meal come after an answer that says when the last one was? Its line is then wrong, and an
 *  answer is written with that line far more often since `owesMore` (CUL-3475). */
export function mealsBack(then: Sheet, rec: PetRecord, asOfMs: number, nowMs: number): boolean {
  return then.facts.some((f) => f.id === 'last_meal') && rec.entries.some((e) => e.ms > asOfMs && e.ms <= nowMs && isMeal(e))
}

/** The visit and trials an answer speaks from. "Since the last visit" is false after the next one. */
export function contextOf(rec: PetRecord, ms: number, tz: string): string {
  const todayIx = localDayIndex(ms, tz)
  return JSON.stringify([latestVisitBefore(rec.exams, dayKeyFromIndex(todayIx)), trialDays(rec.trials, todayIx).map((t) => [t.first, t.closed ? t.last : null, t.last !== null && t.last < todayIx])])
}
