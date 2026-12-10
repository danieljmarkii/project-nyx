import { pdfSentTitle } from '../constants/visitSummaryCopy';
import { isMedicineNameOnly } from './medicineName';

// The visit summary's pure model (CUL-3026): the drawn summary's shape, the decoder, build rules
// 1, 2 and 4's logic, and the sheet's limits. No I/O here, so a screen can import it without the
// Supabase client; `lib/visitSummary.ts` holds the reads and writes and re-exports all of this.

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
  /** `notes`: fixed lines about what a PDF's pictures could not carry (a page past 10, small
   *  print, a form box, a note). Absent from an older server. */
  files: { group_id: string; title: string; lines: SummaryLine[]; notes?: string[] }[];
  noted: SummaryLine[];
  /** The owner's own reasons for the visit, quoted from the notes (CUL-3098), drawn only beside
   *  the empty line. Absent from an older server or an older stored answer. */
  wentInWith?: SummaryLine[];
  /** `pagesNotRead`: a long PDF's pages past 10 (CUL-3029), absent from an older server. */
  gaps: { heading: string; items: string[]; leftOut: string[]; pagesNotRead?: string[]; end: string } | null;
  footer: string;
  card: { headline: string; callQuote: string | null; tally: { key: TallyKey; count: number }[] };
  /** The server's out of date verdict (CUL-3027, §4.3). Absent when current; the phone draws it
   *  as sent and never works it out itself. */
  stale?: SummaryStale;
  /** What this summary read and left out, by page id, so Update reopens with those ticks. Absent
   *  (an older server, or a malformed one), the update sheet falls back to everything ticked. */
  previous?: SummaryPrevious;  /** Phase 3 (Visit summary PR-15): medicines the owner may save, by name only. Absent from an
   *  older server; a malformed list is dropped whole (`decodeProposals`), never drawn in part. */
  proposals?: SummaryProposal[];
}

/** One medicine the summary proposes (server proposals.ts). Name only: no field holds a dose, a
 *  date or a length. `quote` and `pointer` are the decided line it came from. */
export interface SummaryProposal {
  kind: 'medicine';
  name: string;
  quote: string;
  pointer: { source: 'notes'; start: number; end: number };
}

export type SummaryStale = { kind: 'file'; title: string } | { kind: 'notes' } | { kind: 'questions' };

/** 'none': there was nothing to read then, so what is there now is new, never "left out". */
export type SourceStanding = 'read' | 'left_out' | 'none';

export interface SummaryPrevious {
  notes: SourceStanding;
  questions: SourceStanding;
  /** Page ids read. */
  read: string[];
  /** Page ids the owner left out. */
  left_out: string[];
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
  | 'pdf_locked'
  | 'pdf_broken'
  | 'pdf_empty'
  | 'pdf_unsupported'
  | 'model_failed'
  | 'write_refused'
  | 'bad_request'
  | 'failed';

const REFUSALS: ReadonlySet<string> = new Set<SummaryRefusal>([
  'flag_off', 'not_found', 'consent_needed', 'not_entitled', 'cap_reached', 'cap_unknown',
  'source_gone', 'file_limit', 'file_unsupported', 'file_unreadable', 'pdf_locked', 'pdf_broken',
  'pdf_empty', 'pdf_unsupported', 'model_failed', 'write_refused', 'bad_request', 'failed',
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
  // Optional, so a summary from before CUL-3098 decodes; present and malformed fails like any line list.
  if (v.wentInWith !== undefined && lines(v.wentInWith) === null) return null;
  if (!Array.isArray(v.scan) || !v.scan.every((s) => isObj(s) && typeof s.text === 'string')) return null;
  if (!Array.isArray(v.tally) || !v.tally.every((t) => isObj(t) && typeof t.key === 'string' && typeof t.count === 'number')) return null;
  if (!Array.isArray(v.questions) || !v.questions.every((q) => isObj(q) && typeof q.text === 'string' && typeof q.answer === 'string' && isPointer(q.pointer))) return null;
  if (!Array.isArray(v.files) || !v.files.every((f) => isObj(f) && typeof f.title === 'string' && lines(f.lines) !== null &&
      (f.notes === undefined || (Array.isArray(f.notes) && f.notes.every((n) => typeof n === 'string'))))) return null;
  if (v.gaps !== null && !(isObj(v.gaps) && typeof v.gaps.heading === 'string' && Array.isArray(v.gaps.items) && Array.isArray(v.gaps.leftOut))) return null;
  if (typeof v.footer !== 'string' || !isObj(v.card) || typeof v.card.headline !== 'string') return null;
  // An out of date verdict the phone cannot read is a failure, never dropped (build rule 8): a
  // summary drawn as current when the server said otherwise is the quiet answer.
  if (v.stale !== undefined && !isStale(v.stale)) return null;
  const { previous, proposals, ...rest } = v;
  const decoded = decodeProposals(proposals);
  return {
    ...(rest as unknown as DrawnSummary),
    ...(isPrevious(previous) ? { previous } : {}),
    ...(decoded ? { proposals: decoded } : {}),
  };
}

/**
 * The proposals as the server sends them, or null when absent or any one is malformed. Dropping
 * the list loses only an offer to save (the owner can still add the medicine by hand); it never
 * fails the summary, whose call lines are what must reach the owner. A proposal carrying any key
 * beyond the four is malformed: the shape is what keeps a dose or a date out (CUL-3036).
 */
export function decodeProposals(v: unknown): SummaryProposal[] | null {
  if (!Array.isArray(v)) return null;
  const KEYS = ['kind', 'name', 'pointer', 'quote'];
  for (const p of v) {
    if (!isObj(p) || p.kind !== 'medicine' || typeof p.name !== 'string' || p.name.length === 0) return null;
    if (typeof p.quote !== 'string' || p.quote.length === 0) return null;
    if (Object.keys(p).sort().join() !== KEYS.join()) return null;
    // The phone screens the name again (defence in depth, adversarial pass 1): one rule, shared.
    if (!isMedicineNameOnly(p.name)) return null;
    const ptr = p.pointer;
    if (!isObj(ptr) || ptr.source !== 'notes' || typeof ptr.start !== 'number' || typeof ptr.end !== 'number') return null;
    if (Object.keys(ptr).sort().join() !== 'end,source,start') return null;
  }
  return v as SummaryProposal[];
}

function isStale(v: unknown): v is SummaryStale {
  if (!isObj(v)) return false;
  if (v.kind === 'file') return typeof v.title === 'string' && v.title.length > 0;
  return v.kind === 'notes' || v.kind === 'questions';
}

const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

const STANDINGS: ReadonlySet<unknown> = new Set<SourceStanding>(['read', 'left_out', 'none']);

function isPrevious(v: unknown): v is SummaryPrevious {
  return isObj(v) && STANDINGS.has(v.notes) && STANDINGS.has(v.questions) && isIds(v.read) && isIds(v.left_out);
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
  /** What the owner unticked and could have ticked (CUL-3027). A row the sheet could not offer
   *  (still uploading, a PDF, past a limit) is never here: the server stores it as new, so it
   *  marks the summary out of date and is ticked on Update. */
  leftOut: { notes: boolean; questions: boolean; document_ids: string[] };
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

// ── A PDF on the sheet (CUL-3029; spec §4.4, mock B3) ─────────────────────────

/**
 * What the server's `plan` says of one PDF before the tap: the pictures it takes from the 20 (a
 * small print page is read in pieces, CUL-3046), its pages and how many are read, or why it
 * cannot be read. The phone never works any of this out: it has no PDF reader.
 */
export type PdfPlan =
  | { pictures: number; pageCount: number; pagesRead: number }
  | { refusal: PdfRefusalCode };

export type PdfRefusalCode = 'pdf_locked' | 'pdf_broken' | 'pdf_empty' | 'pdf_unsupported' | 'file_limit' | 'file_unsupported' | 'file_unreadable';

const PDF_REFUSALS: ReadonlySet<string> = new Set<PdfRefusalCode>([
  'pdf_locked', 'pdf_broken', 'pdf_empty', 'pdf_unsupported', 'file_limit', 'file_unsupported', 'file_unreadable',
]);

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/** The plan's body, by document id; null when any part is not what the server promises. */
export function decodePlan(data: unknown): Map<string, PdfPlan> | null {
  if (!isObj(data) || data.ok !== true || !isObj(data.plan) || !Array.isArray(data.plan.pdfs)) return null;
  const out = new Map<string, PdfPlan>();
  for (const p of data.plan.pdfs) {
    if (!isObj(p) || typeof p.document_id !== 'string') return null;
    if (typeof p.refusal === 'string') {
      // An unknown reason is still a reason not to read it: held back, never ticked on a guess.
      out.set(p.document_id, { refusal: PDF_REFUSALS.has(p.refusal) ? p.refusal as PdfRefusalCode : 'file_unreadable' });
    } else if (isCount(p.pictures) && p.pictures > 0 && isCount(p.page_count) && isCount(p.pages_read) && p.pages_read <= p.page_count) {
      out.set(p.document_id, { pictures: p.pictures, pageCount: p.page_count, pagesRead: p.pages_read });
    } else {
      return null;
    }
  }
  return out;
}

/** Why a file can never be sent now, whatever else is ticked. `pdf_checking`: the plan has not
 *  answered yet (or could not), so the sheet cannot say what a tick would send. */
export type FixedReason = 'pdf_checking' | 'not_uploaded' | 'unsupported' | PdfRefusalCode;

export interface TickRowModel {
  key: string;
  kind: 'notes' | 'questions' | 'file';
  file?: LocalVisitFile;
  fixedReason: FixedReason | null;
  /** A PDF the plan can read: what it takes and what of it is read. */
  pdf?: { pictures: number; pageCount: number; pagesRead: number };
}

/** The rows the sheet offers, in the order B2 draws them. Only this visit's pet's files reach here.
 *  `pdfPlans` is the server's plan by document id; without it every PDF is still being checked. */
export function tickRowsFor(input: {
  notes: string | null;
  questionCount: number;
  files: readonly LocalVisitFile[];
  pdfPlans?: ReadonlyMap<string, PdfPlan> | null;
}): TickRowModel[] {
  const rows: TickRowModel[] = [];
  if ((input.notes ?? '').trim().length > 0) rows.push({ key: 'notes', kind: 'notes', fixedReason: null });
  if (input.questionCount > 0) rows.push({ key: 'questions', kind: 'questions', fixedReason: null });
  for (const f of input.files) {
    const key = `file:${f.groupId}`;
    if (!f.uploaded) {
      rows.push({ key, kind: 'file', file: f, fixedReason: 'not_uploaded' });
    } else if (f.kind === 'pdf') {
      // One PDF is one page row (Vet Files §4.4). A group holding two is not a file the
      // server reads as one, so it is held back rather than half read.
      const plan = f.ids.length === 1 ? input.pdfPlans?.get(f.ids[0]) : undefined;
      if (f.ids.length !== 1) rows.push({ key, kind: 'file', file: f, fixedReason: 'unsupported' });
      else if (!plan) rows.push({ key, kind: 'file', file: f, fixedReason: 'pdf_checking' });
      else if ('refusal' in plan) rows.push({ key, kind: 'file', file: f, fixedReason: plan.refusal });
      else rows.push({ key, kind: 'file', file: f, fixedReason: null, pdf: plan });
    } else {
      rows.push({ key, kind: 'file', file: f, fixedReason: f.kind === 'photo' ? null : 'unsupported' });
    }
  }
  return rows;
}

/** Pictures a row takes from the 20: a photo's pages, a PDF's pages read and their pieces. */
export function picturesOf(row: TickRowModel): number {
  return row.pdf ? row.pdf.pictures : (row.file?.pages ?? 0);
}

/** Whether a row could be sent once the sheet knows enough: a PDF still being checked counts,
 *  so a visit whose only file is a PDF still offers its row (E1). */
export function mayOffer(row: TickRowModel): boolean {
  return row.fixedReason === null || row.fixedReason === 'pdf_checking';
}

/** Why a row cannot be ticked now: a fixed reason, or a limit the ticks already spent. */
export type RowBlock =
  | { kind: 'fixed'; reason: FixedReason }
  | { kind: 'six_files' }
  | { kind: 'pictures'; pages: number; pieces: boolean }
  | null;

export function blockOf(row: TickRowModel, rows: readonly TickRowModel[], ticked: ReadonlySet<string>): RowBlock {
  if (row.fixedReason) return { kind: 'fixed', reason: row.fixedReason };
  if (row.kind !== 'file' || !row.file || ticked.has(row.key)) return null;
  const others = rows.filter((r) => r.kind === 'file' && ticked.has(r.key) && r.key !== row.key && r.file);
  if (others.length + 1 > MAX_FILES) return { kind: 'six_files' };
  const pictures = others.reduce((n, r) => n + picturesOf(r), 0);
  const mine = picturesOf(row);
  // A file is read whole or not at all (mock B3): past the 20 it is held back, never cut.
  if (pictures + mine > MAX_PICTURES) return { kind: 'pictures', pages: mine, pieces: !!row.pdf && row.pdf.pictures > row.pdf.pagesRead };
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

// ── B4: the Update sheet opens with last time's ticks (§4.3) ──────────────────

/** How a row stood in the summary being updated: read, left out, or not there at all (new). */
export type RowHistory = 'read' | 'left_out' | 'new';

/**
 * Each row's standing in the earlier summary. A file is read when any of its pages was read
 * (a page added to it since is the same file); left out when every page it had then was left
 * out (a page added to a file left out leaves it left out); new when none of its pages was there.
 * The notes and the questions are read or left out as the earlier manifest says. With no record
 * of the earlier ticks, every row is new: everything ticked, as a first summary.
 */
export function rowHistory(rows: readonly TickRowModel[], previous: SummaryPrevious | undefined): Map<string, RowHistory> {
  const out = new Map<string, RowHistory>();
  for (const r of rows) {
    if (!previous) {
      out.set(r.key, 'new');
    } else if (r.kind === 'notes' || r.kind === 'questions') {
      const was = r.kind === 'notes' ? previous.notes : previous.questions;
      out.set(r.key, was === 'none' ? 'new' : was);
    } else {
      const ids = r.file?.ids ?? [];
      if (ids.some((id) => previous.read.includes(id))) out.set(r.key, 'read');
      else if (ids.some((id) => previous.left_out.includes(id))) out.set(r.key, 'left_out');
      else out.set(r.key, 'new');
    }
  }
  return out;
}

/**
 * B4's opening ticks: last time's, a new file ticked, a file left out unticked until the owner
 * ticks it. Taken in order and held to the same limits as a first summary, so a tick still always
 * means sent.
 */
export function updateTicks(rows: readonly TickRowModel[], history: ReadonlyMap<string, RowHistory>): Set<string> {
  const ticked = new Set<string>();
  for (const r of rows) {
    if (history.get(r.key) === 'left_out') continue;
    if (blockOf(r, rows, ticked) === null) ticked.add(r.key);
  }
  return ticked;
}

/**
 * The owner's own choices on the sheet: the rows they tapped (on or off), and on an update each
 * row's standing last time. Only these decide what is "left out" (adversarial pass 2, blocking 1:
 * a file a limit held back at opening was counted as left out once the owner unticked another).
 */
export interface OwnerChoice {
  taps: ReadonlyMap<string, boolean>;
  history?: ReadonlyMap<string, RowHistory>;
}

export function sendSetOf(rows: readonly TickRowModel[], ticked: ReadonlySet<string>, choice?: OwnerChoice): SendSet {
  const on = rows.filter((r) => ticked.has(r.key) && !r.fixedReason);
  const fileRows = on.filter((r) => r.kind === 'file' && r.file);
  const files = fileRows.map((r) => r.file!);
  // Left out is the owner's act: tapped off, or left out last time and not tapped back on. A row
  // the sheet held back (a fixed reason, or a limit, at any time) is never theirs. With no record
  // of the owner's taps, nothing is left out: the loud reading.
  const off = rows.filter((r) => {
    if (ticked.has(r.key) || r.fixedReason || !choice) return false;
    const tap = choice.taps.get(r.key);
    return tap === false || (tap === undefined && choice.history?.get(r.key) === 'left_out');
  });
  return {
    notes: on.some((r) => r.kind === 'notes'),
    questions: on.some((r) => r.kind === 'questions'),
    document_ids: files.flatMap((f) => f.ids),
    // The foot names a PDF's pages as they are sent (mock B3: "Lab results pages 1 to 10").
    fileTitles: fileRows.map((r) => (r.pdf ? pdfSentTitle(r.file!.title, r.pdf.pagesRead) : r.file!.title)),
    leftOut: {
      notes: off.some((r) => r.kind === 'notes'),
      questions: off.some((r) => r.kind === 'questions'),
      document_ids: off.filter((r) => r.kind === 'file' && r.file).flatMap((r) => r.file!.ids),
    },
  };
}

export function sendsAnything(s: SendSet): boolean {
  return s.notes || s.questions || s.document_ids.length > 0;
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
