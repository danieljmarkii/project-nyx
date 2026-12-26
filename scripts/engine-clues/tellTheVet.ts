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

import { clockOf, CLUE_CONFIG, dateOf, listOf, n, runsOf, signWord, unitSlip, weightsKept, type Clue } from './clues.ts'
import { DAY, HOUR, LOOKBACK_DAYS, type ClueWeight, type Known } from './clueRecord.ts'
import { ALL_SIGNS, maskingSpansFor, spansTouching, type MaskSign } from '../../lib/maskingSpans.ts'
import { WEIGHT_RULES } from '../../lib/weightStory.ts'

export interface VetList { title: string; /** Said over the list on a night that asks for a call. */ first: string | null; lines: string[]; ask: string }

export const VET_LINES = 6
/** The longest a line may be: what the live Signal allows one card (phrasing.ts). */
export const LINE_MAX = 320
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
function newFoodLine(k: Known, onDay: (d: number) => string, callTonight: boolean): string | null {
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
 *  so it is never printed (docs/nyx-care-state-requirements.md 5.1). A name the table doesn't know may hide anything. */
export function mayHide(k: Known, type: string, from: number, to: number): string | null {
  const key = (d: number): string => new Date(d * DAY).toISOString().slice(0, 10)
  const courses = [...new Map([...k.courses, ...k.doses].filter((d) => !d.local).map((d) => [d.drug, d.label]))].flatMap(([drug, label]) => runsOf(k, drug).map((r) => ({ drugLabel: label, names: [label], startedOn: key(r.from), endedOn: r.open ? null : key(r.to) })))
  const input = { courses, visitsOn: k.visits.map((v) => key(k.day(v.at))), todayIndex: k.today, timeZone: k.rec.tz }
  // A sign the table doesn't cover is treated as one any medicine may hide.
  const spans = (ALL_SIGNS as readonly string[]).includes(type) ? maskingSpansFor(type as MaskSign, input) : ALL_SIGNS.flatMap((s) => maskingSpansFor(s, input))
  const span = spansTouching(spans, from, to)[0]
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
  // A zero that something may be hiding is not printed, and the line says what may be hiding it.
  const blank = new Map<string, string[]>()
  for (const x of kinds) { const by = x.now.times === 0 ? mayHide(k, x.t, from, k.today) : null; if (by !== null) blank.set(by, [...(blank.get(by) ?? []), x.t]) }
  const shown = kinds.filter((x) => ![...blank.values()].some((ts) => ts.includes(x.t)))
  const unseen = [...blank].map(([by, ts]) => ` We can't count ${listOf(ts.map((t) => signWord(t).is))}: ${by} may be hiding ${ts.length === 1 ? 'it' : 'them'}.`).join('')
  const lead = from === firstDay && days < want ? `Since the log began on ${on(dayMs(from))}` : since !== null ? `Since the visit on ${on(since)}` : `In the last ${days} days`
  const thin = now.kept < days / 2 ? ' Most days have nothing logged, so there may be more.' : ''
  return `${lead} (${now.kept} of ${n(days, 'day')} logged)${shown.length > 0 ? `: ${listOf(shown.map((x) => say(x.t, x.now)))}` : ''}.${unseen}${others.length > 0 ? ` Also logged: ${listOf(others)}.` : ''}${thin}${compare ? ` The ${back} days before (${was.kept} logged): ${listOf(kinds.map((x) => say(x.t, x.was)))}.` : days === want ? ' There is too little logged before that to compare.' : ''}`
}
/** Noon on a local day number, for printing its date in UTC. */
const dayMs = (d: number): number => d * DAY + 12 * HOUR

/** `about`: the signs tonight's warnings are about, from the cards themselves. */
export function vetList(k: Known, clues: readonly Clue[], callTonight: boolean, about: readonly string[] = []): VetList | null {
  const soon = k.booked !== null && k.booked.at - k.now <= 10 * DAY
  if (!soon && !callTonight) return null
  const { name } = k.rec.pet
  const on = (ms: number): string => dateOf(ms, k.rec.tz)
  const onDay = (d: number): string => dateOf(dayMs(d), 'UTC')
  // `drop`: what goes first when there are too many. A guess goes before a fact, and one that can't tell goes before
  // all. Never dropped: a worrying photo, the signs, food left, weight that is down, and a medicine she may be getting
  // worse on.
  const lines: { text: string; drop?: number }[] = []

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
  const meals = k.feeds.filter((f) => f.form !== 'treat' && k.today - k.day(f.at) < EATING_DAYS)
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

  // The first thing she will be asked, and the one thing the rest of the log can't answer.
  const since = clues.find((c) => c.points.way === 'not_since')
  if (since) {
    const at = Number(since.facts.sickAt)
    eating = `Eating: no meal logged since ${since.facts.found === 1 ? 'a vomit was found' : `${name} was sick`} on ${on(at)} at ${clockOf(at, k.rec.tz)}.${eating ? ` ${eating.replace('Eating: ', 'Before that, ')}` : ''}`
  }

  // 3. The signs. 4. Weight, always, when there is one. On a call night the signs come first, since they are
  // why she is calling. Before a visit food turned down leads, then weight: those two weigh most in the room.
  const weight = weightLine(k, on)
  const signs = signLine(k, on, callTonight, about)
  const order = callTonight ? [signs, eating] : no > 0 ? [eating, weight, signs] : [weight, signs, eating]
  const weightDrop = weight !== null && /down from/.test(weight) ? 0 : 1
  for (const text of order) if (text) lines.push({ text, drop: text === weight ? weightDrop : 0 })
  const fresh = newFoodLine(k, onDay, callTonight)
  if (fresh) lines.push({ text: fresh, drop: 2 })

  // 5. What she is on, or has just finished, from the doses. Then the one look at a medicine that matters
  // most: a possible side effect, else the one given last.
  const drugs = new Map([...k.courses, ...k.doses].map((d) => [d.drug, d.label]))
  const given = [...drugs].flatMap(([drug, label]) => {
    const r = runsOf(k, drug).pop()
    if (!r || (!r.open && k.today - r.to > USUAL_DAYS)) return []
    // A run already going when the engine's six months begin has no start date we can give.
    const old = r.from <= k.today - LOOKBACK_DAYS + CLUE_CONFIG.runGapDays
    const now = r.open && k.today - r.to <= 1
    return [{ to: r.to, text: `${label} ${old ? 'for six months or more' : now ? `since ${onDay(r.from)}` : r.from === r.to ? `on ${onDay(r.from)}` : `from ${onDay(r.from)}`}${now || (r.from === r.to && !old) ? '' : old ? `, last logged ${onDay(r.to)}` : ` to ${onDay(r.to)}`}` }]
  }).sort((a, b) => b.to - a.to)
  const drugsLine = given.length > 0 ? `Medicines on the log: ${listOf(given.slice(0, 4).map((g) => g.text))}${given.length > 4 ? `, and ${given.length - 4} more` : ''}.` : null
  if (drugsLine) lines.push({ drop: 1, text: drugsLine })
  if (callTonight && weight) lines.push({ text: weight, drop: weightDrop })
  const lastDose = (c: Clue): number => Math.max(0, ...k.doses.filter((d) => `drug:${d.drug}` === c.points.at).map((d) => d.at))
  // Every medicine she may be getting worse on, two at most: with two started a day apart, naming one would point at the
  // wrong one. Otherwise the one given last. On a call night nothing that reads as good news, or as "can't tell".
  const checks = clues.filter((c) => c.kind === 'is_it_working').sort((a, b) => lastDose(b) - lastDose(a))
  const worse = checks.filter((c) => c.points.way === 'more' || c.facts.worse === 1)
  const other = checks.filter((c) => c.points.way !== 'too_soon' && (!callTonight || c.points.way === 'same' || ['no_better', 'more_so_far', 'some_back', 'came_first', 'logged_more'].includes(String(c.facts.why ?? ''))))
  for (const med of worse.length > 0 ? worse.slice(0, 2) : other.slice(0, 1)) {
    lines.push({ drop: worse.length > 0 ? 0 : med.points.way === 'cannot_tell' && !med.facts.why ? 5 : 4, text: `${med.title.replace(": we can't tell yet", ', too mixed to tell')}. ${med.says}${typeof med.facts.fair === 'string' && med.facts.fair ? ` ${med.facts.fair}` : ''}` })
  }

  // 6. The clue worth asking about: a medicine first, then a new kind, then something new just before, then what comes
  // right before.
  const cause = clues.find((c) => c.kind !== 'is_it_working' && c.points.at.startsWith('drug:')) ?? clues.find((c) => c.kind === 'new_kind') ?? clues.find((c) => c.points.way === 'new_before') ?? clues.find((c) => c.points.way === 'comes_first') ?? clues.find((c) => c.points.way === 'too_many')
  if (cause) {
    const text = `Early clue, not confirmed: ${cause.says}`
    lines.push({ drop: cause.points.at.startsWith('drug:') ? 0 : 3, text: text.length <= LINE_MAX ? text : text.replace(/ We count any within [^.]*\./, '') })
    // An old habit with something new beside it: the vet needs the second half more than the first.
    if (cause.facts.changed === 1 && cause.maybe) lines.push({ drop: 1, text: cause.maybe.replace(" This clue doesn't explain those.", '') })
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
  const out = lines.map((l) => l.text)
  if (gaps.length > 0 && !callTonight) out.push(`Not on the log: ${listOf(gaps)}. Your vet will ask.`)
  return callTonight
    ? { title: `What to tell your vet about ${name}`, first: 'Call first. This is here to read from while you talk.', lines: out, ask: 'Ask when to come in, and what to watch for until then.' }
    : { title: `What to tell your vet about ${name} on ${on(k.booked?.at ?? k.now)}`, first: null, lines: out, ask: 'Ask which one thing to change next, so you will both know what did it. If anything gets worse before then, call. Don\'t wait for the visit.' }
}
