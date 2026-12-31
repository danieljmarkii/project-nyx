import { supabase } from './supabase';
import { getDb } from './db';
import { getDeviceTimezone } from './profile';
import { recordGapsForAskSql } from './syncQueue';
// The row predicate rather than monthReads' LOOK_EVENT_TYPE: lookDisplay has no RN or
// lucide edge, where monthReads reaches constants/eventTypes (see the note below).
import { ALL_TYPE_PARAM } from './historyDoors';
import { isLookRow } from './lookDisplay';
// Type-only: erased at build, so this module stays free of the lucide/RN dependency
// constants/eventTypes.ts pulls in (lib/ask.ts is deliberately unit-testable offline).
import type { EventTypeKey } from '../constants/eventTypes';

// Ask — the client data layer (B-228, PR A5; requirements §3, §4, §9.3).
//
// This is the thin, PURE-where-possible half of the Ask client surface: the typed
// response contract (mirrored from the `ask` Edge Function — supabase/functions/ask/
// answer.ts, NOT imported because that's Deno/remote code), the single network call,
// the deterministic client-side suggested-chips generator (read straight from local
// SQLite, data-aware — §3.2), and the pure tap-through resolver the answer card uses
// to open a source view. Kept free of React/router imports so it's unit-testable
// offline (the store + screen own the stateful/navigational parts).
//
// SAFETY posture inherited from the server: the client never computes a number and
// never authors an answer. Every rendered numeral comes from `component`/`provenance`
// the server built from a tool result; the client only lays them out (§5.4). Suggested
// chips are QUESTIONS (never claims), seeded from which data the pet actually has, so a
// pet with no vomit history never sees a vomit chip.

// ── The typed response contract (mirror of the server's typed 200 bodies) ─────────

/** A typed component descriptor the client renders with EXISTING chart components
 *  (§5.4). The server builds `data` from a captured tool result, so every numeral is
 *  honest by construction; the server never returns markup. Today the server emits
 *  `spark` (weight series) and `ranked` (top foods / proteins / time-of-day bands);
 *  `pips` and `tiles` are in the contract for future tools and rendered defensively. */
export type AskComponentDescriptor =
  | { kind: 'pips'; data: unknown }
  | { kind: 'spark'; data: number[] }
  | { kind: 'ranked'; data: { label: string; count: number }[] }
  | { kind: 'tiles'; data: { label: string; value: string }[] };

/** A tap-through descriptor the client resolves to a filtered History/Patterns view
 *  or a single event's detail (D6 provenance interaction). */
export type AskTapThrough =
  | { kind: 'events'; eventIds: string[] }
  | { kind: 'filter'; symptomType?: string; window?: string };

export interface AskProvenance {
  /** The window the answer used, stated ("the last 7 days" / "all time"). */
  window: string | null;
  /** Owner-facing denominator/coverage line ("7 events · logging on 28 of 30 days"). */
  denominator: string | null;
  tapThrough: AskTapThrough | null;
}

/** The four-way plan contract's outcomes (§5.3). `answer`/`relayed_safety`/`general`
 *  are substantive (they committed the free conversation credit). */
export type AskOutcome =
  | 'answer'
  | 'relayed_safety'
  | 'general'
  | 'clinical_judgment'
  | 'reassurance_fishing'
  | 'unsupported'
  | 'ambiguous'
  | 'data_gap'
  | 'bulk_export'
  | 'llm_unavailable';

/** A successful answer body (the `success: true` shape). */
export interface AskAnswerBody {
  outcome: AskOutcome;
  substantive: boolean;
  headline: string;
  detail: string;
  component: AskComponentDescriptor | null;
  provenance: AskProvenance | null;
  /** A live engine SAFETY finding relayed verbatim, leading the answer (§7.2). Null
   *  when the engine is silent (silence never reassures). */
  safetyLead: string | null;
  /** The DETERMINISTIC, server-built recount of a photo read this answer featured (A8).
   *  The photo's clinical content is NEVER model prose — the model is redacted of the
   *  benign detail and this line (present-only, never "looks fine") carries the read, so
   *  the never-reassure-on-absence invariant is structural, not denylist-gated (§7.7).
   *  Null when no photo read was featured. Rendered as its own calm line in the card. */
  readLine: string | null;
  followups: string[];
  /** Whether THIS conversation has now committed its free credit — echoed back on the
   *  next request so a follow-up in the same conversation doesn't commit a second (D9). */
  conversationCredited: boolean;
  generalMode: boolean;
  /** CUL-3033: what the server drew from a visit's stored summary (Ask spec §6.6), verbatim and
   *  dated, each quote opening its source. Absent or null when no visit was read this turn. */
  visit?: AskVisitBlock | null;
  /** CUL-3456: notes could be read while this was written, so its suggestions may quote one. */
  notesReadable?: boolean;
}

/** Where a visit quote came from, as the server sent it (`supabase/functions/ask/visits.ts`
 *  `VisitPointer`). Ask never quotes paperwork, so a file pointer never arrives. */
export type AskVisitPointer =
  | { source: 'notes'; visit_id: string; start?: number; end?: number }
  | { source: 'question'; visit_id: string; question_id: string };

export type AskVisitLineKind = 'call' | 'decided' | 'found' | 'question';

/** One quote, word for word, with its visit's date. `pointer` is null only when the server sent
 *  one this client cannot read: the quote still renders, it just cannot open (never dropped). */
export interface AskVisitQuote {
  visitedOn: string;
  visitedLabel: string;
  kind: AskVisitLineKind;
  quote: string;
  pointer: AskVisitPointer | null;
}

/** A call pointer (CUL-3064): one of the block's fixed lines, word for word, and the visit whose
 *  summary it opens. */
export interface AskVisitCallPointer {
  visitId: string;
  text: string;
}

export interface AskVisitBlock {
  quotes: AskVisitQuote[];
  /** Fixed lines drawn by the server (call pointers, the caveat, withheld, a later visit). */
  notes: string[];
  /** Which of `notes` open a visit's summary. A pointer's text is always also in `notes`, so a
   *  pointer this client cannot read still renders, as text that does not open. */
  pointers: AskVisitCallPointer[];
  /** Which of `notes` open a visit's page (CUL-3082): a call line from a visit with no summary,
   *  which has no summary to open. Same rule as `pointers`. */
  visitDoors: AskVisitCallPointer[];
}

/** The cap-reached body (§9.3). `grain` = which counter tripped; `cap` = its period. */
export interface AskCapReached {
  cap_reached: true;
  grain: 'conversation' | 'message';
  cap: 'daily' | 'monthly';
  resets_at: string;
  /** The pet's live warning, in its saved words (CUL-3672). Null: none, or it could not be read. */
  safetyLead: string | null;
}

/** The feature-disabled body — the flag is off for this caller (fail-closed). */
export interface AskFeatureDisabled {
  feature_disabled: true;
}

export type AskResponse =
  | { ok: true; answer: AskAnswerBody }
  | { ok: true; capped: AskCapReached }
  | { ok: true; disabled: AskFeatureDisabled }
  // A transport/decode failure. The surface renders this as the same honest,
  // never-blank llm_unavailable deflection the server would — Ask is online-only, so a
  // network miss is an expected, designed state, never an error toast (§3.2).
  | { ok: false; error: string };

/** An in-session conversation turn sent to the stateless server (D8 — held in client
 *  memory, never persisted). An assistant turn carries `substantive` so the server can
 *  tell whether this conversation already committed its credit (D9). */
export interface AskTurn {
  role: 'user' | 'assistant';
  content: string;
  substantive?: boolean;
  /** CUL-3456: a tapped suggestion that may quote a note. The server withholds it once there is no
   *  yes to reading notes. Absent on the owner's own words. */
  mayQuoteNotes?: boolean;
}

// ── The network call ──────────────────────────────────────────────────────────────

/** Ask a question over the pet's record. Passes the prior in-memory conversation so
 *  the server can serve follow-ups + honor the D9 credit rule without a transcript.
 *  Never throws: a transport error resolves to `{ ok: false }` (the online-only
 *  designed-offline state), and a cap/disabled body resolves to its typed branch. */
export async function askQuestion(params: {
  petId: string;
  question: string;
  conversation: AskTurn[];
  /** The question is a tapped suggestion that may quote a note (CUL-3456). */
  mayQuoteNotes?: boolean;
}): Promise<AskResponse> {
  try {
    // CUL-1982 / CUL-2004: whether this phone still holds entries the server lacks, pending or
    // refused. Ask answers from the server's copy, so either one makes it deflect rather than
    // answer as if that copy were whole.
    const { unsentRows, refusedRows } = await readRecordGaps();
    const { data, error } = await supabase.functions.invoke('ask', {
      // timezone: the DEVICE zone, so the server's trial "Day N" buckets by the same clock the
      // card does (B-443). null when the runtime can't resolve one → the server falls back to
      // the stored zone. Never guessed (getDeviceTimezone returns null, not UTC).
      body: {
        pet_id: params.petId,
        question: params.question,
        conversation: params.conversation,
        timezone: getDeviceTimezone(),
        unsent_rows: unsentRows,
        refused_rows: refusedRows,
        // CUL-3033: this client draws the answer's visit block (quotes, then every fixed line), so
        // the server may offer its visit tool (Ask spec §6.6's gate; still behind ask_visit_recall).
        // Said only while this phone has the summary on too: a quote opens the summary's source
        // screen, which a phone with the flag off draws as a way back and nothing else.
        renders_visit: visitSummaryOnNow(),
        question_may_quote_notes: params.mayQuoteNotes === true,
      },
    });
    if (error) return { ok: false, error: error.message };
    return parseAskResponse(data);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The phone's own `visit_summary` flag, read lazily (as lib/pdf.ts does: the hook module pulls
 *  the auth store into every importer). A module that cannot load reads as off: Ask then answers
 *  as it did before visit recall, never with a quote that opens nothing. */
function visitSummaryOnNow(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { allowlistFlagNow } = require('../hooks/useAppConfig') as typeof import('../hooks/useAppConfig');
    return allowlistFlagNow('visit_summary');
  } catch {
    return false;
  }
}

/** CUL-2004: the two gaps the phone reports, from one statement (a drain can move a row from
 *  refused to pending between two reads). A refused row also sets `unsent_rows`, so a server
 *  without the refused gate (a rollback) still declines; the current one lets refused lead. A
 *  failed read declines as unsent (CUL-1982's rule) and never claims an entry couldn't be saved
 *  when the phone could not look. Exported for unit tests. */
export async function readRecordGaps(): Promise<{ unsentRows: boolean; refusedRows: boolean }> {
  try {
    const row = await getDb().getFirstAsync<{ unsent: number; refused: number }>(recordGapsForAskSql());
    const refusedRows = (row?.refused ?? 0) > 0;
    return { unsentRows: (row?.unsent ?? 0) > 0 || refusedRows, refusedRows };
  } catch {
    return { unsentRows: true, refusedRows: false };
  }
}

/** Discriminate the raw JSON body into the typed union. Exported for unit tests. A
 *  malformed/empty body falls to `{ ok:false }` — the surface degrades to the designed
 *  llm_unavailable state rather than rendering a half-parsed answer. */
export function parseAskResponse(data: unknown): AskResponse {
  if (!data || typeof data !== 'object') return { ok: false, error: 'empty response' };
  const d = data as Record<string, unknown>;
  if (d.feature_disabled === true) return { ok: true, disabled: { feature_disabled: true } };
  if (d.cap_reached === true) {
    const grain = d.grain === 'conversation' ? 'conversation' : 'message';
    const cap = d.cap === 'monthly' ? 'monthly' : 'daily';
    const resets_at = typeof d.resets_at === 'string' ? d.resets_at : '';
    return { ok: true, capped: { cap_reached: true, grain, cap, resets_at, safetyLead: typeof d.safetyLead === 'string' && d.safetyLead ? d.safetyLead : null } };
  }
  if (typeof d.outcome === 'string' && typeof d.headline === 'string') {
    return { ok: true, answer: coerceAnswerBody(d) };
  }
  return { ok: false, error: 'unrecognized response' };
}

function coerceAnswerBody(d: Record<string, unknown>): AskAnswerBody {
  const followups = Array.isArray(d.followups)
    ? (d.followups as unknown[]).filter((f): f is string => typeof f === 'string')
    : [];
  return {
    outcome: d.outcome as AskOutcome,
    substantive: d.substantive === true,
    headline: typeof d.headline === 'string' ? d.headline : '',
    detail: typeof d.detail === 'string' ? d.detail : '',
    component: coerceComponent(d.component),
    provenance: coerceProvenance(d.provenance),
    safetyLead: typeof d.safetyLead === 'string' ? d.safetyLead : null,
    readLine: typeof d.readLine === 'string' ? d.readLine : null,
    followups,
    conversationCredited: d.conversationCredited === true,
    generalMode: d.generalMode === true,
    visit: coerceVisitBlock(d.visit),
    notesReadable: d.notesReadable === true,
  };
}

const VISIT_KINDS: readonly AskVisitLineKind[] = ['call', 'decided', 'found', 'question'];

/** The visit block, kept whole. A line the server drew is never dropped for a bad field: a quote
 *  with no readable pointer renders as text, an unknown kind reads as a call line (the louder heading). Only a quote
 *  with no words is skipped, since there is nothing to show. Exported for unit tests. */
export function coerceVisitBlock(v: unknown): AskVisitBlock | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const quotes: AskVisitQuote[] = [];
  for (const raw of Array.isArray(o.quotes) ? (o.quotes as unknown[]) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const q = raw as Record<string, unknown>;
    if (typeof q.quote !== 'string' || q.quote.length === 0) continue;
    quotes.push({
      visitedOn: typeof q.visitedOn === 'string' ? q.visitedOn : '',
      visitedLabel: typeof q.visitedLabel === 'string' ? q.visitedLabel : '',
      kind: VISIT_KINDS.includes(q.kind as AskVisitLineKind) ? (q.kind as AskVisitLineKind) : 'call',
      quote: q.quote,
      pointer: coerceVisitPointer(q.pointer),
    });
  }
  const notes = Array.isArray(o.notes)
    ? (o.notes as unknown[]).filter((n): n is string => typeof n === 'string' && n.length > 0)
    : [];
  const pointers = coerceDoors(o.pointers, notes);
  const visitDoors = coerceDoors(o.visit_doors, notes);
  return quotes.length > 0 || notes.length > 0 ? { quotes, notes, pointers, visitDoors } : null;
}

/** A door opens only a line the block renders: one whose text is not in `notes` is dropped, never
 *  drawn as an extra line (the server always sends the text in both). */
function coerceDoors(v: unknown, notes: readonly string[]): AskVisitCallPointer[] {
  const doors: AskVisitCallPointer[] = [];
  for (const raw of Array.isArray(v) ? (v as unknown[]) : []) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Record<string, unknown>;
    if (typeof p.visit_id !== 'string' || p.visit_id.length === 0) continue;
    if (typeof p.text !== 'string' || !notes.includes(p.text)) continue;
    doors.push({ visitId: p.visit_id, text: p.text });
  }
  return doors;
}

function coerceVisitPointer(p: unknown): AskVisitPointer | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  if (typeof o.visit_id !== 'string' || o.visit_id.length === 0) return null;
  if (o.source === 'notes') {
    return {
      source: 'notes',
      visit_id: o.visit_id,
      ...(typeof o.start === 'number' ? { start: o.start } : {}),
      ...(typeof o.end === 'number' ? { end: o.end } : {}),
    };
  }
  if (o.source === 'question' && typeof o.question_id === 'string' && o.question_id.length > 0) {
    return { source: 'question', visit_id: o.visit_id, question_id: o.question_id };
  }
  return null;
}

function coerceComponent(c: unknown): AskComponentDescriptor | null {
  if (!c || typeof c !== 'object') return null;
  const k = (c as { kind?: unknown }).kind;
  const data = (c as { data?: unknown }).data;
  if (k === 'spark' && Array.isArray(data) && data.every((n) => typeof n === 'number')) {
    return { kind: 'spark', data: data as number[] };
  }
  if (k === 'ranked' && Array.isArray(data)) {
    const rows = (data as unknown[])
      .filter((r): r is { label: unknown; count: unknown } => !!r && typeof r === 'object')
      .map((r) => ({ label: String((r as { label: unknown }).label ?? ''), count: Number((r as { count: unknown }).count) || 0 }));
    return rows.length ? { kind: 'ranked', data: rows } : null;
  }
  if (k === 'tiles' && Array.isArray(data)) {
    const rows = (data as unknown[])
      .filter((r): r is { label: unknown; value: unknown } => !!r && typeof r === 'object')
      .map((r) => ({ label: String((r as { label: unknown }).label ?? ''), value: String((r as { value: unknown }).value ?? '') }));
    return rows.length ? { kind: 'tiles', data: rows } : null;
  }
  if (k === 'pips') return { kind: 'pips', data };
  return null;
}

function coerceProvenance(p: unknown): AskProvenance | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  return {
    window: typeof o.window === 'string' ? o.window : null,
    denominator: typeof o.denominator === 'string' ? o.denominator : null,
    tapThrough: coerceTapThrough(o.tapThrough),
  };
}

function coerceTapThrough(t: unknown): AskTapThrough | null {
  if (!t || typeof t !== 'object') return null;
  const o = t as Record<string, unknown>;
  if (o.kind === 'events' && Array.isArray(o.eventIds)) {
    const ids = (o.eventIds as unknown[]).map(String).filter(Boolean);
    return ids.length ? { kind: 'events', eventIds: ids } : null;
  }
  if (o.kind === 'filter') {
    return {
      kind: 'filter',
      symptomType: typeof o.symptomType === 'string' ? o.symptomType : undefined,
      window: typeof o.window === 'string' ? o.window : undefined,
    };
  }
  return null;
}

// ── Tap-through resolution (pure — the screen does the router.push) ────────────────

/** A resolved navigation target the answer card hands to expo-router. */
export type AskNav =
  | { pathname: '/event/[id]'; params: { id: string } }
  | { pathname: '/insights/[metric]'; params: { metric: string } }
  | { pathname: '/insights' }
  // B-378 — the filtered History list a symptom count was drawn from. `window` is History's own
  // vocabulary (today/7d/14d/30d/trial, HV-11); absent = all time.
  // The screen adds a `ts` nonce at nav time so the filter re-applies even when the History
  // tab is already mounted.
  | { pathname: '/(tabs)/history'; params: { type: string; window?: string } };

// The symptom event_types that have a real `/insights/[metric]` detail screen (a
// symptom-count trend). count_symptom/time_of_day only parameterize over these
// (ASK_SYMPTOM_TYPES), so a symptom `filter` always resolves to a live Patterns detail.
const SYMPTOM_METRICS = new Set(['vomit', 'diarrhea', 'stool_normal', 'lethargy', 'itch', 'scratch', 'skin_reaction', 'cough', 'sneeze']);

// B-378 — the symptoms History can render as a `?type=` filter: the intersection of
// SYMPTOM_METRICS and the event types on History's type sheet. `scratch` and
// `skin_reaction` are valid schema values with a Patterns detail but NO History filter row, so
// they stay on the Patterns route. Typed EventTypeKey so a typo here fails the type-check
// rather than silently degrading to an unfiltered History list.
const HISTORY_SYMPTOM_TYPES = new Set<EventTypeKey>(['vomit', 'diarrhea', 'stool_normal', 'lethargy', 'itch', 'cough', 'sneeze']);

/** The History `?type=` value for an Ask symptom, or null when History has no filter for it. */
function historySymptomType(symptomType: string | undefined): EventTypeKey | null {
  return symptomType && (HISTORY_SYMPTOM_TYPES as ReadonlySet<string>).has(symptomType)
    ? (symptomType as EventTypeKey)
    : null;
}

/**
 * What History can show for Ask's link, decided by the screen that renders the link
 * (HV-11 / CUL-1168; spec §3.9, §5.8, BRK-5). Required on both resolvers, never defaulted:
 * a caller that forgot it would quietly offer a window History may not show.
 */
export interface AskHistoryReach {
  /** History offers *Since the trial started* for this pet today (`isWindowOffered` over
   *  the same facts History reads). False while that is still being read. */
  trialWindowOffered: boolean;
  /** Record is open for this account: a link that would open Patterns opens Record on
   *  everything instead (`patternsHref`, CUL-3335). */
  recordOpen: boolean;
}

/** The History `?window=` params for an Ask window History can represent EXACTLY, or null when
 *  it can't, in which case the caller keeps the window-agnostic Patterns route.
 *
 *  Exact-match-only is deliberate (pm-feature-review, B-378): widening to a superset (14d→30d,
 *  since_trial_start→all-time) would make the source list show MORE rows than the count it is
 *  meant to audit — "3 since the trial started" opening onto 15 all-time vomits — which is the
 *  G5 "Ask's number must never disagree with the Timeline's" red line surfacing at the UI. A
 *  window History can't reproduce exactly is better audited on Patterns, which makes no count
 *  promise. Returns `{}` (not `{ window: undefined }`) for all-time so the spread adds no key.
 *
 *  History's window table (HV-11) reproduces *Last 14 days* too, and *Since the trial
 *  started* ONLY while History offers it for this pet today.
 *  Ask counts `since_trial_start` over any `status = 'active'` trial, and History offers the
 *  window only while `isTrialRunning` says the trial runs (§3.9, B-422): a trial nobody closed
 *  is still Ask's trial after its grace, and History would show All time there. Both start on
 *  the trial's first local day and run through today, so where History offers it the two
 *  spans are the same days.
 *
 *  STATED LIMIT (BRK-5, CUL-1251): History v2's 7 / 14 / 30 days are LOCAL days; the `ask`
 *  function still counts those three as UTC days. The link lands on the window table's span;
 *  an entry near UTC midnight can sit in one count and not the other until the server moves. */
function historyWindow(askWindow: string | undefined, reach: AskHistoryReach): { window?: string } | null {
  switch (askWindow) {
    case '7d': return { window: '7d' };
    case '30d': return { window: '30d' };
    case 'all': return {};      // all time — an exact match, expressed as a History link with no window
    case '14d': return { window: '14d' };
    case 'since_trial_start': return reach.trialWindowOffered ? { window: 'trial' } : null;
    default: return null;       // unset → no exact History window
  }
}

/** Resolve a provenance tap-through to a navigation target, or null when nothing is
 *  linkable. A symptom `filter` History can render, WITH a window History can reproduce exactly,
 *  opens the FILTERED History list (B-378 — the mock's "Open in History", auditing the whole
 *  count at its source). A symptom History can't render (scratch/skin_reaction), OR a window it
 *  can't reproduce exactly (see `historyWindow`), opens that symptom's Patterns detail — the
 *  window-agnostic view that makes no count promise, so the source can never contradict the
 *  count (G5). Any other filter opens the Patterns index, or Record once it is open. An `events` tap-through has no
 *  type/window to filter History by, so it opens the first (most-recent) event's detail — the
 *  honest available target. Pure, so the mapping is unit-testable and the "does this even go
 *  anywhere" decision stays out of the render path. A registered door into History
 *  (`lib/historyDoors.ts`). */
export function resolveTapThrough(tp: AskTapThrough | null | undefined, reach: AskHistoryReach): AskNav | null {
  if (!tp) return null;
  if (tp.kind === 'events') {
    return tp.eventIds.length ? { pathname: '/event/[id]', params: { id: tp.eventIds[0] } } : null;
  }
  // filter
  const historyType = historySymptomType(tp.symptomType);
  const hw = historyType ? historyWindow(tp.window, reach) : null;
  if (historyType && hw) {
    return { pathname: '/(tabs)/history', params: { type: historyType, ...hw } };
  }
  if (tp.symptomType && SYMPTOM_METRICS.has(tp.symptomType)) {
    return { pathname: '/insights/[metric]', params: { metric: tp.symptomType } };
  }
  if (!reach.recordOpen) return { pathname: '/insights' };
  // A filter naming no symptom is an answer about how meals were finished (`intake_summary`,
  // `intake_trend`: the server sends it for nothing else), so it opens Eating, where refused and
  // unfinished meals are said, as the rundown's appetite tile does. A type this build does not
  // know opens everything. The screen adds the nonce at the tap.
  return { pathname: '/(tabs)/history', params: { type: tp.symptomType ? ALL_TYPE_PARAM : 'meal' } };
}

/** Does this tap-through need to know whether History offers the trial window? Only a
 *  History-renderable symptom counted since the trial started: the answer card reads the
 *  trial for that case alone. */
export function tapThroughNeedsTrialWindow(tp: AskTapThrough | null | undefined): boolean {
  return (
    tp?.kind === 'filter' &&
    tp.window === 'since_trial_start' &&
    historySymptomType(tp.symptomType) !== null
  );
}

/** The owner-facing "go" label for a tap-through (mock §2 provenance row). The label MUST
 *  name where it actually lands (pm-feature-review: a mislabelled provenance link is the
 *  one interaction the feature's trust is built on). It opens the filtered History list — and
 *  reads "Open in History" — ONLY when `resolveTapThrough` would actually route there: a
 *  History-renderable symptom with a window History can reproduce exactly (B-378). Everything
 *  else that came from a filter opens Patterns. A single event opens the event; a several-event
 *  tap-through has no filtered route, so it opens the LATEST event and says so. Null when there's
 *  nowhere to go. */
export function tapThroughLabel(tp: AskTapThrough | null | undefined, reach: AskHistoryReach): string | null {
  if (!tp) return null;
  if (tp.kind === 'events') {
    if (tp.eventIds.length === 0) return null;
    return tp.eventIds.length === 1 ? 'Open the event' : 'Open the latest event';
  }
  if (historySymptomType(tp.symptomType) && historyWindow(tp.window, reach)) return 'Open in History';
  return 'Open in Patterns';
}

/** The client-built deflection body for the online-only designed-offline / transport-
 *  failure state (§3.2). Copy is kept VERBATIM-IDENTICAL to the server's `llm_unavailable`
 *  deflection (supabase/functions/ask/answer.ts) so it reads the same whether the network
 *  dropped before the call or the model was unreachable during it — the owner can't tell
 *  the two apart. Non-substantive (no credit), no component/provenance/safety — an honest
 *  "couldn't answer it", never an error toast, never blank. The rundown follow-up is a real
 *  offline escape: the surface routes a rundown-intent send to /rundown (client-only, no
 *  model call), so this CTA works even with no connection (isRundownRequest). */
export function buildOfflineDeflection(petName: string): AskAnswerBody {
  const p = petName?.trim() || 'your pet';
  return {
    outcome: 'llm_unavailable',
    substantive: false,
    headline: `I couldn't answer that just now.`,
    detail: `${p}'s record is still all here. Try again in a moment, or open the vet-visit rundown — it works without a connection.`,
    component: null,
    provenance: null,
    safetyLead: null,
    readLine: null,
    visit: null,
    followups: [RUNDOWN_CTA],
    conversationCredited: false,
    generalMode: false,
  };
}

// ── Rundown-intent interception (§3.3 / G3 — the deflection drives the wedge) ───────

/** The vet-visit-rundown CTA label the deflection follow-ups emit (server, answer.ts's
 *  buildDeflection) and the offline deflection above. Centralized here so the client can
 *  recognize a rundown-intent send and OPEN the deterministic rundown (client-only, §3.3)
 *  instead of round-tripping the model — which has no rundown tool and would deflect
 *  `unsupported`, dead-ending the CTA. Keep this string in sync with answer.ts. */
export const RUNDOWN_CTA = 'Put together a vet-visit rundown';

// The fresh-state accent chip's label (app/ask.tsx) — it already navigates directly, but
// matching it here too means every rundown affordance resolves the same way.
const FRESH_RUNDOWN_CTA = 'Heading to the vet? Build the visit rundown';

/** Is this send the app's own request to build the vet-visit rundown? True ONLY for the
 *  app-emitted rundown CTA strings — never an arbitrary owner question that merely contains
 *  "rundown" (e.g. "give me a rundown of her vomiting"), which must still reach the model.
 *  Pure; case/whitespace-insensitive. The surface uses this to navigate to /rundown so the
 *  rundown works offline and capped, and the deflection CTA never dead-ends (G3). */
export function isRundownRequest(text: string): boolean {
  const t = (text ?? '').trim().toLowerCase();
  return t === RUNDOWN_CTA.toLowerCase() || t === FRESH_RUNDOWN_CTA.toLowerCase();
}

// ── Cap-state helpers (§9.3 / §16.1) ───────────────────────────────────────────────

// The symptom/health vocabulary that makes a question "symptom-shaped" — so the cap
// band can drop its money-adjacent copy (no transaction word near a symptom, §16.1 #3).
// Deliberately broad on the side of caution: a false positive only means a plainer,
// safer cap message; a false negative would put a Premium line next to a symptom.
const SYMPTOM_SHAPED_RE =
  /\b(vomit\w*|throw\w* up|threw up|sick|nause\w*|diarrh\w*|loose stool|stool|poop\w*|blood\w*|letharg\w*|tired|seizure\w*|itch\w*|scratch\w*|rash|limp\w*|pain\w*|hurt\w*|unwell|not eating|won'?t eat|refus\w*|weight loss|losing weight|breath\w*|cough\w*|wheez\w*|swollen|swelling|foreign|chok\w*|collaps\w*)\b/i;

/** Is this question symptom/health-shaped? Drives the §16.1 #3 rule — a symptom-shaped
 *  attempt strips the Premium sentence + care-first line from the cap band. Pure. */
export function isSymptomShapedQuestion(text: string): boolean {
  return SYMPTOM_SHAPED_RE.test(text ?? '');
}

/** Human-friendly reset label for the cap band. Daily → "tomorrow"; monthly → the
 *  first-of-next-month date ("August 1"). Pure over the ISO `resetsAt` the server sent;
 *  a bad/empty value degrades to a safe generic phrase, never a crash or "Invalid Date". */
export function formatResetLabel(cap: 'daily' | 'monthly', resetsAt: string): string {
  if (cap === 'daily') return 'tomorrow';
  const ms = Date.parse(resetsAt);
  if (!Number.isFinite(ms)) return 'next month';
  return new Date(ms).toLocaleDateString([], { month: 'long', day: 'numeric' });
}

// ── Suggested chips — deterministic, seeded from THIS pet's local data (§3.2) ───────

export interface AskSuggestions {
  /** Total non-deleted events for the pet — 0 drives the designed empty-record state. */
  total: number;
  /** Up to ~4 suggested QUESTIONS (never claims), only for data the pet actually has. */
  chips: string[];
  /** The pet has at least one daily look (CUL-1475). Existence only — never a count,
   *  never a word — so the empty record can stop saying nothing is logged over a record
   *  the owner has been answering. Ask's tools stay blind to looks (daily-look spec §9). */
  hasLooks: boolean;
}

// Presence booleans read from local SQLite in one pass. `has*` reflect all-time
// presence (a chip is offered if the pet has ever logged that kind), matching the
// mock's "a pet with no vomit history never sees a vomit chip".
interface LocalPresence {
  total: number;
  hasVomit: boolean;
  hasStool: boolean; // diarrhea OR stool_normal
  hasMeal: boolean;
  hasWeight: boolean;
  hasLooks: boolean;
}

/** The presence facts the chips read. Looks are not among them: a chip is a question
 *  Ask can answer, and Ask cannot read a look. */
type ChipPresence = Omit<LocalPresence, 'hasLooks'>;

function readLocalPresence(petId: string): LocalPresence {
  try {
    // One row per event type, summed here rather than in SQL so the total can leave the
    // daily look out through the shared row predicate (`isLookRow`). A look is the
    // owner's answer to a question, never a count (daily-look spec §2 item 5), and Ask
    // is blind to looks in v1 — so a record holding only looks is still the designed
    // empty record here, not a fresh state with nothing to suggest. `hasLooks` tells the
    // empty record which of its two forms to say (CUL-1475), and nothing else.
    const rows = getDb().getAllSync<{ event_type: string; n: number }>(
      `SELECT event_type, COUNT(*) AS n
       FROM events WHERE pet_id = ? AND deleted_at IS NULL
       GROUP BY event_type`,
      [petId],
    );
    const countOf = (matches: (type: string) => boolean): number =>
      rows.reduce((sum, r) => (matches(r.event_type) ? sum + r.n : sum), 0);
    return {
      total: countOf((type) => !isLookRow({ event_type: type })),
      hasVomit: countOf((type) => type === 'vomit') > 0,
      hasStool: countOf((type) => type === 'diarrhea' || type === 'stool_normal') > 0,
      hasMeal: countOf((type) => type === 'meal') > 0,
      hasWeight: countOf((type) => type === 'weight_check') > 0,
      hasLooks: countOf((type) => isLookRow({ event_type: type })) > 0,
    };
  } catch {
    // Local DB unreadable — no chips (the input still works; empty ≠ error).
    return { total: 0, hasVomit: false, hasStool: false, hasMeal: false, hasWeight: false, hasLooks: false };
  }
}

/** Build the fresh-state suggested chips for a pet from its own logged data. Pure over
 *  the presence booleans (exported split so the query and the copy can be tested apart).
 *  Order = the mock's priority: appetite, last-vomit, weight, foods, stool — capped at
 *  four so the fresh state stays chips-first, never a wall. */
export function buildSuggestionChips(presence: ChipPresence, petName: string): string[] {
  const p = petName?.trim() || 'your pet';
  const chips: string[] = [];
  if (presence.hasMeal) chips.push(`How's ${p}'s appetite this month?`);
  if (presence.hasVomit) chips.push(`When did ${p} last vomit?`);
  if (presence.hasWeight) chips.push(`What's ${p}'s weight doing?`);
  if (presence.hasMeal) chips.push(`Which foods does ${p} actually finish?`);
  if (presence.hasStool) chips.push(`How often has ${p} had loose stool lately?`);
  return chips.slice(0, 4);
}

export function loadAskSuggestions(petId: string, petName: string): AskSuggestions {
  const presence = readLocalPresence(petId);
  return { total: presence.total, chips: buildSuggestionChips(presence, petName), hasLooks: presence.hasLooks };
}
