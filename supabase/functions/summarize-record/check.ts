// summarize-record: the checker (CUL-3338; spec §6.1 rules 1 to 5; §9 criteria 17 and 18).
//
// Pure. A draft goes in; either every word of it passes and the drawn answer comes out, or the
// WHOLE draft is refused (rule 1: "rejects the whole answer"). Nothing is ever repaired, trimmed
// or partly kept, because a dropped sentence is itself an edit to what the answer says.
//
// THE RULES, each pinned by a mutation in check.test.ts:
//   slots      every `{slot}` names a fact on the sheet, in a place that kind of slot may stand.
//   letters    outside its slots a sentence is plain a to z, commas, semicolons, apostrophes and
//              one full stop at its end: no digit, no other script, no second sentence.
//   words      each of those words is on the closed list (words.ts), and the pet's pronouns are
//              its own.
//   lead       the same words, read by the vet report lead's checker (`verifyCore.ts`): no date,
//              time, number word, food or medicine name, and nothing on its banned list. It is a
//              second net under `words`: it catches a word somebody adds to that list later.
//   says       a sentence names a fact. One with none could only be filler or comfort.
//   mixed      a sign never shares a sentence with a food, a medicine or a trial (rule 3): what
//              joins them would read as a cause whatever the word.
//   openers    "Worth telling your vet about is" and "You wrote" stand only whole, only first, and
//              the second only before the owner's own notes. The first never shares a sentence with
//              a `plain` fact: a last meal, from an owner who rarely logs one (CUL-3457).
//   required   refused meals and every sign of the last four weeks are in the FIRST part, not under "Read the
//              rest" (rule 4, and rule 2's other face: an omission can comfort too).
//   length     bounds on every list.
//   drawn      the finished text goes through the lead's checker against the facts it cites, so a
//              fault in the drawing itself can't print a number no fact holds. The pet's name is
//              never part of what is read, and never vouches for a number, a date, a food or a
//              medicine: it can be a month, a number or a food itself (CUL-3513).
//
//   subject    after a fact a verb needs its own subject, and "is" stands before a fact only after "there"
//              or "here": "The last meal logged on Dec 18 had 2 vomits" is two true facts and one false
//              sentence (CUL-3585).
//
// CODE SAYS WHAT NO SUMMARY MAY LEAVE OUT (`Sheet.told`, CUL-3585): a dose not given, an entry under
// Other, blood in a note or marked on a photo, and how many notes the words left out (`notesTold`). They are lines of the first part, what a note or a photo showed first, in the app's own words. No
// model writes them, is told of them or judges them, so none is asked to remember them, and a draft
// that is refused is never refused for them. The cause line counts what they name.
//
// CODE ADDS THE CAUSE LINE. Wherever a food, medicine or trial stands in one block with a sign,
// the fixed sentence is appended here. The model is not asked for it and can't leave it out.

import { BANNED, buildTermIndex, extractDates, extractNumbers, extractTerms, extractTimes, pyRe, verifyBakeoff } from '../generate-report/aiLead/verifyCore.ts'
import type { Last } from '../../../lib/recordSummaryEntries.ts'
import { type Fact, type FactClass, notesTold, type Part, type Sheet, type Src, textOf } from './facts.ts'
import { CHAPTER_FRAME, FRAME, OPENERS, pronounsFor } from './words.ts'

export const ANSWER_VERSION = 'record-1'

export const LIMITS = { summary: 5, more: 6, notes: 4, wordsPerSentence: 30, slotsPerSentence: 4, chapterName: 48 } as const

/** A run of text; `fact` and `src` on one the owner can tap, `n` when it is a count. */
export interface Seg {
  t: string; fact?: string; n?: number; src?: Src
  /** A count whose selector phones from before CUL-3600 don't know. They refuse a whole answer over one in `src`,
   *  and pass this field by: the words are whole there, and only the way to the entries is missing. */
  later?: { n: number; src: Src }
  last?: Last
}

/** A fact's run, as it is sent. */
const segOf = (p: Part, fact: string): Seg => (p.src?.what === 'notes' ? { t: p.t, fact, later: { n: p.n!, src: p.src } }
  : { t: p.t, ...(p.src ? { fact, src: p.src } : {}), ...(p.n !== undefined ? { n: p.n } : {}), ...(p.last ? { last: p.last } : {}) })
export interface Answer {
  version: string
  summary: Seg[][]
  more: Seg[][]
  chapters: { from: string; to: string; name: string; caveat: string | null }[]
  notes: { week: string; title: string; body: Seg[]; caveat: string | null }[]
}
export interface StoredFact { id: string; text: string; parts: readonly Part[] }
/** A line as an owner reads it, and the cause line its part also prints. */
export interface Line { text: string; also: string | null }
export type Checked =
  | { ok: true; answer: Answer; facts: StoredFact[]; quotes: { event_id: string; quote: string }[]; lines: Line[] }
  | { ok: false; reasons: string[] }

const SLOT = /\{([a-z0-9_]+)\}/g
const LEAD_TERMS = buildTermIndex({ facts: [] })
// VOICE bans "you" and "your": the lead speaks to a vet, this speaks to the owner.
const LEAD_BANNED = BANNED.filter(([cls]) => cls !== 'VOICE').map(([cls, src]) => [cls, pyRe(src, 'i')] as const)

export const CAUSE_LINE: Record<'food' | 'medicine' | 'trial' | 'any', string> = {
  food: 'It doesn’t show the food was the cause.',
  medicine: 'It doesn’t show the medicine was the cause.',
  trial: 'It doesn’t show the trial was the cause.',
  any: 'It doesn’t show any of these was the cause.',
}
const EXPOSURES: readonly FactClass[] = ['food', 'medicine', 'trial']

function causeLine(facts: readonly Fact[]): string | null {
  const seen = EXPOSURES.filter((c) => facts.some((f) => f.classes.includes(c))) as ('food' | 'medicine' | 'trial')[]
  return seen.length === 0 ? null : CAUSE_LINE[seen.length === 1 ? seen[0] : 'any']
}
const hasSign = (facts: readonly Fact[]) => facts.some((f) => f.classes.includes('sign'))

/** What the lead's checker finds in words that should hold no fact at all. */
export function leadIssues(words: string): string[] {
  const out: string[] = []
  const [dates, rest] = extractDates(words, '2026')
  if (dates.length > 0) out.push('a date')
  if (extractTimes(rest)[0].length > 0) out.push('a time')
  if (extractNumbers(words).length > 0) out.push('a number')
  if (extractTerms(words, LEAD_TERMS)[0].length > 0) out.push('a food or medicine name')
  for (const [cls, re] of LEAD_BANNED) if (re.test(words)) out.push(`banned words (${cls})`)
  return out
}

const BAR = ' | '
/** A fact as both sides of the lead's checker read it: the same string in the sentence and in the fact. */
const barred = (f: Fact): string => `${BAR}${textOf(f)}${BAR}`

/** `{pet}` with nothing but spaces between it and a fact: "May 2 vomits", "Dec 8 to 21 May had" and
 *  "Luna 2 2 vomits" each tell an owner of a day or a count nobody logged. The checker below can't see
 *  it, as it reads no name. Never asked of a name with a word or a comma beside it: those drafts are
 *  sound, and refusing one hides what it owes (CUL-3513, adversarial pass 1). */
const PET_TOUCHES = /\{pet\}\s*\{(?!pet\})|\{(?!pet\})[a-z0-9_]+\}\s*\{pet\}/
const WEEKDAY = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b/i
const readsAsDateOrNumber = (name: string): boolean =>
  extractDates(`1 ${name} 1`, '2026')[0].length > 0 || extractNumbers(name).length > 0 || WEEKDAY.test(name)

const VERB = /\b(?:is|are|was|were|has|have|had|been|shows|holds|lists|includes|logged)\b/i
const SUBJECT = /\{pet\}|\b(?:record|she|he|they)\b|(?:[,;]|\band)\s*(?:also\s+)?\b(?:there|here)(?=[\s,]+(?:also\s+)?(?:is|are|was|were|ha(?:s|ve)\s+been)\b)/i
/** "6 vomits were also logged" says nothing of the fact but that it is on record. */
const WAS_LOGGED = /\b(?:is|are|was|were|ha(?:s|ve)\s+(?:also\s+)?been)\s+(?:also\s+)?logged(?:\s+here)?(?=\s*(?:[.,;]|and\b))/gi
/** "is", and nothing but filler, straight before a fact. */
const IS_BEFORE = /\b(?:is|are|was|were|been)\b(?:[\s,;]|\b(?:also|and|a|an|the)\b)*$/i

/** Does a sentence make one fact the subject of another? `text` has no opener. */
function subjectIssue(text: string): string | null {
  // What stands before, between and after the facts, and the fact each piece leads to.
  const pieces = text.split(/\{(?!pet\})[a-z0-9_]+\}/)
  const facts = [...text.matchAll(/\{(?!pet\})([a-z0-9_]+)\}/g)].map((m) => m[1])
  for (const [i, whole] of pieces.entries()) {
    const piece = whole.replace(WAS_LOGGED, ' ')
    const verb = piece.search(VERB), before = piece.slice(0, Math.max(verb, 0))
    const subject = SUBJECT.exec(piece)
    // "{pet} had {a} and also had {b}": the subject before the first fact still holds.
    const carried = /\band\b/i.test(before) && pieces.slice(0, i).some((p) => SUBJECT.test(p))
    if (i > 0 && verb >= 0 && (subject === null || subject.index > verb) && !carried) return 'a verb after a slot has no subject of its own. Name who or what: "{pet} had" or "the record shows"'
    // "{pet} was {weight}" is English.
    if (i < facts.length && facts[i] !== 'weight' && IS_BEFORE.test(piece) && !/\b(?:there|here)\b/i.test(piece)) return `"is", "are", "was" or "been" can't stand straight before {${facts[i]}}. Use "had" or "the record shows"`
  }
  return null
}

interface Sentence {
  segs: Seg[]
  facts: Fact[]
  /** The same text with a bar either side of each fact, and a bar for the pet's name. The lead's date
   *  reader would otherwise run "Dec 8 to 21, and 16 before" into one list of days. */
  marked: string
}

function readSentence(raw: unknown, where: string, sheet: Sheet, byId: ReadonlyMap<string, Fact>, bad: (why: string) => void): Sentence | null {
  if (typeof raw !== 'string') { bad(`${where}: not text`); return null }
  const text = raw.trim()
  const ids = [...text.matchAll(SLOT)].map((m) => m[1])
  const facts: Fact[] = []
  let clean = true
  const fail = (why: string) => { clean = false; bad(`${where}: ${why}`) }

  for (const id of ids) {
    if (id === 'pet') continue
    const f = byId.get(id)
    if (!f) fail(`{${id}} is not a slot`)
    else if (facts.includes(f)) fail(`{${id}} is used twice`)
    else facts.push(f)
  }
  const bare = text.replace(SLOT, ' ')
  if (!/^[A-Za-z ,;'’]*\.$/.test(bare)) fail('outside the slots, use plain letters, commas and one full stop at the end')
  const pronouns = pronounsFor(sheet.sex)
  const opener = Object.values(OPENERS).map((re) => text.match(re)?.[0]).find((x) => x !== undefined) ?? ''
  if (OPENERS.wrote.test(text) && facts.some((f) => !f.quote)) fail('"You wrote" stands only before notes')
  if (OPENERS.vet.test(text)) for (const f of facts) if (f.plain) fail(`{${f.id}} is plain, so "Worth telling your vet about" can't be in its sentence. Give it its own, such as "The record shows {${f.id}}."`)
  const words = bare.slice(opener.length).toLowerCase().replace(/’/g, "'").match(/[^\s,;.]+/g) ?? []
  for (const w of new Set(words)) {
    // A possessive on the pet's slot leaves a bare "'s".
    if (w !== "'s" && !FRAME.has(w) && !pronouns.includes(w)) fail(`"${w}" is not an allowed word`)
  }
  for (const why of leadIssues(bare)) fail(`the words around the slots hold ${why}`)
  const odd = subjectIssue(text.slice(opener.length))
  if (odd !== null) fail(odd)
  if (words.length > LIMITS.wordsPerSentence) fail('too many words')
  if (facts.length === 0) fail('names no fact')
  if (facts.length > LIMITS.slotsPerSentence) fail('too many slots')
  if (hasSign(facts) && facts.some((f) => EXPOSURES.some((c) => f.classes.includes(c)))) fail('a symptom, a meal left or a weight shares a sentence with a food, medicine or trial')
  if (PET_TOUCHES.test(text) && readsAsDateOrNumber(sheet.petName)) fail('{pet} stands straight against a fact, where the name reads as part of a date or a number. Put a word between them')
  if (!clean) return null

  const segs: Seg[] = []
  let marked = ''
  const put = (t: string) => { if (t !== '') segs.push({ t }); marked += t }
  let at = 0
  for (const m of text.matchAll(SLOT)) {
    put(text.slice(at, m.index).replace(/'/g, '’'))
    if (m[1] === 'pet') {
      segs.push({ t: sheet.petName })
      marked += BAR
    } else {
      const f = byId.get(m[1])!
      for (const p of f.parts) segs.push(segOf(p, m[1]))
      marked += barred(f)
    }
    at = m.index + m[0].length
  }
  put(text.slice(at).replace(/'/g, '’'))
  segs[0] = { ...segs[0], t: segs[0].t.charAt(0).toUpperCase() + segs[0].t.slice(1) }
  return { segs, facts, marked }
}

const drawn = (segs: readonly Seg[]): string => segs.map((s) => s.t).join('')

/** The lead's own checker over the finished sentence: every number, date, time, food and medicine
 *  it prints is in a fact it cites. */
export function drawnIssues(sheet: Sheet, sentences: readonly { marked: string; facts: readonly Fact[] }[]): string[] {
  if (sentences.length === 0) return []
  const used = [...new Set(sentences.flatMap((s) => s.facts))]
  const r = verifyBakeoff(
    { facts: used.map((f) => ({ id: f.id, text: barred(f) })), year: Number(sheet.today.slice(0, 4)) },
    { sentences: sentences.map((s) => ({ text: s.marked, cites: s.facts.map((f) => f.id) })) },
    { minSentences: 0, maxSentences: 999, maxWordsPerSentence: 999 },
  )
  return r.errors.filter((e) => ['numbers', 'dates', 'times', 'terms', 'structure'].includes(e.check)).map((e) => `the drawn text: ${e.check}`)
}

export function checkDraft(sheet: Sheet, draft: unknown): Checked {
  const reasons: string[] = []
  const bad = (why: string) => { if (reasons.length < 40) reasons.push(why) }
  const d = (draft && typeof draft === 'object' && !Array.isArray(draft) ? draft : {}) as Record<string, unknown>
  const byId = new Map(sheet.facts.map((f) => [f.id, f]))
  const list = (name: string, min: number, max: number): unknown[] => {
    const v = d[name]
    if (!Array.isArray(v) || v.length < min || v.length > max) { bad(`${name}: needs ${min} to ${max}`); return [] }
    return v
  }

  const read = (name: 'summary' | 'more', min: number): Sentence[] =>
    list(name, min, LIMITS[name]).map((s, i) => readSentence(s, `${name} ${i + 1}`, sheet, byId, bad)).filter((s) => s !== null)
  const summary = read('summary', 1)
  const more = read('more', 0)
  const first = new Set(summary.flatMap((s) => s.facts))
  for (const f of sheet.facts) if (f.required && !first.has(f)) bad(`summary: must include {${f.id}}`)

  const notes: Answer['notes'] = []
  const noteLines: Sentence[] = []
  list('notes', 0, LIMITS.notes).forEach((raw, i) => {
    const n = (raw && typeof raw === 'object' ? raw : {}) as { fact?: unknown; text?: unknown }
    const anchor = byId.get(String(n.fact))
    if (!anchor?.week || !anchor.title) return bad(`notes ${i + 1}: "fact" is not one a chart note may use. Leave this note out`)
    const s = readSentence(n.text, `notes ${i + 1}`, sheet, byId, bad)
    if (!s) return
    if (!s.facts.includes(anchor)) return bad(`notes ${i + 1}: the sentence must include {${anchor.id}}`)
    if (notes.some((x) => x.week === anchor.week)) return bad(`notes ${i + 1}: that week already has a note`)
    // It sits on the chart of a sign, so any food, medicine or trial in it stands beside one.
    notes.push({ week: anchor.week, title: anchor.title, body: s.segs, caveat: causeLine(s.facts) })
    noteLines.push(s)
  })

  const chapters: Answer['chapters'] = []
  const chapterFacts: Fact[] = []
  list('chapters', 0, sheet.chapters.length).forEach((raw, i) => {
    const c = (raw && typeof raw === 'object' ? raw : {}) as { id?: unknown; name?: unknown }
    const ch = sheet.chapters.find((x) => x.id === c.id)
    if (!ch) return bad(`chapters ${i + 1}: unknown id`)
    if (chapters.some((x) => x.from === ch.from)) return bad(`chapters ${i + 1}: named twice`)
    if (typeof c.name !== 'string') return bad(`chapters ${i + 1}: not text`)
    const name = c.name.trim()
    const ids = [...name.matchAll(SLOT)].map((m) => m[1])
    const facts = ids.map((id) => ch.names.find((f) => f.id === id)).filter((f) => f !== undefined)
    const bare = name.replace(SLOT, ' ')
    const words = bare.toLowerCase().match(/\S+/g) ?? []
    if (ids.length === 0 || facts.length !== ids.length || new Set(ids).size !== ids.length) return bad(`chapters ${i + 1}: use only that chapter's own slots, at least one`)
    if (words.some((w) => !CHAPTER_FRAME.has(w)) || leadIssues(bare).length > 0) return bad(`chapters ${i + 1}: a word is not allowed`)
    const text = name.replace(SLOT, (_, id: string) => textOf(facts.find((f) => f.id === id)!))
    if (text.length > LIMITS.chapterName) return bad(`chapters ${i + 1}: too long`)
    chapterFacts.push(...facts)
    // The page prints the chapter's signs under its name.
    chapters.push({ from: ch.from, to: ch.to, name: text.charAt(0).toUpperCase() + text.slice(1), caveat: causeLine(facts) })
  })

  if (reasons.length === 0) for (const why of drawnIssues(sheet, [...summary, ...more, ...noteLines])) bad(why)
  if (reasons.length > 0) return { ok: false, reasons }

  // The cause line, once, at the end of the first part that sets the two side by side.
  const block = (part: readonly Sentence[], sofar: readonly Fact[], told: readonly Fact[] = []): Seg[][] => {
    const facts = [...part.flatMap((s) => s.facts), ...told]
    const all = [...sofar, ...facts]
    const line = causeLine(all)
    const leads = (f: Fact) => f.id === 'told_blood' || f.id.startsWith('told_marked_')
    const out = [...told.filter(leads).map(toldLine), ...part.map((s) => s.segs), ...told.filter((f) => !leads(f)).map(toldLine)]
    const said = (sheet.warned || hasSign(sofar)) && causeLine(sofar) === line
    return part.length > 0 && line !== null && (sheet.warned || hasSign(all)) && !said ? [...out, [{ t: line }]] : out
  }
  // One quoted on the chart alone is not in the summary an owner reads.
  const quoted = new Set([...summary, ...more].flatMap((s) => s.facts).flatMap((f) => (f.quote ? [f.quote.event_id] : [])))
  const told = [...notesTold(sheet, quoted), ...sheet.told]
  const answer: Answer = {
    version: ANSWER_VERSION,
    summary: block(summary, [], told),
    more: block(more, [...summary.flatMap((s) => s.facts), ...told]),
    chapters, notes,
  }
  const cited = [...new Set([...summary, ...more, ...noteLines].flatMap((s) => s.facts).concat(chapterFacts, told))]
  return {
    ok: true,
    answer,
    facts: cited.map((f) => ({ id: f.id, text: textOf(f), parts: f.parts })),
    quotes: cited.flatMap((f) => (f.quote ? [f.quote] : [])),
    // Without the app's own lines, or a cause line they alone brought.
    lines: linesOf({ ...answer, summary: block(summary, []), more: block(more, summary.flatMap((s) => s.facts)) }),
  }
}

const CAUSE_LINES = new Set(Object.values(CAUSE_LINE))

/** A line the app says itself. */
const toldLine = (f: Fact): Seg[] => [...f.parts.map((p) => segOf(p, f.id)), { t: '.' }]

/** Every line of an answer an owner would read, in order. The second look is given them without the app's
 *  own (`Sheet.told`), which are not sent. */
export function linesOf(a: Answer): Line[] {
  const part = (p: readonly Seg[][]): Line[] => {
    const text = p.map(drawn)
    const also = text.find((t) => CAUSE_LINES.has(t)) ?? null
    return text.filter((t) => !CAUSE_LINES.has(t)).map((t) => ({ text: t, also }))
  }
  // "Read the rest" opens the second part under the first, so a cause line in either is on screen
  // with the second. The first is read alone until then.
  const summary = part(a.summary), more = part(a.more)
  return [
    ...summary, ...more.map((l) => ({ ...l, also: l.also ?? summary[0]?.also ?? null })),
    ...a.notes.map((n) => ({ text: `Note on the chart, "${n.title}": ${drawn(n.body)}`, also: n.caveat })),
    ...a.chapters.map((c) => ({ text: `Heading for ${c.from} to ${c.to}: ${c.name}`, also: c.caveat })),
  ]
}
