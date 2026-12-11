// Every write to a visit's questions (Correct the visit row 04, CUL-2818; spec §4.5, CV-04).
//
// ONE DOOR. A tick, a reworded question, an answer, a new question, a removal and its Undo
// all come through here, from all three faces of the one page and from a visit with no
// booking. Each takes WHOSE list it is (a booking or a visit), resolves the one column that
// holds it (`questionsHomeFor`), reads that list, changes one element and writes that one
// column back. No function here names two homes, so none can write both (CV-04.3).
//
// READ, CHANGE ONE THING, WRITE THE LIST. The column is one JSON list, so every op is a
// read-modify-write. Two of them interleaving (a debounced answer landing under a tick) would
// each write the list as it read it and the later would erase the earlier, so ops run one at
// a time through `serialize`. Across two phones it is last write wins on the row, as for
// every other column (the hard constraint), never a merge.
//
// REFUSED AT ENTRY, WHERE THE OWNER CAN SEE IT. A blank question, a thirteenth question and
// a list too long to push are each refused with a reason the sheet says in words, never
// trimmed or dropped in silence. The length bound matters most: past it the push leaves the
// list out, so the server keeps an older one and this phone's edits never reach it
// (`QUESTION_LIST_PUSH_BOUND`; CUL-2937).

import {
  ANSWER_MAX_LENGTH,
  QUESTION_LIST_PUSH_BOUND,
  questionsHomeFor,
  readQuestionsRaw,
  type QuestionsHome,
} from './visitQuestions';
import {
  QUESTION_LIST_MAX,
  QUESTION_MAX_LENGTH,
  parseAppointmentQuestions,
  type AppointmentQuestion,
} from './vetVisits';
import { uuid } from './utils';
import { getDb } from './db';

/** Whose questions: a booking's (before the visit, or on the day), or a saved visit's. */
export type QuestionsOwner = { appointmentId: string } | { visitId: string };

export type QuestionRefusal =
  /** The wording is blank. A blank question is dropped on read, so saving one deletes it. */
  | 'blank'
  /** The list already holds `QUESTION_LIST_MAX`. */
  | 'full'
  /** The list as JSON would pass the push bound. */
  | 'too_long'
  /** The question is not in the list any more (removed here or on another phone). */
  | 'missing'
  /** The booking or visit is not on this phone's record any more. */
  | 'gone';

/** A write this module would not make. `reason` picks the sentence the owner reads. */
export class QuestionRefused extends Error {
  readonly reason: QuestionRefusal;
  constructor(reason: QuestionRefusal) {
    super(`question write refused: ${reason}`);
    this.name = 'QuestionRefused';
    this.reason = reason;
  }
}

/**
 * What the owner reads for each refusal, and for a write that failed for any other reason.
 * `underTitle` is for an alert already titled "That didn't save": the sentence then does not
 * say it twice.
 */
export function questionFailureCopy(err: unknown, underTitle = false): string {
  const reason = err instanceof QuestionRefused ? err.reason : null;
  switch (reason) {
    case 'blank':
      return 'A question needs some words. The last wording is still saved.';
    case 'full':
      return `You’ve got ${QUESTION_LIST_MAX} questions saved. Remove one to add another.`;
    case 'too_long':
      return 'These questions and answers are too long to save together. Shorten an answer or remove a question.';
    case 'missing':
      return 'This question is no longer on the list.';
    case 'gone':
      return 'This visit is no longer on the record.';
    default:
      return underTitle ? 'Try that again in a moment.' : 'That didn’t save. Try that again in a moment.';
  }
}

/**
 * The one column holding this owner's list. A booking's list is always the booking's own,
 * before and after its visit is logged; a visit asks `questionsHomeFor`, at every write.
 */
export async function questionsHomeOf(owner: QuestionsOwner): Promise<QuestionsHome> {
  return 'appointmentId' in owner
    ? { column: 'vet_appointments.questions', appointmentId: owner.appointmentId }
    : questionsHomeFor(owner.visitId);
}

/** The list as it stands. Empty for a row holding none; throws `gone` for no live row. */
export async function readQuestions(owner: QuestionsOwner): Promise<AppointmentQuestion[]> {
  const raw = await readQuestionsRaw(await questionsHomeOf(owner));
  if (raw === undefined) throw new QuestionRefused('gone');
  return parseAppointmentQuestions(raw);
}

/**
 * Write the list's JSON to its home, and to nothing else. Local-first at `synced = 0`.
 *
 * HERE, not beside its read in `lib/visitQuestions.ts`: that file is in Home's import closure
 * (through `lib/vetVisits.ts`), and Home carries no question write (`guards/homeWrites`).
 *
 * ONE STATEMENT, ONE TABLE: the branch picks the table, so no call can touch both columns.
 * `updated_at` moves and the quarantine pair clears with it (C-23, B-398). THROWS when no live
 * row matched: a zero-row UPDATE resolves silently, and the sheet above this is an editor over
 * a row another phone may have deleted (C-39).
 *
 * The caller passes JSON, never null: a visit's emptied list is `'[]'`, because a local NULL
 * is never pushed and the server would keep the questions the owner removed.
 */
async function writeQuestionsRaw(home: QuestionsHome, json: string, nowIso: string): Promise<void> {
  const db = getDb();
  const res =
    home.column === 'vet_appointments.questions'
      ? await db.runAsync(
          `UPDATE vet_appointments SET questions = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
            WHERE id = ? AND deleted_at IS NULL`,
          [json, nowIso, home.appointmentId],
        )
      : await db.runAsync(
          `UPDATE vet_visits SET questions = ?, updated_at = ?, synced = 0, sync_attempts = 0, sync_error = NULL
            WHERE id = ? AND deleted_at IS NULL`,
          [json, nowIso, home.visitId],
        );
  if (res.changes === 0) {
    throw new Error(`${home.column}: questions update matched no row`);
  }
}

// One op at a time, in arrival order. A failed op never blocks the next.
let tail: Promise<unknown> = Promise.resolve();
function serialize<T>(op: () => Promise<T>): Promise<T> {
  const run = tail.then(op, op);
  tail = run.catch(() => undefined);
  return run;
}

async function mutate(
  owner: QuestionsOwner,
  change: (current: AppointmentQuestion[]) => AppointmentQuestion[],
  now: Date,
): Promise<AppointmentQuestion[]> {
  return serialize(async () => {
    // Resolved inside the turn, never cached: logging a booking's visit moves the home.
    const home = await questionsHomeOf(owner);
    const raw = await readQuestionsRaw(home);
    if (raw === undefined) throw new QuestionRefused('gone');
    const next = change(parseAppointmentQuestions(raw));
    const json = JSON.stringify(next);
    if (json.length > QUESTION_LIST_PUSH_BOUND) throw new QuestionRefused('too_long');
    await writeQuestionsRaw(home, json, now.toISOString());
    return next;
  });
}

function changeOne(
  current: AppointmentQuestion[],
  questionId: string,
  change: (q: AppointmentQuestion) => AppointmentQuestion,
): AppointmentQuestion[] {
  if (!current.some((q) => q.id === questionId)) throw new QuestionRefused('missing');
  return current.map((q) => (q.id === questionId ? change(q) : q));
}

/** Tick or un-tick: `asked_at` in one write (CV-04.1). Returns the list as it now stands. */
export function setQuestionAskedAt(
  owner: QuestionsOwner,
  questionId: string,
  asked: boolean,
  now: Date = new Date(),
): Promise<AppointmentQuestion[]> {
  return mutate(owner, (list) => changeOne(list, questionId, (q) => ({ ...q, asked_at: asked ? now.toISOString() : null })), now);
}

/** Reword a question. Kept as typed up to the bound; a blank wording is refused. */
export function rewordQuestion(
  owner: QuestionsOwner,
  questionId: string,
  text: string,
  now: Date = new Date(),
): Promise<AppointmentQuestion[]> {
  return mutate(owner, (list) => {
    if (text.trim().length === 0) throw new QuestionRefused('blank');
    return changeOne(list, questionId, (q) => ({ ...q, text: text.slice(0, QUESTION_MAX_LENGTH) }));
  }, now);
}

/** What the vet said, bounded at entry (CV-04.1). An emptied answer removes the key. */
export function setQuestionAnswer(
  owner: QuestionsOwner,
  questionId: string,
  answer: string,
  now: Date = new Date(),
): Promise<AppointmentQuestion[]> {
  return mutate(owner, (list) => changeOne(list, questionId, (q) => {
    const { answer: _old, ...rest } = q;
    const kept = answer.slice(0, ANSWER_MAX_LENGTH);
    return kept.trim().length > 0 ? { ...rest, answer: kept } : rest;
  }), now);
}

/** Add one of the owner's questions to the end of the list (CV-04.3). */
export function addQuestion(
  owner: QuestionsOwner,
  text: string,
  now: Date = new Date(),
): Promise<AppointmentQuestion[]> {
  return mutate(owner, (list) => {
    const trimmed = text.trim();
    if (trimmed.length === 0) throw new QuestionRefused('blank');
    if (list.length >= QUESTION_LIST_MAX) throw new QuestionRefused('full');
    return [
      ...list,
      { id: uuid(), text: trimmed.slice(0, QUESTION_MAX_LENGTH), source: 'owner', source_ref: null, asked_at: null },
    ];
  }, now);
}

/** A removed question and where it sat, which is all its Undo needs. */
export interface RemovedQuestion {
  question: AppointmentQuestion;
  index: number;
}

/** Remove a question at once (CV-04.2). The way back is `restoreQuestion`, never a confirm. */
export async function removeQuestion(
  owner: QuestionsOwner,
  questionId: string,
  now: Date = new Date(),
): Promise<{ questions: AppointmentQuestion[]; removed: RemovedQuestion }> {
  let removed: RemovedQuestion | null = null;
  const questions = await mutate(owner, (list) => {
    const index = list.findIndex((q) => q.id === questionId);
    if (index === -1) throw new QuestionRefused('missing');
    removed = { question: list[index], index };
    return list.filter((q) => q.id !== questionId);
  }, now);
  // `mutate` resolved, so `change` ran and set it.
  return { questions, removed: removed as unknown as RemovedQuestion };
}

/**
 * Undo a removal: the question goes back where it sat, with its tick and its answer.
 * Already back (a second tap, or another phone) is a no-op that writes nothing new.
 */
export function restoreQuestion(
  owner: QuestionsOwner,
  removed: RemovedQuestion,
  now: Date = new Date(),
): Promise<AppointmentQuestion[]> {
  return mutate(owner, (list) => {
    if (list.some((q) => q.id === removed.question.id)) return list;
    if (list.length >= QUESTION_LIST_MAX) throw new QuestionRefused('full');
    const at = Math.min(Math.max(removed.index, 0), list.length);
    return [...list.slice(0, at), removed.question, ...list.slice(at)];
  }, now);
}
