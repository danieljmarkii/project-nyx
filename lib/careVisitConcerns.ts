import AsyncStorage from '@react-native-async-storage/async-storage';
import { careStateTakesAnswers, careStateViewOf, type CareSign, type CareStateValue } from './careState';
import { readSignalCache } from './signal';
import { signalTitle } from './signalTitle';
import { localDayOf } from './careQuestions';

// What Home is raising, as a vet visit can answer it (Engines v3 PR-35, CUL-1418;
// docs/nyx-care-state-requirements.md §3.2, §3.4).
//
// WHERE THE ANSWER IS GIVEN (Correct the visit row 13, CUL-2825; the PM's ruling on CUL-2941):
// the Visited face of the one page, one *Talked about it* row per concern still open
// (`concernsToOffer`, `lib/visitConcernAnswer.ts`). Until row 13 it was a chip row on the
// retired How did it go? screen, pre-selected from ticks made on the retired notes screen.
//
// THE ROWS ARE THE SERVER'S CONCERNS, nothing else. Only a finding the server wrote a care
// state on is offered (`careStateViewOf`), so with the flag off the list is empty. One row
// per SIGN: chronicity and worsening for one sign share one care state (finding identity),
// and an answer is per sign (§3.2). Escalations are never rows here: they carry no care
// state (AC 3).

export interface HomeConcernRow {
  sign: CareSign;
  /** The finding's title as Home and the Signal screen show it. */
  title: string;
  state: CareStateValue;
  /**
   * The first visit day an answer about this concern can be TRUE for, or null when the
   * record cannot say (a worsening card alone): the server then judges it.
   *
   *   - the concern's onset (⑦'s `firstOnsetIso`): a visit before the vomiting began was not
   *     about it (§3.2; the server refuses it too, but the saved moment would still say
   *     "talked about it");
   *   - on a concern that CAME BACK, the day of the Signal that says so: the re-raise is on or
   *     before it, and §4.5 releases the latch only on an answer dated after the re-raise. A
   *     visit backdated before that is about the old course, not the worsening (adversarial F1).
   */
  answerableFrom: string | null;
}

/**
 * The pet's concerns with a care state, one per sign, in the cache's rank order. Null when
 * the cache could not be read (offline), which is not the same as none (C-12): the caller
 * then shows nothing new rather than claiming Home was raising nothing.
 */
export async function readHomeConcerns(petId: string): Promise<HomeConcernRow[] | null> {
  let cache;
  try {
    cache = await readSignalCache(petId);
  } catch (e) {
    console.warn('[careVisitConcerns] signal read failed:', e);
    return null;
  }
  if (!cache) return [];
  const onsetBySign = new Map<string, string>();
  for (const c of cache.findings) {
    if (c.finding.type !== 'symptom_chronicity') continue;
    const day = localDayOf(c.finding.firstOnsetIso);
    if (day) onsetBySign.set(c.finding.symptomType, day);
  }
  const cacheDay = localDayOf(cache.generatedAt);
  const out: HomeConcernRow[] = [];
  const seen = new Set<CareSign>();
  for (const c of [...cache.findings].sort((a, b) => a.rank - b.rank)) {
    const view = careStateViewOf(c.finding);
    if (!view || seen.has(view.sign)) continue;
    seen.add(view.sign);
    const bounds = [onsetBySign.get(view.sign) ?? null, view.state === 'raised_again' ? cacheDay : null]
      .filter((d): d is string => d !== null)
      .sort();
    out.push({
      sign: view.sign,
      title: signalTitle(c.finding, null),
      state: view.state,
      answerableFrom: bounds.length > 0 ? bounds[bounds.length - 1] : null,
    });
  }
  return out;
}

/** The concerns a visit on `visitedOn` can be asked about: none whose answer could not be
 *  true for that day (a visit before the concern began, or before it came back). Re-derived
 *  from the visit's day, so moving the date moves the list with it. Moved here unchanged
 *  from the retired How did it go? screen (CUL-2825). */
export function answerableConcerns(rows: readonly HomeConcernRow[], visitedOn: string): HomeConcernRow[] {
  return rows.filter((r) => r.answerableFrom === null || visitedOn >= r.answerableFrom);
}

/**
 * The concerns the Visited face offers *Talked about it* for (CUL-2941, option 1):
 * answerable for the visit's day, STILL OPEN, and not already answered at this visit.
 *
 * "Still open" is Home's own rule (`careStateTakesAnswers`): raised, raised again, or a
 * booked visit. A concern the server already holds as with the vet or recheck booked is not
 * offered, which is narrower than the retired screen: a second answer there quiets nothing
 * and could only re-date the first.
 */
export function concernsToOffer(
  rows: readonly HomeConcernRow[],
  visitedOn: string,
  answered: ReadonlySet<string>,
): HomeConcernRow[] {
  return answerableConcerns(rows, visitedOn).filter(
    (r) => careStateTakesAnswers({ state: r.state, sign: r.sign, text: null, backLine: null }) && !answered.has(r.sign),
  );
}

// ── The in-room ticks (device-local) ─────────────────────────────────────────────
//
// NOTHING WRITES OR READS A TICK ANY MORE (row 13, CUL-2825). The notes screen that set them
// and the How did it go? screen that turned them into pre-selections both retired, and
// *Talked about it* is now one press on the visit's page. What stays is the clearing: a
// phone updated mid-visit can still hold ticks, and they go when their visit is saved and at
// sign-out, so nothing stored outlives its account.

export const CARE_VISIT_TICKS_STORAGE_KEY = 'nyx.careVisitTicks';

type TickStore = Record<string, string[]>;
let clearEpoch = 0;

async function readTicks(): Promise<TickStore> {
  try {
    const raw = await AsyncStorage.getItem(CARE_VISIT_TICKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: TickStore = {};
    for (const [id, signs] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(signs)) out[id] = signs.filter((x): x is string => typeof x === 'string');
    }
    return out;
  } catch {
    // Unreadable reads as no ticks: the owner then answers each row herself, which is the
    // recoverable direction (a tick only ever pre-selects).
    return {};
  }
}

/** Forget an appointment's ticks once its visit is saved. */
export async function clearCareVisitTicksFor(appointmentId: string): Promise<void> {
  const epoch = clearEpoch;
  const store = await readTicks();
  if (!(appointmentId in store) || epoch !== clearEpoch) return;
  const { [appointmentId]: _gone, ...rest } = store;
  try {
    await AsyncStorage.setItem(CARE_VISIT_TICKS_STORAGE_KEY, JSON.stringify(rest));
  } catch {
    // Best-effort: a stale entry names an appointment that is already attended.
  }
}

/** Sign-out teardown, wired into `wipeLocalSession` (FR-9 parity): each key names an
 *  appointment in the previous owner's account, and each sign a concern about their pet. */
export async function clearCareVisitTicks(): Promise<void> {
  clearEpoch += 1;
  try {
    await AsyncStorage.removeItem(CARE_VISIT_TICKS_STORAGE_KEY);
  } catch {
    // Best-effort, like every other clear in that list.
  }
}
