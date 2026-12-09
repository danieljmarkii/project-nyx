// summarize-visit: one visit's notes, questions and photographed paperwork, sorted into a
// summary where every line opens the words it came from (CUL-3024; spec
// docs/nyx-visit-summary-requirements.md §3, §4.2, §7.2, §7.3, §8, §10).
//
// THREE ACTIONS
//   plan       What the sheet says before the tap (CUL-3029): each linked PDF's pages and
//              pictures, or why it cannot be read. Gated to entitlement; never the cap.
//   summarize  The owner's tap (I5: nothing runs by itself). Gate (gate.ts), then the
//              reads (sources.ts), the cap, one model call (model.ts), the validator
//              (validate.ts), the write, a hash re-check, and the drawn summary (draw.ts).
//   read       Flag and ownership only, so a stored summary stays readable with AI off
//              (§7.4). Every file the summary read is hashed again; a file whose bytes
//              changed, or that is gone, deletes the row (CUL-3043: a byte replacement
//              leaves the row untouched, so the hash is the only witness, and words that
//              left a source are never kept in a stored quote, §4.3). Then I4 runs on the
//              notes as they are NOW and the summary is drawn. Then freshness.ts (CUL-3027,
//              §4.3): a quoted word gone from its source deletes the row and answers "no
//              summary"; otherwise the server says whether it is out of date and what changed,
//              and hands back what was read last time so Update reopens with those ticks.
//
// AN UPDATE IS A SUMMARIZE (§4.3). Same gate, same cap, same write: the upsert replaces the
// stored row only once the new one passes, so a failed update leaves the earlier one.
//
// THE WRITE IS ONE STATEMENT (§7.2 step 8). An upsert keyed on the visit is one
// transaction, and migration 129's BEFORE trigger locks the visit, every file read and
// every live booking FOR SHARE and refuses unless all are live and every quote is still
// found. A delete that lands first refuses the write (`source_gone`); one that lands
// during it waits, and its own trigger then removes the row. A failed update leaves the
// earlier summary in place (§4.3). Team call (Dir. of Engineering, CUL-3024): upsert,
// not delete-then-insert, which needs an RPC; 129's header shows either deadlock outcome
// keeps no row past its source.
//
// RESPONSES carry the drawn summary or a reason code. Never a signed URL, a byte, a
// storage path, a model error or a rejected line (§7.2 step 7). LOGS carry ids, counts and
// codes only, through log.ts (step 9).

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { drawSummary, type FileInfo } from './draw.ts'
import {
  readConfig,
  readConsent,
  readOwnership,
  recordUsage,
  VISIT_SUMMARY_COPY_VERSION,
} from './gate.ts'
import { judgeStale, type Manifest, previousOf, quotesGone } from './freshness.ts'
import { logEvent } from './log.ts'
import { callModel, type ModelImage, SUMMARY_MODEL } from './model.ts'
import {
  drawPdf,
  isPdfRow,
  makeRenderer,
  type PdfHead,
  pdfFacts,
  type PdfInfo,
  pdfInfoOf,
  type PdfRead,
  readPdfHead,
  type Renderer,
} from './pdf.ts'
import {
  currentHash,
  type FileRow,
  fileTitle,
  groupCount,
  MAX_FILES,
  MAX_PICTURES,
  type Picture,
  readLinkedFiles,
  readPicture,
  readTickedFiles,
  readVisitText,
  sendable,
  sha256Hex,
  type VisitText,
} from './sources.ts'
import { fileTextKey, questionLines, type ReadFile, scanFileTexts, type StoredLine, validateModelOutput } from './validate.ts'

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

export interface Deps {
  /** The caller's client (carries the JWT) and the service-role client. */
  clients(authHeader: string): { user: SupabaseClient; admin: SupabaseClient }
  /** render-pdf-page, called as the owner (pdf.ts). Absent: every PDF fails closed as
   *  unreadable, never read short. */
  renderer?(authHeader: string): Renderer
  fetchImpl?: typeof fetch
}

/** Most PDFs a plan opens: the sheet offers six files a summary, so twelve leaves room for
 *  the ones it holds back, and bounds the work one tap can start. Past it, a PDF is reported
 *  unchecked and the sheet holds it back (loud: never ticked on a guess). */
export const MAX_PLAN_PDFS = 12

const NO_RENDERER: Renderer = { inspect: () => Promise.resolve('failed'), piece: () => Promise.resolve('failed') }

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: CORS_HEADERS })
}

// A 4xx also carries the reason as `error`: the deploy check reads a JSON body with a
// string `error` and no `code` as the function itself answering, and anything else as the
// gateway (scripts/edge-deploy/verify.ts functionError; CUL-3049). `ok` and `reason` are
// what the app reads, so they stay as they were.
function refusal(reason: string, status: number): Response {
  const clientError = status >= 400 && status < 500
  return json(clientError ? { ok: false, reason, error: reason } : { ok: false, reason }, status)
}

function refuse(reason: string, visit: string | null, status = 200): Response {
  logEvent({ event: 'refused', reason, ...(visit ? { visit } : {}) })
  return refusal(reason, status)
}

interface Body {
  action?: unknown
  visit_id?: unknown
  read?: { notes?: unknown; questions?: unknown; document_ids?: unknown }
  /** What the owner unticked on the sheet (CUL-3027). Only these are "left out": anything else
   *  linked and not read (still uploading, past a limit, not on that phone yet) is stored as
   *  `new`, so it marks the summary out of date and Update reopens it ticked. Absent (an older
   *  app): nothing counts as left out, the loud reading. */
  left_out?: { notes?: unknown; questions?: unknown; document_ids?: unknown }
}

async function hashText(text: string): Promise<string> {
  return `sha256:${await sha256Hex(new TextEncoder().encode(text))}`
}

/** The hashes of nothing to read, as the manifest writes them: empty notes, no questions. */
async function emptyHashes(): Promise<{ notes: string; questions: string }> {
  return { notes: await hashText(''), questions: await hashText(JSON.stringify([])) }
}

/** `linked` gives the file its place among every file linked to the visit, in the read's
 *  order (the app's, per group): a PDF the owner left out still holds its number (CUL-3068). */
function fileInfo(d: FileRow, linked: readonly FileRow[], pdf?: PdfInfo | null): FileInfo {
  return {
    document_id: d.id, group_id: d.document_group_id, title: fileTitle(d),
    position: linked.findIndex((l) => l.id === d.id),
    ...(d.mime_type === 'application/pdf' ? { isPdf: true } : {}), ...(pdf ? { pdf } : {}),
  }
}

function pdfInfoOfRead(read: PdfRead, unscanned?: ReadonlySet<number>): PdfInfo | null {
  return pdfInfoOf({ kind: 'pdf', ...pdfFacts(read, unscanned) })
}

/** Delete a summary, but only the version this request judged (a newer write is kept).
 *  'kept' is a delete that matched nothing: another phone wrote a newer summary meanwhile,
 *  or 129's trigger got there first. The caller never reads it as "no summary". */
async function deleteSummary(admin: SupabaseClient, visitId: string, petId: string, updatedAt: string): Promise<'deleted' | 'kept' | 'failed'> {
  try {
    const { data, error } = await admin.from('vet_visit_summaries').delete()
      .eq('vet_visit_id', visitId).eq('pet_id', petId).eq('updated_at', updatedAt)
      .select('vet_visit_id')
    const status = error ? 'failed' : Array.isArray(data) && data.length > 0 ? 'deleted' : 'kept'
    logEvent({ event: 'delete', visit: visitId, status: status === 'deleted' ? 'done' : status === 'kept' ? 'no_summary' : 'failed' })
    return status
  } catch {
    logEvent({ event: 'delete', visit: visitId, status: 'failed' })
    return 'failed'
  }
}

export function makeHandler(deps: Deps) {
  const inner = handle(deps)
  // Every unexpected throw lands here and is logged through log.ts as a code, never left to
  // the runtime's default handler, which would print the error itself (rls-privacy-reviewer
  // residual, CUL-3024).
  return async (req: Request): Promise<Response> => {
    try {
      return await inner(req)
    } catch {
      logEvent({ event: 'failed', reason: 'failed' })
      return json({ ok: false, reason: 'failed' }, 500)
    }
  }
}

function handle(deps: Deps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })
    if (req.method !== 'POST') return refuse('bad_request', null, 405)
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return refusal('unauthorized', 401)

    let body: Body
    try {
      body = await req.json() as Body
    } catch {
      return refuse('bad_request', null, 400)
    }
    const action = body?.action === 'read' ? 'read'
      : body?.action === 'summarize' ? 'summarize'
      : body?.action === 'plan' ? 'plan'
      : null
    if (!action) return refuse('bad_request', null, 400)

    const { user, admin } = deps.clients(authHeader)
    let uid: string
    try {
      const { data, error } = await user.auth.getUser()
      if (error || !data?.user?.id) return refusal('unauthorized', 401)
      uid = data.user.id
    } catch {
      return refusal('unauthorized', 401)
    }

    // 0. The flag, before any read of the owner's.
    const config = await readConfig(admin, uid)
    if (!config.flagOn) return refuse('flag_off', null)

    // 1. Ownership, ids only, one uniform not found.
    const owned = await readOwnership(admin, uid, body.visit_id)
    if (owned === 'not_found') return refuse('not_found', null, 404)
    logEvent({ event: 'start', step: action, visit: owned.visitId, pet: owned.petId })

    if (action === 'read') return await readAction(admin, owned.visitId, owned.petId, owned.petName)

    // 2. Permission, before any note, question or file (§7.1).
    if (!(await readConsent(admin, uid))) return refuse('consent_needed', owned.visitId)
    // 3. Entitlement (§8). A failed config read never reaches here (the flag fails closed).
    if (config.entitled !== true) return refuse('not_entitled', owned.visitId)

    const renderer = deps.renderer ? deps.renderer(authHeader) : NO_RENDERER
    if (action === 'plan') return await planAction(admin, owned.visitId, owned.petId, renderer)

    const read = body.read ?? {}
    if (typeof read.notes !== 'boolean' || typeof read.questions !== 'boolean' ||
        !Array.isArray(read.document_ids) || read.document_ids.length > 64) {
      return refuse('bad_request', owned.visitId, 400)
    }
    const out = body.left_out ?? {}
    if ((out.notes !== undefined && typeof out.notes !== 'boolean') ||
        (out.questions !== undefined && typeof out.questions !== 'boolean') ||
        (out.document_ids !== undefined && (!Array.isArray(out.document_ids) || out.document_ids.length > 64 ||
          !out.document_ids.every((id) => typeof id === 'string')))) {
      return refuse('bad_request', owned.visitId, 400)
    }
    const ownerOut = new Set((out.document_ids ?? []) as string[])

    const text = await readVisitText(admin, owned.visitId, owned.petId)
    if (text === 'not_found') return refuse('not_found', null, 404)
    const linked = await readLinkedFiles(admin, owned.visitId, owned.petId)
    if (!linked) return refuse('source_gone', owned.visitId)
    const files = await readTickedFiles(admin, owned.visitId, owned.petId, read.document_ids as string[], linked)
    if (!files) return refuse('source_gone', owned.visitId)
    if (groupCount(files) > MAX_FILES || files.length > MAX_PICTURES) return refuse('file_limit', owned.visitId)

    // Every file is checked, hashed and drawn before the cap is charged, so a refused file
    // costs the owner nothing and nothing is sent (§4.4). A PDF is inspected first and its
    // pictures counted per page and piece against the 20 (CUL-3046 ruling a); a count that
    // cannot be had refuses the summary (fails closed), never sends it short.
    const heads = new Map<string, PdfHead>()
    let pictureCount = 0
    for (const f of files) {
      if (!isPdfRow(f)) { pictureCount += 1; continue }
      const h = await readPdfHead(admin, owned.petId, f, renderer)
      if (typeof h === 'string') return refuse(h, owned.visitId)
      heads.set(f.id, h)
      pictureCount += h.pictures
    }
    if (pictureCount > MAX_PICTURES) return refuse('file_limit', owned.visitId)

    const pictures: Picture[] = []
    const pdfs: PdfRead[] = []
    for (const f of files) {
      const h = heads.get(f.id)
      if (h) {
        const r = await drawPdf(h, renderer)
        if (typeof r === 'string') return refuse(r, owned.visitId)
        pdfs.push(r)
      } else {
        const p = await readPicture(admin, owned.petId, f)
        if (typeof p === 'string') return refuse(p, owned.visitId)
        pictures.push(p)
      }
    }
    // One file number per row, in the order read; a PDF's pages and pieces share its number.
    const reads: { document_id: string; hash: string }[] = files.map((f) => {
      const h = heads.get(f.id)
      return h ? { document_id: f.id, hash: h.hash } : { document_id: f.id, hash: pictures.find((p) => p.document_id === f.id)!.hash }
    })
    const images: ModelImage[] = []
    const readFiles: ReadFile[] = []
    files.forEach((f, i) => {
      const pdf = pdfs.find((r) => r.head.document_id === f.id)
      if (pdf) {
        for (const piece of pdf.pieces) {
          images.push({ index: i + 1, data: piece.data, mediaType: 'image/jpeg', page: piece.page, piece: piece.piece, pieces: piece.pieces })
        }
        readFiles.push({ index: i + 1, document_id: f.id, pages: pdf.pages.map((p) => p.page) })
      } else {
        const p = pictures.find((x) => x.document_id === f.id)!
        images.push({ index: i + 1, data: p.image.data, mediaType: p.image.mediaType })
        readFiles.push({ index: i + 1, document_id: f.id })
      }
    })

    // A linked PDF not read and not left out by the owner: the sheet held it back. One this
    // function cannot read (locked, broken, too large) is `refused` with its kind, so it never
    // makes this summary out of date; one held back only by a limit is `new` (CUL-3027). Asked
    // before the cap, and bounded like the plan: past MAX_PLAN_PDFS a PDF is `new`, the loud
    // reading (rls-privacy-reviewer residual 1).
    const unreadStatus = new Map<string, 'refused' | 'new'>()
    let unreadChecked = 0
    for (const d of linked) {
      if (files.some((f) => f.id === d.id) || ownerOut.has(d.id) || !isPdfRow(d)) continue
      if (unreadChecked++ >= MAX_PLAN_PDFS) { unreadStatus.set(d.id, 'new'); continue }
      const h = await readPdfHead(admin, owned.petId, d, renderer)
      unreadStatus.set(d.id, typeof h === 'string' && h !== 'file_unreadable' ? 'refused' : 'new')
    }

    const notes = read.notes ? text.notes : null
    let lines: StoredLine[] = []
    const unscanned = new Map<string, Set<number>>()
    if (notes !== null || images.length > 0) {
      // 4. The cap, last, because it increments. One count per summary (the PM's go on
      // CUL-3029, reading a): the 20 picture budget above is what is counted per page.
      const cap = await recordUsage(user, owned.petId, config.caps)
      if (cap !== 'ok') return refuse(cap, owned.visitId)

      const result = await callModel(notes, images, deps.fetchImpl)
      if ('failed' in result) {
        logEvent({ event: 'failed', reason: 'model_failed', visit: owned.visitId, model_status: typeof result.failed === 'number' ? result.failed : 0 })
        return json({ ok: false, reason: 'model_failed' })
      }
      const validated = validateModelOutput(result.input, notes, readFiles)
      lines = validated.lines
      // I4 on each file's transcription, a PDF's pages joined in order: a call span no drawn
      // call line covers becomes a pointer line of its own, unchecked like every file line (§3 I4).
      lines = [...lines, ...scanFileTexts(validated.fileText.values(), lines)]
      // A page read with no transcription was never scanned for when to call: named (fileLines).
      for (const r of pdfs) {
        unscanned.set(r.head.document_id, new Set(r.pages.map((p) => p.page)
          .filter((page) => !validated.fileText.has(fileTextKey(r.head.document_id, page)))))
      }
      logEvent({ event: 'done', step: 'validate', visit: owned.visitId, kept: lines.length, dropped: validated.dropped, calls: lines.filter((l) => l.kind === 'call').length })
    }
    if (read.questions) lines = [...lines, ...questionLines(text.questions)]

    const readIds = reads.map((r) => r.document_id)
    const manifest = {
      version: 1,
      // `left_out` only for what the owner unticked; anything else not read is `new` (CUL-3027,
      // adversarial pass 1: a file still uploading was recorded as the owner's choice, never
      // marked the summary out of date, and reopened unticked).
      notes: { status: read.notes ? 'read' : out.notes === true ? 'left_out' : 'new', hash: await hashText(text.notes ?? '') },
      questions: { status: read.questions ? 'read' : out.questions === true ? 'left_out' : 'new', hash: await hashText(JSON.stringify(text.questions)) },
      ...(text.appointmentId ? { appointment: { id: text.appointmentId } } : {}),
      files: [
        ...pictures.map((p) => ({ id: p.document_id, status: 'read', kind: 'photo', hash: p.hash, bytes: p.bytes })),
        ...pdfs.map((r) => ({ id: r.head.document_id, status: 'read', kind: 'pdf', hash: r.head.hash, bytes: r.head.size, ...pdfFacts(r, unscanned.get(r.head.document_id)) })),
        ...linked.filter((d) => !readIds.includes(d.id)).map((d) => {
          if (ownerOut.has(d.id)) return { id: d.id, status: 'left_out' }
          const held = unreadStatus.get(d.id)
          if (held === 'refused') return { id: d.id, status: 'refused', kind: 'pdf' }
          return { id: d.id, status: sendable(d) ? 'new' : 'refused' }
        }),
      ],
    }

    // The bytes are hashed again BEFORE the write, so a file replaced during the model call
    // refuses with the earlier summary untouched (§4.3; rls-privacy-reviewer finding 2). A
    // read that fails for any other reason also refuses, and also leaves it untouched.
    for (const r of reads) {
      const d = files.find((f) => f.id === r.document_id)!
      const now = await currentHash(admin, owned.petId, d)
      if (now === null) return refuse('file_unreadable', owned.visitId)
      if (now !== r.hash) return refuse('source_gone', owned.visitId)
    }

    const write = await writeSummary(admin, owned.visitId, owned.petId, lines, manifest, readIds)
    if (write.status !== 'ok') return refuse(write.status, owned.visitId)

    // ... and once more after the commit, for the window the first check cannot see
    // (CUL-3043). The delete names the version this request wrote, so a newer summary
    // written meanwhile by another phone is never removed by this one (finding 3). A read
    // that fails here keeps the row: the next read action re-checks every file.
    for (const r of reads) {
      const d = files.find((f) => f.id === r.document_id)!
      const now = await currentHash(admin, owned.petId, d)
      if (now !== null && now !== r.hash) {
        // No version to name: delete nothing (a newer row may stand); the next read re-checks.
        if (write.updatedAt) await deleteSummary(admin, owned.visitId, owned.petId, write.updatedAt)
        return refuse('source_gone', owned.visitId)
      }
    }

    const summary = draw(lines, text, read.notes, read.questions,
      files.map((f) => {
        const pdf = pdfs.find((r) => r.head.document_id === f.id)
        return fileInfo(f, linked, pdf ? pdfInfoOfRead(pdf, unscanned.get(pdf.head.document_id)) : null)
      }),
      linked.filter((d) => !readIds.includes(d.id)).map((d) => fileInfo(d, linked)), owned.petName)
    logEvent({ event: 'done', step: 'summarize', visit: owned.visitId, lines: lines.length, files: reads.length, pictures: images.length, scan: summary.scan.length })
    return json({ ok: true, summary: { ...summary, previous: previousOf(manifest as Manifest, await emptyHashes(), linked.map((d) => d.id)) } })
  }
}

function draw(
  lines: readonly StoredLine[],
  text: VisitText,
  notesRead: boolean,
  questionsRead: boolean,
  filesRead: FileInfo[],
  filesLeftOut: FileInfo[],
  petName: string,
) {
  return drawSummary({
    lines,
    notes: text.notes,
    notesRead,
    questionsRead,
    questions: text.questions.map((q) => ({ id: q.id, text: q.text, answer: q.answer })),
    filesRead,
    filesLeftOut,
    visitedAt: text.visitedAt,
    reason: text.reason,
    petName,
  })
}

async function writeSummary(
  admin: SupabaseClient,
  visitId: string,
  petId: string,
  lines: StoredLine[],
  manifest: Record<string, unknown>,
  readIds: string[],
): Promise<{ status: 'ok'; updatedAt?: string } | { status: 'source_gone' | 'write_refused' }> {
  try {
    const { data, error } = await admin.from('vet_visit_summaries').upsert({
      vet_visit_id: visitId,
      pet_id: petId,
      lines,
      manifest,
      read_document_ids: readIds,
      model: SUMMARY_MODEL,
      copy_version: VISIT_SUMMARY_COPY_VERSION,
    }, { onConflict: 'vet_visit_id' }).select('updated_at').single()
    if (!error) {
      const at = (data as { updated_at?: unknown } | null)?.updated_at
      return { status: 'ok', ...(typeof at === 'string' ? { updatedAt: at } : {}) }
    }
    // 129's messages are constants (C-31); the code is read, never logged.
    const message = typeof error.message === 'string' ? error.message : ''
    return { status: message.includes('source_gone') ? 'source_gone' : 'write_refused' }
  } catch {
    return { status: 'write_refused' }
  }
}

/**
 * What the sheet needs before the tap (spec §4.4: "the sheet says which files and pages will
 * be read, before the owner taps"; mock B3). For each live PDF linked to this visit: how many
 * pictures it takes from the 20, how many pages it has and how many are read, or why it
 * cannot be read. Gated like a summary up to entitlement (flag, ownership, permission,
 * entitlement) and never the cap: it sends nothing to the model and stores nothing. Ids,
 * counts and codes only; never a byte, a title or a path.
 */
async function planAction(admin: SupabaseClient, visitId: string, petId: string, renderer: Renderer): Promise<Response> {
  const linked = await readLinkedFiles(admin, visitId, petId)
  if (!linked) return refuse('failed', visitId)
  // Through the five predicates and the key shape check, exactly as a summary reads them.
  const rows = await readTickedFiles(admin, visitId, petId, linked.filter(isPdfRow).map((d) => d.id), linked)
  if (!rows) return refuse('failed', visitId)
  const pdfs: Record<string, unknown>[] = []
  for (const d of rows.filter(isPdfRow)) {
    if (pdfs.length >= MAX_PLAN_PDFS) {
      pdfs.push({ document_id: d.id, refusal: 'file_unreadable' })
      continue
    }
    const h = await readPdfHead(admin, petId, d, renderer)
    pdfs.push(typeof h === 'string'
      ? { document_id: d.id, refusal: h }
      : { document_id: d.id, pictures: h.pictures, page_count: h.inspection.pageCount, pages_read: h.pagesRead })
  }
  logEvent({ event: 'done', step: 'plan', visit: visitId, files: pdfs.length })
  return json({ ok: true, plan: { pdfs } })
}

async function readAction(admin: SupabaseClient, visitId: string, petId: string, petName: string): Promise<Response> {
  let row: { lines?: unknown; manifest?: unknown; read_document_ids?: unknown; updated_at?: unknown } | null
  try {
    const r = await admin.from('vet_visit_summaries').select('lines, manifest, read_document_ids, updated_at')
      .eq('vet_visit_id', visitId).eq('pet_id', petId).maybeSingle()
    if (r.error) return refuse('failed', visitId)
    row = r.data
  } catch {
    return refuse('failed', visitId)
  }
  if (!row) {
    logEvent({ event: 'done', step: 'read', visit: visitId, status: 'no_summary' })
    return json({ ok: true, summary: null })
  }
  const updatedAt = typeof row.updated_at === 'string' ? row.updated_at : undefined
  const text = await readVisitText(admin, visitId, petId)
  const linked = await readLinkedFiles(admin, visitId, petId)
  if (text === 'not_found' || !linked) return refuse('failed', visitId)

  const manifest = (row.manifest && typeof row.manifest === 'object' ? row.manifest : {}) as Manifest
  const readIds = Array.isArray(row.read_document_ids) ? (row.read_document_ids as string[]) : []
  const hashes = new Map((Array.isArray(manifest.files) ? manifest.files : [])
    .filter((f) => f && f.status === 'read' && typeof f.id === 'string' && typeof f.hash === 'string')
    .map((f) => [f.id as string, f.hash as string]))

  // CUL-3043: every file read must still be here, linked, and hold the same bytes. Only a
  // CERTAIN answer deletes: the row gone or unlinked, the object not found, or different
  // bytes. A read that fails for any other reason keeps the summary and says so
  // (rls-privacy-reviewer finding 1: with AI off, a deleted summary cannot be rewritten).
  for (const id of readIds) {
    const d = linked.find((f) => f.id === id)
    const expected = hashes.get(id)
    const now = d && expected ? await currentHash(admin, petId, d) : 'gone'
    if (now === null) return refuse('file_unreadable', visitId)
    if (now !== expected) {
      if (updatedAt) await deleteSummary(admin, visitId, petId, updatedAt)
      return refuse('source_gone', visitId)
    }
  }

  const lines = (Array.isArray(row.lines) ? row.lines : []) as StoredLine[]
  // §4.3: words the summary quotes are gone from where they came from. The row goes, never
  // drawn. Only a delete that removed this version answers "no summary". One that cannot name
  // its version, failed, or matched nothing (a newer summary written meanwhile by another phone,
  // which may carry a call line) is said as a failure, so the next read draws whatever stands:
  // never "no summary" over a row that may still be there, and never the row with the words in
  // it (rls-privacy-reviewer pass 1, blocking 1).
  if (quotesGone(lines, text)) {
    if (!updatedAt || (await deleteSummary(admin, visitId, petId, updatedAt)) !== 'deleted') return refuse('failed', visitId)
    logEvent({ event: 'done', step: 'read', visit: visitId, status: 'quote_gone' })
    return json({ ok: true, summary: null })
  }
  const stale = judgeStale(manifest, {
    appointmentId: text.appointmentId,
    linked,
    hashes: { notes: await hashText(text.notes ?? ''), questions: await hashText(JSON.stringify(text.questions)) },
  }, fileTitle, sendable)
  // "Not in what was read" names every linked file this summary did not read, whether the owner
  // left it out or it could not be sent (§4.2 item 7).
  const leftOutIds = new Set(linked.map((d) => d.id).filter((id) => !readIds.includes(id)))
  const entries = Array.isArray(manifest.files) ? manifest.files : []
  const summary = draw(
    lines,
    text,
    manifest.notes?.status === 'read',
    manifest.questions?.status === 'read',
    linked.filter((d) => readIds.includes(d.id)).map((d) => fileInfo(d, linked, pdfInfoOf(entries.find((e) => e && e.id === d.id)))),
    linked.filter((d) => leftOutIds.has(d.id)).map((d) => fileInfo(d, linked)),
    petName,
  )
  logEvent({ event: 'done', step: 'read', visit: visitId, lines: lines.length, scan: summary.scan.length, ...(stale ? { status: 'stale' } : {}) })
  return json({ ok: true, summary: { ...summary, ...(stale ? { stale } : {}), previous: previousOf(manifest, await emptyHashes(), linked.map((d) => d.id)) } })
}

if (import.meta.main) {
  Deno.serve(makeHandler({
    renderer(authHeader: string) {
      return makeRenderer(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, authHeader)
    },
    clients(authHeader: string) {
      return {
        user: createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
          global: { headers: { Authorization: authHeader } },
        }),
        admin: createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!),
      }
    },
  }))
}
