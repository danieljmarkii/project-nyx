import { pushCareAnswers, retractVisitCareAnswers } from './careAnswers';
import { isRemoteChannel } from './vetContacts';
import { updateVisitDetails, type VisitChannel } from './vetVisits';

// A saved visit that was really a call, text or email (CUL-2835; Vet contacts AC 19, R12).
//
// Moved here from the retired How did it go? screen (Correct the visit row 13, CUL-2825), so
// the correction it held has a writer the visit's page can call. Phone, Text or Email turns
// the record into a contact and every exam reader stops counting it. The way back is the
// contact's own *Edit* sheet.
//
// ANY ANSWER THE VISIT GAVE IS TAKEN BACK FIRST (R5), AND AGAIN AFTER (adversarial pass 2,
// CUL-2825). "Talked about it at this visit" is not true of a phone call, and a contact never
// answers a warning, so the concern is raised again.
//   - First, so a channel write that then fails leaves the record an exam with its answers
//     withdrawn: the louder of the two halves.
//   - Again once the record says contact, because an answer could land between the first
//     take-back and the channel write. From the moment the channel is written none can: the
//     answer's own statement requires `in_clinic`. So the second sweep finds whatever the
//     gap let in, and nothing can follow it.
// Retractions only ever re-raise.

/** Returns the signs whose answers were taken back, so the caller can say so. */
export async function turnVisitIntoContact(vetVisitId: string, channel: VisitChannel): Promise<string[]> {
  if (!isRemoteChannel(channel)) throw new Error('visit channel: not a call, text or email');
  const before = await retractVisitCareAnswers(vetVisitId);
  if (before.length > 0) void pushCareAnswers();
  await updateVisitDetails(vetVisitId, { channel });
  const inTheGap = await retractVisitCareAnswers(vetVisitId);
  if (inTheGap.length > 0) void pushCareAnswers();
  return [...before, ...inTheGap.filter((sign) => !before.includes(sign))];
}

/** Said when the correction took answers back (the shipped words, moved with the writer). */
export const HOME_KEEPS_ASKING = {
  title: 'Home will keep asking',
  body: 'A call, text or email doesn’t count as talking it over at a visit, so what Home was raising stays raised.',
} as const;
