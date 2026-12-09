// A question line's source (CUL-3063). Its own module, not `lib/visitSummary.ts`: the read
// needs `parseAppointmentQuestions`, and pulling `lib/vetVisits` into the summary's client module
// would drag the visit model's whole import graph into every summary surface.

import { getDb } from './db';
import { parseAppointmentQuestions, type AppointmentQuestion } from './vetVisits';

/**
 * A visit's questions as the summary read them: every live booking naming the visit, by id
 * ascending, then the visit's own list, the first occurrence of an id kept. MIRRORS
 * `assembleQuestions` in `supabase/functions/ask/visits.ts` and the read in
 * `supabase/functions/summarize-visit/sources.ts`, so a quoted question from any booking is
 * found here. NOT the visit page's list: `readVetVisitDetail` keeps one home per visit, the one
 * its writers edit, and this read never feeds a writer. One known divergence: the phone's parser
 * drops a blank-text question the server keeps, which no quote can point at. Pure, for the test.
 */
export function assembleSourceQuestions(
  bookings: readonly { id: string; questions: string | null }[],
  visitQuestions: string | null | undefined,
): AppointmentQuestion[] {
  const ordered = [...bookings].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const all = [...ordered.flatMap((b) => parseAppointmentQuestions(b.questions)), ...parseAppointmentQuestions(visitQuestions)];
  const seen = new Set<string>();
  return all.filter((q) => (seen.has(q.id) ? false : (seen.add(q.id), true)));
}

/** The phone's copy of `assembleSourceQuestions`'s inputs, on this pet. */
export async function readSourceQuestions(visitId: string, petId: string): Promise<AppointmentQuestion[]> {
  const db = getDb();
  const bookings = await db.getAllAsync<{ id: string; questions: string | null }>(
    `SELECT id, questions FROM vet_appointments
      WHERE vet_visit_id = ? AND pet_id = ? AND deleted_at IS NULL`,
    [visitId, petId],
  );
  // visit-read: anyContact — one row's own list by id, whatever the record's channel.
  const visit = await db.getAllAsync<{ questions: string | null }>(
    `SELECT questions FROM vet_visits WHERE id = ? AND pet_id = ? AND deleted_at IS NULL LIMIT 1`,
    [visitId, petId],
  );
  return assembleSourceQuestions(bookings, visit[0]?.questions ?? null);
}
