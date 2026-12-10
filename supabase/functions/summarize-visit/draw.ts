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
// CUL-3098 (PM ruling A on CUL-3052; round 6's E2): a `concern` line is the owner's own
// reason for the visit, quoted. It is drawn under "What you went in with" only when the
// notes were read and hold nothing found or decided (the `empty` predicate, the one place
// it is computed), and never anywhere else: not the headline, the tally, the gaps, the
// card, the calls or proposals. A worry is never a finding (clinical brief §B item 12), so
// beside anything noted found or decided it is not drawn at all. It may sit below a call:
// the call still leads, and an owner's "she hasn't eaten in two days" stays on the page.
//
// Pure: no I/O, no clock. The handler passes everything in.

import { scanCallConditions, uncoveredSentences } from './scan.ts'
import { sentenceStart } from './text.ts'
import { NEGATED_CALL, REDACTED, type StoredLine } from './validate.ts'
import { proposalsFor, type Proposal } from './proposals.ts'
import { type PdfInfo, PDF_PAGES_READ } from './pdf.ts'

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
  fromPdf: 'Read from a picture of the PDF. Check it against the paper.',
  gapEnd: "Worth a call to the clinic if you're not sure.",
  gapCall: 'When to call',
  // CUL-3050: the gap when I4 found call words that no call line covers. "When to call" under
  // Not written down would read as the opposite of the scan line drawn above it ("Your notes
  // mention 'give her a call'"). The words are there; a clear instruction is not. The gap stays
  // open and counted, so this line is never quieter than the one it replaces.
  gapCallMentioned: 'Clear words on when to call',
  gapRecheck: 'A date to come back',
  wordsRemoved: 'These words were removed.',
  // Written inline where paperwork's quote had a phone, a web address or an amount cut out (the PM's
  // rescreen, CUL-3087): the paper still has it, so the owner is sent back to it. Defined beside the
  // screen in validate.ts, which writes it.
  cutMarker: REDACTED,
  // CUL-3047 (PM ruling a, 2026-12-09). The server holds no text of its own for any file: a
  // photo's words and a PDF page's words both come from the model's transcription, so I4's
  // second reader on paperwork is only as good as the first. A sheet that tells the model to
  // leave its call line out, or a model that skips it, leaves no trace. So every paperwork
  // section carries this line, always, whatever the scan found: fixed text, never the model's.
  checkPaperForCall: 'Check this paper for when to call.',
} as const

/** Either wording of the "When to call" gap (CUL-3050): a check that a call closed the gap
 *  must refuse both, or a gap wrongly opened in the second wording reads as closed. */
export function isCallGap(item: string): boolean {
  return item === COPY.gapCall || item === COPY.gapCallMentioned
}

export function footer(petName: string): string {
  return `Written by AI from your notes, questions and files. It sorts what was written down and can't tell how ${petName} is doing.`
}

export function scanLine(words: string, where: 'notes' | 'answer'): string {
  return where === 'notes'
    ? `Your notes mention “${words}”. Check what they say about when to call.`
    : `Your noted answer mentions “${words}”. Check what it says about when to call.`
}

/** The attention section's copy of the paperwork line (CUL-3047 adversarial pass 1): a sheet
 *  whose call line the model left out leaves "When to call" otherwise empty, so each
 *  paperwork section's check also leads there, naming the paper and pointing at it. */
export function checkFileForCall(title: string, pdfCount = 1): string {
  // CUL-3081 (PM ruling C2, 2026-12-09): an entry holding two or more PDFs says how many, so an
  // owner who checks PDF 1 is not done. The line lands on the entry, whose Files in this entry
  // list (CUL-3075) shows each one. One PDF, or an entry whose files cannot be counted, reads
  // exactly as before.
  if (pdfCount === 2) return `Check both PDFs in ${title} for when to call.`
  if (pdfCount > 2) return `Check all ${pdfCount} PDFs in ${title} for when to call.`
  return `Check ${title} for when to call.`
}

export function fileMention(title: string, words: string, page?: number, label?: string): string {
  const name = label ? `${title}, ${label}` : title
  return typeof page === 'number'
    ? `${name} mentions “${words}” on page ${page}. Check what it says about when to call.`
    : `${name} mentions “${words}”. Check what it says about when to call.`
}

// ── A PDF's fixed lines (CUL-3029). Each names what the summary did not or could not read,
// so nothing about a PDF is silent: a page past 10, small print, a form box, a note. ──

export function fromPdfPage(page: number, label?: string): string {
  return `From ${label ? `${label}, page` : 'page'} ${page}. Read from a picture of the page, so check it against the paper.`
}
export function pdfPagesRead(read: number, count: number): string {
  return `Pages 1 to ${read} of ${count} were read.`
}
function pageList(pages: readonly number[]): string {
  if (pages.length === 1) return `Page ${pages[0]} has`
  return `Pages ${pages.slice(0, -1).join(', ')} and ${pages[pages.length - 1]} have`
}
export function pdfSmallPrint(pages: readonly number[]): string {
  return `${pageList(pages)} print too small to read with confidence. Check it against the paper.`
}
export function pdfSplit(pages: readonly number[]): string {
  return `${pages.length === 1 ? `Page ${pages[0]} was` : `${pageList(pages).replace(/ have$/, '')} were`} read in parts side by side, so a line across them may be cut. Check it against the paper.`
}
export function pdfUnscanned(pages: readonly number[]): string {
  return `${pages.length === 1 ? `Page ${pages[0]}` : pageList(pages).replace(/ have$/, '')} could not be checked for when to call. Check it against the paper.`
}
export function pdfFilledFields(n: number): string {
  return n === 1
    ? '1 filled-in box may hold more words than the page shows. Open the file to read it in full.'
    : `${n} filled-in boxes may hold more words than the page shows. Open the file to read them in full.`
}
export function pdfComments(n: number): string {
  return n === 1
    ? '1 note or comment in this file was not read. Open the file to see it.'
    : `${n} notes or comments in this file were not read. Open the file to see them.`
}
export function pdfAttachments(n: number): string {
  return n === 1 ? '1 file attached inside this one was not read.' : `${n} files attached inside this one were not read.`
}
/** A PDF read whose stored page facts cannot be read back (CUL-3073): which pages were read,
 *  and which carried a warning, is lost, so the whole file goes back to the paper. */
export const PDF_FACTS_LOST = 'Which pages of this PDF were read could not be shown. Check all of it against the paper.'
/** Its entry under "Not in what was read". The app appends "were not read." to every entry
 *  (SummaryView, PAGES_NOT_READ), so this names pages, not a sentence: which pages were read
 *  is lost, and only pages past the read cap can go unread in a PDF that was read. */
export function pdfFactsLostGap(title: string, label?: string): string {
  return `${label ? `${title}, ${label}` : title}, any pages past page ${PDF_PAGES_READ}`
}
export function pdfPagesLeftOut(title: string, read: number, count: number, label?: string): string {
  const name = label ? `${title}, ${label}` : title
  return read + 1 === count ? `${name}, page ${count}` : `${name}, pages ${read + 1} to ${count}`
}

/** Which PDF a line means when one paperwork entry holds more than one (CUL-3068): its
 *  order among the entry's PDFs, in the order the app pages through them (the server reads
 *  a group by page_index, created_at, id). One PDF in an entry carries no label. */
export function pdfLabel(n: number): string {
  return `PDF ${n}`
}

/** The fixed lines a paperwork section carries, in a fixed order. A photo's is the call
 *  line alone; a PDF's adds what its pictures could not carry. `label` names the PDF when
 *  its section holds more than one (CUL-3068): every line the PDF adds leads with it, so two
 *  PDFs' "Page 2 ..." stay two lines that each say which file, and stay distinct text
 *  (SummaryView keys notes by text). The check line is the section's, so it never does. */
export function fileLines(info: PdfInfo | undefined, label?: string, isPdf?: boolean): string[] {
  const out: string[] = []
  const own = (line: string) => out.push(label ? `${label}: ${line}` : line)
  // A PDF with no facts lost every page warning it had (CUL-3073): it leads its own PDF's
  // lines, as the unscanned line would, because a page never checked for when to call may be
  // among them. In a section a photo opened, it follows the section's check line.
  if (!info && isPdf) own(PDF_FACTS_LOST)
  // A page I4 never read leads: it is the one about when to call.
  if (info && info.unscannedPages.length > 0) own(pdfUnscanned(info.unscannedPages))
  // Unconditional (CUL-3047): no scan result, empty or full, can stand this line down,
  // because every scan of paperwork reads the model's own transcription.
  out.push(COPY.checkPaperForCall)
  if (!info) return out
  if (info.pagesRead < info.pageCount) own(pdfPagesRead(info.pagesRead, info.pageCount))
  if (info.smallPrintPages.length > 0) own(pdfSmallPrint(info.smallPrintPages))
  if (info.splitPages.length > 0) own(pdfSplit(info.splitPages))
  if (info.filledFields > 0) own(pdfFilledFields(info.filledFields))
  if (info.comments > 0) own(pdfComments(info.comments))
  if (info.attachments + info.embeddedFiles > 0) own(pdfAttachments(info.attachments + info.embeddedFiles))
  return out
}

/** Each PDF's label, by document id, for the entries that hold more than one. Counted over
 *  the files read AND the files left out, in their linked order, so a PDF the owner left out
 *  of an entry still holds its number and "PDF 2" is the second PDF the entry shows. */
function pdfLabels(read: readonly FileInfo[], leftOut: readonly FileInfo[]): Map<string, string> {
  const files = [...read, ...leftOut].map((f, i) => ({ f, at: f.position ?? i }))
    .sort((a, b) => a.at - b.at).map(({ f }) => f)
  const byGroup = new Map<string, FileInfo[]>()
  for (const f of files) if (f.pdf || f.isPdf) byGroup.set(f.group_id, [...(byGroup.get(f.group_id) ?? []), f])
  const out = new Map<string, string>()
  for (const pdfs of byGroup.values()) if (pdfs.length > 1) pdfs.forEach((f, i) => out.set(f.document_id, pdfLabel(i + 1)))
  return out
}

/** How many PDFs an entry's check line counts (CUL-3081), by group id. Over the same files the
 *  labels count, read and left out, so "both PDFs" is PDF 1 and PDF 2. An entry holding any file
 *  that is not a PDF is left out: the app shows a run of photo pages as one file, which the
 *  server cannot count, so that entry keeps the line that names it whole. */
function pdfCounts(read: readonly FileInfo[], leftOut: readonly FileInfo[]): Map<string, number> {
  const pdfs = new Map<string, Set<string>>()
  const mixed = new Set<string>()
  for (const f of [...read, ...leftOut]) {
    if (f.pdf || f.isPdf) pdfs.set(f.group_id, (pdfs.get(f.group_id) ?? new Set()).add(f.document_id))
    else mixed.add(f.group_id)
  }
  const out = new Map<string, number>()
  // Distinct ids: a file is counted once, so the count never claims a PDF the entry lacks.
  for (const [g, ids] of pdfs) if (!mixed.has(g)) out.set(g, ids.size)
  return out
}

export const GAP_ANY_MEDICINE = 'A medicine: its dose and how long it runs'

export function gapDose(label: string): string {
  return `${label}: the dose`
}
export function gapLength(label: string, phase: string | null): string {
  return phase ? `${label}: how long it runs after the first ${phase}` : `${label}: how long it runs`
}

// ── The slot shapes ───────────────────────────────────────────────────────────

// A dose is an amount GIVEN: a count of units, or a strength said per dose. A tablet's
// strength ("5 mg tabs") or a concentration ("1.5mg/ml") is not one (adversarial pass 1, B4).
// Not a supply ("14 tablets dispensed", "15 ml bottle") and not a strength ("5 mg pills",
// "5mg (tablets)") (adversarial pass 2, S2).
const DOSE_COUNT = /\b(?:\d+(?:[.,]\d+)?|half|quarter|one|two|three|four|½|¼|1\/2|1\/4)\s*(?:a\s+)?(?:tablets?|tabs?|pills?|capsules?|caps|drops?|gtt|pumps?|sprays?|ml|mls|cc|syringes?)\b(?!\s*(?:\/|dispensed|bottle|vial|supply|total|in (?:the|a) (?:bottle|vial|box)|qty|quantity|sent home|to go home))/i
const DOSE_STRENGTH = /\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|ug|g|iu|units?)\b(?!\s*(?:\/|per\s+ml|\(|tabs?\b|tablets?\b|caps?\b|capsules?\b|pills?\b|chews?\b|dispensed|bottle|supply))/i
const DURATION = /\b(\d+)\s*(?:d|days?|wks?|weeks?|mos?|months?)\b|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen)\s+(?:days?|weeks?|months?)\b/i
const COURSE_LENGTH = /\b(?:for|x|×)\s*(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen)\s*(?:d|days?|wks?|weeks?|mos?|months?)\b|\b\d+\s*(?:d|day|week)s?\s+(?:course|total|supply)\b/i
const PHASE = /\b(?:full strength|full dose|then|taper(?:ing)?|first|initially|after|until|half|halve|reduce|wean|step down|loading)\b/i
const RECHECK_WORD = /\b(?:re-?check|re-?visit|re-?exam(?:ine)?|follow[- ]?up|come (?:back|in)|bring (?:her|him|them|it) (?:back|in)|see (?:her|him|them) (?:again|back))\b/i
const RECHECK_WHEN = /\b(?:in|after|within)\s+(?:\d+|a|one|two|three|four|six|a couple of)\s*(?:d|days?|wks?|weeks?|mos?|months?)\b|\bon\s+(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b|\bnext (?:week|month)\b/i
const NEGATION = /\b(?:no|not|don'?t|doesn'?t|didn'?t|won'?t|never|needn'?t|no need|stop|stopped)\b/i
const CONDITIONAL = /\b(?:if|unless|sooner|in case)\b/i
// Not a visit: a phone call with results, an errand at the desk (pass 2, S2).
const NOT_A_VISIT = /\b(?:follow[- ]?up|check[- ]?in) (?:call|phone|email|text|message)\b|\b(?:call|email|text) (?:with|about) (?:the )?results\b|\bpick(?:ing)?[- ]?up\b|\bdrop(?:ping)?[- ]?off\b|\bresults\b/i
// Words that name a treatment without naming the drug, for the generic medicine gap.
const TREATMENT_WORDS = /\b(?:steroids?|antibiotics?|anti-?nausea|antiemetics?|painkillers?|pain (?:meds?|relief|medication)|meds?|medications?|medicines?|drops|ointment|cream|injections?|shots?|pills?|tablets?|capsules?|chews?|liquid)\b/i
const DOSING_WORDS = /\b(?:once|twice|daily|a day|per day|bid|sid|tid|q\d+h|every \d+ hours|mg|ml|drops?|tablets?|tabs?|pills?|capsules?|injection|dose|dosing)\b/i

/** The clause of `quote` that names `label` and runs on after it: the text from the label
 *  to the next clause break, so another medicine's words on the same line never fill this
 *  one's slot. */
function clauseAfter(quote: string, label: string): string {
  const at = quote.toLowerCase().indexOf(label.toLowerCase())
  if (at < 0) return ''
  const rest = quote.slice(at + label.length)
  const stop = rest.search(/[.;\n]|\b(?:and|but|plus|also|while)\b/i)
  return label + (stop === -1 ? rest : rest.slice(0, stop))
}

/** The whole clause around `label`, from the previous clause break: for a negation written
 *  before the name ("No Metacam for 5 days"). */
function clauseAround(quote: string, label: string): string {
  const at = quote.toLowerCase().indexOf(label.toLowerCase())
  if (at < 0) return ''
  const before = quote.slice(0, at)
  const breaks = [...before.matchAll(/[.;\n]|\b(?:and|but|plus|also|while)\b/gi)]
  const from = breaks.length ? (breaks[breaks.length - 1].index ?? 0) + breaks[breaks.length - 1][0].length : 0
  return before.slice(from) + clauseAfter(quote, label)
}

export function fillsDose(quote: string, label?: string): boolean {
  const q = label ? clauseAfter(quote, label) : quote
  return DOSE_COUNT.test(q) || DOSE_STRENGTH.test(q)
}
/** A whole-course length: "for N days" after the medicine's name, in its own clause, with no
 *  phase word, no negation and no recheck in that clause. */
export function fillsLength(quote: string, label?: string): boolean {
  const q = label ? clauseAfter(quote, label) : quote
  const around = label ? clauseAround(quote, label) : quote
  return COURSE_LENGTH.test(q) && !PHASE.test(q) && !NEGATION.test(around) && !RECHECK_WORD.test(q) && !PHASE.test(quote)
}
/** The duration words of a stated phase ("10d" in "10d full strength"), or null. */
export function phaseOf(quote: string): string | null {
  if (!PHASE.test(quote)) return null
  const m = quote.match(DURATION)
  return m ? m[0] : null
}
/** A come-back with a time, never negated and never conditional ("come back in 2 weeks if
 *  still itchy" is a call condition, not a booked recheck). */
export function fillsRecheck(quote: string): boolean {
  return RECHECK_WORD.test(quote) && RECHECK_WHEN.test(quote) && !NEGATION.test(quote) && !CONDITIONAL.test(quote) && !NOT_A_VISIT.test(quote)
}

/** A call line the model labelled `call` may lead the summary and close the "When to call"
 *  gap, unless it only stands a call down, or it is an opinion with no call shape at all.
 *  The gate DEMOTES; it never needs a pattern match to admit a line, because the scan's
 *  list is a floor, not the definition of a call (adversarial pass 2, R1). */
export function isCallInstruction(quote: string): boolean {
  const shaped = scanCallConditions(quote).length > 0
  if (NEGATED_CALL.test(quote)) {
    // "Don't need to wait for the recheck: go to the ER if she collapses" still asks for a
    // call: the stand-down clause is set aside and the rest is read again.
    const rest = quote.replace(/[^,;:.\n]*\b(?:no need|don'?t need|do not need|doesn'?t need|does not need|needn'?t|not necessary|not needed|unnecessary)\b[^,;:.\n]*/gi, ' ')
    return scanCallConditions(rest).length > 0
  }
  if (!shaped && ATTRIBUTED_OPINION.test(quote)) return false
  return true
}

// An opinion the owner noted the vet holding ("the vet wasn't worried", "she was happy with
// her weight"). Ordinary clinical words ("good", "normal") are NOT this: "if the ear doesn't
// look good in a week, call us" is a condition and is never trimmed (pass 2, R2).
const ATTRIBUTED_OPINION = /\b(?:wasn'?t|was not|isn'?t|is not|not|never|was|is|seemed|seems|sounded)\s+(?:very |too |overly |at all |that |super |really )*(?:worried|concerned|bothered|alarmed|happy|pleased|reassured|comfortable)\b|\b(?:no|not much|little) (?:concern|worry)\b|\bhappy with\b|\bpleased with\b/i

/** Where the headline starts inside a call line's text: at the sentence that holds the first
 *  call shape (S4: "Healthy cat. Call if she stops eating."), and past a clause of attributed
 *  opinion before it ("wasn't worried about the murmur, but call if…") (I8). A clause that
 *  opens with if, when or unless is the condition and is always kept. */
function headlineSpan(text: string): { start: number; end: number } {
  const m = scanCallConditions(text)[0]
  if (!m) return { start: 0, end: text.length }
  let start = sentenceStart(text, m.start)
  const before = text.slice(start, m.start)
  if (ATTRIBUTED_OPINION.test(before)) {
    const cut = Math.max(before.lastIndexOf(','), before.lastIndexOf(';'), before.lastIndexOf(':'), before.lastIndexOf('—'), before.lastIndexOf(' - '))
    if (cut >= 0) {
      const tail = before.slice(cut + 1)
      // Keep the clause that holds the condition: walk back while the kept part opens with
      // a condition word that the cut would have split from its call.
      if (!ATTRIBUTED_OPINION.test(tail)) start += cut + 1
    }
  }
  while (start < text.length && /\s/.test(text[start])) start++
  return { start, end: text.length }
}

// ── Inputs and outputs ────────────────────────────────────────────────────────

export interface LiveQuestion { id: string; text: string; answer: string | null }
export interface FileInfo {
  document_id: string
  group_id: string
  title: string
  /** A PDF, whether or not its facts were read (CUL-3068): one whose stored facts are
   *  malformed still holds its place in the count, so "PDF 2" never shifts onto the next. */
  isPdf?: true
  /** Its place among every file linked to the visit, read or left out, in the server read's
   *  order (CUL-3068 adversarial pass 2): "PDF n" counts what the owner sees in the entry. */
  position?: number
  pdf?: PdfInfo
}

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
  /** `notes` are the section's fixed lines (fileLines): the call line every paperwork section
   *  carries, and what a PDF's pictures could not carry. */
  files: { group_id: string; title: string; lines: DrawnLine[]; notes: string[] }[]
  noted: DrawnLine[]
  /** The owner's own reasons for the visit (CUL-3098), drawn only when `empty` is set. */
  wentInWith: DrawnLine[]
  /** `leftOut`: files not read. `pagesNotRead`: a long PDF's pages past 10, "History, pages 11 to 40". */
  gaps: { heading: string; items: string[]; leftOut: string[]; pagesNotRead: string[]; end: string } | null
  footer: string
  /** What the visit page's card may show. Never an opinion (I8). */
  card: { headline: string; callQuote: string | null; tally: DrawnSummary['tally'] }
  /** Phase 3 (Visit summary PR-15, spec §6): medicines the owner may save, by name only, each
   *  with the decided line it came from. proposals.ts holds every rule; empty is the default. */
  proposals: Proposal[]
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

function drawn(
  line: StoredLine, notes: string | null, pdfIds: ReadonlySet<string> = new Set(),
  labelOf: ReadonlyMap<string, string> = new Map(),
): DrawnLine {
  if (line.source === 'notes') {
    const pointer = notesPointer(line, notes)
    return { text: line.quote, pointer, ...(pointer.source === 'notes' && pointer.removed ? { note: COPY.wordsRemoved } : {}), ...(line.label ? { label: line.label } : {}) }
  }
  if (line.source === 'file') {
    const paged = typeof line.page === 'number'
    // In an entry holding more than one PDF the note names which (CUL-3081), so a line from
    // PDF 2 never reads as PDF 1's to an owner who comes back to it.
    const label = line.document_id ? labelOf.get(line.document_id) : undefined
    return {
      text: line.quote,
      pointer: { source: 'file', document_id: line.document_id!, ...(paged ? { page: line.page } : {}) },
      // Every line from a PDF names its page (§4.4); a photo's says it was read from a photo.
      // A PDF line with no page (a call line kept although its page was not given) says PDF.
      ...(paged
        ? { note: fromPdfPage(line.page!, label) }
        : line.document_id && pdfIds.has(line.document_id)
        ? { note: label ? `${label}: ${COPY.fromPdf}` : COPY.fromPdf }
        : line.unchecked ? { note: COPY.fromPhoto } : {}),
    }
  }
  return { text: line.quote, pointer: { source: 'question', question_id: line.question_id! } }
}

export function drawSummary(input: DrawInput): DrawnSummary {
  const notes = input.notes
  const lines = input.lines

  const callLines = lines.filter((l) => l.kind === 'call')
  const instructions = callLines.filter((l) => isCallInstruction(l.quote))
  const notesCalls = callLines.filter((l) => l.source === 'notes')
  const fileCalls = callLines.filter((l) => l.source === 'file')
  const pdfIds = new Set(input.filesRead.filter((f) => f.pdf || f.isPdf).map((f) => f.document_id))
  const labelOf = pdfLabels(input.filesRead, input.filesLeftOut)
  const calls = [...notesCalls, ...fileCalls].map((l) => drawn(l, notes, pdfIds, labelOf))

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
  // A call shape on the paper that is not a call line of its own: a fixed line names the
  // paper and points at it (B1). Never a headline, never closing a gap.
  const titleOf = new Map(input.filesRead.map((f) => [f.document_id, f.title]))
  for (const l of lines) {
    if (l.source === 'file' && l.kind === 'file' && l.document_id) {
      scan.push({
        text: fileMention(titleOf.get(l.document_id) ?? 'This file', l.quote, l.page, labelOf.get(l.document_id)),
        pointer: { source: 'file', document_id: l.document_id, ...(typeof l.page === 'number' ? { page: l.page } : {}) },
      })
    }
  }

  const scanMatched = scan.length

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
  const countOf = pdfCounts(input.filesRead, input.filesLeftOut)
  for (const f of input.filesRead) {
    const section = files.find((s) => s.group_id === f.group_id)
    // Every file in a group adds its lines, so a PDF grouped after a photo keeps its pages'
    // lines (adversarial pass 1, finding 2). A PDF's own lines carry its label when the group
    // holds more than one, so the dedupe below only ever merges the shared check line.
    if (section) {
      for (const n of fileLines(f.pdf, labelOf.get(f.document_id), f.isPdf)) if (!section.notes.includes(n)) section.notes.push(n)
      continue
    }
    files.push({ group_id: f.group_id, title: f.title, lines: [], notes: fileLines(f.pdf, labelOf.get(f.document_id), f.isPdf) })
    // ...and leads the attention section too, louder than the section's own muted note.
    // Its pointer names no page, so it opens the entry, not a viewer on this one file.
    scan.push({ text: checkFileForCall(f.title, countOf.get(f.group_id)), pointer: { source: 'file', document_id: f.document_id } })
  }
  for (const l of lines) {
    if (l.source !== 'file' || l.kind === 'call' || l.kind === 'file') continue
    const f = l.document_id ? groupOf.get(l.document_id) : undefined
    const section = f ? files.find((s) => s.group_id === f.group_id) : undefined
    if (section) section.lines.push(drawn(l, notes, pdfIds, labelOf))
  }

  // The gaps. Only notes lines fill or open a medicine slot; a file line never does.
  const items: string[] = []
  // A scan match is a scan line of the notes, of a noted answer, or of a paperwork mention,
  // counted before the always-on "Check <file> for when to call" lines are added below, which
  // stand whatever the scan found and so never mean call words were seen.
  if (instructions.length === 0) items.push(scanMatched > 0 ? COPY.gapCallMentioned : COPY.gapCall)
  // A concern line never opens or fills a gap, even one stored with a label (CUL-3098): the
  // validator keeps none, and this holds if a later writer forgets.
  const notesLines = lines.filter((l) => l.source === 'notes' && l.kind !== 'concern')
  if (!notesLines.some((l) => (l.kind === 'decided' || l.kind === 'call') && fillsRecheck(l.quote))) items.push(COPY.gapRecheck)
  const medicines = new Map<string, string>()
  for (const l of notesLines) {
    if (l.label && !medicines.has(l.label.toLowerCase())) medicines.set(l.label.toLowerCase(), l.label)
  }
  for (const [key, label] of medicines) {
    const about = notesLines.filter((l) => l.label && l.label.toLowerCase() === key)
    if (!about.some((l) => fillsDose(l.quote, l.label))) items.push(gapDose(label))
    if (!about.some((l) => fillsLength(l.quote, l.label))) {
      const phase = about.map((l) => phaseOf(l.quote)).find((p): p is string => p !== null) ?? null
      items.push(gapLength(label, phase))
    }
  }
  // A line that reads like dosing but names no medicine the model labelled: the slots
  // cannot be tied to a name, so one fixed gap stands for them (adversarial pass 1, B8b).
  const named = [...medicines.values()].map((n) => n.toLowerCase())
  if (notesLines.some((l) => l.kind === 'decided' && !l.label &&
      (DOSING_WORDS.test(l.quote) || TREATMENT_WORDS.test(l.quote)) &&
      !named.some((n) => l.quote.toLowerCase().includes(n)))) {
    items.push(GAP_ANY_MEDICINE)
  }
  // Not in what was read: every file not read, and the pages past 10 of every PDF that was
  // (§4.2 item 7: "names it whenever a file was left out or a PDF was cut at page 10").
  const leftOutTitles = input.filesLeftOut.map((f) => f.title)
  const pagesNotRead = input.filesRead.filter((f) => f.pdf && f.pdf.pagesRead < f.pdf.pageCount)
    .map((f) => pdfPagesLeftOut(f.title, f.pdf!.pagesRead, f.pdf!.pageCount, labelOf.get(f.document_id)))
  // A PDF read whose facts are lost may have been cut at page 10, so its gap stays open (CUL-3073).
  for (const f of input.filesRead) if (f.isPdf && !f.pdf) pagesNotRead.push(pdfFactsLostGap(f.title, labelOf.get(f.document_id)))
  const partial = leftOutTitles.length > 0 || pagesNotRead.length > 0 || !input.notesRead || !input.questionsRead
  const gaps = items.length > 0 || leftOutTitles.length > 0 || pagesNotRead.length > 0
    ? { heading: partial ? COPY.gapsPartial : COPY.gaps, items, leftOut: leftOutTitles, pagesNotRead, end: COPY.gapEnd }
    : null

  const empty = input.notesRead && found.length === 0 && decided.length === 0 ? COPY.empty : null
  const wentInWith = empty
    ? lines.filter((l) => l.kind === 'concern' && l.source === 'notes').map((l) => drawn(l, notes))
    : []
  const notesNotRead = input.notesRead ? null : COPY.notesNotRead

  const tally: DrawnSummary['tally'] = []
  if (found.length) tally.push({ key: 'found', count: found.length })
  if (decided.length) tally.push({ key: 'decided', count: decided.length })
  if (questions.length) tally.push({ key: 'questions', count: questions.length })
  if (items.length) tally.push({ key: 'not_written_down', count: items.length })

  const firstLine = [...notesCalls, ...fileCalls].find((l) => isCallInstruction(l.quote))
  const first = firstLine ? drawn(firstLine, notes, pdfIds, labelOf) : undefined
  let headline: DrawnSummary['headline']
  if (first) {
    const span = headlineSpan(first.text)
    const text = first.text.slice(span.start, span.end)
    const pointer: Pointer = first.pointer.source === 'notes' && !first.pointer.removed
      ? { source: 'notes', start: first.pointer.start + span.start, end: first.pointer.start + span.end }
      : first.pointer
    headline = { text, pointer }
  } else {
    headline = { text: `Your visit on ${visitDate(input.visitedAt)}`, ...(input.reason ? { reason: input.reason } : {}) }
  }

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
    wentInWith,
    gaps,
    footer: footer(input.petName),
    card: { headline: headline.text, callQuote: first ? headline.text : null, tally },
    proposals: proposalsFor(decided, notes, input.notesRead),
  }
}
