// summarize-visit: what the summary may propose to save (Visit summary PR-15, CUL-3036;
// spec §6; discovery §3.2; the round 7 critique's build rules, CUL-3034).
//
// THIS IS THE ONLY PLACE A MISREAD CAN BECOME A RECORD (spec §6). A proposal opens the real
// medicine form with a name set; the owner fills the rest and saves. So every rule here errs
// toward proposing NOTHING: a missed proposal costs the owner one typed name on the form they
// would have opened anyway; a false one puts a drug the vet never gave on the pet's record,
// where it reaches the vet report and the Signal.
//
// WHAT A PROPOSAL IS. `{ kind: 'medicine', name, quote, pointer }`. `name` is the model's
// verbatim `medicine` label (validate.ts checks it sits inside its own quote); `quote` and
// `pointer` are the decided line it came from, already drawn. There is no field a dose, a
// date, a length, a diagnosis or an opinion could ride in, and `name` itself is screened so
// none rides in it (isNameOnly).
//
// WHERE ONE COMES FROM. Only a `decided` line from the typed notes, carrying a medicine label,
// whose words are still in the notes. Never a found, call or opinion line; never a line from
// a file (a picture's words cannot be checked, privacy brief §C.3); never a removed quote.
//
// THE NEVER-GIVEN SCREEN (the spec's "discussed and never given" fixture). The model sorts a
// sentence as `decided` whether the vet started a drug or only raised it. So code reads the
// owner's own words around it, in three tests, and any one failing proposes nothing:
//   1. A START word in the line's own sentences ("start", "prescribed", "treat", "sent home
//      with"). A drug only named ("Pred.") is not a start.
//   2. No HEDGE or NO word in the line's sentences or the sentence after ("if", "might",
//      "discussed", "decided against", "not", "stop"): the owner's next sentence is where a
//      "but we're holding off" lands.
//   3. No NO word in ANY sentence of the notes that names the drug ("Apoquel was not started",
//      "she's allergic to cefpodoxime"), wherever it sits.
// An injection at the visit is out of v1 (discovery §3.2: it must never narrow the 42 day
// visit span), so an injection word in the line's sentences, or a drug given only by
// injection, proposes nothing.
//
// BLIND SPOTS, stated (C-38). A pronoun two sentences on ("Talked about Apoquel. It's pricey.
// We'll skip it.") is caught only when the first sentence carries its own hedge ("talked
// about"). A typed misspelling of a drug is proposed as typed: the form shows it and the owner
// corrects it. A brand-new drug word that is really a diagnosis passes the suffix screen only
// when it ends unlike one (-itis, -osis, -emia, ...); the proposal still only opens a form.
//
// Pure: no I/O.

import { sentenceEnd, sentenceStart } from './text.ts'
import type { DrawnLine } from './draw.ts'

export interface Proposal {
  kind: 'medicine'
  /** The medicine's name, verbatim as the notes write it. Name only. */
  name: string
  /** The decided line it came from, verbatim: the words shown beside the form. */
  quote: string
  /** Where those words are in the notes now. */
  pointer: { source: 'notes'; start: number; end: number }
}

// ── The word screens ─────────────────────────────────────────────────────────

// Each list is matched as whole words, case-insensitive, against the owner's text.
const START = /\b(?:start(?:s|ed|ing)?|begin(?:s|ning)?|began|prescrib\w*|treat(?:s|ed|ing)?|give|giving|gave|put (?:her |him |them |it )?on|sent home with|going home with|went home with|dispens\w*|rx)\b/i

// A no: the drug was not, or will not be, given.
const NO = /\b(?:not|no|never|none|instead|against|declin\w*|refus\w*|skip\w*|hold(?:ing)? off|held off|stop\w*|discontinu\w*|off of|(?:take|took|taking|takes|came|come|coming|go|going|went) (?:her |him |them |it )?off|wean\w*|avoid\w*|allerg\w*|reaction|react\w*|cancel\w*|nope)\b|n['’]t\b/i

// A maybe: the drug was raised, not decided.
const HEDGE = /\b(?:if|unless|might|may|maybe|could|would|consider\w*|discuss\w*|mention\w*|talk(?:ed|ing)? about|option\w*|possibl\w*|perhaps|suggest\w*|recommend\w*|alternativ\w*|wait\w*|later|eventually|future|next time|down the road|think(?:ing)? about|thought about|if needed|or)\b|\?/i

// Given at the visit, by needle: out of v1 (discovery §3.2).
const INJECTION = /\b(?:inject\w*|shot|shots|jab|vaccin\w*|booster|sub-?q|subcutaneous\w*|in[- ]clinic|in the clinic|at the clinic|in the room|at the visit)\b/i
const INJECTION_ONLY = new Set(['cytopoint', 'convenia', 'depo-medrol', 'depomedrol', 'depo medrol', 'solensia', 'librela', 'proheart', 'adequan', 'cerenia injection'])

// A name holds no number, unit, schedule, length or amount.
const NOT_A_NAME_WORD = new Set([
  'mg', 'mcg', 'ml', 'cc', 'g', 'kg', 'lb', 'lbs', 'tab', 'tabs', 'tablet', 'tablets', 'pill', 'pills',
  'capsule', 'capsules', 'cap', 'caps', 'drop', 'drops', 'dose', 'doses', 'dosage', 'daily', 'once',
  'twice', 'thrice', 'sid', 'bid', 'tid', 'qid', 'eod', 'prn', 'q', 'day', 'days', 'week', 'weeks',
  'wk', 'wks', 'month', 'months', 'hour', 'hours', 'hr', 'hrs', 'until', 'morning', 'evening',
  'night', 'am', 'pm', 'half', 'quarter', 'full', 'strength', 'taper', 'tapering', 'every', 'per',
  'times', 'x', 'for', 'then', 'with', 'and', 'of', 'to', 'in', 'at', 'on', 'a', 'an', 'the',
  // An opinion or a state is never a name.
  'fine', 'good', 'normal', 'okay', 'ok', 'concerned', 'worried', 'healthy', 'great', 'better',
  'worse', 'well', 'clear',
])

// A class of drug is not a drug: "steroid" never resolves to one course (round 7 rule 2, G1).
const CLASS_NAMES = new Set([
  'steroid', 'steroids', 'antibiotic', 'antibiotics', 'antihistamine', 'antihistamines',
  'antifungal', 'antifungals', 'anti-inflammatory', 'anti-inflammatories', 'nsaid', 'nsaids',
  'pain med', 'pain meds', 'pain medication', 'pain medicine', 'pain reliever', 'painkiller',
  'painkillers', 'probiotic', 'probiotics', 'dewormer', 'wormer', 'flea', 'tick', 'flea and tick',
  'heartworm', 'heartworm prevention', 'eye drops', 'ear drops', 'ear cleaner', 'cleaner',
  'medicine', 'medicines', 'medication', 'medications', 'med', 'meds', 'supplement', 'supplements',
  'cream', 'ointment', 'shampoo', 'spray', 'vaccine', 'vaccines', 'injection', 'antacid',
  'anti-nausea', 'antinausea', 'appetite stimulant', 'sedative', 'antiparasitic', 'dewormers',
  'ear med', 'ear meds', 'eye med', 'eye meds', 'drops', 'topical', 'oral',
])

// A diagnosis or a sign is not a drug.
const DIAGNOSIS_WORD = /(?:itis|osis|emia|aemia|oma|pathy|iasis|algia|plasia|uria)$/i
const DIAGNOSIS_NAMES = new Set([
  'infection', 'infections', 'allergy', 'allergies', 'disease', 'syndrome', 'cancer', 'tumor',
  'tumour', 'mass', 'ibd', 'ibs', 'fever', 'cough', 'coughing', 'vomiting', 'diarrhea',
  'diarrhoea', 'polyp', 'polyps', 'ulcer', 'ulcers', 'parasites', 'worms', 'mites', 'yeast',
  'bacteria', 'virus', 'fracture', 'lesion', 'rash', 'hotspot', 'hot spot',
])

export const MAX_NAME = 40
export const MAX_NAME_WORDS = 4

/** Lower case, accents off, spaces collapsed, edge punctuation off: the key two spellings share. */
export function nameKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;:'"()-]+|[\s.,;:'"()-]+$/g, '')
}

/** A label that is a medicine's name and nothing else, or null. Refused, never trimmed. */
export function isNameOnly(label: string | undefined): boolean {
  if (!label) return false
  const key = nameKey(label)
  if (key.length < 3 || key.length > MAX_NAME) return false
  // Letters, spaces, hyphens, apostrophes and an inner period only: no digit, no symbol.
  if (!/^[\p{L}][\p{L} '.-]*$/u.test(key)) return false
  const words = key.split(/[ ]+/)
  if (words.length > MAX_NAME_WORDS) return false
  if (CLASS_NAMES.has(key) || DIAGNOSIS_NAMES.has(key) || INJECTION_ONLY.has(key)) return false
  for (const w of words) {
    const bare = w.replace(/\./g, '')
    if (NOT_A_NAME_WORD.has(bare) || DIAGNOSIS_NAMES.has(bare)) return false
    if (bare.length > 4 && DIAGNOSIS_WORD.test(bare)) return false
  }
  // Every word a class word ("ear drops", "steroid cream") is a class.
  if (words.every((w) => CLASS_NAMES.has(w.replace(/\./g, '')))) return false
  return true
}

// ── Sentences ─────────────────────────────────────────────────────────────────

interface Span { start: number; end: number }

/** Every sentence of the notes, in order, by text.ts's bounds. */
export function sentencesOf(text: string): Span[] {
  const out: Span[] = []
  let i = 0
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i++
    if (i >= text.length) break
    const end = Math.max(sentenceEnd(text, i), i + 1)
    out.push({ start: i, end })
    i = end
  }
  return out
}

function namesIn(sentence: string, key: string): boolean {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, 'iu').test(nameKeyLoose(sentence))
}

/** The sentence's text in the same spelling `nameKey` makes, so a name is found as it is keyed. */
function nameKeyLoose(text: string): string {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, "'")
}

/** Why a decided line proposes nothing, or null when it may propose. */
export type HeldReason = 'not_a_name' | 'no_start' | 'hedged' | 'said_no' | 'injection'

/** The line's whole sentences, and the one after: where its start and its maybe are read. */
function windowOf(notes: string, at: Span, sentences: readonly Span[]): { own: string; after: string } {
  const s = sentenceStart(notes, at.start)
  const e = sentenceEnd(notes, Math.max(at.end - 1, at.start))
  const next = sentences.find((x) => x.start >= e)
  return { own: notes.slice(s, e), after: next ? notes.slice(next.start, next.end) : '' }
}

export function heldReason(line: DrawnLine, notes: string, sentences: readonly Span[] = sentencesOf(notes)): HeldReason | null {
  if (!isNameOnly(line.label)) return 'not_a_name'
  const p = line.pointer
  if (p.source !== 'notes' || p.removed) return 'not_a_name'
  const { own, after } = windowOf(notes, p, sentences)
  if (INJECTION.test(own)) return 'injection'
  if (NO.test(own) || NO.test(after) || HEDGE.test(own) || HEDGE.test(after)) return 'hedged'
  const key = nameKey(line.label!)
  for (const s of sentences) {
    const text = notes.slice(s.start, s.end)
    if (!namesIn(text, key)) continue
    if (NO.test(text)) return 'said_no'
    if (INJECTION.test(text)) return 'injection'
  }
  if (!START.test(own)) return 'no_start'
  return null
}

/**
 * The proposals for a drawn summary's decided lines. `notes` is the visit's notes as they are
 * now; a summary that did not read them proposes nothing. One proposal per medicine, from its
 * first line that passes; a medicine any of whose lines is held proposes nothing at all.
 */
export function proposalsFor(decided: readonly DrawnLine[], notes: string | null, notesRead: boolean): Proposal[] {
  if (!notesRead || !notes) return []
  const sentences = sentencesOf(notes)
  const byName = new Map<string, { held: boolean; first: Proposal | null }>()
  for (const line of decided) {
    if (!line.label) continue
    const key = nameKey(line.label)
    const entry = byName.get(key) ?? { held: false, first: null }
    const reason = heldReason(line, notes, sentences)
    if (reason !== null) entry.held = true
    else if (entry.first === null && line.pointer.source === 'notes' && !line.pointer.removed) {
      entry.first = {
        kind: 'medicine',
        name: line.label,
        quote: line.text,
        pointer: { source: 'notes', start: line.pointer.start, end: line.pointer.end },
      }
    }
    byName.set(key, entry)
  }
  const out: Proposal[] = []
  for (const e of byName.values()) if (!e.held && e.first) out.push(e.first)
  return out
}
