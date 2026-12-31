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
// left, the last meal logged, a weight that went down (CUL-3474). The meals left are said beside how
// many meals were logged, under a weight warning too (CUL-3512, ruled A 2026-12-30). A warning this file does not
// know leaves nothing out and yields no facts: `domainsOf` returns null.
//
// NO FOOD OR MEDICINE IS NAMED (CUL-3445, ruled A by the PM 2026-12-29). A typed name can be a promise
// ("Belly Soother"), and no word list is whole. So no phrase holds one, and neither model nor the page is
// given one to read. A food or a medicine is told by the day it was first logged, a trial by its dates (a
// food's protein is typed too). Every meal left and every dose missed is still counted. `src.drug`, which
// finds a dose's entries, is still its medicine's name in lower case: the phone counts by it, and it is in
// the stored answer, never drawn and never sent to a model.
//
// AS OF. The facts are built as the record stood at `asOfMs`, in one zone. A stored answer is
// checked by rebuilding them at its own moment: later entries don't move them, and an edit, a
// deletion or a late entry inside the span does.

import { recordDay } from '../../../lib/recordDates.ts'
import { dayKeyFromIndex, localDayIndex, localDayIndexOf } from '../../../lib/utils.ts'
import { kgToLbs } from '../../../lib/weightUnits.ts'
import { latestVisitBefore } from '../../../lib/visitWindow.ts'
import { collapseSameMinute } from '../../../lib/sameMinuteDuplicates.ts'
import { bloodNamed, contextOf, dayIn, drugKeyOf, type Entry, isMeal, isUneaten, lastSaid, lastMealOwed, bloodIn, type BloodSign, isShort, type Last, matching, MIN_DAYS, MIN_ENTRIES, type NoteOf, noteOf, type RecordContext, type Span, type Src, takesDown, type Trial, type TrialDays, trialDays, visitedOn } from '../../../lib/recordSummaryEntries.ts'
import { petNameOf, quotable, type Sex } from './words.ts'

// Which entries a count names is `lib/recordSummaryEntries.ts`: the phone runs the same rule before
// it draws a number and when one is tapped (CUL-3339). So is what moves the visit and trials (CUL-3504).
export { contextOf, type Entry, isUneaten, matching, type Span, type Src, type Trial }

// ── The record ───────────────────────────────────────────────────────────────────

export interface PetRecord extends RecordContext {
  petName: string | null
  sex: Sex
  entries: readonly Entry[]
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

export interface Warning { type: string; /** Everything categorical on the finding (sources.ts): how urgent it is, and why. */ state: string; symptomType?: string; incidentType?: string; /** The signs its words speak of beside its own (sources.ts `alsoOf`). */ also?: readonly string[]; text: string }
export type Domain = 'eating' | 'weight' | `sign:${string}`

const SIGN_DOMAINS: Readonly<Record<string, readonly Domain[]>> = {
  vomit: ['sign:vomit'],
  diarrhea: ['sign:diarrhea'],
  itch: ['sign:itch'], scratch: ['sign:itch'], skin_reaction: ['sign:itch'],
  cough: ['sign:cough'], sneeze: ['sign:sneeze'],
  lethargy: ['sign:lethargy'],
}

/** The two share a view on the page. No warning reads sneezes, so under one about coughing nothing else
 *  says them; fewer of them there could comfort (CUL-3604). */
const COMFORTS: Readonly<Partial<Record<Domain, Domain>>> = { 'sign:cough': 'sign:sneeze', 'sign:sneeze': 'sign:cough' }

/** `own`: a live warning is about it, so nothing is said. `other`: it is held only because it could
 *  comfort under the other warning, so what can't comfort is still said, and still owed. */
export type Hold = 'own' | 'other'

/** Everything the live warnings hold back, or null when one of them is not understood. */
export function domainsOf(warnings: readonly Warning[]): Map<Domain, Hold> | null {
  const out = new Map<Domain, Hold>()
  const other = (d: Domain) => { if (!out.has(d)) out.set(d, 'other') }
  const own = (d: Domain) => { out.set(d, 'own'); const x = COMFORTS[d]; if (x) other(x) }
  for (const w of warnings) {
    for (const sign of w.also ?? []) {
      const d = SIGN_DOMAINS[sign]
      if (!d) return null
      for (const x of d) own(x)
    }
    // Each comforts under the other: meals logged under a weight loss, a gain under a cat not eating.
    // Meals logged are said there only beside the ones left (CUL-3512).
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

export interface Part { t: string; n?: number; src?: Src; /** On a run that prints when the last one was. */ last?: Last }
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
  /** What the app says itself, whole, in the first part (`check.ts`): a dose not given or not confirmed,
   *  an entry under Other, blood in a note or marked on a photo (CUL-3585). Never sent to a model: one that is not asked for a line can't
   *  leave it out, and what is sent stays what the owner said yes to. All that shows of it there is a
   *  last meal without `plain`, as any symptom leaves it. */
  told: readonly Fact[]
  /** Every entry with a note, by id, day and kind and never by its words, oldest first. How many the words left
   *  out is known only once they are written (`notesTold`). */
  noted: readonly { id: string; day: string; of: NoteOf; on: NotedOn | null }[]
  /** The record's first day. */
  from: string
  chapters: readonly Chapter[]
  /** A warning stands over this page. It is about the pet, so it counts as a sign on screen: the
   *  cause line is owed beside it even when no sign is named below. */
  warned: boolean
}
export type SheetResult = { ok: true; sheet: Sheet } | { ok: false; reason: 'thin' | 'warning_unknown' | 'sign_unknown' }

export const textOf = (f: Pick<Fact, 'parts'>): string => f.parts.map((p) => p.t).join('')

const RECENT_DAYS = 14
const MEALS_DAYS = 28
const PEAK_MIN = 3
/** Two or more in the last days are said beside whatever is owed, or 5 today read as 5 in 14 days. */
const BURST_DAYS = 3
const BURST_MIN = 2
/** Every kind of entry this file says something of, or knows is ordinary. A record holding any other
 *  (the skin signs nothing logs today, or a kind added later) gets no answer rather than one that
 *  leaves it out. */
const KNOWN_TYPES: ReadonlySet<string> = new Set([...Object.keys(SIGNS), 'meal', 'medication', 'weight_check', 'stool_normal', 'other'])
const BLOOD_SAID: Readonly<Record<BloodSign, string>> = { blood: 'blood', red: 'something red', black: 'something black or tarry', grounds: 'something like coffee grounds' }
const EARNED = 3
/** `rarelyLogged`: a meal on RARE_MAX days or fewer in any fortnight, a meal log at least four weeks old,
 *  and the owner's usual gap read over the eight weeks up to the last meal. */
const RARE_DAYS = 14
const RARE_MAX = 3
const HABIT_DAYS = 4 * RARE_DAYS
const NO_MARK = ' with no mark for how much was eaten'
const MAX_NOTES = 8
const MAX_MEDICINES = 4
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
  if (rec.entries.some((e) => !KNOWN_TYPES.has(e.type))) return { ok: false, reason: 'sign_unknown' }
  if (entries.length < MIN_ENTRIES || todayIx - dayOf(entries[0]) + 1 < MIN_DAYS) return { ok: false, reason: 'thin' }
  const startIx = dayOf(entries[0])
  const loggedDays = new Set(entries.map(dayOf))
  const repeats = new Set(collapseSameMinute(entries.filter((e) => e.type in SIGNS).map((e) => ({ id: e.id, type: e.type, occurredAt: new Date(e.ms).toISOString(), foodItemId: null, bowlKey: null }))).droppedEventIds)

  const say = (i: number): string => recordDay(key(i), today) ?? key(i)
  const range = (a: number, b: number): string => {
    const x = key(a), y = key(b)
    if (x.slice(0, 7) !== y.slice(0, 7)) return `${say(a)} to ${say(b)}`
    // One month states its year once, after both days: "Nov 10, 2026 to 28" is no date (CUL-3585).
    const bare = recordDay(x, x) ?? x
    return `${bare} to ${Number(y.slice(8))}${say(a).slice(bare.length)}`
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
  const mealCover = (a: number, b: number): Part | null => {
    const on = new Set(entries.filter((e) => isMeal(e) && dayOf(e) >= a && dayOf(e) <= b).map(dayOf))
    if (on.size === 0 || on.size === b - a + 1) return null
    const last = Math.max(...on)
    return { t: ` on ${count(on.size)} of ${count(b - a + 1)} days, the last on ${say(last)},`, last: { src: { what: 'meals', kind: 'meal', ...span(a, b) }, day: key(last) } }
  }
  const weekOf = (i: number): number => i - (((i + 4) % 7) + 7) % 7 // 1970-01-01 was a Thursday; weeks open on Sunday

  const facts: Fact[] = []
  const visit = latestVisitBefore(rec.exams, today)
  const visitIx = visit === null ? null : localDayIndexOf(visit)
  // A visit before the first entry gives no window anybody could have logged in full.
  const sinceIx = visitIx !== null && visitIx >= startIx ? visitIx : null
  // On the day of a visit the one before it is not the last (CUL-3585).
  const sinceVisit = sinceIx !== null && visitedOn(rec.exams, todayIx) ? `since the visit on ${say(sinceIx)}` : 'since the last visit'
  const recentIx = Math.max(startIx, todayIx - RECENT_DAYS + 1)

  // Signs, in the order each was first logged.
  for (const type of new Set(entries.map((e) => e.type).filter((t) => t in SIGNS))) {
    if (held.get(`sign:${type}`) === 'own') continue
    // Under a warning about the other half of its view: how many in all and in the last days, and a
    // comparison only where most of them are recent, which no reader can take for a fall.
    const beside = held.has(`sign:${type}`)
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
    if (sinceIx !== null && !beside) {
      const days = todayIx - sinceIx + 1
      const now: Src = { what: 'sign', type, ...span(sinceIx, todayIx) }
      if (n(now) > 0) {
        const parts: Part[] = [{ t: plural(n(now), one, many), n: n(now), src: now }, { t: `${daysOf(now)} in the ${plural(days, 'day', 'days')} ${sinceVisit}${cover(sinceIx, todayIx, true, type)}` }]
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
    if (n(lately) > 0 && recentIx > startIx && (beside ? n(lately) * 2 > n(all) : recentIx !== sinceIx)) {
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
    // Every sign the page has an icon for (T-5: three entries, or one in the last two weeks), and every one
    // inside the days the meals line speaks for (CUL-3604), is always said, up, down or level. Judging which ones are "worse" needs a rate, a cluster and a
    // duplicate rule, and each one missed something (adversarial passes 1 and 2). What is owed is
    // the narrowest phrase that still covers the last two weeks, or the whole record.
    const owedIx = Math.min(sinceIx ?? todayIx, todayIx - MEALS_DAYS + 1)
    if (mine.length >= EARNED || mine.some((e) => dayOf(e) >= owedIx)) {
      const has = (id: string) => facts.findIndex((f) => f.id === id)
      const covers = sinceIx !== null && sinceIx <= recentIx
      const owed = [has(`${type}_recent`), covers ? has(`${type}_visit`) : -1, has(`${type}_total`)].find((i) => i >= 0)!
      const burst: Src = { what: 'sign', type, ...span(Math.max(startIx, todayIx - BURST_DAYS + 1), todayIx) }
      const lastDays: Part[] = n(burst) < BURST_MIN ? [] : [{ t: ', with ' }, { t: count(n(burst)), n: n(burst), src: burst }, { t: ` since ${say(todayIx - BURST_DAYS + 1)}` }]
      // Straight after the count it is part of: at the end it would read as the older window's.
      const [counted, when, ...rest] = facts[owed].parts
      facts[owed] = { ...facts[owed], parts: [counted, when, ...lastDays, ...rest], required: true }
    }
    if (beside) continue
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
  const mealsIx = sinceIx ?? Math.max(startIx, todayIx - MEALS_DAYS + 1)
  const mealsWhen = sinceIx !== null ? sinceVisit : `from ${range(mealsIx, todayIx)}`
  const of = (kind: Extract<Src, { what: 'meals' }>['kind'], a: number): Src => ({ what: 'meals', kind, ...span(a, todayIx) })
  /** Treats, or bowls left out, that were left. One rule counts refused and part eaten together, so how
   *  many were refused is said beside it: no food's own line is left to say it (CUL-3445). That number opens
   *  nothing: a rule of its own is one the phones in the field don't know, and they would refuse the answer. */
  const leftOf = (kind: 'treat_left' | 'bowl_left', a: number): Part[] => {
    const src = of(kind, a), all = n(src)
    if (all === 0) return []
    const refused = matching(src, entries, tz).filter((e) => e.meal!.rating === 'refused').length
    const words = `${kind === 'treat_left' ? plural(all, 'treat', 'treats') : `${plural(all, 'meal', 'meals')} from a bowl left out`} refused${refused === all ? '' : ' or not finished'}`
    return [{ t: words, n: all, src }, ...(refused > 0 && refused < all ? [{ t: ` (${count(refused)} refused)` }] : [])]
  }
  if (!held.has('eating')) {
    const meals = of('meal', mealsIx)
    if (n(meals) > 0) {
      const treats = of('treat', mealsIx), refused = of('refused', mealsIx), left = of('unfinished', mealsIx), unrated = of('unrated', mealsIx)
      const parts: Part[] = [{ t: plural(n(meals), 'meal', 'meals'), n: n(meals), src: meals }]
      // Straight after the meals: the days and the last one are theirs, not the treats'.
      const on = mealCover(mealsIx, todayIx)
      if (on !== null) parts.push(on)
      if (n(treats) > 0) parts.push({ t: ' and ' }, { t: plural(n(treats), 'treat', 'treats'), n: n(treats), src: treats })
      parts.push({ t: ` logged ${mealsWhen}${on === null ? cover(mealsIx, todayIx) : ''}` })
      for (const kind of ['treat_left', 'bowl_left'] as const) if (n(of(kind, mealsIx)) > 0) parts.push({ t: ', ' }, ...leftOf(kind, mealsIx))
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
      const said: Part[][] = [leftOf('treat_left', a), leftOf('bowl_left', a)]
      for (const [kind, words] of [['unfinished', 'not finished'], ['refused', 'refused']] as const) {
        const src = of(kind, a)
        if (n(src) > 0) said.unshift([{ t: `${plural(n(src), 'meal', 'meals')} ${words}`, n: n(src), src }])
      }
      return said.filter((p) => p.length > 0).flatMap((p, i) => (i === 0 ? p : [{ t: ' and ' }, ...p]))
    }
    const total = (p: readonly Part[]) => p.reduce((sum, x) => sum + (x.n ?? 0), 0)
    const lately = left(recentIx), ever = left(startIx)
    /** Beside every window of the line, how many meals were logged in it, on how many of its days when a day
     *  has none, and how many nobody marked. Few refused can mean few meals logged or marked, not more eaten,
     *  and a dose a day hides the first from `cover` (CUL-3483; CUL-3512, ruled A by the PM 2026-12-30). Said
     *  when nothing looks missing too: how many meals a pet should have had is not on record.
     *  A treat is not a meal, so where treats are among what was left the words say so. */
    const logged = (a: number): Part[] => {
      const days = todayIx - a + 1, entered = loggedIn(a, todayIx)
      const meals = of('meal', a), unmarked = of('unrated', a)
      const fedDays = new Set(matching(meals, entries, tz).map(dayOf)).size
      const open = entered < days ? ` (entries on ${count(entered)} of ${count(days)} days, ` : ' ('
      // When every day with an entry has a meal, that gap is already said.
      const on = fedDays < entered ? ` on ${count(fedDays)} of ${count(days)} days` : entered === days ? '' : entered === 1 ? ' on that day' : ' on those days'
      if (n(meals) === 0) return [{ t: `${open}no meals logged)` }]
      return [
        { t: open }, { t: plural(n(meals), 'meal', 'meals'), n: n(meals), src: meals },
        { t: ` logged${on}${n(of('treat_left', a)) > 0 ? ', apart from treats' : ''}` },
        ...(n(unmarked) > 0 ? [{ t: ', ' }, { t: `${count(n(unmarked))}${NO_MARK}`, n: n(unmarked), src: unmarked }] : []),
        { t: ')' },
      ]
    }
    /** What the mark is of, once a line. */
    const once = (parts: readonly Part[]): Part[] => {
      const first = parts.findIndex((p) => p.t.endsWith(NO_MARK))
      return parts.map((p, i) => (i > first && p.t.endsWith(NO_MARK) ? { ...p, t: `${count(p.n!)} with no mark` } : p))
    }
    const burstIx = Math.max(startIx, todayIx - BURST_DAYS + 1)
    const burst = left(burstIx)
    // Said as part of the two weeks, or they would read as more meals on top.
    const those = lately.length === 1 ? burst.map((x) => ({ ...x, t: `${count(x.n!)} of them` })) : [{ t: 'of them ' }, ...burst]
    const lastDays: Part[] = burst.length === 0 ? [] : [{ t: ', ' }, ...those, { t: ` since ${say(burstIx)}` }, ...logged(burstIx)]
    const twoWeeks: Part[] = [...lately, { t: ` from ${range(recentIx, todayIx)}` }, ...logged(recentIx)]
    const whole: Part[] = [...ever, { t: ` ${lately.length > 0 ? 'in all ' : ''}since ${say(startIx)}` }, ...logged(startIx)]
    const older = total(ever) > total(lately)
    // Beside a weight warning nothing recent is left out, and the whole count leads: "1 in two weeks,
    // and 62 in all" reads as eating come back, and hiding the 1 hid real refusals (CUL-3474; ruled
    // A by the PM 2026-12-29, ask 1784). The last three days are said however few they hold. With no such
    // warning they are said as a sign's are: two or more, of any kind together (CUL-3483).
    if (ever.length > 0) {
      const parts = lately.length === 0 ? whole
        : held.has('eating') ? [...(older ? [...whole, { t: ', with ' }] : []), ...twoWeeks, ...lastDays]
        : [...twoWeeks, ...(total(burst) >= BURST_MIN ? lastDays : []), ...(older ? [{ t: ', and ' }, ...whole] : [])]
      facts.push({ id: 'not_eaten', classes: ['sign'], required: true, parts: once(parts) })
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
      // meal on, a symptom, an entry under Other, blood in a note or marked, a dose not given in full or a
      // weight below an earlier one. The habit may be real, and the silence still worth telling.
      const near = entries.filter((e) => dayOf(e) >= dayOf(last) - 3)
      const ill = warnings.length > 0 || near.some((e) => e.type in SIGNS || e.type === 'other' || e.marked || bloodNamed(e).length > 0 || isShort(e) ||
        (typeof e.kg === 'number' && entries.some((x) => x.ms < e.ms && typeof x.kg === 'number' && x.kg > e.kg!)))
      const rarely = eaten && !ill && rarelyLogged([...new Set(fed.map(dayOf))], todayIx, loggedDays)
      // The phone reads these words to know the line is there (`lib/recordSummary.ts` `LAST_MEAL`).
      facts.push({ id: 'last_meal', classes: ['sign'], required: true, ...(rarely ? { plain: true as const } : {}), parts: [{ t: `the last meal logged on ${say(dayOf(last))}${refused ? ', which was refused' : ''}` }] })
    }
  }
  if (!held.has('eating')) {
    // New foods, by day: with no name, two on one day are one line.
    const firsts = new Map<string, number>()
    for (const e of entries) for (const f of e.meal?.foods ?? []) if (!firsts.has(f.key)) firsts.set(f.key, dayOf(e))
    const newOn = [...firsts.values()].filter((d) => d >= startIx + RECENT_DAYS)
    ;[...new Set(newOn)].sort((a, b) => b - a).slice(0, 3).forEach((d, i) => {
      const one = newOn.filter((x) => x === d).length === 1
      facts.push({ id: `new_food_${i + 1}`, classes: ['food'], week: key(weekOf(d)), title: one ? 'A food first logged' : 'Foods first logged', parts: [{ t: `${one ? 'a food' : 'more than one food'} first logged on ${say(d)}` }] })
    })
  }

  // Medicines: doses are logged, never "taken" (the page's own rule). The newest few, and any older one
  // with a dose not given in full or unconfirmed: that must not go unsaid because newer ones took its place.
  const drugs = new Map<string, number>()
  const loose: Entry[] = []
  for (const e of entries) {
    // A dose with no medicine on record is a medicine of its own by its key. It takes no other's place
    // and starts nothing (adversarial pass 1, B2).
    if (e.dose?.drugKey === drugKeyOf(null, e.id)) loose.push(e)
    else if (e.dose && !drugs.has(e.dose.drugKey)) drugs.set(e.dose.drugKey, dayOf(e))
  }
  const doses = (drug: string, first: number, kind: 'logged' | 'short' | 'unmarked'): Extract<Src, { what: 'doses' }> => ({ what: 'doses', drug, kind, ...span(first, todayIx) })
  const missed = (k: string, first: number): Part[] => ([['short', 'not given in full'], ['unmarked', 'unconfirmed']] as const).flatMap(([kind, words]) => {
    const src = doses(k, first, kind)
    return n(src) > 0 ? [{ t: ', ' }, { t: `${count(n(src))} ${words}`, n: n(src), src }] : []
  })
  /** When the last one was, once a day has none: "21 doses logged since then" reads as still going. So where there
   *  is no day to print (`lastSaid`), "since then" goes too: these may have stopped, and the line can't say when. */
  const sinceThen = (k: string, first: number): Part[] => {
    const src = doses(k, first, 'logged')
    if (n(src) < 2 || matching({ ...src, from: today }, entries, tz).length > 0) return [{ t: ' since then' }]
    const said = lastSaid(src, entries, tz)
    // Nor where none that day was given in full: the last one logged would read as the last one the pet had. The
    // app's own line says that day, and what it was (`doseLine`; CUL-3641).
    const given = said !== null && matching({ ...src, from: said, to: said }, entries, tz).some((e) => e.dose!.adherence === 'given')
    return said === null || !given ? [] : [{ t: ` since then, the last on ${recordDay(said, today) ?? said}`, last: { src, day: said } }]
  }
  const seen = new Map<number, number>()
  const shown = [...drugs].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).filter(([k, d], i) => i < MAX_MEDICINES || missed(k, d).length > 0)
  shown.forEach(([k, first], i) => {
    const nth = seen.get(first) ?? 0
    seen.set(first, nth + 1)
    const logged = doses(k, first, 'logged')
    // Two on one day are told apart, each by itself, or the second would read as the first said again.
    const sameDay = [...drugs.values()].filter((d) => d === first).length
    const which = sameDay === 1 ? 'a medicine' : `medicine ${nth + 1} of ${sameDay}`
    facts.push({ id: `medicine_${i + 1}`, classes: ['medicine'], parts: [{ t: `${which} first logged on ${say(first)}, ` }, { t: `${plural(n(logged), 'dose', 'doses')} logged`, n: n(logged), src: logged }, ...sinceThen(k, first), ...missed(k, first)] })
    // One there from the first days is not a start, as with foods: only the log is.
    if (nth > 0 || first < startIx + RECENT_DAYS) return
    const one = sameDay === 1
    facts.push({ id: `medicine_${i + 1}_start`, classes: ['medicine'], week: key(weekOf(first)), title: one ? 'A medicine first logged' : 'Medicines first logged', parts: [{ t: `${one ? 'a medicine' : 'more than one medicine'} first logged on ${say(first)}` }] })
  })
  loose.filter((e) => e.dose!.adherence !== 'given').forEach((e, i) => {
    const unmarked = e.dose!.adherence === null
    const day = dayOf(e), src: Src = { what: 'doses', drug: e.dose!.drugKey, kind: unmarked ? 'unmarked' : 'short', ...span(day, day) }
    facts.push({ id: `medicine_${shown.length + i + 1}`, classes: ['medicine'], parts: [{ t: '1 dose', n: 1, src }, { t: `, ${unmarked ? 'unconfirmed' : 'not given in full'} on ${say(day)}, with no medicine recorded` }] })
  })

  // Trials: the app's one rule for when an unclosed trial stops being believed.
  const trials = trialDays(rec.trials, todayIx)
  // With no name, two trials would both be "the diet trial".
  const aTrial = trials.length > 1 ? 'a diet trial' : 'the diet trial'
  trials.slice(-2).forEach((t, i) => {
    const when = t.closed ? `from ${range(t.first, t.last!)}` : t.last !== null && t.last < todayIx ? `from ${say(t.first)}, with no end recorded` : `since ${say(t.first)}`
    facts.push({
      id: `trial_${i + 1}`, classes: ['trial'], parts: [{ t: `${aTrial} ${when}` }],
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

  const noted = entries.flatMap((e): Sheet['noted'][number][] => {
    const of = noteOf(e)
    return of === null ? [] : [{ id: e.id, day: key(dayOf(e)), of, on: of === 'symptom' ? null : e.type === 'meal' ? (isMeal(e) ? 'meal' : 'treat') : e.type === 'medication' ? 'dose' : e.type === 'weight_check' ? 'weigh-in' : 'stool' }]
  })
  const told = toldOf()
  function toldOf(): Fact[] {
    const out: Fact[] = []
    const lastOf = (es: readonly Entry[]): string => (es.length === 1 ? ` on ${say(dayOf(es[0]))}` : `, the last on ${say(dayOf(es[es.length - 1]))}`)

    // First, and under any warning. Beside one about vomits or stools the day is left out: "last on Nov 1"
    // under a warning about blood yesterday says the blood is old.
    const dated = held!.get('sign:vomit') !== 'own' && held!.get('sign:diarrhea') !== 'own'
    const last = (d: number) => (dated ? ` (last on ${say(d)})` : '')
    const blood = new Map<BloodSign, number>()
    for (const e of entries) for (const sign of bloodIn(e)) blood.set(sign, dayOf(e))
    const seenIn = (Object.keys(BLOOD_SAID) as BloodSign[]).filter((sign) => blood.has(sign)).map((sign) => `${BLOOD_SAID[sign]}${last(blood.get(sign)!)}`)
    if (seenIn.length > 0) out.push({ id: 'told_blood', classes: ['sign'], parts: [{ t: `Your notes mention ${seenIn.length === 1 ? seenIn[0] : `${seenIn.slice(0, -1).join(', ')} and ${seenIn[seenIn.length - 1]}`}` }] })
    // Who marked it, the owner or the photo's read, is not said: the row can't always tell.
    for (const [id, what, on] of [['told_marked_blood', 'Blood is marked or mentioned', (e: Entry) => e.marked?.blood], ['told_marked_colour', 'Something red or black is marked or mentioned', (e: Entry) => e.marked?.colour], ['told_marked_foreign', 'Something that may not be food is marked', (e: Entry) => e.marked?.foreign]] as const) {
      const es = entries.filter(on)
      if (es.length > 0) out.push({ id, classes: ['sign'], parts: [{ t: `${what} in the details of a vomit or stool you logged${last(dayOf(es[es.length - 1]))}` }] })
    }

    const doseLine = (id: string, kind: 'short' | 'unmarked', mineAll: readonly Entry[]) => {
      if (mineAll.length === 0) return
      // One word for the whole line, or "3 refused, and 9 in all" would call 9 refused.
      const word = kind === 'unmarked' ? 'unconfirmed' : mineAll.every((e) => e.dose!.adherence === 'refused') ? 'refused' : 'not given in full'
      // Straight after its own count. After "(41 doses logged)" it reads as the day of the last dose, and a wrong
      // last dose can bring a second one (CUL-3641).
      const day = say(dayOf(mineAll[mineAll.length - 1])), latest = mineAll.length === 1 ? `, on ${day},` : `, most recently on ${day},`
      /** From a day on, beside how many were logged: few can mean few logged. */
      const since = (a: number, when: string, all: boolean): Part[] => {
        const mine = mineAll.filter((e) => dayOf(e) >= a), refused = mine.filter((e) => e.dose!.adherence === 'refused').length
        const logged = entries.filter((e) => e.dose && dayOf(e) >= a).length
        const drugKeys = [...new Set(mine.map((e) => e.dose!.drugKey))]
        const t = all ? count(mine.length) : plural(mine.length, 'dose', 'doses')
        // A number opens one medicine's doses: a selector over all of them is one installed phones don't know.
        return [drugKeys.length === 1 ? { t, n: mine.length, src: doses(drugKeys[0], a, kind) } : { t },
          { t: ` ${all ? 'in all' : word}${all ? '' : latest}${word === 'not given in full' && refused > 0 ? (all ? ` (${count(refused)} refused)` : (mine.length === 1 ? ' refused,' : ` ${count(refused)} of them refused,`)) : ''} ${when} (${plural(logged, 'dose', 'doses')} logged)` }]
      }
      const lately = mineAll.some((e) => dayOf(e) >= recentIx), older = mineAll.some((e) => dayOf(e) < recentIx)
      const whole = `since ${say(startIx)}`
      const parts = !lately ? since(startIx, whole, false) : [...since(recentIx, `from ${range(recentIx, todayIx)}`, false), ...(older ? [{ t: ', and ' }, ...since(startIx, whole, true)] : [])]
      // With none on a later day, it says so: no medicine's own line can (`sinceThen`). One given that same day is said
      // with it, and whether it went in under the same name: "refused, and none since" would hide it, and leaving both
      // out would hide that the doses stopped. `last` takes the words down once they are no longer so.
      const lastDay = dayOf(mineAll[mineAll.length - 1]), of = mineAll.filter((e) => dayOf(e) === lastDay).map((e) => e.dose!.drugKey)
      const given = entries.filter((e) => e.dose?.adherence === 'given' && dayOf(e) === lastDay)
      const src = doses(of[of.length - 1], startIx, given.length > 0 ? 'logged' : kind), said = lastSaid(src, entries, tz)
      const too = given.length === 0 ? 'no dose logged' : `a dose ${given.some((e) => of.includes(e.dose!.drugKey)) ? '' : 'under another name '}marked given that day too, and none logged`
      const none: Part[] = said === key(lastDay) && said !== today ? [{ t: `, with ${too} on a day after ${day}`, last: { src, day: said } }] : []
      out.push({ id, classes: ['medicine'], parts: [...parts, ...none] })
    }
    doseLine('told_doses', 'short', entries.filter(isShort))
    doseLine('told_unconfirmed', 'unmarked', entries.filter((e) => e.dose && e.dose.adherence === null))

    // Not said: that AI doesn't read them. This summary's doesn't, and Ask's can (rls-privacy-reviewer).
    // Counted with a sign's selector, which every phone has. Classed as one too: it can be anything.
    const others = entries.filter((e) => e.type === 'other')
    if (others.length > 0) {
      const all: Src = { what: 'sign', type: 'other', ...span(startIx, todayIx) }, lately: Src = { ...all, from: key(recentIx) }
      out.push({ id: 'told_other', classes: ['sign'], parts: [
        { t: plural(others.length, 'entry', 'entries'), n: others.length, src: all }, { t: others.length === 1 ? ' under Other' : ` under Other since ${say(startIx)}` },
        ...(n(lately) > 0 && n(lately) < others.length ? [{ t: ', ' }, { t: `${count(n(lately))} of them`, n: n(lately), src: lately }, { t: ` since ${say(recentIx)}` }] : []),
        { t: lastOf(others) },
      ] })
    }
    return out
  }

  const chapters = chaptersOf(rec.exams, trials, startIx, todayIx, today).map(([a, b], i): Chapter => {
    const id = `c${i + 1}`
    // Only ever a trial. A food has no name here, and a heading can't say how many doses were given,
    // refused or beside another (adversarial pass 3, B1): the medicine's own fact says all of that.
    const inTrial = trials.some((t) => t.first <= a && (t.last === null || t.last >= b))
    return { id, from: key(a), to: key(b), names: inTrial ? [{ id: `${id}_trial`, classes: ['trial'], parts: [{ t: aTrial }] }] : [] }
  })

  return { ok: true, sheet: { petName: petNameOf(rec.petName) ?? 'your pet', sex: rec.sex, today, facts, told, noted, from: key(startIx), chapters, warned: warnings.length > 0 } }
}

const NOTED_ON = ['meal', 'treat', 'dose', 'weigh-in', 'stool'] as const
type NotedOn = typeof NOTED_ON[number]

/** How many notes the words left out, once it is known which they quote (CUL-3600, ruled A by the PM
 *  2026-12-30). No list of words decides which of them matter: a note that is not quoted is counted, so quoting a
 *  harmless one can't look like having read them all. Beside a warning the day is left out: an old one would
 *  say it is over. The ones not on a symptom never give a day, since the next meal's note would move it. */
export function notesTold(sheet: Sheet, quoted: ReadonlySet<string>): Fact[] {
  const out: Fact[] = []
  const say = (id: string, of: NoteOf, classes: readonly FactClass[], words: (n: number, left: Sheet['noted']) => [on: string, end: string]) => {
    const left = sheet.noted.filter((x) => x.of === of && !quoted.has(x.id)), n = left.length
    if (n === 0) return
    const except = sheet.noted.filter((x) => x.of === of && quoted.has(x.id)).map((x) => x.id)
    const [on, end] = words(n, left)
    out.push({ id, classes, parts: [
      { t: plural(n, 'note', 'notes'), n, src: { what: 'notes', of, except, from: sheet.from, to: sheet.today } },
      { t: ` on ${on} ${n === 1 ? 'isn’t' : 'aren’t'} in this summary${end}` },
    ] })
  }
  say('told_notes', 'symptom', ['sign'], (n, left) => {
    const last = left[left.length - 1].day, day = recordDay(last, sheet.today) ?? last
    return n === 1 ? [`a symptom${sheet.warned ? '' : ` on ${day}`}`, ''] : ['symptoms', sheet.warned ? '' : `, the last on ${day}`]
  })
  say('told_notes_other', 'ordinary', [], (n, left) => {
    const on = NOTED_ON.filter((k) => left.some((x) => x.on === k)).map((k) => (n === 1 ? `a ${k}` : `${k}s`))
    return [on.length === 1 ? on[0] : `${on.slice(0, -1).join(', ')} and ${on[on.length - 1]}`, '']
  })
  return out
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
  return rec.entries.some((e) => e.ms > asOfMs && e.ms <= nowMs && takesDown(e))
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
