// The phone's half of the visit summary (CUL-3026; spec docs/nyx-visit-summary-requirements.md
// §4.1, §4.2, §4.5, §7.4; the PR-06 build rules on CUL-3025).
//
// THE SUMMARY IS FETCHED, NEVER MIRRORED (§7.4). `summarize-visit` draws it from the stored row
// and the visit as it is now; nothing here writes it to SQLite or AsyncStorage, so an owner
// offline sees the offline state, never an old copy.
//
// THE ONE CLIENT OF `summarize-visit`. `callSummarizeVisit` is the only `functions.invoke` of
// it, and the decoder below is the only reader of its body: a reason code becomes a state the
// screens draw, and anything the decoder does not recognise is a failure, never "no summary"
// (build rule 8: an unknown result is never treated as none).
//
// THE SEND SET IS THE TICK SET. Every row the sheet draws ticked is sent, and nothing else
// (the PM's reaction to round 6: a file that cannot be sent is drawn unticked, with its
// reason). `sendSetOf` builds the request AND the sheet's foot (build rule 2) from one value,
// so the line under the ticks can never name a file the request leaves out.
//
// A QUOTE IS FOUND AGAIN BY ITS WORDS (build rule 1). A stored offset into notes that have
// since been edited points at the wrong words; `findQuoteSpan` searches for the verbatim text
// and treats "not found" as removed (§7.4).
//
// FILE LINES GO THROUGH ONE SEAM (build rule 11). `fileSourceHref` is the only place a file
// pointer becomes a route. PR-08b replaces its body with the PDF page view when ruling O1 lands.

import { supabase } from './supabase';
import { getDb } from './db';

// ── The drawn summary, as the server sends it (draw.ts's DrawnSummary) ─────────

export type SummaryPointer =
  | { source: 'notes'; start: number; end: number; removed?: true }
  | { source: 'question'; question_id: string }
  | { source: 'file'; document_id: string; page?: number };

export interface SummaryLine { text: string; pointer: SummaryPointer; note?: string; label?: string }
export interface SummaryFixedLine { text: string; pointer?: SummaryPointer }
export type TallyKey = 'found' | 'decided' | 'questions' | 'not_written_down';

export interface DrawnSummary {
  headline: { text: string; pointer?: SummaryPointer; reason?: string };
  calls: SummaryLine[];
  scan: SummaryFixedLine[];
  tally: { key: TallyKey; count: number }[];
  found: SummaryLine[];
  decided: SummaryLine[];
  empty: string | null;
  notesNotRead: string | null;
  questions: { question_id: string; text: string; answer: string; pointer: SummaryPointer }[];
  files: { group_id: string; title: string; lines: SummaryLine[] }[];
  noted: SummaryLine[];
  gaps: { heading: string; items: string[]; leftOut: string[]; end: string } | null;
  footer: string;
  card: { headline: string; callQuote: string | null; tally: { key: TallyKey; count: number }[] };
  /** PR-07 adds the server's out of date verdict. Absent until then, and the card draws none. */
  stale?: { kind: 'file'; title: string } | { kind: 'notes' };
}

/** What a drawn line hands its source screen (R4). */
export interface OpenedLine {
  heading: string;
  text: string;
  pointer: SummaryPointer;
  /** The words to mark, when the line's text is not itself the quote (a scan line). */
  words?: string;
}

/** Every reason code the function can return (index.ts, gate.ts). */
export type SummaryRefusal =
  | 'flag_off'
  | 'not_found'
  | 'consent_needed'
  | 'not_entitled'
  | 'cap_reached'
  | 'cap_unknown'
  | 'source_gone'
  | 'file_limit'
  | 'file_unsupported'
  | 'file_unreadable'
  | 'model_failed'
  | 'write_refused'
  | 'bad_request'
  | 'failed';

const REFUSALS: ReadonlySet<string> = new Set<SummaryRefusal>([
  'flag_off', 'not_found', 'consent_needed', 'not_entitled', 'cap_reached', 'cap_unknown',
  'source_gone', 'file_limit', 'file_unsupported', 'file_unreadable', 'model_failed',
  'write_refused', 'bad_request', 'failed',
]);

export type SummaryResult =
  | { kind: 'summary'; summary: DrawnSummary }
  | { kind: 'none' }
  | { kind: 'refused'; reason: SummaryRefusal }
  | { kind: 'failed' };

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isPointer(v: unknown): v is SummaryPointer {
  if (!isObj(v)) return false;
  if (v.source === 'notes') return typeof v.start === 'number' && typeof v.end === 'number';
  if (v.source === 'question') return typeof v.question_id === 'string';
  if (v.source === 'file') return typeof v.document_id === 'string';
  return false;
}

function isLine(v: unknown): v is SummaryLine {
  return isObj(v) && typeof v.text === 'string' && isPointer(v.pointer);
}

function lines(v: unknown): SummaryLine[] | null {
  return Array.isArray(v) && v.every(isLine) ? (v as SummaryLine[]) : null;
}

/** The body's shape, checked whole. A summary missing any part is a failure, never drawn in part. */
export function decodeSummary(v: unknown): DrawnSummary | null {
  if (!isObj(v) || !isObj(v.headline) || typeof v.headline.text !== 'string') return null;
  const calls = lines(v.calls);
  const found = lines(v.found);
  const decided = lines(v.decided);
  const noted = lines(v.noted);
  if (!calls || !found || !decided || !noted) return null;
  if (!Array.isArray(v.scan) || !v.scan.every((s) => isObj(s) && typeof s.text === 'string')) return null;
  if (!Array.isArray(v.tally) || !v.tally.every((t) => isObj(t) && typeof t.key === 'string' && typeof t.count === 'number')) return null;
  if (!Array.isArray(v.questions) || !v.questions.every((q) => isObj(q) && typeof q.text === 'string' && typeof q.answer === 'string' && isPointer(q.pointer))) return null;
  if (!Array.isArray(v.files) || !v.files.every((f) => isObj(f) && typeof f.title === 'string' && lines(f.lines) !== null)) return null;
  if (v.gaps !== null && !(isObj(v.gaps) && typeof v.gaps.heading === 'string' && Array.isArray(v.gaps.items) && Array.isArray(v.gaps.leftOut))) return null;
  if (typeof v.footer !== 'string' || !isObj(v.card) || typeof v.card.headline !== 'string') return null;
  return v as unknown as DrawnSummary;
}

export function decodeResponse(data: unknown): SummaryResult {
  if (!isObj(data)) return { kind: 'failed' };
  if (data.ok === true) {
    if (data.summary === null) return { kind: 'none' };
    const summary = decodeSummary(data.summary);
    return summary ? { kind: 'summary', summary } : { kind: 'failed' };
  }
  if (data.ok === false && typeof data.reason === 'string' && REFUSALS.has(data.reason)) {
    return { kind: 'refused', reason: data.reason as SummaryRefusal };
  }
  return { kind: 'failed' };
}

export interface SendSet {
  notes: boolean;
  questions: boolean;
  /** Every page id of every ticked file. */
  document_ids: string[];
  /** The ticked files' titles, in order, for the foot. */
  fileTitles: string[];
}

/**
 * The one call. `read` fetches the stored summary; `summarize` writes one from the send set.
 * A transport error, a non-2xx (whose body supabase-js does not hand back) and an unknown body
 * are all `failed`: the screens say so and offer Try again, never "no summary".
 */
export async function callSummarizeVisit(
  action: 'read' | 'summarize',
  visitId: string,
  send?: SendSet,
): Promise<SummaryResult> {
  try {
    const body = action === 'read'
      ? { action, visit_id: visitId }
      : {
          action,
          visit_id: visitId,
          read: { notes: !!send?.notes, questions: !!send?.questions, document_ids: send?.document_ids ?? [] },
        };
    const { data, error } = await supabase.functions.invoke('summarize-visit', { body });
    if (error) return { kind: 'failed' };
    return decodeResponse(data);
  } catch {
    return { kind: 'failed' };
  }
}

/**
 * The owner's delete (§7.4: hard delete, the owner's right). Through RLS with the caller's own
 * client: migration 129 grants the owner SELECT and DELETE on their pets' rows and nothing else.
 * Keyed on the visit AND its pet, and counted, so a delete that matched nothing is never said
 * to have worked.
 */
export async function deleteVisitSummary(visitId: string, petId: string): Promise<'deleted' | 'failed'> {
  try {
    const { data, error } = await supabase
      .from('vet_visit_summaries')
      .delete()
      .eq('vet_visit_id', visitId)
      .eq('pet_id', petId)
      .select('vet_visit_id');
    if (error) return 'failed';
    // Zero rows: already gone (a trigger removed it, or another phone did). The owner asked for
    // it gone and it is gone; the screen re-reads and draws the row again.
    return Array.isArray(data) ? 'deleted' : 'failed';
  } catch {
    return 'failed';
  }
}

// ── Build rule 1: a quote is found again by its words ─────────────────────────

/**
 * Where `quote` sits in `notes` now, by its verbatim text. When it occurs more than once, the
 * occurrence nearest `near` (the server's offset, a hint and never the answer) wins. Null when
 * the words are no longer there, which the source screen draws as removed (§7.4, D3).
 */
export function findQuoteSpan(notes: string | null, quote: string, near?: number): { start: number; end: number } | null {
  const text = notes ?? '';
  if (quote.length === 0) return null;
  let best: number | null = null;
  let from = 0;
  for (;;) {
    const at = text.indexOf(quote, from);
    if (at < 0) break;
    if (best === null || (near !== undefined && Math.abs(at - near) < Math.abs(best - near))) best = at;
    from = at + 1;
  }
  return best === null ? null : { start: best, end: best + quote.length };
}

/** The words a fixed scan line names (“…”), which are what its source screen marks. */
export function quotedWords(fixed: string): string | null {
  const m = /“([^”]+)”/.exec(fixed);
  return m ? m[1] : null;
}

// ── The sheet's rows (B2, B3) ─────────────────────────────────────────────────

/** Mirrors summarize-visit's sources.ts limits: the server refuses past them, the sheet says so first. */
export const MAX_FILES = 6;
export const MAX_PICTURES = 20;

export interface LocalVisitFile {
  groupId: string;
  title: string;
  /** Every live page's id, in page order. */
  ids: string[];
  pages: number;
  kind: 'photo' | 'pdf' | 'other';
  /** Every page reached the server; a file still uploading is not there to read. */
  uploaded: boolean;
}

/** Why a file can never be sent today, whatever else is ticked. */
export type FixedReason = 'pdf' | 'not_uploaded' | 'unsupported';

export interface TickRowModel {
  key: string;
  kind: 'notes' | 'questions' | 'file';
  file?: LocalVisitFile;
  fixedReason: FixedReason | null;
}

/** The rows the sheet offers, in the order B2 draws them. Only this visit's pet's files reach here. */
export function tickRowsFor(input: { notes: string | null; questionCount: number; files: readonly LocalVisitFile[] }): TickRowModel[] {
  const rows: TickRowModel[] = [];
  if ((input.notes ?? '').trim().length > 0) rows.push({ key: 'notes', kind: 'notes', fixedReason: null });
  if (input.questionCount > 0) rows.push({ key: 'questions', kind: 'questions', fixedReason: null });
  for (const f of input.files) {
    const fixedReason: FixedReason | null = f.kind === 'pdf' ? 'pdf' : f.kind !== 'photo' ? 'unsupported' : !f.uploaded ? 'not_uploaded' : null;
    rows.push({ key: `file:${f.groupId}`, kind: 'file', file: f, fixedReason });
  }
  return rows;
}

/** Why a row cannot be ticked now: a fixed reason, or a limit the ticks already spent. */
export type RowBlock =
  | { kind: 'fixed'; reason: FixedReason }
  | { kind: 'six_files' }
  | { kind: 'pictures'; pages: number }
  | null;

export function blockOf(row: TickRowModel, rows: readonly TickRowModel[], ticked: ReadonlySet<string>): RowBlock {
  if (row.fixedReason) return { kind: 'fixed', reason: row.fixedReason };
  if (row.kind !== 'file' || !row.file || ticked.has(row.key)) return null;
  const others = rows.filter((r) => r.kind === 'file' && ticked.has(r.key) && r.key !== row.key && r.file);
  if (others.length + 1 > MAX_FILES) return { kind: 'six_files' };
  const pages = others.reduce((n, r) => n + (r.file?.pages ?? 0), 0);
  if (pages + row.file.pages > MAX_PICTURES) return { kind: 'pictures', pages: row.file.pages };
  return null;
}

/** All ticked by default (R1), in order, until a limit: a file past it is drawn unticked with its reason. */
export function defaultTicks(rows: readonly TickRowModel[]): Set<string> {
  const ticked = new Set<string>();
  for (const r of rows) {
    if (blockOf(r, rows, ticked) === null) ticked.add(r.key);
  }
  return ticked;
}

export function sendSetOf(rows: readonly TickRowModel[], ticked: ReadonlySet<string>): SendSet {
  const on = rows.filter((r) => ticked.has(r.key) && !r.fixedReason);
  const files = on.filter((r) => r.kind === 'file' && r.file).map((r) => r.file!);
  return {
    notes: on.some((r) => r.kind === 'notes'),
    questions: on.some((r) => r.kind === 'questions'),
    document_ids: files.flatMap((f) => f.ids),
    fileTitles: files.map((f) => f.title),
  };
}

export function sendsAnything(s: SendSet): boolean {
  return s.notes || s.questions || s.document_ids.length > 0;
}

function fileKindOf(mimeTypes: readonly string[]): LocalVisitFile['kind'] {
  if (mimeTypes.some((m) => m === 'application/pdf')) return 'pdf';
  if (mimeTypes.every((m) => m === 'image/jpeg' || m === 'image/png')) return 'photo';
  return 'other';
}

/**
 * The visit's linked files, grouped, from the phone's own table. Keyed on the visit AND its pet
 * (build rule 4): a file filed under another pet on the same day is never offered on this sheet.
 */
export async function readVisitFiles(
  visitId: string,
  petId: string,
  titleOf: (d: { title: string | null; kind: string; documentDate: string | null }) => string,
): Promise<LocalVisitFile[]> {
  const db = getDb();
  const rows = await db.getAllAsync<{
    id: string; document_group_id: string; title: string | null; kind: string; document_date: string | null;
    mime_type: string; synced: number; pet_id: string;
  }>(
    `SELECT id, document_group_id, title, kind, document_date, mime_type, synced, pet_id
       FROM vet_documents
      WHERE vet_visit_id = ? AND pet_id = ? AND deleted_at IS NULL
      ORDER BY created_at ASC, document_group_id ASC, page_index ASC`,
    [visitId, petId],
  );
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    if (r.pet_id !== petId) continue;
    const g = groups.get(r.document_group_id) ?? [];
    g.push(r);
    groups.set(r.document_group_id, g);
  }
  return [...groups.entries()].map(([groupId, pages]) => ({
    groupId,
    title: titleOf({ title: pages[0].title, kind: pages[0].kind, documentDate: pages[0].document_date }),
    ids: pages.map((p) => p.id),
    pages: pages.length,
    kind: fileKindOf(pages.map((p) => p.mime_type)),
    uploaded: pages.every((p) => p.synced === 1),
  }));
}

// ── Build rule 11: the one seam for a file line ───────────────────────────────

/** The file group a page id belongs to, on this pet, or null when it is gone from the phone. */
export async function groupOfDocument(documentId: string, petId: string): Promise<string | null> {
  const db = getDb();
  const rows = await db.getAllAsync<{ document_group_id: string }>(
    `SELECT document_group_id FROM vet_documents WHERE id = ? AND pet_id = ? AND deleted_at IS NULL LIMIT 1`,
    [documentId, petId],
  );
  return rows[0]?.document_group_id ?? null;
}

/**
 * Where a file line opens. Today: the file's own page in Vet Files, which shows the photo the
 * line was read from. PR-08b (ruling O1) replaces this with the PDF page view at `page`.
 */
export function fileSourceHref(pointer: Extract<SummaryPointer, { source: 'file' }>, groupId: string | null): string | null {
  void pointer.page;
  return groupId ? `/vet-document/${groupId}` : null;
}

// ── What a refusal means on screen ────────────────────────────────────────────

/** The row's state after a refusal that is about the account, not this try (E6 to E8). */
export type RowRefusalState = 'cap' | 'not_entitled' | 'consent' | null;

export function rowStateForRefusal(reason: SummaryRefusal): RowRefusalState {
  if (reason === 'cap_reached') return 'cap';
  if (reason === 'not_entitled') return 'not_entitled';
  if (reason === 'consent_needed') return 'consent';
  return null;
}
