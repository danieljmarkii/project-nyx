// Does a reply already tell the owner what an entry's saved read asks for? (CUL-3495; ruled by the PM,
// 2026-12-29: Ask says the call itself when the reply leaves it out, and only then.)
//
// IT ANSWERS YES ONLY WHERE NOTHING IS IN DOUBT, because a wrong yes hides "Call your vet now" and a wrong no
// says it twice. "I would not call your vet now" and "it says call your vet now, but that can wait" both hold
// the words. A list of softening words misses the one nobody listed ("save yourself the trip"), so this is a
// list of the plain words a reply MAY hold (`PLAIN`, as `QUIET_WORDS` in answer.ts), and any other word anywhere
// in the reply is a doubt. To let another wording through, add a word that can't soften, date or move a call.

import { DEFERENTIAL_ASK, FLOOR_ASK } from '../../../lib/incidentAskWords.ts'
import { TIER_WORDS } from '../../../lib/incidentTierWords.ts'
import type { DerivedFlag } from './tools.ts'
import { plain, sentencesOf } from './illness.ts'

/** How loud each call is, loudest first; a flag with no call comes after them all. */
export const CALL_LOUDNESS: readonly string[] = [TIER_WORDS.call_now.label, FLOOR_ASK.label, DEFERENTIAL_ASK.label, TIER_WORDS.worth_a_call.label]
export const FLAG_WORDS: Readonly<Record<DerivedFlag, string>> = {
  blood: 'what looks like blood',
  foreign_material: "something that doesn't look like food",
  stool_blood: 'blood in the stool',
}

/** An entry's warning: what it asks for, what was seen, and when it happened. */
export interface Owed { call: string | null; flags: readonly DerivedFlag[]; at: string }

// No "not", "but", "if", "since", "ago", "today" or "that", and no 0.
const PLAIN: ReadonlySet<string> = new Set((
  "a an the this it its he's she's it's he she they him her his hers them their and or at on in of from for about around with to is are was were has had have " +
  'vomit vomits vomited vomiting stool stools diarrhea loose episode episodes entry entries read reads record log logged your ' +
  'says say shows show showed so please time times once twice one two three four five six seven eight nine ten first last latest ' +
  'day days week month year am pm morning afternoon evening night what looks like fresh red blood foreign material'
).split(' '))
const isPlain = (word: string): boolean => PLAIN.has(word) || /^[1-9]\d*$/.test(word) || /^\d{1,2}:\d{2}$/.test(word) || word === DATE || word === '-'
const tokens = (s: string): string[] => s.split(/\s+/).map((w) => w.replace(/^[(,:;]+|[),.:;!]+$/g, '')).filter(Boolean)

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DATE = '§'
const DATE_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) (\d{1,2})(?:st|nd|rd|th)?\b(?:,? (\d{4})\b)?/g
const CALL_RE = new RegExp(String.raw`\b(?:${[...CALL_LOUDNESS].sort((a, b) => b.length - a.length).map((c) => c.toLowerCase()).join('|')})\b`)
// Told straight out: at the start, after "the read says", or after the entry's day. Never after a comma or any
// other colon ("On Dec 8, call your vet now", "In the morning: call your vet now").
const TOLD = new RegExp(`^(?:please)?$|\\b(?:says?,?|says? to|shows?|is|so|and)(?: please)?$|(?:${DATE}(?: (?:read|vomit|stool|entry))?|\\bsays?) ?[:-]$`)
const ABOUT_PET = /^(?:about (?:he|him|her|them))?$/
const ABOUT_ENTRY = new RegExp(`^about (?:it|this(?: one)?|(?:the )?${DATE}(?: (?:one|vomit|stool|entry|read))?|the (?:(?:last|latest) )?(?:one|vomit|stool|entry|read))$`)

interface Dated { month: number; day: number; year: number | null }
interface Said { dates: Dated[]; call: string | null; toPet: boolean; words: ReadonlySet<string> }

/** The reply, a sentence at a time, or null where a word or a shape in it leaves a doubt. */
function readPlainly(parts: readonly string[], petName: string): Said[] | null {
  const said: Said[] = []
  for (const sentence of parts.flatMap((p) => sentencesOf(plain(petName ? p.replaceAll(petName, 'he') : p)))) {
    if (sentence.includes(DATE)) return null
    const dates: Dated[] = []
    const s = sentence.toLowerCase().replaceAll(FLAG_WORDS.foreign_material, 'foreign material').replace(DATE_RE, (_, month: string, day: string, year?: string) => {
      dates.push({ month: MONTHS.indexOf(month.slice(0, 3)), day: Number(day), year: year ? Number(year) : null })
      return ` ${DATE} `
    }).replace(/\s+/g, ' ').trim()
    // A second call in the sentence, or a question mark, is no plain word below.
    const asked = CALL_RE.exec(s)
    const at = asked?.index ?? s.length
    const call = asked?.[0] ?? null
    const before = s.slice(0, at).trim()
    const after = s.slice(at + (call?.length ?? 0)).replace(/[\s.!]+$/, '').trim()
    if (![...tokens(before), ...tokens(after)].every(isPlain)) return null
    if (call !== null && !(TOLD.test(before) && (ABOUT_PET.test(after) || ABOUT_ENTRY.test(after)))) return null
    said.push({ dates, call, toPet: /^(?:please)?$/.test(before) && ABOUT_PET.test(after), words: new Set(tokens(s)) })
  }
  return said
}

/** The day an entry happened where the pet lives, or null where it can't be placed on one. */
function dayOf(at: string, timezone: string | null): { month: number; day: number; year: number } | null {
  const when = new Date(at)
  if (!timezone || Number.isNaN(when.getTime())) return null
  try {
    const part = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(when).map((p) => [p.type, Number(p.value)]))
    return { month: part.month - 1, day: part.day, year: part.year }
  } catch {
    return null
  }
}

// A date with no year means the last one there was.
const YEAR_UNSAID_MS = 300 * 86_400_000

/** The warnings, in the order given, that the words the owner will read do not carry. `onlyOne`: the question
 *  opened a single entry that could hold a read, so "the read says" can only mean that one. */
export function notCarried<T extends Owed>(
  warnings: readonly T[],
  shown: readonly string[],
  at: { petName: string; timezone: string | null; nowMs: number; onlyOne: boolean },
): T[] {
  const said = readPlainly(shown, at.petName)
  if (said === null) return [...warnings]
  const loudness = (call: string): number => CALL_LOUDNESS.findIndex((c) => c.toLowerCase() === call.toLowerCase())
  return warnings.filter((w) => {
    const day = dayOf(w.at, at.timezone)
    const recent = Math.abs(at.nowMs - Date.parse(w.at)) < YEAR_UNSAID_MS
    const its = (d: Dated): boolean => day !== null && d.month === day.month && d.day === day.day && (d.year === null ? recent : d.year === day.year)
    // Another day named anywhere is what a sentence with no day of its own may be about.
    const otherDay = said.some((s) => !s.dates.every(its))
    const aboutIt = (s: Said, anyEntry: boolean): boolean => s.dates.length > 0 ? s.dates.every(its) : !otherDay && (anyEntry || at.onlyOne)
    // A call word this list does not rank is louder than any the reply could hold.
    const asks = w.call === null ? CALL_LOUDNESS.length : loudness(w.call)
    const calls = said.flatMap((s) => (s.call === null ? [] : [{ s, loud: loudness(s.call) }]))
    // A softer ask that is, or may be, about this entry takes the louder one back.
    if (calls.some(({ s, loud }) => loud > asks && (s.dates.length === 0 || s.dates.some(its)))) return true
    if (calls.some(({ s }) => aboutIt(s, s.toPet))) return false
    if (w.call !== null || w.flags.length === 0) return true
    const seen = (s: Said): boolean => w.flags.every((f) => (f === 'foreign_material' ? s.words.has('foreign') && s.words.has('material') : s.words.has('blood')))
    return !said.some((s) => seen(s) && aboutIt(s, false))
  })
}
