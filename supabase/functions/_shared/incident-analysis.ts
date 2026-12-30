// Supabase Edge Functions shared module — the per-incident AI analysis pipeline
// (B-247 PR 2; D2 ratified 2026-07-16 — docs/nyx-stool-analysis-requirements.md §2).
//
// ONE pipeline, parameterized by incident type — the function-level mirror of
// migration 013's rule for the event_ai_analysis table ("ONE feature,
// parameterized by incident_type — do NOT fork the table per type").
// runIncidentAnalysis(descriptor, req) owns the full flow:
//
//   auth → confused-deputy guard → cap/flag gate → context SQL →
//   image fetch/downscale → vision call → escalation floor →
//   never-clobber write-back → response
//
// Each incident type (analyze-vomit today, analyze-stool next) is a small
// DESCRIPTOR: enums + tool schema + system prompt + contextual-flag SQL +
// per-type floor rules (WHICH findings become flags) + copy builders + the
// Track-2 FUNCTION_KEY / FLAG_KEY / CAPS. A new photo-analysis type =
// descriptor file + schema migration + one monetization config row — no
// handler copy.
//
// SAFETY CONTRACT (clinical-guardrails — the framework half is owned HERE):
//   - The recommendation enum has NO reassuring value (Pattern 1).
//   - The deterministic escalation floor cannot be downgraded by the model:
//     contextual and visual flags force worth_a_call (Pattern 2).
//   - Contextual flags are server-computed SQL, never model-reasoned (Pattern 3).
//   - The model's free text reaches the owner ONLY on the worth_a_call
//     escalation path — a model-raised visual flag or the model's own
//     worth_a_call, either way a PRESENT-concern read; every other path is a
//     deterministic per-type template (B-060 — the guarantee is STRUCTURAL,
//     enforced by selectReadText).
//   - Re-analysis never clobbers a human-edited row (Pattern 7).
//   - Re-analysis never lowers a stored escalation; only the owner's own
//     correction does (CUL-1201 part 2, resolveReanalysisWrite).
//   - A run that fails keeps the escalation it had already computed (CUL-815,
//     buildRescueRead) and the red flags its photo read found present, on a row
//     the owner has not edited (CUL-2808, presentRedFlagColumns); no write is decided on an unanswered read of the
//     STORED ROW (CUL-817). The context and attachment reads still fail open
//     (CUL-119, CUL-1327); this contract does not cover them yet.
//   - Unreadable input degrades honestly — never 500s, never reassures (Pattern 5).
// A descriptor cannot weaken any of the above: it controls which findings
// become flags, never what flags do. If a future incident type genuinely needs
// a different floor SHAPE, that is a deliberate framework change with its own
// adversarial review — not a descriptor override.
//
// Every NEW descriptor still triggers its own mandatory adversarial-reviewer
// pass + reassurance-word regex tests over its copy. That DoD line is NOT
// inherited from a sibling type's prior review (D2, non-negotiable).
//
// No runtime coupling: scripts/deploy-edge.sh esbuild-inlines this module into
// each function's self-contained bundle, so functions still deploy
// independently. The pipeline below is extracted VERBATIM from analyze-vomit
// (B-027/B-028/B-060 + the T2-3 gate); analyze-vomit's own test suite passing
// unmodified is the regression proof for the extraction (PR 2 AC).

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { fetchWithTimeout } from './http.ts'
import { checkedDownload, eventPhotoShape, isStorageKey, storageKeyRefusal, type KeyShape } from './storageKey.ts'
// Engines v3 (PR-11a, CUL-1267): the rollout flag, read fail-closed for the record's owner,
// and the one writer of every stamp migration 075 added (the rule is on engineStamps.ts).
import { isEngineKeyOn, type EngineFlags, type EngineKey } from './engineFlags.ts'
import { readEngineFlags } from './engineFlagsRead.ts'
import { photoNeedsTap, readAiBoundaryConsent, readConsentOnSince } from './aiConsent.ts'
import { ACCOUNT_SCOPE, withMonthSpent } from './usageMonth.ts'
import { buildIncidentStamps, stampIncidentWrite, type IncidentStamps } from './engineStamps.ts'
// The ONE quiet-verdict list, shared with the phone (CUL-1277). Every guard below that
// protects an escalation already in the RECORD reads it, so a verdict a later rule wrote
// (EN-3's tiers, a flag rolled back) is protected like `worth_a_call`. The free-text gates
// (Pattern 10) deliberately do NOT: see `selectReadText`.
import { isEscalationVerdict, isQuietVerdict, QUIET_VERDICTS } from '../../../lib/incidentVerdict.ts'
// The tier order (EN-3, CUL-1133; Engines v3 PR-26): one import-free module beside the quiet
// list, shared with the phone. See "The tier" below for what this file does with it.
import {
  effectiveTierRank,
  INCIDENT_TIERS,
  type IncidentTier,
  isIncidentTier,
  TIER_RANK,
  type TierRank,
  tierForVerdict,
  tierRank,
  verdictRank,
} from '../../../lib/incidentTier.ts'
// EN-4's floor (Engines v3 PR-28): only its tier type is named here; the rule itself runs in
// the vomit descriptor, which hands its answer over as ContextualRun.minTier.
import { FLOOR_READ_HOURS, type FloorTier } from '../../../lib/incidentFloor.ts'
// "May wait" (Engines v3 PR-27e, CUL-1628): the one predicate, and the reads behind it. Every
// write below that writes `tier` writes `may_wait` beside it (087's writer contract).
import { mayWaitValue, mayWaitVerdict, photoEvidenceRefuses, READ_PHOTO_SET_KEY, type MayWaitInput, type MayWaitRecord, type MayWaitVerdict } from './incidentMayWait.ts'
import {
  MAY_WAIT_ANALYSIS_COLUMNS,
  readMayWaitRecord,
  revalidateMayWait,
  storedRowInput,
} from './incidentMayWaitEvidence.ts'

export type { SupabaseClient }

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// ── Recommendation enum (Pattern 1 — no reassuring value, by construction) ────
// Adding a value that asserts wellness ("looks_normal", "all_clear", …) is a
// clinical regression on EVERY incident type at once: flag and route to PM.
export const RECOMMENDATIONS = ['worth_a_call', 'monitor', 'not_enough_to_say'] as const
export type Recommendation = typeof RECOMMENDATIONS[number]

// ── Claude response + tool-result helpers ──────────────────────────────────────

export interface ClaudeResponse {
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  >
  stop_reason: string
}

// The tool_use input for the descriptor's tool, or null when the model returned
// no usable tool call. Per-type parsers sanitize from here.
export function getToolUseInput(response: ClaudeResponse, toolName: string): Record<string, unknown> | null {
  const block = response.content.find((b) => b.type === 'tool_use' && b.name === toolName)
  if (!block || block.type !== 'tool_use') return null
  return block.input
}

// Bad/hallucinated enum values are dropped to null/filtered rather than tripping
// the DB enum on write — every per-type parser sanitizes through these.
export function sanitizeEnum(value: unknown, allowed: readonly string[]): string | null {
  return typeof value === 'string' && allowed.includes(value) ? value : null
}

export function sanitizeEnumArray(value: unknown, allowed: readonly string[]): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string' && allowed.includes(v))
}

export function hoursBetween(aIso: string, bIso: string): number {
  return Math.abs(new Date(aIso).getTime() - new Date(bIso).getTime()) / 3_600_000
}

// ── The escalation floor (Pattern 2 — the mechanism, framework-owned) ─────────
// Contextual and visual flags both force worth_a_call; no-photo / not-the-subject
// collapses to not_enough_to_say; otherwise monitor. There is intentionally no
// path to a reassuring verdict. Per-type floor RULES enter as flags (the
// descriptor decides which findings become contextual/visual flags); the
// mechanism itself is not descriptor-overridable.
export function applyEscalationFloor(params: {
  modelRecommendation: Recommendation
  appearsToShowSubject: boolean
  hasPhoto: boolean
  visualFlags: string[]
  contextualFlags: string[]
}): Recommendation {
  if (params.contextualFlags.length > 0) return 'worth_a_call'
  if (params.visualFlags.length > 0) return 'worth_a_call'
  if (!params.hasPhoto) return 'not_enough_to_say'
  if (!params.appearsToShowSubject) return 'not_enough_to_say'
  if (params.modelRecommendation === 'worth_a_call') return 'worth_a_call'
  return 'monitor'
}

// ── Partial-read honesty (B-203 / CUL-298 — a companion to the floor) ─────────
// A multi-photo event can end up read on only SOME of its photos: an oversized or
// undecodable frame the server-side downscale couldn't bring under Claude's cap, or
// attachments beyond MAX_PHOTOS_PER_ANALYSIS. `usable` is what actually reached the
// model; `total` is every photo on the event. When the model saw a NON-EMPTY PROPER
// SUBSET (0 < usable < total) AND what it saw did not escalate, the pipeline refuses
// to stand behind the benign result: an unseen frame could hold the red flag the
// readable ones lack, so a 'monitor' verdict — and its structured observations, e.g.
// "Blood: none visible" from a partial view — would be a reassurance-on-absence
// (clinical-guardrails Pattern 1). The caller then collapses to the fully-unread
// shape (not_enough_to_say + null structured fields). Any escalation already reached
// (worth_a_call — from a visual flag the photos surfaced, the model's own call, or a
// contextual flag computed from the record) is NEVER collapsed: presence always
// escalates (Pattern 2). The caller relies on the floor running FIRST, so every such
// escalation is already `worth_a_call` before this guard inspects the verdict.
// ONLY A QUIET VERDICT COLLAPSES (CUL-1277): the question is "is this benign enough that an
// unseen frame could hide the flag?", so it asks the quiet list rather than excusing the
// one literal escalation. A verdict the floor learns to emit later (EN-3) is never
// collapsed until someone decides it is quiet.
// usable === 0 is the fully-unreadable case (photoUnreadable), handled separately,
// not here. Pure + exported so this count boundary is unit-tested rather than
// asserted inline in the un-tested pipeline.
export function shouldCollapsePartialRead(params: {
  usableCount: number
  totalCount: number
  // Text, so the guard is testable (and safe) over a verdict this code cannot name.
  recommendation: string
}): boolean {
  const partial = params.usableCount > 0 && params.usableCount < params.totalCount
  return partial && isQuietVerdict(params.recommendation)
}

// ── Read-text selection (B-060 — the mechanism, framework-owned) ──────────────
// The per-type templates are the descriptor's; the selection ORDER — above all
// the guarantee that the model's free text reaches the owner ONLY on the
// worth_a_call escalation path (a model-raised visual flag or the model's own
// worth_a_call — either way it names a PRESENT concern, the safe direction) —
// is owned here. The monitor / no-flag path is the
// reassurance-on-absence risk and is ALWAYS a deterministic template. (A regex
// denylist was tried and rejected: it missed ~86% of plausible model
// reassurance phrasings — adversarial review 2026-06-24. The guarantee is
// structural, not lexical.)
//
// THE LITERAL STAYS HERE, ON PURPOSE (CUL-1277). The escalation guards in this file
// ask the shared quiet list (`isEscalationVerdict`), because they PROTECT a verdict
// already in the record and must fail toward keeping it. This gate and
// `selectDescription` below do the opposite job: they RELEASE the model's own words,
// so they must fail toward withholding them (Pattern 10). On "not quiet", a verdict
// nobody has defined yet would carry model prose. A new escalating value earns free
// text only when its own change (EN-3) says so, here, in words.

export interface IncidentCopy<TFlag extends string = string> {
  // Floor escalated on CONTEXT — names the contextual reason (highest-acuity
  // flag wins); the model's photo-only read may contradict it and never surfaces.
  contextual(petName: string, flags: TFlag[]): string
  // Photo present but unreadable — honest about the failure, never reassures.
  photoUnreadable(petName: string): string
  // monitor — a clear photo, no flag. Forward-looking; never comments on the
  // absence of concern (absence ≠ wellness).
  monitor(petName: string): string
  // worth_a_call on a visual flag when the model wrote no read of its own —
  // names the present concern plainly and routes to the vet.
  visualFlagFallback(petName: string, visualFlags: string[]): string
  // not_enough_to_say — unclear photo, not the subject, or no photo at all.
  noFlag(petName: string, hasPhoto: boolean): string
  // Optional (EN-0, CUL-1130; vomit's flag-on copy only). A contextual escalation over
  // a photo that was read AND escalated on its own (a visual flag, or the model's own
  // worth_a_call): the read names the photo finding FIRST, from a template, then the
  // context. A copy without it keeps step 1's contextual template, so stool and
  // flag-off vomit are unchanged. Never handed the model's words (Pattern 10).
  contextualWithPhotoFinding?(petName: string, flags: TFlag[], visualFlags: string[]): string
}

// A descriptor's contextual flags with the copy this run's words come from (see
// IncidentDescriptor.computeContextualFlags).
export interface ContextualRun<TFlag extends string = string, TAnalysis = unknown> {
  flags: TFlag[]
  copy: IncidentCopy<TFlag>
  // Optional (EN-7, CUL-1138; stool's flag-on rule only): a second look at the flags once the
  // photo has been read. Stool's concurrent_vomiting is right beside a loose stool and adds
  // nothing beside a formed one, and only the read can tell them apart.
  //
  // `withdrawable` names the flags the read may take away. It is a DELIBERATE framework
  // change to "a descriptor cannot weaken the floor", bounded three ways, all enforced here
  // (mergeAfterRead and the call site), never left to the descriptor:
  //   · a flag not named in `withdrawable` can never leave;
  //   · the hook runs only on a COMPLETE read: every photo on the event reached the model
  //     and a parsed analysis came back. A capped run, an unreadable or partly read photo,
  //     no photo and a failed call never reach it, so each of them keeps every flag the
  //     record gave (B-203's reasoning: an unseen frame could hold what the read ones lack);
  //   · the flags computed before the read are what the cap branch and the rescue write, so
  //     a withdrawal can only follow a read that happened.
  // The hook may also ADD flags and choose the copy the words come from.
  //   · and only on a SINGLE-photo event: the model returns one set of structured fields for
  //     every frame it saw, so a multi-photo read cannot say that each frame shows what a
  //     withdrawal needs (adversarial round 2, R3). A multi-photo read may still ADD.
  // `stored` is the fresh read taken straight after the vision call (step 6a, the row step 9
  // decides on) with `afterReadColumns` selected, so an owner's correction, even one made
  // during the call, can outrank the model (Pattern 7: the owner's edit wins; R2, R2c).
  withdrawable?: TFlag[]
  // `current` is the copy the pipeline holds when the hook runs, which the late pass (6a') may
  // have replaced with louder words than the run started with. A hook that only adds words
  // builds on it, so its copy never quietens a raise it did not see (CUL-1782, B5).
  afterRead?(
    analysis: TAnalysis | null,
    stored: Record<string, unknown> | null,
    current?: IncidentCopy<TFlag>,
  ): { flags: TFlag[]; copy: IncidentCopy<TFlag> }
  // Optional (CUL-1782; the vomit plant rule): the hook's ADDITIONS also stand on a read that
  // is not complete (a partly read or unreadable photo) and in the read held before any row is
  // read (6-hold), on an event with a photo. Add-only there: nothing named in `withdrawable`
  // leaves, since a withdrawal needs the complete read above. Opt-in, because a hook may also
  // change the words on what it read, which only a complete read may do; stool's does.
  addsOnIncompleteRead?: boolean
  // Optional (EN-4, CUL-1134; the vomit floor under engines_v3_en4 only): the least call tier
  // the record earns (lib/incidentFloor.ts). It can only RAISE the tier a write carries, and
  // only on a write that escalates with a contextual flag, which the descriptor adds beside
  // it; absent, every tier is the map's answer, exactly as before (tieredReadFields).
  minTier?: FloorTier
}

// The post-read hook's answer, folded in: every pre-vision flag stays, in its order, and
// the hook's additions follow. The hook's copy is taken, since it knows about both halves.
export function mergeAfterRead<TFlag extends string>(
  before: { flags: TFlag[]; copy: IncidentCopy<TFlag>; withdrawable?: readonly TFlag[] },
  after: { flags: TFlag[]; copy: IncidentCopy<TFlag> },
): { flags: TFlag[]; copy: IncidentCopy<TFlag> } {
  const withdrawable = before.withdrawable ?? []
  const kept = before.flags.filter((f) => after.flags.includes(f) || !withdrawable.includes(f))
  const added = after.flags.filter((f) => !kept.includes(f))
  return { flags: [...kept, ...added], copy: after.copy }
}

export function resolveContextualRun<TFlag extends string, TAnalysis = unknown>(
  result: TFlag[] | ContextualRun<TFlag, TAnalysis>,
  fallback: IncidentCopy<TFlag>,
): ContextualRun<TFlag, TAnalysis> {
  return Array.isArray(result) ? { flags: result, copy: fallback } : result
}

// ── The floor's photo signs (CUL-2654 §R, CUL-2682) ─────────────────────────────
// Blood and suspected foreign material are the floor, on vomit and stool alike, so a read
// over either stores the floor's words. One predicate, shared, so the two types cannot drift.
export const FLOOR_VISUAL_FLAGS = ['blood', 'suspected_foreign_material'] as const

/** A photo flag that is a floor sign (blood, suspected foreign material). */
export function hasFloorVisual(visualFlags: readonly string[]): boolean {
  return FLOOR_VISUAL_FLAGS.some((f) => visualFlags.includes(f))
}

export function selectReadText<TFlag extends string>(
  copy: IncidentCopy<TFlag>,
  params: {
    petName: string
    recommendation: Recommendation
    contextualFlags: TFlag[]
    visualFlags: string[]
    modelReadText: string | null
    photoUnreadable: boolean
    hasPhoto: boolean
    // The model's OWN recommendation was worth_a_call. Read only by step 1's photo-first
    // branch, and only to pick a template; the model's words stay out of it.
    modelEscalated?: boolean
  },
): string {
  const { petName, recommendation, contextualFlags, visualFlags, modelReadText, photoUnreadable, hasPhoto } = params
  // 1. Floor escalated on CONTEXT — the model's photo-only read may contradict it.
  //    With a photo finding of its own, a copy that can say so names it first (EN-0).
  if (contextualFlags.length > 0) {
    const photoFinding = hasPhoto && !photoUnreadable && (visualFlags.length > 0 || params.modelEscalated === true)
    if (photoFinding && copy.contextualWithPhotoFinding) {
      return copy.contextualWithPhotoFinding(petName, contextualFlags, visualFlags)
    }
    return copy.contextual(petName, contextualFlags)
  }
  // 2. Unreadable photo — honest failure, never reassures, never the model's words.
  if (photoUnreadable) return copy.photoUnreadable(petName)
  // 3. Escalation — the ONLY path that surfaces the model's free text (a model-
  //    raised visual flag, or the model's own worth_a_call; a present-concern read).
  //    Over a floor sign the template is stored in its place (CUL-2682): the model is told
  //    only to "calmly suggest a vet call", so its words could drop "today" or the finding,
  //    and Ask relays this sentence as written. The template names the finding, then the floor.
  if (recommendation === 'worth_a_call') {
    if (hasFloorVisual(visualFlags)) return copy.visualFlagFallback(petName, visualFlags)
    return modelReadText ?? copy.visualFlagFallback(petName, visualFlags)
  }
  // 4. monitor — a clear photo, no flag. NEVER the model's read (the reassurance-
  //    on-absence risk); a deterministic forward-looking template instead.
  if (recommendation === 'monitor') return copy.monitor(petName)
  // 5. not_enough_to_say — unclear photo, not the subject, or no photo.
  return copy.noFlag(petName, hasPhoto)
}

// ── Description selection (CUL-152 / B-179 — the SECOND owner-facing free-text field) ──
// The model emits two free-text strings: read_text (selected above) and `description`.
// read_text is gated TWICE — the descriptor's parse nulls it unless the model itself
// self-escalated, and selectReadText above only surfaces it on a non-contextual, readable
// FINAL worth_a_call. `description` is a structured column written straight from the parse,
// so it bypasses selectReadText and needs its own POST-FLOOR gate to get the same guarantee.
// This is that gate: the model's description surfaces ONLY under the same condition
// selectReadText surfaces read_text (a non-contextual, readable, final worth_a_call), else
// null. The caller passes the PARSE-gated description (already null unless the model itself
// self-escalated), so the combined guarantee matches read_text exactly: description surfaces
// iff (the model self-escalated) AND (the final read is a non-contextual, readable
// worth_a_call). Pure + exported so the never-reassure guarantee on description is
// unit-tested, not asserted by a comment. Without this second gate a model that returns
// worth_a_call on a photo it also says is not the subject (floor DOWNGRADES to
// not_enough_to_say) would surface a reassuring description on a "Not enough to say" card —
// reassurance-on-a-non-escalation, the exact Pattern-1 miss (adversarial review, this PR).
export function selectDescription(params: {
  modelDescription: string | null
  recommendation: Recommendation
  contextualFlags: string[]
  photoUnreadable: boolean
}): string | null {
  const maySurface =
    params.contextualFlags.length === 0 &&
    !params.photoUnreadable &&
    params.recommendation === 'worth_a_call'
  return maySurface ? params.modelDescription : null
}

// ── The tier (EN-3, CUL-1133; Engines v3 PR-26) ──────────────────────────────
// docs/nyx-incident-tiers-requirements.md §1. Under `engines_v3_en3` every write that sets
// `recommendation` also sets `tier`: the full write-back, the owner-edited update, the
// capped escalation and the failure path's rescue. The partial-read collapse needs no case
// of its own, because the tier is derived from the verdict AFTER the collapse. With the key
// off no write names the column, so every write is today's, byte for byte, and a tier an
// earlier flag-on run wrote stays on the row (readers take the louder column).
//
// THE MAP (tierForVerdict, lib/incidentTier.ts) is the only decision here: worth_a_call →
// call_today, monitor → logged, not_enough_to_say → not_enough_to_say. Nothing in this PR
// writes call_now. Every escalation the engine makes today is a "same as today" row of the
// spec's §7 table at call today; the louder rows (the vomit counts, lethargy, the photo
// findings) arrive with the rules that decide them (PR-28, PR-29), each with its review.
// A vomit with no photo read is not_enough_to_say in both columns, never logged: the floor
// already returns not_enough_to_say for no photo, an unreadable one and one that does not
// show the subject, and only a read photo reaches monitor.
//
// THE MODEL'S OWN ESCALATION (GAP-31, row T19) maps to call today like any other, keeps its
// words (selectReadText is unchanged), and is told apart by tierReasonOf: a call with no
// contextual and no visual flag is the model's alone. That is derivable from the row, so an
// evaluation (PR-17) counts it from the same three columns.
export const TIER_ENGINE_KEY = 'engines_v3_en3' as const

export function tieredReadFields<TFlag extends string>(
  readFields: AnalysisReadFields<TFlag>,
  tiersOn: boolean,
  minTier?: FloorTier,
): AnalysisReadFields<TFlag> {
  if (!tiersOn) return readFields
  return { ...readFields, tier: raisedTier(tierForVerdict(readFields.recommendation), readFields, minTier) }
}

// EN-4 (CUL-1134): the floor's call tier lifts a write's tier, never lowers it, and only on a
// write that is a contextual escalation. A write whose contextual flags are gone (EN-7's
// withdrawal, a partial-read collapse to not_enough_to_say) carries no floor: the floor's
// answer was a reading of the flags it added, so without them it has nothing to stand on.
export function raisedTier(
  mapped: IncidentTier,
  fields: { recommendation: Recommendation; contextual_flags: readonly string[] },
  minTier: FloorTier | undefined,
): IncidentTier {
  if (!minTier || fields.recommendation !== 'worth_a_call' || fields.contextual_flags.length === 0) return mapped
  return tierRank(minTier) > tierRank(mapped) ? minTier : mapped
}

// "May wait" beside the tier (Engines v3 PR-27e, CUL-1628; the rule is incidentMayWait.ts). A
// write that names a tier names `may_wait` too, so no write inherits an earlier read's TRUE
// (087 pairs them with no CHECK, on purpose). `verdict` null means the predicate did not run for
// this write (a capped run, a rescue): it refuses, and a stored FALSE is kept either way.
export function withMayWait<T extends { tier?: IncidentTier; may_wait?: boolean | null }>(
  fields: T,
  verdict: MayWaitVerdict | null,
  storedMayWait: unknown,
): T {
  const value = mayWaitValue(fields.tier, verdict, storedMayWait)
  return value === undefined ? fields : { ...fields, may_wait: value }
}

// The predicate's own checks first, the record's reads only when nothing else has refused: a
// write that is not a call today, or whose photo already refuses, makes no extra read.
export async function decideMayWait(
  build: (record: MayWaitRecord | null) => MayWaitInput,
  read: () => Promise<MayWaitRecord | null>,
): Promise<MayWaitVerdict> {
  const first = mayWaitVerdict(build(null))
  if (first.refusedBy.some((r) => r !== 'evidence')) return first
  return mayWaitVerdict(build(await read()))
}

export type TierReason = 'contextual' | 'visual' | 'model_only' | 'logged' | 'not_enough_to_say'

export function tierReasonOf(fields: {
  tier: IncidentTier
  contextual_flags: readonly string[]
  visual_flags: readonly string[]
}): TierReason {
  if (fields.tier === 'logged' || fields.tier === 'not_enough_to_say') return fields.tier
  if (fields.contextual_flags.length > 0) return 'contextual'
  if (fields.visual_flags.length > 0) return 'visual'
  return 'model_only'
}

// ── Write-back decision (Pattern 7 — the never-clobber guard, B-028) ──────────
// The n=1 read + flags always refresh (so the deterministic floor can
// re-escalate on worsening context); the structured CLINICAL fields are the
// owner's once edited and must survive a re-analysis untouched.

export interface AnalysisReadFields<TFlag extends string = string> {
  recommendation: Recommendation
  // EN-3's tier, beside the verdict. Present exactly when this run is under
  // `engines_v3_en3` (tieredReadFields); absent, the write is byte-for-byte today's.
  tier?: IncidentTier
  // "May wait" (087, CUL-1628), beside the tier: present exactly when `tier` is (withMayWait).
  may_wait?: boolean | null
  read_text: string | null
  visual_flags: string[]
  contextual_flags: TFlag[]
  status: string
  error: null
}

export type AnalysisWriteBack =
  | { mode: 'update'; values: Record<string, unknown> }
  | { mode: 'upsert'; values: Record<string, unknown> }

// When the owner has edited any structured field (edited_at set), refresh ONLY
// the read + flags and leave every structured field + the cached ai_raw_payload
// untouched. Otherwise (first analysis, or an un-edited row) write the full
// payload: the descriptor's structured column values + the framework-owned
// identity keys. Identity (event_id / pet_id / incident_type) is spread AFTER
// structuredValues so a descriptor bug can never override row identity; the
// read fields land last, matching the shipped vomit semantics.
//
// A NEW READ CLEARS THE OWNER'S "HIDE" (CUL-1323, PM-ruled 2026-09-27). A
// dismissal is a statement about the words the owner read, and this write puts a
// read there they have not seen. The words can repeat (the templated reads do),
// and clearing on a repeat only ever shows the owner more, so the rule does not
// ask whether they changed. Before this, `dismissed_at` belonged to the INCIDENT:
// an owner who hid a calm read and later asked for a new one (Try again, a
// replaced photo, Ask's live read) got a Worth a call rendered as "AI note
// hidden", with the escalation on the record and off the screen. It is set here,
// in the one builder every read goes through (both modes, and the capped path's
// contextual escalation), and AFTER the read fields so no caller can carry an old
// dismissal forward. It is a presentation state, not a clinical field, so the
// never-clobber guarantee below is untouched.
//
// The other writes, each pinned end to end in incident-analysis.pipeline.test.ts:
//   · the failure write (`buildFailureWrite`) records no new read and leaves the
//     hide alone, EXCEPT its rescue, which writes an escalation's words and clears
//     it for the same reason this builder does;
//   · a HOLD (`resolveReanalysisWrite`) keeps the stored escalation's words and
//     clears the hide too: it is a new read, and a hide on file may predate the client
//     that asks which words it was made on (see ReanalysisWrite).
// The sink scan in incident-analysis.test.ts fails the build on a write of read
// words that comes from none of these. The ORDER half is the client's: a Hide
// writes only over the read on screen (lib/analysisDismissal.ts), so on that client
// a read landing first is never hidden unseen. A build already on a phone hides
// unconditionally, and nothing here can refuse it; that residual, and the rows the
// old bug left hidden, are CUL-1357.
export function buildAnalysisWriteBack<TFlag extends string>(params: {
  humanEdited: boolean
  eventId: string
  petId: string
  incidentType: string
  structuredValues: Record<string, unknown>
  readFields: AnalysisReadFields<TFlag>
}): AnalysisWriteBack {
  if (params.humanEdited) {
    // ONLY the read columns (and the hide they supersede). No structured field,
    // no ai_raw_payload — that's the never-clobber guarantee, by construction.
    return { mode: 'update', values: { ...params.readFields, dismissed_at: null } }
  }
  return {
    mode: 'upsert',
    values: {
      ...params.structuredValues,
      event_id: params.eventId,
      pet_id: params.petId,
      incident_type: params.incidentType,
      ...params.readFields,
      dismissed_at: null,
    },
  }
}

// ── The stored row, as a re-analysis must read it (CUL-817, CUL-1201, CUL-532) ──

// A read that has not answered is never an empty record (the CUL-575 rule, applied
// server-side). Step 3b used to drop this error, so an unreachable table read as "no
// row" and every guard below took its permissive branch: an owner's edits upserted
// over, a completed read capped over. Throwing lands in the catch, which re-reads and
// fails closed on its own (CUL-812), and it throws before the gate, so no usage unit
// is spent on a run that could not have written safely.
export function existingRowOrThrow<T>(
  result: { data: T | null; error: { message: string } | null },
): T | null {
  if (result.error) throw new Error(`Existing analysis read failed: ${result.error.message}`)
  return result.data ?? null
}

// The stored row as the pipeline selects it (readStoredRow): the typed columns every
// decision reads, plus the descriptor's red-flag columns by name.
export type StoredRow = Record<string, unknown> & {
  pet_id?: string | null
  updated_at?: string | null
  edited_at?: string | null
  status?: string | null
  recommendation?: string | null
  tier?: string | null
}

// What a re-analysis learns about the row already on file: every field a write
// decision below switches on, and nothing else.
export interface StoredAnalysis {
  recommendation: string | null
  // EN-3's tier (079). NULL on every row written before PR-26 or with the key off; the
  // guards below read the louder of it and `recommendation`, so NULL never protects less
  // than today.
  tier: string | null
  status: string | null
  // edited_at is set: the owner has corrected a structured field (Pattern 7).
  edited: boolean
  // The red flags the stored structured columns assert now: the owner's word once
  // edited. The descriptor's present-only derivation (Pattern 9), never the cached
  // visual_flags, which an owner edit deliberately leaves stale.
  presentFlags: string[]
  // dismissed_at is set: the owner's hide is on the row (CUL-1323). A hold clears it.
  hidden: boolean
  // `error` is set: an earlier run failed over this row and the error-only write noted it
  // (buildFailureWrite). The record reads it as "the latest read hit a problem" beside a
  // held call (CUL-819), so a hold, which is a run that finished, clears it (CUL-1509).
  errored: boolean
  // The stored "may wait" (087), as read. Only FALSE matters to a writer: it is the incident's
  // own photo evidence and is never written over (incidentMayWait.ts, mayWaitValue).
  mayWait: boolean | null
}

export function snapshotStoredAnalysis<TAnalysis extends IncidentAnalysisBase, TFlag extends string>(
  descriptor: Pick<IncidentDescriptor<TAnalysis, TFlag>, 'presentFlagsFromStructured'>,
  row: Record<string, unknown> | null,
): StoredAnalysis | null {
  if (!row) return null
  return {
    recommendation: typeof row.recommendation === 'string' ? row.recommendation : null,
    tier: typeof row.tier === 'string' ? row.tier : null,
    status: typeof row.status === 'string' ? row.status : null,
    edited: !!row.edited_at,
    presentFlags: descriptor.presentFlagsFromStructured(row),
    hidden: !!row.dismissed_at,
    errored: !!row.error,
    mayWait: typeof row.may_wait === 'boolean' ? row.may_wait : null,
  }
}

// A hold keeps the stored verdict, read text, flags and structured columns exactly as
// they are. The one thing it may write is the STATUS, when the stored row is not a
// finished read (a CUL-812 or CUL-815 rescue left it 'failed'): this run did finish,
// so the row takes this run's status ('completed', or 'uncertain' for a read that
// could not say) and drops the stale error. Left 'failed', the row would disable Edit,
// and Ask's A8 would re-run a live read, and spend a unit, on every question about it.
//
// It drops the stale error on a FINISHED row too (CUL-1509). A run that failed over a call
// writes the error only and leaves status 'completed' (buildFailureWrite), and the record
// says "The latest read hit a problem. This call stands." (CUL-819). A later run that
// finishes calmer is held; without this, `error` outlived it and the line stood over a read
// that finished. The error clears and nothing else moves: the words, the flags and the
// status are the call's. Only a run that read every photo clears it (`readComplete`): a
// photo it could not open, or a partial read it collapsed, is a read that hit a problem
// too, so the error stands and so does the line, even as a failed row settles its status.
//
// And it clears the owner's hide (CUL-1323): a hold is a new read, and the ruling is
// that every new read clears it. "Those are the words the owner hid" is true only of a
// hide made through the compare-and-set client (lib/analysisDismissal.ts). Builds
// already on phones send an unconditional Hide, so a stale screen can hide a Worth a
// call that landed unseen, and rows the pre-CUL-1323 bug left hidden are on file now.
// Kept, that hide would stand over the escalation across every calmer read after it
// (adversarial round 2). Cleared, the escalation shows, and the owner can hide it again.
// This repairs such a row only when another read runs, and a hidden row offers no
// Re-run, so it is a mitigation, not the fix: CUL-1357 carries the server-side one.
export type ReanalysisWrite =
  | AnalysisWriteBack
  | { mode: 'hold'; values: { status?: string; error?: null; dismissed_at?: null; may_wait?: boolean | null } | null }

// The step-9 write decision. Two rules on top of Pattern 7's never-clobber:
//
// 1. NEVER LOWER A STORED ESCALATION (CUL-1201 part 2, ruled 2026-09-26). A second
//    run of one incident that sees less is absence, and absence is not wellness. The
//    escalation stands across re-reads and photo swaps, contextual ones included:
//    both descriptors count their context windows back from Date.now() (CUL-131), so
//    a context that lapsed because a day passed cannot be told from one the owner
//    corrected by deleting a duplicate. An escalation replacing an escalation is not a
//    lowering and writes as before.
//
//    There is deliberately NO owner-correction exception here yet. The obvious one
//    ("an edited row whose red-flag columns the owner cleared") was built and broken
//    by the adversarial pass: ai_raw_payload is frozen at the read the owner edited
//    (Pattern 7), so it cannot say whether the STORED verdict came from that read or
//    from a later re-escalation the owner never saw (owner clears a false flag on
//    photo 1, photo 2 re-escalates on real blood, photo 3 reads clean: the exception
//    fired and lowered photo 2's escalation). An owner-lowers path needs a read-time
//    stamp to compare edited_at against (CUL-1201 part 1, PR-10) or an explicit
//    owner act on the verdict itself (CUL-1107 / CUL-409). Until then the verdict
//    errs loud; Home and the vet report already honour the owner's cleared field,
//    because they derive from the structured columns (Pattern 9).
//
// 2. A STORED RED FLAG CARRIES; A STORED ABSENCE DOES NOT (CUL-532). When the stored
//    structured columns assert a red flag this run's columns don't, the write refreshes
//    the read fields only, so a re-read that could not see (a fully unreadable photo, a
//    collapsed partial read) or saw less no longer nulls "fresh red blood" off the
//    record Home and the vet report derive from. The issue's literal fix (preserve on
//    any prior real analysis) was rejected: it would also stop a replaced photo's NEW
//    findings reaching Home and the report on every row (CUL-1110's defect, widened),
//    and keep a stale "Blood: none visible" under a read that saw nothing.
//
// Known residual, owned by CUL-1110: a run that re-asserts none of a stored flag but
// finds a different one keeps the stored columns, so the new finding reaches the card
// (the verdict and read escalate) but not the structured fields. The per-field union
// needs per-field provenance for ai_raw_payload, which is CUL-1110's design.
// Does the stored row hold over this run's read? Rule 1 above, in ranks (lib/incidentTier.ts):
// a stored escalation holds over a calmer VERDICT. "Stored escalation" is the louder of the
// row's two columns, so with no tier on the row (every pre-PR-26 row, every flag-off row) it is
// exactly today's test, the CUL-1277 allowlist included. A tier written under the key keeps
// protecting after a rollback, and after a client lowered `recommendation` beside it
// (CUL-1321's M1): the tier is frozen to clients (079), the verdict is not.
//
// An escalation over an escalation is never held, whatever the tiers: the new run may carry
// a finding the stored one lacks (fresh blood on a re-read), and a hold would keep it off the
// structured columns Home and the vet report derive from (adversarial F3 on this PR). Its
// TIER cannot step down instead: keepLouderTier below.
export function holdsOver(
  stored: Pick<StoredAnalysis, 'recommendation' | 'tier'>,
  next: Pick<AnalysisReadFields, 'recommendation'>,
): boolean {
  return effectiveTierRank(stored) !== TIER_RANK.quiet && !isEscalationVerdict(next.recommendation)
}

// Never-lower on the call tiers (spec §1; the PR-04b note on CUL-1133): a tiered call written
// over a louder stored call carries the stored tier, so a call now is never replaced by a call
// today while the new run's findings and words still land. Only a known stored tier is kept:
// a verdict alone never mints a tier. The quiet tiers are not touched, so logged ↔
// not_enough_to_say stays free (B-203, CUL-812), and flag-off (no tier on the write) is today.
// The louder stored tier is never a call today here (it outranks the write's), so the write's
// "may wait" goes with it: a call now never carries leave to wait (CUL-1628).
export function keepLouderTier<TFlag extends string>(
  stored: (Pick<StoredAnalysis, 'tier'> & { mayWait?: boolean | null }) | null,
  readFields: AnalysisReadFields<TFlag>,
): AnalysisReadFields<TFlag> {
  if (!stored || readFields.tier === undefined || !isIncidentTier(stored.tier)) return readFields
  const storedRank = tierRank(stored.tier)
  if (storedRank === TIER_RANK.quiet || storedRank <= tierRank(readFields.tier)) return readFields
  return withMayWait({ ...readFields, tier: stored.tier }, null, stored.mayWait)
}

export function resolveReanalysisWrite<TFlag extends string>(params: {
  stored: StoredAnalysis | null
  eventId: string
  petId: string
  incidentType: string
  structuredValues: Record<string, unknown>
  nextPresentFlags: string[]
  readFields: AnalysisReadFields<TFlag>
  // EN-4's floor-only write (CUL-1134): it read no photo, so it has no structured values of
  // its own and writes the read columns alone, whatever the row. Absent, today's decision.
  readFieldsOnly?: boolean
  // This run read every photo on the event (none unreadable, no partial-read collapse), or
  // the event has none. Only such a run may clear an earlier failure's `error` under a
  // hold: an unreadable or half-read photo is itself a read that hit a problem, and the
  // record's CUL-819 line must keep saying so (adversarial pass on CUL-1509). Required, no
  // default: a default here would decide what the line says for the caller (C-37).
  readComplete: boolean
  // What a HOLD writes to a stored TRUE (CUL-1628): a hold keeps the stored call's words, never
  // its leave to wait, because this calmer run may be the one that saw what refutes it (a pink
  // photo over a lapsed record call: adversarial pass, finding 3). FALSE when this run's own photo
  // refuses the wait, else NULL. Ignored unless the stored value is TRUE. Required (C-37).
  holdLowersMayWaitTo: boolean | null
}): ReanalysisWrite {
  const { stored, readFields } = params
  if (stored && holdsOver(stored, readFields)) {
    const settle = stored.status !== 'completed' && stored.status !== 'uncertain'
    const clearError = params.readComplete && (settle || stored.errored)
    const lowerMayWait = stored.mayWait === true
    if (!settle && !clearError && !stored.hidden && !lowerMayWait) return { mode: 'hold', values: null }
    return {
      mode: 'hold',
      values: {
        ...(settle ? { status: readFields.status } : {}),
        ...(clearError ? { error: null } : {}),
        ...(stored.hidden ? { dismissed_at: null } : {}),
        ...(lowerMayWait ? { may_wait: params.holdLowersMayWaitTo } : {}),
      },
    }
  }
  const readFieldsKept = keepLouderTier(stored, readFields)
  const dropsStoredFlag = !!stored &&
    stored.presentFlags.some((flag) => !params.nextPresentFlags.includes(flag))
  return buildAnalysisWriteBack({
    humanEdited: (params.readFieldsOnly === true && stored !== null) || (stored?.edited ?? false) || dropsStoredFlag,
    eventId: params.eventId,
    petId: params.petId,
    incidentType: params.incidentType,
    structuredValues: params.structuredValues,
    readFields: readFieldsKept,
  })
}

// ── Whose row is it (CUL-1203) ────────────────────────────────────────────────
//
// The analysis row is looked up by event_id, and before CUL-1203 nothing tied a
// row's event_id to its pet_id: RLS checked only that the pet was the writer's,
// and the events(id) FK is checked without RLS. So any signed-in account holding
// another account's event id could plant a row {victim's event, own pet,
// edited_at}, and the humanEdited branch's update — keyed on event_id alone —
// wrote the victim pet's read (its name in read_text) into the attacker's row.
// Migration 074 makes that row unwritable (same-pet on insert, both columns
// frozen on update, no client INSERT). This half makes the write-back unable to
// reach a row that is not the event's, whatever the database lets in:
//
//   · analysisRowMatchesEvent — the row read at step 3b must carry the EVENT's
//     pet. A row that does not is refused before any write, the usage counter
//     included. 074 makes such a row unmakeable and its apply refuses if one
//     already exists, so the one live source is an event moved between an
//     owner's own pets by hand (CUL-882). For a row mismatched at rest this is
//     the fix, not a tripwire: without it a re-read's upsert or an unkeyed
//     update would still write into that row.
//   · updateAnalysisRow — every UPDATE keys on event_id AND the event's pet_id.
//     Adding a filter that can match nothing turns a wrong row into a silent
//     no-op, so the zero-row case is an error here (C-39: a write that matches
//     nothing is said, never swallowed).
//
// The upserts need neither: they already carry the event's pet_id as a value,
// and 074 refuses the conflict update that would move a row's pet_id.

// Fails CLOSED: a row whose pet_id did not come back (a select that forgot the
// column) is treated as another pet's, never as a match.
export function analysisRowMatchesEvent(
  existing: { pet_id?: string | null } | null,
  eventPetId: string,
): boolean {
  if (!existing) return true
  return existing.pet_id === eventPetId
}

// ── The row a write decided on (CUL-2773) ─────────────────────────────────────
//
// Every write decision here is made on a row read some awaits earlier, and an owner's
// edit (or a sibling run) can commit in between. Before CUL-2773 the full write was an
// unconditional upsert, so a read that landed second wrote its own observations over
// the owner's and left `edited_at` standing: the AI's values, marked owner-reviewed.
//
// `updated_at` is the version. Since migration 075 it strictly increases on every
// UPDATE of this table, the owner's included, so "the row still carries the updated_at
// I read" is exactly "nothing has written since I decided". A write that decided over a
// row is an UPDATE filtered on it; a write that decided over NO row is insert-only. A
// write that matches nothing is a MISS, never an error and never a success: the caller
// re-reads, decides again over what is there now, and writes under the new version.
//
// null = no row was there when the write was decided.
export type RowVersion = { updatedAt: string } | null

// Fails CLOSED: a row whose updated_at did not come back (a select that forgot the
// column) has no version to hold, and writing over it unconditionally is the bug.
export function rowVersionOf(row: { updated_at?: unknown } | null): RowVersion {
  if (!row) return null
  if (typeof row.updated_at !== 'string' || row.updated_at.length === 0) {
    throw new Error('Stored analysis row carries no updated_at to write against')
  }
  return { updatedAt: row.updated_at }
}

// How many times one run re-decides over a row that keeps moving before it gives up and
// fails (the catch then writes no structured column and keeps a stored escalation).
export const WRITE_ATTEMPTS = 3

export type WriteOutcome = { error: string | null; missed: boolean }

// `ifUpdatedAt` is required, never defaulted (C-37): a string writes only over that
// version of the row and reports a zero-row match as `missed`; null writes whatever is
// there, and is said at the call site by a write that carries no decision about the
// row's contents (the error-only failure note).
export async function updateAnalysisRow(
  client: SupabaseClient,
  key: { eventId: string; petId: string },
  values: Record<string, unknown>,
  ifUpdatedAt: string | null,
): Promise<WriteOutcome> {
  const keyed = client
    .from('event_ai_analysis')
    .update(values)
    .eq('event_id', key.eventId)
    .eq('pet_id', key.petId)
  const { data, error } = await (ifUpdatedAt === null ? keyed : keyed.eq('updated_at', ifUpdatedAt)).select('id')
  if (error) return { error: error.message, missed: false }
  if (!data || data.length === 0) {
    if (ifUpdatedAt !== null) return { error: null, missed: true }
    return { error: 'no event_ai_analysis row for this event and pet', missed: false }
  }
  return { error: null, missed: false }
}

// The one place an AnalysisWriteBack reaches the table, both modes. Two other
// writes keep their own shapes — the cap / disabled state upsert and the
// failure write — and each carries the event's pet_id as a value (the upsert)
// or goes through updateAnalysisRow (the error-only update).
//
// And the one place a builder's words meet their stamps (Engines v3 PR-11a): every
// write-back carries read words, so every one is stamped here, after the builder has
// decided the values (engineStamps.ts owns which stamps a write carries). `stamps` is
// required and nullable, never defaulted (C-37): only a test that is not about stamps
// passes null, and it has to say so.
//
// `decidedOn` is the version of the row the builder decided over (CUL-2773, above),
// required for the same reason. Over a row, both modes are an UPDATE held to that
// version: the full write sends the same columns the old upsert's conflict arm did. Over
// no row, the full write is insert-only, so a row that appeared meanwhile is never
// written over. `missed` means nothing was written and the caller must decide again.
export async function applyAnalysisWriteBack(
  client: SupabaseClient,
  key: { eventId: string; petId: string },
  unstamped: AnalysisWriteBack,
  stamps: IncidentStamps | null,
  decidedOn: RowVersion,
): Promise<WriteOutcome> {
  const writeBack = stamps ? stampIncidentWrite(unstamped, stamps) : unstamped
  if (decidedOn !== null) return updateAnalysisRow(client, key, writeBack.values, decidedOn.updatedAt)
  // A read-fields-only write was decided over a row; with none on file there is nothing
  // for it to update, and an insert of read fields alone is not a row.
  if (writeBack.mode === 'update') return { error: null, missed: true }
  const { data, error } = await client
    .from('event_ai_analysis')
    .upsert(writeBack.values, { onConflict: 'event_id', ignoreDuplicates: true })
    .select('id')
  if (error) return { error: error.message, missed: false }
  return { error: null, missed: !data || data.length === 0 }
}

// The catch's two writes that decide over the row's contents (CUL-2805): the plain failed
// state and the rescue. Each was decided over the catch's own re-read, so each is held to
// that read's version, as every write-back is (CUL-2773): over a row, an UPDATE matching
// that updated_at only; over no row, insert-only. A miss writes nothing: the
// row moved after the catch looked. The caller re-decides a missed rescue (the row may have
// moved without escalating) and treats a missed plain failed state as final (a newer read
// stands over "couldn't finish").
// The error-only note is not routed here: it decides nothing about the row's contents.
//
// THE LAST TRY (CUL-2808, CUL-2811). A row whose version keeps moving must not cost the
// escalation this run computed, so after WRITE_ATTEMPTS held misses the rescue stops asking
// "is this the version I read" and asks the one thing a rescue needs to be true: THE ROW'S
// CALL IS QUIETER THAN MINE. It is an UPDATE matching only a verdict AND a tier that each
// rank below the rescue's, so the database answers at the moment of the write and there is
// no read-to-write gap for a sibling's call now to land in (before CUL-2808 it was an
// unconditional upsert, and one did: it came back as this run's call today). A miss means
// the row holds a call as loud as this one or louder, or its leave to wait moved; the caller
// reads again, and over such a call that is the error-only note, unless this run found a new reason (CUL-3210).
// The caller names the rank: one above the row the write was decided over, which the rescue
// outranks. So a rescue shaped for a quiet row asks today's question (no call on the row).
// Before CUL-2811 the question was "the row holds no call", which a call now asked of a
// stored call today and was refused: the louder call fell to the note.
// `raiseOnly`: the write was decided over a stored call, so it names the call alone
// (raiseOnlyValues). Required: which shape lands is a safety decision (C-37).
//
// CONTENT IT ASSUMED (CUL-3109). Over a quiet row the rescue also carries a status and flags,
// decided over the row the catch read: 'failed' because no read of these photos had finished,
// the flags copied from the read that had. A sibling's calm read completing in the gap makes
// both untrue, and a write held to rank alone marked that read failed (it left the vet report)
// or wrote older flags over its cached red flag. So the write goes in two parts:
//   1. the call and its words (raiseOnlyValues + CALL_WORDS_COLUMNS), held to rank and leave to
//      wait exactly as before. Whether the call lands is decided by this write alone, so the
//      content hold never costs it (CUL-2815's pass 1 dropped the call on one more miss reason;
//      a hold placed after the call cannot).
//   2. only if 1 landed: the status, flags and stamps, held to the content they assumed (the
//      status and photo set stamp read, for a 'failed'; the visual_flags read) and to the call 1
//      just wrote. A miss here writes nothing and is not a miss of the rescue: the row keeps the
//      sibling's finished read and its flags, under the call.
// A residual, stated: when 2 misses, 1's words were decided over the flags the catch read, and
// stand beside the sibling's (they can leave its flag unnamed); the call itself is never quieter.
export type QuieterOnly = {
  quieterThan: TierRank
  mayWait: boolean | null
  raiseOnly: boolean
  // What the row held when the write was decided (heldContentOf). Required (C-37).
  held: HeldContent
}

// The content a content-held write over a quiet row assumed (CUL-3109): the row's status, photo set stamp
// and visual_flags (NOT NULL DEFAULT '{}') when the write was decided over it.
// `readKey` is the read's own photo set key in its payload, which completedReadIsCurrentFor trusts
// before the stamp, as PostgREST's `->>` reads it (absent and JSON null are both NULL): a
// sibling's current read can leave the stamp where it was and move only this (adversarial pass 2).
export type HeldContent = { status: string | null; photoSetKey: string | null; readKey: string | null; visualFlags: readonly string[] }
export const READ_KEY_COLUMN = `ai_raw_payload->>${READ_PHOTO_SET_KEY}`
export function heldContentOf(row: Record<string, unknown> | null): HeldContent {
  const flags = row?.visual_flags
  const payload = row?.ai_raw_payload
  const readKey = payload && typeof payload === 'object' ? (payload as Record<string, unknown>)[READ_PHOTO_SET_KEY] : null
  return {
    status: typeof row?.status === 'string' ? row.status : null,
    photoSetKey: typeof row?.photo_set_key === 'string' ? row.photo_set_key : null,
    readKey: typeof readKey === 'string' ? readKey : null,
    visualFlags: Array.isArray(flags) ? flags.filter((f): f is string => typeof f === 'string') : [],
  }
}

// A Postgres text[] literal for a PostgREST `eq` filter, every element quoted.
export function pgTextArrayLiteral(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/["\\]/g, '\\$&')}"`).join(',')}}`
}

// Every verdict a writer of this build can store (lib/incidentTier.ts, verdictForTier), in
// the order the filters name them. Pinned by the suite against the shared ranks.
export const KNOWN_VERDICTS = [...QUIET_VERDICTS, 'worth_a_call'] as const

// PostgREST `or` filters for "this row's call ranks below `rank`", one per column, read off
// the shared rank functions rather than a second list (C-34). Each is an ALLOWLIST: a value
// this build does not know is on neither, so a row holding one is never written over (it
// ranks as call now, lib/incidentTier.ts). NULL is named on its own in each: `in` never
// matches NULL, and a row with no verdict or no tier is quiet.
export function quieterRowFilters(rank: TierRank): readonly [string, string] {
  const verdicts = KNOWN_VERDICTS.filter((v) => verdictRank(v) < rank)
  const tiers = INCIDENT_TIERS.filter((t) => tierRank(t) < rank)
  return [
    `recommendation.is.null,recommendation.in.(${verdicts.join(',')})`,
    `tier.is.null,tier.in.(${tiers.join(',')})`,
  ]
}

// The last try over a stored CALL raises the call and writes nothing else (CUL-2811). The
// rescue's flags and words over a call were copied from the row the catch read
// (rescueOverStoredCall), and the content-held write is held to that row's RANK, not its
// version: a sibling's call today with another finding, or an owner's edit, can land in the
// gap, and the copied flags and words would be written over it. So this write names only
// what is true over every version of a quieter row: the louder call, no leave to wait, the
// hide cleared (a louder call the owner has not seen), and the error where the rescue notes
// one. The row keeps its own flags and words until the next read.
const RAISE_ONLY_COLUMNS = ['recommendation', 'tier', 'may_wait', 'dismissed_at', 'error'] as const
// The words the call carries in the first part of the write over a quiet row (CUL-3109): a calm read's words
// left under a raised call would contradict it. Its contextual flags are the record's, true of
// every version of the row; its visual flags and status are not, and stay off.
const CALL_WORDS_COLUMNS = ['read_text', 'contextual_flags'] as const
export function raiseOnlyValues(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(RAISE_ONLY_COLUMNS.filter((c) => c in values).map((c) => [c, values[c]]))
}

export async function applyFailureWrite(
  client: SupabaseClient,
  key: { eventId: string; petId: string },
  write: { mode: 'upsert' | 'rescue'; values: Record<string, unknown> },
  decidedOn: RowVersion | QuieterOnly,
): Promise<WriteOutcome> {
  if (decidedOn !== null && 'quieterThan' in decidedOn) {
    // Nothing ranks below quiet, so a write that claims no call lands over nothing. A rescue
    // is always a call (buildRescueRead); this is the closed answer if one ever is not.
    if (decidedOn.quieterThan === TIER_RANK.quiet) return { error: null, missed: true }
    const [quieterVerdict, quieterTier] = quieterRowFilters(decidedOn.quieterThan)
    const { event_id: _e, pet_id: _p, ...decided } = write.values
    // Held to rank and leave to wait: the hold every content-held write carries.
    const quieter = (values: Record<string, unknown>) => {
      const quiet = client
        .from('event_ai_analysis')
        .update(values)
        .eq('event_id', key.eventId)
        .eq('pet_id', key.petId)
        .or(quieterVerdict)
        .or(quieterTier)
      // The rescue's may_wait was worked out from the stored one (a stored FALSE is the photo's
      // own evidence and is kept), so a write that names it lands only over the value it read.
      return !('may_wait' in values)
        ? quiet
        : decidedOn.mayWait === null ? quiet.is('may_wait', null) : quiet.eq('may_wait', decidedOn.mayWait)
    }
    const sent = async (query: ReturnType<typeof quieter>): Promise<WriteOutcome> => {
      const { data, error } = await query.select('id')
      if (error) return { error: error.message, missed: false }
      return { error: null, missed: !data || data.length === 0 }
    }
    // Over a stored call the write names the call alone (raiseOnlyValues): no status, no flags,
    // so nothing for a sibling's read to be written over.
    if (decidedOn.raiseOnly) return sent(quieter(raiseOnlyValues(decided)))
    // Over a quiet row, in two parts (CUL-3109, on QuieterOnly). 1: the call and its words.
    const callOnly: Record<string, unknown> = { ...raiseOnlyValues(decided) }
    for (const c of CALL_WORDS_COLUMNS) if (c in decided) callOnly[c] = decided[c]
    const call = await sent(quieter(callOnly))
    if (call.missed || call.error) return call
    // 2: the rest, held to the content it assumed and to the call 1 wrote. Best-effort: its miss
    // or error leaves the row as the sibling's read left it, under the call, and is not reported.
    const rest = Object.fromEntries(Object.entries(decided).filter(([c]) => !(c in callOnly)))
    if (Object.keys(rest).length === 0) return call
    const { held: read } = decidedOn
    let content = client
      .from('event_ai_analysis')
      .update(rest)
      .eq('event_id', key.eventId)
      .eq('pet_id', key.petId)
      .eq('recommendation', decided.recommendation as string)
    if ('tier' in decided) content = content.eq('tier', decided.tier as string)
    if (decided.status === 'failed') {
      // Decided over a row with no finished read OF THESE PHOTOS: a sibling's finished read moves
      // the status, or (over a read of a photo since replaced, or a partial one) the photo set
      // stamp or the read's own key, whichever completedReadIsCurrentFor decided on.
      content = read.status === null ? content.is('status', null) : content.eq('status', read.status)
      content = read.photoSetKey === null ? content.is('photo_set_key', null) : content.eq('photo_set_key', read.photoSetKey)
      content = read.readKey === null ? content.is(READ_KEY_COLUMN, null) : content.eq(READ_KEY_COLUMN, read.readKey)
    }
    if ('visual_flags' in decided) content = content.eq('visual_flags', pgTextArrayLiteral(read.visualFlags))
    const { error: contentError } = await content.select('id')
    if (contentError) console.warn(`the rescue's status and flags were not written: ${contentError.message} (CUL-3109)`)
    return call
  }
  if (decidedOn !== null) {
    // The key columns are the filter, not values: pet_id is frozen on update (migration 074).
    // incident_type stays, so the row is re-synced to the event's type as the upsert did.
    const { event_id: _e, pet_id: _p, ...values } = write.values
    return updateAnalysisRow(client, key, values, decidedOn.updatedAt)
  }
  const { data, error } = await client
    .from('event_ai_analysis')
    .upsert(write.values, { onConflict: 'event_id', ignoreDuplicates: true })
    .select('id')
  if (error) return { error: error.message, missed: false }
  return { error: null, missed: !data || data.length === 0 }
}

// ── The presence write (CUL-2808) ─────────────────────────────────────────────
//
// A run that read the photo and then failed to write keeps its call and its words (the
// rescue), and before CUL-2808 kept nothing else: the rescue carries read fields only, so
// `visual_flags: ['blood']` landed beside a blood column still saying what the older read
// said. Home, Ask and the vet report derive presence from the columns (Pattern 9), so the
// report said no blood beside a call raised for blood. And when the row already held a call
// for another reason the catch wrote the error note alone, and the finding reached nothing.
//
// So the catch also writes the red-flag columns THIS RUN'S PHOTO READ FOUND PRESENT, and
// only those:
//   · presence only. Never an absence, never ai_raw_payload, and no column but a present
//     red flag and the columns that describe it (the descriptor's redFlagCompanions: which
//     blood, what object), which go with it at THIS run's value, null included, so the
//     finding never stands beside an older read's words for something else: an owner's later edit is still diffed against the last finished
//     read's payload. The one reader that can quiet anything on that diff quiets a flag only
//     when the owner's column reads NONE (lib/incidentAskWords.ts), and this never writes one.
//   · only where `edited_at` is null, checked by the database in the UPDATE itself. Once
//     edited the columns are the owner's (Pattern 7), exactly as a finished read treats them;
//     a new photo's findings reaching an edited row is CUL-1110's design.
//   · held to no version. "This photo showed blood" is true over every version of an
//     unedited row, so there is nothing to re-decide and no retry to run out of.
//   · only where the row does not already hold that finding, checked in the UPDATE too. A
//     stored finding keeps its own kind and its own description (dark, tarry blood is not
//     rewritten as "blood, kind unread" by a failed read that saw less), which is what a
//     finished read does when it would otherwise take a stored flag off (resolveReanalysisWrite).
//     So each present column is its own statement, with its own filter.
//   · and the owner's hide goes (CUL-1323: every new read clears it). This puts a finding
//     on the record the owner has not seen, and the failure write beside it may have
//     written no words (the error-only note keeps a hide), so the clear is this write's own.
//
// The brand is the wiring: only presentRedFlagColumns can make the value this write takes,
// so nothing but a present-only pick of red-flag columns can reach it.
declare const PRESENT_ONLY: unique symbol
export interface PresentRedFlagWrite {
  // The red-flag column, and every value of it that reads as present.
  column: string
  presentValues: readonly string[]
  // The column and the columns that describe it, at this run's values.
  values: Record<string, unknown>
}
export type PresentRedFlagColumns = readonly PresentRedFlagWrite[] & { readonly [PRESENT_ONLY]: true }

export function presentRedFlagColumns<TAnalysis extends IncidentAnalysisBase, TFlag extends string>(
  descriptor: Pick<IncidentDescriptor<TAnalysis, TFlag>, 'redFlagColumns' | 'presentFlagsFromStructured' | 'redFlagCompanions' | 'redFlagPresentValues'>,
  runColumns: Record<string, unknown> | null,
): PresentRedFlagColumns {
  const present: PresentRedFlagWrite[] = []
  for (const column of runColumns ? descriptor.redFlagColumns : []) {
    // One column at a time through the descriptor's own present-only read, so "present" here
    // can never drift from what Home and the report will read off the column.
    if (descriptor.presentFlagsFromStructured({ [column]: runColumns?.[column] }).length === 0) continue
    const values: Record<string, unknown> = { [column]: runColumns?.[column] }
    for (const companion of descriptor.redFlagCompanions?.[column] ?? []) {
      values[companion] = runColumns?.[companion] ?? null
    }
    present.push({ column, presentValues: descriptor.redFlagPresentValues[column] ?? [], values })
  }
  return present as unknown as PresentRedFlagColumns
}

// `landed` false with no error: the row is the owner's (edited), already holds every finding
// this run has, or there is none.
export async function writePresentRedFlags(
  client: SupabaseClient,
  key: { eventId: string; petId: string },
  presentColumns: PresentRedFlagColumns,
): Promise<{ error: string | null; landed: boolean }> {
  let landed = false
  for (const write of presentColumns) {
    const unedited = client
      .from('event_ai_analysis')
      .update({ ...write.values, dismissed_at: null })
      .eq('event_id', key.eventId)
      .eq('pet_id', key.petId)
      .is('edited_at', null)
    // NULL is named on its own: `not.in` never matches it. With no present values listed (a
    // descriptor that left the column out) the finding is written wherever the row is
    // unedited, which errs toward saying it.
    const { data, error } = await (write.presentValues.length === 0
      ? unedited
      : unedited.or(`${write.column}.is.null,${write.column}.not.in.(${write.presentValues.join(',')})`)
    ).select('id')
    if (error) return { error: error.message, landed }
    if (data && data.length > 0) landed = true
  }
  return { error: null, landed }
}

// ── The failure write (CUL-812 / CUL-539) ────────────────────────────────────
//
// THE RULE, stated once: an ESCALATION already in the record survives a failed
// re-analysis. A benign or uncertain read does not.
//
// The outer catch's best-effort failure write exists so the detail screen can
// offer a retry CTA. It upserts on event_id, so before this guard it overwrote
// whatever was already there — including a `worth_a_call` a previous read had
// earned. The client renders `status === 'failed'` ahead of the recommendation,
// so the owner then saw "Couldn't finish reading this one." where an escalation
// belonged: to them, that reads as NOTHING WAS FOUND. On a never-reassure
// surface that is the one failure mode the whole module is built to prevent.
//
// WHY THE ASYMMETRY, and not the blanket `existingRealAnalysis || humanEdited`
// guard the rest of the function uses. One of the ways a second analysis is
// reached is a PHOTO REPLACEMENT. Preserving a benign prior read across a failed
// re-read would leave a `monitor` — "keep an eye out" — standing in for a read of
// a photo it never saw. That is reassurance-on-absence dressed as a completed
// read, which is exactly the n=1 invariant (escalate on presence, never reassure
// on absence). So presence is preserved and absence is not: an escalation is a
// fact the record already holds, a benign verdict is a claim about a photo we may
// no longer be looking at. Falling to `failed` + retry is the honest outcome there
// and is what shipped before this guard.
//
// `humanEdited` deliberately does NOT widen this. The failure write touches only
// status + error, never a structured column, so an owner's edits are never lost —
// only hidden behind the retry frame until the read succeeds. Widening on
// edited_at would re-admit the stale-benign-read hazard above for no data gain.
//
// The client half of this rule is `escalationSurvivesFailure` in
// lib/incidentReadState.ts — defence in depth, and the half that can repair rows
// already flipped. The two must move together, and since CUL-1277 they cannot drift:
// both ask `isEscalationVerdict` (lib/incidentVerdict.ts), so ANY verdict off the quiet
// list survives, not only the literal. A row holding a verdict a later rule wrote
// (EN-3's `call_now`, then a flag rollback to this code) is an escalation the record
// already earned; this function must not flip it to 'failed' because it cannot name it.

export type FailureWrite =
  | { mode: 'upsert'; values: Record<string, unknown> }
  | { mode: 'rescue'; values: Record<string, unknown> }
  | { mode: 'error-only'; values: { error: string; may_wait?: boolean | null } }
  | { mode: 'skip' }

// ── The rescue (CUL-815) — an escalation THIS run computed survives the run failing ──
//
// CUL-812 protects an escalation already IN the record. This is the other half: an
// escalation the failing run had already worked out and never wrote. Step 3 computes
// the contextual flags from the record alone, before the photo is fetched, precisely so
// they survive a capped or flagged-off read (§5.4); a storage error, a 529 from the
// model or a failed write-back used to throw them away with the rest of the run, and
// the owner saw "Couldn't finish reading this one" where a warning belonged
// (clinical-guardrails Pattern 5: the failure path runs the contextual floor anyway).
//
// The rescue carries the READ fields only (never a structured column), so it cannot
// null a prior finding or an owner's edit. Over a row with no finished read its status is
// 'failed' because that is true: the photo read did not finish. Over a finished read the
// status stands and the error is noted (CUL-2811, CUL-2815; holdsFinishedRead). The client
// already renders a failed row carrying an escalation as the escalation
// (`escalationSurvivesFailure`), and CUL-819's disclosure reads the error beside a call.
export interface RescueRead<TFlag extends string = string> {
  recommendation: Recommendation
  // Present exactly when the run was under the tier key (withRescueTier); the rescue then
  // writes it beside the verdict like every other write of words.
  tier?: IncidentTier
  read_text: string
  visual_flags: string[]
  contextual_flags: TFlag[]
  // The LIVE read's own call: the model said worth_a_call on a photo it says shows the subject
  // (CUL-3110). Set only where this run read the photo; never a column (buildFailureWrite sends
  // named fields). rescueOverStoredCall reads it so a rebuild over a stored call keeps the
  // photo's call leading instead of asking the stored row, which cannot know it.
  modelEscalated?: boolean
}

// The escalation the catch should keep, or null. `computed` is the run's own post-floor
// read when it got that far (a visual escalation whose write-back then failed is the
// CUL-815 variant); otherwise the contextual flags alone decide, read through the same
// selectReadText as the cap branch, so the words are the ones a capped run would show.
// A computed read that did not escalate is never rescued: absence is not carried.
export function buildRescueRead<TFlag extends string>(
  copy: IncidentCopy<TFlag>,
  params: {
    computed: RescueRead<TFlag> | null
    contextualFlags: TFlag[]
    petName: string
    hasPhoto: boolean
  },
): RescueRead<TFlag> | null {
  if (params.computed && isEscalationVerdict(params.computed.recommendation)) return params.computed
  if (params.contextualFlags.length === 0) return null
  return {
    recommendation: 'worth_a_call',
    read_text: selectReadText(copy, {
      petName: params.petName,
      recommendation: 'worth_a_call',
      contextualFlags: params.contextualFlags,
      visualFlags: [],
      modelReadText: null,
      photoUnreadable: false,
      hasPhoto: params.hasPhoto,
    }),
    visual_flags: [],
    contextual_flags: params.contextualFlags,
  }
}

// The escalation a parsed photo read carries on its own, before any stored row is read
// (CUL-2812), or null. The floor over the parse and the record's flags, and the words the
// write loop would select for it: the same two functions, so the held read is the one a
// finished read over no row would write. It is never a quiet verdict: a parse that does
// not escalate returns null, and so does one whose escalation is the record's alone with
// nothing from the photo, which the contextual rescue already carries. No partial-read
// collapse is needed: only a quiet verdict collapses (shouldCollapsePartialRead).
export function parsedEscalation<TAnalysis extends IncidentAnalysisBase, TFlag extends string>(
  descriptor: Pick<IncidentDescriptor<TAnalysis, TFlag>, 'appearsToShowSubject'>,
  copy: IncidentCopy<TFlag>,
  params: { analysis: TAnalysis; petName: string; hasPhoto: boolean; contextualFlags: TFlag[] },
): RescueRead<TFlag> | null {
  const { analysis, petName, hasPhoto, contextualFlags } = params
  const visualFlags = analysis.visual_flags ?? []
  const showsSubject = descriptor.appearsToShowSubject(analysis)
  const modelEscalated = showsSubject && analysis.recommendation === 'worth_a_call'
  if (visualFlags.length === 0 && !modelEscalated) return null
  const recommendation = applyEscalationFloor({
    modelRecommendation: analysis.recommendation,
    appearsToShowSubject: showsSubject,
    hasPhoto,
    visualFlags,
    contextualFlags,
  })
  if (!isEscalationVerdict(recommendation)) return null
  return {
    recommendation,
    read_text: selectReadText(copy, {
      petName,
      recommendation,
      contextualFlags,
      visualFlags,
      modelReadText: analysis.read_text ?? null,
      photoUnreadable: false,
      hasPhoto,
      modelEscalated,
    }),
    visual_flags: visualFlags,
    contextual_flags: contextualFlags,
    modelEscalated,
  }
}

// The rescue's tier, under the key: the same map as every other write, from the verdict the
// rescue carries (a computed read's tier, when it had one, is that same map's answer).
export function withRescueTier<TFlag extends string>(
  rescue: RescueRead<TFlag> | null,
  tiersOn: boolean,
  minTier?: FloorTier,
): RescueRead<TFlag> | null {
  if (!rescue || !tiersOn) return rescue
  return { ...rescue, tier: raisedTier(tierForVerdict(rescue.recommendation), rescue, minTier) }
}

// What a rescue says, in ranks: the louder of its two columns, read exactly as a stored row
// is (effectiveTierRank). With the key off it carries no tier and ranks as its verdict does,
// call today, so it can never outrank a call already on the row.
export function rescueRank(rescue: Pick<RescueRead, 'recommendation' | 'tier'>): TierRank {
  return effectiveTierRank(rescue)
}

// The one stored sentence that cannot be written again without being re-dated. Migration 086's
// trigger takes any server write of a vomit's read_text holding it as the read itself: it stamps
// `intake_read_at := now()` and recounts the meals before NOW, so adding a sentence to a true
// not-eating call could put "the meal log now shows 2 meals marked Most or All" under it. The
// trigger is SQL and cannot tell an addition from a read; rows holding this text are left as they
// are (PM ruling, 2026-12-22). Matched exactly as the trigger's LIKE does.
export const READ_DATED_SENTENCE = "hasn't eaten a full meal recently."

// ── A new reason beside a stored call (CUL-3210) ──────────────────────────────────────
// The rescue is no louder than the call the row holds, so that call stands. Rank cannot see that
// it found a reason the row lacks: a possible lily beside a stored call for repeated vomiting
// ranks the same, and comparing rank alone dropped it. A new reason is one of:
//   · a contextual flag missing from the row's own.
//   · a photo finding missing from its cached visual_flags, or cached but taken off by the
//     owner's edit (leadFlags, storedPhotoFinding).
//   · the model's own call on this run's photo with no flag behind it, where the stored call is
//     not already the model's own.
//
// THE STORED SENTENCE IS KEPT AND THE NEW REASON'S OWN SENTENCE FOLLOWS IT (PM, 2026-12-22).
// Rebuilding the words from the row's flags dropped what no flag or column could give back:
// blood found after an owner's edit, a call the model made itself (adversarial pass 2). An append
// can lose nothing already said. Every added sentence is a shipped template, never the model's
// words (Pattern 10). The flags are the union, the stored ones never taken off.
//
// Null when there is no new reason, or when it is already on the row's flags and in its words (a
// repeat of the same failure), so a repeat never clears an owner's hide. Null too over a stored
// sentence whose write the database reads as a new read (READ_DATED_SENTENCE): that row gets the
// error note, as before.
export function rescueAddedToCall<TFlag extends string>(
  descriptor: Pick<IncidentDescriptor<IncidentAnalysisBase, TFlag>, 'presentFlagsFromStructured' | 'appearsToShowSubject' | 'copy'>,
  copy: IncidentCopy<TFlag>,
  rescue: RescueRead<TFlag>,
  storedRow: StoredRow,
  // currentPhotoSetKey: as storedModelEscalated's. Required (C-37).
  params: { petName: string; hasPhoto: boolean; currentPhotoSetKey: string | null },
): RescueRead<TFlag> | null {
  const { petName, hasPhoto, currentPhotoSetKey } = params
  if (typeof storedRow.read_text === 'string' && storedRow.read_text.includes(READ_DATED_SENTENCE)) return null
  const { visualFlags, leadFlags, storedContextual, contextual } = storedPhotoFinding(descriptor, storedRow, storedRow, rescue.contextual_flags)
  const newContextual = contextual.filter((f) => !storedContextual.includes(f))
  const newVisual = rescue.visual_flags.filter((f) => !visualFlags.includes(f) || !leadFlags.includes(f))
  const newModelCall = rescue.modelEscalated === true && rescue.visual_flags.length === 0 &&
    !storedModelEscalated(descriptor, storedRow, { visualFlags, storedContextual, currentPhotoSetKey })

  if (newContextual.length === 0 && newVisual.length === 0 && !newModelCall) return null
  const stored = typeof storedRow.read_text === 'string' ? storedRow.read_text.trim() : ''
  // A call with no words of its own has none to keep: its reasons are said from the row.
  let words = stored || selectReadText(copy, {
    petName,
    recommendation: 'worth_a_call',
    contextualFlags: storedContextual,
    visualFlags: leadFlags,
    modelReadText: null,
    photoUnreadable: false,
    hasPhoto,
  })
  const add = (sentence: string) => { if (!words.includes(sentence)) words = `${words} ${sentence}` }
  if (newVisual.length > 0) add(copy.visualFlagFallback(petName, newVisual))
  if (newModelCall) add(copy.visualFlagFallback(petName, []))
  let said = storedContextual
  for (const flag of newContextual) {
    // What the copy itself adds for this flag beside the ones before it, where it appends (the
    // plant companion, whose lily line carries no second "call today"); else the flag's own read.
    const before = copy.contextual(petName, said)
    said = [...said, flag]
    const after = copy.contextual(petName, said)
    const own = copy.contextual(petName, [flag])
    add(said.length > 1 && after.startsWith(`${before} `) ? after.slice(before.length + 1) : own)
    // A run's copy can ignore the flags it is handed (EN-4's says its loudest count whatever they
    // are), so its sentence may not be this flag's: the descriptor's own is said too. A repeat
    // errs loud; a reason left out does not.
    if (own === copy.contextual(petName, [])) add(descriptor.copy.contextual(petName, [flag]))
  }

  if (words === stored && newContextual.length === 0 && rescue.visual_flags.every((f) => visualFlags.includes(f))) return null
  return {
    ...rescue,
    visual_flags: [...visualFlags, ...rescue.visual_flags.filter((f) => !visualFlags.includes(f))],
    contextual_flags: contextual,
    read_text: words,
  }
}

// A rescue written over a stored CALL keeps what the photo read on that row found (CUL-2811).
// A rescue built from the record alone carries no visual flags and only this run's contextual
// flags; over a row with no finished read that loses nothing (it holds no finding), but over a
// call, or a completed calm read that cached a red flag (CUL-2815), it would take "blood" off
// the card's words and off the cached visual_flags every later floor-only raise leads with. So it is rebuilt the way the floor-only writer builds its own
// write over a stored read (storedPhotoFinding): the cached visual flags are written back,
// the stored contextual flags are kept, and the words lead with the photo finding.
// A rescue that carries a photo finding of its own (this run read the photo) and was DECIDED
// OVER THE ROW, in the write loop, is left as it is: those are the words for the photo the
// owner now sees, as a finished read would write.
// A photo finding HELD BEFORE ANY STORED ROW WAS READ (CUL-2812, step 6-hold) decided nothing
// over this row, so it is added to what the row holds rather than written in its place: its
// visual flags lead, the stored ones follow, the stored contextual flags are kept, and the
// words are a template over both. Before the hold, a run that failed at those steps wrote
// the record-only rescue, which kept the stored finding; the hold must not take it off.
export function rescueOverStoredCall<TFlag extends string>(
  descriptor: Pick<IncidentDescriptor<IncidentAnalysisBase, TFlag>, 'presentFlagsFromStructured' | 'appearsToShowSubject'>,
  copy: IncidentCopy<TFlag>,
  rescue: RescueRead<TFlag>,
  storedRow: StoredRow,
  // heldBeforeRow: the rescue is step 6-hold's, not the write loop's. currentPhotoSetKey: the
  // photos the event has now, which a stored model call must have read (CUL-3122). Required (C-37).
  params: { petName: string; hasPhoto: boolean; heldBeforeRow: boolean; currentPhotoSetKey: string | null },
): RescueRead<TFlag> {
  if (rescue.visual_flags.length > 0 && !params.heldBeforeRow) return rescue
  if (rescue.visual_flags.length === 0 && rescue.contextual_flags.length === 0) return rescue
  const { visualFlags, leadFlags, storedContextual, contextual } = storedPhotoFinding(descriptor, storedRow, storedRow, rescue.contextual_flags)
  if (rescue.visual_flags.length > 0) {
    const own = rescue.visual_flags
    return {
      ...rescue,
      visual_flags: [...own, ...visualFlags.filter((f) => !own.includes(f))],
      contextual_flags: contextual,
      read_text: selectReadText(copy, {
        petName: params.petName,
        recommendation: 'worth_a_call',
        contextualFlags: contextual,
        visualFlags: [...own, ...leadFlags.filter((f) => !own.includes(f))],
        // Never the model's words: they describe this photo alone, not both findings.
        modelReadText: null,
        photoUnreadable: false,
        hasPhoto: params.hasPhoto,
      }),
    }
  }
  return {
    ...rescue,
    visual_flags: visualFlags,
    contextual_flags: contextual,
    read_text: selectReadText(copy, {
      petName: params.petName,
      recommendation: 'worth_a_call',
      contextualFlags: contextual,
      visualFlags: leadFlags,
      modelReadText: null,
      photoUnreadable: false,
      hasPhoto: params.hasPhoto,
      // This run's photo call (CUL-3110), or the stored call the model made itself (CUL-3122):
      // either way the photo finding still leads.
      modelEscalated: rescue.modelEscalated === true
        || storedModelEscalated(descriptor, storedRow, { visualFlags, storedContextual, currentPhotoSetKey: params.currentPhotoSetKey }),
    }),
  }
}

// The stored call was the model's own, on a photo of the subject (CUL-3122). Writers that read
// no photo (the floor-only writer, the cap branch, a record-only rescue over a stored call)
// rebuild the words from the row, and must keep "in this photo" leading when the photo made
// the call. The flag count cannot answer that once the row also holds a record flag, so the
// row's own payload does: the model said worth_a_call on a photo it says shows the subject,
// for an unedited row whose read is of the photos the event has now. The flag-count rule stays
// beside it (a call with no flag behind it was the model's own), so this only ever adds the
// photo's lead, never takes it away.
export function storedModelEscalated<TFlag extends string>(
  descriptor: Pick<IncidentDescriptor<IncidentAnalysisBase, TFlag>, 'appearsToShowSubject'>,
  row: (StoredRow & { photo_set_key?: unknown }) | null,
  // Required (C-37): a read of a photo since replaced must not lead with "this photo".
  params: { visualFlags: readonly string[]; storedContextual: readonly string[]; currentPhotoSetKey: string | null },
): boolean {
  if (!row || row.edited_at || row.recommendation !== 'worth_a_call') return false
  if (params.storedContextual.length === 0 && params.visualFlags.length === 0) return true
  const payload = row.ai_raw_payload
  if (!payload || typeof payload !== 'object') return false
  if ((payload as Record<string, unknown>).recommendation !== 'worth_a_call') return false
  // Of the photos the event has now. A read's own key decides when it names a set. A key
  // written as null is a partial read, which an escalation never collapses (shouldCollapse-
  // PartialRead), so the live writer led with its call: here, too, it falls back to the row's
  // stamp rather than refusing, as a payload with no key does (adversarial pass 1).
  const readKey = (payload as Record<string, unknown>)[READ_PHOTO_SET_KEY]
  const current = params.currentPhotoSetKey !== null && (typeof readKey === 'string'
    ? readKey === params.currentPhotoSetKey
    : row.photo_set_key === params.currentPhotoSetKey)
  if (!current) return false
  return descriptor.appearsToShowSubject(payload as IncidentAnalysisBase) === true
}

// The stored row holds a read that finished (CUL-2815): a call, whatever its status (CUL-2811,
// a rescue's own call included), or a completed read OF THE PHOTOS THE EVENT HAS NOW. A rescue
// over one keeps the row's status; over anything else (no row, a failed or pending one, a
// completed read of a photo since replaced) it writes 'failed'. A completed read of a replaced
// photo kept 'completed' would count that photo's colour and contents as this event's in the
// vet report and the Signal, and the rescue's stamps would make it look current (adversarial
// pass 1). `completedReadIsCurrent` is required for that reason (C-37).
export function holdsFinishedRead(
  existing: Pick<StoredAnalysis, 'recommendation' | 'status'> & { tier?: string | null } | null,
  completedReadIsCurrent: boolean,
): boolean {
  if (!existing) return false
  if (effectiveTierRank(existing) !== TIER_RANK.quiet) return true
  return existing.status === 'completed' && completedReadIsCurrent
}

// Whether the stored row's read was of the photo set the event has now. The read's own key
// (READ_PHOTO_SET_KEY in its payload, written under the tier key) decides when present; else
// the row's photo_set_key stamp, which a capped write also advances, so it is the weaker
// proof. No key, or no photo set now, proves nothing: false, and the row is treated as
// unfinished, which is today's behaviour.
export function completedReadIsCurrentFor(row: Record<string, unknown> | null, currentPhotoSetKey: string | null): boolean {
  if (!row || currentPhotoSetKey === null) return false
  const payload = row.ai_raw_payload
  const readKey = payload && typeof payload === 'object' ? (payload as Record<string, unknown>)[READ_PHOTO_SET_KEY] : undefined
  if (typeof readKey === 'string') return readKey === currentPhotoSetKey
  // A key written as null says the read did not cover every photo: not current.
  if (payload && typeof payload === 'object' && READ_PHOTO_SET_KEY in (payload as Record<string, unknown>)) return false
  return typeof row.photo_set_key === 'string' && row.photo_set_key === currentPhotoSetKey
}

// `existing` is the row read AT THE MOMENT OF THIS DECISION, not at step 3b — see
// the call site for why the difference matters. `existingReadFailed` says that read
// itself errored, which is NOT the same as "no row": the caller cannot tell an empty
// table from an unreachable one, and on this surface an unproven write is worse than
// a missing retry button, so it fails CLOSED. `rescue` is required, not defaulted: a
// default on a safety decision is that decision (C-37), and "no rescue" must be said.
export function buildFailureWrite(params: {
  existing: Pick<StoredAnalysis, 'recommendation' | 'presentFlags' | 'status'> & { tier?: string | null; mayWait?: boolean | null } | null
  existingReadFailed: boolean
  // The run was under the tier key (EN-3). Its error-only note then also takes back any leave to
  // wait: a row whose latest read hit a problem is not a settled read (CUL-1611). Required (C-37).
  tiersOn: boolean
  // The run was EN-4's floor-only mode (a refloor's per-vomit runs included). It reads no
  // photo, so its failure is not "the latest read hit a problem": noting `error` would put
  // CUL-819's line, and "From the earlier read", over a photo read that finished, and no
  // later non-raising floor run would clear it (adversarial pass on CUL-1509). Such a run
  // never writes the error-only shape; the row keeps what it holds. Required (C-37).
  floorOnly: boolean
  // The stored completed read was of the photos the event has now (completedReadIsCurrentFor).
  // Only then does a rescue over a calm row keep its status (CUL-2815). Required (C-37).
  completedReadIsCurrent: boolean
  eventId: string
  petId: string | null
  incidentType: string | null
  message: string
  rescue: RescueRead | null
  // The rescue is one rescueAddedToCall made over the same row as `existing`: a new reason added to
  // what that call already says, so it is written though it is no louder. Required (C-37).
  rescueAddsReason: boolean
  // The stamps the rescue's words carry (engineStamps.ts). Only the rescue writes words,
  // so only the rescue is stamped (but for `keepsStamps`, below); the error-only and plain
  // failure shapes leave the
  // row's stamps describing the read it still holds. Required for the same reason as
  // `rescue` (C-37); null only where a caller has none (a test not about stamps).
  stamps: IncidentStamps | null
}): FailureWrite {
  // The table requires pet_id + incident_type NOT NULL: if we failed before the
  // event loaded we have nothing valid to write at all.
  if (!params.petId || !params.incidentType) return { mode: 'skip' }

  // We could not read what is there. Writing 'failed' blind is exactly the bug this
  // guard exists to stop, so write nothing: the row keeps whatever it holds. A rescue
  // is not attempted either: the table just refused a read, and a skip is the one
  // outcome that is safe whatever the row holds.
  if (params.existingReadFailed) return { mode: 'skip' }

  // The louder of the two columns (lib/incidentTier.ts): with no tier on the row this is
  // exactly isEscalationVerdict(recommendation); a tier written under the key protects too.
  //
  // A stored call stands over a failed run that worked out one no louder for a reason the row
  // already gives: a rescue there would only swap one escalation's words for another's. One that
  // found a NEW reason is written (CUL-3210), beside the stored reasons and never lowering the
  // stored call (`namesVerdict` and `namesTier`, below). A STRICTLY LOUDER rescue is
  // written (CUL-2811): a call now this run worked out, from the record floor's minTier say,
  // must not be dropped because the row already says call today. That is the rule a
  // finished read follows (holdsOver never holds a call over a call; keepLouderTier), and
  // the rescue is the same read-fields-only shape it is over a quiet row, below.
  const storedRank = params.existing ? effectiveTierRank(params.existing) : TIER_RANK.quiet
  const rescueIsLouder = !!params.rescue && rescueRank(params.rescue) > storedRank
  const addsReason = !!params.rescue && params.rescueAddsReason
  if (storedRank !== TIER_RANK.quiet && !rescueIsLouder && !addsReason) {
    // Record the error alongside for observability; leave status, recommendation
    // and read_text exactly as the record earned them. A later read that finishes
    // clears `error`: a louder or equal one via readFields (error: null), a calmer one
    // through the hold (resolveReanalysisWrite, CUL-1509).
    return params.floorOnly ? { mode: 'skip' } : errorOnly(params)
  }

  if (params.rescue) {
    // Identity + read fields only. PostgREST's upsert updates exactly the columns it
    // is sent, so an existing row's structured fields and edited_at are untouched and
    // a fresh row's are null, which is right for a read that never finished.
    //
    // And the owner's hide goes (CUL-1323). This is the one failure shape that writes
    // WORDS: an escalation over a row that held none or a quieter one, or a new reason beside
    // the call it holds (CUL-3210), so words the owner has not seen. A hide they made on the
    // read before it would otherwise stand over them, and
    // "AI note hidden" would sit where the warning belongs.
    //
    // Never lower (CUL-3210): each verdict column is named only where the rescue's value ranks at
    // least as high as the one stored, so a stored call now, or a value a later build wrote, is
    // left as it is while the new reason lands beside it.
    const namesVerdict = verdictRank(params.rescue.recommendation) >= verdictRank(params.existing?.recommendation)
    const namesTier = params.rescue.tier !== undefined && tierRank(params.rescue.tier) >= tierRank(params.existing?.tier)
    // A rescue is never a settled read, so it never carries leave to wait (CUL-1611). With the key
    // off, a TRUE written before the rollback is taken back, as the error-only note does.
    const mayWait = mayWaitValue(params.rescue.tier, null, params.existing?.mayWait)
    const rescue: FailureWrite & { mode: 'rescue' } = {
      mode: 'rescue',
      values: {
        event_id: params.eventId,
        pet_id: params.petId,
        incident_type: params.incidentType,
        ...(namesVerdict ? { recommendation: params.rescue.recommendation } : {}),
        ...(namesTier ? { tier: params.rescue.tier } : {}),
        ...(mayWait !== undefined ? { may_wait: mayWait } : {}),
        read_text: params.rescue.read_text,
        visual_flags: params.rescue.visual_flags,
        contextual_flags: params.rescue.contextual_flags,
        // Over a row that holds no finished read the latest read is all the row has, and it
        // failed: 'failed', so the retry frame stands where nothing finished.
        // Over a finished read, a stored call (CUL-2811) or a completed quiet read (CUL-2815),
        // the row's status is left as it stands, as the note leaves it: a 'failed' written over
        // a completed photo read would take that read's observations out of everything that
        // counts assessed reads (the vet report's aggregates, the Signal's composition). The
        // error is noted, and the phone discloses a call whose latest read hit a problem from
        // it (heldCallDisclosureOf); a floor-only run notes none, because it read no photo
        // (CUL-1509).
        ...(!holdsFinishedRead(params.existing, params.completedReadIsCurrent)
          ? { status: 'failed', error: params.message }
          : params.floorOnly ? {} : { error: params.message }),
        dismissed_at: null,
      },
    }
    // A run with the tier key off (a rollback, or a flag read that failed closed) that only adds a
    // reason leaves the stored tier, so it leaves the stamps that say how to read that tier: taken
    // off, the phone would drop "today" from a call it still holds (CUL-3210).
    const keepsStamps = !rescueIsLouder && params.rescue.tier === undefined
    return params.stamps && !keepsStamps ? stampIncidentWrite(rescue, params.stamps) : rescue
  }

  if (params.existing && params.existing.presentFlags.length > 0) {
    // A stored red flag with a calm verdict beside it (vomit rows whose model left
    // visual_flags empty, CUL-534). The failure frame renders ahead of the card and
    // hides the observation grid, so "Couldn't finish reading this one" would stand
    // over "Blood: fresh red" on the record. Presence carries: keep the row, note the
    // error (CUL-532's class, on this write path).
    return params.floorOnly ? { mode: 'skip' } : errorOnly(params)
  }

  return {
    mode: 'upsert',
    values: {
      event_id: params.eventId,
      pet_id: params.petId,
      incident_type: params.incidentType,
      status: 'failed',
      error: params.message,
    },
  }
}

// The error-only note. Under the tier key it also lowers a stored TRUE (never a stored FALSE).
function errorOnly(params: {
  message: string
  tiersOn: boolean
  existing: { mayWait?: boolean | null } | null
}): FailureWrite & { mode: 'error-only' } {
  if (!params.tiersOn) {
    // Off, the column is named only to take back a TRUE written before the rollback.
    return params.existing?.mayWait === true
      ? { mode: 'error-only', values: { error: params.message, may_wait: null } }
      : { mode: 'error-only', values: { error: params.message } }
  }
  return { mode: 'error-only', values: { error: params.message, may_wait: params.existing?.mayWait === false ? false : null } }
}

// ── Is the existing row a real analysis? (the cap path's never-bury guard) ─────
// A row holding an escalation is a real analysis whatever its STATUS says (CUL-812):
// the pre-guard failure write flipped only status + error, so a 'failed' row can still
// carry the escalation a previous read earned, and the client renders it as one. The
// cap / disabled branch of runIncidentAnalysis reads this to decide whether a cap STATE
// may be written; without the escalation clause it would write 'capped' over a live
// "Worth a call". ANY escalation, not the literal (CUL-1277): a verdict a later rule wrote
// (EN-3's tiers, then a flag rollback) is protected the same way. Pure + exported so the
// clause is tested rather than asserted inline in the untested pipeline.
export function isRealAnalysis(
  existing: { status?: string | null; recommendation?: string | null; tier?: string | null } | null | undefined,
): boolean {
  if (!existing) return false
  if (existing.status !== 'pending' && existing.status !== 'failed') return true
  // The louder column (EN-3): identical to isEscalationVerdict(recommendation) on a row with
  // no tier, and a call tier written under the key is protected the same way.
  return effectiveTierRank(existing) !== TIER_RANK.quiet
}

// ── Cap + flag gate (Monetization Track 2, T2-3 / B-329 + B-001) ──────────────
// docs/monetization-and-throttling-requirements.md §4–§5. Consolidated here from
// the per-function copies (the S6 "no _shared yet" era ended with D2). Incident
// analyses are ROW-BASED (§4.5): flag-off / cap write a STATE into
// event_ai_analysis.status ('read_disabled' / 'capped'), not an HTTP typed body.
// The per-type FUNCTION_KEY / FLAG_KEY / CAPS live in each descriptor.
// (extract-food-from-photo / extract-medication-from-photo carry the
// HTTP-typed-response variant of this gate and still hold their local copies —
// consolidating those is a separate, future refactor, not this module's job.)

export interface FunctionCaps { daily: number; monthly: number }

export type GateState =
  | { allow: true }
  | { allow: false; reason: 'feature_disabled' }
  | { allow: false; reason: 'cap_reached'; cap: 'daily' | 'monthly' }
  // CUL-552 PR 2: the owner has not said yes to sending their data to Anthropic (a recorded
  // no, no row at all, or a read that did not answer; aiConsent.ts). Decided before the flag
  // and the counter, so a declined owner spends no unit. It takes the same branch as the
  // flag-off state: no model call, the contextual escalation still written, and otherwise
  // the 'read_disabled' row the client already renders.
  | { allow: false; reason: 'consent_declined' }
  // CUL-1835 (PM, CUL-1913): a yes is on file, but the event was logged before that yes
  // began and the owner did not tap for this photo. The same branch as a decline: the photo
  // is skipped, the contextual escalation still written, and otherwise 'read_disabled',
  // which the record renders as "Not read yet · Read this photo".
  | { allow: false; reason: 'photo_predates_consent' }

// The row status a no-read gate leaves when there is no escalation to write. Only the cap
// says 'capped'; the flag and the owner's decline are both "reading is off" (the shipped
// read_disabled state), never a cap the owner could wait out.
export function gatedStatus(gate: Exclude<GateState, { allow: true }>): 'capped' | 'read_disabled' {
  return gate.reason === 'cap_reached' ? 'capped' : 'read_disabled'
}

// The pure gate decision. `flagEnabled` is the resolved app_config flag (the
// reader fails OPEN on a config read error — §4.2). `counts` are the
// POST-INCREMENT day/month counters from record_ai_usage; pass null ONLY when the
// flag is off (the caller skips the increment then — §5.4). Over-cap is
// strictly-greater because record_ai_usage increments-then-returns: the cap-th
// call returns count === cap and proceeds; the (cap+1)-th returns cap+1 and is
// blocked — exactly `caps.daily` model reads per UTC day.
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

async function readGateConfig(
  client: SupabaseClient,
  gate: { flagKey: string; functionKey: string; caps: FunctionCaps },
): Promise<{ flagEnabled: boolean; caps: FunctionCaps }> {
  try {
    const { data, error } = await client
      .from('app_config')
      .select('key, value')
      .in('key', [gate.flagKey, 'ai_caps'])
    if (error || !data) return { flagEnabled: true, caps: gate.caps }
    const byKey = new Map(data.map((r) => [(r as { key: string }).key, (r as { value: unknown }).value]))
    return {
      flagEnabled: resolveFlagValue(byKey.get(gate.flagKey), true),
      caps: resolveCaps(byKey.get('ai_caps'), gate.functionKey, gate.caps),
    }
  } catch {
    return { flagEnabled: true, caps: gate.caps }
  }
}

// Increment + read the caller's usage counters (§4.3). Null on RPC error →
// treated as under-cap (fail-open), and so is a month whose rows cannot be read. The month
// counts only the asks the day let through (usageMonth.ts, CUL-3580). uid derived inside
// the RPC (B-252).
export async function recordUsage(
  client: SupabaseClient,
  functionKey: string,
  caps: FunctionCaps,
): Promise<{ dayCount: number; monthCount: number } | null> {
  const { data, error } = await client.rpc('record_ai_usage', { p_function: functionKey, p_scope_id: null })
  if (error) {
    console.warn(`record_ai_usage(${functionKey}) failed — proceeding under cap:`, error.message)
    return null
  }
  const row = (Array.isArray(data) ? data[0] : data) as { day_count?: number; month_count?: number } | null
  if (!row || typeof row.day_count !== 'number' || typeof row.month_count !== 'number') return null
  const counts = await withMonthSpent(client, functionKey, ACCOUNT_SCOPE, { dayCount: row.day_count, monthCount: row.month_count }, caps)
  if (!counts) console.warn(`ai_usage(${functionKey}) could not be read — proceeding under cap`)
  return counts
}

// ── Image handling ──────────────────────────────────────────────────────────────

// Claude rejects any single image whose base64 payload exceeds 5 MB. Full-res
// photos can exceed it (an uncompressed original — see the sync-path clobber this
// shipped with). We guard on the RAW byte size (blob.size) BEFORE base64-encoding:
// the encode itself is what OOM'd the worker (a 546 memory kill that hard-terminates
// the isolate, so no analysis row was ever written) — the old post-encode size
// filter ran too late to prevent it.
const MAX_CLAUDE_IMAGE_BASE64 = 5_242_880
// base64 inflates bytes by 4/3, so the raw ceiling that stays within the base64
// cap is floor(cap / 4) * 3 ≈ 3.93 MB. floor-then-×3 is provably ≤ cap for ANY
// cap (4·floor(cap/4) ≤ cap), so a future edit to the base64 cap can't quietly
// let an over-cap image through — unlike floor(cap * 3 / 4), which overshoots
// when cap mod 4 == 2.
const MAX_CLAUDE_IMAGE_BYTES = Math.floor(MAX_CLAUDE_IMAGE_BASE64 / 4) * 3

// Oversized photos are re-fetched through Supabase Storage image transformations
// (imgproxy — resizes server-side, so zero isolate memory and no base64 of the
// original) scaled to fit this longest edge. 1568px is the size Claude downsamples
// to internally, so this costs no clinical detail vs. what the model would see
// anyway. Requires the Pro plan's transformation add-on; if it's unavailable or
// errors, we degrade to photoUnreadable (never crash, never reassure).
const DOWNSCALE_EDGE_PX = 1568

// At most this many of the event's photos ride into one vision call.
const MAX_PHOTOS_PER_ANALYSIS = 3

const VISION_MAX_TOKENS = 1024

type ClaudeMediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'
export interface ImagePart { data: string; mediaType: ClaudeMediaType }

// Claude rejects a request whose declared media_type doesn't match the actual
// bytes. Photos are uploaded with a hardcoded .jpg name + image/jpeg
// content-type, but the underlying bytes can be WebP/PNG/etc (e.g. iOS image
// picker output). Sniff the magic bytes so we declare the real type.
export function detectImageMediaType(bytes: Uint8Array): ClaudeMediaType {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif'
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // "RIFF"
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50    // "WEBP"
  ) return 'image/webp'
  // Unknown (incl. HEIC, which Claude does not accept): default to jpeg. If it's
  // genuinely something Claude can't read, the API surfaces a clear 400.
  return 'image/jpeg'
}

// Chunked base64 encoder. Both prior encoders built the output one character at a
// time — btoa(Array.from(bytes,…).join('')) materialised one JS string per byte,
// and deno-std encodeBase64 concatenates per 3 bytes — so for a multi-MB image the
// output grew as a "rope" of millions of cons-string nodes (~250 MB for a 6.5 MB
// photo), blowing the isolate's 250 MB memory limit and returning a 546
// (WORKER_RESOURCE_LIMIT) that HARD-KILLS the worker before it can write a row.
// Encoding in fixed byte windows and letting native btoa do the work keeps peak
// memory roughly linear in the image size. Pure + exported so correctness is
// unit-tested. Callers only ever pass a size-guarded (≤~3.93 MB) blob, so the
// window count is small and bounded.
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000 // 32 KB — safe to spread into String.fromCharCode
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

async function blobToImagePart(blob: Blob): Promise<ImagePart> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const mediaType = detectImageMediaType(bytes)
  return { data: bytesToBase64(bytes), mediaType }
}

// Fetch a photo as a blob within Claude's size cap. An already-small object is
// used as-is (exact bytes, no transform quota). An oversized object is re-fetched
// through Supabase Storage image transformations (imgproxy resizes server-side —
// no isolate memory, no base64 of the multi-MB original) scaled to
// DOWNSCALE_EDGE_PX, so an oversized photo still gets a real read instead of being
// skipped. Returns null when the object can't be brought under the cap (transform
// unavailable/errored — e.g. a format imgproxy can't read, or still too big) so the
// caller degrades to photoUnreadable. A raw-download failure throws (a real,
// retryable error), matching the prior behaviour. The worst case of the transform
// is "degrades exactly like before"; it introduces no new failure mode.
//
// `forceTransform` (B-228 A8 — the Ask transform-only condition, §6.2.4 / AC-13): when
// true, the raw download is SKIPPED entirely and every photo — small ones included —
// is fetched only through the imgproxy transform, which strips EXIF/GPS and re-encodes.
// This is the vet-report PR-7 "never raw originals" posture, and it is the mechanism
// T&S's D2 sign-off was conditioned on: a live read triggered by Ask must never send an
// un-stripped original across the Anthropic boundary. It is OPT-IN (default false) so
// the detail-screen read path is byte-identical — a deliberate owner action on one event
// keeps its shipped raw-for-small fetch (no transform-quota, no availability dependency);
// only the conversational Ask surface pays the transform tax + gains the stripping
// guarantee. On the forced path a storage/transform error degrades to photoUnreadable
// (null) rather than throwing — honest "couldn't read the photo", never raw bytes, never
// reassurance; the owner can re-run from the detail screen (the raw path) if it was
// transient.
// Exported for the AC-13 test (B-228 A8): a fixture asserts that with forceTransform the
// ONLY storage access is the stripping transform — no raw-original download path exists.
//
// `shape` (CUL-1456): the exact key a photo of this pet may have, `{petId}/{folder}/{uuid}.{ext}`
// for the VERIFIED pet. A key of any other shape is never sent to Storage (a `..` or
// `%2e%2e` segment would otherwise walk the service role into another account's folder); it
// returns null, so the run takes the honest photoUnreadable degrade and the contextual flags,
// which never read the photo, still escalate.
export async function fetchUsableImageBlob(
  adminClient: SupabaseClient,
  path: string,
  shape: KeyShape,
  functionName: string,
  forceTransform = false,
): Promise<Blob | null> {
  const bucket = 'nyx-event-attachments'
  if (!isStorageKey(path, shape)) {
    console.warn(`${functionName}: photo key refused (${storageKeyRefusal(path, shape)})`)
    return null
  }
  if (!forceTransform) {
    const { data, error } = await checkedDownload(adminClient, bucket, path, shape)
    if (error || !data) throw new Error(`Storage download failed for ${path}: ${error?.message ?? 'no data'}`)
    if (data.size > 0 && data.size <= MAX_CLAUDE_IMAGE_BYTES) return data
    // Oversized (or zero-byte): fall through to the server-side downscale below.
  }

  // Transform-only fetch — the ONLY download when forceTransform is set (so there is no
  // raw-original access path at all; AC-13), and the oversized fallback otherwise.
  const { data: resized, error: resizeErr } = await checkedDownload(adminClient, bucket, path, shape, {
    transform: { width: DOWNSCALE_EDGE_PX, height: DOWNSCALE_EDGE_PX, resize: 'contain' },
  })
  if (resizeErr || !resized) {
    console.warn(`${functionName}: downscale unavailable for ${path}: ${resizeErr?.message ?? 'no data'}`)
    return null
  }
  if (resized.size > 0 && resized.size <= MAX_CLAUDE_IMAGE_BYTES) return resized
  console.warn(`${functionName}: downscaled image still over cap for ${path} (${resized.size} bytes)`)
  return null
}

// ── The descriptor ──────────────────────────────────────────────────────────────

// What the pipeline needs to read off a parsed per-type analysis. The full
// per-type object (with its incident-named fields, e.g. appears_to_show_vomit)
// is preserved verbatim as ai_raw_payload via the descriptor's
// buildStructuredValues — the pipeline only touches these generic fields.
export interface IncidentAnalysisBase {
  // ESCALATING flags ONLY — any entry here forces worth_a_call (Pattern 2).
  // A monitor-tier observation (e.g. stool's mucus-without-blood, D5) must NOT
  // be emitted here; surface it via the per-type structured fields instead.
  visual_flags: string[]
  recommendation: Recommendation
  read_text: string | null
  // The model's OTHER owner-facing free-text field. The pipeline post-floor-gates it
  // (selectDescription) exactly as read_text is gated, so both live in the base (CUL-152).
  description: string | null
}

export interface IncidentDescriptor<TAnalysis extends IncidentAnalysisBase, TFlag extends string> {
  // Function name exactly as deployed (e.g. 'analyze-vomit') — log prefixes only.
  functionName: string
  // events.event_type values this analysis accepts. The row's incident_type
  // reuses the event's event_type (migration 013), so multi-value types
  // (stool_normal/diarrhea) need no extra mapping.
  eventTypes: readonly string[]
  // 400 body when the event exists but is the wrong type — per-type so the
  // shipped copy of each function is preserved exactly.
  wrongEventTypeMessage: string
  // Track-2 monetization identity (docs/monetization-and-throttling-requirements.md §4).
  functionKey: string
  flagKey: string
  caps: FunctionCaps
  // Vision call parameters. The system prompt is guardrail layer 1 (Pattern 4)
  // and is per-type; the enum (layer 2) and floor (layer 3) are shared.
  model: string
  systemPrompt: string
  tool: Record<string, unknown>
  userMessageText: string
  // This descriptor's half of the row's rule_version stamp (the framework's half is
  // FRAMEWORK_RULE_VERSION in engineStamps.ts). Bump it with any change to which
  // findings become flags or to the contextual flags' derivation: a row must say which
  // rules made it (critique R-1). Shape: [a-z0-9]+, e.g. 'vomit1'.
  ruleVersion: string
  // Optional (EN-4, CUL-1134): the engine key that turns on this type's record-only floor and
  // the 'floor' / 'refloor' request modes. Absent (stool), those modes are refused. With the
  // key off for the owner they are refused too, before anything is written.
  floorEngineKey?: EngineKey
  // Parse + sanitize the tool_use result into the per-type analysis; null when
  // the model returned no usable tool call.
  parseToolResult(response: ClaudeResponse): TAnalysis | null
  // The per-type "does the photo actually show the subject?" read — the floor's
  // not_enough_to_say predicate.
  appearsToShowSubject(analysis: TAnalysis): boolean
  // Per-type contextual flags, computed deterministically from SQL over the
  // owner's RLS-scoped data (Pattern 3 — never model-reasoned). Any flag that
  // keys off ABSENCE of a logged signal must carry its own tracking guard
  // (Pattern 6) inside this computation. `eventType` is the analysed event's own
  // events.event_type (= the row's incident_type), passed so a per-type
  // repeat-count can include THIS event when it is itself a countable event
  // (stool's repeated_loose_stool needs to know if this event is 'diarrhea' —
  // B-247 PR 3). It is PRE-vision context, so it neither reaches the model nor
  // depends on the vision result: escalation still survives the cap.
  // `engineFlags` is the Engines v3 flag state resolved for the record's owner
  // (engineFlags.ts); a descriptor that gates a rule on a key reads it here, and one
  // that gates nothing ignores it.
  //
  // It may return the flags alone, or the flags with the copy THIS run's words come from
  // (a ContextualRun): EN-0's vomit copy states the record the flags were computed over,
  // so it is built per run. Every read this run writes (the full read, the capped
  // escalation, the failure rescue) takes that copy; without one, `copy` below.
  computeContextualFlags(
    userClient: SupabaseClient,
    event: { eventId: string; petId: string; occurredAt: string; species: string; eventType: string; engineFlags: EngineFlags },
  ): Promise<TFlag[] | ContextualRun<TFlag, TAnalysis>>
  // Per-type owner-facing read templates. Every new descriptor's strings need
  // their own reassurance-word regex test (Pattern 8) — not inherited.
  copy: IncidentCopy<TFlag>
  // Per-type structured column values for the full-upsert write path (incl.
  // ai_raw_payload + ai_confidence). Called with null when no model result stands —
  // either no model ran (no photo / fully-unreadable) OR a real result was discarded
  // by the B-203 partial-read collapse — in which case all per-type columns must be
  // null (nothing to preserve, and nothing partial-view to carry onto the report).
  buildStructuredValues(analysis: TAnalysis | null): Record<string, unknown>
  // The structured columns a red flag lives in (Pattern 9): step 3b selects exactly
  // these, so presentFlagsFromStructured must read nothing else (each descriptor's
  // suite pins that).
  redFlagColumns: readonly string[]
  // Optional: the columns that only DESCRIBE a red-flag column (which blood, what object), by
  // the red-flag column they describe. They travel with it in the presence write (CUL-2808): a
  // present finding written alone would stand beside an older read's description of something
  // else (a stored "hairball" note under this run's string). Never a red flag themselves, and
  // never read by presentFlagsFromStructured.
  redFlagCompanions?: Readonly<Record<string, readonly string[]>>
  // The values of each red-flag column that presentFlagsFromStructured reads as PRESENT, by
  // column. The presence write puts a finding only on a row whose column holds none of them,
  // and the database checks that in the write (CUL-2808). Required: every red-flag column has
  // an entry, and each descriptor's suite pins the list against presentFlagsFromStructured.
  redFlagPresentValues: Readonly<Record<string, readonly string[]>>
  // Optional (EN-7): further stored columns step 3b selects for a ContextualRun.afterRead to
  // read (stool's owner-editable consistency). Never read by the red-flag derivation.
  afterReadColumns?: readonly string[]
  // The PRESENT red flags a row of structured column values asserts, present-only:
  // never a flag on 'unsure', 'no', 'none_visible' or null. Run on the stored row, on
  // the stored ai_raw_payload mapped through buildStructuredValues, and on this run's
  // columns, so a re-analysis can tell what it would take off the record
  // (resolveReanalysisWrite). Mirrors generate-signal's deriveIncidentFlags for the
  // type's family; each descriptor's suite pins the parity (C-34: same question).
  presentFlagsFromStructured(row: Record<string, unknown>): string[]
}

// ── Vision call ────────────────────────────────────────────────────────────────

async function runVisionCall<TAnalysis extends IncidentAnalysisBase, TFlag extends string>(
  descriptor: IncidentDescriptor<TAnalysis, TFlag>,
  images: ImagePart[],
): Promise<TAnalysis | null> {
  const imageBlocks = images.map((img) => ({
    type: 'image' as const,
    source: { type: 'base64' as const, media_type: img.mediaType, data: img.data },
  }))

  const res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': Deno.env.get('ANTHROPIC_API_KEY')!,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: descriptor.model,
      max_tokens: VISION_MAX_TOKENS,
      system: descriptor.systemPrompt,
      tools: [descriptor.tool],
      tool_choice: { type: 'any' },
      messages: [
        {
          role: 'user',
          content: [...imageBlocks, { type: 'text', text: descriptor.userMessageText }],
        },
      ],
    }),
  })

  if (!res.ok) {
    throw new Error(`Claude API error ${res.status}: ${await res.text()}`)
  }
  return descriptor.parseToolResult(await res.json() as ClaudeResponse)
}

// ── The pipeline ────────────────────────────────────────────────────────────────

interface RequestBody {
  event_id: string
  // B-228 A8: when true, photos are fetched transform-only (EXIF/GPS-stripped, never raw
  // originals — §6.2.4 / AC-13). Set by the `ask` Edge Function on a live read; absent /
  // false on the detail-screen path (byte-identical to the shipped fetch). Optional and
  // default-off, so analyze-vomit/analyze-stool behaviour is unchanged for every existing
  // caller — the regression proof (each function's index.test.ts passing unmodified) holds.
  transform_only?: boolean
  // CUL-1835: the owner tapped for this photo's read. Only `true` counts; see ownerTapped.
  owner_tap?: boolean
  // EN-4 (CUL-1134), refused unless the descriptor has a floor and its key is on for the
  // record's owner:
  //   'floor'   — the record's rules only, over the event: never a Storage download, a model
  //               call or a cap unit. A photographed event whose photo has not been read yet
  //               is left to that read; one already read is only ever RAISED.
  //   'refloor' — event_id names a lethargy, meal or vomit log (live or soft-deleted); every
  //               live vomit of that pet within 24 h of it either way (72 h for a vomit) is
  //               floored again, each as a 'floor' request.
  // Absent: today's read, byte for byte.
  mode?: 'floor' | 'refloor'
}

// The pipeline's three outside dependencies, injectable so a test can drive the REAL
// pipeline (every branch, every write, in order) through a fake database and a fake
// model: the pure helpers above are only as good as the wiring that calls them, and a
// source scan of that wiring was shown to pass five realistic broken rebases
// (adversarial pass, PR-04b). The two deployed functions pass nothing and get
// LIVE_PIPELINE_DEPS; nothing else is swapped, so the auth, RLS and service-role
// boundaries are the production ones.
export interface PipelineDeps {
  // User-scoped client: RLS enforces that the caller owns the event's pet.
  userClient(authHeader: string): SupabaseClient
  // Service-role client: storage download + trusted write-back.
  adminClient(): SupabaseClient
  vision<TAnalysis extends IncidentAnalysisBase, TFlag extends string>(
    descriptor: IncidentDescriptor<TAnalysis, TFlag>,
    images: ImagePart[],
  ): Promise<TAnalysis | null>
}

export const LIVE_PIPELINE_DEPS: PipelineDeps = {
  userClient: (authHeader) =>
    createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } },
    ),
  adminClient: () =>
    createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    ),
  vision: runVisionCall,
}

// ── A run that read no photo keeps the photo finding already on the row ─────────────────────
// Shared by the two writers that escalate over a stored read without reading the photo: the
// floor-only run and the gated branch (cap, flag off, the owner's decline; CUL-552 PR 2,
// adversarial pass). Neither may take what the photo showed off the card: the cached
// visual_flags are written back, the stored contextual flags are kept, and the read's words
// still lead with the photo finding. An owner edit leaves the cached visual_flags stale on
// purpose (Pattern 7), so an edited row's lead comes from its structured columns, the owner's
// word (adversarial D5). presentFlagsFromStructured names foreign material
// 'foreign_material'; the read's words know it as 'suspected_foreign_material'.
export function storedPhotoFinding<TFlag extends string>(
  descriptor: Pick<IncidentDescriptor<IncidentAnalysisBase, TFlag>, 'presentFlagsFromStructured'>,
  existing: Record<string, unknown> & { edited_at?: string | null } | null,
  cached: Record<string, unknown> | null,
  contextualFlags: readonly TFlag[],
): { visualFlags: string[]; leadFlags: string[]; storedContextual: TFlag[]; contextual: TFlag[] } {
  const visualFlags = Array.isArray(cached?.visual_flags) ? (cached!.visual_flags as string[]) : []
  const storedContextual = Array.isArray(cached?.contextual_flags) ? (cached!.contextual_flags as TFlag[]) : []
  const leadFlags = existing?.edited_at
    ? descriptor.presentFlagsFromStructured(existing).map((f) => (f === 'foreign_material' ? 'suspected_foreign_material' : f))
    : visualFlags
  const contextual = [...storedContextual, ...contextualFlags.filter((f) => !storedContextual.includes(f))]
  return { visualFlags, leadFlags, storedContextual, contextual }
}

// ── EN-4's floor-only writes (Engines v3 PR-28, CUL-1134) ──────────────────────
// docs/nyx-incident-tiers-requirements.md §8. Both are reached only through a request mode the
// pipeline has already refused unless the descriptor has a floor and its key and the tier key
// are on for the record's owner.

// A floor-only run over a read the photo already produced. The record's rules may RAISE that
// read and nothing else: with no contextual flag, or no tier and no flag the row does not
// already carry, nothing is written. The words become the contextual template for the reason,
// led by what the photo showed (from the stored visual flags, never the model's text: Pattern
// 9 / 10), and the write goes through resolveReanalysisWrite (read columns only, the stored
// structured fields and the owner's edits untouched, the stored tier kept when louder) and
// applyAnalysisWriteBack, the one stamped sink. Exported for the pipeline suite.
export async function writeFloorOverStoredRead<TAnalysis extends IncidentAnalysisBase, TFlag extends string>(
  descriptor: IncidentDescriptor<TAnalysis, TFlag>,
  adminClient: SupabaseClient,
  p: {
    eventId: string
    petId: string
    incidentType: string
    petName: string
    contextualFlags: TFlag[]
    copy: IncidentCopy<TFlag>
    minTier: FloorTier | undefined
    existing: StoredRow
    // The same read, again: what a write that missed decides over next (CUL-2773).
    reread: () => Promise<StoredRow | null>
    stamps: IncidentStamps
    // What "may wait" reads about the record (CUL-1628). Reached only under EN-4 + EN-3.
    mayWait: { userClient: SupabaseClient; ownerId: string | null; species: string; occurredAt: string; nowMs: number }
  },
): Promise<Response> {
  const nothing = () => Response.json({ success: true, skipped: 'nothing_raised' }, { headers: CORS_HEADERS })
  if (p.contextualFlags.length === 0) return nothing()

  // Decided over the stored row and held to its version (CUL-2773, RowVersion): the reads
  // below sit between the caller's read of `existing` and the write, so a sibling's louder
  // read or an owner's edit can land inside them. A miss re-reads and decides again.
  let existing = p.existing
  let writtenTier: IncidentTier
  for (let attempt = 1; ; attempt++) {
    // The two cached columns this run keeps: what the photo showed, and the flags already on
    // the row (a floor-only run never takes a flag off the record).
    const { data: cached, error: cachedErr } = await adminClient
      .from('event_ai_analysis')
      .select('visual_flags, contextual_flags')
      .eq('event_id', p.eventId)
      .eq('pet_id', p.petId)
      .maybeSingle<{ visual_flags: string[] | null; contextual_flags: string[] | null }>()
    if (cachedErr || !cached) throw new Error(`Floor read of the stored flags failed${cachedErr ? `: ${cachedErr.message}` : ''}`)
    const { visualFlags, leadFlags, storedContextual, contextual } = storedPhotoFinding(descriptor, existing, cached, p.contextualFlags)

    const next = raisedTier(tierForVerdict('worth_a_call'), { recommendation: 'worth_a_call', contextual_flags: contextual }, p.minTier)
    const addsFlag = contextual.length > storedContextual.length
    if (tierRank(next) <= effectiveTierRank(existing) && !addsFlag) return nothing()

    const baseReadFields: AnalysisReadFields<TFlag> = {
      recommendation: 'worth_a_call',
      tier: next,
      read_text: selectReadText(p.copy, {
        petName: p.petName,
        recommendation: 'worth_a_call',
        contextualFlags: contextual,
        visualFlags: leadFlags,
        modelReadText: null,
        photoUnreadable: false,
        hasPhoto: true,
        // A stored call the model made itself (CUL-3122): the photo finding still leads.
        modelEscalated: storedModelEscalated(descriptor, existing, { visualFlags, storedContextual, currentPhotoSetKey: p.stamps.photoSetKey }),
      }),
      visual_flags: visualFlags,
      contextual_flags: contextual,
      status: 'completed',
      error: null,
    }
    // "May wait" over the photo read already on the row: this run read no photo, so the row's own
    // payload, flags and columns are the photo evidence, and a row with no payload showing the
    // subject is an unread photo (storedRowInput).
    const mayWaitInput = (record: MayWaitRecord | null): MayWaitInput => storedRowInput({
      row: existing,
      incidentType: p.incidentType,
      hasPhoto: true,
      photoSetKey: p.stamps.photoSetKey,
      floorOn: true,
      record,
      write: { tier: next, contextualFlags: contextual, visualFlags, status: 'completed' },
    })
    const readFields = withMayWait(
      baseReadFields,
      await decideMayWait(mayWaitInput, () => readMayWaitRecord(p.mayWait.userClient, {
        petId: p.petId, ownerId: p.mayWait.ownerId, eventId: p.eventId, anchorAt: p.mayWait.occurredAt, species: p.mayWait.species, nowMs: p.mayWait.nowMs,
      })),
      existing.may_wait,
    )
    const stored = snapshotStoredAnalysis(descriptor, existing)
    const writeBack = resolveReanalysisWrite({
      stored,
      eventId: p.eventId,
      petId: p.petId,
      // A floor-only run reads no photo, so it never clears a photo read's error.
      readComplete: false,
      incidentType: p.incidentType,
      structuredValues: {},
      nextPresentFlags: stored?.presentFlags ?? [],
      readFields,
      readFieldsOnly: true,
      // Unreachable (this write always escalates, so it never holds); said rather than defaulted.
      holdLowersMayWaitTo: null,
    })
    if (writeBack.mode === 'hold') return nothing() // unreachable: this write always escalates
    const wrote = await applyAnalysisWriteBack(adminClient, { eventId: p.eventId, petId: p.petId }, writeBack, p.stamps, rowVersionOf(existing))
    if (wrote.error) throw new Error(`DB write failed: ${wrote.error}`)
    if (!wrote.missed) {
      writtenTier = (writeBack.values.tier as IncidentTier | undefined) ?? next
      break
    }
    if (attempt >= WRITE_ATTEMPTS) throw new Error('DB write failed: the stored row kept changing under this read')
    console.info(`${descriptor.functionName}: the stored row changed before the write; deciding again (CUL-2773)`)
    const again = await p.reread()
    // The photo read this run floors over is gone, or is no longer this event's (CUL-1203).
    if (!again || !analysisRowMatchesEvent(again, p.petId)) throw new Error('Analysis row does not belong to this event')
    existing = again
  }
  await revalidateMayWait(p.mayWait.userClient, adminClient, {
    petId: p.petId, ownerId: p.mayWait.ownerId, species: p.mayWait.species, anchorAt: p.mayWait.occurredAt, excludeEventId: p.eventId, nowMs: p.mayWait.nowMs,
  })
  return Response.json(
    { success: true, floor: true, recommendation: 'worth_a_call', tier: writtenTier },
    { headers: CORS_HEADERS },
  )
}

// The event types whose log re-floors the vomits before it (spec §8.3, §8.6): lethargy (T3),
// a meal (a refusal is today's feline arm), and a vomit (a late-logged one counts for its
// neighbours).
export const REFLOOR_TRIGGER_TYPES = ['lethargy', 'meal', 'vomit'] as const
// Both ways from the trigger (adversarial D2): lethargy counts 24 h either side of a vomit
// (T3), so lethargy backdated before a vomit already logged must reach it; and a vomit
// logged late, backdated before its neighbours, must reach them (spec §8.6, amended v0.3).
// 72 h covers T8's three spans. The re-run is raise-only, so reading wider only reaches more
// vomits and can lower none.
export const REFLOOR_WINDOW_HOURS = 24
export const REFLOOR_VOMIT_WINDOW_HOURS = FLOOR_READ_HOURS

// The 24-hour re-run. Each vomit goes through this same pipeline as a 'floor' request with the
// caller's JWT, so it inherits every guard the floor-only mode has (the flag refusal, the
// ownership-scoped event read, CUL-1203's row check, never-lower) and makes no Storage
// download, no model call and no cap unit (pinned by the pipeline suite with a throwing
// Storage and model). Sequential, so two vomits of one bout never race each other's reads.
async function runRefloor<TAnalysis extends IncidentAnalysisBase, TFlag extends string>(
  descriptor: IncidentDescriptor<TAnalysis, TFlag>,
  req: Request,
  deps: PipelineDeps,
  authHeader: string,
  triggerEventId: string,
): Promise<Response> {
  const userClient = deps.userClient(authHeader)
  try {
    const { data: { user }, error: authErr } = await userClient.auth.getUser()
    if (authErr || !user) return Response.json({ error: 'Unauthorized' }, { status: 401, headers: CORS_HEADERS })

    const { data: trigger } = await userClient
      .from('events')
      .select('id, pet_id, event_type, occurred_at, pets(user_id, species)')
      .eq('id', triggerEventId)
      // No deleted_at filter (adversarial D4): a soft delete is a trigger (spec §8.3). Deleting
      // a meal rated All can raise the feline arm. Only the pet and the time are used, and
      // RLS scopes the read to the caller's pets.
      .maybeSingle()
    if (!trigger) return Response.json({ error: 'Event not found' }, { status: 404, headers: CORS_HEADERS })
    if (!(REFLOOR_TRIGGER_TYPES as readonly string[]).includes(trigger.event_type as string)) {
      return Response.json({ error: 'Event does not re-floor' }, { status: 400, headers: CORS_HEADERS })
    }
    const pet = (Array.isArray(trigger.pets) ? trigger.pets[0] : trigger.pets) as { user_id?: string | null; species?: string | null } | null
    const engineFlags = await readEngineFlags(userClient, typeof pet?.user_id === 'string' ? pet.user_id : null)
    if (!(descriptor.floorEngineKey && isEngineKeyOn(engineFlags, descriptor.floorEngineKey) && isEngineKeyOn(engineFlags, TIER_ENGINE_KEY))) {
      return Response.json({ success: true, skipped: 'floor_off' }, { headers: CORS_HEADERS })
    }

    const atMs = Date.parse(trigger.occurred_at as string)
    if (!Number.isFinite(atMs)) return Response.json({ success: true, refloored: 0 }, { headers: CORS_HEADERS })
    const reach = trigger.event_type === 'vomit' ? REFLOOR_VOMIT_WINDOW_HOURS : REFLOOR_WINDOW_HOURS
    const { data: vomits, error: vomitErr } = await userClient
      .from('events')
      .select('id, occurred_at')
      .eq('pet_id', trigger.pet_id as string)
      .in('event_type', descriptor.eventTypes)
      .is('deleted_at', null)
      .gte('occurred_at', new Date(atMs - reach * 3_600_000).toISOString())
      .lte('occurred_at', new Date(atMs + reach * 3_600_000).toISOString())
      .order('occurred_at', { ascending: true })
      .order('id', { ascending: true })
    if (vomitErr) throw new Error(`Re-floor read failed: ${vomitErr.message}`)

    const results: { event_id: string; status: number }[] = []
    for (const v of (vomits ?? []) as { id: string }[]) {
      const res = await runIncidentAnalysis(
        descriptor,
        new Request(req.url, {
          method: 'POST',
          headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
          body: JSON.stringify({ event_id: v.id, mode: 'floor' }),
        }),
        deps,
      )
      results.push({ event_id: v.id, status: res.status })
    }
    // A trigger can be the sign a stored TRUE was given without, on a vomit whose floor raised
    // nothing (no write, so no re-check of its own) or on a stool, which has no floor: re-check
    // every stored TRUE around it, lower-only (CUL-1628). The floor keys are on here, and with
    // them EN-3, so this is the same key set "may wait" needs.
    await revalidateMayWait(userClient, deps.adminClient(), {
      petId: trigger.pet_id as string,
      ownerId: typeof pet?.user_id === 'string' ? pet.user_id : null,
      species: typeof pet?.species === 'string' ? pet.species : 'unknown',
      anchorAt: trigger.occurred_at as string,
      excludeEventId: null,
      nowMs: Date.now(),
    })
    return Response.json({ success: true, refloored: results.length, results }, { headers: CORS_HEADERS })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`${descriptor.functionName} refloor error:`, message)
    return Response.json({ error: 'Re-floor failed', detail: message }, { status: 500, headers: CORS_HEADERS })
  }
}

export async function runIncidentAnalysis<TAnalysis extends IncidentAnalysisBase, TFlag extends string>(
  descriptor: IncidentDescriptor<TAnalysis, TFlag>,
  req: Request,
  deps: PipelineDeps = LIVE_PIPELINE_DEPS,
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers: CORS_HEADERS })
  }

  let body: RequestBody
  try {
    body = await req.json() as RequestBody
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400, headers: CORS_HEADERS })
  }
  if (!body.event_id || typeof body.event_id !== 'string') {
    return Response.json({ error: 'event_id required' }, { status: 400, headers: CORS_HEADERS })
  }
  const eventId = body.event_id
  // Transform-only opt-in (B-228 A8). Any non-`true` value keeps the shipped raw-for-small
  // fetch — so an untrusted/garbled body can only ever tighten the fetch, never loosen it.
  const forceTransform = body.transform_only === true
  // CUL-1835: the owner tapped for THIS photo's read (Read this photo, Allow on the record,
  // Re-run, Try again). Only the literal `true`; absent on every path the owner did not tap:
  // the record's mount, the log path, the photo-add re-read and Ask's photo read.
  const ownerTapped = body.owner_tap === true
  if (body.mode !== undefined && body.mode !== 'floor' && body.mode !== 'refloor') {
    return Response.json({ error: 'Unknown mode' }, { status: 400, headers: CORS_HEADERS })
  }
  if (body.mode !== undefined && !descriptor.floorEngineKey) {
    return Response.json({ error: 'This read has no floor-only mode' }, { status: 400, headers: CORS_HEADERS })
  }
  if (body.mode === 'refloor') return runRefloor(descriptor, req, deps, authHeader, eventId)
  const floorOnly = body.mode === 'floor'

  const userClient = deps.userClient(authHeader)
  const adminClient = deps.adminClient()

  // Known once the event loads; needed to write a valid failure row (the
  // table requires pet_id + incident_type NOT NULL).
  let petIdForFailure: string | null = null
  let incidentTypeForFailure: string | null = null
  // What the catch needs to keep an escalation this run already computed (CUL-815).
  // Declared out here because a `const` inside the try is out of scope in the catch,
  // which is how the contextual flags used to be lost.
  let petNameForFailure = 'your pet'
  let hasPhotoForFailure = false
  let contextualFlagsForFailure: TFlag[] = []
  let copyForFailure: IncidentCopy<TFlag> = descriptor.copy
  let computedRead: RescueRead<TFlag> | null = null
  // Whether `computedRead` is step 6-hold's (worked out before any stored row was read) and
  // not the write loop's own (CUL-2812). The catch adds a held read to a stored call's
  // finding instead of writing it in its place (rescueOverStoredCall).
  let computedReadIsHeld = false
  // The red-flag columns this run's photo read found present, for the catch's presence write
  // (CUL-2808). Empty until a photo read stands, and after a read that found none. Set as
  // soon as the parse stands, before any later step can throw (CUL-2812, step 6-hold).
  let presentColumnsForFailure: PresentRedFlagColumns | null = null
  // The stamps this run's words carry (engineStamps.ts). Out here for the same reason as
  // the rescue's inputs: the catch's rescue writes words, so it writes their stamps.
  let stampsForFailure: IncidentStamps | null = null
  // Whether this run writes tiers (EN-3), for the same reason: the rescue writes one.
  let tiersOnForFailure = false
  // EN-4's floor tier, for the same reason: a rescued call carries the tier the record earned.
  let minTierForFailure: FloorTier | undefined
  // The neighbours' re-check (CUL-1628), once the run knows its keys and its event.
  let revalidateForFailure: (() => Promise<number>) | null = null

  // The stored row, read with every column a write decision switches on. Read twice:
  // at step 3b for the cap branch, and again at step 9, because the vision call
  // between them takes 10-60s and a sibling run (Ask's A8 read holds no analysis-
  // chain claim) or an owner edit can land inside it. A read error throws (CUL-817).
  // pet_id: every decision on the row first checks it is this event's (CUL-1203).
  // updated_at: the version every write-back is held to (CUL-2773, rowVersionOf).
  // dismissed_at: a hold clears the owner's hide, so it has to know one is there (CUL-1323).
  // tier: every guard reads the louder of it and `recommendation` (EN-3, lib/incidentTier.ts).
  // may_wait and the columns its rule reads (CUL-1628): the stored FALSE is kept, and the stored
  // flags, payload and colour are evidence about this incident's photo (incidentMayWait.ts).
  const storedColumns = [...new Set([
    // read_text: the sentence a new reason is added to (rescueAddedToCall).
    'id', 'pet_id', 'updated_at', 'edited_at', 'status', 'recommendation', 'tier', 'dismissed_at', 'error', 'read_text',
    ...descriptor.redFlagColumns, ...(descriptor.afterReadColumns ?? []),
    ...MAY_WAIT_ANALYSIS_COLUMNS.filter((c) => c !== 'event_id' && c !== 'incident_type'),
  ])].join(', ')
  const readStoredRow = async (): Promise<StoredRow | null> =>
    existingRowOrThrow(
      await adminClient
        .from('event_ai_analysis')
        .select(storedColumns)
        .eq('event_id', eventId)
        .maybeSingle<StoredRow>(),
    )

  try {
    // 0. Verify the caller uid from the JWT (§4.6). record_ai_usage derives the
    //    uid inside its SECURITY DEFINER body, so this is defense-in-depth + a
    //    clean 401 (rather than an RPC RAISE surfacing as a 500) when the token is
    //    absent/expired. The reads below are already RLS-scoped by this same JWT.
    const { data: { user }, error: authErr } = await userClient.auth.getUser()
    if (authErr || !user) {
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers: CORS_HEADERS })
    }

    // 1. Load the event (ownership-scoped) and confirm it is an active event of
    //    this descriptor's type.
    const { data: event } = await userClient
      .from('events')
      .select('id, pet_id, event_type, occurred_at, created_at, deleted_at, pets(name, species, user_id)')
      .eq('id', eventId)
      .is('deleted_at', null)
      .maybeSingle()

    if (!event) {
      return Response.json({ error: 'Event not found' }, { status: 404, headers: CORS_HEADERS })
    }
    if (!descriptor.eventTypes.includes(event.event_type as string)) {
      return Response.json({ error: descriptor.wrongEventTypeMessage }, { status: 400, headers: CORS_HEADERS })
    }

    const pet = (Array.isArray(event.pets) ? event.pets[0] : event.pets) as
      | { name: string; species: string; user_id?: string | null }
      | null
    const petName = pet?.name ?? 'your pet'
    const species = pet?.species ?? 'unknown'
    const petId = event.pet_id as string
    const occurredAt = event.occurred_at as string
    // The row's incident_type reuses events.event_type (migration 013's
    // parameterization rule): 'vomit' for vomit; 'stool_normal'/'diarrhea' for stool.
    const incidentType = event.event_type as string
    petIdForFailure = petId
    incidentTypeForFailure = incidentType
    petNameForFailure = petName

    // 1b. The Engines v3 flag, for the record's OWNER (pets.user_id off the RLS-scoped
    //     read above), failing closed: a missing, malformed or unreadable row is off
    //     (engineFlags.ts). A failed read runs the flag-off engine and says so in the
    //     stamp (engine_flags '{}'), which is the truth about the run.
    const engineFlags = await readEngineFlags(userClient, typeof pet?.user_id === 'string' ? pet.user_id : null)
    const tiersOn = isEngineKeyOn(engineFlags, TIER_ENGINE_KEY)
    tiersOnForFailure = tiersOn
    // "May wait" (CUL-1628) can be TRUE only with EN-4's floor on as well: whether a call-now sign
    // sits around the read is the floor's question. Off, no may_wait read is made and every write
    // carries FALSE or NULL beside its tier; with the tier key off, no write names the column.
    const mayWaitOn = tiersOn && isEngineKeyOn(engineFlags, 'engines_v3_en4')
    const ownerId = typeof pet?.user_id === 'string' ? pet.user_id : null
    const revalidateNeighbours = (includeSelf = false) => mayWaitOn
      ? revalidateMayWait(userClient, adminClient, { petId, ownerId, species, anchorAt: occurredAt, excludeEventId: includeSelf ? null : eventId, nowMs: Date.now() })
      : Promise.resolve(0)
    revalidateForFailure = mayWaitOn ? () => revalidateNeighbours() : null

    // 1c. EN-4's floor-only mode (CUL-1134) runs only under its key AND the tier key (the
    //     floor's answer is a tier), for the owner. Refused here, before any read that could
    //     lead to a write: flag-off never runs the floor-only path (spec §8.10).
    const floorOn = !!descriptor.floorEngineKey && isEngineKeyOn(engineFlags, descriptor.floorEngineKey) && tiersOn
    if (floorOnly && !floorOn) {
      return Response.json({ success: true, skipped: 'floor_off' }, { headers: CORS_HEADERS })
    }

    // 2. Photo(s) for this event (ordered). May be empty (logged without a photo).
    const { data: attachments } = await userClient
      .from('event_attachments')
      // created_at: the database's upload stamp, for CUL-1835's tap rule (photoNeedsTap).
      .select('id, storage_path, created_at')
      .eq('event_id', eventId)
      .order('sort_order', { ascending: true })

    const photoPaths = (attachments ?? []).map((a) => a.storage_path as string)
    // The one key shape a photo of this pet may have (CUL-1456): the pet the ownership-scoped
    // read at step 1 returned, never a body value.
    const photoShape = eventPhotoShape(petId)
    const hasPhoto = photoPaths.length > 0
    hasPhotoForFailure = hasPhoto

    // 2b. The stamps every write of read words below carries (engineStamps.ts).
    const stamps = await buildIncidentStamps({
      attachmentIds: (attachments ?? []).map((a) => a.id),
      descriptorRuleVersion: descriptor.ruleVersion,
      engineFlags,
      model: descriptor.model,
      systemPrompt: descriptor.systemPrompt,
      tool: descriptor.tool,
      userMessageText: descriptor.userMessageText,
    })
    stampsForFailure = stamps

    // 3. Deterministic contextual flags FIRST (§5.4 step 2 — the reorder). These
    //    are DB reads, fully independent of the vision result (they already run
    //    for photo-less logs), so they compute BEFORE the model call and
    //    therefore SURVIVE the cap. This is what guarantees a capped /
    //    flagged-off incident still escalates when the context warrants it — the
    //    invariant the adversarial review must try to break.
    const contextRun = resolveContextualRun(
      await descriptor.computeContextualFlags(userClient, {
        eventId,
        petId,
        occurredAt,
        species,
        eventType: incidentType,
        engineFlags,
      }),
      descriptor.copy,
    )
    let contextualFlags = contextRun.flags
    let copy = contextRun.copy
    contextualFlagsForFailure = contextualFlags
    copyForFailure = copy
    let minTier = contextRun.minTier
    minTierForFailure = minTier

    // 3b. Existing analysis row — honors the never-clobber guard (B-028) in every
    //     write path below, and decides whether a cap/disabled STATE may be written
    //     (it must never bury an already-completed or owner-edited read). An
    //     unanswered read throws here, before the gate spends a unit (CUL-817); the
    //     catch then keeps the contextual flags just computed (CUL-815).
    const existing = await readStoredRow()
    // CUL-1203: a row filed under another pet is not this event's read, and every
    // decision below (existingRealAnalysis, the capped write) would otherwise be taken
    // on a stranger's row. Refused here, before the usage counter and before any
    // write — a direct return, so the catch's failure write never runs over it.
    // The client maps any non-2xx to its calm retry line; nothing new is shown.
    if (!analysisRowMatchesEvent(existing, petId)) {
      console.error(`${descriptor.functionName}: analysis row for event ${eventId} is filed under another pet; refusing to write`)
      return Response.json(
        { error: 'Analysis row does not belong to this event' },
        { status: 409, headers: CORS_HEADERS },
      )
    }
    // 3c. EN-4's floor-only run over a PHOTOGRAPHED event (CUL-1134). It never downloads the
    //     photo, never calls the model, never spends a cap unit (spec §8.2, §8.6): everything
    //     the photo said is already on the stored row. With no stored read the photo's own
    //     read has not run yet, and that read computes this same floor, so this run leaves it
    //     alone. A photo-less event goes on down the ordinary path, which makes none of those
    //     three calls without a photo (steps 4 and 6 run only `if (hasPhoto)`).
    if (floorOnly && hasPhoto) {
      if (!existing) {
        return Response.json({ success: true, skipped: 'photo_read_pending' }, { headers: CORS_HEADERS })
      }
      return await writeFloorOverStoredRead(descriptor, adminClient, {
        eventId, petId, incidentType, petName, contextualFlags, copy, minTier, existing, reread: readStoredRow, stamps,
        mayWait: { userClient, ownerId, species, occurredAt, nowMs: Date.now() },
      })
    }

    // A row holding an escalation is a real analysis whatever its STATUS says
    // (CUL-812; any escalation since CUL-1277) — `isRealAnalysis` carries the why.
    const existingRealAnalysis = isRealAnalysis(existing)

    // 4. Flag + cap gate (§5.4 step 3) — immediately before the vision call, AFTER
    //    the escalation-flag computation above. The cap/flag gate the MODEL CALL, so
    //    the gate only runs when there IS a photo to read: a photo-less log makes no
    //    vision call, so it burns no counter unit and takes the byte-identical
    //    pre-diff path (its contextual escalation still fires below via the "under
    //    cap" branch, and the descriptive-read flag is moot with no read to disable).
    //    Flag off ⇒ NO increment (a flagged-off call burns no unit). Flag on ⇒
    //    increment-then-check.
    //    The owner's consent comes first (CUL-552 PR 2): read through service_role, keyed
    //    on the uid step 0 verified, failing closed. Declined ⇒ no flag read, no increment,
    //    no download, no model call; the branch below still writes the escalation.
    let gate: GateState = { allow: true }
    if (hasPhoto) {
      //    The caller's yes counts only for the caller's own pet. Under today's RLS the two are
      //    always the same account; once a second person can reach a pet (B-292) the owner's
      //    answer must join the caller's (CUL-552 binding rule 3), so until then a mismatch
      //    fails closed rather than spending the caller's yes on someone else's pet.
      if (ownerId !== user.id || !(await readAiBoundaryConsent(adminClient, user.id))) {
        gate = { allow: false, reason: 'consent_declined' }
      } else if (
        !ownerTapped &&
        photoNeedsTap(
          event.created_at,
          (attachments ?? []).map((a) => a.created_at),
          await readConsentOnSince(adminClient, user.id),
          Date.now(),
        )
      ) {
        //  "Sent only if you tap" (CUL-1835, aiConsent.ts): logged before the current yes,
        //  and nobody tapped. Before the flag and the counter, like a decline: no unit spent.
        gate = { allow: false, reason: 'photo_predates_consent' }
      } else {
        const { flagEnabled, caps } = await readGateConfig(userClient, descriptor)
        const counts = flagEnabled ? await recordUsage(userClient, descriptor.functionKey, caps) : null
        gate = resolveGateState(flagEnabled, counts, caps)
      }
    }

    // 5. Capped or flagged off (§5.4 step 4): SKIP the vision call. The escalation
    //    floor still runs with NO visual flags (no model ran); a fired contextual
    //    flag STILL forces worth_a_call — never-reassure survives the cap BY
    //    CONSTRUCTION: there is no code path from "capped" to a reassuring verdict.
    if (!gate.allow) {
      const cappedRec = applyEscalationFloor({
        modelRecommendation: 'not_enough_to_say',
        appearsToShowSubject: false,
        hasPhoto,
        visualFlags: [],
        contextualFlags,
      })
      if (contextualFlags.length > 0) {
        // Escalation survives the cap → write a COMPLETED escalation row. CRITICAL
        // never-clobber guard (B-028; caught by adversarial + code review 2026-07-14):
        // this write carries analysis=null (no model ran), so a FULL write would null
        // the per-type structured clinical fields. So ANY existing row takes the
        // read-fields-only update (CUL-532's class, adversarial pass on PR-04b): an
        // edited or completed row holds facts that must survive, and a 'failed' or
        // 'pending' row can still hold a prior read's fresh red blood (a 529 flips
        // status and nothing else). This write has no structured data of its own to
        // contribute, so an existing row has nothing for it to overwrite and everything
        // for it to lose. Only a row that is not there takes the full write, where null
        // structured fields are correct (same as a photo-less escalation).
        // Decided over a row and held to its version, like step 9 (CUL-2773, RowVersion): the
        // consent and gate reads above sit between step 3b's read and this write, so an owner's
        // edit or a sibling's read can land inside them. A miss re-reads and decides again.
        let capRow = existing
        for (let attempt = 1; ; attempt++) {
          const row = capRow
          const preserveStructured = row !== null
          // What the photo already showed stays on the card (CUL-552 PR 2, adversarial pass):
          // with the owner's decline this branch is every withdrawn owner's re-read, and writing
          // `visual_flags: []` here replaced "fresh blood" with the context-only sentence.
          const kept = storedPhotoFinding(descriptor, row, row, contextualFlags)
          const readText = selectReadText(copy, {
            petName,
            recommendation: cappedRec, // worth_a_call
            contextualFlags: kept.contextual,
            visualFlags: kept.leadFlags,
            modelReadText: null,
            photoUnreadable: false,
            hasPhoto,
            // A stored call the model made itself (CUL-3122): the photo finding still leads.
            modelEscalated: storedModelEscalated(descriptor, row, { visualFlags: kept.visualFlags, storedContextual: kept.storedContextual, currentPhotoSetKey: stamps.photoSetKey }),
          })
          // A capped run read no photo, so it never carries leave to wait (CUL-1611: a settled read).
          const readFields: AnalysisReadFields<TFlag> = withMayWait(tieredReadFields({
            recommendation: cappedRec,
            read_text: readText,
            visual_flags: kept.visualFlags,
            contextual_flags: kept.contextual,
            status: 'completed',
            error: null,
          }, tiersOn, minTier), null, row?.may_wait)
          // Under the tier key a capped call never steps a louder stored call down (spec §1,
          // the PR-04b note): it keeps the stored tier of the row this write is held to.
          const readFieldsKept = keepLouderTier(snapshotStoredAnalysis(descriptor, row), readFields)
          const writeBack = buildAnalysisWriteBack({
            humanEdited: preserveStructured,
            eventId,
            petId,
            incidentType,
            structuredValues: descriptor.buildStructuredValues(null),
            readFields: readFieldsKept,
          })
          const wrote = await applyAnalysisWriteBack(adminClient, { eventId, petId }, writeBack, stamps, rowVersionOf(row))
          if (wrote.error) throw new Error(`DB write failed: ${wrote.error}`)
          if (!wrote.missed) break
          if (attempt >= WRITE_ATTEMPTS) throw new Error('DB write failed: the stored row kept changing under this read')
          console.info(`${descriptor.functionName}: the stored row changed before the write; deciding again (CUL-2773)`)
          capRow = await readStoredRow()
          if (!analysisRowMatchesEvent(capRow, petId)) {
            throw new Error('Analysis row does not belong to this event')
          }
        }
        await revalidateNeighbours()
      } else if (!existingRealAnalysis) {
        // No escalation AND no prior real analysis to protect → record the cap /
        // disabled STATE (§4.5) so the client renders its designed state (T2-4).
        // No recommendation, no read, no flags — nothing reassuring is written. A
        // pre-existing completed/edited analysis is left UNTOUCHED (the cap must
        // never downgrade a real read).
        // Held to the row it was decided on, like every other write here (CUL-2773): a
        // sibling's read or an owner's edit can land during the consent and gate reads
        // above, and the state must not be written over a row that became a real analysis
        // meanwhile. Over no row it is insert-only; over a row it is held to its version.
        // A miss re-reads and asks the same question of the row that is there now.
        const status = gatedStatus(gate)
        let stateRow = existing
        for (let attempt = 1; ; attempt++) {
          if (isRealAnalysis(stateRow)) break
          const version = rowVersionOf(stateRow)
          const { data: stated, error: writeError } = version === null
            ? await adminClient
              .from('event_ai_analysis')
              .upsert(
                { event_id: eventId, pet_id: petId, incident_type: incidentType, status, error: null },
                { onConflict: 'event_id', ignoreDuplicates: true },
              )
              .select('id')
            : await adminClient
              .from('event_ai_analysis')
              .update({ incident_type: incidentType, status, error: null })
              .eq('event_id', eventId)
              .eq('pet_id', petId)
              .eq('updated_at', version.updatedAt)
              .select('id')
          if (writeError) throw new Error(`DB write failed: ${writeError.message}`)
          if (stated && stated.length > 0) break
          // The state is a courtesy to the screen, never a finding: a row that keeps
          // moving keeps whatever its newer writers gave it.
          if (attempt >= WRITE_ATTEMPTS) {
            console.warn(`${descriptor.functionName}: the stored row kept changing; the ${status} state was not written`)
            break
          }
          console.info(`${descriptor.functionName}: the stored row changed before the write; deciding again (CUL-2773)`)
          stateRow = await readStoredRow()
          if (!analysisRowMatchesEvent(stateRow, petId)) {
            throw new Error('Analysis row does not belong to this event')
          }
        }
      }
      // else: capped/disabled, no new flags, but a real analysis already exists →
      // leave it exactly as-is (success, no write), save one column: a stored TRUE beside a
      // photo this run could not read is taken back (CUL-1628; adversarial pass, finding 3).
      else if (hasPhoto && existing?.may_wait === true) {
        const { error: lowerError } = await adminClient
          .from('event_ai_analysis')
          .update({ may_wait: null })
          .eq('event_id', eventId)
          .eq('pet_id', petId)
          .eq('may_wait', true)
        if (lowerError) throw new Error(`DB write failed: ${lowerError.message}`)
      }
      // This row may now be a refusing neighbour (an unread photo): re-check the TRUEs around it.
      // The escalation arm above re-checked already.
      if (contextualFlags.length === 0) await revalidateNeighbours()
      return Response.json(
        {
          success: true,
          gated: gate.reason,
          recommendation: contextualFlags.length > 0 ? cappedRec : null,
          contextual_flags: contextualFlags,
          visual_flags: [],
        },
        { headers: CORS_HEADERS },
      )
    }

    // 6. Under cap + enabled — the vision path. Only runs a usable photo through
    //    the model; an oversized/undecodable photo degrades to photoUnreadable.
    let analysis: TAnalysis | null = null
    let photoUnreadable = false
    // Photos actually sent to the model this run (≤ the event's attachment count).
    // Compared against photoPaths.length in step 7b to detect a PARTIAL read (B-203).
    let usableReadCount = 0
    if (hasPhoto) {
      // Fetch each photo at a size Claude can accept. An already-small object is
      // used as-is; an oversized one is re-fetched via server-side downscaling
      // (imgproxy) so we never base64-encode a multi-MB image (the 546 OOM) AND an
      // oversized photo still gets a real read instead of being skipped. Anything
      // we can't get under the cap becomes null → photoUnreadable (honest degrade,
      // never a crash). The raw-size guard lives in fetchUsableImageBlob, BEFORE
      // any encoding.
      const fetched = await Promise.all(
        photoPaths.slice(0, MAX_PHOTOS_PER_ANALYSIS).map((path) =>
          fetchUsableImageBlob(adminClient, path, photoShape, descriptor.functionName, forceTransform)
        ),
      )
      const usableBlobs = fetched.filter((b): b is Blob => b !== null)
      usableReadCount = usableBlobs.length
      if (usableBlobs.length === 0) {
        photoUnreadable = true // no photo we could get within Claude's size limit
      } else {
        const imageParts = await Promise.all(usableBlobs.map(blobToImagePart))
        try {
          analysis = await deps.vision(descriptor, imageParts)
          if (!analysis) throw new Error('Vision model did not return an analysis')
        } catch (visionErr) {
          const msg = visionErr instanceof Error ? visionErr.message : String(visionErr)
          // A Claude 400 means the image itself is unusable — undecodable format
          // (e.g. HEIC, which Claude can't read), corrupt, or a partial upload.
          // Degrade gracefully to the contextual floor with an honest "couldn't
          // read the photo" read rather than 500. Re-throw anything else
          // (transient Claude/network errors) so it's a real, retryable failure.
          if (msg.includes('Claude API error 400')) {
            console.warn(`${descriptor.functionName}: image unreadable, degrading:`, msg)
            photoUnreadable = true
          } else {
            throw visionErr
          }
        }
      }
    }

    // 6-hold. What the photo itself showed, kept for the catch the moment the parse stands
    //     (CUL-2812). Every step from here to the write can throw: the fresh stored-row read
    //     (by design, CUL-817), a row that turned into another pet's, the record's late pass,
    //     a descriptor's second look, the may-wait read. Before this the catch learned of the
    //     photo's finding only inside the write loop, so any of those throws left the plain
    //     failed state over a photo that showed blood. One rule for all of them: the finding
    //     is held before the step runs.
    //     Presence only, from the parse and the record's flags, with no stored row: the
    //     present red-flag columns, and the read the floor gives when it ESCALATES. A read
    //     that does not escalate is not held (absence is never carried, buildRescueRead), so
    //     this can never put a calm verdict on a failed run. The write loop replaces both
    //     with its own once it has decided over the row.
    // `flags`: the record's flags the held read stands beside (a missed attempt passes its own).
    const holdPhotoFinding = (flags: TFlag[] = contextualFlags): void => {
      if (!analysis) return
      // Everything worked out before anything is handed over, so a throw here hands over none.
      const present = presentRedFlagColumns(descriptor, descriptor.buildStructuredValues(analysis))
      // A hook whose additions need no complete read adds them here too, over no stored row,
      // so a throw before the write loop keeps the call it adds (CUL-1782, B1).
      const withAdded = contextRun.afterRead && contextRun.addsOnIncompleteRead && hasPhoto
        ? mergeAfterRead({ flags, copy }, contextRun.afterRead(analysis, null, copy))
        : null
      const heldFlags = withAdded?.flags ?? flags
      const heldCopy = withAdded?.copy ?? copy
      const held = parsedEscalation(descriptor, heldCopy, { analysis, petName, hasPhoto, contextualFlags: heldFlags })
      presentColumnsForFailure = present
      computedRead = held ? withRescueTier(held, tiersOn, minTier) : null
      computedReadIsHeld = true
      if (withAdded) {
        contextualFlagsForFailure = heldFlags
        copyForFailure = heldCopy
      }
    }
    holdPhotoFinding()

    // 6a. The FRESH read of the stored row step 9 decides on (see readStoredRow for why the
    //     vision call's window matters). Read here, straight after that call, so the post-read
    //     hook below reads the same row step 9 does: an owner edit that landed during the
    //     call is seen by both (adversarial round 3, R2c). Everything between here and step 9
    //     is pure, so the window step 9 guards is unchanged.
    const freshRow = await readStoredRow()
    // CUL-1203 again, on the fresh read: a row that is not this event's must not steer
    // a hold or a write. It can only appear mid-run if the event moved between one
    // owner's pets (CUL-882); throwing lands in the catch, which folds the mismatch into
    // "could not read" and writes nothing.
    if (!analysisRowMatchesEvent(freshRow, petId)) {
      throw new Error('Analysis row does not belong to this event')
    }

    // 6a'. EN-4 (CUL-1134, adversarial D3): the record's rules again, after the vision call.
    //     A lethargy or a vomit logged during the 10-60 s call is re-floored by its own log,
    //     but that re-floor skips this event (no stored row yet: `photo_read_pending`), so
    //     this run is the only one that can see it. Raise-only: flags are added, never
    //     dropped, and the floor's tier only moves up. Under the floor keys only, so every
    //     other run is exactly today's.
    if (floorOn) {
      const late = resolveContextualRun(
        await descriptor.computeContextualFlags(userClient, { eventId, petId, occurredAt, species, eventType: incidentType, engineFlags }),
        descriptor.copy,
      )
      const added = late.flags.filter((f) => !contextualFlags.includes(f))
      const lateRaises = !!late.minTier && (!minTier || tierRank(late.minTier) > tierRank(minTier))
      if (added.length > 0 || lateRaises) {
        contextualFlags = [...contextualFlags, ...added]
        copy = late.copy
        if (lateRaises) minTier = late.minTier
        contextualFlagsForFailure = contextualFlags
        copyForFailure = copy
        minTierForFailure = minTier
        // The held finding takes the late flags and tier too: raise-only, like the pass.
        holdPhotoFinding()
      }
    }

    const completeRead = analysis !== null && photoPaths.length > 0 && usableReadCount === photoPaths.length

    // Steps 6b to 9 run as ONE decision, held to the row it was made on (CUL-2773,
    // RowVersion). The fresh read is some awaits old by the time the write goes out (the
    // may-wait record read is one), and an owner's edit or a sibling run can commit inside
    // them. So the write names the version it decided over; if the row has moved it writes
    // nothing, and the run reads the row again and decides again, from the flags' second
    // look onward: an edit that landed now is seen by that look (an owner's "watery" keeps
    // the call a formed-stool read would withdraw), takes the read-fields-only branch (the
    // owner's values and edited_at stand), and an escalation that landed now holds. A row
    // that keeps moving ends the run in the catch, which writes no structured column.
    //
    // Every attempt starts from the same three inputs, none of which an attempt changes:
    // the flags and words the RECORD gave (steps 3 and 6a'), and the model's parse.
    const recordFlags = contextualFlags
    const recordCopy = copy
    const parsed = analysis
    let decidedRow = freshRow
    for (let attempt = 1; ; attempt++) {
      const row = decidedRow
      let contextualFlags = recordFlags
      let copy = recordCopy
      // A copy: step 8b gates `description` in place, and an attempt must not inherit the
      // last one's gate.
      let analysis: TAnalysis | null = parsed ? { ...parsed } : null

      // 6b. The flags' second look, once the photo is read (EN-7; ContextualRun.afterRead).
      //     Only on a COMPLETE read: every photo on the event reached the model and a parsed
      //     analysis came back. Anything less keeps every flag step 3 computed. The rescue
      //     takes the merged run, so a write that fails after this point keeps its result.
      //     A hook marked addsOnIncompleteRead also runs on a read short of complete, on an
      //     event with a photo, with nothing withdrawable (CUL-1782, B3).
      const addOnly = !completeRead && !!contextRun.addsOnIncompleteRead && photoPaths.length > 0
      if (contextRun.afterRead && (completeRead || addOnly)) {
        const merged = mergeAfterRead(
          { flags: contextualFlags, copy, withdrawable: completeRead && photoPaths.length === 1 ? contextRun.withdrawable : [] },
          contextRun.afterRead(analysis, row, copy),
        )
        contextualFlags = merged.flags
        copy = merged.copy
      }
      // The rescue takes this attempt's flags and words, so a write that FAILS after this
      // point keeps what was decided over the row. A write that MISSES gives them back
      // (below): the row has moved, so a withdrawal decided over it is no longer known true.
      contextualFlagsForFailure = contextualFlags
      copyForFailure = copy

      // 7. Escalation floor (contextual flags from step 3 + the model's visual flags).
      let visualFlags = analysis?.visual_flags ?? []
      let recommendation = applyEscalationFloor({
        modelRecommendation: analysis?.recommendation ?? 'not_enough_to_say',
        appearsToShowSubject: analysis ? descriptor.appearsToShowSubject(analysis) : false,
        hasPhoto,
        visualFlags,
        contextualFlags,
      })

      // 7b. Partial-read honesty (B-203 / CUL-298). If we could not read EVERY photo on
      //     the event and the photos we DID read did not escalate, we refuse to stand
      //     behind the benign result: an unseen frame could hold the red flag the
      //     readable ones lack, so a 'monitor' here would be a reassurance-on-absence,
      //     and its structured fields ("Blood: none visible", from a partial view) would
      //     carry that onto the card and the vet report. Collapse to the fully-unread
      //     shape — drop the analysis so the structured observations vanish (step 9's
      //     buildStructuredValues(null)) and the verdict + read become the honest
      //     not_enough_to_say. Any escalation already reached (worth_a_call — a visual
      //     flag the photos surfaced, the model's own call, or a contextual flag
      //     computed from the record) is always kept: the floor at step 7 runs FIRST, so
      //     presence has already escalated before this guard inspects the verdict.
      const partialReadCollapsed = shouldCollapsePartialRead({ usableCount: usableReadCount, totalCount: photoPaths.length, recommendation })
      if (partialReadCollapsed) {
        analysis = null
        visualFlags = []
        recommendation = 'not_enough_to_say'
      }

      // 8. Read text — the load-bearing never-reassure selection (B-060), pure + tested.
      // The model's free text reaches the owner ONLY on the worth_a_call (visual-flag)
      // escalation path; the monitor / no-flag path is a deterministic template, so a
      // single sample can never assert an all-clear (the n=1 invariant, made structural
      // after a denylist proved too leaky to be the net — adversarial review 2026-06-24).
      // The model's own call counts as a photo finding only on a photo it says shows the
      // subject: a not-vomit photo is never described as holding one. One value for the words
      // and the rescue (CUL-3110), so the two cannot drift.
      const modelEscalated = !!analysis && descriptor.appearsToShowSubject(analysis) && analysis.recommendation === 'worth_a_call'
      const readText = selectReadText(copy, {
        petName,
        recommendation,
        contextualFlags,
        visualFlags,
        modelReadText: analysis?.read_text ?? null,
        photoUnreadable,
        hasPhoto,
        modelEscalated,
      })

      // 8b. Post-floor gate on the model's free-text `description` (CUL-152 / B-179 — see
      // selectDescription). read_text is re-gated post-floor by selectReadText above;
      // `description` is a structured column written straight from the parse, so it needs
      // this second gate to inherit the same never-reassure guarantee. Mutating analysis
      // nulls BOTH the description column AND ai_raw_payload (= analysis) together, so the
      // owner-edit diff baseline (extract*EditableFromPayload) stays consistent (Pattern 7).
      // Closes the model-self-escalated-but-floor-downgraded leak the parse gate alone missed.
      if (analysis) {
        analysis.description = selectDescription({
          modelDescription: analysis.description,
          recommendation,
          contextualFlags,
          photoUnreadable,
        })
      }

      const status = recommendation === 'not_enough_to_say' ? 'uncertain' : 'completed'

      // From here the run has a verdict of its own; if the write below fails, the catch
      // keeps it when it escalates (CUL-815's variant: a visual escalation this run found
      // over a stored 'monitor', lost to a failed write-back).
      computedRead = withRescueTier(
        { recommendation, read_text: readText, visual_flags: visualFlags, contextual_flags: contextualFlags, modelEscalated },
        tiersOn,
        minTier,
      )
      computedReadIsHeld = false

      // 9. Write-back. Never clobbers a human-edited row (Pattern 7), never lowers a
      // stored escalation, never takes a stored red flag off the record
      // (resolveReanalysisWrite). Decided on a FRESH read of the row, not step 3b's: see
      // readStoredRow for why that window matters.
      const tieredFields: AnalysisReadFields<TFlag> = tieredReadFields({
        recommendation,
        read_text: readText,
        visual_flags: visualFlags,
        contextual_flags: contextualFlags,
        status,
        error: null,
      }, tiersOn, minTier)
      if (tieredFields.tier) {
        console.info(`${descriptor.functionName}: tier ${tieredFields.tier} (${tierReasonOf({ ...tieredFields, tier: tieredFields.tier })})`)
      }

      // Under the tier key the payload names the photo set this read READ (all of it, or null):
      // the one key a neighbour's "may wait" check can trust to mean "these photos were read"
      // (incidentMayWait.ts, photoReadSettled). Flag-off, the payload is today's, byte for byte.
      const structuredValues = descriptor.buildStructuredValues(
        analysis && tiersOn
          ? { ...analysis, [READ_PHOTO_SET_KEY]: completeRead && !partialReadCollapsed ? stamps.photoSetKey : null }
          : analysis,
      )

      // If no write below lands, the catch still puts this read's present red flags on the
      // record (CUL-2808). Presence only: a read that found none hands the catch nothing.
      presentColumnsForFailure = presentRedFlagColumns(descriptor, analysis ? structuredValues : null)

      // 8c. "May wait" (CUL-1628), on a call today only, decided over this run's read, the fresh
      //     stored row and the record around the incident (incidentMayWait.ts). Settled means every
      //     photo was read and shows the subject; a photo-less log is settled by having none.
      const settledRun = !hasPhoto || (completeRead && !partialReadCollapsed && !photoUnreadable && !!analysis && descriptor.appearsToShowSubject(analysis))

      const decidedOn = rowVersionOf(row)
      const runInput = (record: MayWaitRecord | null): MayWaitInput => ({
        floorOn: mayWaitOn,
        write: { incidentType, tier: tieredFields.tier, contextualFlags, visualFlags, status },
        run: { settled: settledRun, modelCalled: !!analysis && analysis.recommendation === 'worth_a_call', columns: analysis ? structuredValues : null },
        stored: row,
        record,
      })
      const readFields = withMayWait(
        tieredFields,
        tieredFields.tier === undefined
          ? null
          : await decideMayWait(runInput, () => readMayWaitRecord(userClient, { petId, ownerId, eventId, anchorAt: occurredAt, species, nowMs: Date.now() })),
        row?.may_wait,
      )
      const stored = snapshotStoredAnalysis(descriptor, row)
      const writeBack = resolveReanalysisWrite({
        stored,
        eventId,
        petId,
        incidentType,
        structuredValues,
        readComplete: !photoUnreadable && !partialReadCollapsed,
        nextPresentFlags: descriptor.presentFlagsFromStructured(structuredValues),
        readFields,
        holdLowersMayWaitTo: photoEvidenceRefuses(runInput(null)) ? false : null,
      })

      // A hold writes no stamp: the words it keeps are an earlier run's (engineStamps.ts).
      if (writeBack.mode === 'hold') {
        // A hold is decided over a stored escalation, so there is always a row and a version.
        if (!decidedOn) throw new Error('A hold was decided over no stored row')
        const settled = writeBack.values
          ? await updateAnalysisRow(adminClient, { eventId, petId }, writeBack.values, decidedOn.updatedAt)
          : { error: null, missed: false }
        if (settled.error) throw new Error(`DB write failed: ${settled.error}`)
        if (!settled.missed) {
          console.info(`${descriptor.functionName}: held a stored escalation over a calmer read (CUL-1201)`)
          // No flags in the body: this run's are what it saw, not what the row holds, and
          // every caller re-reads the row rather than trusting a response (lib/analysis.ts,
          // ask/index.ts runLivePhotoRead).
          return Response.json(
            { success: true, held: true, recommendation: stored?.recommendation ?? null },
            { headers: CORS_HEADERS },
          )
        }
      } else {
        const wrote = await applyAnalysisWriteBack(adminClient, { eventId, petId }, writeBack, stamps, decidedOn)
        if (wrote.error) throw new Error(`DB write failed: ${wrote.error}`)
        if (!wrote.missed) {
          // This read may be the sign a neighbour's TRUE was given without: re-check them (lower-only).
          // A TRUE this write just carried is re-checked too, against the record as it stands after
          // the write: a neighbour's read that landed between this run's decision and its write
          // re-checked before the TRUE existed (adversarial pass, finding 5).
          await revalidateNeighbours(writeBack.values.may_wait === true)
          return Response.json(
            { success: true, recommendation, contextual_flags: contextualFlags, visual_flags: visualFlags },
            { headers: CORS_HEADERS },
          )
        }
      }

      // Missed: the row moved between the decision and the write. Nothing was written.
      // Until the next attempt has taken its own second look, the catch must not rescue
      // from this one's WITHDRAWAL: a flag it withdrew was withdrawn over a row that is gone,
      // and the row there now may be an owner's correction that keeps the call (adversarial
      // pass 2 on CUL-2773: three misses, the owner's "watery" landing last, and the failed
      // frame carried no call). So every flag the RECORD gave comes back. A flag the second
      // look ADDED stays (the hook may add, ContextualRun): dropping it could drop the call.
      // The verdict this attempt kept for the catch carried its flags as well, and
      // buildRescueRead prefers it, so the catch is handed the photo's own finding again,
      // beside the same flags (CUL-2812).
      const keptForCatch = [...recordFlags, ...contextualFlags.filter((f) => !recordFlags.includes(f))]
      contextualFlagsForFailure = keptForCatch
      copyForFailure = recordCopy
      computedRead = null
      holdPhotoFinding(keptForCatch)
      if (attempt >= WRITE_ATTEMPTS) throw new Error('DB write failed: the stored row kept changing under this read')
      console.info(`${descriptor.functionName}: the stored row changed before the write; deciding again (CUL-2773)`)
      decidedRow = await readStoredRow()
      if (!analysisRowMatchesEvent(decidedRow, petId)) {
        throw new Error('Analysis row does not belong to this event')
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`${descriptor.functionName} error:`, message)

    // Best-effort failure write so the detail screen can surface a retry CTA —
    // EXCEPT over an escalation the record already earned, which is preserved and
    // only annotated with the error. The rule, and why it is asymmetric, is on
    // buildFailureWrite.
    // Re-read the row HERE rather than reusing step 3b's copy. Step 3b runs before
    // the vision call, so by the time we reach this catch its answer is 10-60s old,
    // and two things can have happened inside that window: this run's own later
    // write-backs, and a SIBLING invocation's (Ask's A8 live read runs in a separate
    // process and holds no analysis-chain claim, so CUL-801's in-memory claim cannot
    // serialize it). Reading at the moment of the write decision is the only version
    // of this check whose window is worth nothing. A read error is not "no row" — it
    // fails closed in buildFailureWrite.
    // It reads the red-flag columns too, so a stored red flag under a calm verdict is
    // kept visible rather than hidden behind the retry frame (buildFailureWrite).
    // A failed read leaves this row a refusing neighbour (an unread photo, an error): re-check the
    // TRUEs around it, lower-only and best-effort, before the failure write (CUL-1628).
    if (revalidateForFailure) await revalidateForFailure()
    const rescueRead = withRescueTier(
      buildRescueRead(copyForFailure, {
        computed: computedRead,
        contextualFlags: contextualFlagsForFailure,
        petName: petNameForFailure,
        hasPhoto: hasPhotoForFailure,
      }),
      tiersOnForFailure,
      minTierForFailure,
    )
    // Decided over the catch's own re-read and held to its version (CUL-2805). A rescue that
    // misses re-reads and decides again, as every held write does: the row may have moved
    // without escalating (a neighbour lowering may_wait, an owner's edit, a sibling's calm
    // read), and a final skip there would drop the escalation this run computed. Over a row
    // whose call is as loud as the rescue's or louder the next decision is the error-only note,
    // unless this run found a new reason (CUL-3210);
    // over a quieter one, the rescue again (CUL-2811).
    // After WRITE_ATTEMPTS held misses the rescue is held to the row's CONTENT instead: it lands
    // only over a row whose call is quieter than its own (applyFailureWrite, CUL-2808).
    for (let attempt = 1; ; attempt++) {
      let latest: StoredAnalysis | null = null
      let latestReadFailed = false
      let latestVersion: RowVersion = null
      let latestStoredRow: StoredRow | null = null
      if (petIdForFailure && incidentTypeForFailure) {
        const { data: latestRow, error: latestErr } = await adminClient
          .from('event_ai_analysis')
          .select(storedColumns)
          .eq('event_id', eventId)
          .maybeSingle<StoredRow>()
        latest = snapshotStoredAnalysis(descriptor, latestRow ?? null)
        latestStoredRow = latestRow ?? null
        // CUL-1203, the same rule as step 3b: a row filed under another pet is not
        // this event's, so its recommendation must not steer the failure write. It
        // folds into "could not read" on purpose — buildFailureWrite then writes
        // nothing, which is the fail-closed answer for a row we will not touch.
        latestReadFailed = !!latestErr || !analysisRowMatchesEvent(latestRow ?? null, petIdForFailure)
        // A row that came back with no updated_at has no version to hold, so it folds into
        // "could not read" (rowVersionOf fails closed): skipped, never sent unconditionally.
        if (!latestReadFailed) {
          try {
            latestVersion = rowVersionOf(latestRow ?? null)
          } catch {
            latestReadFailed = true
          }
        }
      }

      // What this row says now. Over a finished read, the rescue keeps the stored photo finding:
      // over a call (CUL-2811), and over a completed quiet read (CUL-2815), which now keeps its
      // status and so still counts as assessed. A record-only rescue there would write
      // `visual_flags: []` over a calm read that cached a red flag.
      const latestRank = latest ? effectiveTierRank(latest) : TIER_RANK.quiet
      const latestReadIsCurrent = completedReadIsCurrentFor(latestStoredRow, stampsForFailure?.photoSetKey ?? null)
      // Over a calm finished read only a rescue built from the record alone is rebuilt: this
      // run's own computed escalation (a photo finding, or the model's own call with no flag)
      // carries the words for the photo, and the rebuild reads "the model escalated" off the
      // stored calm row, so it would drop "in this photo" (adversarial pass 2).
      const rescueIsRecordOnly = !(computedRead && isEscalationVerdict(computedRead.recommendation))
      // No louder than the stored call: that call stands, so the rescue is only ever added to it
      // (CUL-3210), whichever step this run got to.
      const rescueIsLouder = !!rescueRead && rescueRank(rescueRead) > latestRank
      const addition = rescueRead && latestStoredRow && latestRank !== TIER_RANK.quiet && !rescueIsLouder
        ? rescueAddedToCall(descriptor, copyForFailure, rescueRead, latestStoredRow, { petName: petNameForFailure, hasPhoto: hasPhotoForFailure, currentPhotoSetKey: stampsForFailure?.photoSetKey ?? null })
        : null
      const rescueForRow = addition ?? (rescueRead && latestStoredRow && (latestRank !== TIER_RANK.quiet || (rescueIsRecordOnly && holdsFinishedRead(latest, latestReadIsCurrent)))
        ? rescueOverStoredCall(descriptor, copyForFailure, rescueRead, latestStoredRow, { petName: petNameForFailure, hasPhoto: hasPhotoForFailure, heldBeforeRow: computedReadIsHeld, currentPhotoSetKey: stampsForFailure?.photoSetKey ?? null })
        : rescueRead)
      const decidedOver = {
        existing: latest,
        existingReadFailed: latestReadFailed,
        floorOnly,
        completedReadIsCurrent: latestReadIsCurrent,
        tiersOn: tiersOnForFailure,
        eventId,
        petId: petIdForFailure,
        incidentType: incidentTypeForFailure,
        message,
        stamps: stampsForFailure,
      }
      const failureWrite = buildFailureWrite({ ...decidedOver, rescue: rescueForRow, rescueAddsReason: addition !== null })
      // Best-effort, as before: a failure write that fails is not re-reported. It is
      // keyed on the event's pet like every other update (CUL-1203); buildFailureWrite
      // returns 'skip' whenever petIdForFailure is null, so the guard below is a
      // narrowing for the type checker, never a second decision.
      if (failureWrite.mode === 'error-only' && petIdForFailure) {
        // Unconditional (null): it notes the error and decides nothing about the row's contents.
        await updateAnalysisRow(adminClient, { eventId, petId: petIdForFailure }, failureWrite.values, null)
      } else if ((failureWrite.mode === 'upsert' || failureWrite.mode === 'rescue') && petIdForFailure) {
        // Past WRITE_ATTEMPTS held misses over a row, the rescue is held to the row's CONTENT
        // (and the leave to wait it read), not to a version: a row that only keeps moving
        // still gets it. The content is "no louder than the row this was decided over": the
        // rescue outranks that row (`rescueIsLouder`), so a call as loud as the rescue or
        // louder that landed since the read is never written over; and a rescue shaped for a
        // quiet row never lands over a call, whose photo finding it does not carry.
        // A rescue no louder than the stored call (CUL-3210) stays held to the version on every
        // try: over a call the content-held write raises the call alone, which here is nothing.
        const contentHeld = failureWrite.mode === 'rescue' && rescueIsLouder && attempt > WRITE_ATTEMPTS && latestVersion !== null
        // Over a call, the content-held write raises the call only: the flags and words the
        // rescue copied from the row it read are true of that version alone (raiseOnlyValues).
        const wrote = await applyFailureWrite(
          adminClient,
          { eventId, petId: petIdForFailure },
          failureWrite,
          contentHeld
            ? {
              quieterThan: (latestRank + 1) as TierRank,
              mayWait: latest?.mayWait ?? null,
              raiseOnly: latestRank !== TIER_RANK.quiet,
              held: heldContentOf(latestStoredRow),
            }
            : latestVersion,
        )
        if (wrote.missed && failureWrite.mode === 'rescue') {
          // Bounded: a row that still refuses after as many content-held tries as version-held
          // ones was seen holding a call no quieter at each of them, and keeps what it holds.
          if (attempt < WRITE_ATTEMPTS * 2) continue
          console.warn(`${descriptor.functionName}: the stored row kept changing; the rescue was not written (CUL-2808)`)
        } else if (wrote.missed) {
          // The plain failed state is final on a miss: a newer read stands over "couldn't finish".
          console.info(`${descriptor.functionName}: the stored row changed before the failure write; left it as it stands (CUL-2805)`)
        }
        // The new reason did not land over the stored call (six misses, or the write failed): the
        // failure is still noted, as it is over a call for the same reason (CUL-3210).
        if (addition && (wrote.missed || wrote.error)) {
          const note = buildFailureWrite({ ...decidedOver, rescue: null, rescueAddsReason: false })
          if (note.mode === 'error-only') await updateAnalysisRow(adminClient, { eventId, petId: petIdForFailure }, note.values, null)
        }
      }
      break
    }

    // The presence write (CUL-2808), after the failure write so a row that write just made
    // takes it too, and whatever that write decided: the rescue, the error-only note, a miss, a skip.
    // Best-effort like the failure write.
    if (petIdForFailure && presentColumnsForFailure && presentColumnsForFailure.length > 0) {
      try {
        const presence = await writePresentRedFlags(adminClient, { eventId, petId: petIdForFailure }, presentColumnsForFailure)
        if (presence.error) console.error(`${descriptor.functionName}: the presence write failed: ${presence.error}`)
        if (presence.landed) {
          // A red flag on this row refuses leave to wait: take back a TRUE a sibling's read
          // gave it in the gap, and re-check the neighbours against the row as it now stands.
          await adminClient
            .from('event_ai_analysis')
            .update({ may_wait: null })
            .eq('event_id', eventId)
            .eq('pet_id', petIdForFailure)
            .eq('may_wait', true)
          if (revalidateForFailure) await revalidateForFailure()
        }
      } catch (presenceErr) {
        console.error(`${descriptor.functionName}: the presence write failed:`, presenceErr instanceof Error ? presenceErr.message : String(presenceErr))
      }
    }

    return Response.json(
      { error: 'Analysis failed', detail: message },
      { status: 500, headers: CORS_HEADERS },
    )
  }
}
