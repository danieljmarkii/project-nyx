import { getDb } from './db';
import { pushCareAnswers, readVisitCareAnswers, retractVisitCareAnswers } from './careAnswers';
import {
  formatVisitDate,
  hasNotesDraft,
  localDateKey,
  parseAppointmentQuestions,
  readVetVisitDetail,
} from './vetVisits';

// Deleting a visit logged by mistake (CUL-2826, spec §4.5 D6 with O2 and O3; CV-10).
//
// ONE WRITER (CV-10.2). `deleteVetVisit` is the only code that sets `vet_visits.deleted_at`;
// nothing removes a row (migration 126 refuses a client DELETE, and a refused DELETE returns
// zero rows and no error, so it would fail silently: `guards/visitReaders.test.ts` reds on
// one). The tombstone travels like any other change: `deleted_at` arms the visit's
// `deleted_dirty` flag (CUL-2843) and the visits drain sends it.
//
// WHAT A DELETE DOES, in one local transaction (CV-10.3, CV-10.4):
//   · the visit gets `deleted_at`;
//   · exactly `medications`, `diet_trials` and `vet_documents` that name it are untied
//     (`vet_visit_id` NULL); their own rows are otherwise unchanged;
//   · the booking that named it is released: `vet_visit_id` NULL, so it is back in
//     *Waiting on you* with its questions (D6), and the visit's notes go to its
//     `notes_draft` (O3). `released_from_visit_id` (local only) holds the booking's push
//     until the tombstone has landed, because migration 125 refuses a booking's unlink
//     while its visit is live on the server (`visitReleasedSql`, lib/syncQueue.ts);
//   · in-room photos (`vet_visit_attachments`) stay on the soft-deleted visit (O2). No
//     reader in the app reads them, and their files leave under the existing deletion
//     policy: `delete-account`'s purge and the orphan sweep once the pet is gone.
//
// THE CARE ANSWERS (CV-10.5). Every *talked about* answer naming the visit is taken back with
// a retraction row through `lib/careAnswers.ts`, before the tombstone and again after it, the
// louder order `turnVisitIntoContact` uses: a failure in between leaves the answers taken back
// and the visit standing, never the reverse. No reader changes.

/** What the delete confirm says about the visit (CV-10.1). Read just before the confirm. */
export interface VisitDeleteConsequence {
  petId: string;
  visitedAt: string;
  /** In-room photos that go with the visit (O2). */
  photoCount: number;
  /** The live booking that returns to *Waiting on you*, or null for a visit with no booking. */
  booking: { day: string; questionCount: number } | null;
  /** The visit holds notes (they go to the booking, or are lost with a visit with no booking). */
  hasNotes: boolean;
  /** A visit with no booking: the questions held on the visit itself, lost with it. */
  visitQuestionCount: number;
  /** What stays on the record, untied: course names, trial labels, document titles. */
  stays: { courses: string[]; trials: string[]; documents: string[] };
  /** A *talked about* answer stands on the visit, or the read failed (the louder reading). */
  answersStand: boolean;
  /**
   * Null unless the visit is the latest live exam before today, the one the vet report's
   * window starts from. Then the previous live exam's day, or null when there is none.
   */
  reportStart: { previous: string | null } | null;
}

/** Thrown when the visit is not on the record (deleted on another phone, or gone). */
export class VisitDeleteRefused extends Error {
  constructor(readonly visitId: string) {
    super(`vet visit ${visitId} is not on the record`);
    this.name = 'VisitDeleteRefused';
  }
}

/** Read what a delete would do, for its confirm. Null when the visit is not on the record. */
export async function readVisitDeleteConsequence(
  visitId: string,
  now: Date = new Date(),
): Promise<VisitDeleteConsequence | null> {
  const detail = await readVetVisitDetail(visitId);
  if (!detail) return null;
  const db = getDb();
  const visit = detail.visit;

  const photos = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM vet_visit_attachments WHERE vet_visit_id = ?`,
    [visitId],
  );
  // The booking the delete releases: the same predicate and order the page's questions use.
  const booking = await db.getFirstAsync<{ scheduled_at: string; questions: string | null }>(
    `SELECT scheduled_at, questions FROM vet_appointments
      WHERE vet_visit_id = ? AND deleted_at IS NULL
      ORDER BY created_at ASC, id ASC LIMIT 1`,
    [visitId],
  );

  let answersStand = true;
  try {
    answersStand = (await readVisitCareAnswers(visitId)).size > 0;
  } catch (e) {
    // Unknown reads as standing: the confirm then says Home asks again, the louder sentence.
    console.warn('[visitDelete] care answers unread (saying they show again):', e);
  }

  return {
    petId: visit.pet_id,
    visitedAt: visit.visited_at,
    photoCount: photos?.n ?? 0,
    booking: booking
      ? {
          day: localDateKey(new Date(booking.scheduled_at)),
          questionCount: parseAppointmentQuestions(booking.questions).length,
        }
      : null,
    hasNotes: hasNotesDraft(visit.notes),
    // With a booking the questions live on it and return with it; detail.questions is then
    // the booking's list. Without one they are the visit's own, and go with it.
    visitQuestionCount: booking ? 0 : detail.questions.length,
    stays: {
      courses: detail.medications.map((m) => m.drugName),
      trials: detail.trials.map((t) => t.label),
      documents: detail.documents.map((d) => d.title?.trim() || 'a document'),
    },
    answersStand,
    reportStart: await readReportStart(visit, now),
  };
}

/**
 * Is this visit where the vet report starts, and where would it start instead? The report's
 * rung 1 is the latest exam strictly before today (`generate-report/report.ts` resolveScope),
 * so the visit anchors it when it is an exam before today and no other live exam before today
 * falls on or after its day. Null when it does not anchor.
 */
async function readReportStart(
  visit: { id: string; pet_id: string; visited_at: string; channel?: string | null },
  now: Date,
): Promise<{ previous: string | null } | null> {
  const todayKey = localDateKey(now);
  if (visit.channel !== 'in_clinic' || !(visit.visited_at < todayKey)) return null;
  // visit-read: exam — the report window's rung 1 without this visit: the latest other exam before today.
  const other = await getDb().getFirstAsync<{ visited_at: string | null }>(
    `SELECT MAX(visited_at) AS visited_at FROM vet_visits
      WHERE pet_id = ? AND id != ? AND deleted_at IS NULL AND channel = 'in_clinic' AND visited_at < ?`,
    [visit.pet_id, visit.id, todayKey],
  );
  const previous = other?.visited_at ?? null;
  // Day keys, fixed width: the one shape a string comparison is right for (C-40 is instants).
  if (previous !== null && previous >= visit.visited_at) return null;
  return { previous };
}

/** A list in prose: "a", "a and b", "a, b and c". */
function inProse(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function counted(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function capitalised(s: string): string {
  return s.length === 0 ? s : s[0].toUpperCase() + s.slice(1);
}

/**
 * The delete confirm (CV-10.1, mock §E1): at most four sentences, what is lost for good first,
 * in the spec's word. "Lost", never "deleted": the visit is a tombstone, so its notes and
 * questions stay on the row and its photos in the owner's private bucket until the account is
 * deleted (`rls-privacy-reviewer`, CUL-2826). What is true in the app is that the owner can
 * never get them back (migration 124 refuses a restore). After the loss: the booking that
 * returns, what stays, and that Home asks again; the report line only
 * when the visit is where the report starts. Returned as sentences so a test can count them.
 */
export function visitDeleteConfirm(
  c: VisitDeleteConsequence,
  petName: string,
  now: Date = new Date(),
): { title: string; sentences: string[] } {
  const sentences: string[] = [];
  const photos = c.photoCount > 0 ? counted(c.photoCount, 'photo', 'photos') : null;

  if (c.booking) {
    const carried = [
      c.booking.questionCount > 0 ? `its ${counted(c.booking.questionCount, 'question', 'questions')}` : null,
      c.hasNotes ? 'your notes' : null,
    ].filter((p): p is string => p !== null);
    const back =
      `the ${formatVisitDate(c.booking.day, now)} booking goes back to Waiting on you` +
      (carried.length > 0 ? ` with ${inProse(carried)}` : '');
    // The photos are the one loss a booked visit has. They lead, in the booking's sentence,
    // so the worst case still holds four.
    sentences.push(
      photos
        ? `Its ${photos} from the visit ${c.photoCount === 1 ? 'is' : 'are'} lost for good, and ${back}.`
        : `${capitalised(back)}.`,
    );
  } else {
    const lost = [
      c.hasNotes ? 'notes' : null,
      c.visitQuestionCount > 0 ? counted(c.visitQuestionCount, 'question', 'questions') : null,
      photos,
    ].filter((p): p is string => p !== null);
    // One item and a count of one is singular ("Its 1 photo is"); notes alone stay plural.
    const singular = lost.length === 1 && lost[0].startsWith('1 ');
    if (lost.length > 0) sentences.push(`Its ${inProse(lost)} ${singular ? 'is' : 'are'} lost for good.`);
  }

  const { courses, trials, documents } = c.stays;
  const stayCount = courses.length + trials.length + documents.length;
  if (stayCount > 0) {
    const named = stayCount <= 3
      ? [...courses, ...trials.map(() => 'the trial'), ...documents]
      : [
          courses.length > 0 ? counted(courses.length, 'course', 'courses') : null,
          trials.length > 0 ? counted(trials.length, 'trial', 'trials') : null,
          documents.length > 0 ? counted(documents.length, 'document', 'documents') : null,
        ].filter((p): p is string => p !== null);
    // Two trials named "the trial" twice would read wrong; past one, they are counted.
    const items = trials.length > 1 && stayCount <= 3
      ? [...courses, counted(trials.length, 'trial', 'trials'), ...documents]
      : named;
    // A count never opens a sentence: "Its 2 courses and 1 trial stay", never "2 courses …".
    const list = inProse(items);
    const subject = /^\d/.test(list) ? `Its ${list}` : capitalised(list);
    sentences.push(`${subject} ${stayCount === 1 ? 'stays' : 'stay'} on ${petName}’s record, untied.`);
  }

  if (c.answersStand) sentences.push('Anything you marked as talked about here shows on Home again.');

  if (c.reportStart) {
    sentences.push(
      c.reportStart.previous
        ? `${petName}’s vet report will start from the ${formatVisitDate(c.reportStart.previous, now)} visit instead.`
        : `${petName}’s vet report will no longer start from a visit.`,
    );
  }

  return { title: 'Delete this visit?', sentences };
}

/** What the delete did, so the page can say it and move on. */
export interface DeletedVisit {
  /** The signs whose *talked about* answers were taken back. */
  retracted: string[];
  /** The booking released back to *Waiting on you*, or null. */
  bookingId: string | null;
}

/**
 * Delete a visit (CV-10.2 to CV-10.5): a soft delete through one writer, never a DELETE.
 * Throws `VisitDeleteRefused` when the visit is no longer on the record, and rethrows a failed
 * local write, in which case nothing but retractions was written (the louder side).
 */
export async function deleteVetVisit(visitId: string, now: Date = new Date()): Promise<DeletedVisit> {
  const db = getDb();
  // visit-read: anyContact — the one row being deleted, read for its notes whatever its channel.
  const live = await db.getFirstAsync<{ id: string; notes: string | null }>(
    `SELECT id, notes FROM vet_visits WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
    [visitId],
  );
  if (!live) throw new VisitDeleteRefused(visitId);

  // The louder order: the answers stop counting before the visit is gone.
  const before = await retractVisitCareAnswers(visitId);
  if (before.length > 0) void pushCareAnswers();

  const nowIso = now.toISOString();
  // O3: the visit's notes go to the booking, so delete, move the booking, log again keeps them.
  // A visit with no notes leaves the booking's own draft as it is (team call: nothing is lost).
  const notes = hasNotesDraft(live.notes) ? live.notes : null;
  let bookingId: string | null = null;
  await db.withTransactionAsync(async () => {
    const tomb = await db.runAsync(
      `UPDATE vet_visits
          SET deleted_at = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
        WHERE id = ? AND deleted_at IS NULL`,
      [nowIso, nowIso, visitId],
    );
    if (tomb.changes === 0) throw new VisitDeleteRefused(visitId);
    // CUL-3037: the origin marker leaves with the link (migration 130's rule, held here too).
    for (const table of ['medications', 'diet_trials'] as const) {
      await db.runAsync(
        `UPDATE ${table}
            SET vet_visit_id = NULL, visit_origin = NULL,
                updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
          WHERE vet_visit_id = ?`,
        [nowIso, visitId],
      );
    }
    await db.runAsync(
      `UPDATE vet_documents
          SET vet_visit_id = NULL, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
        WHERE vet_visit_id = ?`,
      [nowIso, visitId],
    );
    const booking = await db.getFirstAsync<{ id: string }>(
      `SELECT id FROM vet_appointments
        WHERE vet_visit_id = ? AND deleted_at IS NULL
        ORDER BY created_at ASC, id ASC LIMIT 1`,
      [visitId],
    );
    bookingId = booking?.id ?? null;
    // Every live booking naming the visit is released, not only the first: one left linked to
    // a deleted visit would vanish from every list.
    await db.runAsync(
      `UPDATE vet_appointments
          SET vet_visit_id = NULL, released_from_visit_id = ?,
              notes_draft = COALESCE(?, notes_draft),
              updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
        WHERE vet_visit_id = ? AND deleted_at IS NULL`,
      [visitId, notes, nowIso, visitId],
    );
  });

  // An answer written in the gap (another screen, mid-delete) is taken back too.
  const inTheGap = await retractVisitCareAnswers(visitId);
  if (inTheGap.length > 0) void pushCareAnswers();
  return { retracted: [...before, ...inTheGap.filter((s) => !before.includes(s))], bookingId };
}
