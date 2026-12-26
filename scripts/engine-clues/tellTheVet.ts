// The sixth idea: "What to tell your vet", six lines at most, from the record and the clues.
//
// It opens when a visit is booked within ten days, or on a night a warning asks for a call. It is the
// only part of the clue tier that shows on such a night, because it helps with the call. Every line is
// a count or a fact from the log. None says a pet is well, and none is a reason not to call.

import { dateOf, listOf, n, signWord, type Clue } from './clues.ts'
import { DAY, type Known } from './clueRecord.ts'

export interface VetList { title: string; lines: string[]; ask: string }

const KG_LB = 2.20462
const big = 0.05 // five in a hundred of body weight: past the wobble of a home scale, below what anyone calls normal

export function vetList(k: Known, clues: readonly Clue[], callTonight: boolean): VetList | null {
  const soon = k.booked !== null && k.booked.at - k.now <= 10 * DAY
  if (!soon && !callTonight) return null
  const { name, units } = k.rec.pet
  const on = (ms: number): string => dateOf(ms, k.rec.tz)
  const lines: string[] = []

  // 1. A photo that worried the reader, first. It is easy to lose under later cards.
  const flag = k.photoFlags.filter((f) => k.now - f.at <= 60 * DAY).pop()
  if (flag) lines.push(`Photo from ${on(flag.at)}: ${flag.flag === 'blood' ? 'may show blood, fresh or old' : 'may show something that is not food'}. Show the photo itself, even if it was a while ago.`)

  // 2. Weight, when it moved.
  const last = k.weights[k.weights.length - 1]
  const prior = k.weights.filter((w) => last && last.at - w.at >= 21 * DAY)[0]
  const show = (kg: number): string => (units === 'lb' ? `${(kg * KG_LB).toFixed(1)} lb` : `${kg.toFixed(1)} kg`)
  if (last && prior && Math.abs(last.kg - prior.kg) / prior.kg >= big) lines.push(`Weight: ${show(last.kg)} on ${on(last.at)}, ${last.kg < prior.kg ? 'down' : 'up'} from ${show(prior.kg)} on ${on(prior.at)}.`)

  // 3. The sign there is most of, then the one that moved most. The days before are only counted when they
  // were logged: "0 in the 28 before" from a diary that had not begun is a false comfort or a false alarm.
  const visit = k.visits[k.visits.length - 1]
  const from = visit && k.now - visit.at >= 14 * DAY ? visit.at : k.now - 28 * DAY
  const days = Math.round((k.now - from) / DAY)
  const logged = k.covered('')
  let kept = 0
  for (let d = k.today - 2 * days + 1; d <= k.today - days; d += 1) if (logged.has(d)) kept += 1
  const compare = kept >= days / 2
  const types = [...new Set(k.signs.map((s) => s.type))].map((t) => ({ t, now: k.bouts(t).filter((b) => b.at >= from).length, was: k.bouts(t).filter((b) => b.at < from && b.at >= from - days * DAY).length })).filter((x) => x.now + (compare ? x.was : 0) >= 3)
  types.sort((a, b) => b.now - a.now)
  const moved = types.slice(1).sort((a, b) => Math.abs(b.now - b.was) - Math.abs(a.now - a.was))[0]
  const told = types.slice(0, 1).concat(moved ? [moved] : []).map((x) => `${n(x.now, signWord(x.t).one, signWord(x.t).many)}${compare ? `, against ${x.was} in the ${days} before` : ''}`)
  if (told.length > 0) lines.push(`In the last ${days} days: ${told.join('; ')}.${compare ? '' : ` The ${days} days before that were not logged well enough to compare.`}`)

  // 4. The clue worth asking about: a new kind first, then something new just before, then what comes right
  // before. Then one medicine: a possible side effect, else the one given last.
  const cause = clues.find((c) => c.kind === 'new_kind') ?? clues.find((c) => c.points.way === 'new_before') ?? clues.find((c) => c.points.way === 'comes_first') ?? clues.find((c) => c.points.way === 'too_many')
  if (cause) lines.push(`Early clue, not confirmed: ${cause.says}`)
  const lastDose = (c: Clue): number => Math.max(0, ...k.doses.filter((d) => `drug:${d.drug}` === c.points.at).map((d) => d.at))
  const med = clues.filter((c) => c.kind === 'is_it_working' && c.points.way !== 'too_soon').sort((a, b) => Number(b.points.way === 'more') - Number(a.points.way === 'more') || lastDose(b) - lastDose(a))[0]
  if (med) lines.push(`${med.points.way === 'cannot_tell' ? med.title.replace(": we can't tell yet", ', too mixed to tell') : med.title}. ${med.says}${med.facts.fair ? ` ${med.facts.fair}` : ''}`)

  // 5. What the log cannot answer, so it does not come as a surprise in the room.
  const gaps: string[] = []
  const lately = <R extends { at: number; typed: number }>(rows: readonly R[]): R[] => rows.filter((r) => r.typed <= k.now && r.at <= k.now && k.now - r.at <= 60 * DAY)
  const gut = lately(k.signs).some((s) => s.type === 'vomit' || s.type === 'diarrhea')
  const stool = lately(k.signs).some((s) => s.type === 'diarrhea') || lately(k.rec.otherLogs).some((o) => o.kind === 'stool_normal')
  if (gut && !stool) gaps.push('stool has not been logged in two months')
  if (!last || k.now - last.at > 28 * DAY) gaps.push(last ? `the last weight is ${n(Math.round((k.now - last.at) / DAY), 'day')} old` : 'there is no weight')
  const unsized = [...new Set(k.doses.filter((d) => k.now - d.at <= 60 * DAY && d.sized === false).map((d) => d.label))].filter((l) => !k.doses.some((d) => d.label === l && d.sized))
  if (unsized.length > 0) gaps.push(`no dose size is written down for ${listOf(unsized.slice(0, 2))}`)
  if (gaps.length > 0) lines.push(`Not in the log: ${listOf(gaps)}. Your vet will ask.`)

  if (lines.length < 2) return null
  return { title: `What to tell your vet about ${name}`, lines: lines.slice(0, 6), ask: 'Ask which one thing to change next, so you will both know what did it.' }
}
