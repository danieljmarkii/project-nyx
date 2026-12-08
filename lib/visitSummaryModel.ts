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
  files: { group_id: string; title: string; lines: SummaryLine[] }[];
  noted: SummaryLine[];
  gaps: { heading: string; items: string[]; leftOut: string[]; end: string } | null;
  footer: string;
  card: { headline: string; callQuote: string | null; tally: { key: TallyKey; count: number }[] };
  /** The server's out of date verdict (CUL-3027, §4.3). Absent when current; the phone draws it
   *  as sent and never works it out itself. */
  stale?: SummaryStale;
  /** What this summary read and left out, by page id, so Update reopens with those ticks. Absent
   *  (an older server, or a malformed one), the update sheet falls back to everything ticked. */
  previous?: SummaryPrevious;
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
  // An out of date verdict the phone cannot read is a failure, never dropped (build rule 8): a
  // summary drawn as current when the server said otherwise is the quiet answer.
  if (v.stale !== undefined && !isStale(v.stale)) return null;
  const { previous, ...rest } = v;
  return { ...(rest as unknown as DrawnSummary), ...(isPrevious(previous) ? { previous } : {}) };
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
  const files = on.filter((r) => r.kind === 'file' && r.file).map((r) => r.file!);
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
    fileTitles: files.map((f) => f.title),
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
