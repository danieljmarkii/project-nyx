// summarize-visit: PDFs (CUL-3029, PR-08b; spec §4.4, §7.2 steps 5 to 7; the PDF brief §8;
// the PM's rulings O1 and CUL-3046 (a)).
//
// PICTURES, NEVER THE FILE (O1). A ticked PDF is fetched once through the checked door
// (sources.ts rawBytes), measured on the bytes downloaded (never the stored size, which
// the client writes), sniffed (`%PDF-`, and the stored type must agree), and hashed. Its
// bytes then go to `render-pdf-page` with the OWNER'S OWN JWT, never the service role: the
// renderer reads no table and no bucket, so the bytes this function already holds are the
// only thing it ever sees. Only the JPEGs it answers reach the model, inline in the one
// request. The text layer, metadata, embedded files, form values the picture clips and any
// hidden text never travel: nothing here reads them, and the request carries no text from
// a PDF at all (the hidden text fixture, pdf.test.ts).
//
// LIMITS BEFORE ANYTHING IS SENT, AND BEFORE THE CAP. `inspect` answers the page count and
// how many pieces each of the first ten pages is read in (a small print page is read in
// pieces, CUL-3046 ruling a), without drawing. The summary's picture budget (20) is counted
// per page and per piece from that answer, and an answer that cannot be read fails closed:
// the summary is refused, never sent short. A locked, broken, empty or XFA file is refused
// with its own code; the cap is never charged for any of it.
//
// One PDF is one row (Vet Files §4.4: a PDF group is one page per PDF). It is read to page
// 10; `pages_read` and `page_count` say so on the sheet, in its section and under "Not in
// what was read".
//
// Nothing here logs or returns a path, a signed URL, a byte or a word of the file.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { fetchWithTimeout } from '../_shared/http.ts'
import {
  carriesMetadata,
  type FileRow,
  MAX_FILE_BYTES,
  MAX_IMAGE_BASE64,
  rawBytes,
  sha256Hex,
  sniff,
  type SourceRefusal,
} from './sources.ts'

/** Pages read per PDF (spec §4.4); the renderer's PAGES_READ, mirrored (same question). */
export const PDF_PAGES_READ = 10
export const RENDER_TIMEOUT_MS = 30_000

export interface PageUnseen { comments: number; attachments: number; filledFields: number }

export interface PageRead {
  page: number
  pieces: number
  /** Small print left at the closest scale the renderer draws: named on the summary. */
  smallPrint: boolean
  /** Cut into side by side pieces: a line across them is whole in neither. Named. */
  split: boolean
}

export interface Inspection { pageCount: number; embeddedFiles: number; pages: PageRead[] }

/** The renderer's answers, checked. `failed` is anything else: it never reads as a refusal. */
export interface Renderer {
  inspect(bytes: Uint8Array): Promise<Inspection | { refusal: string } | 'failed'>
  piece(bytes: Uint8Array, page: number, piece: number): Promise<PieceAnswer | { refusal: string } | 'failed'>
}

export interface PieceAnswer { jpeg: string; pieces: number; smallPrint: boolean; unseen: PageUnseen }

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0

function asUnseen(raw: unknown): PageUnseen | null {
  const u = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
  if (!u || !isCount(u.comments) || !isCount(u.attachments) || !isCount(u.filledFields)) return null
  return { comments: u.comments, attachments: u.attachments, filledFields: u.filledFields }
}

/** The inspect answer, or null when any part of it is not what the renderer promises. */
export function parseInspection(raw: unknown): Inspection | null {
  const r = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
  if (!r || !isCount(r.pageCount) || r.pageCount < 1 || !isCount(r.embeddedFiles) || !Array.isArray(r.pages)) return null
  const want = Math.min(r.pageCount, PDF_PAGES_READ)
  if (r.pages.length !== want) return null
  const pages: PageRead[] = []
  for (let i = 0; i < want; i++) {
    const p = r.pages[i] as Record<string, unknown> | null
    if (!p || p.pageNumber !== i + 1 || !isCount(p.pieces) || p.pieces < 1 || typeof p.smallPrint !== 'boolean' ||
        typeof p.split !== 'boolean') return null
    pages.push({ page: i + 1, pieces: p.pieces, smallPrint: p.smallPrint, split: p.split })
  }
  return { pageCount: r.pageCount, embeddedFiles: r.embeddedFiles, pages }
}

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/** A piece answer, or null. The JPEG must be a JPEG with no metadata and within Claude's
 *  per-image ceiling, whatever the renderer claims (the same refusal a photo gets). */
export function parsePiece(raw: unknown, page: number, piece: number): PieceAnswer | null {
  const r = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
  const p = r?.piece && typeof r.piece === 'object' ? r.piece as Record<string, unknown> : null
  const unseen = asUnseen(r?.unseen)
  if (!r || !p || !unseen || r.pageNumber !== page || p.index !== piece || !isCount(p.count) ||
      typeof p.smallPrint !== 'boolean' || typeof r.jpeg !== 'string') return null
  if (r.jpeg.length === 0 || r.jpeg.length > MAX_IMAGE_BASE64) return null
  const bytes = base64ToBytes(r.jpeg)
  if (!bytes || sniff(bytes) !== 'image/jpeg' || carriesMetadata(bytes)) return null
  return { jpeg: r.jpeg, pieces: p.count, smallPrint: p.smallPrint, unseen }
}

/**
 * The renderer, over HTTP, as the owner. `authHeader` is the request's own Authorization
 * header: the renderer checks it is a signed-in user, and the service role key is never
 * sent anywhere but Supabase's own database and Storage calls.
 */
export function makeRenderer(supabaseUrl: string, anonKey: string, authHeader: string, fetchImpl: typeof fetch = fetch): Renderer {
  const base = `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/render-pdf-page`
  async function call(query: string, bytes: Uint8Array): Promise<{ status: number; body: unknown } | 'failed'> {
    try {
      const res = await fetchWithTimeout(`${base}?${query}`, {
        method: 'POST',
        headers: { Authorization: authHeader, apikey: anonKey, 'Content-Type': 'application/pdf' },
        body: bytes as Uint8Array<ArrayBuffer>,
      }, RENDER_TIMEOUT_MS, fetchImpl)
      const body = await res.json().catch(() => null)
      return { status: res.status, body }
    } catch {
      return 'failed'
    }
  }
  const refusalOf = (r: { status: number; body: unknown }): { refusal: string } | null => {
    const b = r.body as { error?: unknown; refusal?: unknown } | null
    return r.status === 422 && b?.error === 'refused' && typeof b.refusal === 'string' ? { refusal: b.refusal } : null
  }
  return {
    async inspect(bytes) {
      const r = await call('inspect=1', bytes)
      if (r === 'failed') return 'failed'
      if (r.status === 200) return parseInspection(r.body) ?? 'failed'
      return refusalOf(r) ?? 'failed'
    },
    async piece(bytes, page, piece) {
      const r = await call(`page=${page}&piece=${piece}`, bytes)
      if (r === 'failed') return 'failed'
      if (r.status === 200) return parsePiece(r.body, page, piece) ?? 'failed'
      return refusalOf(r) ?? 'failed'
    },
  }
}

export type PdfRefusal = 'pdf_locked' | 'pdf_broken' | 'pdf_empty' | 'pdf_unsupported'

/** The renderer's refusal, as this function's reason code. An unknown one is unreadable. */
export function refusalCode(refusal: string): PdfRefusal | SourceRefusal {
  switch (refusal) {
    case 'locked': return 'pdf_locked'
    case 'broken': return 'pdf_broken'
    case 'empty': return 'pdf_empty'
    case 'xfa_form': return 'pdf_unsupported'
    case 'too_large': return 'file_limit'
    case 'not_pdf': return 'file_unsupported'
    default: return 'file_unreadable'
  }
}

/** A PDF, checked and inspected, its bytes held for drawing. Never returned or logged. */
export interface PdfHead {
  document_id: string
  hash: string
  size: number
  bytes: Uint8Array
  inspection: Inspection
  /** Pictures this file takes from the summary's 20: every piece of every page read. */
  pictures: number
  pagesRead: number
}

export function isPdfRow(d: Pick<FileRow, 'mime_type'>): boolean {
  return d.mime_type === 'application/pdf'
}

/** One linked PDF: bytes through the checked door, every check, then inspect. */
export async function readPdfHead(
  admin: SupabaseClient,
  petId: string,
  d: FileRow,
  renderer: Renderer,
): Promise<PdfHead | PdfRefusal | SourceRefusal> {
  if (!isPdfRow(d)) return 'file_unsupported'
  const got = await rawBytes(admin, petId, d)
  if (!('bytes' in got) || got.bytes.length === 0) return 'file_unreadable'
  const raw = got.bytes
  if (raw.length > MAX_FILE_BYTES) return 'file_limit'
  // The stored type routes nothing: the bytes must be a PDF at their very start.
  if (sniff(raw) !== 'application/pdf') return 'file_unsupported'
  const hash = `sha256:${await sha256Hex(raw)}`
  const found = await renderer.inspect(raw)
  if (found === 'failed') return 'file_unreadable'
  if ('refusal' in found) return refusalCode(found.refusal)
  const pagesRead = Math.min(found.pageCount, PDF_PAGES_READ)
  const pictures = found.pages.slice(0, pagesRead).reduce((n, p) => n + p.pieces, 0)
  return { document_id: d.id, hash, size: raw.length, bytes: raw, inspection: found, pictures, pagesRead }
}

export interface PdfPiece { page: number; piece: number; pieces: number; data: string }

export interface PdfRead {
  head: PdfHead
  pieces: PdfPiece[]
  /** Per page read: small print left at the closest scale, a side by side cut, and what its
   *  picture cannot show. */
  pages: { page: number; smallPrint: boolean; split: boolean; unseen: PageUnseen }[]
}

/** Every piece of every page read, in page order. Any failure refuses the whole file. */
export async function drawPdf(head: PdfHead, renderer: Renderer): Promise<PdfRead | PdfRefusal | SourceRefusal> {
  const pieces: PdfPiece[] = []
  const pages: PdfRead['pages'] = []
  for (const p of head.inspection.pages.slice(0, head.pagesRead)) {
    let unseen: PageUnseen = { comments: 0, attachments: 0, filledFields: 0 }
    let small = false
    for (let k = 1; k <= p.pieces; k++) {
      const got = await renderer.piece(head.bytes, p.page, k)
      if (got === 'failed') return 'file_unreadable'
      if ('refusal' in got) return refusalCode(got.refusal)
      // The cut must be the one the budget was counted on; a different grid fails closed.
      if (got.pieces !== p.pieces) return 'file_unreadable'
      if (k === 1) unseen = got.unseen
      small = small || got.smallPrint
      pieces.push({ page: p.page, piece: k, pieces: p.pieces, data: got.jpeg })
    }
    pages.push({ page: p.page, smallPrint: small || p.smallPrint, split: p.split, unseen })
  }
  return { head, pieces, pages }
}

// ── the manifest's record of a PDF (129: ids, hashes, closed tokens and numbers only) ──

/**
 * What a summary keeps about one PDF it read, in 129's closed keys. `pages` holds one
 * tuple of numbers per page read, PAGE_TUPLE in order, and a final row with page 0 for the
 * document itself, whose attachments slot is its embedded files: numbers because 129 allows
 * no new key and no free string, so what the summary names survives a later read without a
 * migration. `unscanned`: pages the model gave no transcription for, so I4 never read them.
 */
export const PAGE_TUPLE = ['page', 'small_print', 'comments', 'attachments', 'filled_fields', 'unscanned', 'split'] as const

export interface PdfManifestFacts { page_count: number; pages_read: number; pages: number[][] }

export function pdfFacts(read: PdfRead, unscanned: ReadonlySet<number> = new Set()): PdfManifestFacts {
  const flag = (b: boolean) => (b ? 1 : 0)
  return {
    page_count: read.head.inspection.pageCount,
    pages_read: read.head.pagesRead,
    pages: [
      ...read.pages.map((p) => [
        p.page, flag(p.smallPrint), p.unseen.comments, p.unseen.attachments, p.unseen.filledFields,
        flag(unscanned.has(p.page)), flag(p.split),
      ]),
      [0, 0, 0, read.head.inspection.embeddedFiles, 0, 0, 0],
    ],
  }
}

/** What the summary says about one PDF it read: drawn by draw.ts from fixed copy. */
export interface PdfInfo {
  pageCount: number
  pagesRead: number
  smallPrintPages: number[]
  /** Cut into side by side pieces. */
  splitPages: number[]
  /** Never transcribed, so never scanned for a call instruction. */
  unscannedPages: number[]
  comments: number
  attachments: number
  filledFields: number
  embeddedFiles: number
}

/** Back from a stored manifest entry; null when the entry is not a PDF's or is malformed. */
export function pdfInfoOf(entry: unknown): PdfInfo | null {
  const e = entry && typeof entry === 'object' ? entry as Record<string, unknown> : null
  if (!e || e.kind !== 'pdf' || !isCount(e.page_count) || !isCount(e.pages_read) || !Array.isArray(e.pages)) return null
  // Exactly the shape pdfFacts writes, or none (CUL-3073 adversarial pass 1): a damaged entry
  // that still type-checks (a missing page row, a flag of 2, pages_read past page_count) would
  // drop its page warnings silently; read as none, the PDF draws its check-all line instead.
  if (e.page_count < 1 || e.pages_read !== Math.min(e.page_count, PDF_PAGES_READ) || e.pages.length !== e.pages_read + 1) return null
  const flagsAt = [1, 5, 6] // small_print, unscanned, split: 0 or 1
  const rowsSound = e.pages.every((row, i) => Array.isArray(row) && row.length === PAGE_TUPLE.length &&
    row[0] === (i < (e.pages_read as number) ? i + 1 : 0) && flagsAt.every((k) => row[k] === 0 || row[k] === 1))
  if (!rowsSound) return null
  const info: PdfInfo = {
    pageCount: e.page_count,
    pagesRead: e.pages_read,
    smallPrintPages: [],
    splitPages: [],
    unscannedPages: [],
    comments: 0,
    attachments: 0,
    filledFields: 0,
    embeddedFiles: 0,
  }
  for (const row of e.pages) {
    if (!Array.isArray(row) || row.length !== PAGE_TUPLE.length || !row.every(isCount)) return null
    const [page, small, comments, attachments, filled, unscanned, split] = row as number[]
    if (page === 0) {
      info.embeddedFiles += attachments
      continue
    }
    if (small === 1) info.smallPrintPages.push(page)
    if (unscanned === 1) info.unscannedPages.push(page)
    if (split === 1) info.splitPages.push(page)
    info.comments += comments
    info.attachments += attachments
    info.filledFields += filled
  }
  return info
}
