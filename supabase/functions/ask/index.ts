// Supabase Edge Function — ask  (B-228, PR A4; requirements §5, §6, §7, §9)
//
// Culprit's first open-ended conversational surface: owner-initiated Q&A over THIS pet's
// own logged record ("how many times has she vomited this month?", "what's her weight
// doing?"). Architecture (§5.1): the model PLANS over a CLOSED toolset → the deterministic
// tools EXECUTE → the model PHRASES an already-true result → `validateAnswer` GATES the
// sentence. The model NEVER computes a number and NEVER authors a query (no text-to-SQL).
//
// This file is the I/O shell (mirroring generate-signal/index.ts). The pure layers are:
//   • ask/tools.ts   — the read-only deterministic tool cores (A3).
//   • ask/answer.ts  — the model toolset, dispatch, validator, deflections, provenance,
//                      component descriptors, and the pure cap/credit decisions (A4).
// It runs with the CALLER'S JWT so RLS enforces pet ownership on every read (no service
// role in THIS file). A8's live photo read (read_photo) is the one write-triggering touch,
// and it rides the shipped analyze-vomit / analyze-stool path — invoked over HTTP with the
// caller's own JWT, so the invoked function does its OWN ownership gate + cap + service-role
// storage fetch/write-back. This file never holds the service role.
//
// Flow (§5.1):
//   OPTIONS/CORS → auth header → JWT verify → OWNERSHIP GATE (uniform 404, BEFORE any cap
//   increment or model call — the B-354 PR 3 pattern) → flag check (§8, fail-closed) →
//   PRE-model cap gate (§9: per-conversation bound + the monthly conversation-credit cap,
//   read-not-incremented — D9) → increment ask_message (COST grain, every model call) →
//   fetch the working set (RLS-scoped) → Sonnet tool-loop (the four-way plan contract) →
//   validateAnswer + the second reader (judge.ts; either refusing → template fallback) → on a SUBSTANTIVE answer commit
//   ask_conversation (VALUE grain, D9) → typed 200.
//
// SAFETY: never-reassure / intake-≠-preference / no-diagnosis are enforced structurally by
// answer.ts's validator + the deflection taxonomy, not by the prompt alone (§7.6 — function
// beats disclaimers). Cached photo-reads relay through the scoped recall tools; LIVE photo
// reads (read_photo, A8) run through the shipped analyze-vomit/-stool machinery and are
// relayed via the SAME override-aware projection — one read path, so Ask can never disagree
// with the event detail screen about what a photo showed (§6.2 / G5-extended-to-reads).

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { resolveAllowlistFlagFromRows } from '../_shared/flags.ts'
import { readAiBoundaryConsent, readRecordReadingConsent } from '../_shared/aiConsent.ts'
// Abort each Claude tool-loop call after a bounded timeout (CUL-258). Per-call, so a
// single hung iteration can't hold the function open; the loop stays bounded by
// MAX_TOOL_ITERATIONS.
import { fetchWithTimeout } from '../_shared/http.ts'
// CUL-989 — CUL-975's paged reader, shared with generate-report and generate-signal.
import { ASK_MEALS_SELECT, mapAskMealRows, type AskMealRowDb } from './meals.ts'
import { fetchAll, incompletePullNames } from '../_shared/pull.ts'
import { resolveIanaZone } from '../../../lib/utils.ts'
import { hasWarningField } from '../../../lib/savedInsight.ts'
import { intakeCorrectionOf, intakeCorrectionSentence, type IntakeCorrectionColumns } from '../../../lib/readCorrection.ts'
import { projectCachedRead, tierWordsOf } from './tools.ts'
import type {
  AskEventRow,
  AskMealRow,
  AskWeightRow,
  AskRegimenRow,
  AskDoseRow,
  AskFeedingArrangementRow,
  AskCachedReadRow,
} from './tools.ts'
import {
  ASK_MODEL,
  MAX_TOOL_ITERATIONS,
  MAX_CONTEXT_TURNS,
  MAX_RECALLED_EVENTS_PER_MESSAGE,
  MAX_LIVE_PHOTO_READS_PER_MESSAGE,
  MODEL_TOOLS,
  SYSTEM_PROMPT,
  GENERAL_SYSTEM_PROMPT,
  dispatchTool,
  planPhotoRead,
  buildPhotoReadResult,
  redactReadForModel,
  SCRUBBED_READ_HEADLINE,
  validateAnswer,
  trimLongDetail,
  CUT_OFF_LINE,
  stoppedOnNumber,
  markUnfinished,
  careNamesFrom,
  screenProvenanceZero,
  collectNumerals,
  buildProvenance,
  buildComponent,
  buildDeflection,
  sanitizeFollowups,
  leadingSafetyText,
  everySavedWarning,
  bothReads,
  warningsSince,
  isSubstantiveOutcome,
  conversationAlreadyCredited,
  priorAssistantTurns,
  resolvePreModelGate,
  resolveMessageCap,
  resolveAskCaps,
  computeResetsAt,
  type AskDataContext,
  type ValidateResult,
  type AskTurn,
  type AskAnswerBody,
  type AskOutcome,
  type ComponentDescriptor,
  type PhotoReadResult,
  type PhotoReadIncident,
  modelTools,
  VISIT_RULE,
  WORDS_UNREAD_RULE,
  WORDS_UNREAD_LINE,
  WORDS_UNREAD_HEADLINE,
  priorTurnContent,
  withWarningsInHand,
  withStoredWarning,
  holdsWarning,
  leftOut,
  photoLineFor,
  screenPhotoWords,
  readAlready,
  RECALL_TOOLS,
  dropWordsDenials,
  asksAboutWords,
  screenedClarifier,
} from './answer.ts'
// CUL-3032 (§6.6): the visit summary, read by visits.ts with this caller's own client. This file
// names no vet table (guards/visitReaders.test.ts MUST_STAY_CLEAN).
import {
  ASK_VISIT_FLAG,
  MAX_VISIT_CALLS_PER_MESSAGE,
  buildVisitBlock,
  readVisitRecall,
  visitHeadline,
  visitResultForModel,
  type VisitRecallResult,
} from './visits.ts'
import { CALL_NOW, CALL_TODAY, callHeld, callInRefused, callInShown, dangerIn, illnessContextFrom, loudestCall, louderCall, missingFrom, NO_ILLNESS_CONTEXT, nowInDropped, refusedCall, saysCallNow, splitReply, vetCallIn } from './illness.ts'
import { judgeReply, readsAsNow, type JudgedCall, type JudgeInput, type JudgeVerdict } from './judge.ts'
import { readConsent as readVisitSummaryConsent, VISIT_SUMMARY_FLAG } from '../summarize-visit/gate.ts'
import { RECORD_READING_COPY_VERSION } from '../summarize-record/gate.ts'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const MS_PER_DAY = 86_400_000
// Same 180-day working-set window as generate-signal — generous for an Established
// correlation and the intake baseline, bounded so the read stays on the index.
const LOOKBACK_DAYS = 180
// ai_usage sentinel scope for the per-user grains (matches record_ai_usage's default).
const SENTINEL_SCOPE = '00000000-0000-0000-0000-000000000000'

// The two Track-2 usage grains (§9.1). ask_conversation = the monthly VALUE grain
// (committed only on a substantive answer, D9); ask_message = the per-model-call COST grain.
const CONVERSATION_KEY = 'ask_conversation'
const MESSAGE_KEY = 'ask_message'

const ASK_FLAG = 'ask_enabled'
const GENERAL_FLAG = 'ask_general_enabled'

const VISION_MAX_TOKENS = 1500 // planning + phrasing headroom for the tool loop

// ── Typed response bodies (§5.1) ──────────────────────────────────────────────────

function answerResponse(body: AskAnswerBody): Response {
  return Response.json({ ...body, success: true }, { headers: CORS_HEADERS })
}
/** `safetyLead` is the pet's live warning (CUL-3672). Null sends no field: an unread list is never told apart
 *  from a quiet one here, so nothing in the body may look like an answer about it. */
function capReachedResponse(grain: 'conversation' | 'message', cap: 'daily' | 'monthly', nowMs: number, safetyLead: string | null): Response {
  return Response.json(
    { cap_reached: true, grain, cap, function: grain === 'conversation' ? CONVERSATION_KEY : MESSAGE_KEY, resets_at: computeResetsAt(cap, nowMs), ...(safetyLead === null ? {} : { safetyLead }) },
    { headers: CORS_HEADERS },
  )
}
function featureDisabledResponse(): Response {
  return Response.json({ feature_disabled: true, function: 'ask' }, { headers: CORS_HEADERS })
}

// ── CUL-552 PR 2: the owner's AI consent ─────────────────────────────────────────────────

// Service-role client for the consent read only (migration 100 §5: the gate reads ai_consent
// through service_role, keyed on the verified uid). Every other read stays on the caller's
// RLS-scoped client.
function serviceClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
}

// The declined answer: the consent_off deflection, led by the engine's live safety finding.
// Reads only the pet's freshest Signal cache row (RLS-scoped). Never throws.
export async function consentOffAnswer(client: SupabaseClient, petId: string, petName: string): Promise<AskAnswerBody> {
  return { ...buildDeflection('consent_off', petName), safetyLead: await cachedSafetyLead(client, petId, petName), conversationCredited: false }
}

// The one read of the saved warnings in Ask (CUL-3527). Null is "could not read": an error, a throw, or
// a saved value that is not a list. It is never an empty list, which is the engine saying nothing.
async function readSavedFindings(client: SupabaseClient, petId: string): Promise<AskDataContext['engineFindingsRaw']> {
  try {
    const { data, error } = await client.from('ai_signals').select('findings').eq('pet_id', petId).order('generated_at', { ascending: false }).limit(1)
    if (error) throw new Error(error.message)
    const findings = mapEngineFindings(data)
    if (findings === null) throw new Error('the saved findings are not a list')
    return findings
  } catch (err) {
    console.warn('ask: the saved warnings could not be read:', err instanceof Error ? err.message : String(err))
    return null
  }
}

type Saved = AskDataContext['engineFindingsRaw']

/** The longest a reply waits for one more look at the saved warnings, once it has a read of them. */
export const SECOND_READ_MS = 1_000
/** The longest it waits in all, for a first read still on its way or for the only one, and for each count
 *  read before a limit is decided. */
export const ONLY_READ_MS = 4_000

/** The longest a reply waits for its credit to be saved: a warning saved meanwhile is not in it (CUL-3673). */
export const CREDIT_SAVE_MS = 500

/** What `work` gives, or null once `ms` is up. It is left running, never cancelled. `work` must not reject. */
async function inTime<T>(work: Promise<T | null>, ms: number, what = 'a read of the saved warnings'): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`ask: ${what} took too long`)
      resolve(null)
    }, ms)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

// CUL-3544: the same read again, just before a reply goes out, and both together. `first` has its answer by
// then, unless something else failed while it was on its way: it is waited for to the longer limit, whatever
// the second one says, since the second may no longer hold its warning. A read that failed or is late adds
// nothing, and then what the other gave stands.
async function readSavedAgain(client: SupabaseClient, petId: string, first: Promise<Saved>): Promise<Saved> {
  const from = performance.now()
  const again = readSavedFindings(client, petId)
  const had = await inTime(first, ONLY_READ_MS)
  // A late first read never uses up the second one's own second: only the second may hold the newest warning.
  const left = Math.max(0, ONLY_READ_MS - (performance.now() - from))
  return bothReads(had, await inTime(again, had === null ? left : Math.min(SECOND_READ_MS, left)))
}

// The engine's live safety finding alone, for a reply that goes out before any record read (consent off, a
// refused entry, a withheld suggestion, a limit) or because one failed. A failed or late read leads with nothing and needs no words of
// its own (CUL-3522): each of those replies says only that Ask is not answering and why, with no count,
// date or word about the pet that could read as "all quiet".
async function cachedSafetyLead(client: SupabaseClient, petId: string, petName: string): Promise<string | null> {
  return leadingSafetyText(await inTime(readSavedFindings(client, petId), ONLY_READ_MS), petName, Date.now())
}

// CUL-2004: the phone sends `refused_rows: true` when it holds an entry the server refused
// (`recordGapsForAskSql`, lib/syncQueue.ts). The server's copy is missing that entry until the owner
// saves it again or removes it, so Ask answers nothing over it, and says so in copy that names the
// fix. It declines BEFORE any cap read or increment: Ask stays closed until the owner acts, so a
// retry must not spend the daily message backstop either. Strictly `true`, as `unsent_rows` is.
export function refusedRowsClaimed(refusedRows: unknown): boolean {
  return refusedRows === true
}

// CUL-3456: the phone's mark on a suggestion that may quote a note. Only absent, null or false is no
// mark; a value this server cannot read counts as one, so it withholds rather than sends.
const notesMark = (v: unknown): boolean => v != null && v !== false

export async function refusedRowsAnswer(
  client: SupabaseClient,
  petId: string,
  petName: string,
  conversationCredited: boolean,
): Promise<AskAnswerBody> {
  return {
    ...buildDeflection('refused_rows', petName),
    safetyLead: await cachedSafetyLead(client, petId, petName),
    conversationCredited,
  }
}

// ── Usage I/O (§9) ────────────────────────────────────────────────────────────────

// Increment + read a per-user usage grain (§4.3). Null on RPC error → fail-open (the cap
// is an abuse backstop, not a billing gate). uid derived inside the SECURITY DEFINER RPC.
async function recordUsage(client: SupabaseClient, functionKey: string): Promise<number | null> {
  const { data, error } = await client.rpc('record_ai_usage', { p_function: functionKey, p_scope_id: null })
  if (error) {
    console.warn(`record_ai_usage(${functionKey}) failed — proceeding under cap:`, error.message)
    return null
  }
  const row = (Array.isArray(data) ? data[0] : data) as { day_count?: number; month_count?: number } | null
  return row && typeof row.month_count === 'number' && typeof row.day_count === 'number'
    ? (functionKey === CONVERSATION_KEY ? row.month_count : row.day_count)
    : null
}

// A use saved and counted, waited for only so long (CUL-3673). It is sent once and never cancelled or
// retried: a cut-off save may already have counted, so a second one could charge twice. Past the limit the
// runtime is asked to stay up until it lands, so a slow database does not leave use uncounted. A count that is
// late reads as one that failed: this question goes through and is still counted, and the limit holds again
// as soon as a count comes back in time.
async function saveUsage(client: SupabaseClient, functionKey: string, ms: number): Promise<number | null> {
  const save = recordUsage(client, functionKey).catch((err) => {
    console.warn(`ask: ${functionKey} could not be saved:`, err instanceof Error ? err.message : String(err))
    return null
  })
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (work: Promise<unknown>) => void } }).EdgeRuntime
  runtime?.waitUntil?.(save)
  return await inTime(save, ms, `saving ${functionKey}`)
}

// Read (WITHOUT incrementing) the caller's ask_conversation total for the current UTC
// month, for the D9 pre-answer conversation-credit gate. Owner-read RLS on ai_usage
// (migration 031). Null on error → the gate treats it as unread (don't block on it).
async function readConversationMonthCount(client: SupabaseClient, nowMs: number): Promise<number | null> {
  const d = new Date(nowMs)
  const monthStart = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
  const { data, error } = await client
    .from('ai_usage')
    .select('count')
    .eq('function', CONVERSATION_KEY)
    .eq('scope_id', SENTINEL_SCOPE)
    .gte('day', monthStart)
  if (error || !data) return null
  return (data as { count: number }[]).reduce((sum, r) => sum + (typeof r.count === 'number' ? r.count : 0), 0)
}

// ── The Claude tool-loop (§5.1) ─────────────────────────────────────────────────────

interface ClaudeContentBlock {
  type: string
  text?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
}
interface ClaudeMessage {
  role: 'user' | 'assistant'
  content: string | ClaudeContentBlock[]
}
interface ClaudeResponse {
  content?: ClaudeContentBlock[]
  stop_reason?: string
}

type Captured = { name: string; result: unknown }
interface LoopResult {
  body: AskAnswerBody
  /** The app's own words for this question, under any call the model's made, for `withSafetyLead` to say
   *  instead when a warning moved while the model wrote. Null when `body` holds no words of the model's. */
  ownWords: AskAnswerBody | null
  /** `body` stands in for words of the model's that were refused, so it says every saved warning. */
  refused: boolean
}

/** What the model wrote, judged: the body to send, whether it stands in for refused words, and the call owed
 *  if those words are not shown. Only `leave` makes one. */
declare const LEFT: unique symbol
interface Finished { body: AskAnswerBody; refused: boolean; call: string | null; readonly [LEFT]: true }

/** The second reader, and the larger model's reading of how urgent a reply only it refused was. */
interface Readers {
  judge: (input: JudgeInput) => Promise<JudgeVerdict | null>
  isNow: (input: JudgeInput) => Promise<boolean>
}

/** A call, or "now" where a saved warning, a photo's or the Signal's, already says now: no softer one is said
 *  beside it. */
function noSofterThanSaved(call: string | null, opened: readonly Captured[], ctx: AskDataContext): string | null {
  if (call === null || call === CALL_NOW) return call
  const saved = everySavedWarning(ctx.engineFindingsRaw, ctx.petName, Date.now()).callsNow
    || photoLineFor(opened, ctx, true).warnings.some((w) => `${w.call}.` === CALL_NOW)
  return saved ? CALL_NOW : call
}

/** The call over whatever stands in for refused words (CUL-3595): the loudest of what the lists and the second
 *  reader heard in them, never softer than a saved warning. Where only the second reader refused, there is always a call, and the
 *  larger model may raise it (CUL-3590). `parts` are the model's words as it wrote them. */
async function callOwed(
  parts: readonly string[],
  read: JudgeVerdict | null,
  // The second reader had something to read and gave no verdict.
  unread: boolean,
  readerOnly: boolean,
  opened: readonly Captured[],
  ctx: AskDataContext,
  isNow: () => Promise<boolean>,
): Promise<string | null> {
  const call = noSofterThanSaved(louderCall(readerOnly ? refusedCall(parts) : callInRefused(parts, unread), read?.call ?? 'none'), opened, ctx)
  return readerOnly && call !== CALL_NOW && (await isNow()) ? CALL_NOW : call
}

/** A reply with a call over it, or a photo's warning that is as loud. */
function withCall(reply: AskAnswerBody, call: string | null, opened: readonly Captured[], ctx: AskDataContext, danger: readonly string[] = []): AskAnswerBody {
  const said = call === null ? [...danger] : [loudestCall(call, photoLineFor(opened, ctx, true).warnings[0]), ...danger]
  if (said.length === 0 || said[0] === reply.headline) return reply
  const headline = reply.detail && reply.headline && !/[.?:…]$/.test(reply.headline) ? `${reply.headline}.` : reply.headline
  return { ...reply, headline: said[0], detail: [...said.slice(1), headline, reply.detail].filter(Boolean).join(' ') }
}

/** Everything the model wrote for the owner in one turn, whichever field or block it put it in. Its
 *  suggested questions are things to ask Ask, never advice. */
const NOT_PROSE: ReadonlySet<string> = new Set(['feature_tool', 'visit_line_ids', 'followups'])
const stringsIn = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : v !== null && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => (NOT_PROSE.has(k) ? [] : stringsIn(x))) : []
const wroteIn = (blocks: readonly ClaudeContentBlock[]): string[] =>
  blocks.flatMap((b) => (b?.type === 'text' ? stringsIn(b.text) : b?.name === 'provide_answer' || b?.name === 'decline' ? stringsIn(b.input) : []))

/** What an exit knows about the reply it is sending. */
interface Leaving {
  wrote: readonly string[]
  /** The model's words in `reply`, before a fixed line was put behind them. Absent: all of `reply`. */
  shows?: readonly string[]
  /** The model's words may not be shown at all, so a "today" is kept too. Otherwise only "now" is. */
  refused: boolean
  /** Refused: the call owed. Shown: the call owed if the reply is taken down later. */
  call: string | null
  danger?: readonly string[]
  /** What the second reader heard, where it read words that are not on the screen. */
  heard?: JudgedCall
}

/** THE ONE WAY OUT (CUL-3623). It listens for a call in every sentence the model wrote that `reply` does not
 *  show, whatever took it out, and says it in the app's words. So a screen, a trim or a replacement added
 *  before it has nothing to remember, and `Finished` can be made nowhere else. leave.test.ts walks every exit.
 *  `call` carries what all of its words asked for, for the one swap that comes later (`withSafetyLead`).
 *
 *  Where the words were not refused only a call now is kept: "ask your vet about portions" is no call today. */
function leave(reply: AskAnswerBody, out: Leaving, opened: readonly Captured[], ctx: AskDataContext): Finished {
  const finish = (body: AskAnswerBody, call: string | null): Finished => ({ body, refused: out.refused, call } as Finished)
  const shown = out.shows ?? [reply.headline, reply.detail]
  const lost = missingFrom(out.wrote, shown)
  const isNow = out.heard === 'now' || nowInDropped(lost)
  const later = isNow || nowInDropped(out.wrote) ? CALL_NOW : out.call
  if (out.refused) return finish(withCall(reply, noSofterThanSaved(louderCall(later, vetCallIn(lost) === null ? 'none' : 'today'), opened, ctx), opened, ctx, out.danger), later)
  // Said once: not over a reply that already tells them to.
  return finish(withCall(reply, isNow && !saysCallNow(shown) ? CALL_NOW : null, opened, ctx), later)
}

// Run the bounded planning loop. Returns a fully-formed answer body (an answer, a relayed-
// safety answer, a general answer, or a designed deflection). Never throws — a model/network
// failure yields the honest llm_unavailable deflection (non-substantive). `alreadyCredited`
// governs whether a substantive answer commits a new credit at the end (D9, decided by the
// caller after this returns).
export async function runAskLoop(
  client: SupabaseClient,
  ctx: AskDataContext,
  question: string,
  conversation: AskTurn[],
  generalEnabled: boolean,
  apiKey: string,
  model: string,
  visit: { on: boolean; petId: string } = { on: false, petId: '' },
  // CUL-3456: asked before each request, whether every yes this question runs on still stands (the
  // visit yes once a visit was read). No reader, no yes.
  mayStillSend: (visitRead: boolean) => Promise<boolean> = () => Promise.resolve(false),
): Promise<LoopResult> {
  const visitRecall = visit.on && visit.petId.length > 0
  const petName = ctx.petName
  // CUL-3032: every visit read this turn, whole (pointers included), for the server-built block.
  const visitResults: VisitRecallResult[] = []
  let visitCalls = 0
  // Every path out of the loop carries the visit block: a deflection keeps the fixed lines (a
  // paperwork call pointer, a later visit) and never a quote.
  // With no visit read the body is exactly what it was before this feature: no `visit` key.
  const withVisit = (body: AskAnswerBody): AskAnswerBody => {
    const { visit: v, ...rest } = body
    if (visitResults.length === 0) return rest
    return v ? body : { ...rest, visit: buildVisitBlock(visitResults, [], petName) }
  }
  // The model's words reach the owner in an answer (never beside a visit, whose text is all code's) and
  // in a clarifying question it wrote (`asksInItsWords`), not in the app's own one.
  const done = ({ body, refused, call }: Finished, asksInItsWords = false): LoopResult => ({
    body: withVisit(body),
    ownWords: asksInItsWords || (body.substantive && visitResults.length === 0)
      ? withVisit(withCall(inOurWords('llm_unavailable'), noSofterThanSaved(call, [...captured, ...unheard], ctx), [...captured, ...unheard], ctx))
      : null,
    refused,
  })
  // Prior turns (last ~6, S2) as plain text — the server holds no transcript; the client
  // passes the in-memory context (D8). Each turn is DELIMITED data, never an instruction
  // (§5.4 / §6.3 — the question AND any quoted note are untrusted input).
  //
  // CUL-3340: an earlier answer can quote a note Ask read under a yes the owner has since taken
  // back, and the phone sends that answer again with the next question. So without a standing yes
  // each earlier answer is a fixed stub, and so is a tapped suggestion that may quote a note
  // (CUL-3456); a follow-up still has the owner's own questions.
  const wordsAllowed = ctx.wordsAllowed === true
  const priorMessages: ClaudeMessage[] = conversation
    .slice(-MAX_CONTEXT_TURNS)
    .map((t) => ({ role: t.role, content: priorTurnContent(t, wordsAllowed) }))

  const messages: ClaudeMessage[] = [
    ...priorMessages,
    { role: 'user', content: `Question about ${petName} (${ctx.species}): ${question}` },
  ]

  // Every tool result captured this turn — the allowed-numeral union (D2/§5.4) + the
  // provenance/component source. Keyed by tool name (last-wins for featuring).
  const captured: Captured[] = []
  // What the model asked for and never got back: a look-up past the recall budget, or anything asked for
  // in the turn that ends the question. Its words cannot carry a warning there, so the code says it to the
  // owner. No result here is sent to the model, featured or counted.
  const unheard: Captured[] = []
  // The question ended without the model's words: every warning already read still goes out.
  const inOurWords = (reason: 'consent_unconfirmed' | 'llm_unavailable' | 'unsupported'): AskAnswerBody =>
    withWarningsInHand(buildDeflection(reason, petName), [...captured, ...unheard], ctx, !wordsAllowed)
  // Everything it wrote for the owner so far, an earlier turn's words too.
  const said: string[] = []
  const ended = (reason: Parameters<typeof inOurWords>[0]): LoopResult => done(leave(inOurWords(reason), { wrote: said, refused: false, call: null }, [...captured, ...unheard], ctx))
  // CUL-3558: the second reader. A no that landed while the answer was written stops it like any other
  // request; the lists then decide alone, as they do whenever it gives no verdict.
  const judge = async (input: JudgeInput): Promise<JudgeVerdict | null> =>
    input.texts.length > 0 && (await mayStillSend(visitResults.length > 0)) ? await judgeReply(input, apiKey) : null
  // With no standing yes the reply can't be read again, and what can't be read is a call now.
  const isNow = async (input: JudgeInput): Promise<boolean> =>
    (await mayStillSend(visitResults.length > 0)) ? await readsAsNow(input, apiKey) : true
  let sawSafetyFinding = false
  // Per-message scoped-recall budget (rls-privacy A4 residual a). Once the whole question has
  // surfaced this many scoped events (across all recall-family calls), further recall calls
  // return an empty, budget-exhausted result — so one question can't page the record.
  let recalledEvents = 0
  // Per-question live photo-read budget (A8): how many FRESH reads this question has
  // triggered (each = a vision call + a per-incident cap unit). A cached relay is free and
  // never counts. Bounds cost/abuse across the tool loop; the analyze_* 10/day cap backstops.
  let liveReadsUsed = 0

  for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
    // A no can land while a question is being answered, and `messages` already holds what it covers,
    // so the loop stops rather than going on without it (as summarize-record does).
    if (!(await mayStillSend(visitResults.length > 0))) return ended('consent_unconfirmed')
    let res: Response
    try {
      res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model,
          max_tokens: VISION_MAX_TOKENS,
          system: (generalEnabled ? GENERAL_SYSTEM_PROMPT : SYSTEM_PROMPT) + (visitRecall ? VISIT_RULE : '') + (wordsAllowed ? '' : WORDS_UNREAD_RULE),
          tools: modelTools(visitRecall, wordsAllowed),
          tool_choice: { type: 'any' }, // force a tool call each turn — never free prose
          messages,
        }),
      })
    } catch (err) {
      console.warn('ask: Claude fetch failed:', err instanceof Error ? err.message : String(err))
      return ended('llm_unavailable')
    }
    if (!res.ok) {
      console.warn(`ask: Claude API ${res.status}`)
      return ended('llm_unavailable')
    }
    let data: ClaudeResponse
    try {
      data = (await res.json()) as ClaudeResponse
      if (!Array.isArray(data?.content)) throw new Error('no content in the reply')
    } catch (err) {
      // A reply cut off partway is a failed request: the warnings already read still go out.
      console.warn('ask: Claude reply unreadable:', err instanceof Error ? err.message : String(err))
      return ended('llm_unavailable')
    }
    said.push(...wroteIn(data.content ?? []))
    const blocks = (data.content ?? []).filter((b) => b?.type === 'tool_use')
    if (blocks.length === 0) {
      // The model returned no tool call (shouldn't happen with tool_choice=any) → unsupported.
      return ended('unsupported')
    }

    // Terminal tools win: if the model asked to answer or decline, handle that now.
    const terminal = blocks.find((b) => b.name === 'provide_answer' || b.name === 'decline')
    if (terminal) {
      const cutOff = data.stop_reason === 'max_tokens'
      for (const b of blocks) {
        const name = b.name ?? ''
        if (RECALL_TOOLS.has(name)) unheard.push({ name, result: dispatchTool(name, b.input, ctx).result })
        if (name !== 'read_photo') continue
        const plan = planPhotoRead(ctx, String((b.input?.event_id as string) ?? ''), liveReadsUsed)
        const result = plan.action === 'run'
          ? photoReadOutcome(plan.eventId, plan.eventType, plan.incidentType, 'unavailable')
          : buildPhotoReadResult(plan)
        unheard.push({ name, result: withStoredWarning(result, ctx) })
      }
      if (terminal.name === 'decline') {
        const reason = String((terminal.input?.reason as string) ?? 'unsupported')
        const asked = typeof terminal.input?.clarifier === 'string' ? (terminal.input.clarifier as string) : null
        // CUL-3468: the same cut an answer gets. Nothing left means the app's own question is asked.
        const left = asked !== null && !wordsAllowed ? dropWordsDenials(asked) : (asked?.trim() ?? null)
        // Marked only once it has passed, so the screens read it as it was written.
        const marked = cutOff && left !== null && screenedClarifier(left) !== null ? markUnfinished('clarifier', left, terminal.input) : left
        // Cut off before it said why, or on a number: a failed reply, not a question the record can't answer.
        const failed = cutOff && (typeof terminal.input?.reason !== 'string' || normalizeDeclineReason(reason) !== reason || stoppedOnNumber(terminal.input))
        const why = failed ? 'llm_unavailable' : normalizeDeclineReason(reason)
        // CUL-3558: the second reader reads the model's question too. One it refuses is not asked, and goes
        // out as a refused answer does, with a call. One the lists refuse keeps any call it made (CUL-3595).
        // Sent with a reason that never shows a question, it is read for its call alone (CUL-3627). Not beside
        // "general", whose question goes to no reader.
        const asksIt = why === 'ambiguous' || failed
        const its = left && why !== 'general' ? splitReply(left, NO_ILLNESS_CONTEXT) : []
        const toRead: JudgeInput = { question, petName, mode: captured.length === 0 ? 'general' : 'data', texts: its.map((s) => ({ kind: 'clarifying_question' as const, ...s })) }
        const read = await judge(toRead)
        const listsPass = screenedClarifier(marked) !== null
        const readerOnly = asksIt && !failed && listsPass && read?.illness.includes(true) === true
        const clarifier = readerOnly ? null : marked
        const opened = [...captured, ...unheard]
        // A question cut off partway is not asked either, so it is one more reply the app's words stand in for.
        const wrote = asksIt && asked ? [asked] : []
        const refused = wrote.length > 0 && (failed || readerOnly || !listsPass)
        const call = refused ? await callOwed(wrote, read, toRead.texts.length > 0 && read === null, readerOnly, opened, ctx, () => isNow(toRead)) : louderCall(callInShown(wrote), read?.call ?? 'none')
        const declined = buildDeflection(why, petName, clarifier)
        // A clarifying question is the model's own words, so it carries the fixed line (CUL-3340).
        const itsQuestion = declined.outcome === 'ambiguous' && screenedClarifier(clarifier) !== null
        const inItsWords = !wordsAllowed && itsQuestion
        const asks = cutOff && itsQuestion
          ? { ...declined, detail: `${declined.detail} ${CUT_OFF_LINE}` }
          : declined
        const lined = inItsWords ? { ...asks, detail: `${asks.detail} ${WORDS_UNREAD_LINE}` } : asks
        // A decline is the app's fixed words, so every warning in hand is said beside it (CUL-2209).
        return done(leave(withWarningsInHand(lined, opened, ctx, !wordsAllowed && !inItsWords), {
          wrote: said, shows: [declined.headline, declined.detail], refused, call, heard: asksIt ? undefined : read?.call,
        }, opened, ctx), itsQuestion)
      }
      // provide_answer — validate → maybe template fallback.
      return done(await finalizeAnswer(terminal, said, captured, ctx, generalEnabled, sawSafetyFinding, question, visitResults, unheard, cutOff, { judge, isNow }))
    }

    // Otherwise execute the data tools and feed the results back for the next iteration.
    const toolResultBlocks: ClaudeContentBlock[] = []
    // Preserve the assistant turn verbatim (required so the tool_result ids line up).
    messages.push({ role: 'assistant', content: data.content ?? [] })
    for (const b of blocks) {
      const name = b.name ?? ''
      let result: unknown
      if (name === 'visit_summary') {
        // CUL-3032 (§6.6). Offered only when visitRecall is on; a call without it is refused like
        // any unknown tool. One visit per call, MAX_VISIT_CALLS_PER_MESSAGE per question.
        if (!visitRecall) {
          result = { error: `Unknown tool: ${name}` }
        } else if (visitCalls >= MAX_VISIT_CALLS_PER_MESSAGE) {
          result = { error: 'visit budget for this question is exhausted', budget_exhausted: true }
        } else {
          visitCalls++
          const read = await readVisitRecall(client, visit.petId, b.input?.visited_on, ctx.nowMs, visitCalls)
          visitResults.push(read)
          result = read
        }
      } else if (name === 'read_photo') {
        // Live photo read (§6.2/§7.7, A8) — the one tool that isn't pure to dispatch. The
        // PURE plan (run-or-read-cache; no photo / wrong type / budget) is answer.ts's; only
        // the `run` branch does I/O (invoke the shipped machinery → re-read → project).
        if (recalledEvents >= MAX_RECALLED_EVENTS_PER_MESSAGE) {
          // HARD-gate against the per-question recall budget too (rls-privacy A8 residual):
          // a read surfaces one scoped event's read across the boundary, so a cached relay is
          // NOT free of the scoped-data cap — else a crafted "read every photo" question could
          // page many cached reads in one turn. budget_exhausted → no invoke, no relay to the model.
          // A warning the record holds still reaches the owner, from code (photoLineFor).
          result = { kind: 'read_photo', eventId: String((b.input?.event_id as string) ?? '') || null, eventType: null, incidentType: null, status: 'budget_exhausted', ranLiveRead: false, read: null } as PhotoReadResult
        } else {
          const eventId = String((b.input?.event_id as string) ?? '')
          const plan = planPhotoRead(ctx, eventId, liveReadsUsed)
          const already = readAlready(captured, eventId)
          if (already) {
            result = already
          } else if (plan.action === 'run') {
            liveReadsUsed++ // count the invoke BEFORE it runs — bounds the loop even on failure
            result = await runLivePhotoRead(client, plan.eventId, plan.eventType, plan.incidentType, { petName: ctx.petName, timezone: ctx.timezone, species: ctx.species }, ctx.wordsAllowed === true)
          } else {
            result = buildPhotoReadResult(plan)
          }
          // A call or a flag already on the record survives an attempt that brought nothing back.
          result = withStoredWarning(result as PhotoReadResult, ctx)
          // A relayed read surfaces one scoped event's data — count it toward the per-question
          // recall budget too (defense-in-depth on scoped-data volume; §6.1 / AC-11).
          if ((result as PhotoReadResult).read) recalledEvents += 1
        }
      } else if (RECALL_TOOLS.has(name) && recalledEvents >= MAX_RECALLED_EVENTS_PER_MESSAGE) {
        // Enforce the per-message recall budget (rls-privacy #a): once exhausted, a recall
        // tool returns a budget-exhausted stub instead of more scoped events. Aggregates are
        // never budgeted (they carry no note/read). The tool layer already caps ONE call at
        // MAX_RECALL; this caps the SUM across the whole question.
        unheard.push({ name, result: dispatchTool(name, b.input, ctx).result })
        result = { error: 'recall budget for this question is exhausted — ask a narrower question or open the vet report for the full record', budget_exhausted: true }
      } else {
        const call = dispatchTool(name, b.input, ctx)
        recalledEvents += countRecalledEvents(name, call.result)
        result = call.result
      }
      captured.push({ name, result })
      if (name === 'engine_findings' && findingsHaveSafety(result)) sawSafetyFinding = true
      // The MODEL sees a REDACTED read_photo result (no benign clinical details to
      // editorialize — §7.7 structural fix); the owner-facing read content is built
      // deterministically server-side (buildReadLine) from the full captured result.
      const modelResult = name === 'read_photo'
        ? redactReadForModel(result as PhotoReadResult)
        : isVisitResult(result) ? visitResultForModel(result) : result
      toolResultBlocks.push({
        type: 'tool_result',
        // @ts-ignore — tool_result carries tool_use_id + content (Anthropic shape)
        tool_use_id: b.id,
        content: JSON.stringify(modelResult),
      } as ClaudeContentBlock)
    }
    messages.push({ role: 'user', content: toolResultBlocks })
  }

  // Ran out of iterations without a terminal decision → honest unsupported (never a guess).
  return ended('unsupported')
}

// Validate the model's provide_answer against the captured tool results; on failure, fall
// back to a deterministic deflection (never an unguarded model sentence). One-shot here (the
// loop's cost is bounded): the model is never asked again, and an answer is never blank or
// unguarded. A long reply is not a failure (CUL-3511): it is shown, less any closing offer. A DATA answer (used ≥1 data tool) is numeral-checked;
// an UNGROUNDED answer routes to general mode when enabled, else the general deflection.
async function finalizeAnswer(
  terminal: ClaudeContentBlock,
  written: readonly string[],
  captured: Captured[],
  ctx: AskDataContext,
  generalEnabled: boolean,
  sawSafetyFinding: boolean,
  question: string,
  visitResults: readonly VisitRecallResult[],
  // Asked for in the turn that ended the question: for the warnings and the photo line, nothing else.
  unheard: readonly Captured[],
  // The reply hit the model's output limit, so its end is missing.
  cutOff: boolean,
  readers: Readers,
): Promise<Finished> {
  const petName = ctx.petName
  const input = terminal.input ?? {}
  const headline = typeof input.headline === 'string' ? input.headline.trim() : ''
  const detail = typeof input.detail === 'string' ? input.detail.trim() : ''
  const featureName = typeof input.feature_tool === 'string' ? (input.feature_tool as string) : null
  // Sanitize model-authored follow-up chips (A4 adversarial #5 — they were unguarded).
  let followups = sanitizeFollowups(input.followups).filter((f) => ctx.wordsAllowed === true || !asksAboutWords(f))

  // An answer is "grounded" iff the model actually read ≥1 tool result this turn. An
  // ungrounded answer (no tool calls) is a general-knowledge answer — permitted only in
  // general mode (§7.5); otherwise it is the flag-off general deflection.
  const isGeneral = captured.length === 0
  const opened = [...captured, ...unheard]

  // An ungrounded answer is only permitted when general mode is on (§7.5); otherwise it is
  // the general deflection (the flag-off redirect, §7.4 #3) — never an unsourced opinion.
  if (isGeneral && !generalEnabled) {
    // Its question goes to no other reader, so the lists listen alone.
    return leave(withWarningsInHand(buildDeflection('general', petName), opened, ctx, ctx.wordsAllowed !== true), { wrote: written, refused: false, call: null }, opened, ctx)
  }

  const mode: 'data' | 'general' = isGeneral ? 'general' : 'data'
  // The allowed-numeral union across ALL captured results (D2/§5.4).
  const allowedNumerals = new Set<string>()
  // A visit result lends the answer no number (CUL-3032); beside a visit the answer's words are
  // code-drawn anyway (visitHeadline).
  for (const c of captured) if (!isVisitResult(c.result)) collectNumerals(c.result, allowedNumerals)

  // Structural bar (the §7.7 re-review fix): when a NON-ESCALATING read_photo was featured
  // (a no-flag read, OR a capped/unavailable/no-photo read where there is no read at all), the
  // model must not deliver a photo verdict in its own prose — the deterministic readLine carries
  // the photo. Scrub any photo/read/appearance reference to a guaranteed-clean line, per field.
  // Done BEFORE validation so the scrubbed text is what's gated. The redaction already denies the
  // model the absence signal; this closes the sibling channel (headline/detail) — incl. the
  // round-3 residuals (present-tense "looks", and capped/unavailable turns). A present-flag read
  // is exempt so the model can still name the concern (escalate). With a warning in hand the code's own
  // takes the headline, below (CUL-2209).
  let photo = photoLineFor(opened, ctx, visitResults.length > 0 || unheard.length > 0)
  const screen = (text: string) => screenPhotoWords(text, captured, photo.warnings.length > 0 || photo.unread, petName)
  let headlineOut = screen(headline)
  let detailOut = screen(detail)
  if (headline !== '' && headlineOut === '') headlineOut = SCRUBBED_READ_HEADLINE
  // CUL-3340: with the owner's words unread, a bare "there is no note" goes, in every mode.
  const wordsUnread = ctx.wordsAllowed !== true
  if (wordsUnread) {
    detailOut = dropWordsDenials(detailOut)
    headlineOut = dropWordsDenials(headlineOut, detailOut !== '')
    if (!headlineOut && !detailOut) headlineOut = WORDS_UNREAD_HEADLINE
  }
  const care = careNamesFrom(captured, { ...ctx, question })
  const combined = `${headlineOut} ${detailOut}`.trim()
  const illness = illnessContextFrom(captured, petName, question)
  const listed = validateAnswer({
    text: combined,
    allowedNumerals,
    mode,
    safety: sawSafetyFinding,
    care,
    parts: [headlineOut, detailOut],
    illness,
  })
  // CUL-3558: what the reply means, read by a second model whatever the lists said, since a refused reply
  // can still hold a call they cannot read. Beside a visit no word of the model's is shown, so none is read,
  // and a refused reply already sent to the vet now has nothing to gain from the wait.
  // The call is heard in what the model wrote, before any screen took a sentence out.
  const wrote = [headline, detail]
  const heard = vetCallIn(wrote)
  const settled = !listed.ok && heard === CALL_NOW && !isGeneral
  const sentences = [
    ...splitReply(headlineOut, illness).map((s) => ({ kind: 'headline' as const, ...s })),
    ...splitReply(detailOut, illness).map((s) => ({ kind: 'detail' as const, ...s })),
  ]
  // What the photo screen took out, unless it only calls a photo quiet or says there is no note. The owner never
  // reads it, but a call in it was still made ("He looks weak. Drive there now."), so the second reader hears it
  // for the call alone (CUL-3595): these go last, and its verdict on them is not used.
  const kept = new Set([...sentences.map((s) => s.text), WORDS_UNREAD_HEADLINE])
  const takenOut = wrote
    .flatMap((part) => splitReply(dropWordsDenials(screenPhotoWords(part, [], true, petName)), illness))
    .filter((s) => !kept.has(s.text))
    .map((s) => ({ kind: 'detail' as const, ...s }))
  const toRead: JudgeInput = {
    question,
    petName,
    mode,
    texts: [...sentences, ...followups.map((text) => ({ kind: 'suggested_question' as const, text })), ...takenOut],
  }
  const read = visitResults.length > 0 || settled ? null : await readers.judge(toRead)
  if (read) followups = followups.filter((_, i) => !read.illness[sentences.length + i])
  // The lists' refusal stands whatever the reader said, and their reason leads unless only it refused.
  const readerOnly = listed.ok && read?.illness.slice(0, sentences.length).includes(true) === true
  const verdict: ValidateResult = readerOnly ? { ok: false, reason: 'diagnosis' } : listed
  const halfNumber = cutOff && stoppedOnNumber(input)
  // CUL-3032: the answer's own prose never restates a visit line (it renders apart, dated).
  // Once a visit was read the prose may only point at it: no run of a line's words (headline,
  // detail or a chip) and no wellness or absence word (adversarial pass 1, B1).
  // CUL-3032 pass 2, B1: once a visit was read, no model words reach the owner (visitHeadline
  // replaces them below), so the restate and wellness screens no longer gate the answer.
  if ((!verdict.ok || halfNumber) && visitResults.length === 0) {
    // The reason CODE only: `unverified_number:<n>` carries a number the model wrote, which after a
    // visit read can be a value from the owner's notes (rls-privacy-reviewer, CUL-3032 blocking 1).
    console.warn(`ask: answer failed validation (${verdict.ok ? 'cut_off' : verdict.reason.split(':')[0]}) — using deflection fallback`)
    // A failed model sentence never reaches the owner (never blank, never unguarded). Route to
    // a designed deflection (drives the wedge). A live safety finding does NOT vanish here: the
    // handler attaches it STRUCTURALLY as `safetyLead` on EVERY model-path response, deflections
    // included (§7.2 — safety leads, never dropped; the A4 adversarial #6 fix).
    // A reply that was cut off was a failed one, so the owner is told to try again, not that the
    // record can't answer it.
    // CUL-3510: an illness is the vet's to name, so outside general mode the reply says so. Every refused reply keeps the vet
    // call it made, in the app's words, and a stated danger ("lilies are toxic to cats") stays.
    const named = !verdict.ok && verdict.reason === 'diagnosis'
    const refusal = buildDeflection(cutOff ? 'llm_unavailable' : isGeneral ? 'general' : named ? 'clinical_judgment' : 'unsupported', petName)
    const passed = sentences.filter((_, i) => !read?.illness[i]).map((s) => s.text)
    // CUL-3558: the lists would have shown a reply only the reader refuses, so it never goes without a call.
    // The larger model is never sent what the photo screen took out. So it can't read that reply whole, and what
    // can't be read is a call now.
    const call = await callOwed(wrote, read, read === null && written.some((t) => dropWordsDenials(t) !== ''), readerOnly, opened, ctx, () => (takenOut.length > 0 ? Promise.resolve(true) : readers.isNow(toRead)))
    const danger = named && isGeneral ? dangerIn(passed).filter((s) => validateAnswer({ text: s, allowedNumerals, mode }).ok) : []
    // Every warning on every entry the question opened, since none of the model's words go out.
    const inHand = photoLineFor(opened, ctx, true)
    const refused = withWarningsInHand(refusal, opened, ctx, wordsUnread)
    // The whole photo line stays where the lists would have shown it: a photo not answered, the read's own reason.
    const body = readerOnly && inHand.line ? { ...refused, readLine: wordsUnread ? `${inHand.line} ${WORDS_UNREAD_LINE}` : inHand.line } : refused
    return leave(body, { wrote: written, refused: true, call, danger }, opened, ctx)
  }

  // After the gate, so the screens read the whole reply (CUL-3511).
  if (cutOff) {
    headlineOut = markUnfinished('headline', headlineOut, input)
    detailOut = markUnfinished('detail', detailOut, input)
  }
  detailOut = trimLongDetail(headlineOut, detailOut)

  // CUL-3495: nothing asked for a photo, so a call on an entry it looked up is only in the model's words. Read
  // last, as the owner will. Where they leave it out it is said as it is beside a photo.
  let warningLeads = photo.warnings.length > 0
  const owed = warningLeads ? null : leftOut(cutOff ? null : [headlineOut, detailOut], callHeld(wrote, read?.call ?? null), opened, ctx)
  if (owed) {
    photo = owed
    headlineOut = screenPhotoWords(headlineOut, [], true, petName)
    detailOut = screenPhotoWords(detailOut, [], true, petName)
    // With none of its words left there is nothing for the warning to sit under.
    warningLeads = owed.leads || (!headlineOut && !detailOut)
  }

  // Server-built provenance + component from the FEATURED tool result (never model-authored
  // numbers, so the denominator/window is present by construction — AC-8).
  const featured = pickFeatured(featureName, captured)
  // CUL-1429: the server-built count beside the answer obeys the same zero rule as its text.
  const ownProvenance = screenProvenanceZero(featured ? buildProvenance(featured) : null, combined, care)
  const component: ComponentDescriptor | null = featured ? buildComponent(featured) : null

  // The photo read's owner-facing content is DETERMINISTIC (never the model's prose — the
  // §7.7 structural fix), built from every photo this question asked to read, the full un-redacted
  // results, regardless of which tool the model featured. No call and no flag in hand is left out.
  const photoLine = photo.line
  // The answer leads with the loudest warning, whatever the model wrote, and the model's words follow it:
  // a filter over them either missed a "no blood in either one" or deleted a refused meal (CUL-2209).
  if (warningLeads) {
    const its = [headlineOut === SCRUBBED_READ_HEADLINE ? '' : headlineOut, detailOut].filter(Boolean)
    detailOut = its.map((t, i) => (i < its.length - 1 && !/[.?:…]$/.test(t) ? `${t}.` : t)).join(' ')
    // The card's "not from the record" label would cover the warning too, so it goes on the words it is
    // true of.
    if (isGeneral && detailOut) detailOut = `General guidance, not from ${petName}'s record: ${detailOut}`
    headlineOut = photo.warnings[0].lead
  }
  // A photo answer opens the entry its warning is about, not the quiet one read after it.
  const provenance = photo.tapThrough && (!featured || (featured as { kind?: unknown }).kind === 'read_photo')
    ? { window: null, denominator: null, tapThrough: photo.tapThrough }
    : ownProvenance
  // The fixed line goes last, after every screen, so none can remove it. It joins the photo's line
  // when there is one: "no blood flagged" is where an unread note matters most, and that line also
  // survives beside a visit.
  const readLine = wordsUnread && photoLine ? `${photoLine} ${WORDS_UNREAD_LINE}` : photoLine
  const withFixedLines = (d: string) =>
    [d, cutOff ? CUT_OFF_LINE : '', wordsUnread && !photoLine ? WORDS_UNREAD_LINE : ''].filter(Boolean).join(' ')

  const general = isGeneral && photo.warnings.length === 0
  const outcome: AskOutcome = general ? 'general' : sawSafetyFinding ? 'relayed_safety' : 'answer'
  if (visitResults.length > 0) {
    // The model's words are dropped whole: headline, detail, chips and any provenance or component
    // built from what it featured. Only code-drawn text stands beside a visit (pass 2, B1).
    const visit = buildVisitBlock(visitResults, Array.isArray(input.visit_line_ids) ? input.visit_line_ids : [], petName)
    return leave({
      outcome,
      substantive: isSubstantiveOutcome(outcome),
      headline: visitHeadline(visitResults, (visit?.quotes.length ?? 0) > 0, petName),
      // The lines the model picked come last in its reply, so a cut can lose them.
      detail: cutOff ? CUT_OFF_LINE : '',
      component: null,
      provenance: null,
      safetyLead: null,
      // A photo read's line is code-drawn and may carry a red flag: it stays.
      readLine,
      followups: [],
      conversationCredited: false,
      generalMode: false,
      visit,
      // A call now that went with them is said in the app's own words, by the lists alone: nothing beside a visit
      // goes to the second reader (ask 9094, ruled A by the PM, 2026-12-31).
    }, { wrote: written, refused: false, call: null }, opened, ctx)
  }
  return leave({
    outcome,
    substantive: isSubstantiveOutcome(outcome),
    headline: headlineOut || detailOut,
    detail: withFixedLines(headlineOut ? detailOut : ''),
    component,
    provenance,
    safetyLead: null, // attached structurally by the handler from the engine's live findings
    readLine,
    followups,
    conversationCredited: false, // set by the caller when the credit actually commits (D9)
    generalMode: general,
  }, {
    wrote: written, shows: [headlineOut, detailOut], refused: false, call: louderCall(callInShown(wrote), read?.call ?? 'none'),
    // Its call is on the whole reply, so it counts where a screen took a sentence out.
    heard: takenOut.length > 0 ? read?.call : undefined,
  }, opened, ctx)
}

/** 6b's composition, exported so the visit fixture runs the handler's own step (CUL-3032).
 *
 *  CUL-3527: the model was handed the warnings as they stood at `ctx.nowMs`, and a cat's 24 hours can
 *  run out while it writes. So the same cards are judged again by the clock now, and if any says something else,
 *  the model's words go: they were written under the softer line. The app's own reply takes their place,
 *  with every photo warning the question had in hand. It is not substantive, so it costs no credit.
 *
 *  CUL-3544: a warning can also be saved while it writes. `saved` is both reads (`bothReads`), so a new card
 *  counts as one that says something else, and every warning is said beside whatever reply goes out.
 *
 *  CUL-3595: words that are not shown may have said any saved warning, so what stands in for them says them all. */
export function withSafetyLead(
  loop: LoopResult,
  ctx: Pick<AskDataContext, 'engineFindingsRaw' | 'petName' | 'nowMs'>,
  saved: AskDataContext['engineFindingsRaw'] = ctx.engineFindingsRaw,
): AskAnswerBody {
  const { changed, lead, every, callsNow } = warningsSince(ctx.engineFindingsRaw, ctx.nowMs, saved, ctx.petName, Date.now())
  const moved = loop.ownWords !== null && changed
  if (moved) console.warn('ask: a saved warning changed while the reply was written, so the reply is not shown')
  const reply = moved && loop.ownWords ? loop.ownWords : loop.body
  return {
    ...reply,
    // The app worded this call before the second read, so its "today" is raised under a warning that says now. A
    // photo's own "today" can be the headline, and its warning is in `readLine` too. The model's words are left.
    ...(callsNow && (moved || loop.refused) && reply.headline.includes(CALL_TODAY) ? { headline: CALL_NOW } : {}),
    safetyLead: changed || loop.refused ? every : lead,
  }
}

function isVisitResult(r: unknown): r is VisitRecallResult {
  return !!r && typeof r === 'object' && (r as { kind?: unknown }).kind === 'visit_summary'
}

// Pick the captured result the model featured (by tool name, most recent), or fall back to
// the most recent data result that has a natural provenance/component.
function pickFeatured(featureName: string | null, captured: { name: string; result: unknown }[]): unknown {
  if (featureName) {
    for (let i = captured.length - 1; i >= 0; i--) {
      if (captured[i].name === featureName) return captured[i].result
    }
  }
  for (let i = captured.length - 1; i >= 0; i--) {
    if (captured[i].name !== 'engine_findings' && captured[i].name !== 'visit_summary') return captured[i].result
  }
  return null
}

// How many scoped events a recall-family result surfaced (for the per-message budget).
function countRecalledEvents(name: string, result: unknown): number {
  if (!result || typeof result !== 'object') return 0
  const r = result as Record<string, unknown>
  if (name === 'recent_events') return Array.isArray(r.events) ? r.events.length : 0
  if (name === 'recall_event' || name === 'last_symptom') return r.event ? 1 : 0
  return 0
}

function findingsHaveSafety(result: unknown): boolean {
  if (!result || typeof result !== 'object') return false
  const findings = (result as { findings?: unknown }).findings
  return Array.isArray(findings) && findings.some((f) => (f as { priorityClass?: unknown })?.priorityClass === 'safety')
}

function normalizeDeclineReason(
  reason: string,
): 'clinical_judgment' | 'reassurance_fishing' | 'general' | 'bulk_export' | 'unsupported' | 'ambiguous' {
  switch (reason) {
    case 'clinical_judgment':
    case 'reassurance_fishing':
    case 'general':
    case 'bulk_export':
    case 'ambiguous':
      return reason
    default:
      return 'unsupported'
  }
}

// ── Data fetch → AskDataContext (RLS-scoped by the caller JWT) ─────────────────────

function first<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v.length ? v[0] : null
  return v ?? null
}

// The event_ai_analysis columns Ask relays (§6.2 mode 2 — the override-aware structured
// fields + the dismissible n=1 read, and since CUL-1406 the facts behind a dated correction
// beside it, migration 085). Since CUL-1512 it also reads `tier` (079) and `engine_flags`
// (075): the two columns the tier-word map needs to resolve the words the record shows, and
// since CUL-2668 `contextual_flags` and `visual_flags`, the reasons that pick a call today's
// register (lib/incidentAskWords.ts; never relayed, like the tier).
// Neither is relayed raw: `mapReadRow` turns them into those words (`tierWordsOf`). One literal, so supabase-js can type the select. Shared by
// fetchContext (the cached-read snapshot) and
// runLivePhotoRead (the post-run re-read), so both project from the identical column set.
const READ_COLS =
  'event_id, incident_type, status, dismissed_at, edited_at, colour, contents, consistency, blood_present, bile_present, foreign_material_present, stool_consistency, stool_blood_present, stool_mucus_present, recommendation, tier, engine_flags, contextual_flags, visual_flags, read_text, intake_correction_at, intake_correction_meals, intake_correction_unrated, intake_correction_most_or_all'

// The two read columns an owner can type into. Selected only with the owner's yes to reading the
// record (CUL-3340), like `events.notes`. Without it they are never fetched, so nothing downstream
// has to remember to hide them. Every sign column above stays, so no flag or call depends on this.
const readCols = (wordsAllowed: boolean): string => wordsAllowed ? `${READ_COLS}, description, foreign_material_note` : READ_COLS

const EVENT_COLS = 'id, event_type, occurred_at, occurred_at_confidence, occurred_at_earliest, occurred_at_latest, event_attachments(id)'
const eventCols = (wordsAllowed: boolean): string => wordsAllowed ? `${EVENT_COLS}, notes` : EVENT_COLS

type ReadRowDb = Record<string, unknown> & { event_id: string; incident_type: string; status: string }

/** Map an event_ai_analysis DB row (READ_COLS) to the AskCachedReadRow the tools relay. The
 *  correction is worded here, once, by the module the incident screen uses (CUL-1406), so Ask
 *  relays the screen's words with the pet's name and the owner's date. */
function mapReadRow(r: ReadRowDb, words: { petName: string; timezone: string | null; species: string | null }): AskCachedReadRow {
  const correction = intakeCorrectionOf(r as IntakeCorrectionColumns)
  return {
    eventId: r.event_id,
    incidentType: r.incident_type,
    status: r.status,
    dismissedAt: (r.dismissed_at as string) ?? null,
    editedAt: (r.edited_at as string) ?? null,
    // Undefined when the column was not selected: unread, which is not the same as empty.
    description: r.description as string | null | undefined,
    colour: (r.colour as string) ?? null,
    contents: (r.contents as string[]) ?? null,
    consistency: (r.consistency as string) ?? null,
    bloodPresent: (r.blood_present as string) ?? null,
    bilePresent: (r.bile_present as string) ?? null,
    foreignMaterialPresent: (r.foreign_material_present as string) ?? null,
    foreignMaterialNote: r.foreign_material_note as string | null | undefined,
    stoolConsistency: (r.stool_consistency as string) ?? null,
    stoolBloodPresent: (r.stool_blood_present as string) ?? null,
    stoolMucusPresent: (r.stool_mucus_present as string) ?? null,
    recommendation: (r.recommendation as string) ?? null,
    tierWords: tierWordsOf(r, words.species),
    readText: (r.read_text as string) ?? null,
    readCorrection: correction ? intakeCorrectionSentence(correction, words.petName, words.timezone ?? undefined) : null,
  }
}

// ── Live photo read (§6.2/§7.7, A8) — invoke the shipped read machinery, re-read the row ──

function photoReadOutcome(
  eventId: string,
  eventType: string,
  incidentType: PhotoReadIncident,
  status: PhotoReadResult['status'],
  read: PhotoReadResult['read'] = null,
): PhotoReadResult {
  return { kind: 'read_photo', eventId, eventType, incidentType, status, ranLiveRead: status === 'ran', read }
}

/**
 * Run a live per-incident photo read for `eventId` by invoking the SHIPPED analyze-vomit /
 * analyze-stool Edge Function over HTTP with the caller's JWT — the exact path the event
 * detail screen uses (§6.2, one read path). `transform_only: true` forces the EXIF/GPS-
 * stripping transform fetch (T&S's D2 condition, §6.2.4 / AC-13). The invoked function does
 * its OWN ownership gate, cap increment (analyze_vomit/analyze_stool, 10/day — the product-
 * wide read cap), escalation floor, and never-clobber write-back, then persists to
 * event_ai_analysis. We re-read that row (RLS-scoped by the same JWT) and project it exactly
 * as the cached-read path does — so a read Ask triggers is immediately a free-surface fact
 * and can never disagree with the detail screen.
 *
 * The row alone cannot say whether THIS run read the photo (CUL-2209): a failed run leaves a finished
 * row finished, and a run the daily limit or a flag stopped writes a finished row for a call the
 * record raised, or leaves a held call's row as it was. So the response decides that first (an error,
 * or `gated`), and the row's status only after. Whatever happened, a call or a flag the row holds
 * comes back beside the outcome; a quiet read comes back only from a run that finished.
 */
async function runLivePhotoRead(
  client: SupabaseClient,
  eventId: string,
  eventType: string,
  incidentType: PhotoReadIncident,
  words: { petName: string; timezone: string | null; species: string | null },
  wordsAllowed: boolean,
): Promise<PhotoReadResult> {
  const fn = incidentType === 'vomit' ? 'analyze-vomit' : 'analyze-stool'
  let failed = false
  let gated: unknown = null
  try {
    const { data: answer, error } = await client.functions.invoke(fn, { body: { event_id: eventId, transform_only: true } })
    gated = (answer as { gated?: unknown } | null)?.gated ?? null
    if (error) {
      // A non-2xx from the machinery. Don't bail — re-read the row below; the machinery may have
      // persisted a STATE or a warning we should relay honestly rather than a bare "unavailable".
      failed = true
      console.warn(`ask: live ${fn} read for ${eventId} returned an error:`, error.message)
    }
  } catch (e) {
    failed = true
    console.warn(`ask: live ${fn} invoke threw for ${eventId}:`, e instanceof Error ? e.message : String(e))
  }

  const { data, error: rowError } = await client.from('event_ai_analysis').select(readCols(wordsAllowed)).eq('event_id', eventId).maybeSingle()
  // Unread is not empty: the caller falls back to the row it read before the attempt.
  if (rowError) console.warn(`ask: the read row for ${eventId} could not be read back:`, rowError.message)
  if (!data) return photoReadOutcome(eventId, eventType, incidentType, 'unavailable')
  const row = data as unknown as ReadRowDb
  const read = projectCachedRead(mapReadRow(row, words))
  const finished = !failed && gated === null && (row.status === 'completed' || row.status === 'uncertain')
  if (finished) return photoReadOutcome(eventId, eventType, incidentType, 'ran', read)
  const status = gated === 'cap_reached' || row.status === 'capped' ? 'capped' : 'unavailable'
  return photoReadOutcome(eventId, eventType, incidentType, status, holdsWarning(read) ? read : null)
}

// ai_signals.findings is CachedFinding[] = { rank, text, finding{ type, priorityClass, ... } }.
// The freshest row in the relay's shape (type + priorityClass + verbatim payload), every entry kept:
// which of them are warnings is `safetyCardsAt`'s to say (answer.ts, CUL-3527). Null when there is a row
// and its findings are not a list, or no rows came back at all. No row yet is an empty list.
// What the engine keeps beside a warning (`memory`) is never relayed: the judge is told only that it is
// there (CUL-3625), and `engineFindings` (tools.ts) hands the model neither. On the card itself, where only
// a damaged row has it, it is taken off.
const KEPT_BESIDE: readonly string[] = ['memory', 'photoReads', 'earlierCall', 'ownCard']
export function mapEngineFindings(rows: unknown): AskDataContext['engineFindingsRaw'] {
  if (!Array.isArray(rows)) return null
  if (rows.length === 0) return []
  const saved = (rows[0] as { findings?: unknown } | null)?.findings
  if (!Array.isArray(saved)) return null
  return (saved as ({ text?: unknown; finding?: unknown; memory?: unknown } | null)[]).map((f) => {
    const finding = (typeof f?.finding === 'object' && f.finding !== null ? f.finding : {}) as Record<string, unknown>
    const card = Object.fromEntries(Object.entries(finding).filter(([k]) => !KEPT_BESIDE.includes(k)))
    const keptBeside = hasWarningField(f?.memory) || KEPT_BESIDE.some((k) => k in finding)
    return { type: finding.type, priorityClass: finding.priorityClass, payload: { text: f?.text, ...card }, ...(keptBeside ? { keptBeside } : {}) }
  })
}

async function fetchContext(
  client: SupabaseClient,
  petId: string,
  pet: { name: string; species: string },
  nowMs: number,
  requestTimezone: string | null,
  wordsAllowed: boolean,
  // The caller's read of the saved warnings: it keeps the answer, so another read failing here cannot lose it.
  readSaved: () => Promise<Saved>,
): Promise<AskDataContext & { recordIncomplete: string[] }> {
  const lookbackIso = new Date(nowMs - LOOKBACK_DAYS * MS_PER_DAY).toISOString()

  // CUL-989 — every multi-row pull pages to the end through `fetchAll` (_shared/pull.ts),
  // newest-first on a TOTAL key, and reports whether it did. Before this each was a bare select
  // that PostgREST capped at `max-rows`, keeping the OLDEST rows: Ask would have answered "how
  // many times this month?" from a record that stopped before this month, sounding current.
  // Every read's error is read too (a failed query is not an empty record). The handler acts on
  // an incomplete pull: it answers nothing (see `recordIncomplete`). The dose pull included:
  // its error-as-empty exemption was deleted with the FK hint that made it resolve (CUL-1099).
  const [
    eventsPull,
    mealsPull,
    weightsPull,
    regimensPull,
    doseEventsPull,
    arrangementsPull,
    readsPull,
    trialRes,
    profileRes,
    engineFindingsRaw,
  ] = await Promise.all([
    // All non-deleted events in the lookback (any type) — count/recall run over the full
    // stream. event_attachments(id) gives photo PRESENCE only (§6.2 mode 1; bytes never fetched).
    fetchAll<EventRowDb>('events', (r) => r.id, (from, to) =>
      client
      .from('events')
      .select(eventCols(wordsAllowed), { count: 'exact' })
      .eq('pet_id', petId)
      .is('deleted_at', null)
      .gte('occurred_at', lookbackIso)
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Meal events with their food/protein/intake join (the rate/food/protein aggregates).
    fetchAll<AskMealRowDb>('events', (r) => r.id, (from, to) =>
      client
      .from('events')
      .select(ASK_MEALS_SELECT, { count: 'exact' })
      .eq('pet_id', petId)
      .eq('event_type', 'meal')
      .is('deleted_at', null)
      .gte('occurred_at', lookbackIso)
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Weight readings — joined to events for occurred_at + soft-delete (weight_checks has no
    // occurred_at of its own). No lookback filter: the full series is a legitimate 'all' answer.
    fetchAll<WeightRowDb>('weight_checks', (r) => r.event_id, (from, to) =>
      client
      .from('weight_checks')
      .select('event_id, weight_kg, created_at, events!inner(occurred_at, deleted_at)', { count: 'exact' })
      .eq('pet_id', petId)
      .is('events.deleted_at', null)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Regimens — status/started_at/ended_at define the active span (no soft-delete on meds).
    // medication_item_id is the drug key an unlinked one-tap dose attributes to (B-135).
    // Ordered on `created_at`, not the nullable `started_at` (the generate-report reason).
    fetchAll<RegimenRowDb>('medications', (r) => r.id, (from, to) =>
      client
      .from('medications')
      .select('id, medication_item_id, drug_name, status, started_at, ended_at, dose_amount', { count: 'exact' })
      .eq('pet_id', petId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Administered dose events (point exposures) + their administration child. The nested
    // medication_items(generic_name) NAMES a regimen-unlinked dose (medication_id null — the
    // dominant B-135 shape) that would otherwise be an anonymous "a medication"; RLS-scoped by
    // the caller JWT like every read here (medication_items is per-account, B-354).
    // The embed NAMES its FK (CUL-1099): `paired_event_id` (migration 023) is a second FK to
    // events, so the bare embed is ambiguous (PGRST201) and failed on every call until this.
    fetchAll<DoseRowDb>('events', (r) => r.id, (from, to) =>
      client
      .from('events')
      .select('id, occurred_at, medication_administrations!medication_administrations_event_id_fkey(medication_id, medication_item_id, adherence, medication_items(generic_name))', { count: 'exact' })
      .eq('pet_id', petId)
      .eq('event_type', 'medication')
      .is('deleted_at', null)
      .gte('occurred_at', lookbackIso)
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Active free-fed standing facts (no lookback; the active window is resolved in the tool).
    fetchAll<ArrRowDb>('feeding_arrangements', (r) => r.id, (from, to) =>
      client
      .from('feeding_arrangements')
      .select('id, food_item_id, active_from, active_until, food_items(primary_protein, brand, product_name)', { count: 'exact' })
      .eq('pet_id', petId)
      .eq('method', 'free_choice')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Cached per-incident AI reads (§6.2 mode 2) — the override-aware structured fields.
    fetchAll<ReadRowDb>('event_ai_analysis', (r) => r.event_id, (from, to) =>
      client
      .from('event_ai_analysis')
      .select(readCols(wordsAllowed), { count: 'exact' })
      .eq('pet_id', petId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)),
    // Active diet trial → the `since_trial_start` window + diet_trial_status tool.
    client.from('diet_trials').select('started_at, target_duration_days, status').eq('pet_id', petId).eq('status', 'active').limit(1),
    // The caller's IANA timezone (for time_of_day; absent ⇒ the tool stays silent).
    client.from('user_profiles').select('timezone').maybeSingle(),
    // The freshest cached engine findings (relay-only, §7.2).
    readSaved(),
  ])

  // The single-row reads: an error is not "no trial" / "no zone".
  if (trialRes.error) throw new Error(`diet_trials read failed: ${trialRes.error.message}`)
  // The stored zone alone degrades: the request's own zone is preferred anyway (B-443), and
  // absent both the tools fall back to UTC, their documented shape.
  if (profileRes.error) console.warn('ask: user_profiles read failed, no stored timezone:', profileRes.error.message)

  const recordIncomplete = [
    ...incompletePullNames({
      events: eventsPull,
      meals: mealsPull,
      weights: weightsPull,
      regimens: regimensPull,
      doseEvents: doseEventsPull,
      arrangements: arrangementsPull,
      reads: readsPull,
    }),
    // CUL-3522: a count given while the saved warnings are unread sounds like there are none.
    ...(engineFindingsRaw === null ? ['ai_signals'] : []),
  ]

  // ── events ──
  type EventRowDb = {
    id: string
    event_type: string
    occurred_at: string
    occurred_at_confidence: string | null
    occurred_at_earliest: string | null
    occurred_at_latest: string | null
    /** Absent when the owner has not said yes to reading the record (CUL-3340). */
    notes?: string | null
    event_attachments: { id: string }[] | null
  }
  const events: AskEventRow[] = eventsPull.rows.map((r) => ({
    id: r.id,
    type: r.event_type,
    occurredAt: r.occurred_at,
    occurredAtConfidence: (r.occurred_at_confidence ?? null) as AskEventRow['occurredAtConfidence'],
    occurredAtEarliest: r.occurred_at_earliest,
    occurredAtLatest: r.occurred_at_latest,
    note: r.notes,
    hasPhoto: Array.isArray(r.event_attachments) && r.event_attachments.length > 0,
    deletedAt: null, // filtered in the query
  }))

  // ── meals ── (the mapper lives in ./meals.ts so its test drives the real mapping)
  const meals: AskMealRow[] = mapAskMealRows(mealsPull.rows)

  // ── weights ──
  type WeightRowDb = { event_id: string; weight_kg: number; created_at: string; events: { occurred_at: string } | { occurred_at: string }[] | null }
  const weights: AskWeightRow[] = weightsPull.rows
    .map((r): AskWeightRow | null => {
      const ev = first(r.events)
      return ev ? { weightKg: Number(r.weight_kg), occurredAt: ev.occurred_at, createdAt: r.created_at, deletedAt: null } : null
    })
    .filter((w): w is AskWeightRow => w !== null)

  // ── regimens ──
  type RegimenRowDb = { id: string; medication_item_id: string | null; drug_name: string; status: string | null; started_at: string | null; ended_at: string | null; dose_amount: string | null }
  const regimens: AskRegimenRow[] = regimensPull.rows.map((r) => ({
    id: r.id,
    medicationItemId: r.medication_item_id,
    drugLabel: r.drug_name,
    status: r.status,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    doseAmount: r.dose_amount,
    deletedAt: null,
  }))

  // ── doses ──
  // drugLabel precedence mirrors the client: the regimen name wins for an explicitly-linked
  // dose; otherwise the LIBRARY ITEM name (medication_items.generic_name) names a regimen-
  // unlinked one-tap dose (the dominant B-135 shape) — the fix for the "a medication" collapse.
  type AdminRowDb = {
    medication_id: string | null
    medication_item_id: string | null
    adherence: string | null
    medication_items: { generic_name: string | null } | { generic_name: string | null }[] | null
  }
  type DoseRowDb = { id: string; occurred_at: string; medication_administrations: AdminRowDb | AdminRowDb[] | null }
  const regimenLabelById = new Map(regimens.map((r) => [r.id, r.drugLabel]))
  const doses: AskDoseRow[] = doseEventsPull.rows.map((r) => {
    const admin = first(r.medication_administrations)
    const medId = admin?.medication_id ?? null
    const itemId = admin?.medication_item_id ?? null
    const itemName = first(admin?.medication_items ?? null)?.generic_name ?? null
    const regimenLabel = medId ? (regimenLabelById.get(medId) ?? null) : null
    return {
      id: r.id,
      medicationId: medId,
      medicationItemId: itemId,
      drugLabel: regimenLabel ?? itemName ?? null,
      occurredAt: r.occurred_at,
      adherence: admin?.adherence ?? null,
      deletedAt: null,
    }
  })

  // ── arrangements ──
  type ArrRowDb = { id: string; food_item_id: string | null; active_from: string | null; active_until: string | null; food_items: { primary_protein: string | null; brand: string | null; product_name: string | null } | { primary_protein: string | null; brand: string | null; product_name: string | null }[] | null }
  const arrRows = arrangementsPull.rows
  const arrangements: AskFeedingArrangementRow[] = arrRows.map((r) => {
    const fi = first(r.food_items)
    return {
      id: r.id,
      foodItemId: r.food_item_id,
      foodLabel: fi ? `${fi.brand ?? ''} ${fi.product_name ?? ''}`.trim() || null : null,
      primaryProtein: fi?.primary_protein ?? null,
      activeFrom: r.active_from,
      activeUntil: r.active_until,
      deletedAt: null,
    }
  })
  // Foods currently free-fed (active_until IS NULL) — the §11 #6 intake-exclusion set.
  const freeFedFoodIds = new Set<string>(arrRows.filter((r) => r.active_until === null && r.food_item_id).map((r) => r.food_item_id as string))


  // ── trial / timezone / engine findings ──
  //
  // DELIBERATELY NOT GATED ON THE B-422 EFFECTIVE END, and the reason is G5.
  //
  // B-422 withdraws BEHAVIOUR from a trial nobody ended — the widget's write
  // path, the Signal engine's suppressions, the coverage denominator, the report
  // anchor. Ask does none of those: it has no write path, suppresses nothing, and
  // computes no denominator. What `dietTrialStatus` reports is the trial's STATE,
  // and the state genuinely is "active, day 412 of 56" — which is exactly what
  // the Pet-tab card is showing at the same moment (§4.3's milestone never
  // expires, so an overrun trial keeps its card and its day counter forever).
  // Gating here would make Ask answer "no trial" about a trial the owner can see
  // on screen, which is the G5 parity break the tool's own docstring forbids,
  // traded for no harm avoided.
  //
  // `since_trial_start` widens with the trial for the same reason: an owner
  // asking about "since the trial started" is asking about the span they can see.
  const trialRow = first((trialRes.data ?? []) as { started_at: string; target_duration_days: number | null; status: string }[])
  const trial = trialRow
    ? { startedAt: trialRow.started_at, targetDurationDays: trialRow.target_duration_days ?? 0, status: trialRow.status }
    : null
  const trialStartMs = trial ? (Number.isFinite(Date.parse(trial.startedAt)) ? Date.parse(trial.startedAt) : null) : null

  // B-443 — the day counter must bucket by the SAME zone the owner's card does, which is the
  // DEVICE zone. The client passes it on the request; prefer it over the stored
  // `user_profiles.timezone`, which can lag it (a never-stamped profile still carries
  // migration 001's `America/New_York` default). Stored is the fallback, null (→ UTC) the
  // last resort — never a silent New York the card never agreed with.
  const profile = profileRes.data as { timezone: string | null } | null
  const timezone = resolveIanaZone(requestTimezone, profile?.timezone)

  // ── reads ── (after the zone: a correction's date is the owner's local date, CUL-1406)
  const reads: AskCachedReadRow[] = readsPull.rows.map((r) => mapReadRow(r, { petName: pet.name, timezone, species: pet.species ?? null }))

  return {
    nowMs,
    petName: pet.name || 'your pet',
    species: pet.species || 'unknown',
    timezone,
    trialStartMs,
    trial,
    events,
    meals,
    weights,
    regimens,
    doses,
    arrangements,
    reads,
    freeFedFoodIds,
    engineFindingsRaw,
    wordsAllowed,
    recordIncomplete,
  }
}

// CUL-1982: the name a device's unsent rows take in `recordIncomplete` (generate-signal's
// UNSENT_ROWS_PULL, the same claim). The phone sends `unsent_rows: true` when it holds rows the
// server has not received (`readRecordGaps`, lib/ask.ts: any queue, any age, a failed read counts
// as yes; a refused row sets it too, and also `refused_rows`, which declines earlier). The
// server's copy is then missing entries, which is an incomplete read like any short pull: Ask answers nothing over it. Strictly `true`: an older build sends nothing
// and anything else is not the client's claim, so both keep today's behaviour.
export const UNSENT_ROWS_PULL = 'unsent'

export function withUnsentRows(pulls: readonly string[], unsentRows: unknown): string[] {
  return unsentRows === true ? [...pulls, UNSENT_ROWS_PULL] : [...pulls]
}

// ── Handler ─────────────────────────────────────────────────────────────────────

export const handler = async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return Response.json({ error: 'Unauthorized' }, { status: 401, headers: CORS_HEADERS })

  let body: { pet_id?: string; question?: string; conversation?: AskTurn[]; timezone?: string; unsent_rows?: unknown; refused_rows?: unknown; renders_visit?: unknown; question_may_quote_notes?: unknown }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400, headers: CORS_HEADERS })
  }
  const petId = typeof body.pet_id === 'string' ? body.pet_id : ''
  // The caller's device IANA zone (B-443) — validated in resolveIanaZone before use, so a
  // garbage or spoofed value is simply ignored in favour of the stored zone, never trusted.
  const requestTimezone = typeof body.timezone === 'string' ? body.timezone : null
  const unsentRows = body.unsent_rows
  // CUL-3032 (adversarial pass 2, B5): the visit block is drawn only by an app that says it can
  // draw it (visit summary PR-12 sends this). Any other app is never offered the tool, so a flag
  // switched on early can never put a bare pointer headline in front of an owner with the calls,
  // the caveat and the fixed lines missing beneath it.
  const clientDrawsVisit = body.renders_visit === true
  const question = typeof body.question === 'string' ? body.question.trim() : ''
  const conversation: AskTurn[] = Array.isArray(body.conversation)
    ? (body.conversation as unknown[])
        .filter((t): t is AskTurn => !!t && typeof t === 'object' && ((t as AskTurn).role === 'user' || (t as AskTurn).role === 'assistant') && typeof (t as AskTurn).content === 'string')
        .map((t) => ({ role: t.role, content: t.content, substantive: t.substantive === true, mayQuoteNotes: notesMark(t.mayQuoteNotes) }))
    : []
  if (!petId) return Response.json({ error: 'pet_id required' }, { status: 400, headers: CORS_HEADERS })
  if (!question) return Response.json({ error: 'question required' }, { status: 400, headers: CORS_HEADERS })
  if (question.length > 1000) return Response.json({ error: 'question too long' }, { status: 400, headers: CORS_HEADERS })

  const client: SupabaseClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } },
  )

  // The live warning, for a reply sent because something failed. Set once the pet is the caller's and Ask is on.
  let leadOnFailure: (() => Promise<string | null>) | null = null
  try {
    const nowMs = Date.now()

    // 0. Verify the caller uid (§4.6). Reads below are RLS-scoped by this JWT; getUser is
    //    defense-in-depth + a clean 401 (rather than an RPC RAISE surfacing as a 500).
    const { data: { user }, error: authErr } = await client.auth.getUser()
    if (authErr || !user) return Response.json({ error: 'Unauthorized' }, { status: 401, headers: CORS_HEADERS })

    // 1. OWNERSHIP GATE — BEFORE any cap increment or model call (the B-354 PR 3 pattern).
    //    RLS already scopes this read to the caller's pets, so a foreign/missing pet returns
    //    no row → uniform 404 (never an existence oracle, never a burned cap unit).
    const { data: pet } = await client.from('pets').select('name, species').eq('id', petId).maybeSingle()
    if (!pet) return Response.json({ error: 'Pet not found' }, { status: 404, headers: CORS_HEADERS })

    // 2. Flags (§8) — fail CLOSED (a missing/unreachable/malformed row hides the feature).
    //    ask_enabled gates the whole surface; ask_general_enabled is the general-mode sub-gate.
    const { data: cfg } = await client.from('app_config').select('key, value').in('key', [ASK_FLAG, GENERAL_FLAG, 'ai_caps', ASK_VISIT_FLAG, VISIT_SUMMARY_FLAG])
    const cfgRows = (cfg ?? []) as { key: string; value: unknown }[]
    const askEnabled = resolveAllowlistFlagFromRows(cfgRows, ASK_FLAG, user.id, false)
    if (!askEnabled) return featureDisabledResponse()
    // CUL-3544: every read of the saved warnings so far, the first one from the moment it starts, so a reply
    // sent because something else failed still says what it found.
    let savedSoFar: Promise<Saved> | null = null
    const readOnceMore = async (): Promise<Saved> => {
      const saved = await readSavedAgain(client, petId, savedSoFar ?? Promise.resolve(null))
      savedSoFar = Promise.resolve(saved)
      return saved
    }
    leadOnFailure = async () => {
      const petName = pet.name || 'your pet'
      return savedSoFar === null ? await cachedSafetyLead(client, petId, petName) : leadingSafetyText(await readOnceMore(), petName, Date.now())
    }
    const generalEnabled = resolveAllowlistFlagFromRows(cfgRows, GENERAL_FLAG, user.id, false)
    // CUL-3032 (§6.6): visit recall needs its own flag AND the summary's (phase 1), both failing
    // closed; the permission is read below, after the shipped AI permission.
    const visitFlagsOn = resolveAllowlistFlagFromRows(cfgRows, ASK_VISIT_FLAG, user.id, false) &&
      resolveAllowlistFlagFromRows(cfgRows, VISIT_SUMMARY_FLAG, user.id, false)

    // 2b. CUL-552 PR 2 (D10, the whole boundary): no recorded yes, no model call. Read through
    //     service_role for the uid step 0 verified, failing closed (a missing row or a failed
    //     read is declined). BEFORE any cap read or increment, so a declined owner spends no
    //     unit, and before any record read but the Signal cache: the designed deflection,
    //     with the engine's live safety finding still leading it (escalations never hide).
    if (!(await readAiBoundaryConsent(serviceClient(), user.id))) {
      return answerResponse(await consentOffAnswer(client, petId, pet.name || 'your pet'))
    }
    // 2c. CUL-2004: an entry the server refused is missing from its copy until the owner acts, so
    //     Ask answers nothing over it (the safety finding still leads), before any cap is touched.
    if (refusedRowsClaimed(body.refused_rows)) {
      console.warn('ask: declined over refused rows on the device:', petId)
      return answerResponse(await refusedRowsAnswer(client, petId, pet.name || 'your pet', conversationAlreadyCredited(conversation)))
    }
    const caps = resolveAskCaps(cfgRows.find((r) => r.key === 'ai_caps')?.value)
    // 2d. CUL-3032: the visit summary permission (both scopes, the summary's current copy), read
    //     the way summarize-visit reads it, failing closed. Off ⇒ the tool is never offered.
    const visitRecall = clientDrawsVisit && visitFlagsOn && (await readVisitSummaryConsent(serviceClient(), user.id))

    // 3. PRE-model cap gate (§9 / D9). Computed from the client-passed in-memory conversation
    //    (D8) + a READ (not increment) of the monthly conversation total — the credit only
    //    commits post-answer. A per-conversation-full or over-conversation-cap request stops
    //    here with a typed cap body, before any model call.
    const alreadyCredited = conversationAlreadyCredited(conversation)
    const priorTurns = priorAssistantTurns(conversation)
    // Only read the monthly total when a conversation cap is actually set (default: uncapped
    // experiment tier → skip the read entirely).
    const convMonthCount = !alreadyCredited && caps.conversationMonthly != null ? await inTime(readConversationMonthCount(client, nowMs), ONLY_READ_MS, 'the count for the month') : null
    const preGate = resolvePreModelGate({ flagEnabled: askEnabled, alreadyCredited, priorAssistantTurns: priorTurns, conversationMonthCount: convMonthCount, caps })
    if (!preGate.allow) {
      if (preGate.reason === 'feature_disabled') return featureDisabledResponse()
      return capReachedResponse(preGate.grain, preGate.cap, nowMs, await cachedSafetyLead(client, petId, pet.name || 'your pet'))
    }

    // 4. Increment ask_message — the COST grain, every model-answering turn (D9). Over the
    //    daily backstop ⇒ typed cap body (the unit is already burned — abuse-safe direction).
    const messageDayCount = await saveUsage(client, MESSAGE_KEY, ONLY_READ_MS)
    const msgGate = resolveMessageCap(messageDayCount, caps)
    if (!msgGate.allow && msgGate.reason === 'cap_reached') {
      return capReachedResponse(msgGate.grain, msgGate.cap, nowMs, await cachedSafetyLead(client, petId, pet.name || 'your pet'))
    }

    // 5. The model path. No API key ⇒ honest llm_unavailable (non-substantive, no credit) —
    //    Ask needs the network for an LLM answer (the deliberate online-only exception, §3.2).
    const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
    if (!apiKey) {
      console.warn('ask: ANTHROPIC_API_KEY unset — returning llm_unavailable')
      return answerResponse({ ...buildDeflection('llm_unavailable', pet.name || 'your pet'), safetyLead: await leadOnFailure() })
    }
    const model = Deno.env.get('ASK_MODEL') || ASK_MODEL // S3 — model id via env override

    // 5b. CUL-3340 (PM, 2026-12-28, "Q-2 A"): the words an owner typed on an entry need their own
    //     yes, `record_reading`, the one Record asks for, under the wording shown today. Anything
    //     else is a no: Ask still answers from the counts, dates and signs, and never fetches the
    //     notes, the read's description or the foreign material note.
    const readNotesYes = () => readRecordReadingConsent(serviceClient(), user.id, RECORD_READING_COPY_VERSION)
    const wordsAllowed = await readNotesYes()

    // Each yes this question runs on, read again before every request (`record_reading` needs both).
    const mayStillSend = async (visitRead: boolean) =>
      (wordsAllowed ? await readNotesYes() : await readAiBoundaryConsent(serviceClient(), user.id)) &&
      (!visitRead || (await readVisitSummaryConsent(serviceClient(), user.id)))

    // 5c. CUL-3456: a suggestion AI wrote while it could read notes, tapped after the yes was taken
    //     back (on another phone, say). The question may quote a note, so it is not sent. The credit
    //     stands as it was and the live safety finding still leads.
    //     The daily message unit is already spent, as on every decline below step 4.
    if (!wordsAllowed && notesMark(body.question_may_quote_notes)) {
      const petName = pet.name || 'your pet'
      return answerResponse({
        ...buildDeflection('withheld_suggestion', petName),
        safetyLead: await cachedSafetyLead(client, petId, petName),
        conversationCredited: alreadyCredited,
      })
    }

    // 6. Fetch the working set (RLS-scoped) and run the bounded plan-loop.
    const fetched = await fetchContext(client, petId, pet as { name: string; species: string }, nowMs, requestTimezone, wordsAllowed, () => (savedSoFar = readSavedFindings(client, petId)))
    const ctx = { ...fetched, recordIncomplete: withUnsentRows(fetched.recordIncomplete, unsentRows) }

    // 6a. CUL-989 — a pull that did not read to the end answers NOTHING. Ask speaks counts, dates
    //     and "how is she doing" in the record's voice, and over a partial record every one of
    //     them could be an old slice sounding current, or a quiet stretch that is only unread.
    //     So: the designed can't-answer-right-now deflection (non-substantive, no credit burned),
    //     with the engine's live safety finding still leading it (escalations are never hidden),
    //     and an error-level log naming the pulls, because a silent shortfall is the whole defect.
    if (ctx.recordIncomplete.length > 0) {
      console.error('ask incomplete pulls:', petId, ctx.recordIncomplete.join(', '))
      // CUL-1982: the phone's unsent entries are named when they are a cause (the owner can act
      // on that one); a server-side short pull alone keeps the cause-neutral copy.
      const withheld = ctx.recordIncomplete.includes(UNSENT_ROWS_PULL)
        ? buildDeflection('unsent_rows', ctx.petName)
        : buildDeflection('llm_unavailable', ctx.petName)
      const { changed, lead, every } = warningsSince(ctx.engineFindingsRaw, ctx.nowMs, await readOnceMore(), ctx.petName, Date.now())
      return answerResponse({
        ...withheld,
        safetyLead: changed ? every : lead,
        conversationCredited: alreadyCredited,
      })
    }

    const loop = await runAskLoop(client, ctx, question, conversation, generalEnabled, apiKey, model, { on: visitRecall, petId }, mayStillSend)

    // 6b. STRUCTURALLY attach a live engine SAFETY finding as the leading card (§7.2 — safety
    //     leads, never dropped). This is NOT model-discretionary: whatever the model did (a
    //     bare count, a deflection, a general answer), a live safety finding from the engine's
    //     cached findings is surfaced beside the answer. The engine is the only minter (relay-
    //     only), so this can never fabricate an escalation; it only refuses to hide one (the A4
    //     adversarial #6 fix). Engine silent ⇒ null (silence ≠ wellness).
    //     The saved row is read once more first, for a warning saved while the model wrote (CUL-3544).
    const answerBody = withSafetyLead(loop, ctx, await readOnceMore())

    // 7. Commit the VALUE grain (D9): ONLY on a substantive answer in a not-yet-credited
    //    conversation. A deflection / floor / fallback is free on this grain; a follow-up in
    //    an already-credited conversation does not commit a second credit (D8/D9).
    let conversationCredited = alreadyCredited
    if (isSubstantiveOutcome(answerBody.outcome) && !alreadyCredited) {
      // Best-effort commit. Even if the save failed or is still on its way, the answer stands and we still mark
      // the conversation credited so the client's follow-ups in THIS conversation don't attempt
      // a re-commit (abuse-safe: an uncounted conversation is still bounded by the ask_message
      // daily backstop, so a lost increment can't be farmed for unlimited value).
      await saveUsage(client, CONVERSATION_KEY, CREDIT_SAVE_MS)
      conversationCredited = true
    }
    return answerResponse({ ...answerBody, conversationCredited, notesReadable: wordsAllowed })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('ask error:', message)
    // Honest, guarded fallback — never a raw 500 to the surface (the deflection is designed).
    return answerResponse({ ...buildDeflection('llm_unavailable', 'your pet'), safetyLead: leadOnFailure ? await leadOnFailure() : null })
  }
}

// Guard the listener so importing this module for `deno test` does not bind a server
// (which crashes the test runner). import.meta.main is true only for the deployed entrypoint.
if (import.meta.main) {
  Deno.serve(handler)
}
