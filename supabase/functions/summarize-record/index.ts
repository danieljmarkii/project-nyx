// summarize-record: facts in, checked words out (CUL-3338; docs/nyx-record-requirements.md §6).
//
// TWO ACTIONS, both behind the same gate (gate.ts: permission, flag, ownership)
//   read    The stored answer, only while it still holds. It never calls a model. The page asks
//           this on open, and draws its plain version whenever there is no answer (§6.1 rule 8).
//   write   Writes a new one when it is due: the stored one is older than a day and the record
//           has moved, or there is none (§6.2). It answers a status, never words, so what the
//           page draws has always passed every check `read` makes.
//
// THE COUNTING IS HERE, NOT IN THE REQUEST. The body names a pet, a zone and what the phone has
// not sent yet. It carries no fact, because a fact the caller could write is not one the app
// computed (§6.1 rule 1).
//
// `read` RETURNS NOTHING UNLESS ALL OF THESE HOLD (CUL-3338's privacy list):
//   1. both yeses, today's wording, and the wording the row was written under;
//   2. the page's warning is known, and is the same one the answer was written beside;
//   3. every quoted entry is live and still says its quote;
//   4. the facts, rebuilt from the live record as of the answer's own moment, hash the same;
//   5. nothing newer it would hide (`takesDown`: all but an ordinary meal, dose or stool), and the same
//      last visit and trials;
//   6. the facts built now require nothing the answer was not asked for (the last meal's date), and
//      no meal has come since an answer that gives that date, and every "the last on" is still the last.
// The line on a note of blood rests on an entry `note_quotes` does not name, so deleting that entry leaves
// the line stored until the next request finds the facts changed. It is never served stale.
// A failure of 1, 3 or 4 means the row holds words that are no longer true or allowed, so it is
// deleted (that version only). 2, 5 and 6 only hide it: the words were true when written.
//
// A FAILURE IS SILENT. The page gets a reason code and nothing else: no error text, no draft.

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { dayKeyFromIndex, localDayIndex, resolveIanaZone } from '../../../lib/utils.ts'
import { lastStands, MAX_AGE_MS } from '../../../lib/recordSummaryEntries.ts'
import { readRecordReadingConsent } from '../_shared/aiConsent.ts'
import { ANSWER_VERSION, type Answer, checkDraft } from './check.ts'
import { buildSheet, contextOf, mealsBack, newerSign, owesMore, type PetRecord, type Sheet, type Warning } from './facts.ts'
import { type Owned, readConfig, readOwnership, RECORD_READING_COPY_VERSION, recordUsage } from './gate.ts'
import { logEvent } from './log.ts'
import { callModel, MAX_DRAFTS, secondLookPasses, secondLookRequest, WRITER_MODEL, writerRequest } from './model.ts'
import { notesStand, readRecord, readWarnings, warningPrint } from './sources.ts'

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

export interface Deps {
  clients(authHeader: string): { user: SupabaseClient; admin: SupabaseClient }
  fetchImpl?: typeof fetch
  now?(): number
}

export const DAY_MS = 86_400_000
export { MAX_AGE_MS }

const json = (body: unknown, status = 200): Response => Response.json(body, { status, headers: CORS_HEADERS })

// A 4xx carries `error` too: the deploy check reads that as the function itself answering
// (summarize-visit's `refusal`, CUL-3049).
function none(reason: string, pet: string | null, status = 200): Response {
  logEvent({ event: 'refused', reason, ...(pet ? { pet } : {}) })
  return json({ ok: false, reason, ...(status >= 400 && status < 500 ? { error: reason } : {}) }, status)
}

function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`
}

/** What the answer rests on. The whole sheet, so a fact it didn't cite counts too: the model
 *  chose its words having seen it. */
export async function sheetHash(sheet: Sheet, warnings: readonly string[]): Promise<string> {
  const bytes = new TextEncoder().encode(canonical({ v: ANSWER_VERSION, sheet, warnings }))
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The first element of the stored `facts`: when, where and beside what the answer was written. */
interface Scope { id: 'scope'; as_of: string; tz: string; warnings: string[] }
interface Stored { facts_hash: string; answer: Answer; scope: Scope; quotes: { event_id: string; quote: string }[]; copy_version: string; written_at: string }

function storedOf(row: Record<string, unknown>): Stored | null {
  const answer = row.answer as Answer | undefined
  const scope = (Array.isArray(row.facts) ? row.facts[0] : null) as Scope | null
  if (answer?.version !== ANSWER_VERSION || scope?.id !== 'scope' || !Number.isFinite(Date.parse(scope.as_of)) ||
      resolveIanaZone(scope.tz) === null || !Array.isArray(scope.warnings) || !Array.isArray(row.note_quotes) ||
      typeof row.facts_hash !== 'string' || typeof row.written_at !== 'string' || !Number.isFinite(Date.parse(row.written_at))) return null
  return { facts_hash: row.facts_hash, answer, scope, quotes: row.note_quotes as Stored['quotes'], copy_version: String(row.copy_version), written_at: row.written_at }
}

/** The row, `null` for none, or 'failed'. */
async function readRow(admin: SupabaseClient, petId: string): Promise<Record<string, unknown> | null | 'failed'> {
  try {
    const { data, error } = await admin.from('record_summaries')
      .select('facts_hash, answer, facts, note_quotes, copy_version, written_at').eq('pet_id', petId).maybeSingle()
    return error ? 'failed' : (data as Record<string, unknown> | null)
  } catch {
    return 'failed'
  }
}

/** Deletes the version judged, never a newer one another phone's request wrote meanwhile. */
async function deleteRow(admin: SupabaseClient, petId: string, row: Record<string, unknown>): Promise<void> {
  try {
    const { error } = await admin.from('record_summaries').delete().eq('pet_id', petId).eq('written_at', row.written_at)
    logEvent({ event: error ? 'failed' : 'deleted', pet: petId })
  } catch {
    logEvent({ event: 'failed', reason: 'deleted', pet: petId })
  }
}

type Judged = { hold: true } | { hold: false; reason: string; remove: boolean }

/** Checks 2 to 6 of the header, over one stored answer. */
export async function judge(s: Stored, rec: PetRecord, warnings: readonly Warning[], nowMs: number): Promise<Judged> {
  const asOfMs = Date.parse(s.scope.as_of)
  const live = new Map(rec.entries.map((e) => [e.id, e.note]))
  if (!s.quotes.every((q) => live.get(q.event_id)?.includes(q.quote))) return { hold: false, reason: 'quote_gone', remove: true }
  const print = warningPrint(warnings)
  if (JSON.stringify(print) !== JSON.stringify(s.scope.warnings)) return { hold: false, reason: 'out_of_date', remove: false }
  const built = buildSheet(rec, { asOfMs, tz: s.scope.tz }, warnings)
  if (!built.ok || await sheetHash(built.sheet, print) !== s.facts_hash) return { hold: false, reason: 'facts_changed', remove: true }
  if (nowMs - asOfMs > MAX_AGE_MS || newerSign(rec, asOfMs, nowMs) || contextOf(rec, asOfMs, s.scope.tz) !== contextOf(rec, nowMs, s.scope.tz)) {
    return { hold: false, reason: 'out_of_date', remove: false }
  }
  const segs = [...s.answer.summary, ...s.answer.more, ...s.answer.notes.map((n) => n.body)].flat()
  if (segs.some((x) => x.last && !lastStands(x.last, rec.entries, { asOfMs, nowMs, tz: s.scope.tz }))) return { hold: false, reason: 'out_of_date', remove: false }
  const today = buildSheet(rec, { asOfMs: nowMs, tz: s.scope.tz }, warnings)
  if (!today.ok || owesMore(built.sheet, today.sheet) || mealsBack(built.sheet, rec, asOfMs, nowMs)) return { hold: false, reason: 'out_of_date', remove: false }
  return { hold: true }
}

export function makeHandler(deps: Deps) {
  const inner = handle(deps)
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
    if (req.method !== 'POST') return none('bad_request', null, 405)
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return none('unauthorized', null, 401)
    let body: { action?: unknown; pet_id?: unknown; timezone?: unknown; unsent_rows?: unknown }
    try {
      body = await req.json()
    } catch {
      return none('bad_request', null, 400)
    }
    const action = body?.action === 'read' || body?.action === 'write' ? body.action : null
    const tz = resolveIanaZone(typeof body?.timezone === 'string' ? body.timezone : null)
    // `unsent_rows` is asked for outright: a page that forgot it would read as "all sent".
    if (!action || tz === null || typeof body.unsent_rows !== 'boolean') return none('bad_request', null, 400)

    const { user, admin } = deps.clients(authHeader)
    let uid: string
    try {
      const { data, error } = await user.auth.getUser()
      if (error || !data?.user?.id) return none('unauthorized', null, 401)
      uid = data.user.id
    } catch {
      return none('unauthorized', null, 401)
    }

    // 1. Permission, before anything of the owner's is read.
    if (!(await readRecordReadingConsent(admin, uid, RECORD_READING_COPY_VERSION))) return none('consent_needed', null)
    // 2. The flag.
    const config = await readConfig(admin, uid)
    if (!config.flagOn) return none('flag_off', null)
    // 3. Ownership, before any other service role read.
    const owned = await readOwnership(admin, uid, body.pet_id)
    if (owned === 'not_found') return none('not_found', null, 404)
    logEvent({ event: 'start', step: action, pet: owned.petId })

    // The phone holds entries this server has not got (Ask's rule, CUL-1982): the record is short,
    // and what is missing may be the symptom.
    if (body.unsent_rows) return none('unsent', owned.petId)

    const row = await readRow(admin, owned.petId)
    if (row === 'failed') return none('failed', owned.petId)
    if (row === null && action === 'read') return none('no_summary', owned.petId)

    const nowMs = deps.now ? deps.now() : Date.now()
    const signal = await readWarnings(admin, owned.petId, nowMs)
    if (signal === null) return none('warning_unread', owned.petId)
    const warnings = signal.list
    const rec = await readRecord(admin, owned)
    if (rec === null) return none('record_incomplete', owned.petId)

    let stored: Stored | null = null
    let held: Judged | null = null
    if (row !== null) {
      stored = storedOf(row)
      held = stored === null ? { hold: false, reason: 'malformed', remove: true }
        : stored.copy_version !== RECORD_READING_COPY_VERSION ? { hold: false, reason: 'stale_wording', remove: true }
        : await judge(stored, rec, warnings, nowMs)
      if (!held.hold && held.remove) { await deleteRow(admin, owned.petId, row); stored = null }
    }
    if (action === 'read') {
      if (!stored || !held || !held.hold) return none(held && !held.hold ? held.reason : 'no_summary', owned.petId)
      logEvent({ event: 'done', step: 'read', pet: owned.petId })
      // The zone the days were counted in: in another one a late entry is another day's (criterion 20).
      return json({ ok: true, answer: stored.answer, as_of: stored.scope.as_of, timezone: stored.scope.tz, signal_at: signal.builtAt })
    }
    if (stored && held) {
      const asOfMs = Date.parse(stored.scope.as_of)
      if (nowMs - asOfMs < DAY_MS) return none('fresh', owned.petId)
      if (held.hold && !rec.entries.some((e) => e.ms > asOfMs)) return none('unchanged', owned.petId)
    }
    return await write(deps, user, admin, uid, owned, rec, warnings, { nowMs, tz }, config.caps)
  }
}

async function write(
  deps: Deps, user: SupabaseClient, admin: SupabaseClient, uid: string, owned: Owned, rec: PetRecord,
  warnings: readonly Warning[], at: { nowMs: number; tz: string }, caps: { daily: number; monthly: number },
): Promise<Response> {
  const built = buildSheet(rec, { asOfMs: at.nowMs, tz: at.tz }, warnings)
  if (!built.ok) return none(built.reason, owned.petId)
  const sheet = built.sheet
  if (sheet.facts.length === 0) return none('thin', owned.petId)

  // 4. The cap, last.
  const cap = await recordUsage(user, owned.petId, caps)
  if (cap !== 'ok') return none(cap, owned.petId)

  // Asked before EVERY request, not once: a run can last two minutes, and a no given in it stops
  // the next one (criterion 19; rls-privacy-reviewer pass 1, B1). So does a deleted note.
  // A dose or a meal deleted in those two minutes can still be counted in the next request: accepted,
  // since the row is dropped at its first read (the facts no longer match).
  const notes = sheet.facts.flatMap((f) => (f.quote ? [f.quote] : []))
  const mayNotSend = async (): Promise<'consent_needed' | 'source_gone' | null> =>
    !(await readRecordReadingConsent(admin, uid, RECORD_READING_COPY_VERSION)) ? 'consent_needed'
      : !(await notesStand(admin, owned.petId, notes)) ? 'source_gone' : null

  let checked: Extract<ReturnType<typeof checkDraft>, { ok: true }> | null = null
  let refused: { draft: unknown; reasons: string[] } | null = null
  let drafts = 0
  while (checked === null && drafts < MAX_DRAFTS) {
    drafts++
    const stop = await mayNotSend()
    if (stop) return none(stop, owned.petId)
    const reply = await callModel(writerRequest(sheet, refused), deps.fetchImpl)
    if (!reply.ok) { logEvent({ event: 'failed', reason: 'model_failed', pet: owned.petId, model_status: reply.status }); return json({ ok: false, reason: 'model_failed' }) }
    const c = checkDraft(sheet, reply.json)
    if (c.ok) checked = c
    else refused = { draft: reply.json, reasons: c.reasons }
  }
  if (checked === null) { logEvent({ event: 'refused', reason: 'rejected', pet: owned.petId, drafts }); return json({ ok: false, reason: 'rejected' }) }

  const stop = await mayNotSend()
  if (stop) return none(stop, owned.petId)
  const look = await callModel(secondLookRequest(checked.lines, warnings), deps.fetchImpl)
  if (!look.ok) { logEvent({ event: 'failed', reason: 'model_failed', step: 'second_look', pet: owned.petId, model_status: look.status }); return json({ ok: false, reason: 'model_failed' }) }
  if (!secondLookPasses(look.json, checked.lines.length)) return none('second_look', owned.petId)

  const print = warningPrint(warnings)
  const scope: Scope = { id: 'scope', as_of: new Date(at.nowMs).toISOString(), tz: at.tz, warnings: print }
  const row = {
    pet_id: owned.petId,
    facts_hash: await sheetHash(sheet, print),
    answer: checked.answer,
    facts: [scope, ...checked.facts],
    note_quotes: checked.quotes,
    model: WRITER_MODEL,
    copy_version: RECORD_READING_COPY_VERSION,
  }
  // Postgres refuses this character while parsing, before any trigger, and quotes the text around
  // it in the error (PR-14's privacy pass). `tidy` removes it from every name; this is the wall.
  if (JSON.stringify(row).includes('\\u0000')) return none('malformed', owned.petId)

  // The yes again, now: the calls took seconds, and 137's guard asks a third time at the write.
  if (!(await readRecordReadingConsent(admin, uid, RECORD_READING_COPY_VERSION))) return none('consent_needed', owned.petId)
  try {
    const { error } = await admin.from('record_summaries').upsert(row, { onConflict: 'pet_id' })
    if (error) {
      // 137's messages are constants. Only which one it was is kept; `details` can hold the row.
      const m = typeof error.message === 'string' ? error.message : ''
      return none(m.includes('no_consent') ? 'no_consent' : m.includes('source_gone') ? 'source_gone' : 'write_refused', owned.petId)
    }
  } catch {
    return none('write_refused', owned.petId)
  }
  logEvent({ event: 'done', step: 'write', pet: owned.petId, facts: sheet.facts.length, lines: checked.lines.length, drafts })
  return json({ ok: true, written: dayKeyFromIndex(localDayIndex(at.nowMs, at.tz)) })
}

if (import.meta.main) {
  Deno.serve(makeHandler({
    clients(authHeader: string) {
      return {
        user: createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } }),
        admin: createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!),
      }
    },
  }))
}
