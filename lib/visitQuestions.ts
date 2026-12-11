// Where a visit's questions live (CUL-2931, row 03 of "the visit can be corrected";
// docs/nyx-vet-visits-requirements.md §4.5, CV-03.3).
//
// ONE HOME PER VISIT, NEVER BOTH. A visit with a booking reads and writes its booking's
// `vet_appointments.questions`, before and after the visit. A visit logged with no booking
// holds them in `vet_visits.questions` (migration 124). Two columns holding one list would be
// two answers to "what did the owner ask", so every writer asks `questionsHomeFor` first and
// writes only the column it names. The writers are `lib/visitQuestionWrites.ts` (row 04); this
// file is the rule they share and every read either of them makes.
//
// Both columns hold the same element shape, `AppointmentQuestion` (lib/vetVisits.ts):
// `{id, text, source, source_ref, asked_at, answer?}`, parsed by `parseAppointmentQuestions`.

import { getDb } from './db';

/**
 * The longest answer one question keeps.
 *
 * Derived from the push bound, not picked: `lib/sync.ts` leaves a list out of its push past
 * 60,000 characters of JSON. A list is at most twelve questions (QUESTION_LIST_MAX) of 280
 * characters (QUESTION_MAX_LENGTH), and JSON escaping can double a string (every character a
 * quote or a newline). Twelve elements of (280 + 2,000) × 2 characters plus about 250 of keys,
 * ids and a timestamp is about 57,700, under the bound with every string at its worst.
 * Row 04 bounds the answer at entry with this constant and pins that sum in a test (CV-04.1);
 * `parseAppointmentQuestions` cuts at it on read, so a longer one never reaches a write.
 */
export const ANSWER_MAX_LENGTH = 2000;

/** The one column that holds a visit's questions. */
export type QuestionsHome =
  | { column: 'vet_appointments.questions'; appointmentId: string }
  | { column: 'vet_visits.questions'; visitId: string };

/**
 * Which column holds this visit's questions: its booking's when a live booking points at the
 * visit, the visit's own otherwise.
 *
 * "Live" is `deleted_at IS NULL`, the predicate the visit page's own read of the booking uses
 * (`readVisitDetail`), so the page and its writers cannot disagree about which list they mean.
 * A cancelled booking never points at a visit, so `cancelled_at` does not enter into it. Were
 * two live bookings ever to point at one visit, the earliest made is the home, every time.
 *
 * Read at the moment of each write, never cached: logging a booking's visit, or deleting the
 * booking, moves the home.
 */
export async function questionsHomeFor(visitId: string): Promise<QuestionsHome> {
  // A read of bookings, not of visits: it asks only which booking, if any, names this visit.
  const booking = await getDb().getFirstAsync<{ id: string }>(
    `SELECT id FROM vet_appointments
      WHERE vet_visit_id = ? AND deleted_at IS NULL
      ORDER BY created_at ASC, id ASC LIMIT 1`,
    [visitId],
  );
  return booking
    ? { column: 'vet_appointments.questions', appointmentId: booking.id }
    : { column: 'vet_visits.questions', visitId };
}

/**
 * The longest list, as JSON, a writer here may store (CV-04.1; the row 03 reviewer's note).
 *
 * MIRRORED from `APPOINTMENT_QUESTIONS_PUSH_BOUND` in `lib/sync.ts`, and it answers the same
 * question (C-34): past how many characters of local JSON does the push stop sending this
 * list. Past it a booking's push sends `questions: null`, which ERASES the server's list, so
 * the bound is enforced here, at entry, where the owner can be told. `visitQuestionWrites.test`
 * drives the real push function at this boundary, so the two numbers cannot drift apart.
 */
export const QUESTION_LIST_PUSH_BOUND = 60000;

/**
 * The stored TEXT at a home: the JSON, `null` for a row holding no list, `undefined` when no
 * live row is there to hold one (deleted, or never on this phone).
 */
export async function readQuestionsRaw(home: QuestionsHome): Promise<string | null | undefined> {
  const db = getDb();
  const rows =
    home.column === 'vet_appointments.questions'
      ? await db.getAllAsync<{ questions: string | null }>(
          'SELECT questions FROM vet_appointments WHERE id = ? AND deleted_at IS NULL LIMIT 1',
          [home.appointmentId],
        )
      : // visit-read: anyContact — one row's own list by id, whatever the record's channel.
        await db.getAllAsync<{ questions: string | null }>(
          'SELECT questions FROM vet_visits WHERE id = ? AND deleted_at IS NULL LIMIT 1',
          [home.visitId],
        );
  return rows.length > 0 ? rows[0].questions : undefined;
}

/** One question as plain text: its wording, then the answer under it when there is one. */
export function questionLines(q: { text: string; answer?: string }): string[] {
  const answer = q.answer?.trim();
  return answer ? [`• ${q.text.trim()}`, `  Answer: ${answer}`] : [`• ${q.text.trim()}`];
}
