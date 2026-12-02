import { getIntakeDecline, type IntakeDeclineFlag, type Species } from './analytics';
import { intakeDeclineFacts } from './dietTrialFacts';
import { FLOOR_ASK } from './incidentAskWords';
import { NO_GOOD_MEAL_CLAUSE } from './signalCopy';
import { getReadyIntakeDeclines, type IntakeDeclineFloor, type LocalIntakeDecline } from './getReady';
import type { TrialCardInput } from './dietTrialCard';

// The visit page's own read of the device's eating check, with the floor's ask (CUL-2965).
//
// `declineHeadline` is the FACT only, on purpose: on Home the trial card supplies the "call
// your vet" half (`trialDeclineVetLine`). The visit page draws a device decline only when the
// Signal is NOT stating it, so no card sits beside its row, and a cat a full day past a good
// meal read "Nyx has eaten less than usual today" there and nothing else, while Home asked for
// the call. So the row carries the floor ask whenever the device's own check meets the floor:
// any species but a dog, with no meal rated Most or All in 24 hours, every meal refused, or the
// sustained-refusal floor (the predicate `intakeMeetsCatFloor` asks of the Signal's card).
//
// THE WORDS ARE SHIPPED WORDS: `FLOOR_ASK` and `NO_GOOD_MEAL_CLAUSE`, in the shapes
// `intakeSentenceAt` gives a Signal card re-timed to the floor. Nothing new is said.
//
// A separate module, not an edit to `lib/dietTrialFacts.ts` / `lib/signalCopy.ts`: those are
// imported by the Edge Functions, and this is the visit page's alone.

/**
 * The floor for one device decline, or null when it is checked and not met.
 *
 * `noGoodMeal24h` undefined is a check that never answered: counted as MET for any species but
 * a dog (the fact can only add the floor; clinical-guardrails "the cat predicate is live").
 * A dog is never floored here: its refusal asks are deferential (Pattern 11), and its row
 * stays the fact it always was. An unknown decline (`trigger: null`) has no shape to speak
 * the floor in and stays as it is.
 */
export function intakeFloorOf(
  decline: Pick<LocalIntakeDecline, 'trigger' | 'headline' | 'allRefused'>,
  species: Species | null | undefined,
  petName: string,
  noGoodMeal24h: boolean | undefined,
): IntakeDeclineFloor | null {
  if (species === 'dog' || decline.trigger === null) return null;
  const name = petName.trim() || 'Your pet';
  const refusal = decline.trigger === 'sustained_refusal' || (decline.trigger === 'consecutive_low' && decline.allRefused === true);
  if (refusal) {
    // Floored by its own trigger, and the headline already says what was refused, so the ask
    // follows it alone. The 24-hour clause is not added: a refusal span can end at an earlier
    // day's last rating, where "in the last 24 hours" would not be the sentence's own claim.
    return {
      sentence: `${withStop(decline.headline)} ${FLOOR_ASK.imperative}`,
      signalTail: ` ${FLOOR_ASK.imperative}`,
    };
  }
  if (noGoodMeal24h === false) return null;
  // `intakeSentenceAt`'s re-timed form for a partial decline: the fact, the clause, the ask.
  return {
    sentence: `${withoutStop(decline.headline)}, and ${NO_GOOD_MEAL_CLAUSE} — ${FLOOR_ASK.inline}.`,
    signalTail: ` ${name} ${NO_GOOD_MEAL_CLAUSE}, so ${FLOOR_ASK.inline}.`,
  };
}

/** The detector's flags as the visit page takes them: each with its floor (null when not met). */
export function visitIntakeDeclines(
  flags: readonly IntakeDeclineFlag[],
  species: Species | null | undefined,
  petName: string,
): LocalIntakeDecline[] {
  const facts = intakeDeclineFacts(flags, petName);
  return facts.map((fact, i) =>
    withFloorIfUnread({ ...fact, floor: intakeFloorOf(fact, species, petName, flags[i]?.noGoodMeal24h) }, species, petName),
  );
}

/** The sentence a carried row says once its read stops answering (an unchecked floor is met). */
function withFloorIfUnread(decline: LocalIntakeDecline, species: Species | null | undefined, petName: string): LocalIntakeDecline {
  const sentence = intakeFloorOf(decline, species, petName, undefined)?.sentence;
  return sentence ? { ...decline, floorIfUnread: sentence } : decline;
}

/**
 * The declines the visit page states: the pet's own read joined by any the trial input holds
 * (`getReadyIntakeDeclines`, CUL-1093), each with its floor. A decline only the trial input
 * holds carries no 24-hour fact, so its floor counts as met for any species but a dog: the
 * state this matters in is the pet's read having thrown (`petDeclines` null).
 */
export function visitDeclinesFor(
  petDeclines: readonly LocalIntakeDecline[] | null,
  trial: Pick<TrialCardInput, 'intakeDeclineHeadline' | 'intakeDeclineFacts'> | null,
  species: Species | null | undefined,
  petName: string,
): LocalIntakeDecline[] {
  return getReadyIntakeDeclines(petDeclines ?? [], trial).map((d) => withUncheckedFloor(d, species, petName));
}

/**
 * The device's intake declines for the visit page. NULL, never `[]`, when the check threw
 * (CUL-1972): `[]` is "the check ran and saw no decline", and only that may read as calm.
 */
export async function readVisitIntakeDecline(
  pet: { id: string; name: string; species: Species },
  nowMs: number,
): Promise<LocalIntakeDecline[] | null> {
  try {
    const result = await getIntakeDecline(pet.id, pet.species, nowMs);
    if (result.status !== 'watch') return [];
    return visitIntakeDeclines(result.flags, pet.species, pet.name);
  } catch (e) {
    console.error('[Get ready] intake-decline read failed:', e);
    return null;
  }
}

/**
 * A decline whose floor nobody checked (`floor` absent: the trial input's copy of a flag,
 * which carries no 24-hour fact), floored as if the check had met it, for any species but a
 * dog. Used only for a decline the pet's own read did not supply.
 */
export function withUncheckedFloor(
  decline: LocalIntakeDecline,
  species: Species | null | undefined,
  petName: string,
): LocalIntakeDecline {
  if (decline.floor !== undefined) return decline;
  return withFloorIfUnread({ ...decline, floor: intakeFloorOf(decline, species, petName, undefined) }, species, petName);
}

function withoutStop(s: string): string {
  return s.trim().replace(/\.$/, '');
}

function withStop(s: string): string {
  const t = s.trim();
  return /[.?!]$/.test(t) ? t : `${t}.`;
}
