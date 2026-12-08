// summarize-visit: the summary as an owner reads it, drawn by code from the stored lines
// and the visit as it is now (CUL-3024; spec §4.2, §3 I1, I3, I4, I8).
//
// EVERY WORD HERE IS EITHER A FIXED STRING OR A QUOTE. Headings, the tally, the gap
// lines, I4's lines, the empty visit line and the footer are fixed strings in this file;
// everything else is a verbatim span with a pointer to where it came from. This is the
// structure the clinical brief says a word screen cannot replace (§B: items 1, 2, 3, 8
// and 12 hold only by structure).
//
// THE GAPS ARE RECOMPUTED HERE, NEVER TAKEN FROM THE MODEL. A model asked for a recheck
// date finds one in "4 more weeks", "every 4 weeks", "12 weeks", "10d" or "Monday" (ground
// truth §2.2 point 3). So a slot is filled only by a stored notes line whose quote has the
// shape, and every test errs toward leaving the gap open: an extra "not written down" is
// a call to the clinic; a false fill is a dose or a date the vet never gave.
//
// I8: the recorded opinion is drawn under "You noted" in the full summary only. It is
// never in the headline, the tally, the card, or any call line.
//
// Pure: no I/O, no clock. The handler passes everything in.

import { scanCallConditions, uncoveredSentences } from './scan.ts'
import type { StoredLine } from './validate.ts'

export const COPY = {
  call: 'When to call',
  found: 'What you noted the vet found',
  decided: 'What you noted the vet decided',
  questions: 'Your questions',
  noted: 'You noted',
  gaps: 'Not written down',
  gapsPartial: 'Not in what was read',
  empty: "You haven't written down what the vet said yet.",
  notesNotRead: 'Your notes were not read.',
  noAnswer: 'No answer noted',
  fromPhoto: 'Read from a photo. Check it against the paper.',
  gapEnd: "Worth a call to the clinic if you're not sure.",
  gapCall: 'When to call',
  gapRecheck: 'A date to come back',
  wordsRemoved: 'These words were removed.',
} as const

export function footer(petName: string): string {
  return `Written by AI from your notes, questions and files. It sorts what was written down and can't tell how ${petName} is doing.`
}

export function scanLine(words: string, where: 'notes' | 'answer'): string {
  return where === 'notes'
    ? `Your notes mention “${words}”. Check what they say about when to call.`
    : `Your noted answer mentions “${words}”. Check what it says about when to call.`
}

export function gapDose(label: string): string {
  return `${label}: the dose`
}
export function gapLength(label: string, phase: string | null): string {
  return phase ? `${label}: how long it runs after the first ${phase}` : `${label}: how long it runs`
}

// ── The slot shapes ───────────────────────────────────────────────────────────

const DOSE = /\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|ug|g|ml|mls|cc|units?|iu|tablets?|tabs?|pills?|capsules?|caps|drops?|gtt|pumps?|sprays?)\b|\b(?:half|quarter|one|two|three|four|½|¼|1\/2|1\/4)\s+(?:a\s+)?(?:tablet|tab|pill|capsule|drop|ml)s?\b/i
const DURATION = /\b(\d+)\s*(?:d|days?|wks?|weeks?|mos?|months?)\b|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen)\s+(?:days?|weeks?|months?)\b/i
const PHASE = /\b(?:full strength|full dose|then|taper(?:ing)?|first|initially|after|until|half|halve|reduce|wean|step down|loading)\b/i
const RECHECK_WORD = /\b(?:re-?check|re-?visit|re-?exam(?:ine)?|follow[- ]?up|come (?:back|in)|bring (?:her|him|them|it) (?:back|in)|see (?:her|him|them) (?:again|back)|back in)\b/i
const RECHECK_WHEN = /\b(?:in|after|within)\s+(?:\d+|a|one|two|three|four|six|a couple of)\s*(?:d|days?|wks?|weeks?|mos?|months?)\b|\bon\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b|\bnext (?:week|month)\b/i
const NEGATION = /\b(?:no|not|don'?t|doesn'?t|didn'?t|won'?t|never|needn'?t|no need)\b/i

export function fillsDose(quote: string): boolean {
  return DOSE.test(quote)
}
/** A whole-course length: a duration with no phase word anywhere in the quote. */
export function fillsLength(quote: string): boolean {
  return DURATION.test(quote) && !PHASE.test(quote)
}
/** The duration words of a stated phase ("10d" in "10d full strength"), or null. */
export function phaseOf(quote: string): string | null {
  if (!PHASE.test(quote)) return null
  const m = quote.match(DURATION)
  return m ? m[0] : null
}
export function fillsRecheck(quote: string): boolean {
  return RECHECK_WORD.test(quote) && RECHECK_WHEN.test(quote) && !NEGATION.test(quote)
}

// ── Inputs and outputs ────────────────────────────────────────────────────────

export interface LiveQuestion { id: string; text: string; answer: string | null }
export interface FileInfo { document_id: string; group_id: string; title: string }

export interface DrawInput {
  lines: readonly StoredLine[]
  /** The notes as they are now; null when the visit has none. */
  notes: string | null
  notesRead: boolean
  questionsRead: boolean
  questions: readonly LiveQuestion[]
  filesRead: readonly FileInfo[]
  filesLeftOut: readonly FileInfo[]
  visitedAt: string
  reason: string | null
  petName: string
}

export type Pointer =
  | { source: 'notes'; start: number; end: number; removed?: true }
  | { source: 'question'; question_id: string }
  | { source: 'file'; document_id: string; page?: number }

export interface DrawnLine { text: string; pointer: Pointer; note?: string; label?: string }
export interface FixedLine { text: string; pointer?: Pointer }

export interface DrawnSummary {
  headline: { text: string; pointer?: Pointer; reason?: string }
  calls: DrawnLine[]
  scan: FixedLine[]
  tally: { key: 'found' | 'decided' | 'questions' | 'not_written_down'; count: number }[]
  found: DrawnLine[]
  decided: DrawnLine[]
  empty: string | null
  notesNotRead: string | null
  questions: { question_id: string; text: string; answer: string; pointer: Pointer }[]
  files: { group_id: string; title: string; lines: DrawnLine[] }[]
  noted: DrawnLine[]
  gaps: { heading: string; items: string[]; leftOut: string[]; end: string } | null
  footer: string
  /** What the visit page's card may show. Never an opinion (I8). */
  card: { headline: string; callQuote: string | null; tally: DrawnSummary['tally'] }
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December']

/** "September 16, 2026" from a DATE. The year is always stamped (C-19). */
export function visitDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return iso
  const month = MONTHS[Number(m[2]) - 1]
  return month ? `${month} ${Number(m[3])}, ${m[1]}` : iso
}

/** Where a stored notes quote sits in the notes NOW. Its stored span when the words are
 *  still there, else the first place they are found, else marked removed. */
function notesPointer(line: StoredLine, notes: string | null): Pointer {
  const text = notes ?? ''
  const s = line.start ?? -1
  const e = line.end ?? -1
  if (s >= 0 && e > s && text.slice(s, e) === line.quote) return { source: 'notes', start: s, end: e }
  const at = text.indexOf(line.quote)
  if (at >= 0) return { source: 'notes', start: at, end: at + line.quote.length }
  return { source: 'notes', start: 0, end: 0, removed: true }
}

function drawn(line: StoredLine, notes: string | null): DrawnLine {
  if (line.source === 'notes') {
    const pointer = notesPointer(line, notes)
    return { text: line.quote, pointer, ...(pointer.source === 'notes' && pointer.removed ? { note: COPY.wordsRemoved } : {}), ...(line.label ? { label: line.label } : {}) }
  }
  if (line.source === 'file') {
    return {
      text: line.quote,
      pointer: { source: 'file', document_id: line.document_id!, ...(typeof line.page === 'number' ? { page: line.page } : {}) },
      ...(line.unchecked ? { note: COPY.fromPhoto } : {}),
    }
  }
  return { text: line.quote, pointer: { source: 'question', question_id: line.question_id! } }
}

export function drawSummary(input: DrawInput): DrawnSummary {
  const notes = input.notes
  const lines = input.lines

  const callLines = lines.filter((l) => l.kind === 'call')
  const notesCalls = callLines.filter((l) => l.source === 'notes')
  const fileCalls = callLines.filter((l) => l.source === 'file')
  const calls = [...notesCalls, ...fileCalls].map((l) => drawn(l, notes))

  // I4 on the current notes, read or not, every time (spec §4.1 step 6: an unticked
  // notes field is still scanned).
  const covering = calls
    .map((c) => c.pointer)
    .filter((p): p is Extract<Pointer, { source: 'notes' }> => p.source === 'notes' && !p.removed)
  const scan: FixedLine[] = uncoveredSentences(scanCallConditions(notes), covering).map((m) => ({
    text: scanLine(m.words, 'notes'),
    pointer: { source: 'notes', start: m.sentenceStart, end: m.sentenceEnd },
  }))
  for (const q of input.questions) {
    for (const m of uncoveredSentences(scanCallConditions(q.answer), [])) {
      scan.push({ text: scanLine(m.words, 'answer'), pointer: { source: 'question', question_id: q.id } })
    }
  }

  const found = lines.filter((l) => l.kind === 'found' && l.source === 'notes').map((l) => drawn(l, notes))
  const decided = lines.filter((l) => l.kind === 'decided' && l.source === 'notes').map((l) => drawn(l, notes))
  const noted = lines.filter((l) => l.kind === 'opinion' && l.source === 'notes').map((l) => drawn(l, notes))

  // Your questions: the stored question lines say which were read; the text and the
  // answer are the owner's own words as they are now.
  const live = new Map(input.questions.map((q) => [q.id, q]))
  const questions = input.questionsRead
    ? lines.filter((l) => l.source === 'question' && l.kind === 'question' && l.question_id && live.has(l.question_id)).map((l) => {
        const q = live.get(l.question_id!)!
        return { question_id: q.id, text: q.text, answer: q.answer ?? COPY.noAnswer, pointer: { source: 'question' as const, question_id: q.id } }
      })
    : []

  // From each file: one section per group, in the order read.
  const groupOf = new Map(input.filesRead.map((f) => [f.document_id, f]))
  const files: DrawnSummary['files'] = []
  for (const f of input.filesRead) {
    if (files.some((s) => s.group_id === f.group_id)) continue
    files.push({ group_id: f.group_id, title: f.title, lines: [] })
  }
  for (const l of lines) {
    if (l.source !== 'file' || l.kind === 'call') continue
    const f = l.document_id ? groupOf.get(l.document_id) : undefined
    const section = f ? files.find((s) => s.group_id === f.group_id) : undefined
    if (section) section.lines.push(drawn(l, notes))
  }

  // The gaps. Only notes lines fill or open a medicine slot; a file line never does.
  const items: string[] = []
  if (callLines.length === 0) items.push(COPY.gapCall)
  const notesLines = lines.filter((l) => l.source === 'notes')
  if (!notesLines.some((l) => (l.kind === 'decided' || l.kind === 'call') && fillsRecheck(l.quote))) items.push(COPY.gapRecheck)
  const medicines = new Map<string, string>()
  for (const l of notesLines) {
    if (l.label && !medicines.has(l.label.toLowerCase())) medicines.set(l.label.toLowerCase(), l.label)
  }
  for (const [key, label] of medicines) {
    const about = notesLines.filter((l) => l.label && l.label.toLowerCase() === key)
    if (!about.some((l) => fillsDose(l.quote))) items.push(gapDose(label))
    if (!about.some((l) => fillsLength(l.quote))) {
      const phase = about.map((l) => phaseOf(l.quote)).find((p): p is string => p !== null) ?? null
      items.push(gapLength(label, phase))
    }
  }
  const leftOutTitles = input.filesLeftOut.map((f) => f.title)
  const partial = leftOutTitles.length > 0 || !input.notesRead || !input.questionsRead
  const gaps = items.length > 0 || leftOutTitles.length > 0
    ? { heading: partial ? COPY.gapsPartial : COPY.gaps, items, leftOut: leftOutTitles, end: COPY.gapEnd }
    : null

  const empty = input.notesRead && found.length === 0 && decided.length === 0 ? COPY.empty : null
  const notesNotRead = input.notesRead ? null : COPY.notesNotRead

  const tally: DrawnSummary['tally'] = []
  if (found.length) tally.push({ key: 'found', count: found.length })
  if (decided.length) tally.push({ key: 'decided', count: decided.length })
  if (questions.length) tally.push({ key: 'questions', count: questions.length })
  if (items.length) tally.push({ key: 'not_written_down', count: items.length })

  const first = calls[0]
  const headline = first
    ? { text: first.text, pointer: first.pointer }
    : { text: `Your visit on ${visitDate(input.visitedAt)}`, ...(input.reason ? { reason: input.reason } : {}) }

  return {
    headline,
    calls,
    scan,
    tally,
    found,
    decided,
    empty,
    notesNotRead,
    questions,
    files,
    noted,
    gaps,
    footer: footer(input.petName),
    card: { headline: headline.text, callQuote: first ? first.text : null, tally },
  }
}
