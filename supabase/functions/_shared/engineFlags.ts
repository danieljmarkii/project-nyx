// Supabase Edge Functions shared module — the Engines v3 rollout flag, read on the
// server (EN-F, CUL-1267; Engines v3 PR-11a).
//
// The engines run on the server, so their flag is resolved here, for the RECORD'S OWNER
// (`pets.user_id`), never for the caller: shared care may one day let a caregiver's
// request run an engine over someone else's pet, and the owner's rollout is what
// governs that pet's record. Every entry point that runs an engine resolves it the same
// way: analyze-vomit and analyze-stool (through _shared/incident-analysis.ts),
// generate-signal and generate-report.
//
// FAILS CLOSED, by its own read. `readGateConfig` in the per-incident pipeline and in
// generate-signal fails OPEN (a read error keeps the AI read and the phrasing on), which
// is right for a kill switch and wrong for a rollout: a missing row, a malformed value,
// a read error or a throw here all read as OFF, and `readOk` says which of those it was
// so a caller can refuse to act on an unknown state (generate-signal mints no stand-down
// on a failed read).
//
// Keys follow units that ship together (critique R-1). Each later phase adds its key to
// ENGINE_KEYS in its first PR, beside the migration that seeds it; `engine_flags` on
// every stamped row records whichever were on.

import { resolveAllowlistFlag } from './flags.ts'

// PURE: no remote import, so generate-report's pure layer (report.ts) can take EngineFlags
// as a type and the report-rendering scripts still type-check that graph with no network
// (ci.yml, Deno check (scripts)). The read itself is engineFlagsRead.ts.

// engines_v3_en0: seeded by migration 075 as {"enabled": false, "allowlist": []}, eligible
// for no one. Gates EN-0's vomit context and copy.
// engines_v3_en3: EN-3's server half and EN-7, which ship together (Engines v3 PR-26): the
// tier written beside every verdict, the tier-aware never-lower, and the stool spill-over
// fix. NOT SEEDED, on purpose: a missing row reads as off (above), so it needs no migration
// to stay dark, and Wave 4 turns on only after the real-vet review (CUL-1312). The PM's
// allowlist step inserts the row.
// engines_v3_en10: EN-10's context lines on the Signal (Engines v3 PR-22, CUL-1420): the
// visit, trial and course lines beside a finding's counts, and the shell's one read of
// `vet_visits` that feeds them. NOT SEEDED, like en3: absent reads as off.
// engines_v3_en4: EN-4's floor on the vomit read (Engines v3 PR-28, CUL-1134): the louder
// count, lethargy, dog and young-animal rows (lib/incidentFloor.ts) and the floor-only request
// modes that run them on every vomit with no photo read. It acts only where engines_v3_en3
// also writes tiers, since the floor's answer IS a tier. NOT SEEDED, like en3: absent reads
// as off, and it goes live only after the real-vet review (CUL-1312).
// engines_v3_en11: EN-11, insight honesty (Engines v3 PR-32, CUL-1141): the Early food tier
// retired, ④'s worsening card floor, and the reversed-in-time control on the food and post-meal
// lanes (detection.ts `EN11_CONFIG`). The Signal AND the vet report read it. NOT SEEDED, like en3:
// absent reads as off. It goes live after the 1.2.0 App Review (the demo pet's beef card is Early).
// engines_v3_en9: EN-9, the care state (Engines v3 PR-23, CUL-1417): the shell reads the owner's
// answers, and each concern gains `careState`; a watched concern stops asking and ranks below
// every other safety finding. It changes a card's sentence and rank, so it is a SIGNAL key. NOT
// SEEDED, like en3: absent reads as off. It goes live after PR-16's combined 5% line holds on a
// corpus with null diarrhea, lethargy and refused or picked ratings (CUL-1417, PM 10/02).
// engines_v3_en8: EN-8, the weight lane (Engines v3 PR-19, CUL-1413): the shell reads the pet's
// weigh-ins with their source and its birthday, and detection may raise `weight_loss`. It adds a
// finding, so it is a SIGNAL key. NOT SEEDED, like en3: absent reads as off. It goes live after
// PMD-9 is re-run on lib/weightStory.ts's exact definition, by weighing cadence (ruling sheet W1).
// engines_v3_en5: EN-5, intake evidence. Two halves read it. The read half (Engines v3 PR-30,
// CUL-1722): on the vomit read an unrated meal is unknown, and the Noticed predicate joins the cat
// intake arm in union (analyze-vomit/context.ts EN5_CONTEXT_STEP); it is QUIETER than today where
// every meal around a vomit was logged unrated, which is why the weight lane must be live with it.
// The Signal half (Engines v3 PR-30s, CUL-1725) runs I5 in the intake lane: a cat that vomited
// within the rapid band of a refused bowl on two days raises (or rides as a line on) the cat intake
// card. It adds a finding, so it is a SIGNAL key. SEEDED OFF by migration 097 (PR-30m), in 075's
// shape: absent or off reads as off. The question half (Engines v3 PR-30q, CUL-1724) asks "Has
// she eaten?" under a cat's vomit read; an answer of No or A little fires the cat intake arm, and
// it reaches a stored read through EN-4's refloor, so it raises only while engines_v3_en4 and
// engines_v3_en3 are on. The flip waits on EN-8 live ("ships only with EN-8"), EN-4 and EN-3 on,
// the real-vet review (CUL-1312) and the client half reaching a build.
// engines_v3_visit_origin: the S4 split (Visit summary PR-15, CUL-3036; PM ruling CUL-3054). A
// course saved from a visit summary with no dose logged stops building the medication confounder
// windows (correlation suppression and the tier cap) and still feeds zero withholding and masking
// (_shared/visitOriginCourses.ts). Read by the Signal and the vet report. It can add a food finding
// a dose-less course was suppressing, so it is a SIGNAL key. NOT SEEDED, like en3: absent reads as
// off. No row carries `visit_origin` until PR-16's confirm writer ships, so it is dark twice over.
export const ENGINE_KEYS = ['engines_v3_en0', 'engines_v3_en3', 'engines_v3_en4', 'engines_v3_en5', 'engines_v3_en8', 'engines_v3_en9', 'engines_v3_en10', 'engines_v3_en11', 'engines_v3_visit_origin'] as const
export type EngineKey = typeof ENGINE_KEYS[number]

// The keys the SIGNAL engine (generate-signal) reads that can change WHAT IT DETECTS. A Signal
// phase that changes which findings exist, their rank or their sentence adds its key here in
// the PR that makes the Signal read it. EN-11 (engines_v3_en11, PR-32) is the first: it removes
// Early food cards and raises ④'s floor, so a card that vanishes across its flip vanished
// because the rule changed, and no stand-down may say the pet did. The stand-down gate compares only
// these (standDownMintAllowed, below): a key that cannot change what the Signal detects
// cannot make a finding vanish, so flipping it must not cost an owner a stand-down
// (adversarial review, PR-11a).
// EN-9 (engines_v3_en9, PR-23) is the second: it changes a concern's sentence and its rank. It
// removes no finding, but a stand-down across its flip would compare two different engines'
// sentences, so it is gated like EN-11.
// EN-8 (engines_v3_en8, PR-19) is the third: it adds the weight finding, so a weight card that
// vanishes across its flip vanished because the lane went dark, never because the pet regained.
// EN-5 (engines_v3_en5, PR-30s) is the fourth: I5 adds an intake card, so one that vanishes across
// its flip vanished because the rule went dark, never because she started eating.
// engines_v3_visit_origin (Visit summary PR-15) is the fifth: a food card that appears across its
// flip appeared because a dose-less course stopped suppressing it, and one that vanishes across a
// flip back vanished because the rule went dark, never because the pet changed.
export const SIGNAL_ENGINE_KEYS: readonly EngineKey[] = ['engines_v3_en5', 'engines_v3_en8', 'engines_v3_en9', 'engines_v3_en11', 'engines_v3_visit_origin']

// The keys the Signal reads that only DECORATE a finding it already made: they add a field,
// and change no finding's presence, rank or sentence. Proven per key by the corpus guard
// (signalPipeline.test.ts (c): the flag-on row, less the key's field, equals the flag-off
// row), which is what licenses keeping them out of the stand-down gate. EN-10's context
// lines (PR-22, CUL-1420) are the first.
export const SIGNAL_DECORATING_KEYS: readonly EngineKey[] = ['engines_v3_en10']

export interface EngineFlags {
  // The keys resolved ON for this owner, sorted: the exact value every stamp records.
  on: EngineKey[]
  // False when the read did not answer (error, throw, no data). `on` is then empty.
  // A missing ROW is a successful read of an absent key: readOk stays true, the key off.
  readOk: boolean
}

// The pure resolution. `ownerUid` null (the owner is unknown) cannot match an
// allowlist, so every allowlist-gated key stays off.
export function resolveEngineFlags(
  result: { data: unknown; error: unknown },
  ownerUid: string | null,
): EngineFlags {
  if (result.error || !Array.isArray(result.data)) return { on: [], readOk: false }
  const byKey = new Map<string, unknown>()
  for (const row of result.data) {
    if (row && typeof row === 'object' && typeof (row as { key?: unknown }).key === 'string') {
      byKey.set((row as { key: string }).key, (row as { value?: unknown }).value)
    }
  }
  const on = ENGINE_KEYS
    .filter((key) => resolveAllowlistFlag(byKey.get(key), ownerUid, false))
    .slice()
    .sort()
  return { on, readOk: true }
}

export function isEngineKeyOn(flags: EngineFlags, key: EngineKey): boolean {
  return flags.on.includes(key)
}

// May this run mint a stand-down against the prior cache row? Only when the prior row ran
// under the same SIGNAL keys as this run. A stand-down says a finding went away; across a
// change in a key the Signal engine reads, it may have gone because the ENGINE changed, and
// the owner would be told the pet changed (075 §4).
//
// ONLY the keys the Signal reads (`signalKeys`, SIGNAL_ENGINE_KEYS at the call site) are
// compared. A key it never reads cannot change what it detects, and withholding a mint is not
// free: the next regen's prior no longer holds the vanished card, so a withheld stand-down is
// lost for good, the wordless vanish CUL-786 exists to prevent (adversarial review, PR-11a).
// Likewise a flag read that did not answer blocks a mint only when the Signal reads a key.
// Required, never defaulted (C-37): the caller says which keys its engine reads.
//
// A PRE-STAMP prior (NULL) counts as every key off, deliberately. Before this code deployed
// no engine honoured any key, so every such row WAS written by the flag-off engine.
export function standDownMintAllowed(
  priorEngineFlags: unknown,
  current: EngineFlags,
  signalKeys: readonly string[],
): boolean {
  if (signalKeys.length === 0) return true
  if (!current.readOk) return false
  const prior = priorEngineFlags === null || priorEngineFlags === undefined ? [] : priorEngineFlags
  if (!Array.isArray(prior) || prior.some((k) => typeof k !== 'string')) return false
  const relevant = (keys: readonly string[]) => keys.filter((k) => signalKeys.includes(k)).sort()
  const a = relevant(prior as string[])
  const b = relevant(current.on)
  return a.length === b.length && a.every((k, i) => k === b[i])
}
