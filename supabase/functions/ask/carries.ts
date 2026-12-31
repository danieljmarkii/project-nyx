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

/** An entry the question looked up that could hold a read. */
export interface Opened { id: string; type: string; at: string }
/** An entry's warning: what it asks for, what was seen, and which entry it is. */
export interface Owed { id: string; call: string | null; flags: readonly DerivedFlag[] }

// No "not", "but", "if", "or", "in", "since", "ago" or "today": none that denies, dates or moves a call.
const PLAIN: ReadonlySet<string> = new Set((
  "a an the this it its he's she's it's he she they him her his hers them their and at on of from for about around with to is are was were has had have " +
  'vomit vomits vomited vomiting stool stools diarrhea loose episode episodes entry entries read reads record log logged saved photo marked one your ' +
  'says say shows show showed so please what looks like fresh red yellow blood foreign material'
).split(' '))
// How many and when. Plain only after what happened: "Biscuit vomited at 5 pm", never "At 5 pm, about the vomit."
const COUNT_OR_TIME: ReadonlySet<string> = new Set('once twice time times two three four five six seven eight nine ten am pm'.split(' '))
const HAPPENED: readonly string[] = ['vomited', 'had', 'was', 'were']
const EVENT = /\b(?:vomit\w*|stools?|diarrhea|episodes?)\b/
// One or some of them, or a word that points at one: with several entries looked up, which can't be told. Nor can it
// from a time or a stretch of days (CUL-3675).
const ONE_OF_THEM = new RegExp(`\\b(?:vomits?|stools?|diarrhea|episodes?|entry|entries|reads?|photos?|one|it|it's|its|this|them|they|am|pm)\\b|\\b\\d{1,2}:\\d{2}\\b|¤`)
const isCountOrTime = (word: string): boolean => COUNT_OR_TIME.has(word) || /^[1-9]\d*$/.test(word) || /^\d{1,2}:\d{2}$/.test(word)
const tokens = (s: string): string[] => s.split(/\s+/).map((w) => w.replace(/^[(,:;]+|[),.:;!]+$/g, '')).filter(Boolean)
const PERIOD = '¤'
const PERIOD_RE = /\b(?:in |on )?(?:this (?:week|month|year)|the (?:last|past) \d+ days)\b/g
// "The last vomit" is which one; "last week" is when, and "that was it" closes the matter.
const WHICH_RE = /\b(?:first|last|latest|most recent|that) (?=(?:vomit|stool|episode|entry|read|one)\b)/g
// The app's own next step after a call, whole. It moves nothing.
const IF_CLOSED = (TIER_WORDS.call_now.action ?? '').replace(`${TIER_WORDS.call_now.label}. `, '').toLowerCase()
// A name that is itself a "no" is left as it is, so it is a doubt.
const DENIAL_NAME = /^(?:no|not|non|none|nope|nobody|nothing|nowhere|never|neither|nor|without|zero|nil|nada|hardly|barely|un)$/i

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DATE = '§'
const DATE_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) (\d{1,2})(?:st|nd|rd|th)?\b(?:,? (\d{4})\b)?/gi
const CALL_RE = new RegExp(String.raw`\b(?:${[...CALL_LOUDNESS].sort((a, b) => b.length - a.length).map((c) => c.toLowerCase()).join('|')})\b`)
// Told straight out: at the start, after "the read says", or after the entry's day. Never after a comma or any
// other colon ("On Dec 8, call your vet now", "In the morning: call your vet now"), and never as a rule ("Vomit
// with blood is call your vet now").
const TOLD = new RegExp(`^(?:please)?$|\\b(?:read|record|log|entry|it)s?(?: (?:on|from|for) (?:the )?${DATE})? (?:says?|shows?)(?:,|:| -| to)?(?: please)?$|\\bso(?: please)?$|${DATE}(?: (?:read|vomit|stool|entry))? ?[:-]$`)
const ABOUT_PET = /^(?:about (?:he|him|her|them))?$/
const ABOUT_ENTRY = new RegExp(`^(?:about|from) (?:it|this(?: one)?|(?:the )?${DATE}(?: (?:one|vomit|stool|entry|read))?|the (?:one|vomit|stool|entry|read))$`)

interface Dated { month: number; day: number; year: number | null }
interface Said { dates: Dated[]; call: string | null; toPet: boolean; oneOfThem: boolean; words: ReadonlySet<string>; kinds: ReadonlySet<Kind> }

type Kind = 'vomit' | 'stool'
const kindOf = (type: string): Kind => (type === 'vomit' ? 'vomit' : 'stool')

/** The reply, a sentence at a time, or null where a word or a shape in it leaves a doubt. */
function readPlainly(parts: readonly string[], petName: string): Said[] | null {
  const name = plain(petName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pet = name && !DENIAL_NAME.test(name) ? new RegExp(`(?<!\\w)${name}(?!\\w)`, 'g') : null
  const said: Said[] = []
  for (const sentence of parts.flatMap((p) => sentencesOf(plain(p)))) {
    if (sentence.includes(DATE) || sentence.includes(PERIOD)) return null
    if (sentence.toLowerCase() === IF_CLOSED) continue
    const dates: Dated[] = []
    // Dates before the name: June vomits on June 1.
    const dated = sentence.replace(DATE_RE, (_, month: string, day: string, year?: string) => {
      dates.push({ month: MONTHS.indexOf(month.slice(0, 3).toLowerCase()), day: Number(day), year: year ? Number(year) : null })
      return ` ${DATE} `
    })
    const s = (pet ? dated.replace(pet, 'he') : dated).toLowerCase()
      .replaceAll(FLAG_WORDS.foreign_material, 'foreign material').replace(PERIOD_RE, PERIOD).replace(WHICH_RE, '').replace(/\s+/g, ' ').trim()
    // A second call in the sentence, or a question mark, is no plain word below.
    const asked = CALL_RE.exec(s)
    const at = asked?.index ?? s.length
    const call = asked?.[0] ?? null
    const before = s.slice(0, at).trim()
    const after = s.slice(at + (call?.length ?? 0)).replace(/[\s.!]+$/, '').trim()
    const words = [...tokens(before), ...tokens(after)]
    const happened = words.findIndex((w) => HAPPENED.includes(w))
    if (!words.every((w, i) => PLAIN.has(w) || w === DATE || w === '-' || (EVENT.test(s) && happened >= 0 && (w === PERIOD || (isCountOrTime(w) && happened < i))))) return null
    if (call !== null && !(TOLD.test(before) && (ABOUT_PET.test(after) || ABOUT_ENTRY.test(after)))) return null
    const kinds = new Set<Kind>([...(/\bvomit/.test(s) ? ['vomit' as const] : []), ...(/\b(?:stool|diarrhea)/.test(s) ? ['stool' as const] : [])])
    said.push({ dates, call, toPet: /^(?:please)?$/.test(before) && ABOUT_PET.test(after), oneOfThem: dates.length === 0 && ONE_OF_THEM.test(s), words: new Set(words), kinds })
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

/** The warnings, in the order given, that the words the owner will read do not carry: its call, and every sign
 *  seen in it. `opened` is every entry the question looked up that could hold a read. */
export function notCarried<T extends Owed>(
  warnings: readonly T[],
  shown: readonly string[],
  opened: readonly Opened[],
  at: { petName: string; timezone: string | null; nowMs: number },
): T[] {
  const said = readPlainly(shown, at.petName)
  if (said === null) return [...warnings]
  const loudness = (call: string): number => CALL_LOUDNESS.findIndex((c) => c.toLowerCase() === call.toLowerCase())
  const isDay = (e: Opened, d: Dated): boolean => {
    const day = dayOf(e.at, at.timezone)
    return day !== null && d.month === day.month && d.day === day.day && (d.year === null ? Math.abs(at.nowMs - Date.parse(e.at)) < YEAR_UNSAID_MS : d.year === day.year)
  }
  /** Whether a sentence could be about this entry, by the days and the kinds it names. */
  const couldBe = (e: Opened, s: Said): boolean => (s.dates.length === 0 || s.dates.some((d) => isDay(e, d))) && (s.kinds.size === 0 || s.kinds.has(kindOf(e.type)))
  return warnings.filter((w) => {
    const its = opened.find((e) => e.id === w.id)
    if (!its) return true
    // Another day, kind or one of several named anywhere is what a sentence that names none may be about.
    const another = said.some((s) => (s.oneOfThem && opened.length > 1) || !couldBe(its, s) || !s.dates.every((d) => isDay(its, d)))
    /** Whether it can only be about this entry. "The last vomit had blood" says nothing of the one before it. */
    const aboutIt = (s: Said): boolean => couldBe(its, s) && s.dates.every((d) => isDay(its, d)) && (s.dates.length > 0 || !another)
      && opened.every((e) => e.id === w.id || !couldBe(e, s))
    if (w.call !== null) {
      // A call word this list does not rank is louder than any the reply could hold.
      const asks = loudness(w.call)
      const calls = said.filter((s) => s.call !== null)
      // A softer ask that is, or may be, about this entry takes the louder one back.
      if (calls.some((s) => loudness(s.call ?? '') > asks && couldBe(its, s))) return true
      if (!calls.some((s) => (s.toPet && !another) || aboutIt(s))) return true
    }
    return !w.flags.every((f) => said.some((s) => aboutIt(s) && (f === 'foreign_material' ? s.words.has('foreign') && s.words.has('material') : s.words.has('blood'))))
  })
}
