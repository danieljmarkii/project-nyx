// Ask recalls a visit (CUL-3032, visit summary PR-11; docs/nyx-visit-summary-requirements.md §5,
// docs/nyx-ask-requirements.md §6.6).
//
// Ask may read a visit's STORED SUMMARY: its validated lines, their quotes and the visit's date.
// This module is the one place Ask touches visit summary data, so guards/visitReaders.test.ts can
// pin every column it names, and ask/index.ts stays clean of every vet table.
//
// WHAT THE MODEL MAY SEE (spec §5, I2, I4, I8). The spec's own I2 says a word screen cannot hold
// the never-list by itself, so the screen here is one wall of several, and it errs toward DROPPING
// a line while code makes sure nothing it drops was a warning the owner loses:
//   * `opinion` lines: NEVER, structurally (I8).
//   * `found`, `decided` and `question` lines: only when they pass both screens below (wellness or
//     an absence, ABSENCE; an attributed judgement, ATTRIBUTION). Anything withheld is counted, and
//     a fixed line says some of the visit is not shown and where to read all of it (adversarial
//     pass 1, B2: a withheld "No appetite since Friday" must never look like the whole list). Every
//     stored line not projected counts, opinions and paperwork included (pass 2, B4).
//   * `call` lines: never dropped. One that passes the screens is a CALL QUOTE, rendered by code on
//     every answer that read its visit, first and uncapped, whatever the model picks (B3a). One
//     that carries a wellness word or a negated call ("Her weight is fine for now, but call us if
//     she loses more") is never quoted; a fixed line points at the summary instead, whether or not
//     I4's scan finds a call word in it (B4; pass 2, B3).
//   * I4's scan runs here too, on the visit's current notes and on the noted answers: a call
//     sentence the summary filed under another kind, or one this screen withheld, still produces
//     the fixed pointer (B3c). It runs on an out of date summary too, where nothing is quoted.
//   * File lines: never quoted (unchecked, and Ask does not re-hash a file's bytes). A file line
//     that is a call, or I4's scan pointer on paperwork (stored `kind: 'file'`), gives a fixed
//     line pointing at the summary (B3b).
//
// THE MODEL WRITES NOTHING THE OWNER READS BESIDE A VISIT (adversarial pass 2, B1). It picks
// ids (`visit_line_ids`); the server renders those lines word for word with the date, under a
// fixed line saying the visit cannot tell how the pet is doing now, and draws the headline itself
// (visitHeadline). The model's headline, detail, chips, component and provenance are dropped
// whenever a visit was read, so no paraphrase ("her weight is on target, going by the Sep 16
// visit") can reach the owner whatever words the screens miss. The safety lead and a photo read's
// line are code-drawn and stay.
//
// NEVER AN OUT OF DATE SUMMARY (§5). For the one visit asked about, the server re-reads that
// visit's notes, questions and linked file ids and asks the summary's OWN two questions, imported
// from summarize-visit (never copied, G5): `quotesGone` and `judgeStale`. The notes and questions
// text is read ONLY to hash, to search for the stored quotes and for I4's scan; it never enters
// the model's context, a log or the response (the PM's go on CUL-3032's plan, option A). Either
// verdict means no quote, only fixed lines.
//
// FAIL CLOSED, PER VISIT (CUL-3056). A failed or incomplete read of a visit gives that visit no
// quote, only a fixed line saying it could not be read; it never removes another visit's calls. A
// call with nothing readable on the day is `unavailable`, as a lone visit always was.
//
// Blind spots, stated (C-38): a file whose BYTES were replaced under the same key is not detected
// here (summarize-visit's read action is the one place that re-hashes bytes); Ask quotes no file
// line. Visits are matched by the stored DATE (`visited_at` is a DATE, 001), so every visit on the
// day is read and merged into one result under that date (CUL-3056); each line and pointer keeps
// its own visit id, and every other visit that day is still named beside it. A visit with no
// summary (on the day, or any later one) gets I4's scan of its notes and noted answers; a hit is a
// call line for the owner, a door to that visit's page (CUL-3082: there is no summary to open),
// and never the model's. The later ones are scanned up to MAX_LATER_SCAN, newest first (CUL-3083).
// A screen is words: a reassurance phrased in none of them reaches the
// model, which is why the prose may not restate a line and every quote carries the caveat.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { fetchAll } from '../_shared/pull.ts'
import { judgeStale, type Manifest, quotesGone } from '../summarize-visit/freshness.ts'
import { type FileRow, sendable, sha256Hex } from '../summarize-visit/sources.ts'
import { FILE_REASSURANCE, NEGATED_CALL, parseQuestions, type QuestionRow, type StoredLine } from '../summarize-visit/validate.ts'
import { scanCallConditions, type ScanMatch } from '../summarize-visit/scan.ts'

/** Phase 2's own flag (spec §9): an allowlist, missing means off. The phase 1 flag
 *  `visit_summary` must be on as well, so pulling phase 1 also pulls Ask's read. */
export const ASK_VISIT_FLAG = 'ask_visit_recall'

/** One visit per call; at most this many calls per question (§6.1 scoped retrieval). */
export const MAX_VISIT_CALLS_PER_MESSAGE = 2

/** At most this many quotes render under one answer. */
export const MAX_VISIT_QUOTES = 6

/** Wellness or an absence. FILE_REASSURANCE is the summary's own screen for paperwork (imported,
 *  so the two never drift apart); ABSENCE adds the negations and the softer wellness words an exam
 *  line states an absence with (adversarial pass 1, B1: afebrile, non-painful, within reference
 *  range, holding steady, unchanged, ideal, innocent, typical, mildly). Errs toward dropping. */
const ABSENCE = /(?:\b\w+n['’]t\b|\bnon-?[a-z]+|\b(?:no|not|nothing|none|never|without|absent|absence|neg|denies|denied|n\/?a|nad|clear|cleared|unremarkable|good|great|perfect|happy|bright|alert|responsive|comfortable|improv(?:ed|ing|ement)|better|settled|resolved|normal|stable|steady|unchanged|same|maintain(?:ed|ing|s)?|ideal|excellent|innocent|typical|adequate|expected|appropriate|acceptable|mild(?:ly)?|slight(?:ly)?|minor|only|just|benign|reassur\w*|ok|okay|fine|healthy|well|afebrile|grand|unconcerned|unworried|worr(?:y|ied|ying)|concern(?:ed|s)?|on target|on track|where (?:we|it|she|he|they|you)(?: \w+){0,3} (?:want|wants|wanted|should)|free of|back to|consistent with|senior|(?:with)?in (?:the )?(?:normal |reference |expected )?(?:range|limits)|in range|looks? (?:good|great|fine|well)|sounds? (?:good|great|fine|clear))\b)/i

/** A judgement attributed to someone (an opinion the summary filed under another kind). */
const ATTRIBUTION = /\b(?:said|says|thinks?|reckons?|thought|feels?|felt|believes?|suspects?|likely|unlikely|probably|possibly|maybe|might|could be|due to|because|age[- ]related|for (?:her|his|their) age|at (?:her|his|their) age|old age|from (?:her|his|their) age|(?:her|his|their) age)\b/i

/** A line may reach the model only when this is false. */
export function statesWellOrAbsence(quote: string): boolean {
  return FILE_REASSURANCE.test(quote) || ABSENCE.test(quote) || ATTRIBUTION.test(quote)
}

/** Once a visit is read, the answer's words are drawn by code (adversarial pass 2, B1): a word
 *  screen cannot hold a paraphrase ("Her weight is on target, going by the Sep 16 visit"), so the
 *  model writes nothing the owner reads beside a visit. Its picks choose the quotes; the safety
 *  lead, the quotes, the caveat and the fixed lines carry the rest. */
export function visitHeadline(results: readonly VisitRecallResult[], quoted: boolean, petName: string): string {
  const labels = [...new Set(results.filter((r) => r.status === 'summary').map((r) => r.visitedLabel).filter((l): l is string => !!l))]
  if (quoted && labels.length > 0) return `Here's what was written down at the visit on ${labels.join(' and the visit on ')}.`
  return `Here's what I can tell you about ${petName}'s vet visits.`
}

export type VisitLineKind = 'call' | 'decided' | 'found' | 'question'

export type VisitPointer =
  | { source: 'notes'; visit_id: string; start?: number; end?: number }
  | { source: 'question'; visit_id: string; question_id: string }

/** One line the model may see, by id. */
export interface AskVisitLine {
  id: string
  kind: VisitLineKind
  quote: string
  pointer: VisitPointer
}

export type VisitStatus = 'summary' | 'no_summary' | 'out_of_date' | 'no_visit' | 'none' | 'unavailable'

/** The tool result. `kind` names it for the captured-results machinery. */
export interface VisitRecallResult {
  kind: 'visit_summary'
  status: VisitStatus
  /** The visit asked about (null for `none`, `no_visit` and `unavailable`). */
  visitId: string | null
  /** 'YYYY-MM-DD', as stored. */
  visitedOn: string | null
  /** Owner-facing date, "Sep 16" or "Sep 16, 2025". */
  visitedLabel: string | null
  /** Call quotes, rendered by code on every answer that read this visit (status `summary`). */
  calls: AskVisitLine[]
  /** The lines the model may pick (status `summary`). */
  lines: AskVisitLine[]
  /** The summary's paperwork holds a call line Ask does not quote. */
  paperworkCall: boolean
  /** Fixed lines drawn by code, rendered for the owner whatever the model writes. */
  notes: string[]
  /** The call pointers (paperwork, notes, noted answers). The OWNER's only: they are worked out
   *  from words the owner may have left out of the summary, so they never reach the model
   *  (rls-privacy-reviewer pass 2). Rendered first in the block, each a door to its visit's
   *  summary (CUL-3064). */
  pointers?: VisitCallPointer[]
}

/** A call pointer: its fixed line, word for word, and the visit it opens. */
export interface VisitCallPointer {
  visit_id: string
  text: string
  /** 'visit' for a visit with no summary (CUL-3082): its line opens the visit's page, since there
   *  is no summary to open (CUL-3056). Absent means it opens the visit's summary. */
  opens?: 'visit'
}

/** A door on the wire: a fixed line, word for word, and the visit it opens. */
export interface VisitDoor {
  visit_id: string
  text: string
}

/** How many later visits with no summary get I4's scan, at least (CUL-3083, the PM's go of
 *  2026-12-10); a date is never split, so a tie on the last date scans the whole date.
 *  Each costs two reads; with no limit, a pet with many would push the answer past the function's
 *  time, and a timeout loses the whole answer, safety lead included. The newest are scanned: the
 *  latest word is the one most likely to still apply. Every later visit is still named. */
export const MAX_LATER_SCAN = 5

// ── Pure ────────────────────────────────────────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** "Sep 16", with the year when it is not this year. A DATE column needs no zone. */
export function visitLabel(visitedOn: string, nowMs: number): string {
  const m = DATE_RE.exec(visitedOn)
  if (!m) return visitedOn
  const month = MONTHS[Number(m[2]) - 1] ?? m[2]
  const base = `${month} ${Number(m[3])}`
  return Number(m[1]) === new Date(nowMs).getUTCFullYear() ? base : `${base}, ${m[1]}`
}

/** The fixed lines, in one place, so copy review reads them together. */
export const VISIT_COPY = {
  noSummary: (d: string) => `The visit on ${d} has no summary yet.`,
  outOfDate: (d: string) => `The notes for the visit on ${d} changed since its summary was written. The summary needs updating before I can quote it.`,
  laterNoSummary: (d: string) => `There's a later visit, on ${d}, with no summary yet.`,
  laterWithSummary: (d: string) => `There's a later visit, on ${d}.`,
  sameDayNoSummary: (d: string) => `There's another visit on ${d}, with no summary yet.`,
  sameDayWithSummary: (d: string) => `There's another visit on ${d}, with its own summary.`,
  paperwork: (d: string) => `The paperwork from the visit on ${d} has a call instruction. Open the visit's summary to read it.`,
  noSummaryNotesCall: (d: string) => `The notes from the visit on ${d} have a call instruction. Open the visit to read them.`,
  noSummaryAnswerCall: (d: string) => `An answer noted at the visit on ${d} has a call instruction. Open the visit to read it.`,
  // When the date holds more than one visit, the line names WHICH (adversarial pass 1, B2): beside
  // another Sep 16 visit's quoted call, a bare "the visit on Sep 16" reads as the one already shown.
  noSummaryNotesCallShared: (d: string) => `The notes from the visit on ${d} with no summary yet have a call instruction. Open that visit to read them.`,
  noSummaryAnswerCallShared: (d: string) => `An answer noted at the visit on ${d} with no summary yet has a call instruction. Open that visit to read it.`,
  // A visit that could not be read beside the one asked about never takes the rest down with it
  // (adversarial pass 1, B1): the readable visits' calls stay, and this says what was not checked.
  unreadSameDay: (d: string) => `I couldn't read one of the visits on ${d} just now.`,
  unreadLater: (d: string) => `I couldn't check the later visit on ${d} just now.`,
  // Past MAX_LATER_SCAN (CUL-3083): a fixed count, louder than silence, saying WHICH ones (the
  // earliest; the newest are scanned) so the owner knows which named visits to open.
  unscannedLater: (n: number) => n === 1
    ? "I didn't check the earliest later visit with no summary yet for a call instruction."
    : `I didn't check the ${n} earliest later visits with no summary yet for a call instruction.`,
  notesCall: (d: string) => `The notes from the visit on ${d} have a call instruction I can't show here. Open the visit's summary to read it.`,
  answerCall: (d: string) => `An answer noted at the visit on ${d} has a call instruction. Open the visit's summary to read it.`,
  withheld: (d: string) => `Some of what was written at the visit on ${d} isn't shown here. Open the visit's summary to read all of it.`,
  caveat: (d: string, pet: string) => `Written at the visit on ${d}. It can't tell how ${pet} is doing now.`,
  noVisitThatDay: (d: string) => `There's no visit logged on ${d}.`,
  none: 'No vet visits are logged yet.',
  unavailable: "I couldn't check the visit summaries just now.",
} as const

export interface VisitListRow { id: string; visited_at: string }

/** Which visit a call is about: the one on `visitedOn` (the first that day; readVisitRecall then
 *  reads every other visit that day too), else the latest visit that HAS a summary, else the latest
 *  visit. `visits` is newest first. */
export function pickVisit(
  visits: readonly VisitListRow[],
  summarized: ReadonlySet<string>,
  visitedOn: string | null,
): VisitListRow | null {
  if (visitedOn) return visits.find((v) => v.visited_at === visitedOn) ?? null
  return visits.find((v) => summarized.has(v.id)) ?? visits[0] ?? null
}

/** The other visits named beside the one asked about, so an older one is never read as the latest
 *  word (§5): every visit on the same day, then every later one, with or without a summary. */
export function laterVisitNotes(
  visits: readonly VisitListRow[],
  target: VisitListRow,
  summarized: ReadonlySet<string>,
  nowMs: number,
): string[] {
  // Another visit on the same day is named too, whichever of the two was picked (rls-privacy-
  // reviewer, CUL-3032 residual 2: a sibling with a summary must never be hidden behind "no summary").
  const sameDay = visits.filter((v) => v.id !== target.id && v.visited_at === target.visited_at)
  const later = visits.filter((v) => v.id !== target.id && v.visited_at > target.visited_at)
  const label = (v: VisitListRow) => visitLabel(v.visited_at, nowMs)
  return [
    ...sameDay.map((v) => summarized.has(v.id) ? VISIT_COPY.sameDayWithSummary(label(v)) : VISIT_COPY.sameDayNoSummary(label(v))),
    // Oldest first reads naturally ("a later visit on Nov 14", then "on Dec 2").
    ...[...later].reverse().map((v) => summarized.has(v.id) ? VISIT_COPY.laterWithSummary(label(v)) : VISIT_COPY.laterNoSummary(label(v))),
  ]
}

export interface Projected {
  calls: AskVisitLine[]
  lines: AskVisitLine[]
  paperworkCall: boolean
  /** Every stored line not projected (adversarial pass 2, B4): screened lines, opinions, file
   *  lines that are not calls, and any kind this module does not know. */
  withheld: number
  /** A notes call line was screened out of the quotes: its pointer is drawn whatever I4's scan
   *  finds ("Mild weight loss, recheck weight in 2 weeks" has no scan word; pass 2, B3). */
  screenedCall: boolean
}

/** The stored lines, projected by the rules in the header. `prefix` makes every id unique across
 *  the calls of one question ("v1.L1", "v2.L1"). Pure. */
export function projectLines(stored: readonly StoredLine[], visitId: string, prefix = 'v1'): Projected {
  const calls: AskVisitLine[] = []
  const lines: AskVisitLine[] = []
  let paperworkCall = false
  let withheld = 0
  let screenedCall = false
  const id = () => `${prefix}.L${calls.length + lines.length + 1}`
  for (const l of stored) {
    if (!l || typeof l !== 'object' || typeof l.quote !== 'string') continue
    if (l.source === 'file') {
      // A call read off the paperwork, or I4's scan pointer on it (stored as kind 'file').
      if (l.kind === 'call' || l.kind === 'file') paperworkCall = true
      else withheld++
      continue
    }
    if (l.kind === 'opinion') { withheld++; continue }
    if (l.source === 'notes' && l.kind === 'call') {
      // Never dropped; never quoted when it carries a wellness word or a negated call. I4's scan
      // (callPointers) then finds it uncovered and points at the summary.
      if (statesWellOrAbsence(l.quote) || NEGATED_CALL.test(l.quote)) { screenedCall = true; withheld++; continue }
      calls.push({ id: id(), kind: 'call', quote: l.quote, pointer: notesPointer(l, visitId) })
      continue
    }
    let kind: VisitLineKind
    let pointer: VisitPointer
    if (l.source === 'question' && l.kind === 'question' && typeof l.question_id === 'string') {
      kind = 'question'
      pointer = { source: 'question', visit_id: visitId, question_id: l.question_id }
    } else if (l.source === 'notes' && (l.kind === 'decided' || l.kind === 'found')) {
      kind = l.kind
      pointer = notesPointer(l, visitId)
    } else {
      withheld++
      continue
    }
    if (statesWellOrAbsence(l.quote) || (l.label && statesWellOrAbsence(l.label))) {
      withheld++
      continue
    }
    lines.push({ id: id(), kind, quote: l.quote, pointer })
  }
  return { calls, lines, paperworkCall, withheld, screenedCall }
}

function notesPointer(l: StoredLine, visitId: string): VisitPointer {
  return {
    source: 'notes',
    visit_id: visitId,
    ...(typeof l.start === 'number' ? { start: l.start } : {}),
    ...(typeof l.end === 'number' ? { end: l.end } : {}),
  }
}

/** I4's scan over the visit's current words. A match in the notes is covered only by a call QUOTE
 *  that renders and holds it; a match in a noted answer is never covered (answers are never
 *  quoted). Returns which pointers to draw. Pure. */
export function callPointers(
  notes: string | null,
  answers: readonly string[],
  calls: readonly AskVisitLine[],
): { notes: boolean; answers: boolean } {
  const text = notes ?? ''
  const spans = calls.map((c) => {
    const at = text.indexOf(c.quote)
    return at < 0 ? null : { start: at, end: at + c.quote.length }
  }).filter((x): x is { start: number; end: number } => x !== null)
  const uncovered = (m: ScanMatch) => !spans.some((s) => s.start <= m.start && m.end <= s.end)
  return {
    notes: scanCallConditions(text).some(uncovered),
    answers: answers.some((a) => scanCallConditions(a).length > 0),
  }
}

/** What the model is handed: the result without the pointers (it never needs them) and with
 *  nothing else added. */
export function visitResultForModel(r: VisitRecallResult): Record<string, unknown> {
  return {
    kind: r.kind,
    status: r.status,
    visited_on: r.visitedLabel,
    // Shown to the owner on every answer, whatever you pick.
    always_shown: r.calls.map((l) => ({ id: l.id, kind: l.kind, quote: l.quote })),
    lines: r.lines.map((l) => ({ id: l.id, kind: l.kind, quote: l.quote })),
    paperwork_call: r.paperworkCall,
    // The fixed lines, without the call pointers (they are the owner's only; see `pointers`).
    notes: r.notes,
  }
}

/** A quote as the owner sees it: verbatim, dated, with the pointer PR-12 opens. */
export interface VisitQuote {
  visitedOn: string
  visitedLabel: string
  kind: VisitLineKind
  quote: string
  pointer: VisitPointer
}

export interface VisitBlock {
  quotes: VisitQuote[]
  /** The fixed lines of every visit read this turn, in order, deduplicated. A call pointer's text
   *  stays here too, so an app without CUL-3064 still renders every call line as plain text. */
  notes: string[]
  /** Which of `notes` open a visit's summary (CUL-3064): each pointer's text is one of them. */
  pointers: VisitDoor[]
  /** Which of `notes` open a visit's page (CUL-3082): a call line from a visit with no summary.
   *  A field of its own, never a kind on `pointers`: an app that predates it ignores it and draws
   *  the line as plain text, where a kind it could not read would open a summary that is not there. */
  visit_doors: VisitDoor[]
}

/** Built by the server from the captured results and the ids the model picked. Every call quote
 *  of every summary read renders first and uncapped (B3a); then the picked lines, by exact id, up
 *  to MAX_VISIT_QUOTES; under them, for each visit quoted, the caveat that it cannot tell how the
 *  pet is doing now (B1); then the fixed lines. Null when no visit was read. */
export function buildVisitBlock(results: readonly VisitRecallResult[], pickedIds: readonly unknown[], petName: string): VisitBlock | null {
  if (results.length === 0) return null
  const quotes: VisitQuote[] = []
  const seen = new Set<string>()
  const add = (r: VisitRecallResult, line: AskVisitLine) => {
    // One visit read twice in a question renders each line once.
    // Keyed on the line's OWN visit: two visits merged under one day keep their own words.
    const key = `${line.pointer.visit_id}\u0000${line.quote}`
    if (seen.has(line.id) || seen.has(key)) return
    seen.add(line.id)
    seen.add(key)
    quotes.push({ visitedOn: r.visitedOn as string, visitedLabel: r.visitedLabel as string, kind: line.kind, quote: line.quote, pointer: line.pointer })
  }
  const summaries = results.filter((r) => r.status === 'summary')
  for (const r of summaries) for (const c of r.calls) add(r, c)
  let picked = 0
  for (const raw of pickedIds) {
    if (typeof raw !== 'string' || picked >= MAX_VISIT_QUOTES) continue
    for (const r of summaries) {
      const line = r.lines.find((l) => l.id === raw)
      if (line && !seen.has(line.id)) { add(r, line); picked++ }
    }
  }
  const caveats = [...new Set(quotes.map((q) => q.visitedLabel))]
    .map((d) => VISIT_COPY.caveat(d, petName))
  const calls: VisitCallPointer[] = []
  const seenPointer = new Set<string>()
  for (const p of results.flatMap((r) => r.pointers ?? [])) {
    const key = `${p.visit_id}\u0000${p.text}`
    if (seenPointer.has(key)) continue
    seenPointer.add(key)
    calls.push(p)
  }
  // Every call line leads the notes. A visit with a summary opens it; one with no summary opens
  // the visit's page (CUL-3082), in its own list (VisitBlock.visit_doors says why).
  const pointers = calls.filter((p) => p.opens !== 'visit').map((p) => ({ visit_id: p.visit_id, text: p.text }))
  const visit_doors = calls.filter((p) => p.opens === 'visit').map((p) => ({ visit_id: p.visit_id, text: p.text }))
  const notes = [...new Set([...calls.map((p) => p.text), ...caveats, ...results.flatMap((r) => r.notes)])]
  return { quotes, notes, pointers, visit_doors }
}

// ── The read (the caller's own client, RLS; never the service role) ─────────────────────

const UNAVAILABLE: VisitRecallResult = {
  kind: 'visit_summary', status: 'unavailable', visitId: null, visitedOn: null, visitedLabel: null,
  calls: [], lines: [], paperworkCall: false, notes: [VISIT_COPY.unavailable],
}

function emptyResult(status: VisitStatus, notes: string[]): VisitRecallResult {
  return { kind: 'visit_summary', status, visitId: null, visitedOn: null, visitedLabel: null, calls: [], lines: [], paperworkCall: false, notes }
}

async function hashText(text: string): Promise<string> {
  return `sha256:${await sha256Hex(new TextEncoder().encode(text))}`
}

/** Exactly what summarize-visit's readVisitText assembles: bookings by id, then the visit's own,
 *  first occurrence of an id kept, so the hash matches the write's. */
export function assembleQuestions(
  bookings: readonly { id: string; questions: unknown }[],
  visitQuestions: unknown,
): { questions: QuestionRow[]; questionFields: string[]; appointmentId: string | null } {
  const ordered = [...bookings].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const all = [...ordered.flatMap((r) => parseQuestions(r.questions)), ...parseQuestions(visitQuestions)]
  const seen = new Set<string>()
  const questionFields = [...ordered.map((r) => r.questions), visitQuestions].flatMap((raw) =>
    Array.isArray(raw)
      ? raw.flatMap((e) => {
        const r = e && typeof e === 'object' ? e as Record<string, unknown> : {}
        return [r.text, r.answer].filter((f): f is string => typeof f === 'string')
      })
      : [])
  return {
    questions: all.filter((q) => (seen.has(q.id) ? false : (seen.add(q.id), true))),
    questionFields,
    appointmentId: ordered[0]?.id ?? null,
  }
}

const DATE_PARAM = /^\d{4}-\d{2}-\d{2}$/

/** One visit's share of a call. A day can hold several visits (CUL-3056); each is read the same way
 *  and the parts merge into the one result the tool returns. */
interface VisitPart {
  status: 'summary' | 'no_summary' | 'out_of_date'
  calls: AskVisitLine[]
  lines: AskVisitLine[]
  paperworkCall: boolean
  /** Fixed lines the model may see too. */
  notes: string[]
  pointers: VisitCallPointer[]
}

/** A visit's current words, for hashing, quote search and I4's scan only (header). Null: the read
 *  failed or the visit is gone, which the caller turns into `unavailable`. */
interface VisitText {
  notesText: string | null
  answers: string[]
  questions: QuestionRow[]
  questionFields: string[]
  appointmentId: string | null
}

async function readVisitText(client: SupabaseClient, petId: string, visitId: string): Promise<VisitText | null> {
  // visit-read: anyContact — the visits already picked by date, whatever their channel; their words are hashed and scanned, never sent
  const v = await client
    .from('vet_visits')
    .select('notes, questions')
    .eq('id', visitId)
    .eq('pet_id', petId)
    .is('deleted_at', null)
    .maybeSingle()
  if (v.error || !v.data) return null
  const visitText = v.data as { notes?: unknown; questions?: unknown }
  const bookingsPull = await fetchAll<{ id: string; questions: unknown; scheduled_at: string }>('vet_appointments', (r) => r.id, (from, to) =>
    client
      .from('vet_appointments')
      .select('id, questions, scheduled_at', { count: 'exact' })
      .eq('vet_visit_id', visitId)
      .eq('pet_id', petId)
      .is('deleted_at', null)
      .order('scheduled_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to))
  if (!bookingsPull.complete) return null
  const q = assembleQuestions(bookingsPull.rows, visitText.questions)
  return {
    notesText: typeof visitText.notes === 'string' && visitText.notes.length > 0 ? visitText.notes : null,
    // I4 on the visit's current words, whatever the summary's state: answers are never quoted.
    answers: q.questions.map((x) => x.answer).filter((a): a is string => typeof a === 'string'),
    questions: q.questions,
    questionFields: q.questionFields,
    appointmentId: q.appointmentId,
  }
}

/** A visit with no summary (CUL-3056): I4's scan over its notes and noted answers. Nothing of it
 *  reaches the model; a hit is a call line for the owner. It opens the visit's page, not a summary:
 *  this visit has none (CUL-3082, `opens: 'visit'`). */
async function readUnsummarized(client: SupabaseClient, petId: string, visitId: string, label: string, shared: boolean): Promise<VisitPart | null> {
  const t = await readVisitText(client, petId, visitId)
  if (!t) return null
  const p = callPointers(t.notesText, t.answers, [])
  return {
    status: 'no_summary',
    calls: [],
    lines: [],
    paperworkCall: false,
    notes: [VISIT_COPY.noSummary(label)],
    pointers: [
      ...(p.notes ? [(shared ? VISIT_COPY.noSummaryNotesCallShared : VISIT_COPY.noSummaryNotesCall)(label)] : []),
      ...(p.answers ? [(shared ? VISIT_COPY.noSummaryAnswerCallShared : VISIT_COPY.noSummaryAnswerCall)(label)] : []),
    ].map((text) => ({ visit_id: visitId, text, opens: 'visit' as const })),
  }
}

/** A visit with a summary: the freshness test, the screens and I4, as the header states. */
async function readSummarized(client: SupabaseClient, petId: string, visitId: string, label: string, prefix: string, shared: boolean): Promise<VisitPart | null> {
  const s = await client
    .from('vet_visit_summaries')
    .select('lines, manifest')
    .eq('vet_visit_id', visitId)
    .eq('pet_id', petId)
    .maybeSingle()
  if (s.error) return null
  const row = s.data as { lines?: unknown; manifest?: unknown } | null
  // Removed between the two reads (a trigger fired): there is no summary now, so its words get
  // I4's scan like any visit without one.
  if (!row) return readUnsummarized(client, petId, visitId, label, shared)
  const stored = (Array.isArray(row.lines) ? row.lines : []) as StoredLine[]
  const manifest = (row.manifest && typeof row.manifest === 'object' ? row.manifest : {}) as Manifest

  // The freshness reads: text for hashing and quote search only (header).
  const t = await readVisitText(client, petId, visitId)
  if (!t) return null
  const filesPull = await fetchAll<{ id: string; document_group_id: string; mime_type: string; created_at: string }>('vet_documents', (r) => r.id, (from, to) =>
    client
      .from('vet_documents')
      .select('id, document_group_id, mime_type, created_at', { count: 'exact' })
      .eq('vet_visit_id', visitId)
      .eq('pet_id', petId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to))
  if (!filesPull.complete) return null

  const pointerNotes = (calls: readonly AskVisitLine[], paperworkCall: boolean, screenedCall = false): VisitCallPointer[] => {
    const p = callPointers(t.notesText, t.answers, calls)
    return [
      ...(paperworkCall ? [VISIT_COPY.paperwork(label)] : []),
      ...(p.notes || screenedCall ? [VISIT_COPY.notesCall(label)] : []),
      ...(p.answers ? [VISIT_COPY.answerCall(label)] : []),
    ].map((text) => ({ visit_id: visitId, text }))
  }
  const whole = projectLines(stored, visitId)
  const outOfDate = (): VisitPart => ({
    status: 'out_of_date',
    calls: [],
    lines: [],
    paperworkCall: whole.paperworkCall,
    notes: [VISIT_COPY.outOfDate(label)],
    // Nothing is quoted, so any stored call (clean or screened) is a pointer here.
    pointers: pointerNotes([], whole.paperworkCall, whole.screenedCall || whole.calls.length > 0),
  })
  if (quotesGone(stored, { notes: t.notesText, questionFields: t.questionFields })) return outOfDate()
  const linked = filesPull.rows.map((f) => ({ ...f, title: null, kind: '', storage_path: '', page_index: 0 }) as FileRow)
  const stale = judgeStale(manifest, {
    appointmentId: t.appointmentId,
    linked,
    hashes: { notes: await hashText(t.notesText ?? ''), questions: await hashText(JSON.stringify(t.questions)) },
  }, () => '', sendable)
  if (stale) return outOfDate()

  const p = projectLines(stored, visitId, prefix)
  return {
    status: 'summary',
    calls: p.calls,
    lines: p.lines,
    paperworkCall: p.paperworkCall,
    notes: p.withheld > 0 ? [VISIT_COPY.withheld(label)] : [],
    pointers: pointerNotes(p.calls, p.paperworkCall, p.screenedCall),
  }
}

/**
 * The visit asked about, as Ask may see it: every visit on its day (CUL-3056), merged into one
 * result. `visitedOn` is the model's optional 'YYYY-MM-DD'. Never throws: every failure, on any
 * visit read, is `unavailable`.
 */
export async function readVisitRecall(
  client: SupabaseClient,
  petId: string,
  visitedOnRaw: unknown,
  nowMs: number,
  /** This call's number in the question (1, 2): makes line ids unique across calls. */
  callIndex = 1,
): Promise<VisitRecallResult> {
  const visitedOn = typeof visitedOnRaw === 'string' && DATE_PARAM.test(visitedOnRaw) ? visitedOnRaw : null
  try {
    // Dates only: no clinic, vet, reason, notes or questions in this read.
    // visit-read: anyContact — a call's notes are summarized too, so any visit may be the one asked about
    const visitsPull = await fetchAll<VisitListRow>('vet_visits', (r) => r.id, (from, to) =>
      client
        .from('vet_visits')
        .select('id, visited_at', { count: 'exact' })
        .eq('pet_id', petId)
        .is('deleted_at', null)
        .order('visited_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to))
    if (!visitsPull.complete) return UNAVAILABLE
    const visits = visitsPull.rows
    if (visits.length === 0) return emptyResult('none', [VISIT_COPY.none])

    // Which visits have a summary: the key only.
    const presencePull = await fetchAll<{ vet_visit_id: string; created_at: string }>('vet_visit_summaries', (r) => r.vet_visit_id, (from, to) =>
      client
        .from('vet_visit_summaries')
        .select('vet_visit_id, created_at', { count: 'exact' })
        .eq('pet_id', petId)
        .order('created_at', { ascending: false })
        .order('vet_visit_id', { ascending: false })
        .range(from, to))
    if (!presencePull.complete) return UNAVAILABLE
    const live = new Set(visits.map((v) => v.id))
    const summarized = new Set(presencePull.rows.map((r) => r.vet_visit_id).filter((id) => live.has(id)))

    const target = pickVisit(visits, summarized, visitedOn)
    if (!target) return emptyResult('no_visit', [VISIT_COPY.noVisitThatDay(visitLabel(visitedOn ?? '', nowMs))])
    const label = visitLabel(target.visited_at, nowMs)

    // How many visits share each date: a call line names WHICH visit when its date holds more than one.
    const perDate = new Map<string, number>()
    for (const v of visits) perDate.set(v.visited_at, (perDate.get(v.visited_at) ?? 0) + 1)
    const shared = (v: VisitListRow) => (perDate.get(v.visited_at) ?? 0) > 1

    // Every visit on the day, the picked one first (CUL-3056: a same-day sibling is read, never
    // only named). Same date, same label; each line and pointer keeps its own visit id. Read in
    // parallel, so a busy day costs one round of reads, not one per visit.
    const day = [target, ...visits.filter((v) => v.id !== target.id && v.visited_at === target.visited_at)]
    const dayParts = await Promise.all(day.map((v, k) => {
      const prefix = k === 0 ? `v${callIndex}` : `v${callIndex}s${k}`
      // A throw (fetchAll on a query error, a malformed stored line) is that visit's failure only
      // (adversarial pass 2, B1).
      return (summarized.has(v.id)
        ? readSummarized(client, petId, v.id, label, prefix, shared(v))
        : readUnsummarized(client, petId, v.id, label, shared(v))).catch(() => null)
    }))
    // Fail closed per visit, never per day (adversarial pass 1, B1): one unread visit says so and
    // the others still render their calls. Only a day with nothing readable is `unavailable`, which
    // is what a lone visit always was.
    const parts = dayParts.filter((p): p is VisitPart => p !== null)
    if (parts.length === 0) return UNAVAILABLE
    const unreadDay = parts.length < dayParts.length

    // Every later visit with no summary gets I4's scan too (CUL-3056): named beside the one read,
    // its call instruction is drawn rather than hidden behind "no summary yet". Oldest first, the
    // order laterVisitNotes names them in. A later visit WITH a summary is named and readable by
    // its own call. One that cannot be read says so; it never blanks the visit asked about.
    // Only the newest MAX_LATER_SCAN are scanned (CUL-3083); the rest are counted in a fixed line.
    // `visits` is newest first, so the slice is the newest, then reversed to oldest first. The cut
    // never splits a date (adversarial pass 2): every visit on the last scanned date is scanned
    // too, so the unchecked ones are strictly earlier and "the earliest" names them, never a
    // scanned sibling with a door of its own.
    const laterAll = visits.filter((v) => v.visited_at > target.visited_at && !summarized.has(v.id))
    let cut = Math.min(MAX_LATER_SCAN, laterAll.length)
    while (cut < laterAll.length && laterAll[cut].visited_at === laterAll[cut - 1].visited_at) cut++
    const laterUnsummarized = laterAll.slice(0, cut).reverse()
    const unscanned = laterAll.length - laterUnsummarized.length
    const laterParts = await Promise.all(laterUnsummarized.map((v) =>
      readUnsummarized(client, petId, v.id, visitLabel(v.visited_at, nowMs), shared(v)).catch(() => null)))
    const laterPointers = laterParts.flatMap((p) => p?.pointers ?? [])
    const unreadLater = laterUnsummarized.filter((_, i) => laterParts[i] === null).map((v) => VISIT_COPY.unreadLater(visitLabel(v.visited_at, nowMs)))

    // The picked visit's own status leads when it was read; else the first visit that was.
    const first = dayParts[0] ?? parts[0]
    const status: VisitStatus = parts.some((p) => p.status === 'summary') ? 'summary' : first.status
    const pointers = [...parts.flatMap((p) => p.pointers), ...laterPointers]
    return {
      kind: 'visit_summary',
      status,
      visitId: target.id,
      visitedOn: target.visited_at,
      visitedLabel: label,
      calls: parts.flatMap((p) => p.calls),
      lines: parts.flatMap((p) => p.lines),
      paperworkCall: parts.some((p) => p.paperworkCall),
      notes: [...new Set([
        ...(unreadDay ? [VISIT_COPY.unreadSameDay(label)] : []),
        ...unreadLater,
        ...(unscanned > 0 ? [VISIT_COPY.unscannedLater(unscanned)] : []),
        // Every read visit's own fixed lines (withheld, out of date: adversarial pass 2, B2), except a
        // sibling's "no summary yet", which laterVisitNotes' same-day line already says.
        ...dayParts.flatMap((p, k) => (!p || (k > 0 && p.status === 'no_summary') ? [] : p.notes)),
        ...laterVisitNotes(visits, target, summarized, nowMs),
      ])],
      // A lone visit with no summary and no call words reads exactly as before.
      ...(pointers.length > 0 || status !== 'no_summary' ? { pointers } : {}),
    }
  } catch {
    return UNAVAILABLE
  }
}
