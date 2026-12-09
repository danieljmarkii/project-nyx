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
// owner's own words around it, and any test failing proposes nothing:
//   1. A START word in the drug's own CLAUSE ("start", "prescribed", "treat", "sent home with"),
//      or the drug alone as a sentence right after one that starts a treatment and names no other
//      drug. A drug only named ("Pred.") is not a start; nor is one in a list ("Start Apoquel,
//      Atopica as a backup") or beside a second drug in its clause.
//   2. No HEDGE or NO word in the line's sentences or the sentence after ("if", "might",
//      "discussed", "decided against", "not", "stop", "replacing", "previously", "next").
//   3. No NO word in ANY sentence of the notes that names the drug, by name or by an
//      abbreviation sharing its first four letters ("holding off on the pred"), and no later
//      sentence that defers with no other drug named ("Update: on hold for now.").
//   4. The drug is not the object of "treat"/"for" ("Started treating giardia": a condition).
// Given at the visit is out of v1 (discovery §3.2: it must never narrow the 42 day visit span):
// an injection word, or "gave"/"given", in a sentence about the drug proposes nothing.
// The name is screened as ONE word, shared with the phone (lib/medicineName.ts).
//
// BLIND SPOTS, stated (C-38). The library's generic or brand name for the drug is not known
// here, so "Start Apoquel. Update: oclacitinib is not happening." is caught only by the deferral
// test, and only when that sentence holds a deferral phrase. A pronoun two sentences on with a
// soft word ("It's pricey" is caught; "We'll see" is not). A typed misspelling is proposed as
// typed: the form shows it and the owner corrects it. A one-word condition missing from the lists
// and ending unlike one (-itis, -osis, -ism, ...) passes the name screen; it is never the object
// of "treat" or "for", or test 4 holds it. Every residual only ever opens a form the owner fills.
//
// Pure: no I/O.

import { sentenceEnd, sentenceStart } from './text.ts'
import type { DrawnLine } from './draw.ts'
import { isMedicineNameOnly, medicineNameKey } from '../../../lib/medicineName.ts'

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
//
// Pass 2 (adversarial review, 2026-12-09) moved the start test from the sentence to the CLAUSE:
// one "start" vouched for every drug in "Start Apoquel, Atopica as a backup". A sentence is cut
// into clauses at commas, semicolons, colons, brackets, dashes and the joining words below, and
// a drug's own clause must hold the start word (or the drug stands alone as a sentence right after
// one that does and names no other drug: the owner's shorthand "Treat left ear. Motozol.").

// Each list is matched as whole words, case-insensitive, against the owner's text. "gave" and
// "given" are not starts: a past dose is one given at the visit (see IN_CLINIC).
const START = /\b(?:start(?:s|ed|ing)?|begin(?:s|ning)?|began|prescrib\w*|treat(?:s|ed|ing)?|give|giving|put (?:her |him |them |it )?on|sent home with|going home with|went home with|dispens\w*|rx)\b/i

// A no: the drug was not, will not be, or is no longer given; or it was the past.
const NO = /\b(?:not|no|never|none|instead|against|declin\w*|refus\w*|skip\w*|hold(?:ing)? off|held off|on hold|stop\w*|discontinu\w*|off of|(?:take|took|taking|takes|came|come|coming|go|going|went) (?:her |him |them |it )?off|wean\w*|avoid\w*|allerg\w*|reaction|react\w*|cancel\w*|nope|replac\w*|switch\w*|previous\w*|prior|formerly|used to|was on|were on|been on|back-?up|plan b|pric(?:ey|ier)|expensive|cost\w*|afford\w*|next)\b|n['’]t\b/i

// A maybe: the drug was raised, not decided.
const HEDGE = /\b(?:if|unless|might|may|maybe|could|would|consider\w*|discuss\w*|mention\w*|talk(?:ed|ing)? about|option\w*|possibl\w*|perhaps|suggest\w*|recommend\w*|alternativ\w*|wait\w*|later|eventually|future|next time|down the road|think(?:ing)? about|thought about|or|when|after|until|pending|once(?! (?:a|daily|per|every|weekly|monthly|or twice)\b))\b|\?/i

// Given at the visit, by needle or by hand: out of v1 (discovery §3.2: it must never narrow the
// 42 day visit span).
const IN_CLINIC = /\b(?:inject\w*|shot|shots|jab|vaccin\w*|booster|sub-?q|subcutaneous\w*|in[- ]clinic|in the clinic|at the clinic|in the room|at the visit|gave|given)\b/i

// A deferral that needs no name: "Update: holding off for now." held every drug after it.
const DEFER = /\b(?:on hold|hold(?:ing)? off|held off|not (?:start\w*|giv\w*|going to (?:start|give))|won['’]?t (?:start|give)|decided (?:against|not)|cancel\w*|changed (?:our |her |his |their |my )?mind|never (?:started|gave|given)|not yet|do not want|never \w+|scra(?:tch|p) that|never ?mind|out of stock|was out|ran out)\b|n['’]t (?:start|give|fill|get|got|pick|want)\w*/i

// The name sits as the object of "treat"/"manage"/"for", up to two words on: a condition, not a
// drug ("Started treating giardia", "treating her nasty tapeworms").
const CONDITION_BEFORE = /(?:\btreat(?:s|ed|ing)?|\bmanag\w*|\bcontrol\w*|\bfor)\s+(?:[\p{L}'-]+\s+){0,2}$/iu

// Where one clause ends and the next begins: a sentence end inside the line's quote too, so a
// start in one sentence never vouches for a drug in the next except by the shorthand rule.
const CLAUSE_CUT = /[,;:()[\]\n]|[.!?](?=\s|$)|\s[-–—]\s|\b(?:and|but|then|plus|while|whereas|so|also|too)\b/i

export const MAX_NAME = 30

/** Lower case, accents off, spaces collapsed, edge punctuation off: the key two spellings share
 *  (lib/medicineName.ts, the one the phone matches courses by). */
export const nameKey = medicineNameKey

/** A label that is a medicine's name and nothing else (lib/medicineName.ts). Refused, never trimmed. */
export function isNameOnly(label: string | undefined): boolean {
  return isMedicineNameOnly(label)
}

// ── Sentences and clauses ─────────────────────────────────────────────────────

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

/** The text in the spelling `nameKey` makes, so a name is found as it is keyed. Length-preserving. */
function folded(text: string): string {
  return [...text].map((c) => c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, "'").slice(0, 1) || c).join('')
}

/** Where `key` occurs in `text` as whole words. */
function occurrences(text: string, key: string): number[] {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu')
  const out: number[] = []
  for (const m of folded(text).matchAll(re)) out.push(m.index ?? 0)
  return out
}

/**
 * Whether a sentence names the drug, by its key or by an abbreviation of it: any word sharing its
 * first four letters ("pred" for prednisolone, "metro" for metronidazole). Wider than a match on
 * purpose: it is only ever used to HOLD a proposal, never to make one.
 */
function mentions(text: string, key: string): boolean {
  if (occurrences(text, key).length > 0) return true
  if (key.length < 4) return false
  const stem = key.slice(0, 4)
  // A short name matches its long form ("pred" in "prednisolone"), a long one its abbreviation.
  return (folded(text).match(/\p{L}+/gu) ?? []).some((w) => w.length >= 4 && (key.startsWith(w) || w.startsWith(stem)))
}

/** The clause of `text` holding `[at, at + len)`: from the cut before it to the cut after it. */
function clauseAt(text: string, at: number, len: number): string {
  let start = 0
  let end = text.length
  for (const m of text.matchAll(new RegExp(CLAUSE_CUT.source, 'gi'))) {
    const i = m.index ?? 0
    if (i + m[0].length <= at) start = i + m[0].length
    else if (i >= at + len) {
      end = i
      break
    }
  }
  return text.slice(start, end)
}

/** Why a decided line proposes nothing, or null when it may propose. */
export type HeldReason = 'not_a_name' | 'no_start' | 'hedged' | 'said_no' | 'in_clinic' | 'condition' | 'two_drugs' | 'deferred'

export function heldReason(
  line: DrawnLine,
  notes: string,
  sentences: readonly Span[] = sentencesOf(notes),
  otherLabels: readonly string[] = [],
): HeldReason | null {
  if (!isNameOnly(line.label)) return 'not_a_name'
  const p = line.pointer
  if (p.source !== 'notes' || p.removed) return 'not_a_name'
  const key = nameKey(line.label!)
  const s0 = sentenceStart(notes, p.start)
  const e0 = sentenceEnd(notes, Math.max(p.end - 1, p.start))
  const own = notes.slice(s0, e0)
  const next = sentences.find((x) => x.start >= e0)
  const after = next ? notes.slice(next.start, next.end) : ''

  if (IN_CLINIC.test(own)) return 'in_clinic'
  if (NO.test(own) || NO.test(after) || HEDGE.test(own) || HEDGE.test(after)) return 'hedged'

  // Anywhere in the notes: a no about the drug, by name or abbreviation; a given-at-the-visit about
  // it; and any later sentence that defers with no other drug named.
  const others = otherLabels.map(nameKey).filter((k) => k !== key && k.length > 0)
  for (const s of sentences) {
    const text = notes.slice(s.start, s.end)
    if (mentions(text, key)) {
      if (NO.test(text)) return 'said_no'
      if (IN_CLINIC.test(text)) return 'in_clinic'
    } else if (s.start >= e0 && DEFER.test(text)) {
      // Pass 2: a deferral holds every drug the summary proposes, whether or not it names
      // another one ("decided against it, wants Cytopoint instead").
      return 'deferred'
    }
  }

  // The drug's own clause, at each place the line names it.
  const at = occurrences(own, key)
  if (at.length === 0) return 'no_start'
  for (const i of at) {
    const clause = clauseAt(own, i, key.length)
    if (others.some((o) => occurrences(clause, o).length > 0)) return 'two_drugs'
    if (CONDITION_BEFORE.test(folded(own.slice(0, i)))) return 'condition'
  }
  if (at.some((i) => START.test(clauseAt(own, i, key.length)))) return null
  // The owner's shorthand: the name alone as its sentence, right after a sentence that starts a
  // treatment and names no other drug ("Treat left ear. Motozol. Once a day.").
  for (const s of sentences) {
    const text = notes.slice(s.start, s.end)
    if (s.start < s0 || s.end > e0 || medicineNameKey(text) !== key) continue
    const prev = [...sentences].reverse().find((x) => x.end <= s.start)
    const prevText = prev ? notes.slice(prev.start, prev.end) : ''
    if (prev && START.test(prevText) && !others.some((o) => mentions(prevText, o)) && !NO.test(prevText) && !HEDGE.test(prevText)) return null
  }
  return 'no_start'
}

/**
 * The proposals for a drawn summary's decided lines. `notes` is the visit's notes as they are
 * now; a summary that did not read them proposes nothing. One proposal per medicine, from its
 * first line that passes; a medicine any of whose lines is held proposes nothing at all.
 */
export function proposalsFor(decided: readonly DrawnLine[], notes: string | null, notesRead: boolean): Proposal[] {
  if (!notesRead || !notes) return []
  const sentences = sentencesOf(notes)
  // Every drug the summary names, so a clause naming two can hold both (pass 2).
  const labels = decided.flatMap((l) => (l.label ? [l.label] : []))
  const byName = new Map<string, { held: boolean; first: Proposal | null }>()
  for (const line of decided) {
    if (!line.label) continue
    const key = nameKey(line.label)
    const entry = byName.get(key) ?? { held: false, first: null }
    const reason = heldReason(line, notes, sentences, labels)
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
