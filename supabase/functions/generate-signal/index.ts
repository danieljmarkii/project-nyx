// Supabase Edge Function — generate-signal  (B-045, Step 2)
//
// The AI Signal generator. Architecture B (docs/nyx-ai-signal-requirements.md
// §2, unanimous): DETERMINISTIC DETECTION + LLM PHRASING. The server computes
// and ranks *already-true* findings via the pure detection engine
// (./detection.ts); Claude is handed each finding's structured payload ONLY to
// render one warm sentence. The model never sees a raw event log and never
// decides whether a pattern exists — it cannot invent a correlation.
//
// Pipeline (§2):
//   1. Detect    — run detectSignals() over the pet's events + meals.
//   2. Curate    — cap the low/medium-priority insight set (§3.2); safety/
//                  concern findings are NEVER dropped to honor the cap.
//   3. Phrase    — one Haiku sentence per surfaced finding, in parallel, each
//                  independently falling back to a templated sentence.
//   4. Cache     — write the ordered set to ai_signals.findings (24h TTL).
//   5. Fallback  — on ANY LLM failure the surface is still written, from the
//                  deterministic template. It is never blank because the API
//                  failed (§2 hard rule).
//
// The phrasing / curation / guardrail logic is the pure ./phrasing.ts module
// (unit-tested offline in phrasing.test.ts, mirroring detection.ts). Every step
// between the reads and the phrasing (map, detect, curate, decorate, the summary
// packet, the stand-down) is the pure ./pipeline.ts (Engines v3 PR-11b), which the
// EN-1 harness runs with no database. This file is the I/O shell: DB reads, the
// Claude call, and the cache write. It runs with the caller's JWT so RLS enforces
// pet ownership on every read and the cache write.
//
// ONE service-role write (Engines v3 PR-11a, CUL-1378 ruled at the plan): the row per
// served finding in `signal_shown_log`, keyed on the pet id the caller's own RLS-scoped
// `pets` read just returned. The admin client is built for that insert and does nothing
// else (_shared/engineStamps.ts insertShownLog carries why the log must not be
// client-writable).

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { readAiBoundaryConsent } from '../_shared/aiConsent.ts'
import {
  CORRELATION_SYMPTOM_TYPES,
  RED_FLAG_INCIDENT_TYPES,
  type Finding,
  type WeightLaneInput,
  intakeFloorCrossingMs,
} from './detection.ts'
// Engines v3 PR-11b (CUL-1267): every step between the reads and the phrasing, pure. This
// file reads, phrases and writes; ./pipeline.ts decides what the Signal says.
import {
  BOOKED_VISIT_AFTER_DAYS,
  CARE_HISTORY_MAX_DAYS,
  CARE_STATE_CONFIG,
  careStateText,
  EMPTY_CARE_RECORD,
  isPossibleRecheckPhantom,
  type AckFact,
  type AckSource,
  type AppointmentAttendance,
  type AppointmentFact,
  type CareHistory,
  type CareRecord,
} from './careState.ts'
import {
  assembleSignal,
  runSignalPipeline,
  templateSummary,
  type ActiveTrialRow,
  type ArrangementRow,
  type IncidentAnalysisRow,
  type MealEventRow,
  MEAL_EVENTS_SELECT,
  type MedDoseEventRow,
  type PriorSignal,
  type RegimenRow,
  type SymptomRow,
  mapWeightCheckRows,
  type WeightCheckRow,
  signalDetectionConfig,
} from './pipeline.ts'
// Abort the Claude phrasing/summary calls after a bounded timeout (CUL-258). Both
// callers already fall back to the deterministic template on any throw, so a timeout
// degrades safely — it just stops a hung upstream from holding the function open.
import { fetchWithTimeout } from '../_shared/http.ts'
// CUL-989 — CUL-975's paged reader, shared with generate-report and ask.
import { fetchAll, incompletePullNames, type Pull } from '../_shared/pull.ts'
import {
  templateForFinding,
  validatePhrasing,
  phrasingPayload,
  PHRASE_TOOL,
  PHRASING_SYSTEM,
} from './phrasing.ts'
// CUL-786 (Signal fold v1.1-a) — the labeled stand-down. Pure, offline-tested (standDown.test.ts);
// minted in ./pipeline.ts, after curation and the summary packet, and merged after phrasing, so
// the marker can never reach the cap, the model, the summary, or the vet report (which re-runs
// detection and never reads this cache).
import { type CachedEntry } from './standDown.ts'
// Engines v3 (PR-11a, CUL-1267): the rollout flag, read fail-closed for the pet's owner, and
// the one writer of the cache row's stamps and the shown log.
import { readEngineFlags } from '../_shared/engineFlagsRead.ts'
import { isEngineKeyOn } from '../_shared/engineFlags.ts'
// Visit summary PR-15 (S4 split): the summary courses' dose read, under engines_v3_visit_origin.
import { summaryMadeIds } from '../_shared/visitOriginCourses.ts'
import { readCourseDoseCredit } from '../_shared/visitOriginCoursesRead.ts'
// EN-10 (PR-22): the owner's local day, for the visit read's upper bound.
import { dayKeyFromIndex, localDayIndex } from '../../../lib/utils.ts'
import type { CareContextFacts } from './careContext.ts'
import {
  buildShownLogRows,
  canonicalJson,
  engineFingerprint,
  insertShownLog,
  signalStampValues,
} from '../_shared/engineStamps.ts'
import {
  summaryModelPayload,
  validateSummary,
  modelMayPhraseSummary,
  SUMMARY_MODEL_PHRASING_ENABLED,
  SUMMARY_TOOL,
  SUMMARY_SYSTEM,
  type CachedSummary,
  type SummaryFactPacket,
} from './summary.ts'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// How far back to pull events. Generous enough for an Established correlation
// (weeks–months) and the 14-day intake baseline, bounded so the query stays on
// the (pet_id, occurred_at) index for a dogfooding-scale dataset.
const LOOKBACK_DAYS = 180

// Claude model for phrasing (PM decision, B-045 Step 2): Haiku 4.5. The
// clinical/statistical reasoning is fully deterministic upstream; the model
// only renders copy from an already-true payload, with a templated fallback,
// so the cheapest capable model is the right call for a per-finding, per-pet,
// daily-cached call (B-001 cost). Bump this one constant if voice disappoints.
const PHRASING_MODEL = 'claude-haiku-4-5'

// The Signal engine's version, one input to the cache row's engine_fingerprint (with
// DEFAULT_CONFIG, the phrasing model and the Engines flags; engineStamps.ts). Bump it with
// any change to detection, curation, decoration or phrasing that can change what a pet's
// Signal says: the fingerprint cannot see a code change this number does not record.
export const SIGNAL_ENGINE_VERSION = 'signal.21' // signal.21: CUL-3569, a run that could not read the Engines flags keeps what the row before it knew of a worry that came back. signal.20: CUL-3563, a build counts at the database's time, not its server's. It also covers three changes that shipped under signal.19: CUL-3538, a warning saved damaged stays up over an incomplete read, CUL-3547, a weight loss the app raised ends only on an answer, and CUL-3567, an incomplete read never asks for less than the row before it. signal.19: CUL-3478, a weight loss the app raised keeps its high past 12 months, until it is regained or stood down (behind engines_v3_en8, flag off unchanged). signal.18: CUL-3463, a drop on one weigh-in asks for a second, and two weigh-ins that match exactly confirm each other (behind engines_v3_en8, flag off unchanged). signal.17: CUL-1414, a weight typed in 14 days or more after it was taken says so, and one weighed again at the same number is not called a single reading (behind engines_v3_en8, flag off unchanged). signal.16: CUL-3380, of two weigh-ins under a minute apart the weight lane counts the one entered last, whichever clock time it carries, and the other only supports it (behind engines_v3_en8, flag off unchanged). signal.15: CUL-3378, two weigh-ins at one instant order by when each was entered, so the weight lane's latest is the correction (behind engines_v3_en8, flag off unchanged). signal.14: Visit summary PR-15 (CUL-3036), a course saved from a visit summary with no dose logged builds no confounder window behind engines_v3_visit_origin (flag off unchanged). signal.13: CUL-2793, a booking with reason "recheck" (one the old wheel may have made up) never quiets a concern or the weight card, but still spends ruling A's quiet window. signal.12: CUL-2652, a booked visit within 30 days quiets a raised concern and the weight card behind engines_v3_en9 (flag off unchanged). signal.11: CUL-2037, a device with refused rows makes the run an incomplete read (PM ruling (a)); CUL-2059, a log's rebuild over the cap runs on templates. signal.10: PR-24 (CUL-772, Q14), a device with unsent rows makes the run an incomplete read. signal.9: PR-30s (CUL-1725), I5's refused-then-vomited intake card behind engines_v3_en5 (flag off unchanged). signal.8: PR-19 (CUL-1413), EN-8's weight lane behind engines_v3_en8 (flag off unchanged). signal.7: PR-23 (CUL-1417), EN-9's care state behind engines_v3_en9 (flag off unchanged). signal.6: PR-32 (CUL-1141), EN-11 behind engines_v3_en11 (flag off unchanged). signal.5: PR-14e (CUL-1195), the long band carries and says its refused-bowl subset. signal.4: PR-22 (CUL-1420), Ask's rule 10 in the phrasing prompt and EN-10's context lines behind engines_v3_en10. signal.3: CUL-989, paged newest-first reads and the incomplete-read rule. signal.2: CUL-1086, the intake lane excludes free-fed bowls by date (and PR-14's refusal rule, CUL-1190, which shipped under signal.1)

const MS_PER_DAY = 86_400_000

// CUL-989 — how long a Signal computed from an incomplete read is served before the client
// regenerates it. Short, because the shortfall is usually a write racing a multi-page pull,
// which the next read does not repeat; not zero, because a record past the page ceiling is
// incomplete on every read and the per-pet cap should not be spent re-reading it each open.
const INCOMPLETE_READ_TTL_MS = 60 * 60 * 1000

// Q14 (CUL-772): the name a device's unsent rows take in the incomplete-pull list. The client
// sends `unsentRows: true` when, after its push, rows it holds have still not reached the server
// (any age, any queue). The server's copy is then missing entries, which is an incomplete read
// like any short pull: counts are floors, nothing reassures, and the row takes the 1-hour
// lifetime instead of renewing a calm Signal for a day.
export const UNSENT_ROWS_PULL = 'unsent'

// CUL-2037 (PM ruling (a), 2026-10-19): the name a device's REFUSED rows take. The client sends
// `refusedRows: true` while it holds a row the server refused (sync_error set): a vomit stuck on
// the phone is as absent from this read as an unsent one, so the run is incomplete the same way.
// Its own name so `record_incomplete` and the log say which gap it was. Known cost: a row that
// stays refused holds every Signal at the hour and spends the per-pet cap until the owner can
// clear it (CUL-2038). The current client also sets `unsentRows` over a refused row, so a
// rollback of this name still takes the incomplete read.
export const REFUSED_ROWS_PULL = 'refused'

// Strictly `true`: an older build sends nothing, and anything other than the boolean is not the
// client's claim, so both keep today's behaviour.
export function withUnsentRows(pulls: readonly string[], unsentRows: unknown, refusedRows?: unknown): string[] {
  return [
    ...pulls,
    ...(unsentRows === true ? [UNSENT_ROWS_PULL] : []),
    ...(refusedRows === true ? [REFUSED_ROWS_PULL] : []),
  ]
}

// The cache row's expiry override: the 1-hour lifetime over an incomplete read, otherwise none,
// which leaves the column's 24-hour default (005_ai_signals.sql).
export function incompleteReadExpiry(
  incompletePulls: readonly string[],
  nowMs: number,
): { expires_at: string } | Record<string, never> {
  return incompletePulls.length > 0 ? { expires_at: new Date(nowMs + INCOMPLETE_READ_TTL_MS).toISOString() } : {}
}

/**
 * CUL-2394: the cache row's expiry over the shell's two reasons to end it early: an incomplete
 * read (an hour) and a cat whose not-eating floor starts to hold before the 24-hour default is up
 * (`intakeFloorCrossingMs`). The earlier wins; neither leaves the column's default.
 */
export function signalExpiry(
  incompletePulls: readonly string[],
  nowMs: number,
  floorCrossingMs: number | null,
): { expires_at: string } | Record<string, never> {
  const incomplete = incompleteReadExpiry(incompletePulls, nowMs)
  if (floorCrossingMs === null) return incomplete
  const crossingEndMs = Math.max(floorCrossingMs, nowMs + FLOOR_CROSSING_MIN_TTL_MS)
  const endMs = 'expires_at' in incomplete ? Math.min(crossingEndMs, nowMs + INCOMPLETE_FLOOR_DUE_TTL_MS) : crossingEndMs
  return { expires_at: new Date(endMs).toISOString() }
}

// Never a shorter life than this: a phone whose clock runs a few minutes fast sees the row as over
// before the server reaches the crossing, gets the same instant back, and would rebuild in a loop
// until the pet's daily cap was gone and the real crossing was turned away (CUL-2394, pass 1).
export const FLOOR_CROSSING_MIN_TTL_MS = 10 * 60 * 1000

// An incomplete read's hour, less a minute, while a floor is due. The minute is what tells
// `endedAtFloorCrossing` that a cat's card is waiting behind this row: a plain incomplete hour is
// turned away at the cap, and a phone holding a refused row spends that cap by itself (pass 2).
export const INCOMPLETE_FLOOR_DUE_TTL_MS = INCOMPLETE_READ_TTL_MS - 60 * 1000

/**
 * CUL-2394: whether the pet's cached row ended because a not-eating floor was due (`signalExpiry`),
 * read off its two stamps: it is over, it lived less than the column's 24 hours, and it is not the
 * incomplete read's hour. That rebuild carries a call to a vet, so the cap never turns it away.
 */
export function endedAtFloorCrossing(row: { generated_at: string; expires_at: string } | null, nowMs: number): boolean {
  if (!row) return false
  const endMs = Date.parse(row.expires_at)
  const lifeMs = endMs - Date.parse(row.generated_at)
  return endMs <= nowMs && lifeMs > 0 && lifeMs < 24 * 60 * 60 * 1000 && lifeMs !== INCOMPLETE_READ_TTL_MS
}

async function rowEndedAtFloorCrossing(client: SupabaseClient, petId: string, nowMs: number): Promise<boolean> {
  try {
    const { data, error } = await client
      .from('ai_signals')
      .select('generated_at, expires_at')
      .eq('pet_id', petId)
      .order('expires_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) {
      console.warn('generate-signal: expiry read at the cap failed, the cap stands:', error.message)
      return false
    }
    return endedAtFloorCrossing(data as { generated_at: string; expires_at: string } | null, nowMs)
  } catch (e) {
    console.warn('generate-signal: expiry read at the cap threw, the cap stands:', e instanceof Error ? e.message : String(e))
    return false
  }
}

// ── Phrasing call (the only LLM use; reasoning stays deterministic upstream) ──

interface ClaudeToolResponse {
  content?: Array<{ type: string; name?: string; input?: { sentence?: string } }>
}

// Phrase one finding. Returns the model sentence if it passes validation,
// otherwise the deterministic template — so this never throws and never blanks.
async function phraseFinding(finding: Finding, petName: string, phrasingEnabled: boolean): Promise<string> {
  // EN-9 (PR-23): a care state's sentence is template-only (AC 8). It names the owner's answer
  // and its date beside a count; a model given "with your vet" is one paraphrase away from
  // "under control" (BRK-13), so it never sees one.
  const careText = careStateText(finding)
  if (careText !== null) return careText
  const fallback = templateForFinding(finding, petName)
  // T2-3 (§5.3): ai_signal_phrasing_enabled off ⇒ template-only phrasing (the
  // existing invisible degradation). Detection is untouched — the flag never gates
  // whether a finding surfaces, only whether the LLM renders its copy.
  if (!phrasingEnabled) return fallback
  // Reflections (③, B-051), symptom-worsening (④), postprandial-timing (⑤, B-078) AND
  // time-of-day clustering (⑥, B-079) are phrased DETERMINISTICALLY — never sent to the LLM.
  // All are count statements ("4 episodes of vomiting this week — same as last week" /
  // "...up from 2 last week" / "4 of 12 we could time, within 30 min of eating" / "5 of 8
  // between 4am and 8am"); the model adds little warmth but introduces real drift risk —
  // reassurance ("on the mend") for ③/④, and for ⑤/⑥ a slide back into mechanism
  // ("regurgitation"/"bilious") or food attribution that validatePhrasing's keyword screen
  // cannot reliably catch by paraphrase (adversarial review, B-051 / §2 of the descriptive
  // spec). We render the template, which is guardrail-clean by construction and tested.
  if (
    finding.type === 'reflection' ||
    finding.type === 'symptom_worsening' ||
    finding.type === 'symptom_chronicity' ||
    finding.type === 'postprandial_timing' ||
    // Signals v2 (CUL-7) — L1 (empty-stomach) + the merged timing_story are descriptive timing
    // counts, phrased deterministically like ⑤/⑥ (the model would drift toward the 'empty stomach'/
    // 'bilious' mechanism the template forbids).
    finding.type === 'empty_stomach_timing' ||
    finding.type === 'timing_story' ||
    // Signals v2 (CUL-8) — the trial-response lane is a count-anchored comparison; phrased
    // deterministically (never the LLM) so the model can never slide into a verdict ("working"/
    // "improving") the phrasing contract forbids. The template is guardrail-clean by construction.
    finding.type === 'trial_response' ||
    // Signals v2 (CUL-10) — the gap-shortening lane is a plain count of inter-episode gaps; phrased
    // deterministically (never the LLM) so the model can never add a verdict ("worsening") or a
    // reassuring "settling" to what is, by construction, an escalate-only observation. Template-clean.
    finding.type === 'gap_shortening' ||
    finding.type === 'timeofday_clustering' ||
    // B-340 — a SAFETY finding naming what a photo VISIBLY showed, routed to the vet. Template-only
    // (no LLM) is itself a structural never-reassure guarantee, matching the other safety templates.
    finding.type === 'incident_red_flag' ||
    // Engines v3 PR-19 (EN-8, CUL-1413) — the weight row: two readings, their sources and the
    // tier's ask. Template-only, which also saves the call (validatePhrasing refuses it anyway).
    finding.type === 'weight_loss' ||
    finding.type === 'weight_recheck' ||
    // CUL-3112 (PM ruling (a), 2026-12-11): EVERY intake card is template-only. It began with the
    // sustained-refusal floor, the all-refused day (CUL-2424) and refused-then-vomited (I5); the
    // non-urgent eating-less and refused-usual-food cards followed once a probe showed the intake
    // screens accept "she may just be choosy" and "usually passes on its own". Intake is not
    // preference, and a word list cannot hold that line. validatePhrasing refuses them too.
    finding.type === 'intake_decline'
  ) {
    return fallback
  }
  // Every correlation card is phrased deterministically too. A JOINT candidate (B-351 slice 6)
  // was first: its sentence must name EVERY member of the cluster, which a keyword screen cannot
  // count. CUL-3112 (PM ruling (a), 2026-12-11) extended it to the single-protein card: the
  // causal screen accepted a sentence naming chicken on a beef finding, a count the finding never
  // held, diet advice and "usually nothing to worry about". The template takes the protein and
  // every number from the finding, so it is correct by construction. validatePhrasing refuses too.
  if (finding.type === 'food_symptom_correlation') {
    return fallback
  }
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) {
    console.warn('generate-signal: ANTHROPIC_API_KEY unset — using template')
    return fallback
  }
  try {
    const res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: PHRASING_MODEL,
        max_tokens: 200,
        system: PHRASING_SYSTEM,
        tools: [PHRASE_TOOL],
        tool_choice: { type: 'tool', name: 'phrase_insight' },
        messages: [
          {
            role: 'user',
            content:
              'Phrase this finding as one sentence, using only the facts in this JSON:\n' +
              JSON.stringify(phrasingPayload(finding, petName)),
          },
        ],
      }),
    })
    if (!res.ok) {
      console.warn(`generate-signal: phrasing API ${res.status} — using template`)
      return fallback
    }
    const data = (await res.json()) as ClaudeToolResponse
    const block = (data.content ?? []).find(
      (b) => b.type === 'tool_use' && b.name === 'phrase_insight',
    )
    const sentence = block?.input?.sentence?.trim()
    if (sentence && validatePhrasing(sentence, finding)) return sentence
    console.warn('generate-signal: phrasing missing or failed validation — using template')
    return fallback
  } catch (err) {
    console.warn('generate-signal: phrasing error — using template:', err)
    return fallback
  }
}

// ── AI summary phrasing (B-023 PR 4 — the dashboard centerpiece) ──────────────
// Mirrors phraseFinding: the model is handed the already-true DRAFT sentences and asked
// only to weave them into 2–4 cohesive sentences. validateSummary rejects any number not
// in the packet, any reassurance/causal/disease/preference drift, and (on a safety summary)
// the silent removal of vet-routing. Any failure → the deterministic template. Never throws,
// never reassures, never blank.
async function phraseSummaryText(
  packet: SummaryFactPacket,
  phrasingEnabled: boolean,
  consentNow: () => Promise<boolean>,
): Promise<CachedSummary> {
  // The deterministic form lives in ./pipeline.ts, so the harness and this function build it
  // one way. Every return below is it except the one validated model sentence.
  const templated = templateSummary(packet)
  // T2-3 (§5.3): the phrasing flag also forces the summary to its template. (v1
  // ships template-only anyway via SUMMARY_MODEL_PHRASING_ENABLED; this keeps the
  // flag authoritative if the model path is ever re-enabled.)
  if (!phrasingEnabled) return templated
  // Restraint (PR-4 adversarial review). v1 ships TEMPLATE-ONLY — SUMMARY_MODEL_PHRASING_ENABLED
  // is false, so the model is never called (the summary is a descriptive count statement, phrased
  // template-only like ③/④/⑤/⑥; see the kill-switch doc). Even when re-enabled, the model stays
  // off SAFETY and QUIET summaries (shouldPhraseWithModel) — those are always deterministic,
  // and the safety half is permanent by PM ruling (CUL-1630).
  if (!modelMayPhraseSummary(packet, SUMMARY_MODEL_PHRASING_ENABLED)) {
    return templated
  }
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) {
    console.warn('generate-signal: ANTHROPIC_API_KEY unset — summary using template')
    return templated
  }
  // CUL-2900: the owner's yes is read again right before this send, after the detection
  // pipeline and the finding phrasing ran. A no (or a failed read) is the template.
  if (!(await consentNow())) return templated
  try {
    const res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: PHRASING_MODEL,
        max_tokens: 320,
        system: SUMMARY_SYSTEM,
        tools: [SUMMARY_TOOL],
        tool_choice: { type: 'tool', name: 'write_summary' },
        messages: [
          {
            role: 'user',
            content:
              'Weave these already-true draft sentences into one cohesive summary, using only ' +
              'the facts in this JSON:\n' + JSON.stringify(summaryModelPayload(packet)),
          },
        ],
      }),
    })
    if (!res.ok) {
      console.warn(`generate-signal: summary API ${res.status} — using template`)
      return templated
    }
    const data = (await res.json()) as {
      content?: Array<{ type: string; name?: string; input?: { summary?: string } }>
    }
    const block = (data.content ?? []).find(
      (b) => b.type === 'tool_use' && b.name === 'write_summary',
    )
    const summary = block?.input?.summary?.trim()
    if (summary && validateSummary(summary, packet)) {
      return { ...templated, text: summary, source: 'model' }
    }
    console.warn('generate-signal: summary missing or failed validation — using template')
    return templated
  } catch (err) {
    console.warn('generate-signal: summary error — using template:', err)
    return templated
  }
}

// ── DB → DetectionInput mapping ───────────────────────────────────────────────
// Moved to ./pipeline.ts (Engines v3 PR-11b) with every step between the reads and the
// phrasing. Re-exported for the existing suites (index.test.ts imports them from here).
export { mapMedDoseFacts, type RegimenRow, type MedDoseEventRow } from './pipeline.ts'

// CUL-1099: the dose pull resolves now (its embed names its FK), and the engine still does not
// read it. The adversarial pass on turning the dose rows on found they can SUPPRESS a true
// food correlate (a pill pocket that is the allergen, marked a drug vehicle; an as-needed
// antiemetic given after each vomit, read as a confounder that withdraws the vomit lane) and
// ADD claims (a new correlate once pocket exposures leave both arms; the med-on-board line),
// so by Engines v3's rule they go behind a flag rather than ship on this PR's proof. Held
// false, the Signal's output is byte-identical to what production has shown since June, when
// every dose read failed. CUL-1425 replaces this constant with a registered Engines key, gated
// in the pipeline, once the corpus guard it must rewrite is free to edit.
export const SIGNAL_DOSE_LANES_ON = false as boolean

// ── Cap + flag gate (Monetization Track 2, T2-3 / B-329 + B-001) ──────────────
// docs/monetization-and-throttling-requirements.md §4–§5. Per-function COPY of the
// shared-shape gate logic (S6: no _shared/ module; copy-paste per function —
// consolidation is a future refactor). generate-signal differs from the extraction
// functions in TWO ways (§5.3):
//   • the flag (ai_signal_phrasing_enabled) does NOT gate the function — off simply
//     forces TEMPLATE phrasing (an invisible degradation). Detection is NEVER gated:
//     the Signal is care (§3). So the flag is threaded into phraseFinding, not used
//     to short-circuit — resolveGateState is used for the CAP only (flagEnabled=true).
//   • the cap is a per-PET bug-loop backstop (scope_id = petId): over cap ⇒ skip
//     regeneration and let the client keep rendering the cached signal (no UI ships).
// Pure pieces are exported + Deno-tested.

// Free caps (§4.4): 12/pet/day, 240/pet/month. The 24h cache + client debounce do
// the real work; this is a backstop against a client regeneration loop. Same across
// tiers. Overridable via app_config.ai_caps.
const CAPS: FunctionCaps = { daily: 12, monthly: 240 }
const FUNCTION_KEY = 'generate_signal'
const FLAG_KEY = 'ai_signal_phrasing_enabled'

export interface FunctionCaps { daily: number; monthly: number }

export type GateState =
  | { allow: true }
  | { allow: false; reason: 'feature_disabled' }
  | { allow: false; reason: 'cap_reached'; cap: 'daily' | 'monthly' }

// The pure gate decision. Over-cap is strictly-greater because record_ai_usage
// increments-then-returns: the cap-th call returns count === cap and proceeds; the
// (cap+1)-th returns cap+1 and is blocked. For generate-signal the caller always
// passes flagEnabled=true (the phrasing flag doesn't gate the function), so only
// the cap arm can deny. `counts` null (RPC error) ⇒ fail-open to allow.
export function resolveGateState(
  flagEnabled: boolean,
  counts: { dayCount: number; monthCount: number } | null,
  caps: FunctionCaps,
): GateState {
  if (!flagEnabled) return { allow: false, reason: 'feature_disabled' }
  if (!counts) return { allow: true }
  if (counts.dayCount > caps.daily) return { allow: false, reason: 'cap_reached', cap: 'daily' }
  if (counts.monthCount > caps.monthly) return { allow: false, reason: 'cap_reached', cap: 'monthly' }
  return { allow: true }
}

export function resolveFlagValue(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback
}

export function resolveCaps(aiCaps: unknown, functionKey: string, defaults: FunctionCaps): FunctionCaps {
  if (!aiCaps || typeof aiCaps !== 'object') return defaults
  const entry = (aiCaps as Record<string, unknown>)[functionKey]
  if (!entry || typeof entry !== 'object') return defaults
  const e = entry as Record<string, unknown>
  return {
    daily: typeof e.daily === 'number' && Number.isFinite(e.daily) ? e.daily : defaults.daily,
    monthly: typeof e.monthly === 'number' && Number.isFinite(e.monthly) ? e.monthly : defaults.monthly,
  }
}

// resets_at (§4.5): next UTC midnight (daily) / first-of-next-UTC-month (monthly).
export function computeResetsAt(cap: 'daily' | 'monthly', nowMs: number): string {
  const d = new Date(nowMs)
  if (cap === 'daily') {
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString()
  }
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString()
}

// The phrasing flag + caps fail OPEN (degrade to templates / default caps — a read failure must not
// silence the Signal).
async function readGateConfig(
  client: SupabaseClient,
): Promise<{ flagEnabled: boolean; caps: FunctionCaps }> {
  try {
    const { data, error } = await client
      .from('app_config')
      .select('key, value')
      .in('key', [FLAG_KEY, 'ai_caps'])
    if (error || !data) return { flagEnabled: true, caps: CAPS }
    const byKey = new Map(data.map((r) => [(r as { key: string }).key, (r as { value: unknown }).value]))
    return {
      flagEnabled: resolveFlagValue(byKey.get(FLAG_KEY), true),
      caps: resolveCaps(byKey.get('ai_caps'), FUNCTION_KEY, CAPS),
    }
  } catch {
    return { flagEnabled: true, caps: CAPS }
  }
}

// CUL-2059 — why the phone asked. 'log': the debounced rebuild after a write to the record
// (lib/signal.ts triggerSignalRegenDebounced). Anything else, including an older build that
// sends nothing, is 'refresh' (an expired row on Home, the cross-pet banner, pull to refresh).
export type RegenReason = 'log' | 'refresh'
export function parseRegenReason(raw: unknown): RegenReason {
  return raw === 'log' ? 'log' : 'refresh'
}

// CUL-2059 — the pet's usage so far this UTC day and month, read WITHOUT counting (RLS
// `ai_usage_read_own` scopes it to the caller; one row per UTC day, so a month is at most 31
// rows, bounded by its key like Ask's conversation count). Null on any error: the gate fails open, as it did when
// the counting RPC failed.
async function readUsage(
  client: SupabaseClient,
  petId: string,
  nowMs: number,
): Promise<{ dayCount: number; monthCount: number } | null> {
  try {
    const { day, monthStart } = usageWindow(nowMs)
    const { data, error } = await client
      .from('ai_usage')
      .select('day, count')
      .eq('function', FUNCTION_KEY)
      .eq('scope_id', petId)
      .gte('day', monthStart)
    if (error || !data) {
      console.warn(`ai_usage read (${FUNCTION_KEY}) failed — proceeding under cap:`, error?.message)
      return null
    }
    return usageFromRows(data as { day: string; count: number }[], day)
  } catch (e) {
    console.warn(`ai_usage read (${FUNCTION_KEY}) threw — proceeding under cap:`, e instanceof Error ? e.message : String(e))
    return null
  }
}

// The UTC day and month start, as record_ai_usage computes them (031_ai_usage.sql).
export function usageWindow(nowMs: number): { day: string; monthStart: string } {
  const iso = new Date(nowMs).toISOString()
  return { day: iso.slice(0, 10), monthStart: `${iso.slice(0, 7)}-01` }
}

export function usageFromRows(
  rows: readonly { day: string; count: number }[],
  today: string,
): { dayCount: number; monthCount: number } {
  let dayCount = 0
  let monthCount = 0
  for (const r of rows) {
    const n = typeof r.count === 'number' && Number.isFinite(r.count) ? r.count : 0
    monthCount += n
    if (r.day === today) dayCount += n
  }
  return { dayCount, monthCount }
}

export type CapRoute =
  | { kind: 'count' }
  | { kind: 'turn_away'; cap: 'daily' | 'monthly' }
  | { kind: 'log_over_cap' }

// CUL-2059, PM ruling (A). `usage` is the count BEFORE this call, so this call is the
// (usage + 1)-th, judged by resolveGateState's strictly-greater rule (the 12th proceeds, the
// 13th does not). Over the cap: a refresh is turned away uncounted; a log runs on templates,
// uncounted. Null usage (a failed read) fails open to counting, as before.
export function resolveCapRoute(
  usage: { dayCount: number; monthCount: number } | null,
  caps: FunctionCaps,
  reason: RegenReason,
): CapRoute {
  const next = usage ? { dayCount: usage.dayCount + 1, monthCount: usage.monthCount + 1 } : null
  const gate = resolveGateState(true, next, caps) // flagEnabled=true: cap-only
  if (gate.allow) return { kind: 'count' }
  if (gate.reason !== 'cap_reached') return { kind: 'count' }
  return reason === 'log' ? { kind: 'log_over_cap' } : { kind: 'turn_away', cap: gate.cap }
}

// Increment + read the caller's per-PET usage counters (§4.3, scope_id = petId).
// Null on RPC error → treated as under-cap (fail-open). uid derived inside the RPC
// (B-252). NOTE: petId MUST be passed as scope_id or every pet collapses onto one
// shared per-user counter (§4.4 build guard).
async function recordUsage(
  client: SupabaseClient,
  petId: string,
): Promise<{ dayCount: number; monthCount: number } | null> {
  const { data, error } = await client.rpc('record_ai_usage', { p_function: FUNCTION_KEY, p_scope_id: petId })
  if (error) {
    console.warn(`record_ai_usage(${FUNCTION_KEY}) failed — proceeding under cap:`, error.message)
    return null
  }
  const row = (Array.isArray(data) ? data[0] : data) as { day_count?: number; month_count?: number } | null
  if (!row || typeof row.day_count !== 'number' || typeof row.month_count !== 'number') return null
  return { dayCount: row.day_count, monthCount: row.month_count }
}

// Whether this run may send anything to the phrasing model: the app-wide flag AND the
// owner's recorded yes (CUL-552 PR 2). Either off ⇒ templates, never a blank Signal.
export function modelPhrasingAllowed(phrasingFlag: boolean, consented: boolean): boolean {
  return phrasingFlag && consented
}

// Service-role client for the consent read only (ai_consent is read through service_role,
// keyed on the verified uid; migration 100 §5). Every other read here stays on the caller's
// RLS-scoped client.
function serviceClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
}

// ── The save (CUL-3500) ───────────────────────────────────────────────────────

export type SaveOutcome = 'saved' | 'newer_kept'

export interface SignalRow {
  pet_id: string
  generated_at: string
  signal_text: string | null
  is_building: boolean
  findings: unknown
  coverage: unknown
  summary: unknown
  stamps: ReturnType<typeof signalStampValues>
  expiry: ReturnType<typeof signalExpiry>
}

// Swap the pet's saved Signal in one transaction (migration 138), unless a build that started
// later is already saved. A reader finds the old row or the new one, never neither. The caller's
// client: the function is SECURITY INVOKER, and the service role may not call it. Throws on an
// error and on an answer it does not know, so nothing unsaved is ever taken for saved.
export async function saveSignal(client: SupabaseClient, row: SignalRow): Promise<SaveOutcome> {
  const { data, error } = await client.rpc('save_ai_signal', {
    p_pet_id: row.pet_id,
    p_generated_at: row.generated_at,
    p_signal_text: row.signal_text,
    p_is_building: row.is_building,
    p_findings: row.findings,
    p_coverage: row.coverage,
    p_summary: row.summary,
    p_engine_flags: row.stamps.engine_flags,
    p_engine_fingerprint: row.stamps.engine_fingerprint,
    // Null takes the 24 hours the column defaults to.
    p_expires_at: 'expires_at' in row.expiry ? row.expiry.expires_at : null,
  })
  if (error) throw new Error(`ai_signals write failed: ${error.message}`)
  if (data !== 'saved' && data !== 'newer_kept') throw new Error('ai_signals write failed: unknown answer')
  return data
}

// ── The start (CUL-3563) ──────────────────────────────────────────────────────

/** When a build started: what it counts at, is saved under, and measures its early end from. */
export interface BuildStart {
  /** As the save and the shown log take it. The database's own text, to the microsecond. */
  iso: string
  /** The same instant for everything counted here. */
  ms: number
}

const BUILD_START_TRIES = 2
const BUILD_START_TRY_MS = 2_000

// The database's time (migration 140), asked for before the record is read: the save orders builds
// by it, and one clock for all of them is what stops an older calm build replacing a newer warning.
// The caller's client: the service role may not call it. Never throws. A build that gets no answer
// goes on with its server's clock (PM ruling A, 2026-12-30), so the call can never cost a rebuild.
async function askBuildStart(client: SupabaseClient): Promise<{ at: string } | { failed: string }> {
  let failed = ''
  for (let i = 0; i < BUILD_START_TRIES; i++) {
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    // A race as well as the abort, so the limit holds even if the client is slow to give up.
    const late = new Promise<{ data: null; error: { message: string } }>((resolve) => {
      timer = setTimeout(() => {
        resolve({ data: null, error: { message: `no answer in ${BUILD_START_TRY_MS} ms` } })
        stop.abort()
      }, BUILD_START_TRY_MS)
    })
    try {
      const { data, error } = await Promise.race([client.rpc('signal_build_start').abortSignal(stop.signal), late])
      if (!error && startMicros(data) !== null) return { at: data as string }
      failed = error ? error.message : 'the answer is not a time'
    } catch (e) {
      failed = e instanceof Error ? e.message : String(e)
    } finally {
      clearTimeout(timer)
    }
  }
  return { failed }
}

// Microseconds since 1970 (exact in a double), or null for anything but a full instant with its
// offset: `Date.parse` alone takes "5" for a year, and drops what is under a millisecond.
export function startMicros(iso: unknown): number | null {
  const m = typeof iso === 'string' ? /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.(\d{1,6}))?(?:Z|[+-]\d\d:\d\d)$/.exec(iso) : null
  if (!m) return null
  const ms = Date.parse(m[0])
  return Number.isFinite(ms) ? ms * 1000 + Number((m[1] ?? '').padEnd(6, '0').slice(3)) : null
}

// The save's own line (migration 138): a row further ahead of the database's clock is no build's,
// and the save removes it.
const MAX_FOLLOWED_LEAD_US = 5 * 60 * 1_000_000
// For a build on its server's clock, which may itself be slow by more than those five minutes. The
// row was read just after a save was refused, and that save removed every row too far ahead by the
// database's clock, so what is left is real. Past an hour it is no clock fault: an owner's own write.
const MAX_FOLLOWED_LEAD_OWN_CLOCK_US = 60 * 60 * 1_000_000

/**
 * A build's start: the database's answer, or this server's clock when there is none. `standingIso`
 * is the start of the row that beat this request's first build, else null.
 *
 * A database start needs no help against a row the database also started: it was asked for after that
 * row was saved. So it moves in one case alone, a row it is not past, which took its start from a
 * server's clock (or was written by the owner). Without that move a calm row from a fast clock would
 * refuse a warning until time caught up.
 */
export function buildStartFrom(answer: string | null, ownNowMs: number, standingIso: string | null): BuildStart {
  const standing = startMicros(standingIso)
  const answered = startMicros(answer)
  if (answer !== null && answered !== null) {
    const follow = standing !== null && standing >= answered && standing - answered <= MAX_FOLLOWED_LEAD_US
    return follow ? startJustAfter(standing) : { iso: answer, ms: Math.floor(answered / 1000) }
  }
  const lead = standing === null ? -1 : standing - ownNowMs * 1000
  return standing !== null && lead >= 0 && lead <= MAX_FOLLOWED_LEAD_OWN_CLOCK_US
    ? startJustAfter(standing)
    : { iso: new Date(ownNowMs).toISOString(), ms: ownNowMs }
}

// By one microsecond, the least the database can tell apart. By a millisecond, an older build could
// pass a newer one whose own database start falls later in the same millisecond, and replace it.
function startJustAfter(standing: number): BuildStart {
  const us = standing + 1
  const ms = Math.floor(us / 1000)
  return { iso: new Date(ms).toISOString().replace('Z', `${String(us - ms * 1000).padStart(3, '0')}Z`), ms }
}

// The latest start among the pet's saved rows, as stored, or null. Read just after a save was
// refused. A failed read is null: the build then goes by its own start.
async function readStandingStart(client: SupabaseClient, petId: string): Promise<string | null> {
  try {
    const { data, error } = await client
      .from('ai_signals')
      .select('generated_at')
      .eq('pet_id', petId)
      .order('generated_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) {
      console.warn('generate-signal: the standing row\'s start did not read:', error.message)
      return null
    }
    return (data as { generated_at: string } | null)?.generated_at ?? null
  } catch (e) {
    console.warn('generate-signal: the standing row\'s start did not read:', e instanceof Error ? e.message : String(e))
    return null
  }
}

interface StandingRow extends Standing {
  is_building: boolean
  signal_text: string | null
  findings: CachedEntry[]
  coverage: unknown
  summary: unknown
}

// The row Home reads for the pet (lib/signal.ts `readSignalCache`: the last to expire), or null.
async function readStandingRow(client: SupabaseClient, petId: string): Promise<StandingRow | null> {
  try {
    const { data, error } = await client
      .from('ai_signals')
      .select('generated_at, expires_at, is_building, signal_text, findings, coverage, summary')
      .eq('pet_id', petId)
      .order('expires_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) {
      console.warn('generate-signal: the standing row did not read:', error.message)
      return null
    }
    const row = data as StandingRow | null
    return row && Array.isArray(row.findings) ? row : null
  } catch (e) {
    console.warn('generate-signal: the standing row did not read:', e instanceof Error ? e.message : String(e))
    return null
  }
}

// A card that raises something: every safety card, and the two rises ranked with the insights
// (lib/signalEntry.ts `raises`, the phone's twin).
function raises(entry: CachedEntry): boolean {
  const f = entry?.finding
  if (!f) return false
  if (f.type === 'trial_response') return f.comparisonDirection === 'more_during_trial'
  return f.priorityClass === 'safety' || f.type === 'gap_shortening'
}

/** What a build that was not saved found, and how long its row would have stood. */
export interface Unsaved {
  cards: readonly CachedEntry[]
  startMs: number
  /** Null for the column's 24 hours. */
  endMs: number | null
}

export interface Standing {
  findings: readonly CachedEntry[]
  generated_at: string
  expires_at: string
}

/**
 * Whether a request that saved nothing may answer with the row that stands (CUL-3500). A 200 makes
 * the phone settle the rebuild it owes, so it is given only when nothing is lost by it: the row
 * holds every warning this build found, each the same fact for fact, and ends no later than this
 * build's would have (an hour over an incomplete read, a cat's floor about to hold). The same, never
 * "as loud": a card carries counts, calls and meal times the phone words and times itself by, and a
 * comparison that names some of them misses the rest. The owner can write the row, so one that
 * cannot be read stands for nothing.
 */
export function standsForUnsaved(standing: Standing, unsaved: Unsaved): boolean {
  try {
    if (unsaved.endMs !== null) {
      const endMs = Date.parse(standing.expires_at)
      const lifeMs = endMs - Date.parse(standing.generated_at)
      // By the clock, or by its length: a later build's own hour ends later than this one's.
      if (!(endMs <= unsaved.endMs || lifeMs <= unsaved.endMs - unsaved.startMs)) return false
    }
    const said = new Set(standing.findings.filter(raises).map((e) => canonicalJson(e.finding)))
    return unsaved.cards.filter(raises).every((e) => said.has(canonicalJson(e.finding)))
  } catch {
    return false
  }
}

// ── Handler ───────────────────────────────────────────────────────────────────

export const handler = async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers: CORS_HEADERS })
  }

  let petId: string
  let unsentRows: unknown
  let refusedRows: unknown
  let regenReason: RegenReason
  try {
    const body = (await req.json()) as { petId?: string; unsentRows?: unknown; refusedRows?: unknown; reason?: unknown }
    petId = body.petId ?? ''
    unsentRows = body.unsentRows
    refusedRows = body.refusedRows
    regenReason = parseRegenReason(body.reason)
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400, headers: CORS_HEADERS })
  }
  if (!petId || typeof petId !== 'string') {
    return Response.json({ error: 'petId required' }, { status: 400, headers: CORS_HEADERS })
  }

  const supabase: SupabaseClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } },
  )

  // CUL-3500: a build that a later one beat to the save is dropped, and may have read a change the
  // later one missed. So the request builds once more, from a new start. Twice at most, by
  // construction: two calls, no loop.
  const ask: SignalAsk = { supabase, petId, unsentRows, refusedRows, regenReason }
  const first = await buildSignal(ask, null)
  if (first instanceof Response) return first
  console.warn('generate-signal: a newer Signal was already saved; building once more:', petId)
  // This build asks for its own start, after that row was saved, so it is the later one
  // (`buildStartFrom` has the one case where the row still reads as ahead of it).
  const second = await buildSignal(ask, { standingStart: await readStandingStart(supabase, petId) })
  if (second instanceof Response && second.status < 500) return second

  // This request saved nothing, and a newer row stands. The phone draws that row only on a success
  // (`runRegen`, lib/signal.ts), so it gets one when the row loses nothing found here;
  // otherwise an error, on which every installed build keeps owing its rebuild.
  const unsaved = second instanceof Response ? first.dropped : second.dropped
  const standing = await readStandingRow(supabase, petId)
  if (standing && standsForUnsaved(standing, unsaved)) {
    console.warn('generate-signal: this request saved nothing; the newer row holds all it found:', petId)
    return Response.json(standing, { headers: CORS_HEADERS })
  }
  console.warn('generate-signal: this request saved nothing, and the newer row may lack what it found:', petId)
  return second instanceof Response
    ? second
    : Response.json({ error: 'A newer Signal was already saved' }, { status: 409, headers: CORS_HEADERS })
}

interface SignalAsk {
  supabase: SupabaseClient
  petId: string
  unsentRows: unknown
  refusedRows: unknown
  regenReason: RegenReason
}

// One whole build: every read, the detection, the phrasing and the save. `dropped` means a build
// that started later is saved, and this one, whose cards it carries, wrote and logged nothing.
// `rebuild` is set for the one after a drop, with the start of the row that beat it, as stored.
async function buildSignal(
  { supabase, petId, unsentRows, refusedRows, regenReason }: SignalAsk,
  rebuild: { standingStart: string | null } | null,
): Promise<Response | { dropped: Unsaved }> {
  try {
    // 0. Verify the caller uid (§4.6). The reads below are already RLS-scoped by
    //    this JWT; getUser is defense-in-depth + a clean 401 when the token is
    //    absent/expired (rather than an RPC RAISE surfacing as a 500).
    //    The build's start is asked for beside it (CUL-3563), so it adds time only when it is the
    //    slower of the two; a bad sign-in answers 401 whatever that call did.
    const [{ data: { user }, error: authErr }, asked] = await Promise.all([supabase.auth.getUser(), askBuildStart(supabase)])
    if (authErr || !user) {
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers: CORS_HEADERS })
    }
    if ('failed' in asked) {
      console.warn('generate-signal: no start from the database; this build goes by its server\'s clock:', petId, asked.failed)
    }
    // Before anything is read from the record: a change that lands from here on is one this build
    // may not have seen, and its start has to say so.
    const start = buildStartFrom('at' in asked ? asked.at : null, Date.now(), rebuild?.standingStart ?? null)
    const nowMs = start.ms
    const lookbackIso = new Date(nowMs - LOOKBACK_DAYS * MS_PER_DAY).toISOString()

    // 0b. Cap + phrasing-flag gate (§5.3). The cap is a per-PET bug-loop backstop:
    //     over cap ⇒ a refresh skips the whole regeneration and the client keeps
    //     rendering its cached signal (no UI state ships — invisible by design); a log's
    //     rebuild still runs, on templates (CUL-2059). Checked BEFORE the expensive
    //     detection pipeline. The phrasing flag does NOT gate the
    //     function; it only forces template phrasing below.
    const { flagEnabled: phrasingFlag, caps } = await readGateConfig(supabase)
    // CUL-552 PR 2 (D10, the whole boundary): no recorded yes, no phrasing call. The read is
    // service-role, keyed on the uid getUser verified above, and fails closed; a decline
    // costs the owner nothing they can see, because every finding and the summary already
    // fall back to their templates when phrasing is off. Detection is never gated (§3).
    const consented = await readAiBoundaryConsent(serviceClient(), user.id)
    // CUL-2059 (PM ruling (A), 2026-10-20): the cap is read BEFORE it is counted, so a call it
    // turns away never spends the day or the month; and a rebuild after a LOG is never turned
    // away, because a log is when a new warning can appear. Over the cap a log's rebuild runs
    // on templates only (no model call, so the cost the cap guards is not spent) and is not
    // counted. A refused entry holds every Signal at the 1-hour expiry (CUL-2037), which is
    // what made the cap reachable by ordinary Home opens.
    // CUL-3500: the rebuild after a dropped build runs as a log over the cap does, on templates and
    // uncounted, so one request never counts twice or pays for the model twice.
    let capRoute: CapRoute = rebuild
      ? { kind: 'log_over_cap' }
      : resolveCapRoute(await readUsage(supabase, petId, nowMs), caps, regenReason)
    // CUL-2394: a cat's not-eating card is due, so this rebuild runs as a log over the cap does: on
    // templates, uncounted. The row it writes has its own expiry, so it cannot repeat.
    if (capRoute.kind === 'turn_away' && (await rowEndedAtFloorCrossing(supabase, petId, nowMs))) capRoute = { kind: 'log_over_cap' }
    if (capRoute.kind === 'turn_away') {
      return Response.json(
        {
          cap_reached: true,
          cap: capRoute.cap,
          function: FUNCTION_KEY,
          resets_at: computeResetsAt(capRoute.cap, nowMs),
        },
        { headers: CORS_HEADERS },
      )
    }
    if (capRoute.kind === 'count') await recordUsage(supabase, petId)
    const phrasingEnabled = modelPhrasingAllowed(phrasingFlag, consented) && capRoute.kind === 'count'

    // 1. Load pet, symptom events, meal events, active diet trial — all
    //    ownership-scoped by RLS via the caller's JWT. Soft-deleted rows are
    //    excluded here (the detection module's documented contract).
    //
    //    CUL-989 — every multi-row pull goes through `fetchAll` (_shared/pull.ts), newest-first
    //    on a TOTAL key, so a record past PostgREST's `max-rows` is read in full and a shortfall
    //    that does happen drops the OLDEST rows and is REPORTED, never silent. Before this every
    //    pull was a bare select that kept the oldest rows and dropped the newest, so a detector
    //    asking "is this still happening?" would have read a record that stopped before today.
    //    And every read's error is now read: a failed query throws (a 500, and the client keeps
    //    its cached Signal) instead of arriving as an empty record written with a fresh TTL.
    //    No exception: the dose pull's was deleted with the hint that made it resolve (CUL-1099).
    const [
      petRes,
      symptomsPull,
      mealsPull,
      trialRes,
      arrangementsPull,
      profileRes,
      regimensPull,
      doseEventsPull,
      incidentAnalysesPull,
    ] =
      await Promise.all([
      supabase.from('pets').select('id, name, species, user_id').eq('id', petId).maybeSingle(),
      fetchAll<SymptomRow>('events', (r) => r.id, (from, to) =>
        supabase
        .from('events')
        .select('id, event_type, occurred_at, occurred_at_confidence, severity', { count: 'exact' })
        .eq('pet_id', petId)
        .in('event_type', [...CORRELATION_SYMPTOM_TYPES])
        .is('deleted_at', null)
        .gte('occurred_at', lookbackIso)
        .order('occurred_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)),
      fetchAll<MealEventRow>('events', (r) => r.id, (from, to) =>
        supabase
        .from('events')
        .select(
          MEAL_EVENTS_SELECT,
          { count: 'exact' },
        )
        .eq('pet_id', petId)
        .eq('event_type', 'meal')
        .is('deleted_at', null)
        .gte('occurred_at', lookbackIso)
        .order('occurred_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)),
      // `started_at` + `target_duration_days` are selected so the B-422 effective
      // end can be derived here; `select('id')` was enough only while `active`
      // was believed to mean "running today".
      // `indication` + `target_protein` feed EN-10's trial line only (PR-22); inert otherwise.
      supabase
        .from('diet_trials')
        .select('id, started_at, target_duration_days, indication, target_protein')
        .eq('pet_id', petId)
        .eq('status', 'active')
        .limit(1),
      // Active free-fed standing facts (B-040 R1, PR 4). No lookback filter: a
      // free_choice bowl set months ago and still down is a current standing exposure.
      // The active-window overlap is resolved inside detection, not the query.
      fetchAll<ArrangementRow>('feeding_arrangements', (r) => r.id, (from, to) =>
        supabase
        .from('feeding_arrangements')
        .select(
          'id, food_item_id, created_at, is_shared, active_from, active_until, ended_at, food_items(primary_protein, proteins)',
          { count: 'exact' },
        )
        .eq('pet_id', petId)
        .eq('method', 'free_choice')
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)),
      // Caller's IANA timezone (B-079, detector ⑥). RLS on user_profiles scopes to the
      // owner's own row (auth.uid() = id), so this returns the pet owner's profile. Absent
      // / unreadable ⇒ undefined ⇒ ⑥ stays silent (never guess UTC — §4.2).
      supabase.from('user_profiles').select('timezone').maybeSingle(),
      // Medication regimens (B-117 PR 9, §8) — exposure spans [started_at, ended_at]. No
      // deleted_at (a regimen is "ended", not soft-deleted) and no lookback filter: an old
      // completed course is a valid historical confounder, and the [from,until] overlap with
      // the bounded symptom set is resolved inside detection. Status is irrelevant to the
      // span — started_at + ended_at fully define it (active → null end → through now).
      // Ordered on `created_at`, not the nullable `started_at` (the generate-report reason).
      fetchAll<RegimenRow>('medications', (r) => r.id, (from, to) =>
        supabase
        .from('medications')
        // `status` and the library item's names feed EN-10's course lines only (PR-22). One FK
        // from medications to medication_items, so the embed needs no hint. `visit_origin`
        // (migration 130) is read only under engines_v3_visit_origin (Visit summary PR-15).
        .select('id, drug_name, medication_item_id, started_at, ended_at, status, visit_origin, medication_items(generic_name, brand_name)', { count: 'exact' })
        .eq('pet_id', petId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)),
      // Administered medication dose events (B-117 PR 9) — point exposures at occurred_at, the
      // dominant signal today since logged doses are regimen-unlinked (B-135). Same shape as the
      // meals join; soft-deleted + out-of-lookback rows excluded here (the engine's contract).
      // missed/refused doses are filtered in mapMedicationWindows (doseToMedicationWindow).
      // The embed NAMES its FK (CUL-1099): migration 023 gave medication_administrations a
      // second FK to events (`paired_event_id`), so a bare `medication_administrations(...)`
      // is ambiguous and the live API answers PGRST201. Until this hint the read failed on
      // every call and was taken as "no doses"; it now throws like every pull here.
      // `guards/medAdminEmbedHint.test.ts` fails the build on an unhinted embed.
      fetchAll<MedDoseEventRow & { id: string }>('events', (r) => r.id, (from, to) =>
        supabase
        .from('events')
        .select(
          'id, occurred_at, medication_administrations!medication_administrations_event_id_fkey(medication_id, medication_item_id, adherence, paired_event_id, medication_items(generic_name, brand_name))',
          { count: 'exact' },
        )
        .eq('pet_id', petId)
        .eq('event_type', 'medication')
        .is('deleted_at', null)
        .gte('occurred_at', lookbackIso)
        .order('occurred_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)),
      // Per-incident visual red flags (B-340 vomit + B-364 stool) — the owner-editable structured
      // fields from event_ai_analysis for this pet's analysed incidents, INNER-joined to events so a
      // soft-deleted or out-of-lookback incident is excluded (the engine's contract) and we get
      // occurred_at. incident_type IN (vomit, stool_normal, diarrhea) scopes to the analysed families
      // (itch/scratch/… carry no red-flag lane). No status filter — the red-flag lane derives the flag
      // from the structured fields (override-aware), never the cached visual_flags. `status`,
      // `contents` + `bile_present` are added for L3 photo composition (CUL-9), which reads the same
      // rows but filters to completed VOMIT reads itself (computePhotoComposition). Empty ⇒ silent.
      // `recommendation`, `tier` + `engine_flags` (Engines v3 PR-30a, CUL-1511) let the lane say a
      // new-rule call in the record's words and carry a call the record raised (`newRuleCallOf`).
      // `updated_at` (PR-30c, CUL-1739) is when the read last wrote its call, so a call now raised
      // late (a re-floor, a late sync) says "now" for a full day from when it was said.
      // `call_said_at` (CUL-1759, migration 099) is the row's own stamp of that, which no unrelated
      // write moves; `updated_at` stays the fallback for a row not stamped since 099.
      fetchAll<IncidentAnalysisRow>('event_ai_analysis', (r) => r.event_id, (from, to) =>
        supabase
        .from('event_ai_analysis')
        .select(
          'event_id, incident_type, status, blood_present, stool_blood_present, foreign_material_present, contents, bile_present, recommendation, tier, engine_flags, updated_at, call_said_at, events!inner(occurred_at)',
          { count: 'exact' },
        )
        .eq('pet_id', petId)
        .in('incident_type', [...RED_FLAG_INCIDENT_TYPES])
        .is('events.deleted_at', null)
        .gte('events.occurred_at', lookbackIso)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)),
    ])

    // The single-row reads throw on an error too (a failed trial read is not "no trial": it
    // would unmute ⑧–⑩ and demote the correlation band for a pet mid-trial).
    if (petRes.error) throw new Error(`pets read failed: ${petRes.error.message}`)
    if (trialRes.error) throw new Error(`diet_trials read failed: ${trialRes.error.message}`)
    // The zone alone degrades rather than throws: its documented absence is "detector ⑥ stays
    // silent" (and the trial predicate's UTC fallback), a silence rather than a false calm.
    if (profileRes.error) console.warn('generate-signal: user_profiles read failed, no timezone:', profileRes.error.message)

    // CUL-989 step 3 — which pulls did not read to the end. Named for the log and handed to the
    // pipeline, which withholds every reassuring or resolving entry and states counts as floors.
    // The dose pull counts only while the engine reads it: an unread pull cannot make this
    // run's record incomplete, and counting it would change output the dark gate holds still.
    const readPulls = incompletePullNames({
      symptoms: symptomsPull,
      meals: mealsPull,
      arrangements: arrangementsPull,
      regimens: regimensPull,
      ...(SIGNAL_DOSE_LANES_ON ? { doseEvents: doseEventsPull } : {}),
      incidentAnalyses: incidentAnalysesPull,
    })
    if (readPulls.length > 0) {
      // Error level on purpose: this is the line whose absence let CUL-975 run for a week.
      console.error('generate-signal incomplete pulls:', petId, readPulls.join(', '))
    }

    const pet = petRes.data as { id: string; name: string; species: string; user_id: string | null } | null
    if (!pet) {
      return Response.json({ error: 'Pet not found' }, { status: 404, headers: CORS_HEADERS })
    }

    // 1b. The Engines v3 flag, for the pet's OWNER, failing closed (engineFlags.ts). A read
    //     that did not answer runs the flag-off engine and stamps '{}' (the truth about this
    //     run). The Signal's gated steps are EN-10's context lines (engines_v3_en10, 1d) and
    //     EN-11's detection config (engines_v3_en11, inside runSignalPipeline).
    const engineFlags = await readEngineFlags(supabase, typeof pet.user_id === 'string' ? pet.user_id : null)

    // 1d. EN-10 (PR-22, CUL-1420): the two facts the context lines need, read ONLY while the
    //     key is on, so flag-off makes neither read. `readCareContextFacts` carries the rules;
    //     null (any failure, or an incomplete logging pull) means no lines, never a wrong one.
    // EN-9 (PR-23) counts over the same logging, so the facts are read while either key is on;
    // each step re-checks its own key.
    const en9On = isEngineKeyOn(engineFlags, 'engines_v3_en9')
    const careContextFacts: CareContextFacts | null = isEngineKeyOn(engineFlags, 'engines_v3_en10') || en9On
      ? await readCareContextFacts(
        supabase,
        petId,
        lookbackIso,
        dayKeyFromIndex(localDayIndex(nowMs, (profileRes.data as { timezone: string | null } | null)?.timezone ?? undefined)),
      )
      : null
    // 1e. EN-9 (PR-23, CUL-1417): the owner's answers, the trial or course each names, and
    //     lethargy instants, read ONLY while the key is on and the facts above answered, so
    //     flag-off makes none of these reads. A failed read is EMPTY_CARE_RECORD: every concern
    //     stays raised (the louder direction), logged.
    const careRecord: CareRecord = en9On && careContextFacts !== null
      ? await readCareRecord(supabase, petId, lookbackIso, nowMs)
      : EMPTY_CARE_RECORD
    // 1f. EN-8 (PR-19, CUL-1413): the weigh-ins and the birthday, read ONLY while the key is on,
    //     so flag-off makes neither read. Null (a failed or partial read) means no weight card.
    const en8On = isEngineKeyOn(engineFlags, 'engines_v3_en8')
    const weightFacts: WeightLaneInput | null = en8On ? await readWeightFacts(supabase, petId) : null
    // A weight read that did not answer in full, under the key, makes this run's record
    // incomplete (CUL-989): a weight card the owner already saw is CARRIED, dated, and the row
    // takes the short lifetime, rather than vanishing without a word (final adversarial pass).
    // Flag off adds nothing, so the list is the one from before the lane.
    // Q14 (CUL-772) / CUL-2037: the device's unsent and refused rows join the list after the
    // server's own pulls.
    const incompletePulls = withUnsentRows(
      en8On && weightFacts === null ? [...readPulls, 'weights'] : readPulls,
      unsentRows,
      refusedRows,
    )
    // 1g. Visit summary PR-15 (S4 split, CUL-3054): which courses a summary made have a dose
    //     logged, read ONLY while the key is on and only for those courses, so flag-off makes no
    //     read. Null (a failed or partial read) excludes nothing: the shipped engine, logged.
    const visitOriginOn = isEngineKeyOn(engineFlags, 'engines_v3_visit_origin')
    const courseDoseCredit = visitOriginOn
      ? await readCourseDoseCredit(supabase, petId, summaryMadeIds(regimensPull.rows))
      : null
    if (visitOriginOn && courseDoseCredit === null) {
      console.warn('generate-signal: course dose read did not answer in full; no summary course excluded:', petId)
    }
    const fingerprint = await engineFingerprint({
      engine: 'generate-signal',
      version: SIGNAL_ENGINE_VERSION,
      // The config this run detects with: EN-11's under its key (runSignalPipeline picks the same).
      config: signalDetectionConfig(engineFlags),
      phrasingModel: PHRASING_MODEL,
      engineFlags: engineFlags.on,
    })

    // 1c. The previous cache row, read BEFORE it is replaced: the only memory the engine has
    //     of what the card said last time (the labeled stand-down, CUL-786). Read with the
    //     caller's JWT like every other read here, so RLS scopes it to the owner. A failed
    //     read withholds the marker (today's wordless vanish, the safe direction for a
    //     sentence about absence), warned. Fenced: a throw costs the marker, never the regen.
    let prior: PriorSignal | null = null
    // CUL-1663: a FAILED read (not a missing row) is continuity unknown to EN-9's care step,
    // which lapses every answer written before this run (the louder reading; flag off, unread).
    let priorReadFailed = false
    try {
      const { data: priorRow, error: priorError } = await supabase
        .from('ai_signals')
        .select('findings, generated_at, engine_flags')
        .eq('pet_id', petId)
        .order('expires_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (priorError) {
        priorReadFailed = true
        console.warn('generate-signal: prior ai_signals read failed — no stand-down minted:', priorError.message)
      } else if (priorRow) {
        prior = { findings: priorRow.findings, generatedAt: priorRow.generated_at, engineFlags: priorRow.engine_flags }
      }
    } catch (priorErr) {
      priorReadFailed = true
      const detail = priorErr instanceof Error ? priorErr.message : String(priorErr)
      console.warn('generate-signal: prior ai_signals read failed — no stand-down minted:', detail)
    }

    // 2–3. Detect, curate, decorate, build the summary packet and resolve the stand-downs:
    //      the pure pipeline (./pipeline.ts), over exactly the rows read above, the care
    //      record included (empty flag-off).
    const result = runSignalPipeline({
      rows: {
        pet: { name: pet.name, species: pet.species },
        symptoms: symptomsPull.rows,
        meals: mealsPull.rows,
        activeTrials: (trialRes.data ?? []) as ActiveTrialRow[],
        arrangements: arrangementsPull.rows,
        timezone: (profileRes.data as { timezone: string | null } | null)?.timezone ?? null,
        regimens: regimensPull.rows,
        doseEvents: SIGNAL_DOSE_LANES_ON ? doseEventsPull.rows : [],
        incidentAnalyses: incidentAnalysesPull.rows,
      },
      incompletePulls,
      prior,
      priorReadFailed,
      nowMs,
      engineFlags,
      careRecord,
      careContextFacts,
      weightFacts,
      courseDoseCredit,
    })
    // 4. Phrase — one sentence per finding, in parallel, each falling back to
    //    its template independently. The set is never blank because the LLM
    //    failed (§2): a failed call yields the template, not a dropped card.
    //    CUL-989: over an incomplete read every card is its template, which is where the
    //    "at least N" lives; a model sentence could restate a floor as a total.
    // CUL-2900: the yes read at 0b is as old as the detection pipeline. It is read again here,
    // right before the phrasing calls (they start together, so one read covers them), and a no
    // or a failed read puts every card on its template, as a decline at 0b does.
    const consentNow = () => readAiBoundaryConsent(serviceClient(), user.id)
    const phraseWithModel = phrasingEnabled && result.incompleteDisclosure === null && (await consentNow())
    const texts = await Promise.all(
      result.findings.map((r) => phraseFinding(r.finding, result.petName, phraseWithModel)),
    )
    // 4b. AI summary (B-023 PR 4): the pipeline's deterministic fact packet, phrased
    //     (validateSummary-gated, template fallback). Null when nothing is substantive.
    //     Over an incomplete read the pipeline hands the disclosure instead (CUL-989 step 3:
    //     it withholds and SAYS SO), and there is no packet to phrase.
    const summary: CachedSummary | null = result.incompleteDisclosure
      ?? (result.summaryPacket ? await phraseSummaryText(result.summaryPacket, phrasingEnabled, consentNow) : null)

    // 5. Cache. Empty findings = building/stale (§3.3), NEVER an all-clear (§9).
    const payload = assembleSignal(result, texts, summary)
    if (payload.standDownError !== null) {
      console.warn('generate-signal: stand-down resolution failed — findings written without a marker:', payload.standDownError)
    }
    const { signalText, isBuilding, coverage } = payload
    const cachedEntries: CachedEntry[] = payload.findings

    const expiry = signalExpiry(incompletePulls, nowMs, intakeFloorCrossingMs(result.input, signalDetectionConfig(engineFlags)))
    const saved = await saveSignal(supabase, {
      pet_id: petId,
      // CUL-2844: stamped with the instant taken BEFORE the build's first read, never the column's
      // NOW() at the save. Home's backstops (`landedReadRebuildKey`, `visitMovedNearBuild`,
      // `petHasOpenWarning`) treat a change at or after this stamp as unseen; an end-of-build
      // stamp let a change landing early in a slow build (over LANDED_READ_RACE_MS) sort as seen.
      // It is also the instant the pipeline counted at (`nowMs`), which every other reader means,
      // and what the save orders two builds by: the database's own text (CUL-3563), never rounded,
      // since two builds can start inside one millisecond.
      generated_at: start.iso,
      signal_text: signalText,
      is_building: isBuilding,
      findings: cachedEntries,
      coverage,
      summary,
      stamps: signalStampValues(engineFlags, fingerprint),
      // CUL-989: a row computed from an incomplete read expires in an hour, not the column's
      // 24h default, so the next open retries the read instead of serving the withheld state
      // (and its disclosure) for a day. Q14: unsent rows on the device count (CUL-772).
      // CUL-2394: and it ends the moment a cat's not-eating floor starts to hold, so the next open
      // meets the card then rather than up to a day later.
      expiry,
    })
    // Not saved, so not shown: before the log and before any answer that carries this build.
    if (saved === 'newer_kept') {
      return { dropped: { cards: cachedEntries, startMs: nowMs, endMs: 'expires_at' in expiry ? Date.parse(expiry.expires_at) : null } }
    }

    // 6. What the Signal showed (MFU-3): one row per served entry, identity + tier + a hash
    //    of the text. Service role, keyed on the id the RLS-scoped pets read returned (the
    //    ownership check). Fenced like the stand-down: the log is measurement, and a failure
    //    here must cost its rows, never the Signal the owner is waiting for.
    try {
      const rows = await buildShownLogRows({
        petId: pet.id,
        generatedAtIso: start.iso,
        entries: cachedEntries,
        engineFlags,
        fingerprint,
      })
      const adminClient = createClient(
        Deno.env.get('SUPABASE_URL')!,
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      )
      const { error: logError } = await insertShownLog(adminClient, rows)
      if (logError) console.warn('generate-signal: the shown-log write failed:', logError)
    } catch (logErr) {
      const detail = logErr instanceof Error ? logErr.message : String(logErr)
      console.warn('generate-signal: the shown-log write failed:', detail)
    }

    return Response.json(
      {
        is_building: isBuilding,
        signal_text: signalText,
        findings: cachedEntries,
        coverage,
        summary,
        // CUL-989: which pulls did not read to the end ([] on a complete read). The cache row
        // has no column for it; the summary carries the owner-facing half.
        record_incomplete: incompletePulls,
      },
      { headers: CORS_HEADERS },
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('generate-signal error:', message)
    return Response.json(
      { error: 'Signal generation failed', detail: message },
      { status: 500, headers: CORS_HEADERS },
    )
  }
}

// ── EN-10's reads (Engines v3 PR-22, CUL-1420) ────────────────────────────────
//
// The Signal shell is the ONE engine reader of a vet table (vet visits spec AC 10, amended
// 2026-09-28; registered in guards/visitReaders.test.ts with its column list). It reads one
// column, `visited_at`, of one row: the most recent non-deleted visit before the owner's today. The date starts a window; it never enters a count, a floor or a test statistic, and
// no clinic, vet, reason or note is selected. Caller's JWT, so RLS scopes it to the owner.
//
// The logging pull is every non-deleted event in the lookback, of every type but the daily
// look's `check_in` parent (a look never enters another surface's coverage line), for the
// "something logged on k of n" half of each line. Paged like every pull here (CUL-989).
//
// Fails toward NO LINES: a failed read or an incomplete logging pull returns null, logged. A
// line with a wrong window, or a coverage count that is a floor, is worse than no line.
// The one place the engine names the daily look's parent event, and only to keep it OUT of every
// "something logged" read (a look never enters another surface's coverage line). Both logging
// pulls (EN-10's and EN-9's history) exclude it by this name; constants/eventTypes.membership
// .test.ts pins this as the only occurrence under generate-signal/ and every use as a `.neq`.
const DAILY_LOOK_EVENT_TYPE = 'check_in'

export async function readCareContextFacts(
  supabase: SupabaseClient,
  petId: string,
  lookbackIso: string,
  todayKey: string,
): Promise<CareContextFacts | null> {
  try {
    const [visitRes, contactRes, loggedPull] = await Promise.all([
      // visit-read: exam — CUL-2765 AC 10: a call, text or email sets no visit date.
      supabase
        .from('vet_visits')
        .select('visited_at')
        .eq('pet_id', petId)
        .is('deleted_at', null)
        .eq('channel', 'in_clinic')
        // Strictly before today: a visit dated today opens no window yet, and must not hide the
        // one before it (a recheck today over a Depo-Medrol visit ten days ago).
        .lt('visited_at', todayKey)
        .order('visited_at', { ascending: false })
        .limit(1),
      // visit-read: anyContact — masking only (CUL-2765, R5): a call can start an unrecorded drug.
      supabase
        .from('vet_visits')
        .select('visited_at')
        .eq('pet_id', petId)
        .is('deleted_at', null)
        .lt('visited_at', todayKey)
        .order('visited_at', { ascending: false })
        .limit(1),
      fetchAll<{ id: string; occurred_at: string }>('events', (r) => r.id, (from, to) =>
        supabase
          .from('events')
          .select('id, occurred_at', { count: 'exact' })
          .eq('pet_id', petId)
          .neq('event_type', DAILY_LOOK_EVENT_TYPE)
          .is('deleted_at', null)
          .gte('occurred_at', lookbackIso)
          .order('occurred_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)),
    ])
    if (visitRes.error) {
      console.warn('generate-signal: vet_visits read failed, no context lines:', visitRes.error.message)
      return null
    }
    if (contactRes.error) {
      // No lines rather than lines without the contact's masking: a zero beside a phoned-in drug
      // is the line this read exists to withhold.
      console.warn('generate-signal: vet contact read failed, no context lines:', contactRes.error.message)
      return null
    }
    if (incompletePullNames({ logged: loggedPull }).length > 0) {
      console.warn('generate-signal: the logging pull was incomplete, no context lines:', petId)
      return null
    }
    // The error was read above; an absent row is "no visit on record", a real answer.
    const visit = (visitRes.data as { visited_at: string | null }[] | null)?.[0]
    return {
      lastVisitOn: typeof visit?.visited_at === 'string' ? visit.visited_at : null,
      lastContactOn: (() => {
        const c = (contactRes.data as { visited_at: string | null }[] | null)?.[0]
        return typeof c?.visited_at === 'string' ? c.visited_at : null
      })(),
      loggedAt: loggedPull.rows.map((r) => r.occurred_at),
      readSinceIso: lookbackIso,
    }
  } catch (err) {
    console.warn('generate-signal: context-line reads failed, no context lines:', err instanceof Error ? err.message : String(err))
    return null
  }
}

// ── EN-9's reads (Engines v3 PR-23, CUL-1417) ──────────────────────────────────
//
// Behind `engines_v3_en9`. Every read names its columns (guards/careRecord.test.ts): the owner's
// answers (never a clinic or a note: the answer's ANCHOR is the date it names; the visit id only
// to read that visit's `channel` and `deleted_at`, CUL-2841, so an answer about a call, text or
// email never stands a concern down), the
// trial or course an answer is scoped to (dates, status and whether it has a target), the newest
// given or partial dose of each such course, the lethargy rows in the lookback (C1a source 2),
// and the pet's appointments by DATE (CUL-2652: `scheduled_at`, `cancelled_at`, `deleted_at`, the
// three AC 10 as amended allows) plus `reason`, which CUL-2793 (PM go, 2026-11-15) reads only to
// reduce it at once to one boolean, `possibleRecheckPhantom`: the reason text never leaves the
// mapping line, never reaches careState.ts, never is stored or printed. And `vet_visit_id`, the
// attendance link (CUL-2829, PM go 2026-11-20): read only to resolve that visit's `channel` and
// `deleted_at` in the same visits read, reduced at once to `attendance`; the id goes no further.
// Never a question, a clinic or a note. Caller's JWT, so RLS scopes every read.
//
// Fails toward RAISED: any failure returns EMPTY_CARE_RECORD, so no answer quiets a concern on a
// read that did not answer.
const ACK_SOURCES: ReadonlySet<string> = new Set<AckSource>(['at_vet_tick', 'visit_answer', 'my_vet_knows', 'vet_started_trial', 'vet_started_course'])

type AckRow = { id: string; symptom_type: string; source: string; anchor_on: string; vet_visit_id: string | null; diet_trial_id: string | null; medication_id: string | null; retracts: string | null; created_at: string }
type AckVisitRow = { id: string; channel: string | null; deleted_at: string | null; visited_at: string | null }
/** CUL-2829: an appointment's attendance link, as careState reads it. No link is 'unlinked'; only a
 *  live `in_clinic` visit of this pet is 'exam'; anything else the link names (a call, text or
 *  email, a deleted visit, a NULL channel, a row the pet-scoped read did not return) is 'not_exam'. */
export function attendanceOf(visitId: string | null, visits: ReadonlyMap<string, AckVisitRow>): AppointmentAttendance {
  if (visitId === null) return 'unlinked'
  const v = visits.get(visitId)
  return v && v.deleted_at === null && v.channel === 'in_clinic' ? 'exam' : 'not_exam'
}
type AckTrialRow = { id: string; started_at: string; ended_at: string | null; target_duration_days: number | null; target_duration_days_initial: number | null }
type AckMedRow = { id: string; drug_name: string | null; started_at: string | null; ended_at: string | null; status: string | null; target_duration_days: number | null; target_duration_doses: number | null }
type AppointmentRow = { id: string; scheduled_at: string; cancelled_at: string | null; deleted_at: string | null; reason: string | null; vet_visit_id: string | null }
type AckDoseRow = { id: string; occurred_at: string; medication_administrations: { medication_id: string | null } | { medication_id: string | null }[] | null }

// EN-8 (PR-19, CUL-1413): the weight lane's facts. Every weigh-in on the record, whatever its age
// (CUL-3478: a loss the app raised outlives the 12-month window, and only the whole record can say
// it was raised; lib/weightStory.ts applies the window), whose parent event is not soft-deleted, with its source, and the pet's birthday (unknown reads young, W5). Paged to the end
// (CUL-975). A failed or partial read is null: no weight card this run, logged, never a card built
// on part of the record (a missing June reading could hide the high, or invent one).
export async function readWeightFacts(supabase: SupabaseClient, petId: string): Promise<WeightLaneInput | null> {
  try {
    const [petRes, weightPull] = await Promise.all([
      supabase.from('pets').select('date_of_birth').eq('id', petId).maybeSingle(),
      fetchAll<WeightCheckRow>('weight_checks', (r) => r.id, (from, to) =>
        supabase
          .from('weight_checks')
          .select('id, weight_kg, source, source_basis, created_at, events!inner(occurred_at)', { count: 'exact' })
          .eq('pet_id', petId)
          .is('events.deleted_at', null)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)),
    ])
    if (petRes.error) {
      console.warn('generate-signal: pets date_of_birth read failed, no weight lane:', petRes.error.message)
      return null
    }
    if (incompletePullNames({ weights: weightPull }).length > 0) {
      console.warn('generate-signal: the weight pull was incomplete, no weight lane:', petId)
      return null
    }
    const dob = (petRes.data as { date_of_birth: string | null } | null)?.date_of_birth ?? null
    return { readings: mapWeightCheckRows(weightPull.rows), dateOfBirth: dob }
  } catch (err) {
    console.warn('generate-signal: weight read failed, no weight lane:', err instanceof Error ? err.message : String(err))
    return null
  }
}

export async function readCareRecord(supabase: SupabaseClient, petId: string, lookbackIso: string, nowMs: number): Promise<CareRecord> {
  try {
    // Every read pages to the end (CUL-975): a capped read could drop the newest retraction and
    // leave the answer it takes back live. An incomplete one is refused, below.
    // CUL-2652: every appointment from the Signal's lookback on (or a week back, a day of slack for
    // the zone, if that is earlier): the quiet window looks back a week, and ruling A's "one quiet
    // window per course" looks back to the course's first onset, which is inside the lookback.
    // Cancelled and deleted rows are read and refused in the rule.
    const weekBackMs = nowMs - (BOOKED_VISIT_AFTER_DAYS + 1) * 86_400_000
    const apptSinceIso = new Date(Math.min(weekBackMs, Date.parse(lookbackIso) || weekBackMs)).toISOString()
    const [ackPull, lethargyPull, apptPull] = await Promise.all([
      fetchAll<AckRow>('care_acknowledgements', (r) => r.id, (from, to) =>
        supabase
          .from('care_acknowledgements')
          .select('id, symptom_type, source, anchor_on, vet_visit_id, diet_trial_id, medication_id, retracts, created_at', { count: 'exact' })
          .eq('pet_id', petId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)),
      fetchAll<{ id: string; occurred_at: string }>('events', (r) => r.id, (from, to) =>
        supabase
          .from('events')
          .select('id, occurred_at', { count: 'exact' })
          .eq('pet_id', petId)
          .eq('event_type', 'lethargy')
          .is('deleted_at', null)
          .gte('occurred_at', lookbackIso)
          .order('occurred_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)),
      fetchAll<AppointmentRow>('vet_appointments', (r) => r.id, (from, to) =>
        supabase
          .from('vet_appointments')
          .select('id, scheduled_at, cancelled_at, deleted_at, reason, vet_visit_id', { count: 'exact' })
          .eq('pet_id', petId)
          .gte('scheduled_at', apptSinceIso)
          .order('scheduled_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)),
    ])
    const rows = ackPull.rows
    const trialIds = [...new Set(rows.map((r) => r.diet_trial_id).filter((x): x is string => typeof x === 'string'))]
    const medIds = [...new Set(rows.map((r) => r.medication_id).filter((x): x is string => typeof x === 'string'))]
    // CUL-2841: the visits the visit answers name, so careState can refuse one whose visit is not
    // an exam (`answerStandsOnAnExam`). Only the two visit sources may carry a link (082's CHECK).
    // CUL-2829: and the visit each appointment's attendance link names, so a passed booking whose
    // visit was a call never stands as "the visit has passed" (careState `passedBookingCanQuiet`).
    const visitIds = [...new Set([
      ...rows.filter((r) => r.source === 'at_vet_tick' || r.source === 'visit_answer').map((r) => r.vet_visit_id),
      ...apptPull.rows.map((a) => a.vet_visit_id),
    ].filter((x): x is string => typeof x === 'string'))]
    // No answer names a trial or a course: nothing to read, and an empty read is complete.
    const none = <T>(): Promise<Pull<T>> => Promise.resolve({ rows: [], complete: true })
    const [trialPull, medPull, dosePull, visitPull] = await Promise.all([
      trialIds.length === 0 ? none<AckTrialRow>() : fetchAll<AckTrialRow>('diet_trials', (r) => r.id, (from, to) =>
        supabase
          .from('diet_trials')
          .select('id, started_at, ended_at, target_duration_days, target_duration_days_initial', { count: 'exact' })
          .eq('pet_id', petId)
          .in('id', trialIds)
          .order('started_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)),
      medIds.length === 0 ? none<AckMedRow>() : fetchAll<AckMedRow>('medications', (r) => r.id, (from, to) =>
        supabase
          .from('medications')
          .select('id, drug_name, started_at, ended_at, status, target_duration_days, target_duration_doses', { count: 'exact' })
          .eq('pet_id', petId)
          .in('id', medIds)
          .order('started_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)),
      // The given or partial doses of each such course in the lookback, newest first: a last
      // dose older than the lookback is past its 14 days anyway.
      medIds.length === 0 ? none<AckDoseRow>() : fetchAll<AckDoseRow>('events', (r) => r.id, (from, to) =>
        supabase
          .from('events')
          .select('id, occurred_at, medication_administrations!medication_administrations_event_id_fkey!inner(medication_id)', { count: 'exact' })
          .eq('pet_id', petId)
          .eq('event_type', 'medication')
          .is('deleted_at', null)
          .gte('occurred_at', lookbackIso)
          .in('medication_administrations.medication_id', medIds)
          .in('medication_administrations.adherence', ['given', 'partial'])
          .order('occurred_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)),
      visitIds.length === 0 ? none<AckVisitRow>() : fetchAll<AckVisitRow>('vet_visits', (r) => r.id, (from, to) =>
        // visit-read: anyContact — resolves an answer's source: a call, text or email must be seen to be refused
        supabase
          .from('vet_visits')
          .select('id, channel, deleted_at, visited_at', { count: 'exact' })
          .eq('pet_id', petId)
          .in('id', visitIds)
          .order('visited_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)),
    ])
    // A short appointment read refuses the whole record, the louder reading: no booking is
    // assumed and no answer is taken, so every concern keeps its ask.
    const short = incompletePullNames({ acknowledgements: ackPull, lethargy: lethargyPull, appointments: apptPull, trials: trialPull, medications: medPull, doses: dosePull, visits: visitPull })
    if (short.length > 0) {
      console.warn('generate-signal: the care-record reads were incomplete, every concern stays raised:', petId, short.join(', '))
      return EMPTY_CARE_RECORD
    }
    const trials = new Map(trialPull.rows.map((t) => [t.id, t]))
    const meds = new Map(medPull.rows.map((m) => [m.id, m]))
    const visits = new Map(visitPull.rows.map((v) => [v.id, v]))
    const lastDose = new Map<string, string>()
    for (const d of dosePull.rows) {
      const admins = Array.isArray(d.medication_administrations) ? d.medication_administrations : d.medication_administrations ? [d.medication_administrations] : []
      for (const a of admins) {
        if (a.medication_id && !lastDose.has(a.medication_id)) lastDose.set(a.medication_id, d.occurred_at)
      }
    }
    const acknowledgements: AckFact[] = []
    for (const r of rows) {
      if (!ACK_SOURCES.has(r.source)) continue
      const t = r.diet_trial_id ? trials.get(r.diet_trial_id) : undefined
      const m = r.medication_id ? meds.get(r.medication_id) : undefined
      const v = r.vet_visit_id ? visits.get(r.vet_visit_id) : undefined
      acknowledgements.push({
        id: r.id,
        sign: r.symptom_type as AckFact['sign'],
        source: r.source as AckSource,
        anchorOn: r.anchor_on,
        createdAt: r.created_at,
        retracts: r.retracts,
        // A scope the read could not find leaves the answer without one, and lapseReason
        // refuses it (scope_missing): the louder reading.
        trial: t ? { startedOn: t.started_at, endedOn: t.ended_at, initialTargetDays: t.target_duration_days_initial ?? t.target_duration_days } : null,
        course: m
          ? {
            drugLabel: m.drug_name,
            startedOn: m.started_at,
            endedOn: m.ended_at,
            status: m.status,
            hasTarget: m.target_duration_days != null || m.target_duration_doses != null,
            lastDoseAt: lastDose.get(m.id) ?? null,
          }
          : null,
        // A visit the read did not return (no link, hard-deleted, another pet's) is null, and
        // careState refuses the answer (`not_an_exam`): the louder reading.
        // CUL-2934 A: and the visit's day as it stands now, so an answer stamped with a day the
        // visit no longer has is refused (`answerStandsOnAnExam`).
        visit: v
          ? { channel: typeof v.channel === 'string' ? v.channel : null, deleted: v.deleted_at !== null, visitedOn: typeof v.visited_at === 'string' ? v.visited_at : null }
          : null,
      })
    }
    const history = await readCareHistory(supabase, petId, lookbackIso, nowMs, acknowledgements)
    const appointments: AppointmentFact[] = apptPull.rows.map((a) => ({ id: a.id, scheduledAt: a.scheduled_at, cancelledAt: a.cancelled_at, deletedAt: a.deleted_at, possibleRecheckPhantom: isPossibleRecheckPhantom(a.reason), attendance: attendanceOf(a.vet_visit_id, visits) }))
    return { acknowledgements, appointments, lethargyAt: lethargyPull.rows.map((r) => r.occurred_at), history }
  } catch (err) {
    console.warn('generate-signal: care-record reads failed, every concern stays raised:', err instanceof Error ? err.message : String(err))
    return EMPTY_CARE_RECORD
  }
}

// The record BEHIND the lookback, for §4.2's reference (adversarial D7): every non-deleted event
// (but the look's `check_in`) from the earliest answer's anchor less the reference window (a day of
// slack for the zone), back no further than CARE_HISTORY_MAX_DAYS, up to the lookback. Ids, types
// and instants only. Null when no answer needs it, and on any failure or a short read: the
// answers whose reference it would have rebuilt then lapse (careState.ts), the louder reading.
async function readCareHistory(
  supabase: SupabaseClient,
  petId: string,
  lookbackIso: string,
  nowMs: number,
  acks: readonly AckFact[],
): Promise<CareHistory | null> {
  const anchors = acks.filter((a) => !a.retracts).map((a) => Date.parse(`${a.anchorOn}T00:00:00Z`)).filter((ms) => Number.isFinite(ms))
  if (anchors.length === 0) return null
  const wanted = Math.min(...anchors) - (CARE_STATE_CONFIG.referenceDays + 2) * MS_PER_DAY
  const since = Math.max(wanted, nowMs - CARE_HISTORY_MAX_DAYS * MS_PER_DAY)
  if (since >= Date.parse(lookbackIso)) return null
  const sinceIso = new Date(since).toISOString()
  try {
    const pull = await fetchAll<{ id: string; event_type: string; occurred_at: string }>('events', (r) => r.id, (from, to) =>
      supabase
        .from('events')
        .select('id, event_type, occurred_at', { count: 'exact' })
        .eq('pet_id', petId)
        .neq('event_type', DAILY_LOOK_EVENT_TYPE)
        .is('deleted_at', null)
        .gte('occurred_at', sinceIso)
        .lt('occurred_at', lookbackIso)
        .order('occurred_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to))
    if (incompletePullNames({ history: pull }).length > 0) {
      console.warn('generate-signal: the care history read was incomplete, old answers lapse:', petId)
      return null
    }
    const symptomTypes: ReadonlySet<string> = new Set(CORRELATION_SYMPTOM_TYPES)
    return {
      sinceIso,
      symptoms: pull.rows.filter((r) => symptomTypes.has(r.event_type)).map((r) => ({ id: r.id, type: r.event_type as AckFact['sign'], occurredAt: r.occurred_at })),
      loggedAt: pull.rows.map((r) => r.occurred_at),
      lethargyAt: pull.rows.filter((r) => r.event_type === 'lethargy').map((r) => r.occurred_at),
    }
  } catch (err) {
    console.warn('generate-signal: the care history read failed, old answers lapse:', err instanceof Error ? err.message : String(err))
    return null
  }
}

// Guard the listener so importing this module for `deno test` does not try to
// bind a server (which crashes the test runner). `import.meta.main` is true only
// when this file is the deployed entrypoint, false on test import (B-180).
if (import.meta.main) {
  Deno.serve(handler)
}
