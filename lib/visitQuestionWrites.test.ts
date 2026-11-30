// Correct the visit row 04 (CUL-2818; spec §4.5, CV-04): every question write, driven against
// a REAL database built from the app's own schema constants (C-35, C-39). Every assertion is
// about what a ROW holds after a write: which of the two columns moved, whether the row was
// re-queued, and what a relaunch would read back.

const { DatabaseSync } = require('node:sqlite');

interface RawDb {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number };
    all(...params: unknown[]): Record<string, unknown>[];
    get(...params: unknown[]): Record<string, unknown> | undefined;
  };
  close(): void;
}

let mockDb: RawDb;
const mockRunAsync = jest.fn(async (sql: string, params: unknown[] = []) =>
  mockDb.prepare(sql).run(...(params as never[])),
);

jest.mock('./db', () => ({
  getDb: () => ({
    runAsync: mockRunAsync,
    getAllAsync: async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).all(...(params as never[])),
    getFirstAsync: async (sql: string, params: unknown[] = []) =>
      mockDb.prepare(sql).get(...(params as never[])) ?? null,
    withTransactionAsync: async (cb: () => Promise<void>) => {
      mockDb.exec('BEGIN');
      try {
        await cb();
        mockDb.exec('COMMIT');
      } catch (e) {
        mockDb.exec('ROLLBACK');
        throw e;
      }
    },
  }),
}));

import { BASE_SCHEMA_SQL } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import {
  NotesDraftRefused,
  QUESTION_LIST_MAX,
  QUESTION_MAX_LENGTH,
  logVisitFromAppointment,
  parseAppointmentQuestions,
  readAppointmentById,
  readVetVisitDetail,
  saveNotesDraft,
  type AppointmentQuestion,
} from './vetVisits';
import { ANSWER_MAX_LENGTH, QUESTION_LIST_PUSH_BOUND, questionsHomeFor } from './visitQuestions';
import * as writes from './visitQuestionWrites';
import {
  QuestionRefused,
  addQuestion,
  questionFailureCopy,
  readQuestions,
  removeQuestion,
  restoreQuestion,
  rewordQuestion,
  setQuestionAnswer,
  setQuestionAskedAt,
  type QuestionsOwner,
} from './visitQuestionWrites';

const PET = 'pet-nyx';
const SEEDED_AT = '2026-09-01T00:00:00.000Z';
const NOW = new Date('2026-09-16T15:04:00.000Z');

// The spec's fixture: two owner questions on the Sep 16 booking, both asked.
const Q1: AppointmentQuestion = {
  id: 'q1', text: 'Coming up on 8 weeks of the trial. Is it worth continuing?', source: 'owner',
  source_ref: null, asked_at: '2026-09-16T15:00:00.000Z',
};
const Q2: AppointmentQuestion = {
  id: 'q2', text: 'When she’s had ear infections in the past, which ear?', source: 'owner',
  source_ref: null, asked_at: '2026-09-16T15:01:00.000Z',
};

function seedBooking(id: string, over: Record<string, unknown> = {}): void {
  const row: Record<string, unknown> = {
    id, pet_id: PET, scheduled_at: '2026-09-16T22:00:00.000Z', clinic_name: 'Completely Cat Clinic',
    vet_name: 'Dr Coleman', reason: 'recheck', questions: null, notes_draft: null, vet_visit_id: null,
    cancelled_at: null, deleted_at: null, created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1, ...over,
  };
  const cols = Object.keys(row);
  mockDb.prepare(`INSERT INTO vet_appointments (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => row[c]));
}

function seedVisit(id: string, over: Record<string, unknown> = {}): void {
  const row: Record<string, unknown> = {
    id, pet_id: PET, visited_at: '2026-09-16', channel: 'in_clinic', questions: null, deleted_at: null,
    created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1, ...over,
  };
  const cols = Object.keys(row);
  mockDb.prepare(`INSERT INTO vet_visits (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => row[c]));
}

const booking = (id: string) => mockDb.prepare('SELECT * FROM vet_appointments WHERE id = ?').get(id)!;
const visit = (id: string) => mockDb.prepare('SELECT * FROM vet_visits WHERE id = ?').get(id)!;
const stored = (raw: unknown) => parseAppointmentQuestions(raw as string | null);

beforeEach(() => {
  mockRunAsync.mockClear();
  mockDb = new DatabaseSync(':memory:') as RawDb;
  mockDb.exec(BASE_SCHEMA_SQL);
  mockDb.exec(MEDICATION_SCHEMA_SQL);
  mockDb.exec(DIET_TRIAL_SCHEMA_SQL);
});
afterEach(() => mockDb.close());

// The three places a list can be written from, each with BOTH rows present, so a write to
// the wrong column would have somewhere to land.
const HOMES: Array<{
  name: string;
  owner: QuestionsOwner;
  seed: (questions: string | null) => void;
  home: () => Record<string, unknown>;
  other: () => Record<string, unknown> | null;
}> = [
  {
    name: 'a booking not yet logged (the Booked and Today faces)',
    owner: { appointmentId: 'b-open' },
    seed: (questions) => seedBooking('b-open', { questions }),
    home: () => booking('b-open'),
    other: () => null,
  },
  {
    name: 'a saved visit with a booking (the Visited face)',
    owner: { visitId: 'v-booked' },
    seed: (questions) => {
      seedVisit('v-booked');
      seedBooking('b-logged', { vet_visit_id: 'v-booked', questions });
    },
    home: () => booking('b-logged'),
    other: () => visit('v-booked'),
  },
  {
    name: 'a saved visit with no booking (vet_visits.questions)',
    owner: { visitId: 'v-cold' },
    seed: (questions) => {
      seedVisit('v-cold', { questions });
      // Another visit's booking, live: never this visit's home.
      seedVisit('v-else');
      seedBooking('b-else', { vet_visit_id: 'v-else' });
    },
    home: () => visit('v-cold'),
    other: () => booking('b-else'),
  },
];

describe.each(HOMES)('questions on $name', ({ owner, seed, home, other }) => {
  const untouched = () => {
    const row = other();
    if (!row) return;
    expect(row.questions).toBeNull();
    expect(row.synced).toBe(1);
    expect(row.updated_at).toBe(SEEDED_AT);
  };
  const requeued = () => {
    const row = home();
    expect(row.synced).toBe(0);
    expect(row.updated_at).toBe(NOW.toISOString());
  };

  it('a tick is ONE write that toggles asked_at and keeps everything else (CV-04.1)', async () => {
    seed(JSON.stringify([{ ...Q1, asked_at: null, answer: 'Yes, to week 10.', later_key: { a: 1 } }, Q2]));
    const next = await setQuestionAskedAt(owner, 'q1', true, NOW);

    expect(mockRunAsync).toHaveBeenCalledTimes(1);
    expect(next[0].asked_at).toBe(NOW.toISOString());
    const onDisk = stored(home().questions);
    expect(onDisk).toEqual(next);
    // The answer and a key this build does not know ride through a tick.
    expect(onDisk[0]).toMatchObject({ answer: 'Yes, to week 10.', later_key: { a: 1 }, text: Q1.text });
    expect(onDisk[1]).toEqual(Q2);
    requeued();
    untouched();

    const back = await setQuestionAskedAt(owner, 'q1', false, NOW);
    expect(back[0].asked_at).toBeNull();
    expect(stored(home().questions)[0].asked_at).toBeNull();
  });

  it('rewording keeps the tick and the answer; a blank wording is refused and nothing moves (CV-04.1)', async () => {
    seed(JSON.stringify([{ ...Q1, answer: 'Keep going.' }, Q2]));
    await rewordQuestion(owner, 'q1', 'Is the trial worth continuing past 8 weeks?', NOW);
    expect(stored(home().questions)[0]).toEqual({
      ...Q1, answer: 'Keep going.', text: 'Is the trial worth continuing past 8 weeks?',
    });
    requeued();

    const before = home().questions;
    await expect(rewordQuestion(owner, 'q1', '   ', NOW)).rejects.toMatchObject({ reason: 'blank' });
    expect(home().questions).toBe(before);

    await rewordQuestion(owner, 'q1', 'x'.repeat(QUESTION_MAX_LENGTH + 40), NOW);
    expect(stored(home().questions)[0].text).toHaveLength(QUESTION_MAX_LENGTH);
    untouched();
  });

  it('an answer is bounded at entry, and emptying it removes the key (CV-04.1)', async () => {
    seed(JSON.stringify([Q1, Q2]));
    await setQuestionAnswer(owner, 'q2', 'The left one, twice.', NOW);
    expect(stored(home().questions)[1]).toEqual({ ...Q2, answer: 'The left one, twice.' });
    requeued();

    await setQuestionAnswer(owner, 'q2', 'a'.repeat(ANSWER_MAX_LENGTH + 500), NOW);
    expect(stored(home().questions)[1].answer).toHaveLength(ANSWER_MAX_LENGTH);

    await setQuestionAnswer(owner, 'q2', '  ', NOW);
    expect(stored(home().questions)[1]).toEqual(Q2);
    expect(stored(home().questions)[1]).not.toHaveProperty('answer');
    untouched();
  });

  it('Add a question lands in this home, from a row that held no list (CV-04.3)', async () => {
    seed(null);
    const next = await addQuestion(owner, '  Is the congestion linked to the vomiting?  ', NOW);
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({
      text: 'Is the congestion linked to the vomiting?', source: 'owner', source_ref: null, asked_at: null,
    });
    expect(stored(home().questions)).toEqual(next);
    requeued();
    untouched();

    await expect(addQuestion(owner, '   ', NOW)).rejects.toMatchObject({ reason: 'blank' });
    expect(stored(home().questions)).toHaveLength(1);
  });

  it('a thirteenth question is refused, in words (CV-04.3)', async () => {
    const twelve = Array.from({ length: QUESTION_LIST_MAX }, (_, i) => ({ ...Q1, id: `q${i}` }));
    seed(JSON.stringify(twelve));
    const refusal = await addQuestion(owner, 'One more', NOW).catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(QuestionRefused);
    expect(questionFailureCopy(refusal)).toContain(`${QUESTION_LIST_MAX} questions`);
    expect(stored(home().questions)).toHaveLength(QUESTION_LIST_MAX);
    expect(home().synced).toBe(1);
  });

  it('Remove acts at once, and Undo puts it back where it sat with its tick and answer (CV-04.2)', async () => {
    const answered = { ...Q1, answer: 'Yes.' };
    seed(JSON.stringify([answered, Q2]));
    const { questions, removed } = await removeQuestion(owner, 'q1', NOW);
    expect(questions).toEqual([Q2]);
    expect(removed).toEqual({ question: answered, index: 0 });
    expect(stored(home().questions)).toEqual([Q2]);
    requeued();

    const back = await restoreQuestion(owner, removed, NOW);
    expect(back).toEqual([answered, Q2]);
    expect(stored(home().questions)).toEqual([answered, Q2]);
    // A second Undo (the snackbar pressed twice) adds no second copy.
    expect(await restoreQuestion(owner, removed, NOW)).toEqual([answered, Q2]);
    untouched();
  });

  it('removing the last question stores an empty LIST, never NULL: a local NULL is never pushed', async () => {
    seed(JSON.stringify([Q1]));
    await removeQuestion(owner, 'q1', NOW);
    expect(home().questions).toBe('[]');
    requeued();
  });

  it('a question that is gone is said, and nothing is written', async () => {
    seed(JSON.stringify([Q1]));
    for (const op of [
      () => setQuestionAskedAt(owner, 'nope', true, NOW),
      () => rewordQuestion(owner, 'nope', 'words', NOW),
      () => setQuestionAnswer(owner, 'nope', 'words', NOW),
      () => removeQuestion(owner, 'nope', NOW),
    ]) {
      await expect(op()).rejects.toMatchObject({ reason: 'missing' });
    }
    expect(mockRunAsync).not.toHaveBeenCalled();
    expect(home().synced).toBe(1);
  });

  it('a list past the push bound is refused at entry, not stored and dropped later (CV-04.1)', async () => {
    // Keys a later build added can carry a list past the bound without one long answer.
    const heavy = [{ ...Q1, later_key: 'k'.repeat(QUESTION_LIST_PUSH_BOUND - 400) }, Q2];
    seed(JSON.stringify(heavy));
    const before = home().questions;
    const refusal = await setQuestionAnswer(owner, 'q2', 'a'.repeat(ANSWER_MAX_LENGTH), NOW).catch((e: unknown) => e);
    expect(refusal).toMatchObject({ reason: 'too_long' });
    expect(questionFailureCopy(refusal)).toMatch(/too long to save/);
    expect(home().questions).toBe(before);
    expect(home().synced).toBe(1);
    // The way out the sentence names still works: removing shrinks the list.
    await removeQuestion(owner, 'q1', NOW);
    expect(stored(home().questions)).toEqual([Q2]);
  });

  it('two writes in one frame both land: the second reads what the first wrote', async () => {
    seed(JSON.stringify([{ ...Q1, asked_at: null }, Q2]));
    await Promise.all([
      setQuestionAnswer(owner, 'q1', 'Keep going.', NOW),
      setQuestionAskedAt(owner, 'q1', true, NOW),
      rewordQuestion(owner, 'q2', 'Which ear?', NOW),
    ]);
    expect(stored(home().questions)).toEqual([
      { ...Q1, asked_at: NOW.toISOString(), answer: 'Keep going.' },
      { ...Q2, text: 'Which ear?' },
    ]);
  });

  it('the page reads back the list its writers wrote, from the same home (CV-04.5)', async () => {
    seed(JSON.stringify([Q1, Q2]));
    await setQuestionAnswer(owner, 'q1', 'Probably not. Watch for a week.', NOW);
    expect(await readQuestions(owner)).toEqual(stored(home().questions));
    if ('visitId' in owner) {
      const detail = await readVetVisitDetail(owner.visitId);
      expect(detail?.questions).toEqual(stored(home().questions));
      expect(detail?.questions[0].answer).toBe('Probably not. Watch for a week.');
    }
  });
});

describe('CV-04.3: no write path writes both columns for one visit', () => {
  // Every exported writer, enumerated from the module rather than listed by hand, so a writer
  // added later is driven here or this suite fails on the count.
  const WRITERS: Record<string, (owner: QuestionsOwner) => Promise<unknown>> = {
    setQuestionAskedAt: (o) => setQuestionAskedAt(o, 'q1', false, NOW),
    rewordQuestion: (o) => rewordQuestion(o, 'q1', 'Reworded', NOW),
    setQuestionAnswer: (o) => setQuestionAnswer(o, 'q1', 'Answered', NOW),
    addQuestion: (o) => addQuestion(o, 'Added', NOW),
    removeQuestion: (o) => removeQuestion(o, 'q1', NOW),
    restoreQuestion: (o) => restoreQuestion(o, { question: { ...Q1, id: 'q9' }, index: 0 }, NOW),
  };
  const READ_ONLY = ['QuestionRefused', 'questionFailureCopy', 'questionsHomeOf', 'readQuestions'];

  it('drives every function the module exports', () => {
    expect(Object.keys(writes).filter((k) => !READ_ONLY.includes(k)).sort()).toEqual(Object.keys(WRITERS).sort());
  });

  it.each(Object.keys(WRITERS))('%s on a visit WITH a booking moves the booking and never the visit', async (name) => {
    // Both columns hold a list, so a writer aimed at the wrong one would succeed.
    const VISIT_LIST = JSON.stringify([{ ...Q1, text: 'A stale copy on the visit' }]);
    seedVisit('v1', { questions: VISIT_LIST });
    seedBooking('b1', { vet_visit_id: 'v1', questions: JSON.stringify([Q1, Q2]) });
    await WRITERS[name]({ visitId: 'v1' });
    expect(visit('v1')).toMatchObject({ questions: VISIT_LIST, synced: 1, updated_at: SEEDED_AT });
    expect(booking('b1')).toMatchObject({ synced: 0, updated_at: NOW.toISOString() });
    expect(mockRunAsync.mock.calls.filter(([sql]) => /UPDATE vet_visits/.test(sql))).toHaveLength(0);
  });

  it.each(Object.keys(WRITERS))('%s on a visit with NO booking moves the visit and no booking', async (name) => {
    seedVisit('v1', { questions: JSON.stringify([Q1, Q2]) });
    // A deleted booking that once named this visit is not a home, and is not written.
    seedBooking('b-gone', { vet_visit_id: 'v1', deleted_at: '2026-09-10T00:00:00.000Z', questions: '[]' });
    await WRITERS[name]({ visitId: 'v1' });
    expect(visit('v1')).toMatchObject({ synced: 0, updated_at: NOW.toISOString() });
    expect(booking('b-gone')).toMatchObject({ questions: '[]', synced: 1, updated_at: SEEDED_AT });
    expect(mockRunAsync.mock.calls.filter(([sql]) => /UPDATE vet_appointments/.test(sql))).toHaveLength(0);
  });

  it('the page and the writers pick the same booking when two live ones name one visit', async () => {
    seedVisit('v1');
    seedBooking('b-late', { vet_visit_id: 'v1', created_at: '2026-09-03T00:00:00.000Z', questions: JSON.stringify([Q2]) });
    seedBooking('b-early', { vet_visit_id: 'v1', created_at: '2026-09-02T00:00:00.000Z', questions: JSON.stringify([Q1]) });
    expect(await questionsHomeFor('v1')).toEqual({ column: 'vet_appointments.questions', appointmentId: 'b-early' });
    expect((await readVetVisitDetail('v1'))?.questions).toEqual([Q1]);
    await setQuestionAnswer({ visitId: 'v1' }, 'q1', 'Answered', NOW);
    expect((await readVetVisitDetail('v1'))?.questions[0].answer).toBe('Answered');
    expect(booking('b-late')).toMatchObject({ synced: 1 });
  });

  it('a row that is not on the record refuses as gone, for both owners', async () => {
    seedVisit('v-deleted', { deleted_at: '2026-09-17T00:00:00.000Z', questions: '[]' });
    seedBooking('b-deleted', { deleted_at: '2026-09-17T00:00:00.000Z', questions: '[]' });
    for (const owner of [{ visitId: 'v-deleted' }, { visitId: 'never' }, { appointmentId: 'b-deleted' }, { appointmentId: 'never' }]) {
      await expect(addQuestion(owner, 'Words', NOW)).rejects.toMatchObject({ reason: 'gone' });
      await expect(readQuestions(owner)).rejects.toMatchObject({ reason: 'gone' });
    }
    expect(mockRunAsync).not.toHaveBeenCalled();
  });
});

describe('CV-04.5: wording, ticks and answers survive logging the visit', () => {
  it('written on the booking before, read on the visit after, and still editable there', async () => {
    seedBooking('b1', { questions: JSON.stringify([{ ...Q1, asked_at: null }, { ...Q2, asked_at: null }]) });
    const before: QuestionsOwner = { appointmentId: 'b1' };
    await rewordQuestion(before, 'q1', 'Is the trial worth continuing?', NOW);
    await setQuestionAskedAt(before, 'q1', true, NOW);
    await setQuestionAnswer(before, 'q1', 'Yes, two more weeks.', NOW);

    const appointment = (await readAppointmentById('b1'))!;
    const visitId = await logVisitFromAppointment({ appointment, visitedAt: '2026-09-16' });

    const detail = await readVetVisitDetail(visitId);
    expect(detail?.questions).toEqual([
      { ...Q1, text: 'Is the trial worth continuing?', asked_at: NOW.toISOString(), answer: 'Yes, two more weeks.' },
      { ...Q2, asked_at: null },
    ]);
    // The same list, now reached through the visit: the vet answered the other one by phone.
    await setQuestionAnswer({ visitId }, 'q2', 'The left ear.', NOW);
    expect(stored(booking('b1').questions)[1].answer).toBe('The left ear.');
    expect(visit(visitId).questions).toBeNull();
  });
});

describe('CV-04.4: saveNotesDraft refuses a booking that is logged or cancelled', () => {
  it('writes a booking still waiting', async () => {
    seedBooking('b1');
    await saveNotesDraft('b1', 'Ask about the ears.');
    expect(booking('b1')).toMatchObject({ notes_draft: 'Ask about the ears.', synced: 0 });
  });

  it('a logged booking is refused, names its visit, and nothing is written', async () => {
    seedVisit('v1');
    seedBooking('b1', { vet_visit_id: 'v1' });
    const refusal = await saveNotesDraft('b1', 'typed on a stale screen').catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(NotesDraftRefused);
    expect(refusal).toMatchObject({ reason: 'logged', visitId: 'v1' });
    expect(booking('b1')).toMatchObject({ notes_draft: null, synced: 1, updated_at: SEEDED_AT });
  });

  it('a cancelled booking is refused and keeps the draft Put it back restores', async () => {
    seedBooking('b1', { cancelled_at: '2026-09-15T00:00:00.000Z', notes_draft: 'kept' });
    await expect(saveNotesDraft('b1', 'overwrites it')).rejects.toMatchObject({ reason: 'cancelled' });
    expect(booking('b1')).toMatchObject({ notes_draft: 'kept', synced: 1 });
  });

  it('a deleted or unknown booking keeps the plain zero-row error', async () => {
    seedBooking('b1', { deleted_at: '2026-09-15T00:00:00.000Z' });
    for (const id of ['b1', 'never']) {
      const err = await saveNotesDraft(id, 'text').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(NotesDraftRefused);
    }
    expect(booking('b1').synced).toBe(1);
  });
});
