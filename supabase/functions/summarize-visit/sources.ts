// summarize-visit: the privileged reads (CUL-3024; spec §7.2 steps 3 to 7, §4.3, §4.4;
// privacy brief §J.3 items 4 to 9).
//
// EVERY READ NAMES ITS COLUMNS AND ITS SUBJECT. Each query is keyed on the visit AND the
// verified pet, and keeps `deleted_at IS NULL`. The clinic and vet name columns are never
// selected (§7.2 step 3), so they cannot reach the model or a response.
//
// FILES (step 4). The ticked ids are queried with all five predicates: the id in the
// ticked set, linked to this visit, of this pet, not deleted, and (step 5) a key of exactly
// `{verified pet}/{row id}.{ext}` before any Storage call. A foreign, missing, deleted or
// unlinked id simply does not come back, and is dropped silently and identically (T8). A
// multi-page group is read whole or not at all: a ticked page brings in every live page of
// its group linked to this visit.
//
// BYTES (step 6, §4.3, CUL-3043). Each picture is fetched twice through the one checked
// door: once raw, to measure its size, sniff its real type and hash it (the hash covers
// the bytes downloaded, never the row), and once through the strip and downscale
// transform, which is the ONLY form ever sent. There is no raw fallback: a transform that
// fails refuses the summary. Routing is by the sniffed bytes; a row whose stored type
// disagrees with its bytes is refused. HEIC and PDF are refused here, before the cap is
// charged and before anything is sent (PDF is PR-08b).
//
// Nothing here logs or returns a path, a signed URL or a byte.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { checkedDownload, vetDocumentShape } from '../_shared/storageKey.ts'
import { parseQuestions, type QuestionRow } from './validate.ts'

export const VET_DOCUMENTS_BUCKET = 'nyx-vet-documents'
export const MAX_FILES = 6
export const MAX_PICTURES = 20
export const MAX_FILE_BYTES = 15 * 1024 * 1024
export const DOWNSCALE_EDGE_PX = 1568
// Claude's per-image base64 ceiling, as the photo reads hold it (incident-analysis.ts).
export const MAX_IMAGE_BASE64 = 5_242_880

export type SourceRefusal = 'file_unsupported' | 'file_limit' | 'file_unreadable' | 'not_found'

export interface VisitText {
  notes: string | null
  visitedAt: string
  reason: string | null
  questions: QuestionRow[]
  /** The live booking holding the questions, if any (124: one home per visit). */
  appointmentId: string | null
  /** Every question's text and noted answer from every home, undeduplicated: the set 129's
   *  visit_summary_quotes_found searches, so the read's quote check asks what the trigger asks. */
  questionFields: string[]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The visit's notes, date, reason and questions. Read only after permission (§7.1). */
export async function readVisitText(admin: SupabaseClient, visitId: string, petId: string): Promise<VisitText | 'not_found'> {
  try {
    // visit-read: anyContact — the one visit the owner tapped, read after permission, whatever its channel
    const v = await admin.from('vet_visits').select('notes, questions, visited_at, reason')
      .eq('id', visitId).eq('pet_id', petId).is('deleted_at', null).maybeSingle()
    const visit = v.data as { notes?: unknown; questions?: unknown; visited_at?: unknown; reason?: unknown } | null
    if (v.error || !visit) return 'not_found'
    const b = await admin.from('vet_appointments').select('id, questions')
      .eq('vet_visit_id', visitId).eq('pet_id', petId).is('deleted_at', null)
      .order('id', { ascending: true })
    if (b.error) return 'not_found'
    const bookings = (Array.isArray(b.data) ? b.data : []) as { id?: unknown; questions?: unknown }[]
    // A visit with a booking keeps its questions on the booking (124); a visit with none
    // keeps them on itself. Both are read so a question is never lost to a mid-move row.
    const questions = [
      ...bookings.flatMap((r) => parseQuestions(r.questions)),
      ...parseQuestions(visit.questions),
    ]
    const seen = new Set<string>()
    const questionFields = [...bookings.map((r) => r.questions), visit.questions].flatMap((raw) =>
      Array.isArray(raw)
        ? raw.flatMap((e) => {
          const r = e && typeof e === 'object' ? e as Record<string, unknown> : {}
          return [r.text, r.answer].filter((f): f is string => typeof f === 'string')
        })
        : [])
    return {
      notes: typeof visit.notes === 'string' && visit.notes.length > 0 ? visit.notes : null,
      visitedAt: typeof visit.visited_at === 'string' ? visit.visited_at : '',
      reason: typeof visit.reason === 'string' && visit.reason.trim().length > 0 ? visit.reason : null,
      questions: questions.filter((q) => (seen.has(q.id) ? false : (seen.add(q.id), true))),
      appointmentId: typeof bookings[0]?.id === 'string' ? (bookings[0].id as string) : null,
      questionFields,
    }
  } catch {
    return 'not_found'
  }
}

export interface FileRow {
  id: string
  document_group_id: string
  title: string | null
  kind: string
  storage_path: string
  mime_type: string
  page_index: number
}

// Both file reads name the same seven columns, as literals so guards/visitReaders.test.ts
// can pin them.
/** Every live file linked to this visit, of this pet: for the left-out list and group
 *  expansion. */
export async function readLinkedFiles(admin: SupabaseClient, visitId: string, petId: string): Promise<FileRow[] | null> {
  try {
    const r = await admin.from('vet_documents').select('id, document_group_id, title, kind, storage_path, mime_type, page_index')
      .eq('vet_visit_id', visitId).eq('pet_id', petId).is('deleted_at', null)
      .order('document_group_id', { ascending: true }).order('page_index', { ascending: true })
      // The app's order within a group (lib/vetDocumentDetail.ts: page_index, created_at),
      // then id so a tie cannot flip between reads. Two PDFs regrouped into one entry both
      // sit at page_index 0, and the summary's "PDF 2" must be the second the owner sees
      // (CUL-3068 adversarial pass 1).
      .order('created_at', { ascending: true }).order('id', { ascending: true })
    if (r.error || !Array.isArray(r.data)) return null
    return r.data as FileRow[]
  } catch {
    return null
  }
}

/** The ticked ids, with all five predicates; then every live page of each ticked group. */
export async function readTickedFiles(
  admin: SupabaseClient,
  visitId: string,
  petId: string,
  ticked: readonly string[],
  linked: readonly FileRow[],
): Promise<FileRow[] | null> {
  const ids = ticked.filter((id) => typeof id === 'string' && UUID.test(id))
  if (ids.length === 0) return []
  try {
    const r = await admin.from('vet_documents').select('id, document_group_id, title, kind, storage_path, mime_type, page_index')
      .in('id', ids).eq('vet_visit_id', visitId).eq('pet_id', petId).is('deleted_at', null)
    if (r.error || !Array.isArray(r.data)) return null
    const rows = (r.data as FileRow[]).filter((d) => isStorageKeyFor(petId, d))
    const groups = new Set(rows.map((d) => d.document_group_id))
    return linked.filter((d) => groups.has(d.document_group_id) && isStorageKeyFor(petId, d))
  } catch {
    return null
  }
}

function isStorageKeyFor(petId: string, d: FileRow): boolean {
  return typeof d.storage_path === 'string' && typeof d.id === 'string' &&
    // The checked door re-tests this before every Storage call; filtering here keeps a
    // bad row from counting toward a limit or a manifest.
    d.storage_path.split('/').length === 2 &&
    d.storage_path.toLowerCase().startsWith(`${petId.toLowerCase()}/${d.id.toLowerCase()}.`)
}

export function groupCount(files: readonly FileRow[]): number {
  return new Set(files.map((f) => f.document_group_id)).size
}

type Sniffed = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'application/pdf' | 'unknown'

/** What the bytes are, never what the row says (§4.4). */
export function sniff(bytes: Uint8Array): Sniffed {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp'
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) return 'application/pdf'
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11])
    if (/^(heic|heix|hevc|heim|heis|hevm|hevs|mif1|msf1|avif)$/.test(brand)) return 'image/heic'
  }
  return 'unknown'
}

/** Chunked base64 (the photo reads' encoder, incident-analysis.ts, without importing that
 *  module's whole pipeline into this function's deploy). */
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Raw bytes through the checked door, for measuring, sniffing and hashing only. Never sent.
 *  `gone` is a CERTAIN absence: the key fails its shape, or Storage answers not found. Any
 *  other failure is `unknown`, which never deletes a stored summary (rls-privacy-reviewer,
 *  CUL-3024 finding 1: a Storage blip must not cost the owner a summary). */
export type Raw = { bytes: Uint8Array } | { gone: true } | { unknown: true }

function isNotFound(err: unknown): boolean {
  // Only the object's own absence: Storage's 404 with "Object not found". A bare 400, a
  // gateway error or "Tenant not found" / "Bucket not found" is a platform fault, which is
  // unknown and never deletes a summary (rls-privacy-reviewer pass 2, finding 1).
  const e = err as { status?: unknown; statusCode?: unknown; message?: unknown; error?: unknown; code?: unknown } | null
  const code = String(e?.statusCode ?? e?.status ?? '')
  const msg = String(e?.message ?? '')
  const tag = String(e?.error ?? e?.code ?? '')
  return (code === '404' && /object not found/i.test(msg)) || /^(?:not_found|NoSuchKey)$/.test(tag) && /object/i.test(msg)
}

export async function rawBytes(admin: SupabaseClient, petId: string, d: FileRow): Promise<Raw> {
  try {
    const r = await checkedDownload(admin, VET_DOCUMENTS_BUCKET, d.storage_path, vetDocumentShape(petId, d.id))
    if (r.refused) return { gone: true }
    if (r.error || !r.data) return isNotFound(r.error) ? { gone: true } : { unknown: true }
    return { bytes: new Uint8Array(await r.data.arrayBuffer()) }
  } catch {
    return { unknown: true }
  }
}

// What a metadata-stripping transform must not hand back: a JPEG APP1 Exif segment, or a
// PNG eXIf / text chunk. The strip rests on the platform's transform; this refuses the file
// in code if the platform ever returns metadata (rls-privacy-reviewer residual, CUL-3024).
function u32(b: Uint8Array, i: number, little: boolean): number {
  return little
    ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0
    : ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
}
const tag4 = (b: Uint8Array, i: number) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3])

/** True when a picture still carries metadata: a JPEG APP1 (Exif or XMP) or APP13 segment
 *  before its scan, a PNG eXIf or text chunk, or a WebP EXIF or XMP chunk. Walked by
 *  structure, not searched by bytes (rls-privacy-reviewer pass 2: XMP and WebP EXIF passed
 *  a byte search). An unparseable structure counts as carrying metadata. */
export function carriesMetadata(b: Uint8Array): boolean {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 4 <= b.length) {
      if (b[i] !== 0xff) return true
      const marker = b[i + 1]
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue }
      if (marker === 0xda || marker === 0xd9) return false
      if (marker === 0xe1 || marker === 0xed) return true
      const len = (b[i + 2] << 8) | b[i + 3]
      if (len < 2) return true
      i += 2 + len
    }
    return false
  }
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50) {
    let i = 8
    while (i + 8 <= b.length) {
      const len = u32(b, i, false)
      const type = tag4(b, i + 4)
      if (['eXIf', 'tEXt', 'iTXt', 'zTXt'].includes(type)) return true
      if (type === 'IEND') return false
      i += 12 + len
    }
    return false
  }
  if (b.length >= 12 && tag4(b, 0) === 'RIFF' && tag4(b, 8) === 'WEBP') {
    let i = 12
    while (i + 8 <= b.length) {
      const type = tag4(b, i)
      if (type === 'EXIF' || type === 'XMP ') return true
      const len = u32(b, i + 4, true)
      i += 8 + len + (len % 2)
    }
    return false
  }
  return true
}

export interface Picture {
  document_id: string
  hash: string
  bytes: number
  image: { data: string; mediaType: 'image/jpeg' | 'image/png' | 'image/webp' }
}

/** One file, checked, hashed, and fetched through the transform for sending. */
export async function readPicture(admin: SupabaseClient, petId: string, d: FileRow): Promise<Picture | SourceRefusal> {
  // The stored type routes nothing; it must agree with the bytes, and only the two types
  // the transform takes are read in this row.
  if (d.mime_type !== 'image/jpeg' && d.mime_type !== 'image/png') return 'file_unsupported'
  const got = await rawBytes(admin, petId, d)
  if (!('bytes' in got) || got.bytes.length === 0) return 'file_unreadable'
  const raw = got.bytes
  if (raw.length > MAX_FILE_BYTES) return 'file_limit'
  const kind = sniff(raw)
  if (kind !== d.mime_type) return 'file_unsupported'
  const hash = `sha256:${await sha256Hex(raw)}`
  try {
    const t = await checkedDownload(admin, VET_DOCUMENTS_BUCKET, d.storage_path, vetDocumentShape(petId, d.id), {
      transform: { width: DOWNSCALE_EDGE_PX, height: DOWNSCALE_EDGE_PX, resize: 'contain' },
    })
    if (t.error || !t.data) return 'file_unreadable'
    const out = new Uint8Array(await t.data.arrayBuffer())
    const sent = sniff(out)
    if (sent !== 'image/jpeg' && sent !== 'image/png' && sent !== 'image/webp') return 'file_unreadable'
    if (carriesMetadata(out)) return 'file_unreadable'
    const data = bytesToBase64(out)
    if (data.length > MAX_IMAGE_BASE64) return 'file_unreadable'
    return { document_id: d.id, hash, bytes: raw.length, image: { data, mediaType: sent } }
  } catch {
    return 'file_unreadable'
  }
}

/** The hash of a file's bytes as they are now; 'gone' when certainly absent; null when the
 *  read failed for any other reason (unknown, never a reason to delete). */
export async function currentHash(admin: SupabaseClient, petId: string, d: FileRow): Promise<string | 'gone' | null> {
  const r = await rawBytes(admin, petId, d)
  if ('gone' in r) return 'gone'
  if ('unknown' in r) return null
  return r.bytes.length > 0 ? `sha256:${await sha256Hex(r.bytes)}` : 'gone'
}

const KIND_TITLES: Record<string, string> = {
  lab_result: 'Lab result',
  vaccination: 'Vaccination record',
  visit_summary: 'Visit summary',
  imaging: 'Imaging',
  prescription: 'Prescription',
  referral: 'Referral',
  invoice_estimate: 'Invoice',
  insurance: 'Insurance',
  correspondence: 'Letter',
  other: 'Paperwork',
}

/** Whether this function can read a page at all, by its stored type: a photo, or a PDF since
 *  PR-08b. The read itself still checks the bytes (readPicture, pdf.ts readPdfHead). A page an
 *  older summary could not read is stored `refused` with no kind, and marks that summary out of
 *  date once this answers yes for it (freshness.ts). */
export function sendable(d: Pick<FileRow, 'mime_type'>): boolean {
  return d.mime_type === 'image/jpeg' || d.mime_type === 'image/png' || d.mime_type === 'application/pdf'
}

/** A file's section title: the owner's own title, else a word for its kind. */
export function fileTitle(d: Pick<FileRow, 'title' | 'kind'>): string {
  return d.title && d.title.trim().length > 0 ? d.title : (KIND_TITLES[d.kind] ?? 'Paperwork')
}
