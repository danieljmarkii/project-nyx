// The one reading of a saved Signal entry (CUL-3471).
//
// `ai_signals.findings` is a column a client can write, so an entry's shape is not assumed.
// `readSignalCache` puts every row through here, so a screen only ever holds entries that can be
// drawn, and `findingsUnreadable` when something was lost on the way. That mark is a possible
// warning: no screen may say all is quiet over it, and none has words for what it was. Pure.
import { findingIdentity } from './findingIdentity';
import { hasWarningField, INSIGHT_TYPES, isInsight, keptReadings } from './savedInsight';
import type { CachedFinding, IntakeDeclineFinding, SignalFinding } from './signal';
import { bannerCopy, isBannerSafetyFinding, warningUrgency } from './signalCopy';
import { signalHomeLabel, signalHomeLine } from './signalHomeLine';
import { isFallingVomitPair } from './signalVisible';
import { trialWent } from './trialNumbers';

/** Every safety type the client knows. The type settles the class: stored without it, or as an
 *  insight, it is still a warning, and the class is what draws, sorts and speaks it as one. */
const SAFETY_TYPES: Record<Extract<SignalFinding, { priorityClass: 'safety' }>['type'], true> = {
  incident_red_flag: true,
  intake_decline: true,
  symptom_burden: true,
  symptom_chronicity: true,
  symptom_worsening: true,
  weight_loss: true,
};

/** A finding that raises something: a warning, or one of the two rises ranked with the insights. One that
 *  raises can take another warning's place, so a trial card nobody can tell the direction of is not one: it
 *  may be a fall. Nor is it calm (`reassures`, `lib/signalKept.ts`; CUL-3618). */
export function raises(cached: CachedFinding): boolean {
  const f = cached?.finding;
  if (f?.type === 'trial_response') return trialWent(f) === 'rise';
  // The engine emits `gap_shortening` and this build's types do not list it (`lib/signalTitle.ts`).
  const type: string | undefined = f?.type;
  return f?.priorityClass === 'safety' || type === 'gap_shortening';
}

export interface EntryRead {
  /** The entry as a screen may draw it, or null when there is nothing in it to draw. */
  entry: CachedFinding | null;
  /** Something in it could not be read, so it may have been a warning. */
  unreadable: boolean;
}

/** The tiers this build knows, loudest first. */
const TIERS: Partial<Record<string, readonly string[]>> = {
  symptom_burden: ['today', 'soon'],
  symptom_chronicity: ['firm', 'standard'],
  symptom_worsening: ['firm', 'standard', 'soft'],
};

const LOST: EntryRead = { entry: null, unreadable: true };

/**
 * A warning that can still be said keeps its place: one lost field must not cost its ask. A photo's
 * flags that cannot be read become none, which the copy already says as "a possible red flag"
 * (`incidentFlagPhrase`), and a food label that is not text becomes no label. A tier that cannot be
 * read asks at its loudest, as a weight warning's does; a photo's comes off, which leaves the shipped
 * "call your vet today", since "a read says call your vet now" is a fact this phone does not hold (PM
 * ruling A, CUL-3537). Off, not left: a page that reads the entry again would find it damaged again and
 * drop the warning, as Record did. `partly` when what was lost was
 * part of the claim, so the page also says it could not read everything.
 */
function mended(finding: SignalFinding): { finding: SignalFinding; partly: boolean } {
  const tier: unknown = (finding as { tier?: unknown }).tier;
  const tiers = Object.hasOwn(TIERS, finding.type) ? TIERS[finding.type] : undefined;
  if (tiers && !tiers.includes(tier as string)) return { finding: { ...finding, tier: tiers[0] } as SignalFinding, partly: true };
  if (finding.type === 'incident_red_flag') {
    const stored: unknown = finding.flags;
    const oddTier = tier != null && tier !== 'call_now' && tier !== 'call_today';
    const flags = Array.isArray(stored) ? finding.flags.filter((kind) => kind === 'blood' || kind === 'foreign_material') : [];
    const lostFlags = !Array.isArray(stored) || flags.length !== stored.length;
    if (lostFlags || oddTier) return { finding: { ...finding, ...(lostFlags ? { flags } : {}), ...(oddTier ? { tier: undefined } : {}) }, partly: true };
  }
  if (finding.type === 'intake_decline' && finding.refusedFoodLabel != null && typeof finding.refusedFoodLabel !== 'string') {
    return { finding: { ...(finding as IntakeDeclineFinding), refusedFoodLabel: null }, partly: false };
  }
  return { finding, partly: false };
}

/** A week's two counts are drawn as they stand, and one that is no number takes the screen down. */
const countsUnreadable = (finding: SignalFinding): boolean =>
  finding.type === 'reflection' && [finding.currentCount, finding.priorCount].some((n: unknown) => n != null && typeof n !== 'number');

const hasPlace = (raw: unknown): boolean => Number.isFinite((raw as { rank?: unknown } | null | undefined)?.rank);

/** Reading a reading changes nothing, and an entry with nothing wrong comes back as itself. */
export function readEntry(raw: unknown, index = 0, nowMs = Date.now()): EntryRead {
  const stored = raw as { rank?: unknown; text?: unknown; memory?: unknown; finding?: { type?: unknown; priorityClass?: unknown } | null } | null | undefined;
  const type = stored?.finding?.type;
  if (!stored?.finding || typeof type !== 'string') return LOST;

  const given = stored.finding.priorityClass;
  const known = given === 'safety' || given === 'insight';
  const priorityClass = Object.hasOwn(SAFETY_TYPES, type) ? 'safety' : known ? given : 'insight';
  // A warning under another warning's name (CUL-3598): left there, a cat's 24 hours would not be counted.
  const { type: kind, fields: saved } = priorityClass === 'safety' ? keptReadings(type, stored.finding, stored.text, nowMs)[0] : { type, fields: stored.finding };
  const classed = (given === priorityClass && kind === type ? stored.finding : { ...saved, type: kind, priorityClass }) as SignalFinding;
  // This build may not know what the class would have said, so without one only a rise is kept, and a
  // request to weigh again, which may be a loss (CUL-3463).
  const classless = !known && priorityClass === 'insight';
  // A warning saved under one of the engine's calm names (CUL-3597) is kept by the same rule. A name this
  // build does not know is left alone, unless it has a warning's own field: a later server may have added an
  // insight. What the engine keeps beside a card (`memory`) it keeps for a warning alone, so it counts as the card's own.
  const whole = { ...(stored.memory as object), ...stored.finding };
  const misnamed = given === 'insight' && priorityClass === 'insight' && (INSIGHT_TYPES.has(type) ? !isInsight(type, whole, stored.text) : hasWarningField(whole));
  if ((classless || misnamed) && classed.type !== 'weight_recheck' && !raises({ finding: classed } as CachedFinding)) return LOST;
  if (countsUnreadable(classed)) return LOST;
  // Stored as calm, it is a warning here and calm to anything on the server that reads the class: the
  // written summary would not have been told of it. Nor would it, of what a wrong name hid.
  const miscast = (given === 'insight' && priorityClass === 'safety') || kind !== type;
  // Classed a warning under a name no warning has (CUL-3651): no screen has a row that says what it asks, so
  // the page says it could not read everything. An insight a later server adds is classed one, and stays calm.
  const unnamed = priorityClass === 'safety' && !Object.hasOwn(SAFETY_TYPES, kind);

  try {
    const { finding, partly } = mended(classed);
    // What every screen asks of a finding before it draws one. One that throws here would take
    // the screen, and the warnings beside it, down with it.
    findingIdentity(finding);
    warningUrgency(finding, nowMs);
    const line = signalHomeLine(finding, null, nowMs);
    if (isBannerSafetyFinding(finding)) bannerCopy(finding, '', nowMs);

    // A warning whose place is lost leads: it is never put under a calm card by where it sat. Only a
    // warning: a rise ranked with the insights would go above one.
    const rank = hasPlace(stored) ? (stored.rank as number) : finding.priorityClass === 'safety' ? -1 : index;
    // Without its sentence a warning is said from its own fields, in the words of Home's row.
    const text = typeof stored.text === 'string' ? stored.text : line === null ? '' : signalHomeLabel(line);
    if (text === '' && finding.type === 'stood_down') return LOST;
    const same = finding === stored.finding && rank === stored.rank && text === stored.text;
    return { entry: same ? (raw as CachedFinding) : { ...(raw as CachedFinding), rank, text, finding }, unreadable: classless || misnamed || partly || miscast || unnamed };
  } catch (e) {
    console.warn('[signal-entry] a saved finding could not be read:', e);
    return LOST;
  }
}

export interface EntriesRead {
  findings: CachedFinding[];
  unreadable: boolean;
}

/** A saved list. What was lost may have said the pet is not eating, and fewer vomits is no good
 *  news beside that (`isFallingVomitPair`), so it is withheld from a list that lost anything. A card
 *  that lost its place keeps where it was stored, unless a warning comes after it there: then it goes
 *  straight after the last warning (CUL-3537). */
export function readEntries(raw: unknown, nowMs = Date.now()): EntriesRead {
  if (!Array.isArray(raw)) return { findings: [], unreadable: true };
  const reads = raw.map((entry, i) => readEntry(entry, i, nowMs));
  const unreadable = reads.some((r) => r.unreadable);
  const lastWarning = Math.max(...reads.map(({ entry }) => (entry?.finding.priorityClass === 'safety' ? entry.rank : -Infinity)));
  const placed = (entry: CachedFinding, i: number): CachedFinding =>
    hasPlace(raw[i]) || entry.finding.priorityClass === 'safety' || entry.rank > lastWarning ? entry : { ...entry, rank: lastWarning + 0.5 };
  const findings = reads.flatMap((r, i) => (r.entry && !(unreadable && isFallingVomitPair(r.entry.finding)) ? [placed(r.entry, i)] : []));
  return { findings, unreadable };
}
