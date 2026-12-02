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
// ANY ANSWER THE VISIT GAVE IS TAKEN BACK FIRST (R5). "Talked about it at this visit" is not
// true of a phone call, and a contact never answers a warning, so the concern is raised
// again. Retractions only ever re-raise: if the channel write then fails the record stays an
// exam with its answers withdrawn, the louder of the two halves.

/** Returns the signs whose answers were taken back, so the caller can say so. */
export async function turnVisitIntoContact(vetVisitId: string, channel: VisitChannel): Promise<string[]> {
  if (!isRemoteChannel(channel)) throw new Error('visit channel: not a call, text or email');
  const retracted = await retractVisitCareAnswers(vetVisitId);
  if (retracted.length > 0) void pushCareAnswers();
  await updateVisitDetails(vetVisitId, { channel });
  return retracted;
}

/** Said when the correction took answers back (the shipped words, moved with the writer). */
export const HOME_KEEPS_ASKING = {
  title: 'Home will keep asking',
  body: 'A call, text or email doesn’t count as talking it over at a visit, so what Home was raising stays raised.',
} as const;
