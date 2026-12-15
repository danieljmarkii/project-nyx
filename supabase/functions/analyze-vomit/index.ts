// Supabase Edge Function — analyze-vomit
// Per-incident AI analysis for vomit events (B-027, under B-013).
//
// One Claude Sonnet vision call produces, from a single photo:
//   (1) a plain-language description + structured clinical fields, and
//   (2) an n=1 interpretive read ("based on this one instance, worry?").
// Results are cached to the event_ai_analysis row for this event.
//
// Dr. Chen's non-negotiable asymmetry: the read ESCALATES on the PRESENCE
// of a red flag → 'worth_a_call' (never a diagnosis); it NEVER reassures
// on the ABSENCE of one. The recommendation enum has no reassuring value.
//
// Escalation = context-assembled floor (PM 2026-05-24):
//   - VISUAL flags (blood, suspected foreign material) come from the photo:
//     derived from the model's structured fields (blood_present,
//     foreign_material_present) and unioned with the model's own array, so
//     a flag the model drops still escalates (CUL-534, stool parity);
//   - this function computes CONTEXTUAL flags (repeated vomiting, feline
//     reduced intake, concurrent lethargy) deterministically from
//     events+meals, and they FORCE 'worth_a_call' regardless of the photo
//     — the model cannot downgrade them. This is what catches the
//     clear-foam-but-cat-hasn't-eaten case and protects photo-less logs.
//
// Since B-247 PR 2 (D2, ratified 2026-07-16) the pipeline itself — auth,
// cap/flag gate, image handling, vision call, escalation floor, never-clobber
// write-back — lives in _shared/incident-analysis.ts, and this file is the
// VOMIT DESCRIPTOR: the enums, tool schema, system prompt, contextual-flag
// SQL, owner-facing copy, and Track-2 keys. The thin wrappers below keep the
// pure helpers' shipped signatures — this file is index.test.ts's import
// surface, and that suite passing UNMODIFIED is the refactor's regression
// proof (PR 2 AC). Reads are ownership-scoped via the caller's JWT (RLS);
// storage download and the write-back use the service role (trusted pipeline).

import {
  RECOMMENDATIONS,
  type Recommendation,
  type ClaudeResponse,
  type SupabaseClient,
  type FunctionCaps,
  type IncidentCopy,
  type IncidentDescriptor,
  type ContextualRun,
  type AnalysisWriteBack,
  type AnalysisReadFields as IncidentAnalysisReadFields,
  getToolUseInput,
  sanitizeEnum,
  sanitizeEnumArray,
  applyEscalationFloor as applyIncidentEscalationFloor,
  selectReadText as selectIncidentReadText,
  buildAnalysisWriteBack as buildIncidentAnalysisWriteBack,
  runIncidentAnalysis,
  hasFloorVisual,
} from '../_shared/incident-analysis.ts'
import { MEAL_BOWL_SELECT } from '../_shared/mealBowl.ts'
import { isEngineKeyOn, type EngineFlags } from '../_shared/engineFlags.ts'
import { meetsVomitRepeatRuleAt } from '../_shared/vomitRepeat.ts'
import type { FloorResult, FloorTier } from '../../../lib/incidentFloor.ts'
import { parseFreeFedIntakeSpans } from '../../../lib/freeFedIntake.ts'
import {
  buildFloor,
  buildVomitContext,
  floorIsOn,
  floorReadWindows,
  vomitAnchoredReads,
  vomitContextWindows,
  type ContextInput,
  type IntakeAnswerRow,
  type IntakeRecord,
  type FloorRows,
  type VomitContextRows,
} from './context.ts'

// The incident-agnostic pure helpers moved to the shared pipeline module in the
// D2 refactor; re-export them — and their parameter/return types, i.e. the full
// shipped signatures, of which index.test.ts consumes a subset — under their
// historical names so this file remains vomit's single import surface.
export {
  detectImageMediaType,
  bytesToBase64,
  resolveGateState,
  resolveFlagValue,
  resolveCaps,
  selectDescription,
} from '../_shared/incident-analysis.ts'
export type { FunctionCaps, GateState, AnalysisWriteBack } from '../_shared/incident-analysis.ts'

// ── Clinical thresholds (Dr. Chen, 2026-05-24) ────────────────────────────────
// The repeat rule (two within 4 h, three within 24 h) lives in _shared/vomitRepeat.ts,
// one predicate shared with analyze-stool's EN-7 check (Engines v3 PR-26, C-34).
// The context windows (feline intake, lethargy, the intake-tracking baseline) and the
// derivation over them live in ./context.ts, the pure builder (Engines v3 PR-11a).

// ── Enum vocabularies (must match the DB enums in migration 013) ──────────────
const COLOURS = ['clear', 'white', 'yellow', 'green', 'brown', 'tan', 'pink_red', 'dark_red', 'black_coffee_ground', 'mixed', 'unsure'] as const
const CONTENTS = ['undigested_food', 'partially_digested_food', 'bile', 'foam', 'liquid_only', 'grass_or_plant', 'hair', 'unsure'] as const
const CONSISTENCIES = ['watery', 'foamy', 'mucoid_slimy', 'soft_formed', 'chunky', 'unsure'] as const
const BLOOD = ['none_visible', 'fresh_red', 'coffee_ground', 'unsure'] as const
const TRISTATE = ['yes', 'no', 'unsure'] as const
const VISUAL_FLAGS = ['blood', 'suspected_foreign_material'] as const

// 'plant_material' (CUL-1782): plant in a cat's vomit, added after the read (plantContextualRun).
type ContextualFlag = 'repeated_vomiting' | 'feline_reduced_intake' | 'concurrent_lethargy' | 'plant_material'

// ── Types ─────────────────────────────────────────────────────────────────────

interface VomitToolInput {
  appears_to_show_vomit?: boolean
  colour?: string
  contents?: string[]
  consistency?: string
  blood_present?: string
  bile_present?: string
  foreign_material_present?: string
  foreign_material_note?: string
  description?: string
  visual_flags?: string[]
  recommendation?: string
  read_text?: string
  confidence?: Record<string, number>
}

// Normalised structured output of the vision call.
export interface VomitAnalysis {
  appears_to_show_vomit: boolean
  colour: string | null
  contents: string[] | null
  consistency: string | null
  blood_present: string | null
  bile_present: string | null
  foreign_material_present: string | null
  foreign_material_note: string | null
  description: string | null
  visual_flags: string[]
  recommendation: Recommendation
  read_text: string | null
  confidence: Record<string, number> | null
}

// ── Vision tool schema ──────────────────────────────────────────────────────────
// Tool use forces structured JSON. The model returns 'unsure' (not a guess)
// for any field it cannot read — carried from the food extraction prompt rule.

const ANALYZE_TOOL = {
  name: 'analyze_vomit',
  description:
    'Record structured observations and a single-instance owner-facing read for one photo of pet vomit. ' +
    'Return "unsure" for any field not clearly visible — never guess.',
  input_schema: {
    type: 'object',
    properties: {
      appears_to_show_vomit: {
        type: 'boolean',
        description: 'True only if the photo plausibly shows pet vomit. False if it shows something else (the pet, food, stool, an empty floor, etc.).',
      },
      colour: { type: 'string', enum: COLOURS, description: 'Dominant colour of the vomit.' },
      contents: {
        type: 'array',
        items: { type: 'string', enum: CONTENTS },
        description: 'Visible material in the vomit (may be several). Do NOT include blood or foreign material here — those have dedicated fields.',
      },
      consistency: { type: 'string', enum: CONSISTENCIES, description: 'Overall consistency.' },
      blood_present: {
        type: 'string',
        enum: BLOOD,
        description: 'fresh_red = bright/red blood; coffee_ground = dark, granular digested blood; none_visible = no blood seen; unsure if not legible.',
      },
      bile_present: { type: 'string', enum: TRISTATE, description: 'Yellow/green bile visible?' },
      foreign_material_present: { type: 'string', enum: TRISTATE, description: 'Anything that is not food/bile/foam — fabric, plastic, string, bone, plant matter that looks non-dietary?' },
      foreign_material_note: { type: 'string', description: 'Short plain description of the suspected foreign material, only if foreign_material_present = yes.' },
      description: {
        type: 'string',
        description: 'One or two calm, plain-language sentences describing what is visible. Owner-facing. No jargon, no diagnosis, no exclamation marks.',
      },
      visual_flags: {
        type: 'array',
        items: { type: 'string', enum: VISUAL_FLAGS },
        description: 'Set "blood" if blood_present is fresh_red or coffee_ground; set "suspected_foreign_material" if foreign_material_present is yes.',
      },
      recommendation: {
        type: 'string',
        enum: RECOMMENDATIONS,
        description:
          "worth_a_call = a visible red flag is present (blood or foreign material); monitor = this photo shows nothing obviously concerning ON ITS OWN; " +
          "not_enough_to_say = the photo is unclear or does not appear to show vomit. NEVER choose a value that reassures the owner the pet is well.",
      },
      read_text: {
        type: 'string',
        description:
          'One or two sentences, owner-facing, matching the recommendation. For worth_a_call, name the visible concern plainly and calmly suggest a vet call. ' +
          'For monitor, do NOT comment on the absence of red flags (never "nothing concerning/alarming", "looks fine/normal", or "all clear"): instead state plainly ' +
          'what IS visible in this one photo, then one calm forward-looking line — what to keep an eye on and that the vet is the best call if the owner is worried or it recurs. ' +
          'No diagnosis, no treatment, no exclamation marks; never say or imply the pet is fine/okay/healthy/normal.',
      },
      confidence: {
        type: 'object',
        description: 'Per-field legibility confidence 0.0–1.0.',
        properties: {
          colour: { type: 'number', minimum: 0, maximum: 1 },
          contents: { type: 'number', minimum: 0, maximum: 1 },
          consistency: { type: 'number', minimum: 0, maximum: 1 },
          blood_present: { type: 'number', minimum: 0, maximum: 1 },
          bile_present: { type: 'number', minimum: 0, maximum: 1 },
          foreign_material_present: { type: 'number', minimum: 0, maximum: 1 },
        },
      },
    },
    required: ['appears_to_show_vomit', 'recommendation'],
  },
}

const SYSTEM_PROMPT =
  'You are a veterinary triage assistant analysing a single photo of pet vomit, logged by a pet owner. ' +
  'You produce two things from this one photo: (1) factual structured fields describing what is visible, and ' +
  '(2) a brief, calm owner-facing read of this single instance. Hard rules: ' +
  '(1) You are looking at ONE instance. You never diagnose, never name a disease or condition, never suggest treatment, medication, or dosing. ' +
  '(2) You may flag the PRESENCE of something visibly concerning — visible blood (fresh red or coffee-ground/digested), or material that does not look like food — ' +
  'and when present, recommend the owner call their vet. You phrase this calmly, without alarm. ' +
  '(3) You NEVER reassure based on the absence of a visible problem — absence of a visible red flag does not mean the pet is well, and is never an all-clear. ' +
  'When you see no red flag, do NOT comment on that absence at all: do not say a photo looks fine/normal/okay, that there is nothing concerning or alarming, or that there is nothing to worry about. ' +
  'Instead, describe plainly what IS visible in this one photo, then give a single calm, forward-looking line — what to keep an eye on (e.g. if it happens again, or the pet seems unwell or off their food), and that the vet is the best call if the owner is worried. ' +
  'Never say or imply the pet is "fine", "okay", "healthy", or "normal". ' +
  '(4) For any structured field not clearly visible, return "unsure" — never guess. Set confidence to reflect legibility. ' +
  '(5) If the photo does not appear to show vomit, set appears_to_show_vomit=false, leave fields "unsure", and recommend not_enough_to_say. ' +
  '(6) Plain owner language, not clinical jargon ("blood" not "haematemesis", "something that is not food" not "foreign body"). No exclamation marks. ' +
  'Call the analyze_vomit tool with your findings.'

// ── Pure helpers (exported for unit tests — see index.test.ts) ────────────────

// Normalises the tool_use block into a VomitAnalysis. Bad/hallucinated enum
// values are dropped to null rather than tripping the DB enum on write.
export function parseAnalysisToolResult(response: ClaudeResponse): VomitAnalysis | null {
  const input = getToolUseInput(response, 'analyze_vomit') as VomitToolInput | null
  if (!input) return null

  const appears = input.appears_to_show_vomit === true
  const contents = sanitizeEnumArray(input.contents, CONTENTS)
  const modelRecommendation = sanitizeEnum(input.recommendation, RECOMMENDATIONS) as Recommendation | null
  const recommendation = (modelRecommendation ?? 'not_enough_to_say') as Recommendation
  const bloodPresent = sanitizeEnum(input.blood_present, BLOOD)
  const foreignPresent = sanitizeEnum(input.foreign_material_present, TRISTATE)

  // Escalating visual flags are DERIVED from the structured clinical fields, then
  // unioned with any the model set — NEVER the model's array alone (CUL-534; the
  // analyze-stool template, its adversarial ①, 2026-07-17). A model that records
  // blood_present = fresh_red / coffee_ground, or foreign_material_present = yes, but
  // drops the flag from visual_flags AND self-selects monitor would otherwise get
  // "Keep an eye out" beside its own "Blood: Coffee-ground" row. Deriving here makes the
  // floor escalate on the PRESENCE of the recorded finding, so a fresh read's card agrees
  // with the readers that already derive from these fields (generate-signal
  // deriveIncidentFlags, generate-report unionPresentFlags, ask derivePresentFlags —
  // clinical-guardrails Pattern 9). It derives from the MODEL's fields, not an owner's
  // edited ones: a re-run over an edited row still takes its verdict from the fresh read
  // (CUL-409). It deliberately derives even when appears_to_show_vomit is false: every
  // reader escalates on these fields without checking it, as stool's floor does, and a
  // wrong call costs a phone call where a missed haematemesis does not. Present-only: 'unsure' and 'none_visible' derive nothing (an unsure
  // blood read is CUL-240's soft trigger, never a floor-forcing flag), so this can only
  // ADD escalations. The model's own read_text / description stay gated on the model's
  // self-escalation below, so a derived escalation surfaces the deterministic
  // visualFlagFallback, never prose the model wrote for a monitor read.
  const visualFlags = Array.from(new Set(sanitizeEnumArray(input.visual_flags, VISUAL_FLAGS)))
  if ((bloodPresent === 'fresh_red' || bloodPresent === 'coffee_ground') && !visualFlags.includes('blood')) {
    visualFlags.push('blood')
  }
  if (foreignPresent === 'yes' && !visualFlags.includes('suspected_foreign_material')) {
    visualFlags.push('suspected_foreign_material')
  }

  // B-060 / clinical-guardrails Ambiguity #2 (CUL-152 / B-179): the model emits TWO
  // free-text fields — read_text AND description — and both reach the owner (the
  // detail screen's "What's visible", the `ask` surface, and once Step 9 renders it
  // the vet report). Both are therefore the n=1 reassurance-on-absence vector: a
  // "looks like a totally normal hairball, nothing concerning" surfacing on a benign
  // read. So surface EITHER only when the model ITSELF escalated (its own
  // worth_a_call — a present-concern read, the safe "escalate on presence"
  // direction). On monitor / not_enough_to_say — and on a floor-forced escalation the
  // model did NOT self-call (a contextual flag) — the model wrote its prose for a
  // non-escalation, so null both here; the deterministic template (read_text, via
  // selectReadText) and the structured clinical rows (description) carry the facts
  // instead. Gating at PARSE lands the null in BOTH the column and ai_raw_payload, so
  // the owner-edit diff (extractEditableFromPayload) stays consistent and every
  // downstream consumer is safe by construction. Mirrors analyze-stool's read_text
  // guard exactly; a strip/post-filter denylist was tried and rejected (too leaky —
  // adversarial review 2026-06-24), so the guarantee is structural, not lexical.
  const modelSelfEscalated = modelRecommendation === 'worth_a_call'
  const readText = modelSelfEscalated && typeof input.read_text === 'string' ? input.read_text : null
  const description = modelSelfEscalated && typeof input.description === 'string' ? input.description : null

  return {
    appears_to_show_vomit: appears,
    colour: sanitizeEnum(input.colour, COLOURS),
    contents: contents.length > 0 ? contents : null,
    consistency: sanitizeEnum(input.consistency, CONSISTENCIES),
    blood_present: bloodPresent,
    bile_present: sanitizeEnum(input.bile_present, TRISTATE),
    foreign_material_present: foreignPresent,
    // foreign_material_note is model-authored free text, left ungated at parse: it is a
    // short factual fragment description consumed by the structured-fields path (the owner
    // editor and the 'yes'-tier detail/report render), not an n=1 "read". It is NOT true
    // that the model writes it only on 'yes' — CUL-240 (B-042) found it populated on
    // 'unsure' too (real rows). So a consumer must NOT infer foreign_material_present ===
    // 'yes' from a non-null note (gate on the enum, never the note), and must NOT surface
    // the RAW note on a non-worth_a_call card (clinical-guardrails Pattern 10 — model free
    // text rides only the self-escalated path; the 'unsure' detail row shows a deterministic
    // label, never this string).
    foreign_material_note: typeof input.foreign_material_note === 'string' ? input.foreign_material_note : null,
    description,
    visual_flags: visualFlags,
    recommendation,
    read_text: readText,
    confidence: input.confidence && typeof input.confidence === 'object' ? input.confidence : null,
  }
}

// The context shape moved to the pure builder with its derivation; re-exported so this
// file stays the suite's single import surface.
export type { ContextInput } from './context.ts'

export function computeContextualFlags(input: ContextInput): ContextualFlag[] {
  const flags: ContextualFlag[] = []

  if (meetsVomitRepeatRuleAt(input.recentVomitTimes, input.thisEventOccurredAt)) {
    flags.push('repeated_vomiting')
  }

  // Cat + vomiting + no full/most meal within the window. Only for owners who
  // track intake, so absence-of-log never masquerades as anorexia.
  // EN-5 (engines_v3_en5): when its step ran, its answer decides the arm (context.ts
  // EN5_CONTEXT_STEP: unrated meals are unknown). Absent, the shipped rule stands.
  const felineIntake = input.en5IntakeFires ?? (input.tracksIntake && !input.hasRecentPositiveIntake)
  if (input.species === 'cat' && felineIntake) {
    flags.push('feline_reduced_intake')
  }

  if (input.hasRecentLethargy) {
    flags.push('concurrent_lethargy')
  }

  return flags
}

// The escalation floor. Contextual and visual flags both force worth_a_call;
// no-photo / not-vomit collapses to not_enough_to_say; otherwise monitor.
// There is intentionally no path to a reassuring verdict. The mechanism is
// framework-owned (_shared/incident-analysis.ts — a descriptor cannot weaken
// it); this wrapper keeps vomit's shipped signature for the test suite.
export function applyEscalationFloor(params: {
  modelRecommendation: Recommendation
  appearsToShowVomit: boolean
  hasPhoto: boolean
  visualFlags: string[]
  contextualFlags: ContextualFlag[]
}): Recommendation {
  return applyIncidentEscalationFloor({
    modelRecommendation: params.modelRecommendation,
    appearsToShowSubject: params.appearsToShowVomit,
    hasPhoto: params.hasPhoto,
    visualFlags: params.visualFlags,
    contextualFlags: params.contextualFlags,
  })
}

// When contextual flags fire, the model's photo-only read may have (honestly)
// said "nothing concerning" — which now contradicts the forced worth_a_call.
// Replace it with a specific, calm read that names the contextual reason.
// Highest-acuity flag wins. Plain language, pet name, no diagnosis, no alarm.
// `direct` (CUL-2682): the photo beside the context shows a floor sign (blood, foreign
// material), so the read is a floor read and its context line says the floor's words.
export function buildContextualReadText(petName: string, flags: ContextualFlag[], direct = false): string {
  const p = petName || 'Your pet'
  if (flags.includes('feline_reduced_intake')) {
    // CUL-2668 (CUL-2654 D4): a cat off food is the floor, so it says the floor's words.
    return `${p} has been vomiting and hasn't eaten a full meal recently. In a cat, that combination is reason to call your vet today.`
  }
  if (flags.includes('repeated_vomiting')) {
    return direct
      ? `${p} has thrown up more than once in a short window. Together with the photo, that's worth a call to your vet today.`
      : `${p} has thrown up more than once in a short window. Repeated vomiting like that is worth a call to your vet.`
  }
  return direct
    ? `${p} has also been low on energy around this. Together with the photo, that's worth a call to your vet today.`
    : `${p} has also been low on energy around this. Together, that's worth a quick call to your vet.`
}

function buildNoFlagReadText(petName: string, hasPhoto: boolean): string {
  const p = petName || 'your pet'
  const lead = hasPhoto
    ? "There's not much I can read from this one on its own."
    : "Without a photo there's not much I can read from this one on its own."
  return `${lead} If you're worried about ${p}, your vet is the best call.`
}

// ── B-060 + CUL-152/B-179: the n=1 free text never reassures on the ABSENCE of a red flag ─
// Dr. Chen / clinical-guardrails Pattern 1: a single sample may ESCALATE on the
// presence of a visible flag, never reassure on its absence (absence ≠ wellness —
// the foam-cat hepatic-lipidosis miss). The model emits TWO free-text owner-facing
// strings — read_text AND description — and both are the reassurance-on-absence
// vector. The guarantee is STRUCTURAL, not lexical, in two layers:
//   (1) parseAnalysisToolResult nulls BOTH fields unless the model ITSELF escalated
//       (modelRecommendation === 'worth_a_call' — a present-concern read, the safe
//       direction). This is the whole guard for description, and it also closes a case
//       selectReadText alone missed: a model that sets a visual flag but self-selects
//       monitor with a soft read (CUL-152 / B-179).
//   (2) selectReadText's ORDER (shared module) then makes read_text a deterministic
//       template on every non-self-escalation path (monitor, contextual escalation,
//       unreadable), never the model's words — these templates are the vomit copy.
// (A regex denylist was tried and rejected: it can't enumerate the open vocabulary of
// "the model asserted wellness" — ~86% miss while nuking legitimate concern reads;
// adversarial review 2026-06-24.)

// monitor: a clear photo with no visible/contextual flag. One sample is never an
// all-clear, so this acknowledges the limit and stays forward-looking — it does NOT
// comment on the absence of concern.
function buildMonitorReadText(petName: string): string {
  const p = petName || 'your pet'
  return `A single photo on its own can't tell you how ${p} is doing. Keep an eye on ${p} — if it happens again, or ${p} seems unwell or goes off food, your vet is the best call.`
}

// What the photo showed, from the visual flags alone (never the model's words). With no
// flag, the model's own worth_a_call is the finding, named without a noun it did not give.
function seenInPhoto(visualFlags: string[]): string {
  const hasBlood = visualFlags.includes('blood')
  const hasForeign = visualFlags.includes('suspected_foreign_material')
  return hasBlood && hasForeign
    ? "what looks like blood, and something that doesn't look like food,"
    : hasBlood
      ? 'what looks like blood'
      : hasForeign
        ? "something that doesn't look like food"
        : 'something worth a closer look'
}

// Escalation on a visual flag (model-raised or derived from the structured fields,
// CUL-534), used when the model didn't write its own escalation read. Names the present
// concern plainly (the safe direction) and routes to the vet. CUL-2668 (inventory §3b): blood
// or something that isn't food is the floor and names its clock, "today"; the model's own call
// with no flag ("something worth a closer look") keeps the shipped words.
// The floor-sign predicate is the shared module's (CUL-2682), re-exported for this suite.
export { hasFloorVisual }

export function buildVisualFlagReadText(petName: string, visualFlags: string[]): string {
  const p = petName || 'your pet'
  return hasFloorVisual(visualFlags)
    ? `I can see ${seenInPhoto(visualFlags)} in this photo. That's worth a call to your vet today.`
    : `I can see ${seenInPhoto(visualFlags)} in this photo. That's worth a call to your vet about ${p}.`
}

// Photo present but unreadable (oversize / undecodable format). Honest about the
// failure, never reassures, routes to the vet.
function buildPhotoUnreadableReadText(petName: string): string {
  const p = petName || 'your pet'
  return `I couldn't read this photo — it may be too large or in a format I can't open. Try replacing it with a fresh shot and I'll take another look. If you're worried about ${p}, your vet is the best call.`
}

// The vomit templates handed to the shared pipeline. Every string here is
// covered by the reassurance-word regex test (Pattern 8) in index.test.ts.
const VOMIT_COPY: IncidentCopy<ContextualFlag> = {
  contextual: (petName, flags) => buildContextualReadText(petName, flags),
  photoUnreadable: buildPhotoUnreadableReadText,
  monitor: buildMonitorReadText,
  visualFlagFallback: buildVisualFlagReadText,
  noFlag: buildNoFlagReadText,
  // CUL-2682: a floor sign in the photo leads and the context keeps the floor's words. Any
  // other photo finding keeps the shipped contextual line, word for word.
  contextualWithPhotoFinding: (petName, flags, visualFlags) =>
    hasFloorVisual(visualFlags)
      ? `I can see ${seenInPhoto(visualFlags)} in this photo. ${buildContextualReadText(petName, flags, true)}`
      : buildContextualReadText(petName, flags),
}

// ── EN-0's copy (CUL-1130): the read states the record, anchored to the vomit ──────────
// Runs only with engines_v3_en0 on for the record's owner (vomitContextualRun below);
// flag-off every read is VOMIT_COPY's, word for word.
//
// The intake template no longer concludes. The shipped "hasn't eaten a full meal
// recently" was false wherever meals were logged but not rated (the 9/4 read had four,
// the 9/22 read six), and "recently" was measured from whenever the read ran. This one
// says what the record held when the read ran, in the app's own rating words, over the
// window that fired ("before this vomit", or the 24 h before the read when only the
// read-time half fired). Every clause is pinned to the vomit or to the read's own moment,
// so the words stay true once stored; none is relative to the day the owner reads them
// (critique GAP-1). The escalation is unchanged: the
// feline flag still forces worth_a_call.
// EN-5's sentences (CUL-1722): the same past tense, pinned to the read, over RATED meals only.
// Each says how many meals carried a rating and how many more had none, so an unrated meal is
// stated as unknown rather than folded into "didn't eat" or left out of the count unseen.
function count(n: number, one: string, many: string): string {
  return n === 1 ? `one ${one}` : `${n} ${many}`
}
function unratedClause(record: IntakeRecord): string {
  const unrated = record.mealsLogged - (record.mealsRated ?? 0)
  if (unrated <= 0) return ''
  return unrated === 1 ? ' Another one had no rating.' : ` Another ${unrated} had no rating.`
}
function en5IntakeRecordSentence(p: string, record: IntakeRecord): string {
  if (record.window === 'answer') {
    // The owner's own answer (PR-30q). Pinned to the vomit, never to a clock the server does
    // not hold: the question named an hour a day before the vomit, in the owner's zone. And
    // pinned to the READ, like every sentence here ("When I read this"): a stored call is held
    // over a later, quieter run (never lowered), so the words it keeps must stay true after
    // the owner changes her answer (the privacy pass on PR-30q, attack 5). These words may
    // reach Ask, which relays a read's words: ruled A by the PM, 2026-10-10 (CUL-1724). Ask
    // still never reads intake_checks itself (guards/intakeChecks.test.ts).
    if (record.answerForm === 'free_fed') return `When I read this, you'd said you had seen ${p} refuse food since the day before this vomit.`
    if (record.answer === 'a_little') return `When I read this, you'd said ${p} had eaten only a little since the day before this vomit.`
    return `When I read this, you'd said ${p} hadn't eaten a meal since the day before this vomit.`
  }
  const rated = record.mealsRated ?? 0
  if (record.window === 'last_rated') {
    const word = record.rating === 'picked' ? 'Picked' : 'Refused'
    const hours = record.hoursBefore ?? 0
    const when =
      hours < 1 ? 'less than an hour' : hours === 1 ? 'about an hour' : hours < 48 ? `about ${hours} hours` : `about ${Math.round(hours / 24)} days`
    const aside = record.setAside ? ', not counting treats or free-fed bowls' : ''
    const n = record.unratedSince ?? 0
    // Bounded by the vomit, like the count it states (round 5, S3).
    const since = n === 0 ? '' : n === 1 ? ' One meal logged after it, before this vomit, had no rating.' : ` ${n} meals logged after it, before this vomit, had no rating.`
    return `The last rated meal logged for ${p} before this vomit${aside}, ${when} earlier, was marked ${word}.${since}`
  }
  if (record.window === 'noticed') {
    // Anchored to the instant the predicate fired, never to the read alone: a cat that refused
    // twice before the vomit and ate after it is described as she was before the vomit.
    const k = record.refusedOrPicked ?? 0
    const lastN = `the last ${count(rated, 'rated meal', 'rated meals')}`
    if (record.at === 'vomit') return `Of ${lastN} logged for ${p} before this vomit, ${k} had been marked Refused or Picked.`
    if (record.at === 'after_vomit_24h') return `Of ${lastN} logged for ${p} by 24 hours after this vomit, ${k} had been marked Refused or Picked.`
    return `When I read this, ${k} of ${lastN} logged for ${p} had been marked Refused or Picked.`
  }
  const span =
    record.window === 'before_vomit'
      ? 'in the 24 hours before this vomit'
      : record.window === 'after_vomit'
        ? record.cappedAt24h ? 'in the 24 hours after this vomit' : 'since this vomit'
        : 'in the 24 hours before then'
  const verb = record.window !== 'before_vomit' ? 'had been' : rated === 1 ? 'was' : 'were'
  const tail = rated === 1 ? "and it wasn't marked Most or All." : 'and none was marked Most or All.'
  return `When I read this, ${count(rated, 'rated meal', 'rated meals')} ${verb} logged for ${p} ${span}, ${tail}${unratedClause(record)}`
}

function intakeRecordSentence(p: string, record: IntakeRecord): string {
  if (record.mealsRated !== undefined) return en5IntakeRecordSentence(p, record)
  // Past tense, pinned to the moment of the read: a meal back-filled later cannot make it
  // false (the adversarial pass on this PR: "are logged" went false beside a held
  // escalation once the morning's meals landed).
  if (record.window === 'before_vomit') {
    const span = 'in the 24 hours before this vomit'
    if (record.mealsLogged === 0) return `When I read this, no meals were logged for ${p} ${span}.`
    if (record.mealsLogged === 1) return `When I read this, one meal was logged for ${p} ${span}, and it wasn't marked Most or All.`
    return `When I read this, ${record.mealsLogged} meals were logged for ${p} ${span}, and none was marked Most or All.`
  }
  const span = 'in the 24 hours before then'
  if (record.mealsLogged === 0) return `When I read this, no meals had been logged for ${p} ${span}.`
  if (record.mealsLogged === 1) return `When I read this, one meal had been logged for ${p} ${span}, and it wasn't marked Most or All.`
  return `When I read this, ${record.mealsLogged} meals had been logged for ${p} ${span}, and none was marked Most or All.`
}

export function buildEn0ContextualReadText(petName: string, flags: ContextualFlag[], intakeRecord?: IntakeRecord, direct = false): string {
  if (flags.includes('feline_reduced_intake')) {
    const p = petName || 'your pet'
    // EN0_CONTEXT_STEP sets the record whenever this flag can fire; the line after `??`
    // is the defensive form, still a statement about the log, never a conclusion.
    const record = intakeRecord
      ? intakeRecordSentence(p, intakeRecord)
      : `The meal log doesn't show ${p} eating most or all of a meal around this vomit.`
    // CUL-2668 (CUL-2654 D4): the floor's words.
    return `${record} In a cat that's vomiting, call your vet today.`
  }
  return buildContextualReadText(petName, flags, direct)
}

// A contextual escalation over a photo that escalated on its own: the photo finding leads,
// named from the visual flags by the same template the visual-only read uses, then the
// context. On 9/22 the possible foreign material went unsaid behind the intake sentence.
export function buildEn0PhotoFirstReadText(
  petName: string,
  flags: ContextualFlag[],
  visualFlags: string[],
  intakeRecord?: IntakeRecord,
): string {
  // A floor sign keeps the floor's words in the context line too (CUL-2682).
  return `I can see ${seenInPhoto(visualFlags)} in this photo. ${buildEn0ContextualReadText(petName, flags, intakeRecord, hasFloorVisual(visualFlags))}`
}

export function en0VomitCopy(context: ContextInput): IncidentCopy<ContextualFlag> {
  return {
    ...VOMIT_COPY,
    contextual: (petName, flags) => buildEn0ContextualReadText(petName, flags, context.intakeRecord),
    contextualWithPhotoFinding: (petName, flags, visualFlags) =>
      buildEn0PhotoFirstReadText(petName, flags, visualFlags, context.intakeRecord),
  }
}

// The flags, and flag-on the copy their words come from. The same key gates the context
// step (context.ts) and this copy; flag-off returns the flags alone, so the pipeline uses
// VOMIT_COPY exactly as before.
export function vomitContextualRun(
  context: ContextInput,
  engineFlags: EngineFlags,
): ContextualFlag[] | ContextualRun<ContextualFlag, VomitAnalysis> {
  const flags = computeContextualFlags(context)
  // EN-5 states its record through EN-0's copy: the shipped "hasn't eaten a full meal
  // recently" is the conclusion both exist to stop drawing.
  const en0 = isEngineKeyOn(engineFlags, 'engines_v3_en0') || isEngineKeyOn(engineFlags, 'engines_v3_en5')
  // EN-4: `floor` is set only when its keys are on (assembleContext), and adds only when it
  // names a tier, so every other run is exactly the one above.
  if (context.floor?.tier) {
    const base = en0 ? en0VomitCopy(context) : VOMIT_COPY
    return withPlantRule(context.species, {
      flags: [...flags, ...floorFlags(context.floor).filter((f) => !flags.includes(f))],
      copy: en4VomitCopy(base, context.floor),
      minTier: context.floor.tier,
    })
  }
  return withPlantRule(context.species, { flags, copy: en0 ? en0VomitCopy(context) : VOMIT_COPY })
}

// ── The plant line (CUL-1782; the T18 stopgap, ruled R1a R2a R3B R4 on 2026-12-15) ───────────
// Plant in a cat's vomit usually follows ordinary grass eating, but a lily (pollen or vase water
// alone) can cost a cat its kidneys within days, owners rarely know which plants they have, and
// neither the model nor the owner can name the species from a photo. So every cat plant read is
// call today (T18's "else" row: the flag forces worth_a_call, the map writes call_today) and its
// words name the call-now condition, with an unsure owner on the call-now side ("any chance").
// Call now itself waits for the question row: a photo cannot raise a tier past the map from here.
//
// PRESENT-ONLY. The rule reads plant from the parse or the owner's stored contents, whichever
// says present, and nothing is said when neither does: an absent plant is never evidence against
// a lily (no template here or elsewhere mentions plants without one). Species "other" takes the
// cat line (team call, errs loud); a dog keeps its verdict and its calm read gains a plant line.
// Every string is a template (Pattern 10), covered by Pattern 8 in index.test.ts.
export const PLANT_FLAG = 'plant_material' as const satisfies ContextualFlag
const PLANT_CONTENT = 'grass_or_plant'

function lilySentences(p: string): string {
  return `If there's any chance ${p} got near a lily, even pollen or a vase of water, call your vet now: lilies can harm a cat's kidneys, and early treatment matters.`
}

/** The cat read when plant is the only reason (R4, signed 2026-12-15). */
export function buildCatPlantReadText(petName: string): string {
  const p = petName || 'your pet'
  return `There's plant material in this photo. ${lilySentences(p)} If not, it's worth a call to your vet today.`
}

/** The lily sentences beside another reason, which already carries the call. */
export function buildCatPlantCompanion(petName: string): string {
  return `There's also plant material in this photo. ${lilySentences(petName || 'your pet')}`
}

/** The dog's calm read when the photo shows plant (R4): its verdict is unchanged. */
export function buildDogPlantReadText(petName: string): string {
  const p = petName || 'your pet'
  return `There's plant material in this photo. If ${p} may have chewed a houseplant, a bouquet or garden bulbs, call your vet, since some are toxic to dogs. Otherwise keep an eye on ${p}: if it happens again, or ${p} seems unwell or goes off food, your vet is the best call.`
}

/** The flag's words over any copy. Wraps every copy this function hands out, so a later capped
 *  or floor-only run over a stored plant flag still says it, never another flag's sentence. */
export function plantAwareCopy(base: IncidentCopy<ContextualFlag>): IncidentCopy<ContextualFlag> {
  const without = (flags: ContextualFlag[]) => flags.filter((f) => f !== PLANT_FLAG)
  return {
    ...base,
    contextual: (petName, flags) => {
      if (!flags.includes(PLANT_FLAG)) return base.contextual(petName, flags)
      const others = without(flags)
      return others.length === 0 ? buildCatPlantReadText(petName) : `${base.contextual(petName, others)} ${buildCatPlantCompanion(petName)}`
    },
    contextualWithPhotoFinding: (petName, flags, visualFlags) => {
      const withPhoto = (fs: ContextualFlag[]) =>
        base.contextualWithPhotoFinding ? base.contextualWithPhotoFinding(petName, fs, visualFlags) : base.contextual(petName, fs)
      if (!flags.includes(PLANT_FLAG)) return withPhoto(flags)
      const others = without(flags)
      // Plant beside a floor sign in the photo: the sign leads with its own clock ("today"). Beside
      // the model's own call alone, whose words name no clock, the plant read stands whole, so
      // the read keeps its "today" (adversarial pass 1, B2).
      if (others.length === 0) {
        return hasFloorVisual(visualFlags)
          ? `${base.visualFlagFallback(petName, visualFlags)} ${buildCatPlantCompanion(petName)}`
          : buildCatPlantReadText(petName)
      }
      return `${withPhoto(others)} ${buildCatPlantCompanion(petName)}`
    },
  }
}

function contentsSayPlant(value: unknown): boolean {
  if (Array.isArray(value)) return value.includes(PLANT_CONTENT)
  if (typeof value === 'string') {
    // PostgREST hands an enum array back as an array; a text form ('{a,b}' or JSON) is read too.
    return value.split(/[{},"\[\]\s]+/).includes(PLANT_CONTENT)
  }
  return false
}

/** Plant on the read: the model's contents or the owner's stored ones (present-only). */
export function readShowsPlant(analysis: Pick<VomitAnalysis, 'contents'> | null, stored: Record<string, unknown> | null): boolean {
  return contentsSayPlant(analysis?.contents) || contentsSayPlant(stored?.contents)
}

/** The run with the plant rule attached: every copy plant-aware, and after a complete read a cat
 *  (or species "other") with plant gains the flag, a dog its calm plant line. */
export function withPlantRule(
  species: string,
  run: ContextualRun<ContextualFlag, VomitAnalysis>,
): ContextualRun<ContextualFlag, VomitAnalysis> {
  const copy = plantAwareCopy(run.copy)
  return {
    ...run,
    copy,
    // Adding the flag is louder only, so it needs neither a complete read nor a stored row: a
    // partly read or unreadable photo, and the held read a throw falls back on, add it too (B1, B3).
    addsOnIncompleteRead: true,
    // `current` is the copy the pipeline holds at this point, which the late pass may have raised
    // past this run's own (EN-4 lethargy landing during the read). The hook keeps those words, and
    // only a dog's calm line changes (B5).
    afterRead: (analysis, stored, current) => {
      const words = current ?? copy
      if (!readShowsPlant(analysis, stored)) return { flags: run.flags, copy: words }
      if (species === 'dog') return { flags: run.flags, copy: { ...words, monitor: buildDogPlantReadText } }
      return { flags: run.flags.includes(PLANT_FLAG) ? run.flags : [...run.flags, PLANT_FLAG], copy: words }
    },
  }
}

// ── EN-4's floor (Engines v3 PR-28, CUL-1134) ───────────────────────────────────────
// The floor RAISES through the flags the read already knows, so the verdict stays
// worth_a_call and installed builds (which read only `recommendation` and the flags) keep
// today's words; the new tier rides beside it. Every count row is repeated vomiting, and T3 is
// lethargy beside the vomit: no new flag value, nothing a shipped reader cannot render.
const FLOOR_FLAG: Readonly<Record<FloorResult['rows'][number], ContextualFlag>> = {
  T1: 'repeated_vomiting',
  T2: 'repeated_vomiting',
  T3: 'concurrent_lethargy',
  T6: 'repeated_vomiting',
  T7: 'repeated_vomiting',
  T8: 'repeated_vomiting',
}

export function floorFlags(floor: FloorResult): ContextualFlag[] {
  return [...new Set(floor.rows.map((r) => FLOOR_FLAG[r]))]
}

// The floor's words: what the record holds, then why it matters, and never a clock that goes
// stale (the chip and the record's action line carry how soon through the tier-word map, and
// resolve it against the clock; a stored sentence cannot). "Vomits logged" and times thrown up,
// never "episodes" (GAP-10). Pattern 8 covers every sentence (index.test.ts).
// CUL-2668 (CUL-2654 D2, R-1): T1, T2 and T3 are call now, the floor, and keep "needs a call".
// T6, T7 and T8 are deferential (clinical-guardrails Pattern 11: soften the verb, keep the
// clock, keep the reason): "the kind of thing vets like to hear about the same day". "The same
// day" is relative to the vomiting, so it stays true however late the read is opened.
// `direct`: the photo beside the count shows a floor sign (blood, foreign material), so the read
// is a floor read and its count sentence keeps the direct words too (adversarial pass 1, B2), with
// the floor's clock, "today": these rows are call today, and §R exempts only call now (CUL-2682).
export function floorSentence(petName: string, floor: FloorResult, row: FloorResult['rows'][number], direct = false): string {
  const p = petName || 'Your pet'
  // The deferential close, or (direct) the shipped "needs a call to your vet." that keeps the floor.
  const close = (deferential: string, shipped: string) => (direct ? shipped : deferential)
  switch (row) {
    case 'T1':
      return `${p} has thrown up ${floor.counts.burst} times within about half an hour. That many close together needs a call to your vet.`
    case 'T2':
      return `${p} has thrown up at ${floor.counts.span} separate times within about 4 hours. Vomiting that keeps coming back like that needs a call to your vet.`
    case 'T3':
      return `${p} has been vomiting and was also logged as low on energy. Together, those need a call to your vet.`
    case 'T8': {
      // The call hears 24-hour spans; the words name calendar days only when the owner's
      // calendar holds three in a row (CUL-2223: two vomits one morning and one the next were
      // read as "three days in a row"). A floor without the run's facts names no days at all.
      const run = floor.persistence
      const keepsUp = close('is the kind of thing vets like to hear about the same day.', 'needs a call to your vet today.')
      if (run?.consecutive) return `${p} has vomited on three days in a row. Vomiting that keeps up day after day ${keepsUp}`
      if (run?.days) return `${p} has thrown up ${run.logs} times, on ${run.days} separate days. Vomiting that keeps coming back day after day ${keepsUp}`
      if (run) return `${p} has thrown up ${run.logs} times across more than a day. Vomiting that keeps coming back like that ${keepsUp}`
      return `${p} has kept vomiting for more than a day. Vomiting that keeps coming back like that ${keepsUp}`
    }
    case 'T6':
      return `${p} has thrown up twice within a day. In a dog, ${close("that's the kind of thing vets like to hear about the same day.", 'that needs a call to your vet today.')}`
    case 'T7':
      return floor.ageUnknown
        ? `${p} has thrown up twice within a day. ${p}'s birthday isn't on file, so this is read the way it would be for a young animal, which can get dehydrated quickly. ${close("That's the kind of thing vets like to hear about the same day.", 'That needs a call to your vet today.')}`
        : `${p} has thrown up twice within a day, and is under six months old. A young animal can get dehydrated quickly, so ${close("that's the kind of thing vets like to hear about the same day.", 'that needs a call to your vet today.')}`
  }
}

// Highest acuity leads, one reason, as the shipped template does: a call-now row first, then
// the intake sentence the base copy writes (a cat not eating around a vomit), then a call-today
// row. `rows` come loudest first from the floor.
export function en4VomitCopy(base: IncidentCopy<ContextualFlag>, floor: FloorResult): IncidentCopy<ContextualFlag> {
  const lead = floor.rows[0]
  const contextual = (petName: string, flags: ContextualFlag[], direct = false): string => {
    if (floor.tier === 'call_now' || !flags.includes('feline_reduced_intake')) return floorSentence(petName, floor, lead, direct)
    return base.contextual(petName, flags)
  }
  return {
    ...base,
    contextual: (petName, flags) => contextual(petName, flags),
    // A floor sign in the photo makes the whole read a floor read (adversarial pass 1, B2).
    contextualWithPhotoFinding: (petName, flags, visualFlags) =>
      `I can see ${seenInPhoto(visualFlags)} in this photo. ${contextual(petName, flags, hasFloorVisual(visualFlags))}`,
  }
}

export type { FloorTier }

// The load-bearing read selection, pure + exported so the never-reassure guarantee is
// unit-tested rather than asserted by a comment. The model's free text reaches the
// owner ONLY on the worth_a_call escalation path; every other path — above all the
// reassurance-on-absence (monitor) path — is a deterministic template. The selection
// order is the shared module's mechanism; this wrapper binds it to the vomit copy.
export function selectReadText(params: {
  petName: string
  recommendation: Recommendation
  contextualFlags: ContextualFlag[]
  visualFlags: string[]
  modelReadText: string | null
  photoUnreadable: boolean
  hasPhoto: boolean
}): string {
  return selectIncidentReadText(VOMIT_COPY, params)
}

// ── Write-back: the server half of the never-clobber guard (B-028) ─────────────
// The n=1 read + flags always refresh (so the deterministic floor can re-escalate
// on worsening context); the structured CLINICAL fields are the owner's once
// edited and must survive a re-analysis untouched. The update-vs-upsert decision
// is the shared module's (Pattern 7); this file owns only the vomit column set.

type AnalysisReadFields = IncidentAnalysisReadFields<ContextualFlag>

// The vomit structured column values for the full-upsert path. Called with null
// when no model ran — every column is then null (nothing to preserve on a fresh
// row; a prior real analysis routes through update mode instead).
function buildVomitStructuredValues(analysis: VomitAnalysis | null): Record<string, unknown> {
  return {
    ai_raw_payload: analysis,
    ai_confidence: analysis?.confidence ?? null,
    colour: analysis?.colour ?? null,
    contents: analysis?.contents ?? null,
    consistency: analysis?.consistency ?? null,
    blood_present: analysis?.blood_present ?? null,
    bile_present: analysis?.bile_present ?? null,
    foreign_material_present: analysis?.foreign_material_present ?? null,
    foreign_material_note: analysis?.foreign_material_note ?? null,
    description: analysis?.description ?? null,
  }
}

// Kept with vomit's shipped signature (analysis in, incident_type fixed to
// 'vomit') — the test suite pins the never-clobber shape through this wrapper.
export function buildAnalysisWriteBack(params: {
  humanEdited: boolean
  eventId: string
  petId: string
  analysis: VomitAnalysis | null
  readFields: AnalysisReadFields
}): AnalysisWriteBack {
  return buildIncidentAnalysisWriteBack({
    humanEdited: params.humanEdited,
    eventId: params.eventId,
    petId: params.petId,
    incidentType: 'vomit',
    structuredValues: buildVomitStructuredValues(params.analysis),
    readFields: params.readFields,
  })
}

// Exported only so the test can assert the update branch carries no structured
// column (the columns the never-clobber guard must protect).
export const STRUCTURED_FIELD_KEYS = [
  'ai_raw_payload', 'ai_confidence', 'colour', 'contents', 'consistency',
  'blood_present', 'bile_present', 'foreign_material_present', 'foreign_material_note',
  'description',
] as const

// The columns a vomit red flag lives in, and the present-only read of them (Pattern 9).
// The shared pipeline runs it on the stored row, the stored ai_raw_payload and this
// run's columns, so a re-read never takes a stored red flag off the record
// (CUL-532, CUL-1201). Answers the same question as generate-signal's
// deriveIncidentFlags for the vomit family; the parity test imports it (C-34).
export const RED_FLAG_COLUMNS = ['blood_present', 'foreign_material_present'] as const

// What describes a red-flag column, and so travels with it when a failed read's present
// findings are written on their own (CUL-2808): the object's note goes with the object.
export const RED_FLAG_COMPANIONS = { foreign_material_present: ['foreign_material_note'] } as const

// Every value presentFlagsFromStructured (below) reads as present, by column: the presence
// write lands a finding only on a row holding none of them. The suite pins the two together.
export const RED_FLAG_PRESENT_VALUES = {
  blood_present: ['fresh_red', 'coffee_ground'],
  foreign_material_present: ['yes'],
} as const

export function presentFlagsFromStructured(row: Record<string, unknown>): string[] {
  const flags: string[] = []
  if (row.blood_present === 'fresh_red' || row.blood_present === 'coffee_ground') flags.push('blood')
  if (row.foreign_material_present === 'yes') flags.push('foreign_material')
  return flags
}

// ── Context assembly (DB reads, ownership-scoped via the caller JWT) ───────────
// The reads only. What they mean is ./context.ts's (buildVomitContext), which is pure,
// so the harness and the guard corpus can drive it without a database.

interface ArrangementSpanRow {
  food_item_id: string | null
  created_at: string | null
  active_from: string | null
  active_until: string | null
  ended_at: string | null
}

async function assembleContext(
  userClient: SupabaseClient,
  eventId: string,
  petId: string,
  thisEventOccurredAt: string,
  species: string,
  engineFlags: EngineFlags,
): Promise<ContextInput> {
  const nowMs = Date.now()
  const w = vomitContextWindows(nowMs)
  // Flag-on only: the anchored rows the shipped reads below do not cover (context.ts).
  const anchored = vomitAnchoredReads(nowMs, thisEventOccurredAt, engineFlags)
  const anchoredRead = (eventType: 'vomit' | 'meal', select: string, r: { fromIso: string; toIso: string; beforeIso: string } | null) =>
    r
      ? userClient
        .from('events')
        .select(select)
        .eq('pet_id', petId)
        .eq('event_type', eventType)
        .is('deleted_at', null)
        .gte('occurred_at', r.fromIso)
        .lte('occurred_at', r.toIso)
        .lt('occurred_at', r.beforeIso)
      : Promise.resolve({ data: [] as unknown[] })

  // EN-5 (engines_v3_en5) reads each meal's food and the pet's free-fed bowls, which the
  // Noticed predicate needs to set treats and bowls aside. Flag-off the selects are unchanged.
  const en5 = isEngineKeyOn(engineFlags, 'engines_v3_en5')
  const mealSelect = en5
    ? `occurred_at, meals(intake_rating, food_item_id, component_count, food_items(food_type)), ${MEAL_BOWL_SELECT('food_type')}`
    : 'occurred_at, meals(intake_rating)'
  const [vomitsRes, lethargyRes, mealEventsRes, anchoredVomitsRes, anchoredMealsRes, arrangementsRes, answersRes] = await Promise.all([
    userClient
      .from('events')
      .select('occurred_at')
      .eq('pet_id', petId)
      .eq('event_type', 'vomit')
      .is('deleted_at', null)
      .gte('occurred_at', w.vomitsSinceIso),
    userClient
      .from('events')
      .select('id, occurred_at')
      .eq('pet_id', petId)
      .eq('event_type', 'lethargy')
      .is('deleted_at', null)
      .gte('occurred_at', w.lethargySinceIso)
      .limit(1),
    // Meal events in the intake baseline window, with their intake rating.
    userClient
      .from('events')
      .select(mealSelect)
      .eq('pet_id', petId)
      .eq('event_type', 'meal')
      .is('deleted_at', null)
      .gte('occurred_at', w.intakeBaselineSinceIso),
    anchoredRead('vomit', 'occurred_at', anchored?.vomits ?? null),
    anchoredRead('meal', mealSelect, anchored?.meals ?? null),
    // Every free_choice bowl, active or ended (a bowl's span decides which ratings it covers;
    // lib/freeFedIntake.ts). A pet holds a handful, far below PostgREST's max-rows.
    en5
      ? userClient
        .from('feeding_arrangements')
        .select('food_item_id, created_at, active_from, active_until, ended_at')
        .eq('pet_id', petId)
        .eq('method', 'free_choice')
        .is('deleted_at', null)
      : Promise.resolve({ data: [] as unknown[], error: null }),
    // EN-5's question (PR-30q, migration 097): the owner's answers under THIS vomit, on the
    // two intake forms. Joined to the event on its id AND its pet AND its type AND its live
    // row (rls-privacy-reviewer, CUL-1723): an answer under a deleted or re-typed vomit, or a
    // row naming another pet, counts for nothing. Explicit columns, never `*`
    // (guards/intakeChecks.test.ts). A handful of rows per vomit, far below max-rows.
    en5
      ? userClient
        .from('intake_checks')
        .select('id, form, answer, answered_at, events!inner(id, pet_id, event_type, deleted_at)')
        .eq('event_id', eventId)
        .eq('pet_id', petId)
        .in('form', ['meal_fed', 'free_fed'])
        .is('deleted_at', null)
        .eq('events.pet_id', petId)
        .eq('events.event_type', 'vomit')
        .is('events.deleted_at', null)
      : Promise.resolve({ data: [] as unknown[], error: null }),
  ])

  const rows: VomitContextRows = {
    vomits: [...(vomitsRes.data ?? []), ...(anchoredVomitsRes.data ?? [])] as VomitContextRows['vomits'],
    lethargy: (lethargyRes.data ?? []) as VomitContextRows['lethargy'],
    meals: [...(mealEventsRes.data ?? []), ...(anchoredMealsRes.data ?? [])] as VomitContextRows['meals'],
  }
  // EN-5 reads absence of a refusal as quiet, so it never runs over a read that did not answer:
  // the CONTEXT falls back to the rule without it (EN-0's or the shipped), which reads the same
  // failed read the way it always has. The bowl read counts too: a free-fed rating that should
  // have been set aside can push a refusal out of the Noticed predicate's last three (the
  // adversarial pass, K). Two things still say EN-5 on such a row, stated rather than hidden:
  // its engine_flags stamp (built from the owner's keys by the shared pipeline) and its copy
  // (vomitContextualRun picks EN-0's words, whose intake line without a record is the
  // defensive "The meal log doesn't show …"). STATED BLIND SPOT: `error` is the only check; a
  // read PostgREST capped would pass it (C-42). The windows are days, far below max-rows.
  const failed = (r: unknown) => Boolean((r as { error?: unknown }).error)
  // The answers read is NOT in this set (the adversarial pass on PR-30q, B1): falling back to
  // the rule without EN-5 is not "the louder rule" for every record, because EN-5's Noticed and
  // last-rated halves fire where the shipped arm and EN-0 do not. A failed answers read is read
  // as UNANSWERED instead, below: exactly PR-30's EN-5, which an answer can only add to.
  const mealsFailed = failed(mealEventsRes) || failed(anchoredMealsRes) || failed(arrangementsRes)
  const contextFlags: EngineFlags = en5 && mealsFailed
    ? { ...engineFlags, on: engineFlags.on.filter((k) => k !== 'engines_v3_en5') }
    : engineFlags
  if (en5) {
    rows.intakeAnswers = (failed(answersRes) ? [] : (answersRes.data ?? []) as IntakeAnswerRow[]).map((r) => ({
      id: r.id,
      form: r.form,
      answer: r.answer,
      answered_at: r.answered_at,
    }))
    rows.freeFedSpans = parseFreeFedIntakeSpans(
      ((arrangementsRes.data ?? []) as ArrangementSpanRow[]).map((r) => ({
        foodItemId: r.food_item_id,
        createdAt: r.created_at,
        activeFrom: r.active_from,
        activeUntil: r.active_until,
        endedAt: r.ended_at,
      })),
    )
  }
  const context = buildVomitContext({ rows, thisEventOccurredAt, species, nowMs, engineFlags: contextFlags })
  if (!floorIsOn(engineFlags)) return context
  return { ...context, floor: buildFloor(await readFloorRows(userClient, petId, thisEventOccurredAt), eventId, thisEventOccurredAt, species) }
}

// EN-4's reads (only under its keys): the vomits with their confidence three days either side,
// the lethargy a day either side, and the birthday. Each read that does not answer THROWS: a
// floor over rows it could not see would read absence as calm, and the pipeline's catch keeps
// every contextual flag the shipped reads already found (CUL-815). Each window is days, so a
// pet's rows stay far below PostgREST's max-rows (C-42 names report pulls, which this is not).
async function readFloorRows(userClient: SupabaseClient, petId: string, thisEventOccurredAt: string): Promise<FloorRows> {
  const vomitMs = Date.parse(thisEventOccurredAt)
  if (!Number.isFinite(vomitMs)) return { vomits: [], lethargy: [], birthDate: null, timeZone: null }
  const w = floorReadWindows(vomitMs)
  const [vomitsRes, lethargyRes, petRes, profileRes] = await Promise.all([
    userClient
      .from('events')
      .select('id, occurred_at, occurred_at_confidence')
      .eq('pet_id', petId)
      .eq('event_type', 'vomit')
      .is('deleted_at', null)
      .gte('occurred_at', w.vomitsFromIso)
      .lte('occurred_at', w.vomitsToIso),
    userClient
      .from('events')
      .select('occurred_at')
      .eq('pet_id', petId)
      .eq('event_type', 'lethargy')
      .is('deleted_at', null)
      .gte('occurred_at', w.lethargyFromIso)
      .lte('occurred_at', w.lethargyToIso),
    userClient.from('pets').select('date_of_birth').eq('id', petId).maybeSingle(),
    // The caller's own profile (RLS), the pet's owner: T8's words count days in their zone.
    userClient.from('user_profiles').select('timezone').maybeSingle(),
  ])
  for (const r of [vomitsRes, lethargyRes, petRes]) {
    if (r.error) throw new Error(`Floor read failed: ${r.error.message}`)
  }
  // The zone decides only T8's words, never a call, so a failed read must not throw: a throw
  // here lands in the pipeline's catch before any flag is kept and drops every one of them
  // (adversarial pass 2). Without a zone T8's sentence names no days.
  if (profileRes.error) console.warn('analyze-vomit: user_profiles read failed, T8 names no days:', profileRes.error.message)
  return {
    vomits: (vomitsRes.data ?? []) as FloorRows['vomits'],
    lethargy: (lethargyRes.data ?? []) as FloorRows['lethargy'],
    birthDate: ((petRes.data as { date_of_birth?: string | null } | null)?.date_of_birth) ?? null,
    timeZone: ((profileRes.data as { timezone?: string | null } | null)?.timezone) ?? null,
  }
}

// ── Cap + flag gate identity (Monetization Track 2, T2-3 / B-329 + B-001) ─────
// docs/monetization-and-throttling-requirements.md §4–§5. The gate logic is the
// shared module's (consolidated there by D2, ending the S6 per-function-copy
// era); the per-type keys + caps stay here in the descriptor.

// analyze-vomit free caps (§4.4): daily 10 / monthly 200. DELIBERATELY identical
// across tiers (D-M2) — the cap gates the descriptive read only; the deterministic
// escalation floor fires regardless (§5.4). Overridable via app_config.ai_caps.
const CAPS: FunctionCaps = { daily: 10, monthly: 200 }
const FUNCTION_KEY = 'analyze_vomit'
const FLAG_KEY = 'ai_vomit_read_enabled'

// ── The vomit descriptor (D2) ───────────────────────────────────────────────────

// Exported for pipeline.test.ts, which drives the real descriptor through the shared
// pipeline with the EN-0 key on and off.
export const VOMIT_DESCRIPTOR: IncidentDescriptor<VomitAnalysis, ContextualFlag> = {
  functionName: 'analyze-vomit',
  eventTypes: ['vomit'],
  wrongEventTypeMessage: 'Event is not a vomit event',
  functionKey: FUNCTION_KEY,
  flagKey: FLAG_KEY,
  caps: CAPS,
  model: 'claude-sonnet-4-6',
  systemPrompt: SYSTEM_PROMPT,
  tool: ANALYZE_TOOL,
  userMessageText: 'Analyse this photo of pet vomit.',
  // The descriptor half of rule_version (engineStamps.ts): bump with any change to
  // which findings become flags or to the contextual derivation (./context.ts).
  // 'vomit2': EN-0's union step and copy (CUL-1130). Flag-off rows carry it too; their
  // derivation is vomit1's, and their engine_flags stamp ('{}') says so.
  // 'vomit3': EN-4's floor (CUL-1134), which adds flags and a tier only under
  // engines_v3_en4 + engines_v3_en3; flag-off rows carry it too and derive as vomit2 did.
  // 'vomit4': EN-5's intake evidence (CUL-1722): unrated meals are unknown and the Noticed
  // predicate joins the cat intake arm, only under engines_v3_en5; flag-off rows carry it too
  // and derive as vomit3 did. The floor itself is unchanged.
  // 'vomit5': EN-5's question (PR-30q, CUL-1724): the owner's answer of No or A little under
  // this vomit fires the cat intake arm, only under engines_v3_en5; flag-off rows derive as
  // vomit4 did.
  // 'vomit6': the plant rule (CUL-1782): plant on a cat's read adds plant_material after the
  // read, live for every owner (no key).
  ruleVersion: 'vomit6',
  floorEngineKey: 'engines_v3_en4',
  parseToolResult: parseAnalysisToolResult,
  appearsToShowSubject: (analysis) => analysis.appears_to_show_vomit,
  computeContextualFlags: async (userClient, { eventId, petId, occurredAt, species, engineFlags }) =>
    vomitContextualRun(await assembleContext(userClient, eventId, petId, occurredAt, species, engineFlags), engineFlags),
  copy: plantAwareCopy(VOMIT_COPY),
  // The owner's stored contents, read by the plant rule's post-read hook (CUL-1782).
  afterReadColumns: ['contents'],
  buildStructuredValues: buildVomitStructuredValues,
  redFlagColumns: RED_FLAG_COLUMNS,
  redFlagCompanions: RED_FLAG_COMPANIONS,
  redFlagPresentValues: RED_FLAG_PRESENT_VALUES,
  presentFlagsFromStructured,
}

const handler = (req: Request): Promise<Response> => runIncidentAnalysis(VOMIT_DESCRIPTOR, req)

// Guard the listener so importing this module for `deno test` does not try to
// bind a server (which crashes the test runner). `import.meta.main` is true only
// when this file is the deployed entrypoint, false on test import (B-180).
if (import.meta.main) {
  Deno.serve(handler)
}
