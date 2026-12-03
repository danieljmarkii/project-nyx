import { getIntakeDecline, type IntakeDeclineFlag, type Species } from './analytics';
import { intakeDeclineFacts } from './dietTrialFacts';
import { DEFERENTIAL_ASK, FLOOR_ASK } from './incidentAskWords';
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
 * A dog is never floored here: its refusal asks are deferential (Pattern 11), so its row takes
 * Home's ask for a dog instead (`intakeBelowFloorOf`, CUL-2971).
 *
 * An unknown decline (`trigger: null`: a headline with no flag behind it) meets the floor for any
 * species but a dog, the species unknown included, whatever the 24-hour check says (CUL-2982).
 * The page cannot tell it is not a refusal, and `trialDeclineVetLine` keeps the floor for a decline
 * it cannot name, so the row asks as Home's trial card does: the fact, then the imperative.
 */
export function intakeFloorOf(
  decline: Pick<LocalIntakeDecline, 'trigger' | 'headline' | 'allRefused'>,
  species: Species | null | undefined,
  petName: string,
  noGoodMeal24h: boolean | undefined,
): IntakeDeclineFloor | null {
  if (species === 'dog') return null;
  const name = petName.trim() || 'Your pet';
  const refusal = decline.trigger === null || decline.trigger === 'sustained_refusal' || (decline.trigger === 'consecutive_low' && decline.allRefused === true);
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

/**
 * Home's conditional ask on an intake card below the floor (`templateIntakeDecline`,
 * supabase/functions/generate-signal/phrasing.ts): a partial decline, and a dog's all-refused day.
 * Quoted, not composed; `lib/getReadyIntake.test.ts` pins it against the server's own output.
 */
export const BELOW_FLOOR_WORD_ASK = 'worth keeping an eye on, and a word with your vet if it carries on';

/**
 * CUL-2971: the row's sentence where the floor does not apply (a dog) or is checked and not met
 * (any other species, a partial decline inside 24 hours of a good meal). Before this the row was
 * the bare fact, while Home's card for the same decline carried an ask. Now it carries Home's:
 * a dog's sustained refusal the deferential call today (`sustainedRefusalSentence`'s shape), every
 * other decline the conditional word. An unknown decline (`trigger: null`) on a dog takes the
 * deferential call, the louder of a dog's two asks (CUL-2982): it may be the sustained refusal, and
 * `trialDeclineVetLine` gives a dog that line for any decline. On any other species the floor is
 * met and this is never reached. Never called where `floor` is set: the floor's sentence wins.
 */
export function intakeBelowFloorOf(
  decline: Pick<LocalIntakeDecline, 'trigger' | 'headline'>,
  species: Species | null | undefined,
): string | undefined {
  if (decline.trigger === null && species !== 'dog') return undefined;
  if ((decline.trigger === 'sustained_refusal' || decline.trigger === null) && species === 'dog') {
    return `${withStop(decline.headline)} That's ${DEFERENTIAL_ASK.inline}.`;
  }
  // Home's card asks this one unconditionally (`refusedThenVomitedSentence`). The device detector
  // does not emit it today; the type allows it, so it never falls to the conditional word.
  if (decline.trigger === 'refused_then_vomited') return `${withStop(decline.headline)} That's worth mentioning to your vet.`;
  return `${withoutStop(decline.headline)} — ${BELOW_FLOOR_WORD_ASK}.`;
}

/** A decline with its checked floor, and the below-floor sentence wherever that floor is null. */
function withFloor(
  decline: LocalIntakeDecline,
  floor: IntakeDeclineFloor | null,
  species: Species | null | undefined,
): LocalIntakeDecline {
  const belowFloor = floor === null ? intakeBelowFloorOf(decline, species) : undefined;
  return { ...decline, floor, ...(belowFloor ? { belowFloor } : {}) };
}

/** The detector's flags as the visit page takes them: each with its floor (null when not met). */
export function visitIntakeDeclines(
  flags: readonly IntakeDeclineFlag[],
  species: Species | null | undefined,
  petName: string,
): LocalIntakeDecline[] {
  const facts = intakeDeclineFacts(flags, petName);
  return facts.map((fact, i) =>
    withFloorIfUnread(withFloor(fact, intakeFloorOf(fact, species, petName, flags[i]?.noGoodMeal24h), species), species, petName),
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
  return withFloorIfUnread(withFloor(decline, intakeFloorOf(decline, species, petName, undefined), species), species, petName);
}

function withoutStop(s: string): string {
  return s.trim().replace(/\.$/, '');
}

function withStop(s: string): string {
  const t = s.trim();
  return /[.?!]$/.test(t) ? t : `${t}.`;
}
