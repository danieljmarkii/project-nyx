// Ask recalls a visit (CUL-3032, visit summary PR-11; docs/nyx-visit-summary-requirements.md §5,
// docs/nyx-ask-requirements.md §6.6).
//
// Ask may read a visit's STORED SUMMARY: its validated lines, their quotes and the visit's date.
// It never reads a note, a question or a file to tell the model about it. This module is the one
// place Ask touches visit summary data, so guards/visitReaders.test.ts can pin every column it
// names, and ask/index.ts stays clean of every vet table.
//
// WHAT THE MODEL MAY SEE, AND WHY EACH RULE IS STRUCTURAL (spec §5, I2, I8)
//   * `opinion` lines: NEVER. A vet's past opinion is never restated as the pet's state (I8), so
//     it never reaches the model at all. A word screen could not hold this; leaving the line out
//     of the tool result does.
//   * `found` and `decided` lines: only when they state nothing well, normal or absent
//     (ABSENCE_SCREEN). "Lungs sound good" is an exam line that states an absence (§5); a decided
//     line can carry one too ("no need to change her food, weight is good"). The screen errs
//     toward dropping: a dropped line is still on the visit's own summary, one tap away.
//   * `call` lines from the notes: always, whatever words they carry. Dropping one would lose a
//     warning (I4's direction).
//   * `question` lines: the owner's own question, always. The vet's noted ANSWER is never stored
//     in the summary (validate.ts questionLines) and so never reaches Ask.
//   * File lines: never. They are read from a picture, so they cannot be checked (§7.3), and Ask
//     does not re-hash a file's bytes. When the paperwork holds a call line, a fixed line drawn
//     by code says so and points at the summary: louder than silence, without quoting text Ask
//     cannot vouch for.
//
// THE MODEL NEVER WRITES A QUOTE. It is handed each line with an id and may only pick ids
// (`visit_line_ids`). The server renders the picked lines verbatim with the visit's date
// (buildVisitBlock), so a quote is never paraphrased and never loses its date. Numerals inside a
// quote are kept OUT of the answer's allowed-numeral set (visitNumeralSource), and
// restatesVisitLine refuses an answer whose own prose repeats a run of a line's words, so the
// model cannot restate a September line as December's fact in its own sentence.
//
// NEVER AN OUT OF DATE SUMMARY (§5). For the one visit asked about, the server re-reads that
// visit's notes, questions and linked file ids and asks the summary's OWN two questions, imported
// from summarize-visit (never copied, G5): `quotesGone` (words it quotes left their source) and
// `judgeStale` (something it read changed, or was linked since). The notes and questions text is
// read ONLY to hash and to search for the stored quotes; it never enters the model's context, a
// log or the response (the PM's go on CUL-3032's plan, option A). Either verdict means no quote,
// only a fixed line.
//
// FAIL CLOSED. Any failed or incomplete read returns `unavailable`: a fixed line, no quote.
//
// Blind spots, stated (C-38): a file whose BYTES were replaced under the same key is not detected
// here (summarize-visit's read action is the one place that re-hashes bytes); Ask quotes no file
// line, so the only thing that could ride on such a file is the paperwork call pointer, which errs
// loud. Visits are matched by the stored DATE (`visited_at` is a DATE, 001), so of two visits on one
// day the one first by id is read, and the other is named beside it as a later visit.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { fetchAll } from '../_shared/pull.ts'
import { judgeStale, type Manifest, quotesGone } from '../summarize-visit/freshness.ts'
import { type FileRow, sendable, sha256Hex } from '../summarize-visit/sources.ts'
import { FILE_REASSURANCE, parseQuestions, type QuestionRow, type StoredLine } from '../summarize-visit/validate.ts'

/** Phase 2's own flag (spec §9): an allowlist, missing means off. The phase 1 flag
 *  `visit_summary` must be on as well, so pulling phase 1 also pulls Ask's read. */
export const ASK_VISIT_FLAG = 'ask_visit_recall'

/** One visit per call; at most this many calls per question (§6.1 scoped retrieval). */
export const MAX_VISIT_CALLS_PER_MESSAGE = 2

/** At most this many quotes render under one answer. */
export const MAX_VISIT_QUOTES = 6

/** The words that make a found or decided line state wellness or an absence. FILE_REASSURANCE is
 *  the summary's own screen for paperwork (imported, so the two never drift apart); the second
 *  pattern adds the negations an exam line states an absence with. Errs toward dropping. */
const NEGATION = /\b(?:no|not|nothing|none|never|without|absent|absence|neg|denies|denied|n\/?a|nad|clear|cleared|unremarkable|good|great|perfect|happy|improv(?:ed|ing)|better|settled|resolved|normal|stable|ok|okay|fine|healthy|well|looks? (?:good|great|fine|well)|sounds? (?:good|great|fine|clear))\b/i

export function statesWellOrAbsence(quote: string): boolean {
  return FILE_REASSURANCE.test(quote) || NEGATION.test(quote)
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
  /** Only for status `summary`. */
  lines: AskVisitLine[]
  /** The summary's paperwork holds a call line Ask does not quote. */
  paperworkCall: boolean
  /** Fixed lines drawn by code, rendered for the owner whatever the model writes. */
  notes: string[]
}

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
  paperwork: (d: string) => `The paperwork from the visit on ${d} has a call instruction. Open the visit's summary to read it.`,
  noVisitThatDay: (d: string) => `There's no visit logged on ${d}.`,
  none: 'No vet visits are logged yet.',
  unavailable: "I couldn't check the visit summaries just now.",
} as const

export interface VisitListRow { id: string; visited_at: string }

/** Which visit a call is about: the one on `visitedOn` (the latest that day), else the latest
 *  visit that HAS a summary, else the latest visit. `visits` is newest first. */
export function pickVisit(
  visits: readonly VisitListRow[],
  summarized: ReadonlySet<string>,
  visitedOn: string | null,
): VisitListRow | null {
  if (visitedOn) return visits.find((v) => v.visited_at === visitedOn) ?? null
  return visits.find((v) => summarized.has(v.id)) ?? visits[0] ?? null
}

/** The later visits named beside the one asked about, so an older one is never read as the
 *  latest word (§5). Every later visit is named, not only those without a summary. */
export function laterVisitNotes(
  visits: readonly VisitListRow[],
  target: VisitListRow,
  summarized: ReadonlySet<string>,
  nowMs: number,
): string[] {
  const idx = visits.findIndex((v) => v.id === target.id)
  const later = visits.slice(0, Math.max(0, idx)).filter((v) => v.visited_at >= target.visited_at && v.id !== target.id)
  // Oldest first reads naturally ("a later visit on Nov 14", then "on Dec 2").
  return [...later].reverse().map((v) =>
    summarized.has(v.id) ? VISIT_COPY.laterWithSummary(visitLabel(v.visited_at, nowMs)) : VISIT_COPY.laterNoSummary(visitLabel(v.visited_at, nowMs)))
}

/** The stored lines the model may see, projected by the rules in the header. Pure. */
export function projectLines(stored: readonly StoredLine[], visitId: string): { lines: AskVisitLine[]; paperworkCall: boolean } {
  const lines: AskVisitLine[] = []
  let paperworkCall = false
  for (const l of stored) {
    if (!l || typeof l !== 'object' || typeof l.quote !== 'string') continue
    if (l.source === 'file') {
      if (l.kind === 'call') paperworkCall = true
      continue
    }
    if (l.kind === 'opinion') continue
    let kind: VisitLineKind
    if (l.source === 'question') {
      if (l.kind !== 'question' || typeof l.question_id !== 'string') continue
      kind = 'question'
    } else if (l.source === 'notes' && (l.kind === 'call' || l.kind === 'decided' || l.kind === 'found')) {
      kind = l.kind
    } else {
      continue
    }
    if ((kind === 'found' || kind === 'decided') && (statesWellOrAbsence(l.quote) || (l.label && statesWellOrAbsence(l.label)))) continue
    const pointer: VisitPointer = kind === 'question'
      ? { source: 'question', visit_id: visitId, question_id: l.question_id as string }
      : {
        source: 'notes',
        visit_id: visitId,
        ...(typeof l.start === 'number' ? { start: l.start } : {}),
        ...(typeof l.end === 'number' ? { end: l.end } : {}),
      }
    lines.push({ id: `L${lines.length + 1}`, kind, quote: l.quote, pointer })
  }
  // A call leads, as on the summary itself.
  lines.sort((a, b) => Number(b.kind === 'call') - Number(a.kind === 'call'))
  return { lines: lines.map((l, i) => ({ ...l, id: `L${i + 1}` })), paperworkCall }
}

/** What the model is handed: the result without the pointers (it never needs them) and with
 *  nothing else added. */
export function visitResultForModel(r: VisitRecallResult): Record<string, unknown> {
  return {
    kind: r.kind,
    status: r.status,
    visited_on: r.visitedLabel,
    lines: r.lines.map((l) => ({ id: l.id, kind: l.kind, quote: l.quote })),
    paperwork_call: r.paperworkCall,
    notes: r.notes,
  }
}

/** The part of a visit result whose numerals the answer may state: the date only. A number
 *  inside a quote ("10 days") is the visit's, never the answer's. */
export function visitNumeralSource(r: VisitRecallResult): Record<string, unknown> {
  return { visitedLabel: r.visitedLabel }
}

function words(text: string): string[] {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)
}

/** The run length that counts as restating a line. Four words is short enough to catch "weight
 *  down a little" and long enough that "at the visit on" (no line words) never trips it. */
export const RESTATE_RUN = 4

/** True when the answer's own prose repeats a run of RESTATE_RUN words from any visit line
 *  handed to the model (or the whole of a shorter line). The quote renders apart, dated; the
 *  prose may point at it, never say it. */
export function restatesVisitLine(text: string, results: readonly VisitRecallResult[]): boolean {
  const prose = ` ${words(text).join(' ')} `
  for (const r of results) {
    for (const l of r.lines) {
      const w = words(l.quote)
      if (w.length === 0) continue
      if (w.length < RESTATE_RUN) {
        if (prose.includes(` ${w.join(' ')} `)) return true
        continue
      }
      for (let i = 0; i + RESTATE_RUN <= w.length; i++) {
        if (prose.includes(` ${w.slice(i, i + RESTATE_RUN).join(' ')} `)) return true
      }
    }
  }
  return false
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
  /** The fixed lines of every visit read this turn, in order, deduplicated. */
  notes: string[]
}

/** Built by the server from the captured results and the ids the model picked. Fixed lines
 *  always render; quotes only for ids that exist in a `summary` result. Null when no visit was
 *  read. */
export function buildVisitBlock(results: readonly VisitRecallResult[], pickedIds: readonly unknown[]): VisitBlock | null {
  if (results.length === 0) return null
  const quotes: VisitQuote[] = []
  const seen = new Set<string>()
  // Ids are per call ("L1"), so a pick names the LAST call's line; an id prefixed with the
  // visit date ("2026-09-16:L1") names that visit's.
  for (const raw of pickedIds) {
    if (typeof raw !== 'string' || quotes.length >= MAX_VISIT_QUOTES) continue
    const [maybeDate, maybeId] = raw.includes(':') ? raw.split(':', 2) : [null, raw]
    const pool = [...results].reverse().filter((r) => r.status === 'summary' && (maybeDate === null || r.visitedOn === maybeDate))
    for (const r of pool) {
      const line = r.lines.find((l) => l.id === maybeId)
      if (!line) continue
      const key = `${r.visitId}:${line.id}`
      if (seen.has(key)) break
      seen.add(key)
      quotes.push({ visitedOn: r.visitedOn as string, visitedLabel: r.visitedLabel as string, kind: line.kind, quote: line.quote, pointer: line.pointer })
      break
    }
  }
  const notes = [...new Set(results.flatMap((r) => r.notes))]
  return { quotes, notes }
}

// ── The read (the caller's own client, RLS; never the service role) ─────────────────────

const UNAVAILABLE: VisitRecallResult = {
  kind: 'visit_summary', status: 'unavailable', visitId: null, visitedOn: null, visitedLabel: null,
  lines: [], paperworkCall: false, notes: [VISIT_COPY.unavailable],
}

function emptyResult(status: VisitStatus, notes: string[]): VisitRecallResult {
  return { kind: 'visit_summary', status, visitId: null, visitedOn: null, visitedLabel: null, lines: [], paperworkCall: false, notes }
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

/**
 * One visit's summary, as Ask may see it. `visitedOn` is the model's optional 'YYYY-MM-DD'.
 * Never throws: every failure is `unavailable`.
 */
export async function readVisitRecall(
  client: SupabaseClient,
  petId: string,
  visitedOnRaw: unknown,
  nowMs: number,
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
    const base = { kind: 'visit_summary' as const, visitId: target.id, visitedOn: target.visited_at, visitedLabel: label, paperworkCall: false }
    const later = laterVisitNotes(visits, target, summarized, nowMs)
    if (!summarized.has(target.id)) {
      return { ...base, status: 'no_summary', lines: [], notes: [VISIT_COPY.noSummary(label), ...later] }
    }

    const s = await client
      .from('vet_visit_summaries')
      .select('lines, manifest, updated_at')
      .eq('vet_visit_id', target.id)
      .eq('pet_id', petId)
      .maybeSingle()
    if (s.error) return UNAVAILABLE
    const row = s.data as { lines?: unknown; manifest?: unknown } | null
    // Removed between the two reads (a trigger fired): there is no summary now.
    if (!row) return { ...base, status: 'no_summary', lines: [], notes: [VISIT_COPY.noSummary(label), ...later] }
    const stored = (Array.isArray(row.lines) ? row.lines : []) as StoredLine[]
    const manifest = (row.manifest && typeof row.manifest === 'object' ? row.manifest : {}) as Manifest

    // The freshness reads: text for hashing and quote search only (header).
    // visit-read: anyContact — the one visit already picked above, whatever its channel
    const v = await client
      .from('vet_visits')
      .select('notes, questions')
      .eq('id', target.id)
      .eq('pet_id', petId)
      .is('deleted_at', null)
      .maybeSingle()
    if (v.error || !v.data) return UNAVAILABLE
    const visitText = v.data as { notes?: unknown; questions?: unknown }
    const bookingsPull = await fetchAll<{ id: string; questions: unknown; scheduled_at: string }>('vet_appointments', (r) => r.id, (from, to) =>
      client
        .from('vet_appointments')
        .select('id, questions, scheduled_at', { count: 'exact' })
        .eq('vet_visit_id', target.id)
        .eq('pet_id', petId)
        .is('deleted_at', null)
        .order('scheduled_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to))
    if (!bookingsPull.complete) return UNAVAILABLE
    const filesPull = await fetchAll<{ id: string; document_group_id: string; mime_type: string; created_at: string }>('vet_documents', (r) => r.id, (from, to) =>
      client
        .from('vet_documents')
        .select('id, document_group_id, mime_type, created_at', { count: 'exact' })
        .eq('vet_visit_id', target.id)
        .eq('pet_id', petId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to))
    if (!filesPull.complete) return UNAVAILABLE

    const notesText = typeof visitText.notes === 'string' && visitText.notes.length > 0 ? visitText.notes : null
    const q = assembleQuestions(bookingsPull.rows, visitText.questions)
    const outOfDate = { ...base, status: 'out_of_date' as const, lines: [], notes: [VISIT_COPY.outOfDate(label), ...later] }
    if (quotesGone(stored, { notes: notesText, questionFields: q.questionFields })) return outOfDate
    const linked = filesPull.rows.map((f) => ({ ...f, title: null, kind: '', storage_path: '', page_index: 0 }) as FileRow)
    const stale = judgeStale(manifest, {
      appointmentId: q.appointmentId,
      linked,
      hashes: { notes: await hashText(notesText ?? ''), questions: await hashText(JSON.stringify(q.questions)) },
    }, () => '', sendable)
    if (stale) return outOfDate

    const { lines, paperworkCall } = projectLines(stored, target.id)
    return {
      ...base,
      status: 'summary',
      lines,
      paperworkCall,
      notes: [...(paperworkCall ? [VISIT_COPY.paperwork(label)] : []), ...later],
    }
  } catch {
    return UNAVAILABLE
  }
}
