import { resolveRecordPetName, usePetStore, type Pet } from '../store/petStore';
import type { Rundown } from './rundown';
import { buildWorthRaising, type WorthRaising, type WorthRaisingInput, type WorthRaisingRow } from './getReady';
import { buildTrialScreenModel } from './trialScreenModel';
import { UNKNOWN_ALLOWED_SET } from './trialAllowedSet';
import { NO_LEDGER_FACTS, recheckFactsState } from './trialRecheck';
import { readScreenSentences } from './getReadySignal';
import { withEveryKnownTrialWarning, withKnownTrialWarnings } from './trialWarningMemory';
import { carryUnanswered, READ_EARLIER } from './worthRaisingCarry';
import { readVisitIntakeDecline, visitDeclinesFor } from './getReadyIntake';
import {
  loadDietTrialFacts,
  loadTrialPredicateFacts,
  vomitLineMayReassure,
  type TrialPredicateFacts,
} from './dietTrialFacts';
import { isAnimalNotEating, resolveTrialStrip, shownWarningIsEarlier, trialEatingUnknown, trialReadGap, trialResponseSoFarLine } from './dietTrialCard';
import { lastAnsweredSignal, readSignalCache, signalThatCounts, type CachedFinding, type SignalCacheRow } from './signal';
import { withWarningsBeside } from './signalKept';
import { loadMaskingRecord, maskedTrialSentence, maskingFor, maskSignalRows } from './screenMasking';
import { signalSymptomOf } from './signalWindows';
import { symptomWord, withIntakeSentencesAt } from './signalCopy';
import { worthRaisingChangesAtMs } from './visitClock';
import { signalTrialWindowOf } from './signalScreen';
import { toLocalDayKey } from './utils';

// Worth raising, built for one booking's pet (CUL-903 VV-5; vet-visits spec §4.1 B1).
//
// ONE BUILDER, TWO SURFACES (Correct the visit row 12, CUL-2930; CV-12.2). Get ready
// (`app/rundown.tsx`) and the one page's Booked face (`hooks/useBookedVisit.ts`) both call
// this, so the rows an owner reads before a visit are the same rows wherever she reads them.
// Moved here from `app/rundown.tsx` unchanged; that file's header keeps the account of why
// it reads `readSignalCache` directly and never `useSignal()` (AC 4: zero model calls).

/**
 * How long Get ready waits on the Signal cache before drawing the page without it (F7).
 *
 * The cache is the page's one NETWORK read, and `lib/supabase.ts` sets no fetch
 * timeout: on a connection that is up but stalled (clinic Wi-Fi) the request neither
 * answers nor fails until the OS gives up, about a minute later. Everything else on
 * the page is local and already built, and the owner sat on "Pulling … together" in
 * the waiting room for all of it. Past the bound the read counts as unreadable, the
 * case the gap line already names, so the page says the Signal is missing instead of
 * waiting for it. Four seconds is well past a healthy read and well short of an owner
 * giving up on the screen.
 */
const SIGNAL_CACHE_WAIT_MS = 4_000;

/**
 * `read`'s answer, or null if it has not given one within `ms`. A rejection is null too.
 *
 * The read is not cancelled (a promise cannot be) and is left to finish on its own.
 * That is safe only because it is a SELECT, so the abandoned read writes nothing.
 * Racing a call that WRITES is the defect `lib/trialContaminant.ts`'s
 * `noteTrialFlagShown` header records: the loser went on to spend a budget for a
 * heads-up nobody was shown.
 */
function answeredWithin<T>(read: Promise<T | null>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const bound = setTimeout(() => resolve(null), ms);
    read.then(
      (value) => {
        clearTimeout(bound);
        resolve(value);
      },
      () => {
        clearTimeout(bound);
        resolve(null);
      },
    );
  });
}

/**
 * The warnings the row every screen shares holds and a damaged reply does not (CUL-3537): what the
 * reply lost may be one Home is still showing. Null for a reply that could be read in full, so no older
 * row ever joins one.
 */
function warningsBeyond(fresh: SignalCacheRow, petId: string, nowMs: number): { findings: CachedFinding[]; generatedAt: string | null } | null {
  const held = fresh.findingsUnreadable ? lastAnsweredSignal(petId) : undefined;
  const shared = held && signalThatCounts(held);
  if (!shared) return null;
  try {
    const own = new Set(fresh.findings.map((c) => c.finding));
    const findings = withWarningsBeside(fresh, shared, false, nowMs).findings.filter((c) => !own.has(c.finding));
    return findings.length > 0 ? { findings, generatedAt: shared.generatedAt } : null;
  } catch (e) {
    // Here it would count as the reply failing, and take the reply's own warnings with it.
    console.warn('[Get ready] the shared warnings could not be read:', e);
    return null;
  }
}

/**
 * Worth raising, for this appointment's pet.
 *
 * The Signal cache is read here and its FAILURE is kept distinct from its emptiness
 * (`findings: null` vs `[]`) — the whole point of the gap line the section renders.
 * The trial facts fail closed the way Home's do: an input that is not confirmed for
 * this pet suppresses the reassuring trial row rather than risking the previous pet's.
 */
export async function buildForAppointment(
  built: Rundown,
  subjectId: string,
  myId: number,
  loadIdRef: { current: number },
): Promise<WorthRaising> {
  // ONE snapshot, read once. Two `getState()` calls here were not a race — both are
  // synchronous with no await between them — but a reader has to prove that each time.
  const { pets } = usePetStore.getState();
  const pet = pets.find((p) => p.id === subjectId) ?? null;

  // One clock for every read and the build, so the two trial reads bound the same window.
  const nowMs = Date.now();
  const [signalRow, trialRead, recheckRead, petDeclines] = await Promise.all([
    answeredWithin(
      readSignalCache(subjectId)
        // `row ? row.findings : null` — NOT `row?.findings ?? []`, and the difference is
        // the whole point of the two states.
        //
        // `readSignalCache` returns null when there is NO CACHE ROW, and it gets there
        // without throwing: PostgREST's `maybeSingle()` answers zero rows with
        // `{data: null, error: null}`. So the `?? []` form turned "the engine has never
        // run for this pet" into "the engine found nothing" — `signalUnavailable` false,
        // no gap line, and the quiet-record treatment on a record nobody has looked at.
        // Reachable on a new pet booking a first appointment, and on any pet whose regens
        // have never succeeded. Absence of a computed finding is not absence of a finding.
        //
        // `row.findings` is already `[]` when the engine ran and found nothing, so the
        // genuinely-quiet record still renders mock B1b. The row's `generated_at` rides with
        // them: it is half the trial anchor (CUL-1364).
        .then((row) => (row ? { findings: row.findings, unreadable: row.findingsUnreadable === true, generatedAt: row.generatedAt, engineFlags: row.engineFlags ?? null, beyond: warningsBeyond(row, subjectId, nowMs) } : null))
        // A throw is the other unreadable case (offline, or a failed request).
        .catch(() => null),
      // And a read that has done neither by the bound is the third (F7).
      SIGNAL_CACHE_WAIT_MS,
    ),
    pet
      ? loadDietTrialFacts({
          pet: { id: pet.id, name: pet.name, species: pet.species, sex: pet.sex },
          otherPetNames: pets.filter((p) => p.id !== pet.id).map((p) => p.name),
          signalsV2: true,
          nowMs,
          // CUL-3545: without this a trial that could not be read resolves as "no trial", and a
          // cat's refusal left the page with nothing said. Null below is "could not be read".
          rethrowUnreadable: true,
        }).catch(() => null)
      : Promise.resolve(null),
    // For the appointment's pet (C-9).
    pet ? readRecheckFacts(pet, nowMs) : Promise.resolve('unreadable' as const),
    // CUL-1093: the device's intake declines for EVERY pet, trial or not. The trial
    // loader returns before its own decline read when there is no trial, so a cat that
    // stopped eating with no trial running reached this page with nothing to say.
    // The appointment's pet (C-9), on the build's one clock. `null` is a check that did
    // not answer (CUL-1972), kept apart from `[]` all the way to the page.
    // CUL-2965: read with each decline's floor, so a row with no card beside it asks for the call.
    pet
      ? readVisitIntakeDecline({ id: pet.id, name: pet.name, species: pet.species }, nowMs)
      : // No pet to check is a check that did not answer, never "no decline".
        Promise.resolve(null),
  ]);

  if (loadIdRef.current !== myId) {
    return { rows: [], signalUnavailable: false, intakeUnavailable: false, trialUnavailable: false };
  }

  // CUL-3554: a refusal another screen already read stays on a page opened cold. Its row says it was
  // read earlier (below), as a carried one does.
  const trialInput = trialRead && pet ? withKnownTrialWarnings(pet.id, trialRead) : trialRead;

  // TS-8: the screen's model over the SAME input this page already read, for the same pet.
  // An unloadable trial is the screen's own `unreadable` state, which the recheck renders
  // nothing for, and the row falls back to the strip's, which is null too: no row.
  const trialScreenModel =
    pet
      ? buildTrialScreenModel({
          petId: pet.id,
          pet: { id: pet.id, name: pet.name },
          petsLoaded: true,
          petName: resolveRecordPetName(pets, pet.id),
          trial: trialInput
            ? { status: 'loaded', input: trialInput, inputIsForPet: true }
            : { status: 'unreadable', input: null, inputIsForPet: false },
          facts: NO_LEDGER_FACTS,
          allowedSet: UNKNOWN_ALLOWED_SET,
          appointment: null,
        })
      : null;
  // CUL-1440 (counterexample 3, D2): the recheck quotes the strip's vomiting sentence, and beside
  // a masking drug or a recent visit it stays quiet where it would compare a fall or print a zero
  // (Get ready lists the courses below it, so the drug is on this page). Only on a Signal written
  // with EN-10 on; otherwise the sentence is exactly the strip's.
  const today = toLocalDayKey(new Date(nowMs));
  const maskRecord = signalRow
    ? await loadMaskingRecord({ petId: subjectId, today, engineFlags: signalRow.engineFlags })
    : null;
  const counts = trialInput?.trialResponse ?? null;
  // CUL-3545, the shared rule since CUL-3554 (`trialEatingUnknown`): missing any part the refusal
  // comes from, the row reads as a trial with nothing wrong, so nothing on this page may treat it
  // as eating. No exposures with every part read is a trial whose days cannot be placed.
  const trialPartlyRead =
    trialInput !== null && trialInput.trial !== null && (trialEatingUnknown(trialInput) || trialInput.exposures == null);
  const trialUnread = trialInput === null || trialPartlyRead;
  // An ended trial has no row here (D3), so its unread facts leave no gap in this list to name.
  // The rest of the row's reads (the vomiting counts, the food's own note, the by-mouth doses) can
  // lose a rise or an exposure, so they name the gap too; they say nothing about eating.
  const trialFacts = recheckFactsState(recheckRead, trialInput?.trial?.id ?? null);
  const linesUnread = (trialInput !== null && trialReadGap(trialInput)) || trialFacts.status !== 'ready' || trialFacts.facts === null;
  const trialUnavailable =
    trialInput === null || (trialInput.trial?.status === 'active' && (trialPartlyRead || linesUnread));
  const running = trialScreenModel && trialScreenModel.kind === 'trial' ? trialScreenModel : null;
  const vomitMasking = maskingFor(maskRecord, 'vomit', symptomWord('vomit'), today);
  // The pet's own read is the one that covers every pet, so ITS silence is the unknown:
  // the trial input's declines come from a second read of the same detector, and its
  // `[]` cannot tell "no decline" from "did not answer" (CUL-1972).
  const intakeUnavailable = petDeclines === null;
  // CUL-2965: each with its floor; a decline only the trial input holds counts as met.
  // CUL-2982: with no pet too, so no decline reaches the page without its ask (species unknown
  // counts as not a dog: the floor).
  // Today's read alone: a decline held from before is the trial row's to say, marked there. An ended
  // trial has no row (D3), so there the page says it itself, marked below, unless the pet's own
  // check answered.
  // Each is handed over as a sentence with no flag behind it, so it asks for the call without the
  // "in the last 24 hours" clause: nobody checked that (`intakeFloorOf`).
  const ended =
    petDeclines === null && pet && trialRead?.trial && trialRead.trial.status !== 'active'
      ? withEveryKnownTrialWarning(pet.id, trialRead)
      : null;
  const heldDecline = ended?.keptWarnings?.includes('decline') ? (ended.intakeDeclineFacts ?? []) : [];
  const intakeDecline = heldDecline.length > 0
    ? heldDecline.flatMap((d) => visitDeclinesFor(null, { intakeDeclineHeadline: d.headline }, pet?.species ?? null, pet?.name ?? ''))
    : visitDeclinesFor(petDeclines, trialRead, pet?.species ?? null, pet?.name ?? '');
  const maskedScreen =
    running && vomitMasking && counts
      ? { ...running, vomiting: maskedTrialSentence(vomitMasking, counts, running.vomiting, today) }
      : trialScreenModel;
  // The recheck quotes the strip's vomiting sentence verbatim, and the strip withholds it
  // only on the TRIAL input's declines — `[]` when that read threw. So a fall printed
  // beside "couldn't check how Mochi has been eating" (or beside the pet read's decline)
  // while the Signal's own falling pair was withheld (the adversarial pass, CUL-1972 #6).
  // The fall only: a rise or the trial-so-far count stays, as on Home.
  // CUL-3545, CUL-3554: where eating is only UNKNOWN (a failed check, or the trial's own record
  // unread), the comparison goes and the trial's COUNT stays. That count was read, and the two windows differ in length, so 9 in 10 days against 10
  // in the 49 before is a rise in rate that a raw comparison calls a fall. A line already withheld
  // (masking, the strip) stays withheld.
  const mayFall = maskedScreen && maskedScreen.kind === 'trial' && maskedScreen.vomiting !== null && vomitLineMayReassure(counts);
  const trialScreen =
    mayFall && intakeDecline.length > 0
      ? { ...maskedScreen, vomiting: null }
      : mayFall && (trialUnread || intakeUnavailable)
        ? { ...maskedScreen, vomiting: counts ? trialResponseSoFarLine(counts) : null }
        : maskedScreen;
  // The Signal rows are quoted VERBATIM, so a row whose own sentence compares a window a masking
  // span touches (a trial pair, a falling reflection, a stood-down line) is dropped rather than
  // rewritten (the adversarial pass, findings 1 and 2). Dropping can only empty the list, never
  // turn a failed read into a quiet one: `null` stays `null`.
  const generatedOn = signalRow?.generatedAt ? toLocalDayKey(new Date(signalRow.generatedAt)) : null;
  // A trial pair that ROSE over a masked baseline zero keeps its row in the Signal screen's own
  // words, never dropped (D2: a rise always shows; the third adversarial pass).
  const maskedAt = (rows: CachedFinding[], on: string | null) =>
    maskSignalRows(rows, maskRecord, (f) => (f.type === 'trial_response' ? 'vomit' : signalSymptomOf(f)), symptomWord, today, on);
  const masked = signalRow ? maskedAt(signalRow.findings, generatedOn) : null;
  // CUL-2680 (pass 2, B3): an intake row past D3 since the engine's run quotes the floor's
  // sentence, as Home and the Signal screen say it, never the stored conditional one.
  const findings = masked
    ? withIntakeSentencesAt(masked, resolveRecordPetName(usePetStore.getState().pets, subjectId), nowMs)
    : null;
  // The screen's own sentence for each counted finding, for the rows that survived the masking
  // above (CUL-1570).
  // Bounded like the cache read (F7): the screen's loader reads the network again, and a stall
  // there costs the rows their composed sentence (each quotes its cached one), never the page.
  const screenSentences =
    (findings ? await answeredWithin(readScreenSentences(subjectId, findings, nowMs), SIGNAL_CACHE_WAIT_MS) : null) ??
    new Map<string, string>();
  if (loadIdRef.current !== myId) {
    return { rows: [], signalUnavailable: false, intakeUnavailable: false, trialUnavailable: false };
  }

  const input: WorthRaisingInput = {
    findings,
    // CUL-1364: Home's trial anchor, for THIS pet's running trial (C-9), on the build's clock.
    signalAnchor: {
      generatedAt: signalRow ? signalRow.generatedAt : null,
      trial: trialInput?.trial ? signalTrialWindowOf(trialInput.trial, nowMs) : null,
    },
    screenSentences,
    // The same fail-closed rule Home applies (B-789): absence of a refusal fact
    // during a failed load is not evidence of eating, so an unloadable trial
    // suppresses the reassuring trial_response row rather than letting it through.
    // And a decline this page states is a not-eating register on its own (CUL-1093):
    // a pet with no trial has no trial register, so without this its falling vomit
    // pair printed beside "has eaten less than usual today".
    // And a check that did not answer withholds too (CUL-1972): unknown is not eating.
    // And a saved set that lost an entry: what it lost may have been the not eating card (CUL-3471).
    // And a trial read without its facts: the refusal is what could not be read (CUL-3545).
    withholdFallingVomit:
      signalRow?.unreadable === true || trialUnread ||
      (trialInput ? isAnimalNotEating(trialInput) : true) || intakeDecline.length > 0 || intakeUnavailable,
    trialStrip: trialInput ? resolveTrialStrip(trialInput) : null,
    trialScreen,
    // Accepted only when it answered for the trial the input above is about.
    trialFacts,
    trialResponseCounts: trialInput?.trialResponse ?? null,
    // REQUIRED on the input type, never defaulted. `resolveTrialStrip` discards the
    // device's declines because on Home the Signal card above the strip owns the
    // statement — and Get ready has no Signal card above it, so passing only the strip
    // dropped a device-local SAFETY fact on the page read aloud in the exam room. A
    // default here would have handed that over silently (C-37: a default on a
    // safety-relevant parameter is the decision). EVERY flag, structured, so
    // `buildWorthRaising` can drop only the ones the Signal already states (CUL-950).
    // Read for every pet, not only through the trial input (CUL-1093).
    intakeDecline,
    intakeUnavailable,
    rundown: built,
    nowMs,
  };
  const raised = buildWorthRaising(input);
  // CUL-2954: when a page left open must rebuild, read over the findings BEFORE masking, so a
  // row masked now never hides the instant its wording would move.
  // A saved set read only in part (CUL-3471) keeps the rows it could read and is still said to be
  // unread, so an empty list never passes for a quiet record.
  const signalUnavailable = raised.signalUnavailable || signalRow?.unreadable === true;
  const trialId = trialInput?.trial?.id;
  const earlier = trialInput !== null && shownWarningIsEarlier(trialInput);
  const marked = (r: WorthRaisingRow) =>
    ({ fromBefore: true as const, sourceLabel: `${r.sourceLabel}${READ_EARLIER}` });
  const rows = trialId
    ? raised.rows.map((r) =>
        heldDecline.length > 0 && r.source === 'intake' ? { ...r, ...marked(r) } :
        r.source === 'trial'
          ? {
              ...r, trialId, trialSafetyRead: !trialPartlyRead,
              ...(earlier && r.isSafety ? marked(r) : {}),
            }
          : r,
      )
    : raised.rows;
  const page: WorthRaising = { ...raised, rows, signalUnavailable, trialUnavailable, changesAtMs: worthRaisingChangesAtMs(signalRow ? signalRow.findings.map((c) => c.finding) : null, nowMs) };
  const beyond = signalRow?.beyond;
  if (!beyond) return page;
  // CUL-3537: the page above is the reply's, whole. The shared row's warnings are added to it the way a
  // rebuild keeps an earlier warning, marked and placed by its ask, so none takes the place of a row the
  // phone read now. A rise, which is no safety row, goes last: past this page's cap, never in it.
  try {
    const on = beyond.generatedAt ? toLocalDayKey(new Date(beyond.generatedAt)) : null;
    const added = buildWorthRaising({
      ...input,
      findings: beyond.findings.flatMap((c) => maskedOrAsIs(c, () => maskedAt([c], on))),
      signalAnchor: { generatedAt: beyond.generatedAt, trial: input.signalAnchor?.trial ?? null },
      screenSentences: new Map(),
      trialStrip: null, trialScreen: null, trialResponseCounts: null, intakeDecline: [], intakeUnavailable: false,
    }).rows.filter((r) => r.source === 'signal');
    const clock = { petName: resolveRecordPetName(pets, subjectId) ?? built.petName, nowMs };
    const out = carryUnanswered({ ...page, rows: added }, page, clock);
    const rises = added
      .filter((r) => !r.isSafety && !page.rows.some((p) => p.text === r.text))
      .map((r) => ({ ...r, ...marked(r), id: `beyond-${r.id}` }));
    return { ...out, rows: [...out.rows, ...rises] };
  } catch (e) {
    // What is added never costs the page the reply built, whose gap line already says it may be missing one.
    console.warn('[Get ready] an earlier warning could not be added:', e);
    return page;
  }
}

/** One added card, masked; as it is when a damaged field makes the mask throw. Every one raises, and
 *  masking only ever takes calm words away. */
function maskedOrAsIs(card: CachedFinding, mask: () => CachedFinding[]): CachedFinding[] {
  try {
    return mask();
  } catch (e) {
    console.warn('[Get ready] an earlier warning could not be masked:', e);
    return [card];
  }
}

/**
 * The recheck's facts read. A throw (sync or async) is `'unreadable'`, never a null:
 * null is "this pet has no trial", which a failed read is not.
 */
async function readRecheckFacts(
  pet: Pet,
  nowMs: number,
): Promise<TrialPredicateFacts | null | 'unreadable'> {
  try {
    return await loadTrialPredicateFacts(
      { id: pet.id, name: pet.name, species: pet.species, sex: pet.sex },
      nowMs,
    );
  } catch (e) {
    console.error('[Get ready] trial facts read failed:', e);
    return 'unreadable';
  }
}
