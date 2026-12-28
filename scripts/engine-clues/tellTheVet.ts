// The sixth idea: "What to tell your vet", six lines at most, from the record and the clues.
//
// It opens when a visit is booked within ten days, or on a night a warning asks for a call. It is the
// only part of the clue tier that shows on such a night, because it helps with the call. On that night it
// says to call first, and leaves out anything that would send her off to look something up before she rings.
//
// EVERY COUNT CAN BE CHECKED BY HAND. A sign is counted the way the log shows it (each entry, and the days it
// fell on), never in bouts or episodes; every stretch says how many of its days have anything logged; and
// nothing is compared with days the log does not reach. A wrong count in front of a vet is worse than none.
// None of these lines says a pet is well, and none is a reason not to call.

import { clockOf, CLUE_CONFIG, dateOf, half, LINE_MAX, listOf, n, onDay, runsOf, signWord, unitSlip, weightsKept, type Clue } from './clues.ts'
import { DAY, HOUR, isMeal, LOOKBACK_DAYS, type ClueWeight, type Known } from './clueRecord.ts'
import { ALL_SIGNS, maskingSpansFor, spansTouching, type MaskSign } from '../../lib/maskingSpans.ts'
import { WEIGHT_RULES } from '../../lib/weightStory.ts'

export interface VetList { title: string; /** Said over the list on a night that asks for a call. */ first: string | null; lines: string[]; ask: string }

export const VET_LINES = 6
const KG_LB = 2.20462
/** The two weeks the live "not eating" warning reads. */
const EATING_DAYS = CLUE_CONFIG.eatingWarningDays
/** Four weeks, or back to the last visit when that is two weeks to three months ago: three months is half of
 *  what the engine reads, so there is always as long again before it to compare with. */
const USUAL_DAYS = 28
/** The week the live vomiting warning counts over (reflection.windowDays in detection.ts; clues.test.ts holds it). */
export const CALL_DAYS = 7
const VISIT_DAYS = [14, LOOKBACK_DAYS / 2] as const

function weightLine(k: Known, on: (ms: number) => string): string | null {
  const show = (w: ClueWeight): string => `${k.rec.pet.units === 'lb' ? `${(w.kg * KG_LB).toFixed(1)} lb` : `${w.kg.toFixed(1)} kg`} on ${on(w.at)}`
  const all = weightsKept(k)
  const last = all[all.length - 1]
  if (!last) return null
  const before = all.filter((w) => k.day(w.at) < k.day(last.at))
  if (before.length === 0) return `Weight: ${show(last)}. It is the only one logged.`
  const top = before.reduce((a, b) => (b.kg >= a.kg ? b : a))
  // Down from the highest, as the live weight warning reads it. A cat can gain and then lose, and the first
  // weight on file would hide that. Otherwise the one before it, with no word about what it means.
  const down = (top.kg - last.kg) / top.kg >= WEIGHT_RULES.softLossFrac
  const other = down ? top : before[before.length - 1]
  return `Weight: ${show(last)}${down ? ', down from ' : '. Before that, '}${show(other)}.${unitSlip(last.kg, other.kg) ? ' Check that both are in the same unit.' : ''}`
}

/** How far back tonight's list looks: this week on a call night, back to the last visit when that is recent enough,
 *  otherwise four weeks. `since` is the visit, when it is the visit. */
function reach(k: Known, callTonight: boolean): { days: number; since: number | null } {
  const visit = k.visits[k.visits.length - 1]
  const ago = visit ? k.today - k.day(visit.at) : -1
  const sinceVisit = !callTonight && visit !== undefined && ago >= VISIT_DAYS[0] && ago <= VISIT_DAYS[1]
  return { days: callTonight ? CALL_DAYS : sinceVisit ? ago : USUAL_DAYS, since: sinceVisit ? visit.at : null }
}

/** What is new in the bowl. It is the first thing a vet asks, and the log knows. Never "nothing is new": a food nobody
 *  logged would make that untrue. On a call night it looks back four weeks, not one, since a food can take that long.
 *  New is what it is in "what was new" (clues.ts): first seen, or back after three weeks away, once there are three weeks
 *  of meals to compare with. Read by the name the owner sees, so two entries for one food are one food. */
function newFoodLine(k: Known, callTonight: boolean): string | null {
  const { days, since } = reach(k, callTonight)
  const from = k.today - Math.max(days, USUAL_DAYS)
  const began = k.feeds[0] ? k.day(k.feeds[0].at) : k.today
  const last = new Map<string, number>()
  const found = new Map<string, { name: string; day: number; back: boolean }>()
  for (const f of k.feeds) {
    if (f.food === 'unnamed') continue
    const day = k.day(f.at)
    const prev = last.get(f.label)
    if (day > from && day - began >= CLUE_CONFIG.newAfterDays && (prev === undefined || day - prev >= CLUE_CONFIG.newAfterDays) && !found.has(f.label)) found.set(f.label, { name: f.label, day, back: prev !== undefined })
    last.set(f.label, day)
  }
  const all = [...found.values()]
  if (all.length === 0) return null
  const say = all.slice(-3).map((t) => `${t.name} ${t.back ? 'back ' : ''}on ${onDay(t.day)}`)
  return `New to eat ${since !== null ? 'since that visit' : 'in the last four weeks'}: ${listOf(say)}${all.length > 3 ? `, and ${all.length - 3} more before that` : ''}.`
}

/** What may be hiding a sign between two days: a medicine that can, from its first dose until six weeks after its last,
 *  or a visit up to six weeks before, where an injection the log never sees may have been given. The table and the
 *  spans are the live app's (lib/maskingSpans.ts), and so is the rule: a zero beside one of these reads as "it worked",
 *  so it is never printed (docs/nyx-care-state-requirements.md 5.1). A name the table doesn't know may hide anything, and
 *  that includes ear drops, as it does in the live app. */
export function mayHide(k: Known, type: string, from: number, to: number): string | null {
  const key = (d: number): string => new Date(d * DAY).toISOString().slice(0, 10)
  const all = [...k.courses, ...k.doses]
  const given = [...new Map(all.map((d) => [d.drug, d.label]))].flatMap(([drug, label]) => runsOf(k, drug).map((r) => ({ label, from: r.from, to: r.open ? null : r.last })))
  // The course as it was written down counts too, as it does in the live app: the last dose is often not logged.
  const planned = k.courses.map((c) => ({ label: c.label, from: k.day(c.from), to: c.to === null ? null : k.day(c.to) }))
  const courses = [...given, ...planned].map((c) => ({ drugLabel: c.label, names: [c.label], startedOn: key(c.from), endedOn: c.to === null ? null : key(c.to) }))
  const input = { courses, visitsOn: k.visits.map((v) => key(k.day(v.at))), todayIndex: k.today, timeZone: k.rec.tz }
  // A sign the table doesn't cover is treated as one any medicine may hide.
  const spans = (ALL_SIGNS as readonly string[]).includes(type) ? maskingSpansFor(type as MaskSign, input) : ALL_SIGNS.flatMap((s) => maskingSpansFor(s, input))
  // One name, the likeliest: a medicine the table knows can hide it, then something given at a visit, then a name the table
  // can't rule out, and one that stays in the ear or on the skin last. Within each, the one still being given or stopped
  // last. One pill of something unknown a month ago must not be named in place of the steroid she is on.
  const outside = new Set(all.filter((d) => d.local).map((d) => d.label))
  const rank = (s: (typeof spans)[number]): number => (s.kind === 'visit' ? 1 : !s.unresolved ? 0 : outside.has(s.course.course.drugLabel) ? 3 : 2)
  const span = spansTouching(spans, from, to).sort((a, b) => rank(a) - rank(b) || b.toDay - a.toDay)[0]
  return span === undefined ? null : span.kind === 'course' ? span.course.course.drugLabel : 'anything given at the visit'
}

/** Each sign as the log shows it: how many entries, on how many days, out of how many days with anything logged.
 *  On a night that asks for a call it is this week against the four before it: that is why she is calling.
 *  What the warning is about leads (`about`), then what is new in this stretch, then what is logged most. A dog who
 *  itches every day and has just started vomiting is being rung about for the vomiting. One entry is enough, and
 *  whatever there is no room to count is still named. */
function signLine(k: Known, on: (ms: number) => string, callTonight: boolean, about: readonly string[]): string | null {
  const logged = k.covered('')
  const firstDay = Math.min(...logged)
  if (!Number.isFinite(firstDay)) return null
  const { days: want, since } = reach(k, callTonight)
  const from = Math.max(firstDay, k.today - want + 1)
  const days = k.today - from + 1
  const within = (a: number, b: number): { kept: number; of: (t: string) => { times: number; days: number } } => {
    let kept = 0
    for (let d = a; d <= b; d += 1) if (logged.has(d)) kept += 1
    return { kept, of: (t) => { const mine = k.signs.filter((s) => s.type === t).map((s) => k.day(s.at)).filter((d) => d >= a && d <= b); return { times: mine.length, days: new Set(mine).size } } }
  }
  const now = within(from, k.today)
  const back = callTonight ? USUAL_DAYS : days
  const was = within(from - back, from - 1)
  const compare = firstDay <= from - back && was.kept >= back / 2
  const all = [...new Set(k.signs.map((s) => s.type))].map((t) => ({ t, now: now.of(t), was: was.of(t) })).filter((x) => x.now.times > 0 || (compare && x.was.times >= 3))
  const lead_ = (x: (typeof all)[number]): number => (about.includes(x.t) ? 0 : compare && x.now.times > 0 && x.was.times === 0 ? 1 : 2)
  all.sort((a, b) => lead_(a) - lead_(b) || b.now.times - a.now.times)
  const kinds = all.slice(0, 3)
  const others = all.slice(3).filter((x) => x.now.times > 0).map((x) => signWord(x.t).is)
  if (kinds.length === 0) return null
  const say = (t: string, c: { times: number; days: number }): string => (c.times === 0 ? `no ${signWord(t).is}` : `${signWord(t).is} ${n(c.times, 'time')} on ${n(c.days, 'day')}`)
  // A zero that something may be hiding is not printed, in either stretch, and the line says what may be hiding it.
  const read = (which: 'now' | 'was', a: number, b: number): { list: string; hidden: [string, string[]][] } => {
    const hidden = new Map<string, string[]>()
    for (const x of kinds) { const by = x[which].times === 0 ? mayHide(k, x.t, a, b) : null; if (by !== null) hidden.set(by, [...(hidden.get(by) ?? []), x.t]) }
    return { list: listOf(kinds.filter((x) => ![...hidden.values()].some((ts) => ts.includes(x.t))).map((x) => say(x.t, x[which]))), hidden: [...hidden] }
  }
  const words = (ts: string[]): string => listOf(ts.map((t) => signWord(t).is))
  const it = (ts: string[]): string => (ts.length === 1 ? 'it' : 'them')
  const late = read('now', from, k.today)
  const unseen = late.hidden.map(([by, ts]) => ` We can't count ${words(ts)}: ${by} may be hiding ${it(ts)}.`).join('')
  const lead = from === firstDay && days < want ? `Since the log began on ${onDay(from)}` : since !== null ? `Since the visit on ${on(since)}` : `In the last ${days} days`
  const thin = now.kept < days / 2 ? ' Most days have nothing logged, so there may be more.' : ''
  const tail = (): string => {
    if (!compare) return days === want ? ' There is too little logged before that to compare.' : ''
    const early = read('was', from - back, from - 1)
    const why = early.hidden.map(([by, ts], i) => (early.list === '' && i === 0 ? `we can't count ${words(ts)}, since ${by} may have been hiding ${it(ts)}.` : ` We can't count ${words(ts)} then, since ${by} may have been hiding ${it(ts)}.`)).join('')
    return ` The ${back} days before (${was.kept} logged): ${early.list === '' ? '' : `${early.list}.`}${why}`
  }
  const build = (more: string): string => `${lead} (${now.kept} of ${n(days, 'day')} logged)${late.list !== '' ? `: ${late.list}` : ''}.${unseen}${more}${thin}${tail()}`
  const full = build(others.length > 0 ? ` Also logged: ${listOf(others)}.` : '')
  // Too long for a card: the names of the lesser signs go before a count does, and the stretch before goes last.
  const short = build('')
  return full.length <= LINE_MAX ? full : short.length <= LINE_MAX ? short : short.replace(tail(), '')
}
/** `about`: the signs tonight's warnings are about, from the cards themselves. */
export function vetList(k: Known, clues: readonly Clue[], callTonight: boolean, about: readonly string[] = []): VetList | null {
  const soon = k.booked !== null && k.booked.at - k.now <= 10 * DAY
  if (!soon && !callTonight) return null
  const { name } = k.rec.pet
  const on = (ms: number): string => dateOf(ms, k.rec.tz)
  // `drop`: what goes first when there are too many. A guess goes before a fact, and one that can't tell goes before
  // all. Never dropped: a worrying photo, the signs, food left, weight that is down, and a medicine she may be getting
  // worse on.
  const lines: { text: string; drop?: number; med?: boolean }[] = []

  // 1. Every photo that worried the reader, blood before anything else. It is easy to lose under later cards,
  // and a later photo of something else must not hide an earlier one of blood.
  const flags = k.photoFlags.filter((f) => k.now - f.at <= 60 * DAY)
  const photo = (flag: 'blood' | 'foreign', what: string): string[] => {
    const at = [...new Set(flags.filter((f) => f.flag === flag).map((f) => on(f.at)))]
    return at.length === 0 ? [] : [`${at.length === 1 ? `Photo from ${at[0]}` : at.length <= 3 ? `Photos from ${listOf(at)}` : `Photos from ${at.length} days, the latest ${at[at.length - 1]},`} may show ${what}.`]
  }
  const photos = [...photo('blood', 'blood, fresh or old'), ...photo('foreign', 'something that is not food')]
  if (photos.length > 0) lines.push({ text: `${photos.join(' ')} Show the ${flags.length === 1 ? 'photo itself, even if it was' : 'photos themselves, even if they were'} a while ago.` })

  // 2. Eating, when any of it was left.
  // When she has been sick and has not eaten since, that is the line, and what came before it is counted apart.
  const since = clues.find((c) => c.points.way === 'not_since')
  const sickAt = since ? Number(since.facts.sickAt) : Infinity
  const meals = k.feeds.filter((f) => isMeal(f) && k.today - k.day(f.at) < EATING_DAYS && f.at <= sickAt)
  const rated = meals.filter((f) => f.rating !== null)
  let eating: string | null = null
  const no = rated.filter((f) => f.rating === 'refused').length
  const part = rated.filter((f) => f.rating === 'picked' || f.rating === 'some').length
  if (no + part > 0) {
    const good = meals.filter((f) => f.rating === 'most' || f.rating === 'all').pop()
    const did = [...(no > 0 ? [`${no} turned down`] : []), ...(part > 0 ? [`${part} only partly eaten`] : [])]
    // "Last ate well on the 3rd" would be read as weeks of not eating when she only stopped rating.
    const blank = meals.length - rated.length
    const rest = blank > 0 ? `${blank} more ${blank === 1 ? 'was' : 'were'} logged with no word on how much went.` : good ? `The last one mostly or all eaten was on ${on(good.at)}.` : 'None was mostly or all eaten.'
    eating = `Eating: ${n(rated.length, 'meal')} rated in two weeks, ${listOf(did)}. ${rest}`
  }

  // A treat turned down is not a meal turned down, so it is in none of those counts. A vet still wants to hear it: a pet who
  // says no to a treat is often one who is off her food.
  const treats = k.feeds.filter((f) => !isMeal(f) && f.rating === 'refused' && k.today - k.day(f.at) < EATING_DAYS)
  const treat = treats.length === 0 ? null : treats.length === 1 ? `A treat was turned down on ${on(treats[0].at)}.` : `${treats.length} treats were turned down, the last on ${on(treats[treats.length - 1].at)}.`
  if (treat) eating = `${eating ?? 'Eating:'} ${treat}`

  // Fewer meals on the log than there were. It may be the pet or the owner, and the vet should hear it either way. It goes
  // beside food left, or else beside the weight, so it never costs the list a line.
  const fewer = clues.find((c) => c.kind === 'cannot_see_eating' && (c.facts.dropped === 1 || c.facts.unlogged === 1))
  // Read as of an earlier day, when no meal has been logged since. The list says so first: it is the news.
  const behind = Number(fewer?.facts.behind ?? 0)
  const upTo = onDay(k.today - behind)
  const blank = behind === 0 ? '' : `No meal is logged ${fewer?.facts.fedAgo === 1 ? 'for today yet' : `since ${onDay(k.today - Number(fewer?.facts.fedAgo))}`}. `
  const count = !fewer ? null : fewer.facts.dropped === 1 && Number(fewer.facts.feeds) > 0 ? `${blank}${blank ? 'Before that, meals on the log were' : 'Meals on the log are'} down to ${Number(fewer.facts.now) < 0.25 ? `${fewer.facts.feeds} in ${blank ? `the two weeks to ${upTo}` : 'two weeks'}` : `about ${half(Number(fewer.facts.now))} a day`}, from about ${half(Number(fewer.facts.was))}${Number(fewer.facts.now) < 0.25 ? ' a day' : ''}.`
    : Number(fewer.facts.days) === 0 ? 'No meal has been logged in two weeks.' : `${blank}Meals were logged on only ${n(Number(fewer.facts.days), 'day')} of ${blank ? `the two weeks to ${upTo}` : 'the last two weeks'}.`
  const meals_ = count ? `${count} That is eating less or logging less, and the log can't say which.` : null
  const scale = weightLine(k, on)
  if (meals_ && (eating || !scale)) eating = `${eating ?? 'Eating:'} ${meals_}`
  const weight = meals_ && scale && !eating ? `${scale} ${meals_}` : scale

  // The first thing she will be asked, and the one thing the rest of the log can't answer.
  if (since) {
    const offered = Number(since.facts.offered)
    eating = `Eating: no meal ${offered > 0 ? 'eaten' : 'logged'} since ${since.facts.found === 1 ? 'a vomit was found' : `${name} was sick`} on ${on(sickAt)} at ${clockOf(sickAt, k.rec.tz)}.${offered > 0 ? ` ${n(offered, 'meal')} offered since ${offered === 1 ? 'was' : 'were'} ${since.facts.how}.` : ''}${eating ? ` ${eating.replace('Eating: ', 'Before that, ')}` : ''}`
  }

  // 3. The signs. 4. Weight, always, when there is one. On a call night the signs come first, since they are
  // why she is calling. Before a visit food turned down leads, then weight: those two weigh most in the room.
  const signs = signLine(k, on, callTonight, about)
  const order = callTonight ? [signs, eating] : no > 0 ? [eating, weight, signs] : [weight, signs, eating]
  const weightDrop = weight !== null && /down from/.test(weight) ? 0 : 1
  for (const text of order) if (text) lines.push({ text, drop: text === weight ? weightDrop : 0 })
  const fresh = newFoodLine(k, callTonight)
  if (fresh) lines.push({ text: fresh, drop: 2 })

  // 5. What she is on, or has just finished, from the doses. Then the one look at a medicine that matters
  // most: a possible side effect, else the one given last.
  const drugs = new Map([...k.courses, ...k.doses].map((d) => [d.drug, d.label]))
  const given = [...drugs].flatMap(([drug, label]) => {
    const all = runsOf(k, drug)
    const r = all[all.length - 1]
    if (!r || (!r.open && k.today - r.to > USUAL_DAYS)) return []
    const now = r.open && k.today - r.to <= 1
    const stretch = (x: typeof r): string => (x.from === x.last ? `on ${onDay(x.from)}` : `from ${onDay(x.from)} to ${onDay(x.last)}`)
    // Given before, too, which a vet asks: twice says both, and more often than that, or for a day or two at a time, is on
    // and off. A run already going when the engine's six months begin has no start date we can give.
    const first = all[0].from <= k.today - LOOKBACK_DAYS + CLUE_CONFIG.runGapDays ? 'for six months or more' : null
    const courses = all.length === 2 && all.every((x) => x.last - x.from >= CLUE_CONFIG.runGapDays - 1)
    const said = all.length === 1 ? (first ? `${first}${now ? '' : `, last logged ${onDay(r.last)}`}` : now ? `since ${onDay(r.from)}` : stretch(r))
      : courses && !first ? `${now ? `since ${onDay(r.from)}` : stretch(r)}, and ${stretch(all[0])}`
      : `on and off ${first ?? `since ${onDay(all[0].from)}`}${now ? '' : `, last logged ${onDay(r.last)}`}`
    return [{ to: r.last, label, now, text: `${label} ${said}` }]
  }).sort((a, b) => b.to - a.to)
  const drugsLine = given.length > 0 ? `Medicines on the log: ${listOf(given.slice(0, 4).map((g) => g.text))}${given.length > 4 ? `, and ${given.length - 4} more` : ''}.` : null
  if (drugsLine) lines.push({ drop: 1, text: drugsLine })
  if (callTonight && weight) lines.push({ text: weight, drop: weightDrop })
  const lastDose = (c: Clue): number => Math.max(0, ...k.doses.filter((d) => `drug:${d.drug}` === c.points.at).map((d) => d.at))
  // Every medicine she may be getting worse on: with two started a day apart, naming one would point at the wrong one.
  // One line for each sign, two at most, and every medicine it could be is in it. Otherwise the one given last. On a call
  // night nothing that reads as good news, or as "can't tell".
  const checks = clues.filter((c) => c.kind === 'is_it_working').sort((a, b) => lastDose(b) - lastDose(a))
  const worse = checks.filter((c) => c.points.way === 'more' || c.facts.worse === 1)
  const other = checks.filter((c) => c.points.way !== 'too_soon' && (!callTonight || c.points.way === 'same' || ['no_better', 'more_so_far', 'more_lately', 'some_back', 'came_first', 'logged_more'].includes(String(c.facts.why ?? ''))))
  const leads = worse.length > 0 ? worse.filter((c, i) => worse.findIndex((x) => x.points.sign === c.points.sign) === i).slice(0, 2) : other.slice(0, 1)
  for (const med of leads) {
    const too = worse.filter((c) => c !== med && c.points.sign === med.points.sign).map((c) => drugs.get(c.points.at.slice(5)) ?? 'another medicine')
    const also = too.length === 0 ? '' : ` The same goes for ${listOf(too)}.`
    // With little room the note on how bouts are counted goes first, then why some were left out, then the second sign, then
    // what else started that week, which the lines above already list. The counts for the first sign, and the day they stop
    // at, are what a vet will ask for.
    const title = `${med.title.replace(": we can't tell yet", ', too mixed to tell')}.`
    const fair = typeof med.facts.fair === 'string' && med.facts.fair ? ` ${med.facts.fair}` : ''
    const ways = med.versions ?? [med.says]
    const text = [...ways.map((v) => `${title} ${v}${fair}`), ...ways.map((v) => `${title} ${v}`), `${title} ${ways[ways.length - 1].replace(/ Counted up to [^.]*\./, '')}`].find((t) => (t + also).length <= LINE_MAX) ?? `${med.title}.`
    lines.push({ drop: worse.length > 0 ? 0 : med.points.way === 'cannot_tell' && !med.facts.why ? 5 : 4, text: `${text}${also}`, med: true })
  }

  // 6. The clue worth asking about: a medicine first, then a new kind, then something new just before, then what comes
  // right before.
  const cause = clues.find((c) => c.kind !== 'is_it_working' && c.points.at.startsWith('drug:')) ?? clues.find((c) => c.kind === 'new_kind') ?? clues.find((c) => c.points.way === 'new_before') ?? clues.find((c) => c.points.way === 'comes_first') ?? clues.find((c) => c.points.way === 'too_many')
  if (cause) {
    // On a night she rings, this week's vomits are what it is about, and they may not be the kind the clue is about.
    // When most of three weeks are the other kind, the line below says so. In a run the card gives that line up, so it is said here.
    const { week, weekSoon, changed, run } = cause.facts
    const below = changed === 1 && run === undefined
    const lately = below || !(callTonight || changed === 1) || cause.points.way !== 'comes_first' || !Number(week) ? '' : week === 1 ? ` The one we could time in the last 7 days ${weekSoon === 1 ? 'did too' : 'did not'}.` : ` In the last 7 days, ${weekSoon === 0 ? 'none' : weekSoon} of the ${week} we could time came that soon after eating.`
    let text = `Early clue, not confirmed: ${cause.says}${lately}`
    for (const spare of [/ We count any within [^.]*\./, / We count one a day\./, / By the clock alone it would be [^.]*\./]) if (text.length > LINE_MAX) text = text.replace(spare, '')
    lines.push({ drop: cause.points.at.startsWith('drug:') ? 0 : 3, text })
    // An old habit with something new beside it: the vet needs the second half more than the first.
    if (below && cause.maybe) lines.push({ drop: 1, text: cause.maybe.replace(" This clue doesn't explain those.", '') })
  }
  if (lines.length === 0) return null

  // 7. What the log cannot answer, so it does not come as a surprise in the room. Never on a call night: she
  // would go and weigh the cat before she rang.
  const gaps: string[] = []
  const recent = k.signs.filter((s) => k.now - s.at <= 60 * DAY)
  const gut = recent.some((s) => s.type === 'vomit' || s.type === 'diarrhea')
  const stool = recent.some((s) => s.type === 'diarrhea') || k.rec.otherLogs.some((o) => o.kind === 'stool_normal' && o.typed <= k.now && o.at <= k.now && k.now - o.at <= 60 * DAY)
  if (rated.length < CLUE_CONFIG.eatingWarningNeeds) gaps.push(rated.length === 0 ? 'how much of each meal goes' : `how much of each meal goes (${n(rated.length, 'meal')} rated in two weeks)`)
  if (gut && !stool) gaps.push('stool')
  const last = k.weights[k.weights.length - 1]
  if (!last) gaps.push('any weight')
  else if (k.today - k.day(last.at) > USUAL_DAYS) gaps.push(`a weight from the last four weeks`)
  const unsized = [...new Set(k.doses.filter((d) => k.now - d.at <= 60 * DAY && d.sized === false).map((d) => d.label))].filter((l) => !k.doses.some((d) => d.label === l && d.sized))
  if (unsized.length > 0) gaps.push(`the dose of ${listOf(unsized.slice(0, 2))}`)

  const room = VET_LINES - (gaps.length > 0 && !callTonight ? 1 : 0)
  // On a full page the medicines and the new foods share a line before either one goes. Together they are what changed.
  const both = `${drugsLine ?? ''} ${fresh ?? ''}`
  if (lines.length > room && drugsLine && fresh && both.length <= LINE_MAX) {
    lines.splice(lines.findIndex((l) => l.text === fresh), 1)
    const at = lines.findIndex((l) => l.text === drugsLine)
    lines[at] = { text: both, drop: 1 }
  }
  while (lines.length > room) {
    const most = Math.max(...lines.map((l) => l.drop ?? 0))
    lines.splice(lines.map((l) => l.drop ?? 0).lastIndexOf(most), 1)
  }
  // "What is she on?" is asked before most of this. When that line had to go, a medicine she is getting now rides on another,
  // the one about a medicine first.
  const unnamed = given.filter((g) => g.now && !lines.some((l) => l.text.includes(g.label)))
  if (unnamed.length > 0) {
    const tail = ` Also on the log: ${listOf(unnamed.map((g) => g.text))}.`
    const host = lines.filter((l) => l.text.length + tail.length <= LINE_MAX).sort((a, b) => Number(b.med ?? false) - Number(a.med ?? false) || a.text.length - b.text.length)[0]
    if (host) host.text += tail
  }
  const out = lines.map((l) => l.text)
  if (gaps.length > 0 && !callTonight) out.push(`Not on the log: ${listOf(gaps)}. Your vet will ask.`)
  return callTonight
    ? { title: `What to tell your vet about ${name}`, first: 'Call first. This is here to read from while you talk.', lines: out, ask: 'Ask when to come in, and what to watch for until then.' }
    : { title: `What to tell your vet about ${name} on ${on(k.booked?.at ?? k.now)}`, first: null, lines: out, ask: 'Ask which one thing to change next, so you will both know what did it. If anything gets worse before then, call. Don\'t wait for the visit.' }
}
