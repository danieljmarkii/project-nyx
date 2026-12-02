import {
  answerVisitConcern,
  readExamForAnswer,
  readVisitCareAnswers,
  VisitAnswerNotWritten,
} from './careAnswers';
import type { CareSign } from './careState';
import { concernsToOffer, readHomeConcerns, type HomeConcernRow } from './careVisitConcerns';
import { toLocalDayKey } from './utils';

// *Talked about it* on the Visited face (Correct the visit row 13, CUL-2825; the PM's ruling
// on CUL-2941, option 1): what the page may offer, and the press.
//
// ONE PREDICATE, ASKED TWICE. The rows the page draws and the check the press makes are the
// same function over the same three reads (the visit, Home's concerns, the answers standing
// on the visit), each taken from the record and none from the page's state. So a concern
// that closed, a visit that became a call, or an answer given on another phone between the
// draw and the tap is refused, and the page re-reads.
//
// THE DAY THE OFFER WAS MADE FOR RIDES INTO THE WRITE (adversarial pass, B1). The press's
// own offer is checked against the visit's day as read here; the writer then refuses unless
// the record still holds that day in the statement that inserts the row. Without it a date
// moved between the two reads was answered for a day `answerableFrom` never saw.
//
// AN UNREAD SIGNAL IS NOT "NOTHING TO RAISE" (C-12): `null` here means the page draws no
// rows and says nothing about there being none.

interface Offer {
  rows: HomeConcernRow[];
  /** The visit's day the rows were judged against; null when nothing could be offered. */
  visitedOn: string | null;
}

async function offerFor(vetVisitId: string, today: string): Promise<Offer | null> {
  const exam = await readExamForAnswer(vetVisitId);
  // Not a live exam, or dated ahead of today: nothing is offered, which is also "known".
  if (!exam || exam.visitedOn > today) return { rows: [], visitedOn: null };
  const [rows, answered] = await Promise.all([readHomeConcerns(exam.petId), readVisitCareAnswers(vetVisitId)]);
  if (rows === null) return null;
  return { rows: concernsToOffer(rows, exam.visitedOn, answered), visitedOn: exam.visitedOn };
}

/** The concerns this visit can still answer, or null when Home's concerns could not be read. */
export async function readConcernsToOffer(vetVisitId: string, now: Date = new Date()): Promise<HomeConcernRow[] | null> {
  return (await offerFor(vetVisitId, toLocalDayKey(now)))?.rows ?? null;
}

/**
 * The press. Re-asks the offer, then writes through `answerVisitConcern`, which re-reads the
 * visit itself. Throws `VisitAnswerNotWritten` (or `CareAnswerRefused` for a contact) with
 * nothing written.
 */
export async function answerConcernAtVisit(vetVisitId: string, sign: CareSign, now: Date = new Date()): Promise<string> {
  const today = toLocalDayKey(now);
  const offered = await offerFor(vetVisitId, today);
  if (offered === null) throw new VisitAnswerNotWritten('unread');
  if (offered.visitedOn === null || !offered.rows.some((r) => r.sign === sign)) throw new VisitAnswerNotWritten('not_offered');
  return answerVisitConcern(vetVisitId, sign, { today, expectedOn: offered.visitedOn });
}
