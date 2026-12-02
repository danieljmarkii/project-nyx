import { getDb } from './db';
import { syncPendingCareAcknowledgements } from './sync';
import { toLocalDayKey, uuid } from './utils';
import type { CareSign } from './careState';
import type { CareQuestionCourse, CareQuestionTrial, CareQuestionVisit } from './careQuestions';
import { getActiveTrialForPet } from './dietTrialSetup';

// The owner's care answers (Engines v3 PR-35, CUL-1418; docs/nyx-care-state-requirements.md
// §3.2, §8.1). One row per answer, one sign per row, written LOCAL-FIRST and pushed by the
// parent-gated insert-only queue in lib/sync.ts.
//
// AN ANSWER IS A DATED FACT THE OWNER CAUSED, NEVER A VERDICT. The care state is derived
// on the server (generate-signal's careState step) and the phone never computes one
// (§3.3, mock 3e): a written answer changes nothing on Home until the server has read it.
// So every write here ends by pushing the queue, and the Signal regenerates only once a
// row has LANDED (the listener below), never on the write itself: a regen that ran ahead
// of the row would recompute the old state and hold it until the next one. The regen is the
// drain's (lib/sync.ts), so a row queued offline regenerates whichever sync lands it, after
// an app restart too.
//
// APPEND-ONLY. 082 grants no UPDATE, so an Undo is a NEW row whose `retracts` names the
// old one, carrying the old row's source and links (the table's CHECKs tie each source to
// its link, and the guard requires a visit source to name its visit).

export type CareSource = 'at_vet_tick' | 'visit_answer' | 'my_vet_knows' | 'vet_started_trial' | 'vet_started_course';

export type CareAnswerInput =
  | { petId: string; sign: CareSign; source: 'my_vet_knows'; anchorOn: string }
  | { petId: string; sign: CareSign; source: 'at_vet_tick' | 'visit_answer'; anchorOn: string; vetVisitId: string }
  | { petId: string; sign: CareSign; source: 'vet_started_trial'; anchorOn: string; dietTrialId: string }
  | { petId: string; sign: CareSign; source: 'vet_started_course'; anchorOn: string; medicationId: string };

interface LocalCareAnswer {
  id: string;
  pet_id: string;
  symptom_type: string;
  source: string;
  anchor_on: string;
  vet_visit_id: string | null;
  diet_trial_id: string | null;
  medication_id: string | null;
  retracts: string | null;
  synced: number;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Push the queue. Never rejects: a failed push leaves the row queued for the next cycle. */
export async function pushCareAnswers(): Promise<void> {
  try {
    await syncPendingCareAcknowledgements();
  } catch (err) {
    console.warn('[careAnswers] push failed (queued):', err);
  }
}

/**
 * A visit-sourced answer named a call, text or email (CUL-2829 instance 1, Vet contacts R5).
 * "Talked about it" against a contact would tell the care state "you talked about it at the
 * Nov 9 visit" about a phone call, and a contact never answers a warning. Refused before any
 * row is written; the caller writes nothing in its place (§4.5: a contact writes no answer).
 */
export class CareAnswerRefused extends Error {
  constructor(readonly vetVisitId: string, readonly channel: string) {
    super(`care answer: ${vetVisitId} is a ${channel} contact, not an exam`);
    this.name = 'CareAnswerRefused';
  }
}

const REMOTE_CHANNELS: ReadonlySet<string> = new Set(['phone', 'text', 'email']);

/**
 * Write one answer. Returns its id once it is on this phone; the push follows and is not
 * awaited here (`pushCareAnswers`, or `careAnswerLanded` to ask afterwards).
 *
 * Throws on a malformed input rather than writing a row the server would refuse with a
 * terminal 23514 (quarantined on its first try): a visit source with no visit, a date
 * that is not a local day.
 */
export async function recordCareAnswer(input: CareAnswerInput, newId: () => string = uuid): Promise<string> {
  if (!DAY_RE.test(input.anchorOn)) throw new Error('care answer: anchorOn must be a local day (YYYY-MM-DD)');
  const id = newId();
  const vetVisitId = input.source === 'at_vet_tick' || input.source === 'visit_answer' ? input.vetVisitId : null;
  const dietTrialId = input.source === 'vet_started_trial' ? input.dietTrialId : null;
  const medicationId = input.source === 'vet_started_course' ? input.medicationId : null;
  if ((input.source === 'at_vet_tick' || input.source === 'visit_answer') && !vetVisitId) {
    throw new Error('care answer: a visit source must name its visit');
  }
  if (vetVisitId) {
    // visit-read: anyContact — the one row this answer names, read to refuse a contact.
    const visit = await getDb().getFirstAsync<{ channel: string | null }>(
      `SELECT channel FROM vet_visits WHERE id = ? LIMIT 1`,
      [vetVisitId],
    );
    // A KNOWN remote channel refuses here. A row this phone has not learned the channel of
    // (NULL) is left to the screen, which writes only when the record says in_clinic. Local
    // only: a flip on another phone not yet pulled is not seen here (CUL-2767's server filter
    // issue, filed from adversarial pass 1).
    if (visit?.channel && REMOTE_CHANNELS.has(visit.channel)) throw new CareAnswerRefused(vetVisitId, visit.channel);
  }
  await getDb().runAsync(
    `INSERT INTO care_acknowledgements
       (id, pet_id, symptom_type, source, anchor_on, vet_visit_id, diet_trial_id, medication_id, retracts, created_at, synced)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0)`,
    [id, input.petId, input.sign, input.source, input.anchorOn, vetVisitId, dietTrialId, medicationId, new Date().toISOString()],
  );
  return id;
}

/**
 * Take an answer back (Undo, mock 2b): a new row whose `retracts` names it. The concern is
 * raised again on the server's next run. Throws when the answer is not on this phone:
 * a retraction needs the original's source and links, and inventing them would be refused.
 */
export async function retractCareAnswer(answerId: string, newId: () => string = uuid): Promise<string> {
  const db = getDb();
  const original = await db.getFirstAsync<LocalCareAnswer>(
    `SELECT * FROM care_acknowledgements WHERE id = ? AND retracts IS NULL`,
    [answerId],
  );
  if (!original) throw new Error('care answer: nothing to take back');
  const id = newId();
  await db.runAsync(
    `INSERT INTO care_acknowledgements
       (id, pet_id, symptom_type, source, anchor_on, vet_visit_id, diet_trial_id, medication_id, retracts, created_at, synced)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      id, original.pet_id, original.symptom_type, original.source, original.anchor_on,
      original.vet_visit_id, original.diet_trial_id, original.medication_id, original.id,
      new Date().toISOString(),
    ],
  );
  return id;
}

/**
 * The signs this visit already answered *Talked about it* for, and still stands by: a row
 * naming the visit that no later row retracts (CUL-2754). A reopened visit seeds from it,
 * so a second *Done* never writes the same answer twice and the chip shows what the record
 * holds rather than *Later*.
 */
export async function readVisitCareAnswers(vetVisitId: string): Promise<Set<string>> {
  const rows = await getDb().getAllAsync<{ symptom_type: string }>(
    `SELECT a.symptom_type FROM care_acknowledgements a
      WHERE a.vet_visit_id = ? AND a.retracts IS NULL
        AND NOT EXISTS (SELECT 1 FROM care_acknowledgements r WHERE r.retracts = a.id)`,
    [vetVisitId],
  );
  return new Set(rows.map((r) => r.symptom_type));
}

/** A standing *Talked about it* answer, as the visit page lists it (Correct the visit, CV-02.4). */
export interface VisitCareAnswer {
  id: string;
  petId: string;
  sign: string;
  source: string;
  /** 'YYYY-MM-DD', the day the answer is dated. */
  anchorOn: string;
  vetVisitId: string;
}

/**
 * The answers this visit still stands by, one row each: the same predicate as
 * `readVisitCareAnswers` (names the visit, retracts nothing, retracted by nothing), with
 * the id a retraction needs. Oldest first, so the list holds its order across reads.
 */
export async function readVisitCareAnswerRows(vetVisitId: string): Promise<VisitCareAnswer[]> {
  const rows = await getDb().getAllAsync<LocalCareAnswer & { created_at: string }>(
    `SELECT a.* FROM care_acknowledgements a
      WHERE a.vet_visit_id = ? AND a.retracts IS NULL
        AND NOT EXISTS (SELECT 1 FROM care_acknowledgements r WHERE r.retracts = a.id)
      ORDER BY a.created_at ASC, a.id ASC`,
    [vetVisitId],
  );
  return rows.map((r) => ({
    id: r.id, petId: r.pet_id, sign: r.symptom_type, source: r.source, anchorOn: r.anchor_on, vetVisitId,
  }));
}

/**
 * *Show on Home again* for one sign on one visit: every standing answer for that sign there
 * is taken back, not only the row the page listed. A visit can hold two (answered again on
 * a reopen after a reinstall, or a restore that raced), and retracting one while its twin
 * stands would promise Home and leave the concern quiet (adversarial pass, CUL-2817).
 * Returns how many were taken back; zero throws, as `retractCareAnswer` does for a row that
 * is not there.
 */
export async function retractVisitSignAnswers(vetVisitId: string, sign: string, newId: () => string = uuid): Promise<number> {
  const standing = await getDb().getAllAsync<{ id: string }>(
    `SELECT a.id FROM care_acknowledgements a
      WHERE a.vet_visit_id = ? AND a.symptom_type = ? AND a.retracts IS NULL
        AND NOT EXISTS (SELECT 1 FROM care_acknowledgements r WHERE r.retracts = a.id)`,
    [vetVisitId, sign],
  );
  if (standing.length === 0) throw new Error('care answer: nothing to take back');
  for (const row of standing) await retractCareAnswer(row.id, newId);
  return standing.length;
}

/**
 * Undo of *Show on Home again*: the answer the owner just took back, written again.
 *
 * The table is append-only and a retraction cannot itself be retracted, so the way back is
 * a NEW answer carrying the original's sign, source, day and visit. It goes through
 * `recordCareAnswer`, so every refusal that guards a first answer guards this one.
 *
 * THIS IS THE QUIETER DIRECTION, and it is offered only as the reversal of a tap made
 * seconds earlier (PM ruling 2026-11-29, CUL-2817 fork 3). It can restore what the record
 * said and nothing else, so it refuses unless ALL of these hold, each read from the record
 * and none from the caller's copy:
 *   - the original is on this phone, names this visit, and is currently retracted;
 *   - NO answer for that sign stands on the visit now (a second Undo, or a second tap in
 *     one frame, would otherwise leave a twin that one *Show on Home again* cannot clear);
 *   - the visit is still an exam on the record: not deleted, and `in_clinic` (a row whose
 *     channel this phone never learned restores nothing, the louder side);
 *   - the visit is still dated the day the answer is: a date that moved since would make
 *     this an answer dated to a day the visit no longer has.
 */
export async function restoreCareAnswer(original: VisitCareAnswer, newId: () => string = uuid): Promise<string> {
  const db = getDb();
  const row = await db.getFirstAsync<LocalCareAnswer>(
    `SELECT * FROM care_acknowledgements WHERE id = ? AND retracts IS NULL`,
    [original.id],
  );
  if (!row || row.vet_visit_id !== original.vetVisitId) throw new Error('care answer: nothing to restore');
  if (row.source !== 'at_vet_tick' && row.source !== 'visit_answer') {
    throw new Error('care answer: not a visit answer');
  }
  const taken = await db.getFirstAsync<{ id: string }>(
    `SELECT id FROM care_acknowledgements WHERE retracts = ? LIMIT 1`,
    [original.id],
  );
  if (!taken) throw new Error('care answer: this answer still stands');
  const twin = await db.getFirstAsync<{ id: string }>(
    `SELECT a.id FROM care_acknowledgements a
      WHERE a.vet_visit_id = ? AND a.symptom_type = ? AND a.retracts IS NULL
        AND NOT EXISTS (SELECT 1 FROM care_acknowledgements r WHERE r.retracts = a.id)
      LIMIT 1`,
    [original.vetVisitId, row.symptom_type],
  );
  if (twin) throw new Error('care answer: an answer for this already stands');
  // visit-read: anyContact — the one row this answer names, read to refuse anything but a live exam.
  const visit = await db.getFirstAsync<{ channel: string | null; visited_at: string; deleted_at: string | null }>(
    `SELECT channel, visited_at, deleted_at FROM vet_visits WHERE id = ? LIMIT 1`,
    [original.vetVisitId],
  );
  if (!visit || visit.deleted_at) throw new Error('care answer: the visit is no longer on the record');
  if (visit.channel && REMOTE_CHANNELS.has(visit.channel)) throw new CareAnswerRefused(original.vetVisitId, visit.channel);
  if (visit.channel !== 'in_clinic') throw new Error('care answer: the visit is not known to be an exam');
  if (visit.visited_at !== row.anchor_on) throw new Error('care answer: the visit’s date has moved');
  return recordCareAnswer(
    {
      petId: row.pet_id,
      sign: row.symptom_type as CareSign,
      source: row.source,
      anchorOn: row.anchor_on,
      vetVisitId: original.vetVisitId,
    },
    newId,
  );
}

/** The source `answerVisitConcern` writes, for a page showing the row it just wrote. */
export const VISIT_ANSWER_SOURCE: CareSource = 'visit_answer';

/** Why *Talked about it* wrote nothing. Each is a fact of the record, read at the press. */
export type VisitAnswerRefusal =
  | 'gone' | 'not_exam' | 'not_yet' | 'answered'
  // The two the offer adds (`lib/visitConcernAnswer.ts`): Home's concerns could not be read,
  // or the sign is no longer one this visit can answer.
  | 'unread' | 'not_offered';

/** *Talked about it* on a saved visit was refused; nothing was written. */
export class VisitAnswerNotWritten extends Error {
  constructor(readonly reason: VisitAnswerRefusal) {
    super(`care answer: not written (${reason})`);
    this.name = 'VisitAnswerNotWritten';
  }
}

/** Whose visit it is and what day it was, for a LIVE exam; null for anything else. Read by the
 *  offer, so the concerns it lists are the pet's and the day's the write will use. */
export async function readExamForAnswer(vetVisitId: string): Promise<{ petId: string; visitedOn: string } | null> {
  // visit-read: exam
  const visit = await getDb().getFirstAsync<{ pet_id: string; visited_at: string }>(
    `SELECT pet_id, visited_at FROM vet_visits
      WHERE id = ? AND deleted_at IS NULL AND channel = 'in_clinic' LIMIT 1`,
    [vetVisitId],
  );
  return visit && DAY_RE.test(visit.visited_at) ? { petId: visit.pet_id, visitedOn: visit.visited_at } : null;
}

/**
 * *Talked about it* for one sign on one saved visit (Correct the visit row 13, CUL-2825; the
 * PM's ruling on CUL-2941, option 1). The answer-giving path the visit's own page has, since
 * How did it go? retired. (Home's finding screen asks its one question about a visit on
 * record through `lib/careQuestions.ts`; that is the other `visit_answer` writer.)
 *
 * THIS IS THE QUIETER DIRECTION, so the caller hands over a visit and a sign and nothing
 * else. Whose visit it is, what day it was and whether it was an exam are each read from the
 * record here, at the press, never from the page's copy (C-12). It refuses unless:
 *   - the visit is on the record and not deleted;
 *   - the record SAYS `in_clinic`: a call, text or email answers no warning, and a row whose
 *     channel this phone never learned answers nothing (the louder side);
 *   - the visit's day has come: a visit dated ahead of today has told a vet nothing yet;
 *   - the visit is still dated the day the offer was made for (`expectedOn`), so a date that
 *     moved between the offer and the write is never answered for a day nobody checked;
 *   - no answer for that sign stands on the visit (a twin is one *Show on Home again* short
 *     of being cleared).
 *
 * THE CHECKS AND THE WRITE ARE ONE STATEMENT (adversarial pass, CUL-2825 B1). The reads
 * above name the refusal; the row itself goes in through a single INSERT … SELECT that
 * repeats every condition, so nothing another writer does between a read and the write (a
 * date move, a turn into a call, a second press) can land an answer the conditions no longer
 * allow. `withTransactionAsync` would not do it: it does not exclude other statements on the
 * connection. This closes the answer's OWN gap. The date move and the turn into a call each
 * have one of their own (a read, then a write), and each closes it by ordering: the move
 * writes the day before it reads the answers to take back (`moveVisitDateTakingOff`), and
 * the turn sweeps again once the record says contact (`lib/visitChannel.ts`). Whether the
 * answer quiets anything is the server's call alone (§3.3).
 */
export async function answerVisitConcern(
  vetVisitId: string,
  sign: CareSign,
  opts: { expectedOn: string; today?: string; newId?: () => string },
): Promise<string> {
  const db = getDb();
  // visit-read: anyContact — the one row this answer names, read to say WHY it is refused.
  const visit = await db.getFirstAsync<{ channel: string | null; visited_at: string; deleted_at: string | null }>(
    `SELECT channel, visited_at, deleted_at FROM vet_visits WHERE id = ? LIMIT 1`,
    [vetVisitId],
  );
  if (!visit || visit.deleted_at) throw new VisitAnswerNotWritten('gone');
  if (visit.channel && REMOTE_CHANNELS.has(visit.channel)) throw new CareAnswerRefused(vetVisitId, visit.channel);
  if (visit.channel !== 'in_clinic') throw new VisitAnswerNotWritten('not_exam');
  const today = opts.today ?? toLocalDayKey(new Date());
  if (!DAY_RE.test(today)) throw new Error('care answer: today must be a local day (YYYY-MM-DD)');
  if (!DAY_RE.test(visit.visited_at) || visit.visited_at > today) throw new VisitAnswerNotWritten('not_yet');
  // Required, never defaulted to the record's own day: that would skip the offer's check.
  const expectedOn = opts.expectedOn;
  if (visit.visited_at !== expectedOn) throw new VisitAnswerNotWritten('not_offered');
  const id = (opts.newId ?? uuid)();
  // visit-read: exam
  const written = await db.runAsync(
    `INSERT INTO care_acknowledgements
       (id, pet_id, symptom_type, source, anchor_on, vet_visit_id, diet_trial_id, medication_id, retracts, created_at, synced)
     SELECT ?, v.pet_id, ?, 'visit_answer', v.visited_at, v.id, NULL, NULL, NULL, ?, 0
       FROM vet_visits v
      WHERE v.id = ? AND v.deleted_at IS NULL AND v.channel = 'in_clinic'
        AND v.visited_at = ? AND v.visited_at <= ?
        AND NOT EXISTS (
          SELECT 1 FROM care_acknowledgements a
           WHERE a.vet_visit_id = v.id AND a.symptom_type = ? AND a.retracts IS NULL
             AND NOT EXISTS (SELECT 1 FROM care_acknowledgements r WHERE r.retracts = a.id)
        )`,
    [id, sign, new Date().toISOString(), vetVisitId, expectedOn, today, sign],
  );
  if (written.changes === 0) {
    // Refused by the statement itself. A standing answer is the one condition the reads
    // above did not name; anything else moved in the gap, and the page reads again.
    const twin = await db.getFirstAsync<{ id: string }>(
      `SELECT a.id FROM care_acknowledgements a
        WHERE a.vet_visit_id = ? AND a.symptom_type = ? AND a.retracts IS NULL
          AND NOT EXISTS (SELECT 1 FROM care_acknowledgements r WHERE r.retracts = a.id)
        LIMIT 1`,
      [vetVisitId, sign],
    );
    throw new VisitAnswerNotWritten(twin ? 'answered' : 'not_offered');
  }
  return id;
}

/**
 * Take back every answer that still stands on this record (CUL-2767, Vet contacts R5). Run when a
 * saved visit is turned into a call, text or email: "Talked about it at this visit" stops being
 * true, and a contact never answers a warning, so the concerns are raised again on the server's
 * next run. The LOUDER direction by construction: it only adds retractions. Returns the signs
 * taken back, so the screen can say so.
 */
export async function retractVisitCareAnswers(vetVisitId: string, newId: () => string = uuid): Promise<string[]> {
  const standing = await getDb().getAllAsync<{ id: string; symptom_type: string }>(
    `SELECT a.id, a.symptom_type FROM care_acknowledgements a
      WHERE a.vet_visit_id = ? AND a.retracts IS NULL
        AND NOT EXISTS (SELECT 1 FROM care_acknowledgements r WHERE r.retracts = a.id)`,
    [vetVisitId],
  );
  for (const row of standing) await retractCareAnswer(row.id, newId);
  return standing.map((r) => r.symptom_type);
}

/** Has this answer reached the server? False while it waits (offline, or behind a parent). */
export async function careAnswerLanded(answerId: string): Promise<boolean> {
  const row = await getDb().getFirstAsync<{ synced: number }>(
    `SELECT synced FROM care_acknowledgements WHERE id = ?`,
    [answerId],
  );
  return row?.synced === 1;
}

/** What the finding screen's one question may ask about: the pet's running trial, its active
 *  courses (newest first) and its latest visit, from the LOCAL mirror. Read only when the
 *  server wrote a care state (the screen's gate), so flag-off this read never runs. */
export async function readCareQuestionRecord(petId: string): Promise<{
  trial: CareQuestionTrial | null;
  courses: CareQuestionCourse[];
  latestVisit: CareQuestionVisit | null;
}> {
  const db = getDb();
  const [trial, courses, visit] = await Promise.all([
    getActiveTrialForPet(petId),
    db.getAllAsync<{ id: string; drug_name: string; started_at: string }>(
      `SELECT id, drug_name, started_at FROM medications
        WHERE pet_id = ? AND status = 'active'
        ORDER BY started_at DESC, created_at DESC`,
      [petId],
    ),
    // visit-read: exam
    db.getFirstAsync<{ id: string; visited_at: string }>(
      `SELECT id, visited_at FROM vet_visits
        WHERE pet_id = ? AND deleted_at IS NULL AND channel = 'in_clinic'
        ORDER BY visited_at DESC, created_at DESC LIMIT 1`,
      [petId],
    ),
  ]);
  return {
    trial: trial ? { id: trial.id, startedAt: trial.startedAt, foodLabel: trial.foodLabel } : null,
    courses: courses.map((c) => ({ id: c.id, drugName: c.drug_name, startedAt: c.started_at })),
    latestVisit: visit ? { id: visit.id, visitedAt: visit.visited_at } : null,
  };
}
