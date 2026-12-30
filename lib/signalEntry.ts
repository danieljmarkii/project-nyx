// The one reading of a saved Signal entry (CUL-3471).
//
// `ai_signals.findings` is a column a client can write, so an entry's shape is not assumed.
// `readSignalCache` puts every row through here, so a screen only ever holds entries that can be
// drawn, and `findingsUnreadable` when something was lost on the way. That mark is a possible
// warning: no screen may say all is quiet over it, and none has words for what it was. Pure.
import { findingIdentity } from './findingIdentity';
import type { CachedFinding, IntakeDeclineFinding, SignalFinding } from './signal';
import { bannerCopy, isBannerSafetyFinding, warningUrgency } from './signalCopy';
import { signalHomeLabel, signalHomeLine } from './signalHomeLine';
import { isFallingVomitPair } from './signalVisible';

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

/** A finding that raises something: a warning, or one of the two rises ranked with the insights. */
export function raises(cached: CachedFinding): boolean {
  const f = cached?.finding;
  if (f?.type === 'trial_response') return f.comparisonDirection === 'more_during_trial';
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

const LOST: EntryRead = { entry: null, unreadable: true };

/**
 * A warning that can still be said keeps its place: one lost field must not cost its ask. A photo's
 * flags that cannot be read become none, which the copy already says as "a possible red flag"
 * (`incidentFlagPhrase`), and a food label that is not text becomes no label. `partly` when what was
 * lost was part of the claim.
 */
function mended(finding: SignalFinding): { finding: SignalFinding; partly: boolean } {
  if (finding.type === 'incident_red_flag') {
    const stored: unknown = finding.flags;
    const flags = Array.isArray(stored) ? finding.flags.filter((kind) => kind === 'blood' || kind === 'foreign_material') : [];
    if (!Array.isArray(stored) || flags.length !== stored.length) return { finding: { ...finding, flags }, partly: true };
  }
  if (finding.type === 'intake_decline' && finding.refusedFoodLabel != null && typeof finding.refusedFoodLabel !== 'string') {
    return { finding: { ...(finding as IntakeDeclineFinding), refusedFoodLabel: null }, partly: false };
  }
  return { finding, partly: false };
}

/** Reading a reading changes nothing, and an entry with nothing wrong comes back as itself. */
export function readEntry(raw: unknown, index = 0, nowMs = Date.now()): EntryRead {
  const stored = raw as { rank?: unknown; text?: unknown; finding?: { type?: unknown; priorityClass?: unknown } | null } | null | undefined;
  const type = stored?.finding?.type;
  if (!stored?.finding || typeof type !== 'string') return LOST;

  const given = stored.finding.priorityClass;
  const known = given === 'safety' || given === 'insight';
  const priorityClass = Object.hasOwn(SAFETY_TYPES, type) ? 'safety' : known ? given : 'insight';
  const { finding, partly } = mended((given === priorityClass ? stored.finding : { ...stored.finding, priorityClass }) as SignalFinding);
  // This build may not know what the class would have said, so only a rise is kept without one.
  const classless = !known && priorityClass === 'insight';
  if (classless && !raises({ finding } as CachedFinding)) return LOST;

  try {
    // What every screen asks of a finding before it draws one. One that throws here would take
    // the screen, and the warnings beside it, down with it.
    findingIdentity(finding);
    warningUrgency(finding, nowMs);
    const line = signalHomeLine(finding, null, nowMs);
    if (isBannerSafetyFinding(finding)) bannerCopy(finding, '', nowMs);

    const rank = typeof stored.rank === 'number' && Number.isFinite(stored.rank) ? stored.rank : index;
    // Without its sentence a warning is said from its own fields, in the words of Home's row.
    const text = typeof stored.text === 'string' ? stored.text : line === null ? '' : signalHomeLabel(line);
    if (text === '' && finding.type === 'stood_down') return LOST;
    const same = finding === stored.finding && rank === stored.rank && text === stored.text;
    return { entry: same ? (raw as CachedFinding) : { ...(raw as CachedFinding), rank, text, finding }, unreadable: classless || partly };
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
 *  news beside that (`isFallingVomitPair`), so it is withheld from a list that lost anything. */
export function readEntries(raw: unknown, nowMs = Date.now()): EntriesRead {
  if (!Array.isArray(raw)) return { findings: [], unreadable: true };
  const reads = raw.map((entry, i) => readEntry(entry, i, nowMs));
  const unreadable = reads.some((r) => r.unreadable);
  const findings = reads.flatMap((r) => (r.entry && !(unreadable && isFallingVomitPair(r.entry.finding)) ? [r.entry] : []));
  return { findings, unreadable };
}
