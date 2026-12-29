// The Signal fold store (CUL-784 · `docs/nyx-signal-fold-requirements.md` §5).
//
// A fold is a fact about a READER, not about the record: "I have read this card." It
// removes nothing, re-orders nothing, and is never read as an all-clear (FS-1). What this
// module holds is the reader's memory of what they have seen, and the one rule that
// decides when the record overrides that memory — a MATERIAL change in the finding
// (§5.3), judged on the device from the cached payload (DF-4), never by a clock (DF-5).
//
// PURE CORE + ASYNCSTORAGE SHELL (the `lib/signalArrival` / `lib/dailyRecapOffer` split):
// `foldIdentity`, `foldFingerprint`, `materialChange` and `reconcileFolds` are pure and
// unit-tested with no I/O; the shell reads once per pet, writes on fold / touch /
// release, and carries the clear-epoch guard the arrival marker ships.
//
// ONE KEY, NOT A KEY PER PET — for the wipe, not the write. A per-pet key prefix makes
// the sign-out wipe a `getAllKeys()` scan-and-filter, and a wipe that scans is a wipe
// that can miss. One key is one `removeItem`, asserted by name in `lib/session.test.ts`
// (DF-6 / B-402 / FR-9). The blob shape makes every write a read-modify-write, which is
// what the clear epoch below pays for.
//
// DEVICE-LOCAL, NOT SYNCED (DF-6 / FS-10). The spouse's phone folds independently; a
// reinstall may un-fold (the harmless direction); nothing here reaches the vet report or
// the engine. An "acknowledged" that ever reaches anything clinical is F4's own schema,
// never inferred from a fold.

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { InsightType, SignalFinding } from './signal';
import { findingIdentity } from './findingIdentity';

export const SIGNAL_FOLD_STORAGE_KEY = 'nyx.signalFold';

// ── Types (§5.1) ──────────────────────────────────────────────────────────────

/** Why a folded card came back — the key into `backBecauseCopy` (§4). Never a verdict. */
export type BackBecauseReason =
  | 'new_episode'
  | 'new_week'
  | 'tier_established'
  | 'ask_changed'
  | 'trial_counts'
  | 'intake_day'
  | 'photo_record'
  | 'timing_changed';

/** The material fields of a finding, flattened by dotted path (`bandCounts.rapid`), plus
 *  `type`. Absent payload fields are stored as `null`, so an old cached row and a new one
 *  compare field by field rather than by shape. */
export type FoldFingerprint = Record<string, string | number | boolean | null>;

export type FoldEntry =
  | { state: 'folded'; fingerprint: FoldFingerprint; foldedAtIso: string }
  // A released fold: the face renders the Back-because line until the owner's next touch
  // of that card or the next fingerprint change (§5.3 release rule 2). The fingerprint at
  // release time is kept so "the next fingerprint change" is decidable.
  | { state: 'reopened'; reason: BackBecauseReason; fingerprint: FoldFingerprint; atIso: string };

/** One pet's entries, keyed by `foldIdentity`. */
export type PetFoldEntries = Record<string, FoldEntry>;
/** The persisted blob: `{ [petId]: PetFoldEntries }`. */
export type FoldStore = Record<string, PetFoldEntries>;

// ── The class gate (DF-2) ────────────────────────────────────────────────────

/**
 * CUL-785 brief A — whether `intake_decline` may fold on this build. HELD CLOSED, provisionally.
 *
 * DF-2 ruled that the acute cards fold "bounded by the record: their material fields move
 * daily, so an acute fold lasts one regen cycle". For the red flag that bound holds (a newer
 * flagged photo moves `mostRecentFlaggedIso`). For intake decline it does NOT: the shipped
 * `detectIntakeDecline` walks exactly `consecutiveDays` days, so `daysBelowBaseline` is a
 * constant (1 for a cat, 2 for a dog) and 0 on a refusal — a folded "not eating" strip would
 * stay folded for as long as the decline continued, with no clock allowed to re-open it
 * (DF-5). Until the engine emits a field that moves with each day of the decline, the safe
 * default is the one Dr. Chen's dissent asked for: the card stays open. The strip copy, the
 * ask and the tests are built and pinned, so the flip is this one line once the PM ratifies
 * it or the engine change lands.
 */
export const INTAKE_DECLINE_FOLDS = false;

/**
 * Which findings may be folded on THIS build. Every safety type folds (DF-2, PM-ruled
 * 2026-09-03 — the standing class AND the acute class), with the one provisional hold above.
 * One place, so the control, the store and the strip can never disagree about the class
 * line; the strip's ask is guarded separately (FS-3, `signalCopy.strip.test.ts`).
 */
export function canFold(finding: SignalFinding): boolean {
  // CUL-786: a stood-down marker is a line, not a card — nothing to fold, no control.
  if (finding.type === 'stood_down') return false;
  if (finding.type === 'intake_decline') return INTAKE_DECLINE_FOLDS;
  return true;
}

// ── Identity (§5.2) — the finding key, never `rank` ───────────────────────────

/**
 * `type` + the noun the sentence is about. The derivation lives in `lib/findingIdentity.ts`
 * so generate-signal writes the same key into `signal_shown_log` (Engines v3 PR-11a); this
 * name stays the phone's.
 */
export function foldIdentity(finding: SignalFinding): string {
  return findingIdentity(finding);
}

/**
 * Every identity more than one finding in the set claims (CUL-1213). The engine's findings
 * are unique by construction (`findingIdentity.engine.test.ts` drives the real pipeline), and
 * cached payloads already carry the symptom and the trigger, so this is empty on every set the
 * phone holds today. It is the floor under a future lane that emits two findings about one
 * noun (or a payload missing the field the key needs): a key two cards share is never folded
 * or re-opened, and its screen loads `missing` rather than drawing the other card's evidence,
 * because whichever card the reader acted on, the other would answer.
 */
export function sharedFoldIdentities(findings: readonly SignalFinding[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const f of findings) {
    const key = foldIdentity(f);
    if (seen.has(key)) shared.add(key);
    else seen.add(key);
  }
  return shared;
}

// ── The material-change table (§5.3) ──────────────────────────────────────────
//
// The rule: a field the sentence or the ask is built from, moving THE WAY THE PET MOVED
// — a count that rose, a newer episode, a tier that changed, a member that joined, a new
// week's pair. A window sliding an old episode out is not the pet changing and must not
// re-open the card. Hence the asymmetry: counts are INCREASE-ONLY; tiers, booleans and
// directions re-open on ANY change — except where the direction IS the claim the line makes
// (CUL-1273): a correlation tier re-opens on PROMOTION only, because "this pattern is now
// established" is false over a demotion and no allowed line is true of one; and the cough↔vomit
// note re-opens only when it ARRIVES WITH THE PAIR, because the note sits on one card of the two
// and hops between them as old episodes age out, which is a window slide. The table is data so
// the property test in `signalFold.test.ts` can walk every row rather than restate it.

export type MaterialKind = 'increase' | 'decrease' | 'turn_on' | 'promote' | 'change' | 'later';

/**
 * What the rest of the finding SET says about a finding that no single card carries (CUL-1273).
 * `set.*` paths in a `MaterialSpec` read from here, never from the finding.
 *
 * The cough↔vomit pair is the one such fact. The engine marks the pair's disclosure on ONE card
 * (`coughVomitAdjacent`, on whichever of the two courses leads), and which one leads flips at
 * unchanged counts as old onsets age out of the window: 7 times in 54 co-chronic evenings on
 * the dogfood replay. Keyed to the card's own flag, every hop read as "the vet ask changed" on
 * the card it landed on. The pair is derived from the engine's own mark (a card in the set
 * carries the note), so there is still one predicate for "these two are a pair", and it is the
 * server's.
 */
export interface SetFacts {
  /** Both courses of the cough↔vomit pair are chronic (this card is one of them). */
  coughVomitPair?: boolean | null;
}

/** The set's facts for one finding: the pair fact on a cough or vomiting chronicity card, and
 *  `undefined` on every other card, so no other card's fingerprint gains a key (a stored
 *  fingerprint that gains one reads as changed, which clears a Back-because line). */
export function setFactsFor(finding: SignalFinding, findings: readonly SignalFinding[]): SetFacts | undefined {
  if (finding.type !== 'symptom_chronicity') return undefined;
  if (finding.symptomType !== 'cough' && finding.symptomType !== 'vomit') return undefined;
  return {
    coughVomitPair: findings.some((f) => f.type === 'symptom_chronicity' && f.coughVomitAdjacent === true),
  };
}

/**
 * What the LOCAL RECORD knows about a finding that the cached payload does not — read by
 * `useLastEpisodeDates` and handed to the fold with the finding (CUL-785). `record.*` paths in
 * a `MaterialSpec` read from here, never from the finding.
 *
 * Why the record is a material input at all: the engine's `daysSinceLastEpisode` is a FLOORED
 * day count, pinned at 0 whenever the last episode is under a day old, and `episodeCount` /
 * `activeWeeks` / `tier` all saturate on a dense course — so for a pet vomiting daily every
 * material field is at a ceiling or a floor and `materialChange` is a fixed point: ten new
 * episodes, zero re-opens (the adversarial pass, 2026-09-04, against the real detector). The
 * instant of the record's newest episode is the witness a floored day count is not — it only
 * ever moves LATER on a new episode, it needs no engine change, and it is readable offline.
 */
export interface RecordFacts {
  /** ISO of the pet's most recent logged episode of the finding's symptom; null = unread. */
  lastEpisodeIso?: string | null;
}

export interface MaterialSpec {
  /** Re-opens only when the value RISES. */
  increaseOnly: readonly string[];
  /** Re-opens only when the value FALLS (a newer episode: `daysSinceLastEpisode`). */
  decreaseOnly: readonly string[];
  /** Re-opens only when the flag TURNS ON on this card while the pair-level fact at `pair` was
   *  not already on in the stored fingerprint: a flag that arrived with its pair, never one that
   *  moved to this card from the other one (the cough↔vomit note, CUL-1273). */
  arrivesWithPair: readonly { path: string; pair: string }[];
  /** Re-opens only when the value moves UP `order` (a promotion). A move down, or a value outside
   *  the order, stays folded and the fingerprint follows it (the correlation tier, CUL-1273). */
  promoteOnly: readonly { path: string; order: readonly string[] }[];
  /** Re-opens on ANY change. */
  anyChange: readonly string[];
  /** ISO instants (from `RecordFacts`) that re-open only when they move LATER — a newer
   *  episode in the record. Never re-opens on an earlier instant (a deleted episode) and never
   *  on a read that did not answer. */
  laterInstant: readonly string[];
  /** The Back-because reason a change in a given field carries. */
  reason: (field: string, kind: MaterialKind) => BackBecauseReason;
}

const timingReason = (_field: string, kind: MaterialKind): BackBecauseReason =>
  kind === 'increase' ? 'new_episode' : 'timing_changed';

export const MATERIAL_FIELDS: Record<InsightType, MaterialSpec> = {
  symptom_chronicity: {
    // `activeWeeks`, not the printed `episodeWeeks` (CUL-3200): that one is read on today's grid,
    // so it can rise with no new episode, and the card would come back saying there was one.
    increaseOnly: ['episodeCount', 'activeWeeks'],
    // A newer episode — catches the net-zero day when a new episode lands as an old one
    // ages out of the window.
    decreaseOnly: ['daysSinceLastEpisode'],
    // The note arriving on this card WITH the pair, never the note hopping between the two.
    arrivesWithPair: [{ path: 'coughVomitAdjacent', pair: 'set.coughVomitPair' }],
    promoteOnly: [],
    anyChange: ['tier'],
    // The record's newest episode — the witness that survives a saturated course (above).
    laterInstant: ['record.lastEpisodeIso'],
    reason: (field) => (field === 'tier' || field === 'coughVomitAdjacent' ? 'ask_changed' : 'new_episode'),
  },
  symptom_worsening: {
    increaseOnly: ['currentCount', 'currentDays'],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    anyChange: ['tier', 'trigger'],
    laterInstant: ['record.lastEpisodeIso'],
    reason: (field, kind) => (kind === 'later' ? 'new_episode' : kind === 'increase' ? 'new_week' : 'ask_changed'),
  },
  // Engines v3 PR-14d (CUL-1410): more vomits or a longer run re-opens, as does a run that now
  // ends nearer today (a newer episode) or a changed ask ('soon' → 'today').
  symptom_burden: {
    increaseOnly: ['count', 'runDays'],
    decreaseOnly: ['daysSinceRunEnd'],
    arrivesWithPair: [],
    promoteOnly: [],
    anyChange: ['tier'],
    laterInstant: ['record.lastEpisodeIso'],
    reason: (field) => (field === 'tier' ? 'ask_changed' : 'new_episode'),
  },
  food_symptom_correlation: {
    increaseOnly: ['matchedPairs', 'symptomEventCount'],
    decreaseOnly: [],
    arrivesWithPair: [],
    // Early → Established only. A demotion (a medication confounder capping the tier) stays
    // folded: "this pattern is now established" would be false over it, and the card has no vet
    // ask that moves with the tier, so no allowed line is true of it. The face's *Early pattern*
    // tag says it when the owner opens the strip.
    promoteOnly: [{ path: 'tier', order: ['early', 'established'] }],
    laterInstant: [],
    // A member joining the cluster is a NEW KEY (foldIdentity), so it never reaches here.
    anyChange: ['jointCandidate', 'jointGuidance'],
    reason: (_field, kind) =>
      kind === 'increase' ? 'new_episode' : kind === 'promote' ? 'tier_established' : 'ask_changed',
  },
  postprandial_timing: {
    increaseOnly: ['rapidCount', 'eligibleCount'],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    laterInstant: [],
    anyChange: ['lastTwoEligibleRapid'],
    reason: timingReason,
  },
  timeofday_clustering: {
    increaseOnly: ['clusterCount', 'eligibleCount'],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    laterInstant: [],
    anyChange: ['clusterStartLocalHour', 'clusterWindowHours'],
    reason: timingReason,
  },
  empty_stomach_timing: {
    increaseOnly: ['bandCounts.rapid', 'bandCounts.mid', 'bandCounts.long', 'eligibleCount', 'clockCount'],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    laterInstant: [],
    anyChange: ['lastTwoEligibleLong'],
    reason: timingReason,
  },
  timing_story: {
    increaseOnly: ['bandCounts.rapid', 'bandCounts.mid', 'bandCounts.long', 'eligibleCount', 'long.clockCount'],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    laterInstant: [],
    anyChange: ['rapid.lastTwoEligible', 'long.lastTwoEligible'],
    reason: timingReason,
  },
  reflection: {
    increaseOnly: [],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    laterInstant: [],
    // The pair IS the finding; a new week's pair is a new fact.
    anyChange: ['currentCount', 'priorCount', 'direction', 'density.comparable'],
    reason: () => 'new_week',
  },
  trial_response: {
    increaseOnly: [],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    laterInstant: [],
    // The server already emits only on "changed materially".
    anyChange: ['pooledTrialCount', 'pooledBaselineCount', 'comparisonDirection', 'rapid.trial', 'mid.trial', 'long.trial'],
    reason: () => 'trial_counts',
  },
  // CUL-1414: another ask re-opens.
  weight_loss: {
    increaseOnly: [],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    laterInstant: [],
    anyChange: ['tier'],
    reason: () => 'ask_changed',
  },
  // CUL-3463: a newer weigh-in is a new request.
  weight_recheck: {
    increaseOnly: [],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    laterInstant: [],
    anyChange: ['latestDay'],
    reason: () => 'ask_changed',
  },
  intake_decline: {
    // The spec's premise was that this field climbs daily; under the shipped detector it is a
    // constant per species (see INTAKE_DECLINE_FOLDS above), so the row is correct but inert
    // until the engine moves the field. Kept as the §5.3 table states it.
    increaseOnly: ['daysBelowBaseline'],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    laterInstant: [],
    // `trigger` is in the identity since CUL-1213, so a trigger change is a new key and renders
    // open: this entry can no longer fire, and stays only as the §5.3 table states it until the
    // spec edit lands. `refusedFoodLabel` still moves under one key (a different food refused).
    anyChange: ['trigger', 'refusedFoodLabel'],
    reason: (_field, kind) => (kind === 'increase' ? 'intake_day' : 'ask_changed'),
  },
  incident_red_flag: {
    increaseOnly: ['flaggedIncidentCount'],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    laterInstant: [],
    anyChange: ['mostRecentFlaggedIso', 'flags'],
    reason: () => 'photo_record',
  },
  // CUL-786 — the labeled stand-down marker. Not foldable (`canFold` refuses it), so no entry
  // is ever written for it and this row is never read; it exists because the table is
  // exhaustive over InsightType. When the course RE-FIRES, the chronicity finding returns
  // under its own key, and the marker's absence from the set is what release-on-absence
  // sees — the returning course renders as a full card, never as a strip.
  stood_down: {
    increaseOnly: [],
    decreaseOnly: [],
    arrivesWithPair: [],
    promoteOnly: [],
    laterInstant: [],
    anyChange: [],
    reason: () => 'new_episode',
  },
};

// A dotted-path read, normalised to a fingerprint value: absent → null; an array is a SET
// (sorted, joined) so `flags` order never counts as a change; any other object is JSON.
function readPath(finding: SignalFinding, path: string): string | number | boolean | null {
  let cur: unknown = finding;
  for (const seg of path.split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return null;
    cur = (cur as Record<string, unknown>)[seg];
  }
  if (cur === undefined || cur === null) return null;
  if (Array.isArray(cur)) return [...cur].map(String).sort().join('|');
  if (typeof cur === 'object') return JSON.stringify(cur);
  if (typeof cur === 'string' || typeof cur === 'number' || typeof cur === 'boolean') return cur;
  return null;
}

/** Every path a spec names, in one list. */
export function specPaths(spec: MaterialSpec): string[] {
  return [
    ...spec.increaseOnly,
    ...spec.decreaseOnly,
    ...spec.arrivesWithPair.flatMap(({ path, pair }) => [path, pair]),
    ...spec.promoteOnly.map(({ path }) => path),
    ...spec.anyChange,
    ...spec.laterInstant,
  ];
}

/** The finding's material fields (§5.3), by dotted path, plus `type` — the record's facts under
 *  `record.*` when the caller has them (absent → `null`, like any missing field), and the set's
 *  facts under `set.*`. A `set.*` path is written only when the caller passed the set: with no
 *  set in hand the pair is UNKNOWN, not off, so the key is left out and `materialChange` skips it
 *  as it skips any field a stored fingerprint never carried; the next reconcile writes it. */
export function foldFingerprint(finding: SignalFinding, record: RecordFacts = {}, set?: SetFacts): FoldFingerprint {
  const spec = MATERIAL_FIELDS[finding.type];
  const fp: FoldFingerprint = { type: finding.type };
  for (const path of specPaths(spec)) {
    if (path.startsWith('set.')) {
      if (set) fp[path] = readPath(set as unknown as SignalFinding, path.slice('set.'.length));
      continue;
    }
    fp[path] = path.startsWith('record.')
      ? readPath(record as unknown as SignalFinding, path.slice('record.'.length))
      : readPath(finding, path);
  }
  return fp;
}

function asInstant(v: string | number | boolean | null | undefined): number | null {
  if (typeof v !== 'string') return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}

function asNumber(v: string | number | boolean | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * The reason a folded card should come back, or null when nothing material moved. A pure
 * function of the two fingerprints — it never reads the clock (DF-5), never reads the
 * finding set, never reads storage.
 *
 * Precedence, when several fields move in one regen: the structural change (a tier, an
 * ask, a direction) names the reason before a count does — "the vet ask changed" is the
 * more informative line when both are true. A field the STORED fingerprint never carried
 * (an older build's fingerprint after an upgrade) is skipped rather than treated as a
 * change, so an upgrade never re-opens every fold on the device at once.
 */
export function materialChange(prev: FoldFingerprint, next: FoldFingerprint): BackBecauseReason | null {
  const type = next.type as InsightType;
  if (prev.type !== type) return null;
  const spec = MATERIAL_FIELDS[type];
  if (!spec) return null;
  const has = (f: string) => Object.prototype.hasOwnProperty.call(prev, f);
  for (const f of spec.anyChange) {
    if (has(f) && prev[f] !== next[f]) return spec.reason(f, 'change');
  }
  for (const { path, order } of spec.promoteOnly) {
    const a = typeof prev[path] === 'string' ? order.indexOf(prev[path] as string) : -1;
    const b = typeof next[path] === 'string' ? order.indexOf(next[path] as string) : -1;
    if (has(path) && a >= 0 && b > a) return spec.reason(path, 'promote');
  }
  for (const { path, pair } of spec.arrivesWithPair) {
    // Both keys must be stored: a fingerprint from before the pair fact existed cannot say
    // whether the flag arrived or hopped, so it decides nothing (the upgrade rule above).
    if (has(path) && has(pair) && next[path] === true && prev[path] !== true && prev[pair] !== true) {
      return spec.reason(path, 'turn_on');
    }
  }
  for (const f of spec.increaseOnly) {
    const a = asNumber(prev[f]);
    const b = asNumber(next[f]);
    if (has(f) && a !== null && b !== null && b > a) return spec.reason(f, 'increase');
  }
  for (const f of spec.decreaseOnly) {
    const a = asNumber(prev[f]);
    const b = asNumber(next[f]);
    if (has(f) && a !== null && b !== null && b < a) return spec.reason(f, 'decrease');
  }
  for (const f of spec.laterInstant) {
    const a = asInstant(prev[f]);
    const b = asInstant(next[f]);
    if (has(f) && a !== null && b !== null && b > a) return spec.reason(f, 'later');
  }
  return null;
}

/**
 * A record witness the fold already holds is never overwritten by a read that did not
 * answer: `laterInstant` fields that are null on the new fingerprint keep the stored value,
 * so a transient store failure cannot erase the instant a later episode is judged against.
 */
function keepWitnesses(prev: FoldFingerprint, next: FoldFingerprint): FoldFingerprint {
  const spec = MATERIAL_FIELDS[next.type as InsightType];
  if (!spec || spec.laterInstant.length === 0) return next;
  let out = next;
  for (const f of spec.laterInstant) {
    if ((next[f] === null || next[f] === undefined) && prev[f] != null) {
      if (out === next) out = { ...next };
      out[f] = prev[f];
    }
  }
  return out;
}

function sameFingerprint(a: FoldFingerprint, b: FoldFingerprint): boolean {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
}

/**
 * The pure reconcile (§5.3 release rules), run against the settled finding set:
 *
 *   1. A folded finding whose key is ABSENT from the set has its entry deleted — so when
 *      it re-fires after standing down it renders as a full card (Dr. Chen's trigger 4).
 *   2. A folded finding that moved materially becomes `reopened` with its reason.
 *   3. A folded finding that moved but NOT materially (a count aging down as the window
 *      slides) stays folded, and its stored fingerprint follows the record down — so the
 *      NEXT new episode is an increase from where the record actually is, not from where
 *      it was on the day of the fold. (Fold at 8; the window ages to 6; a new episode
 *      makes 7. Against the fold-day 8 that is a decrease; against the record it is the
 *      new episode it is.)
 *   4. A `reopened` entry whose fingerprint changed at all is deleted (the line clears).
 *   5. The record's witness (`record.lastEpisodeIso`) re-opens on a LATER instant only, and a
 *      read that did not answer never erases the witness a fold already holds.
 *   6. The set's facts (`set.*`, CUL-1273) are read from `findings` itself, so every card's
 *      fingerprint carries the pair it belongs to.
 *   7. An entry whose key more than one finding in the set claims is deleted (CUL-1213), so
 *      neither card renders folded or wears the other's Back-because line.
 *
 * `nowIso` is passed in, never read here: the only clock this function touches is the
 * timestamp it STAMPS on a release, and the decision never depends on it. Returns the
 * same `entries` object when nothing changed, so a caller can skip the write.
 */
export function reconcileFolds(
  entries: PetFoldEntries,
  findings: readonly SignalFinding[],
  nowIso: string,
  /** The record's facts for a finding (CUL-785) — the zone's `useLastEpisodeDates` read;
   *  absent for callers that have none (every row then carries a null witness). */
  recordOf: (finding: SignalFinding) => RecordFacts = () => ({}),
): { entries: PetFoldEntries; changed: boolean } {
  const byKey = new Map<string, SignalFinding>();
  for (const f of findings) byKey.set(foldIdentity(f), f);
  const shared = sharedFoldIdentities(findings);
  let changed = false;
  const next: PetFoldEntries = { ...entries };
  for (const [key, entry] of Object.entries(entries)) {
    const finding = byKey.get(key);
    // 7. A key two findings claim is released (CUL-1213): its fingerprint is one card's and
    //    the set holds two, so any verdict here would be about the wrong one.
    if (!finding || shared.has(key)) {
      delete next[key];
      changed = true;
      continue;
    }
    const fp = keepWitnesses(
      entry.fingerprint,
      foldFingerprint(finding, recordOf(finding), setFactsFor(finding, findings)),
    );
    if (entry.state === 'folded') {
      const reason = materialChange(entry.fingerprint, fp);
      if (reason) {
        next[key] = { state: 'reopened', reason, fingerprint: fp, atIso: nowIso };
        changed = true;
      } else if (!sameFingerprint(entry.fingerprint, fp)) {
        next[key] = { ...entry, fingerprint: fp };
        changed = true;
      }
    } else if (!sameFingerprint(entry.fingerprint, fp)) {
      delete next[key];
      changed = true;
    }
  }
  return changed ? { entries: next, changed } : { entries, changed };
}

/** A fresh `folded` entry for a finding the owner just compacted, carrying the record's
 *  facts as of the fold so the next episode is judged against where the record IS, and the
 *  set's facts when the caller has the set (without them the pair is left unknown, never
 *  written as off: see `foldFingerprint`). */
export function foldedEntry(
  finding: SignalFinding,
  nowIso: string,
  record: RecordFacts = {},
  set?: SetFacts,
): FoldEntry {
  return { state: 'folded', fingerprint: foldFingerprint(finding, record, set), foldedAtIso: nowIso };
}

// ── The AsyncStorage shell ────────────────────────────────────────────────────

// The clear epoch — `lib/signalArrival`'s idiom, for the same reason. A blob write is a
// read-modify-write, and the zone fires it un-awaited; a `clearSignalFold()` landing
// between the read and the write would let the stale write put the WHOLE previous
// account's map back after `wipeLocalSession()` had already returned clean. Capture the
// epoch on entry, re-check before writing, abandon on a wipe — AND re-check after the
// write, repairing if a clear landed anywhere inside the call (CUL-826: the pre-write
// check alone holds for most interleavings, not all; see `writeFoldEntries` and
// `clearSignalFold`, which bumps on both sides of its removal for the same reason).
// Module-local because this module's clear IS the key's only wipe.
let clearEpoch = 0;

/**
 * The post-write half of the guard, shared by every writer here. A clear whose removal
 * landed between a writer's pre-write re-check and its `setItem` leaves the writer's
 * blob on disk AFTER `wipeLocalSession()` returned clean — so the writer re-reads the
 * epoch once its write is down and removes the key if a clear happened at any point
 * during the call. After a wipe, empty is the correct state, so this can only ever
 * discard the calling write's own entry; the next legitimate write puts it back.
 */
async function repairIfClearedSince(epoch: number): Promise<void> {
  if (clearEpoch !== epoch) {
    await AsyncStorage.removeItem(SIGNAL_FOLD_STORAGE_KEY);
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isEntry(v: unknown): v is FoldEntry {
  if (!isRecord(v) || !isRecord(v.fingerprint)) return false;
  if (v.state === 'folded') return typeof v.foldedAtIso === 'string';
  if (v.state === 'reopened') return typeof v.reason === 'string' && typeof v.atIso === 'string';
  return false;
}

/** Discard anything that is not this module's shape — a hand-edited, half-written, or
 *  future-version blob is dropped entry by entry rather than trusted. */
function sanitizeStore(parsed: unknown): FoldStore {
  if (!isRecord(parsed)) return {};
  const store: FoldStore = {};
  for (const [petId, entries] of Object.entries(parsed)) {
    if (!isRecord(entries)) continue;
    const clean: PetFoldEntries = {};
    for (const [key, entry] of Object.entries(entries)) {
      if (isEntry(entry)) clean[key] = entry;
    }
    if (Object.keys(clean).length > 0) store[petId] = clean;
  }
  return store;
}

/** The whole blob, or null when storage could not be read (as distinct from empty). */
async function readStore(): Promise<FoldStore | null> {
  let raw: string | null;
  try {
    raw = await AsyncStorage.getItem(SIGNAL_FOLD_STORAGE_KEY);
  } catch {
    // Storage did not answer. Distinct from a blob that answered with garbage (below):
    // that one is discarded; this one must leave the surface exactly as it was.
    return null;
  }
  if (!raw) return {};
  try {
    return sanitizeStore(JSON.parse(raw));
  } catch {
    return {};
  }
}

/**
 * One pet's entries. `{}` when nothing is folded; **`null` when storage could not be
 * read** — the caller must treat that as "unanswered" and leave the surface as it was
 * (C-12: never release, never fold, never write on a read that did not answer). A
 * corrupted blob reads as `{}`: it answered, with nothing usable, and the next write
 * replaces it.
 */
export async function readFoldEntries(petId: string): Promise<PetFoldEntries | null> {
  const store = await readStore();
  if (store === null) return null;
  return store[petId] ?? {};
}

/**
 * Replace one pet's entries (an empty map removes the pet's key). Read-modify-write on
 * the blob, epoch-guarded; best-effort — a write failure is logged, never thrown, because
 * a fold is a convenience and an owner-facing error about it would be worse than the
 * fold not sticking.
 */
export async function writeFoldEntries(petId: string, entries: PetFoldEntries): Promise<void> {
  const epoch = clearEpoch;
  try {
    const store = (await readStore()) ?? {};
    // A wipe landed while we were reading; writing now would restore the map the sign-out
    // just destroyed. Losing this one fold is the correct outcome.
    if (clearEpoch !== epoch) return;
    if (Object.keys(entries).length === 0) delete store[petId];
    else store[petId] = entries;
    await AsyncStorage.setItem(SIGNAL_FOLD_STORAGE_KEY, JSON.stringify(store));
    await repairIfClearedSince(epoch);
  } catch (e) {
    console.warn('[signalFold] write failed:', e);
    return;
  }
  notifyFoldStore(petId);
}

// ── A second writer (D2-3 · CUL-1065) ─────────────────────────────────────────
// The Signal's own screen folds the Home card from OFF Home (*Keep it compact on Home*),
// so Home's `useSignalFold` needs to hear that the store moved while it was not looking:
// its reconcile keys on the findings' content, and a fold written elsewhere changes no
// finding. One in-process listener list, notified after a successful write, keyed by pet
// so a listener for another pet ignores it. Never persisted, never synced — the store on
// disk is still the one source; this is only the knock on the door.

type FoldStoreListener = (petId: string) => void;
const foldListeners = new Set<FoldStoreListener>();

/** Hear every successful `writeFoldEntries`. Returns the unsubscribe. */
export function subscribeFoldStore(listener: FoldStoreListener): () => void {
  foldListeners.add(listener);
  return () => {
    foldListeners.delete(listener);
  };
}

function notifyFoldStore(petId: string): void {
  for (const l of foldListeners) l(petId);
}

/**
 * Drop the entries of pets this device no longer knows (§5.1: "entries whose pet is no
 * longer in the store are pruned on read"). Epoch-guarded like every write here.
 */
export async function pruneFoldStore(keepPetIds: readonly string[]): Promise<void> {
  // An empty keep-list is never a prune instruction — it is a store that has not loaded.
  if (keepPetIds.length === 0) return;
  const epoch = clearEpoch;
  try {
    const store = await readStore();
    if (store === null || clearEpoch !== epoch) return;
    const keep = new Set(keepPetIds);
    const stale = Object.keys(store).filter((id) => !keep.has(id));
    if (stale.length === 0) return;
    for (const id of stale) delete store[id];
    await AsyncStorage.setItem(SIGNAL_FOLD_STORAGE_KEY, JSON.stringify(store));
    await repairIfClearedSince(epoch);
  } catch (e) {
    console.warn('[signalFold] prune failed:', e);
  }
}

/**
 * Sign-out teardown (DF-6 / FS-10 / B-402 FR-9 parity) — wired into `wipeLocalSession`
 * BY NAME. Best-effort and idempotent, like every other clear on that path.
 */
export async function clearSignalFold(): Promise<void> {
  // Bumped on BOTH sides of the removal (CUL-826; the observation-fold sibling's fix).
  // The bump before it catches a write already in flight. It does NOT catch a write that
  // STARTS after the bump and whose read straddles the removal: that write snapshots the
  // already-bumped epoch, reads the pre-wipe blob, and its re-check compares equal — so
  // it writes the previous account's map back after `wipeLocalSession()` has returned
  // clean. The bump after the removal makes any write whose read spans it see a change.
  clearEpoch++;
  try {
    await AsyncStorage.removeItem(SIGNAL_FOLD_STORAGE_KEY);
  } catch (e) {
    console.warn('[signalFold] clear failed:', e);
  } finally {
    clearEpoch++;
  }
}
