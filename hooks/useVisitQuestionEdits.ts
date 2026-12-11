import { useCallback, useRef } from 'react';
import { Alert } from 'react-native';
import { syncPendingVetAppointments, syncPendingVetVisits } from '../lib/sync';
import {
  addQuestion,
  questionFailureCopy,
  readQuestions,
  removeQuestion,
  restoreQuestion,
  rewordQuestion,
  setQuestionAnswer,
  setQuestionAskedAt,
  type QuestionsOwner,
} from '../lib/visitQuestionWrites';
import type { AppointmentQuestion } from '../lib/vetVisits';
import { useSnackbarStore } from '../store/snackbarStore';

// The question edits every face of the one page makes (Correct the visit row 04, CUL-2818).
//
// ONE WIRING FOR THREE HOSTS. Get ready (Booked), Take notes (Today) and the visit page
// (Visited) each hold a list on screen and offer the same edits over it, so the part that
// must not differ between them lives here: every write goes through
// `lib/visitQuestionWrites.ts`, the list on screen is replaced by the list the write
// RETURNED (never by what the screen guessed), a failure is always said, and a removal is
// followed by exactly one net, the snackbar's *Undo* (C-21).
//
// The host says whose list it is (`owner`: the booking, or the saved visit) and how to paint
// a list (`onChanged`). Nothing here reads the active pet: the owner is a record's id.

/** How long the snackbar waits for the sheet under it to finish leaving. */
const AFTER_SHEET_MS = 350;

export const QUESTION_REMOVED_LINE = 'That question is off the list.';

interface Args {
  /** Whose list. Null while the record is not loaded: every edit is then a no-op. */
  owner: QuestionsOwner | null;
  /** The list on screen now, for the tick's optimistic paint and its roll back. */
  questions: ReadonlyArray<AppointmentQuestion>;
  /** Paint this list: it is what the record holds after a write. */
  onChanged: (next: AppointmentQuestion[]) => void;
}

export interface VisitQuestionEdits {
  /** The row's tick. Paints at once, then settles on the record or rolls back and says so. */
  toggleAsked: (question: AppointmentQuestion) => void;
  /** The sheet's writes. Each REJECTS when it did not land, so the sheet keeps the words. */
  reword: (questionId: string, text: string) => Promise<void>;
  answer: (questionId: string, text: string) => Promise<void>;
  setAsked: (questionId: string, asked: boolean) => Promise<void>;
  /** *Add a question*. Rejects (after saying why) so the sheet stays open over the typing. */
  add: (text: string) => Promise<void>;
  /** *Remove*: at once, then *Undo*. Resolves true when the question came off. */
  remove: (question: AppointmentQuestion) => Promise<boolean>;
}

export function useVisitQuestionEdits({ owner, questions, onChanged }: Args): VisitQuestionEdits {
  const showSnackbar = useSnackbarStore((s) => s.show);
  // Refs, so a handler a sheet or the snackbar is still holding acts on the list and the
  // painter as they are now, not as they were when it was handed over.
  const live = useRef({ owner, questions, onChanged });
  live.current = { owner, questions, onChanged };

  const kick = useCallback((o: QuestionsOwner) => {
    // A booking's list rides the booking's row; a visit's rides its booking's or its own.
    // Started on its own turn: the write has landed by now, and a push that cannot even
    // start must never be reported to the owner as a save that failed.
    void Promise.resolve()
      .then(() => syncPendingVetAppointments())
      .catch(console.error);
    if ('visitId' in o) {
      void Promise.resolve()
        .then(() => syncPendingVetVisits())
        .catch(console.error);
    }
  }, []);

  const write = useCallback(
    async (op: (o: QuestionsOwner) => Promise<AppointmentQuestion[]>): Promise<void> => {
      const o = live.current.owner;
      if (!o) throw new Error('no record is loaded to hold a question');
      const next = await op(o);
      live.current.onChanged(next);
      kick(o);
    },
    [kick],
  );

  const toggleAsked = useCallback(
    (question: AppointmentQuestion) => {
      const asked = !question.asked_at;
      // Optimistic: the tick is a fingertip target in a room, and a round trip to SQLite
      // before the box fills reads as a dead control.
      live.current.onChanged(
        live.current.questions.map((q) => (q.id === question.id ? { ...q, asked_at: asked ? new Date().toISOString() : null } : q)),
      );
      write((o) => setQuestionAskedAt(o, question.id, asked)).catch((err) => {
        console.warn('[visit-questions] tick failed:', err);
        // Back to what the RECORD holds, read now: an optimistic paint left up over a failed
        // write is a record that lies, and so is a snapshot from before this tap, which
        // would also undo a second tick that landed while this one was failing. If the
        // record cannot be read either, only this row's own tick is put back.
        const o = live.current.owner;
        (o ? readQuestions(o) : Promise.reject(new Error('no record')))
          .then((held) => live.current.onChanged(held))
          .catch(() =>
            live.current.onChanged(
              live.current.questions.map((q) =>
                q.id === question.id ? { ...q, asked_at: question.asked_at ?? null } : q,
              ),
            ),
          );
        Alert.alert('That didn’t save', questionFailureCopy(err, true));
      });
    },
    [write],
  );

  const logged = useCallback(
    (label: string, op: (o: QuestionsOwner) => Promise<AppointmentQuestion[]>) =>
      write(op).catch((err) => {
        console.warn(`[visit-questions] ${label} failed:`, err);
        throw err;
      }),
    [write],
  );

  const reword = useCallback(
    (questionId: string, text: string) => logged('reword', (o) => rewordQuestion(o, questionId, text)),
    [logged],
  );
  const answer = useCallback(
    (questionId: string, text: string) => logged('answer', (o) => setQuestionAnswer(o, questionId, text)),
    [logged],
  );
  const setAsked = useCallback(
    (questionId: string, asked: boolean) => logged('asked', (o) => setQuestionAskedAt(o, questionId, asked)),
    [logged],
  );

  const add = useCallback(
    (text: string) =>
      logged('add', (o) => addQuestion(o, text)).catch((err) => {
        Alert.alert('That didn’t save', questionFailureCopy(err, true));
        throw err;
      }),
    [logged],
  );

  const remove = useCallback(
    async (question: AppointmentQuestion): Promise<boolean> => {
      const o = live.current.owner;
      if (!o) return false;
      try {
        const { questions: next, removed } = await removeQuestion(o, question.id);
        live.current.onChanged(next);
        kick(o);
        showSnackbar(
          {
            message: QUESTION_REMOVED_LINE,
            actionLabel: 'Undo',
            onAction: async () => {
              try {
                // The same owner the removal wrote to, whatever the screen shows by now.
                const back = await restoreQuestion(o, removed);
                live.current.onChanged(back);
                kick(o);
              } catch (err) {
                console.warn('[visit-questions] undo failed:', err);
                Alert.alert('That didn’t undo', 'The question is still off the list. You can add it again.');
              }
            },
          },
          { delayMs: AFTER_SHEET_MS },
        );
        return true;
      } catch (err) {
        console.warn('[visit-questions] remove failed:', err);
        Alert.alert('That didn’t save', questionFailureCopy(err, true));
        return false;
      }
    },
    [kick, showSnackbar],
  );

  return { toggleAsked, reword, answer, setAsked, add, remove };
}
